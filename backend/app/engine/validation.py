"""Validation layer for LLM negotiation decisions.

Enforces business rules separately from LLM reasoning.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional, List
from math import isclose

from app.engine.evaluation import first_issue_beyond_batna
from app.engine.constraint_validation import stated_constraint_errors
from app.models import AgentProfile, Terms, NegotiationIssue, SumConstraint, NegotiationContext
from app.schemas.llm_negotiation import LLMAgentDecision


@dataclass
class ValidationResult:
    """Result of validating an LLM agent decision."""
    is_valid: bool
    errors: List[str]
    corrected_terms: Optional[Terms] = None


# Field mapping from issue IDs to Terms fields
ISSUE_TO_FIELD = {
    "price": "price",
    "delivery": "delivery_days",
    "warranty": "warranty_months",
    "payment": "payment_days",
    "salary": "salary",
    "bonus": "bonus",
    "start": "start",
    "remote": "remote",
    "eng": "eng",
    "mkt": "mkt",
    "ops": "ops",
    "timeline": "timeline",
}


def validate_terms(
    terms: Terms,
    issues: List[NegotiationIssue],
    constraint: Optional[SumConstraint]
) -> List[str]:
    """Validate terms against issue ranges, steps, and sum constraints."""
    errors = []
    issues_by_id = {i.id: i for i in issues}

    for issue in issues:
        field = ISSUE_TO_FIELD[issue.id]
        value = getattr(terms, field)
        if value is None:
            errors.append(f"{issue.id} value is required")
            continue

        if value < issue.min or value > issue.max:
            errors.append(
                f"{issue.id} value {value} outside allowed range [{issue.min}, {issue.max}]"
            )

        # Check step alignment
        units = (value - issue.min) / issue.step
        if abs(units - round(units)) > 1e-8:
            errors.append(
                f"{issue.id} value {value} does not align with step size {issue.step} "
                f"(must be {issue.min} + n*{issue.step})"
            )

    # Check sum constraint for budget scenario
    if constraint:
        derived_field = ISSUE_TO_FIELD[constraint.derived]
        of_fields = [ISSUE_TO_FIELD[oid] for oid in constraint.of]

        constraint_values = [
            getattr(terms, field)
            for field in [derived_field, *of_fields]
        ]
        if any(value is None for value in constraint_values):
            return errors
        total = sum(constraint_values)

        if not isclose(total, constraint.total, abs_tol=1e-8):
            errors.append(
                f"Sum constraint violated: {constraint.derived} + {constraint.of} = {total}, "
                f"must equal {constraint.total}"
            )

    return errors


def _agent_allowed_range(
    issue_id: str,
    lo: float,
    hi: float,
    agent: Optional[AgentProfile],
) -> tuple[float, float]:
    if agent is None:
        return lo, hi
    field = ISSUE_TO_FIELD[issue_id]
    target = getattr(agent.target, field)
    walk_away = getattr(agent.batna, field)
    if target is None or walk_away is None:
        return lo, hi
    if target > walk_away:
        lo = max(lo, float(walk_away))
    elif target < walk_away:
        hi = min(hi, float(walk_away))
    else:
        lo = hi = float(walk_away)
    return lo, hi


def normalize_budget_terms(
    raw_terms: dict[str, Any],
    issues: Optional[List[NegotiationIssue]] = None,
    constraint: Optional[SumConstraint] = None,
    agent: Optional[AgentProfile] = None,
) -> dict[str, Any]:
    """Deterministically repair budget terms so eng + mkt + ops == total and all issues stay in range."""
    terms = dict(raw_terms)
    bounds = {
        "eng": (8.0, 34.0, 1.0),
        "mkt": (6.0, 30.0, 1.0),
        "ops": (5.0, 28.0, 1.0),
        "timeline": (3.0, 9.0, 1.0),
    }
    if issues:
        for issue in issues:
            bounds[issue.id] = (float(issue.min), float(issue.max), float(issue.step))

    total = float(constraint.total) if constraint else 50.0
    if terms.get("eng") is not None and terms.get("mkt") is not None:
        eng_min, eng_max, eng_step = bounds["eng"]
        mkt_min, mkt_max, mkt_step = bounds["mkt"]
        ops_min, ops_max, _ = bounds["ops"]

        eng_lo, eng_hi = _agent_allowed_range("eng", eng_min, eng_max, agent)
        mkt_lo, mkt_hi = _agent_allowed_range("mkt", mkt_min, mkt_max, agent)
        ops_lo, ops_hi = _agent_allowed_range("ops", ops_min, ops_max, agent)

        eng_raw = max(eng_lo, min(eng_hi, float(terms["eng"])))
        eng = int(round(eng_min + round((eng_raw - eng_min) / eng_step) * eng_step))
        eng = max(int(eng_lo), min(int(eng_hi), eng))

        eff_mkt_min = max(mkt_lo, total - ops_hi - eng)
        eff_mkt_max = min(mkt_hi, total - ops_lo - eng)
        if eff_mkt_min <= eff_mkt_max:
            mkt_raw = max(eff_mkt_min, min(eff_mkt_max, float(terms["mkt"])))
            mkt = int(round(mkt_min + round((mkt_raw - mkt_min) / mkt_step) * mkt_step))
            mkt = max(int(eff_mkt_min), min(int(eff_mkt_max), mkt))
        else:
            # Adjust eng as well so mkt and ops both fit inside their allowed bounds
            mkt = int(round(max(mkt_lo, min(mkt_hi, float(terms["mkt"])))))
            target_ops = int(round(max(ops_lo, min(ops_hi, total - eng - mkt))))
            delta = (total - target_ops) - (eng + mkt)
            adjustable = sorted(
                [("eng", eng_lo, eng_hi), ("mkt", mkt_lo, mkt_hi)],
                key=lambda item: agent.weights.get(item[0], 0.25) if agent else 0.25,
            )
            vals = {"eng": eng, "mkt": mkt}
            for iid, lo, hi in adjustable:
                if delta == 0:
                    break
                cur = vals[iid]
                nxt = int(round(max(lo, min(hi, cur + delta))))
                delta -= (nxt - cur)
                vals[iid] = nxt
            eng, mkt = vals["eng"], vals["mkt"]

        terms["eng"] = eng
        terms["mkt"] = mkt
        terms["ops"] = int(round(total - eng - mkt))

    if terms.get("timeline") is not None:
        tl_min, tl_max, _ = bounds["timeline"]
        tl_lo, tl_hi = _agent_allowed_range("timeline", tl_min, tl_max, agent)
        terms["timeline"] = int(round(max(tl_lo, min(tl_hi, float(terms["timeline"])))))

    return terms


def validate_decision(
    decision: LLMAgentDecision,
    context: NegotiationContext,
    issues: List[NegotiationIssue],
    constraint: Optional[SumConstraint],
    agent: Optional[AgentProfile] = None,
    allow_configured_opening: bool = False,
) -> ValidationResult:
    """Validate an LLM decision against business rules, party constraints, and BATNA."""
    errors = []

    # Validate proposed terms if present
    if decision.proposed_terms is not None:
        errors.extend(validate_terms(decision.proposed_terms, issues, constraint))
        configured_opening = (
            allow_configured_opening
            and decision.action == "open"
            and context.current_offer is None
        )
        if agent is not None and not configured_opening:
            for issue in issues:
                errors.extend(
                    stated_constraint_errors(
                        agent.constraints,
                        agent.role,
                        issue.id,
                        getattr(decision.proposed_terms, ISSUE_TO_FIELD[issue.id]),
                    )
                )
        if agent is not None and decision.action in ("open", "counter") and not configured_opening:
            beyond_idx = first_issue_beyond_batna(agent, decision.proposed_terms, issues)
            if beyond_idx is not None:
                bad_issue = issues[beyond_idx]
                field = ISSUE_TO_FIELD[bad_issue.id]
                errors.append(
                    f"Proposed {bad_issue.id} ({getattr(decision.proposed_terms, field)}) "
                    f"crosses walk-away limit ({getattr(agent.batna, field)})"
                )

    # Action-specific validation
    if decision.action == "accept":
        if decision.proposed_terms is not None:
            errors.append("accept action must not include proposed_terms")

        # Accept must match current offer and stay within agent BATNA
        if context.current_offer is not None:
            current = context.current_offer
            proposed = decision.proposed_terms

            # If no proposed_terms, it's implicitly accepting current
            # If proposed_terms provided, must match current exactly
            if proposed:
                for issue in issues:
                    field = ISSUE_TO_FIELD[issue.id]
                    if getattr(current, field) != getattr(proposed, field):
                        errors.append(
                            f"accept proposed_terms {issue.id} ({getattr(proposed, field)}) "
                            f"does not match current offer ({getattr(current, field)})"
                        )
            if agent is not None:
                beyond_idx = first_issue_beyond_batna(agent, current, issues)
                if beyond_idx is not None:
                    bad_issue = issues[beyond_idx]
                    field = ISSUE_TO_FIELD[bad_issue.id]
                    errors.append(
                        f"Cannot accept offer: {bad_issue.id} ({getattr(current, field)}) "
                        f"crosses walk-away limit ({getattr(agent.batna, field)})"
                    )
                for issue in issues:
                    errors.extend(
                        stated_constraint_errors(
                            agent.constraints,
                            agent.role,
                            issue.id,
                            getattr(current, ISSUE_TO_FIELD[issue.id]),
                        )
                    )

    elif decision.action == "reject":
        if decision.proposed_terms is not None:
            errors.append("reject action must not include proposed_terms")

    elif decision.action == "message":
        if decision.proposed_terms is not None:
            errors.append("message action must not include proposed_terms")

    elif decision.action == "counter":
        if decision.proposed_terms is None:
            errors.append("counter action must include proposed_terms")

    elif decision.action == "open":
        if decision.proposed_terms is None:
            errors.append("open action must include proposed_terms")
        if context.current_offer is not None:
            errors.append("open action only valid when no current offer exists")

    if context.current_offer is None and decision.action != "open":
        errors.append("the opening turn must use the open action")

    return ValidationResult(is_valid=len(errors) == 0, errors=errors)


__all__ = ["ValidationResult", "normalize_budget_terms", "validate_terms", "validate_decision"]