"""Deadlock Detection & Resolution Module.

Identifies stalled negotiations (repeated offers or stalled utility margins)
after N consecutive rounds and triggers a one-step mediator compromise or
declares deadlock/breakdown.
"""

from __future__ import annotations

from typing import Any, Optional

from app.engine.evaluation import _snap_issue_value, _term_field, utility
from app.engine.validation import normalize_budget_terms, validate_terms
from app.models import AgentProfile, NegotiationIssue, SumConstraint, Terms


class DeadlockDetector:
    """Tracks round-by-round progress, deadlock risk, and mediator resolution."""

    def __init__(self, threshold: int = 3, autonomy: int = 2):
        self.threshold = max(1, threshold)
        self.autonomy = autonomy
        self.stalled_rounds = 0
        self.stalled_rounds_peak = 0
        self.last_margin: Optional[float] = None
        self.risk = 0.08
        self.risk_history: list[float] = []
        self.mediated = False
        self.interventions: list[dict[str, Any]] = []

    @staticmethod
    def compute_margin(
        agents: list[AgentProfile],
        on_table: Optional[Terms],
        issues: list[NegotiationIssue],
    ) -> float:
        """Compute minimum utility across waiting agents for the current offer on table."""
        if on_table is None or not agents:
            return 0.0
        return min(utility(agent, on_table, issues) for agent in agents)

    def record_round(
        self,
        round_no: int,
        max_rounds: int,
        round_had_new_offer: bool,
        margin: float,
    ) -> float:
        """Update stall counter and deadlock risk for the completed round."""
        delta_margin = (margin - self.last_margin) if self.last_margin is not None else 1.0
        self.last_margin = margin

        stalled = (not round_had_new_offer) or (abs(delta_margin) < 0.002)
        self.stalled_rounds = self.stalled_rounds + 1 if stalled else 0
        self.stalled_rounds_peak = max(self.stalled_rounds_peak, self.stalled_rounds)

        stall_ratio = min(1.0, self.stalled_rounds / self.threshold)
        progress = min(1.0, max(0.0, round_no / max(1, max_rounds)))
        gap = max(0.0, 0.5 - margin)
        raw_risk = 0.08 + 0.52 * stall_ratio + 0.22 * progress + 0.25 * gap
        self.risk = round(max(0.03, min(0.97, raw_risk)), 3)
        self.risk_history.append(self.risk)
        return self.risk

    def should_trigger(self) -> bool:
        """Return True when stalled rounds reach the configured threshold."""
        return self.stalled_rounds >= self.threshold

    @staticmethod
    def suggest_compromise(
        last_offers: list[Terms],
        issues: list[NegotiationIssue],
        constraint: Optional[SumConstraint] = None,
    ) -> Optional[Terms]:
        """Build a feasible split-the-difference compromise offer across latest offers."""
        if not last_offers:
            return None

        raw_terms: dict[str, Any] = {}
        for issue in issues:
            field = _term_field(issue)
            vals = [getattr(offer, field) for offer in last_offers if getattr(offer, field) is not None]
            if not vals:
                return None
            avg_val = sum(vals) / len(vals)
            raw_terms[field] = _snap_issue_value(issue, avg_val)

        if constraint is not None:
            raw_terms = normalize_budget_terms(raw_terms, issues=issues, constraint=constraint)

        try:
            terms = Terms.model_validate(raw_terms)
        except Exception:
            return None

        if validate_terms(terms, issues, constraint):
            return None
        return terms

    def resolve(
        self,
        round_no: int,
        last_offers: list[Terms],
        issues: list[NegotiationIssue],
        constraint: Optional[SumConstraint],
        seen_offers: set,
    ) -> tuple[str, Optional[Terms], str]:
        """Choose resolution action ('mediate' or 'deadlock') when stall threshold is hit."""
        if self.autonomy >= 2 and not self.mediated:
            compromise = self.suggest_compromise(last_offers, issues, constraint)
            self.mediated = True
            if compromise is not None:
                offer_key = tuple(sorted(compromise.model_dump(exclude_none=True).items()))
                if offer_key not in seen_offers:
                    stalled_before = self.stalled_rounds
                    self.stalled_rounds = 0
                    self.interventions.append({
                        "round": round_no,
                        "action": "mediate",
                        "stalled_rounds": stalled_before,
                        "terms": compromise.model_dump(exclude_none=True),
                    })
                    return (
                        "mediate",
                        compromise,
                        f"Stalled for {stalled_before} consecutive rounds; Mediator proposed a compromise offer at round {round_no}.",
                    )

        self.interventions.append({
            "round": round_no,
            "action": "declare_deadlock",
            "stalled_rounds": self.stalled_rounds,
        })
        suffix = " after mediator intervention." if self.mediated else "."
        return (
            "deadlock",
            None,
            f"No new offer appeared for {self.stalled_rounds} consecutive rounds; "
            f"the configured deadlock limit was reached{suffix}",
        )

    def summary(self) -> dict[str, Any]:
        """Return deadlock telemetry for analytics output."""
        return {
            "detected": len(self.interventions) > 0,
            "stalled_rounds_peak": self.stalled_rounds_peak,
            "final_risk": self.risk,
            "risk_history": list(self.risk_history),
            "interventions": list(self.interventions),
        }


__all__ = ["DeadlockDetector"]
