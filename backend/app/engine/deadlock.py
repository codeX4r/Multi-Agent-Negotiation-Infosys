"""Deadlock Detection & Resolution Module.

Identifies stalled negotiations (repeated offers or stalled utility margins)
after N consecutive rounds and triggers a one-step mediator compromise or
ends in breakdown if mediation cannot resolve the stalled negotiation.
"""

from __future__ import annotations

from typing import Any, Optional

from app.engine.evaluation import _snap_issue_value, _term_field, utility
from app.engine.validation import normalize_budget_terms, validate_terms
from app.models import AgentProfile, NegotiationIssue, SumConstraint, Terms

PROGRESS_QUALITY_EPSILON = 0.02


class DeadlockDetector:
    """Tracks round-by-round progress, deadlock risk, and mediator resolution."""

    def __init__(
        self,
        threshold: int = 3,
        autonomy: int = 2,
        *,
        stalled_rounds: int = 0,
        last_progress_score: Optional[float] = None,
        last_offer_key: tuple | None = None,
        last_accepts: Optional[list[str]] = None,
    ):
        self.threshold = max(1, threshold)
        self.autonomy = autonomy
        self.stalled_rounds = max(0, stalled_rounds)
        self.stalled_rounds_peak = self.stalled_rounds
        self.last_round_made_progress = False
        self.last_margin: Optional[float] = None
        self.last_progress_score = last_progress_score
        self.last_offer_key = last_offer_key
        self.last_accepts = list(last_accepts or [])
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

    @staticmethod
    def compute_quality(
        agents: list[AgentProfile],
        on_table: Optional[Terms],
        issues: list[NegotiationIssue],
    ) -> Optional[float]:
        """Return the least-satisfied participant's utility for the current terms."""
        if on_table is None or not agents:
            return None
        return min(utility(agent, on_table, issues) for agent in agents)

    @staticmethod
    def offer_key(offer: Optional[Terms]) -> tuple | None:
        if offer is None:
            return None
        return tuple(sorted(offer.model_dump(exclude_none=True).items()))

    def record_progress_round(
        self,
        round_no: int,
        max_rounds: int,
        offer_key: tuple | None,
        quality: Optional[float],
        accepted_ids: list[str],
        margin: float,
        repeated_offer: bool = False,
    ) -> float:
        """Apply shared stall logic for backend Simulation and Practice turns."""
        if quality is None:
            self.last_offer_key = offer_key
            self.last_accepts = sorted(accepted_ids)
            self.last_round_made_progress = False
            self.risk_history.append(self.risk)
            return self.risk

        had_baseline = self.last_progress_score is not None
        if not had_baseline:
            self.last_progress_score = quality

        acceptance_advanced = any(
            party_id not in self.last_accepts for party_id in accepted_ids
        )
        meaningful_progress = (
            had_baseline
            and offer_key != self.last_offer_key
            and not repeated_offer
            and self.last_progress_score is not None
            and quality - self.last_progress_score >= PROGRESS_QUALITY_EPSILON
        )
        established_baseline = not had_baseline
        made_progress = established_baseline or meaningful_progress or acceptance_advanced
        self.last_round_made_progress = made_progress

        self.last_offer_key = offer_key
        self.last_accepts = sorted(accepted_ids)
        self.stalled_rounds = 0 if made_progress else self.stalled_rounds + 1
        if made_progress:
            self.last_progress_score = quality
        self.stalled_rounds_peak = max(self.stalled_rounds_peak, self.stalled_rounds)

        progress = min(1.0, max(0.0, (round_no - 1) / max(1, max_rounds - 1)))
        raw_risk = (
            0.08
            + self.stalled_rounds * 0.18
            + max(0.0, -margin) * (0.15 + 0.45 * progress)
            + progress * 0.12
            + (0.1 if repeated_offer else 0.0)
        )
        self.risk = round(max(0.03, min(0.97, raw_risk)), 3)
        self.risk_history.append(self.risk)
        return self.risk

    def record_round(
        self,
        round_no: int,
        max_rounds: int,
        round_had_new_offer: bool,
        margin: float,
    ) -> float:
        """Compatibility wrapper using margin as the progress score."""
        offer_key = (
            ("round", round_no)
            if round_had_new_offer
            else self.last_offer_key
        )
        self.last_margin = margin
        return self.record_progress_round(
            round_no=round_no,
            max_rounds=max_rounds,
            offer_key=offer_key,
            quality=margin,
            accepted_ids=self.last_accepts,
            margin=margin,
        )

    def should_trigger(self) -> bool:
        """Return True when stalled rounds reach the configured threshold."""
        return self.stalled_rounds >= self.threshold

    def begin_mediation(self, round_no: int) -> bool:
        """Start the single autonomous mediation attempt when policy permits it."""
        if self.autonomy < 2 or self.mediated:
            return False

        stalled_before = self.stalled_rounds
        self.mediated = True
        self.stalled_rounds = 0
        self.last_accepts = []
        self.interventions.append({
            "round": round_no,
            "action": "mediate",
            "stalled_rounds": stalled_before,
            "risk": self.risk,
        })
        return True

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
                        "risk": self.risk,
                        "terms": compromise.model_dump(exclude_none=True),
                    })
                    return (
                        "mediate",
                        compromise,
                        f"Stalled for {stalled_before} consecutive rounds; Mediator proposed a compromise offer at round {round_no}.",
                    )

        self.interventions.append({
            "round": round_no,
            "action": "declare_breakdown",
            "stalled_rounds": self.stalled_rounds,
            "risk": self.risk,
        })
        suffix = " after mediator intervention." if self.mediated else "."
        return (
            "breakdown",
            None,
            f"No meaningful progress was made for {self.stalled_rounds} consecutive rounds; "
            f"the configured deadlock threshold was reached{suffix}",
        )

    def summary(self) -> dict[str, Any]:
        """Return deadlock telemetry for analytics output."""
        return {
            "detected": len(self.interventions) > 0,
            "threshold": self.threshold,
            "stalled_rounds": self.stalled_rounds,
            "stalled_rounds_peak": self.stalled_rounds_peak,
            "final_risk": self.risk,
            "risk_history": list(self.risk_history),
            "interventions": list(self.interventions),
        }


__all__ = ["DeadlockDetector"]
