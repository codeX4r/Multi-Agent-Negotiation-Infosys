"""LLM-Powered Agent Reasoning Engine for the Negotiation Arena backend.

Each negotiating agent receives its persona (role, personality, skill level),
goals (ideal targets and issue weights), private constraints (walk-away/BATNA
limits and scenario rules), and the full public conversation history to
generate contextually reasoned decisions, offers, and public messages.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from math import isclose
from typing import Any, Literal, Optional

from llm_wording_engine import Turn, WordingEngine, WordingRequest
from llm_wording_engine.schema import AgentProfile as WordingAgentProfile
from llm_wording_engine.schema import Issue as WordingIssue

from .evaluation import _beyond_batna, utility
from .llm_client import LLMClient, make_client
from .messages import write_message
from .models import (
    AgentProfile,
    Decision,
    IssueTermField,
    NegotiationContext,
    NegotiationIssue,
    SumConstraint,
    Terms,
)

ISSUE_META: dict[str, tuple[str, str, float, float, float]] = {
    "price": ("Price", "INR", 900_000.0, 1_300_000.0, 10_000.0),
    "delivery": ("Delivery time", "days", 10.0, 45.0, 1.0),
    "warranty": ("Warranty", "months", 6.0, 36.0, 6.0),
    "payment": ("Payment period", "days", 0.0, 60.0, 15.0),
    "salary": ("Salary", "LPA", 12.0, 24.0, 0.5),
    "bonus": ("Bonus", "LPA", 0.0, 3.0, 0.25),
    "start": ("Joining time", "weeks", 2.0, 12.0, 1.0),
    "remote": ("Remote work", "days/week", 0.0, 5.0, 1.0),
    "eng": ("Engineering budget", "lakhs", 8.0, 34.0, 1.0),
    "mkt": ("Marketing budget", "lakhs", 6.0, 30.0, 1.0),
    "ops": ("Operations budget", "lakhs", 5.0, 28.0, 1.0),
    "timeline": ("Project timeline", "months", 3.0, 9.0, 1.0),
}

SCENARIO_ISSUE_IDS: dict[str, list[str]] = {
    "vendor": ["price", "delivery", "warranty", "payment"],
    "job": ["salary", "bonus", "start", "remote"],
    "budget": ["eng", "mkt", "ops", "timeline"],
}

WEIGHT_ALIASES: dict[str, str] = {
    "salary": "price",
    "bonus": "warranty",
    "start": "delivery",
    "remote": "payment",
    "eng": "price",
    "mkt": "payment",
    "ops": "warranty",
    "timeline": "delivery",
}

SKILL_PERSONA_NOTES: dict[str, str] = {
    "novice": "You focus on immediate headline terms and may overlook subtle multi-issue trade-offs.",
    "skilled": "You balance multi-issue trade-offs thoughtfully while protecting your core priorities.",
    "expert": "You track opponent concession patterns closely across rounds and craft value-creating package trades.",
}


@dataclass
class AgentTurnResult:
    """Output of a single agent reasoning step."""

    decision: Literal["open", "accept", "counter", "reject"]
    utility: float
    offer: Optional[Terms]
    reasoning: str
    message: str
    tone: Literal["firm", "warm", "wary", "neutral"] = "neutral"
    source: Literal["llm", "offline", "fallback"] = "offline"
    provider: str = "offline"
    model: str = "rule-based"
    guardrail_notes: list[str] = field(default_factory=list)


def _issue_specs(
    scenario: str,
    issues: Optional[list[NegotiationIssue]] = None,
) -> list[NegotiationIssue]:
    if issues is not None:
        return issues
    return [
        NegotiationIssue(
            id=issue_id,
            min=ISSUE_META[issue_id][2],
            max=ISSUE_META[issue_id][3],
            step=ISSUE_META[issue_id][4],
            derived=(scenario == "budget" and issue_id == "ops"),
        )
        for issue_id in SCENARIO_ISSUE_IDS[scenario]
    ]


def terms_to_issue_dict(terms: Optional[Terms], scenario: str) -> Optional[dict[str, float]]:
    """Convert backend Terms (which uses serialized field names) into canonical issue-ID keys."""
    if terms is None:
        return None
    out: dict[str, float] = {}
    for issue_id in SCENARIO_ISSUE_IDS[scenario]:
        field_name = IssueTermField[issue_id]
        val = getattr(terms, field_name, None)
        if val is not None:
            out[issue_id] = float(val)
    return out or None


def _snap_to_issue(issue: NegotiationIssue, value: float) -> float:
    clamped = max(float(issue.min), min(float(issue.max), float(value)))
    units = round((clamped - float(issue.min)) / float(issue.step))
    snapped = float(issue.min) + units * float(issue.step)
    snapped = max(float(issue.min), min(float(issue.max), snapped))
    if float(snapped).is_integer():
        return int(snapped)
    return round(snapped, 4)


def _within_agent_limit(agent: AgentProfile, issue: NegotiationIssue, value: float) -> float:
    field_name = IssueTermField[issue.id]
    ideal = getattr(agent.target, field_name)
    limit = getattr(agent.batna, field_name)
    if ideal is None or limit is None:
        return value
    if ideal > limit and value < limit:
        return float(limit)
    if ideal < limit and value > limit:
        return float(limit)
    if ideal == limit and value != limit:
        return float(limit)
    return value


def _issue_dict_to_terms(
    raw_offer: dict[str, Any],
    scenario: str,
    agent: AgentProfile,
    issues: Optional[list[NegotiationIssue]] = None,
    constraint: Optional[SumConstraint] = None,
    fallback_terms: Optional[Terms] = None,
) -> tuple[Terms, list[str]]:
    """Validate, clamp, snap, and convert canonical issue dict into backend Terms."""
    notes: list[str] = []
    specs = _issue_specs(scenario, issues)
    specs_by_id = {spec.id: spec for spec in specs}
    ref_terms = fallback_terms or agent.target

    values: dict[str, float] = {}
    for spec in specs:
        if constraint is not None and spec.id == constraint.derived:
            continue
        field_name = IssueTermField[spec.id]
        raw_val = raw_offer.get(spec.id)
        if raw_val is None:
            raw_val = raw_offer.get(field_name)
        if raw_val is None:
            val = float(getattr(ref_terms, field_name))
            notes.append(f"{spec.id}: missing in LLM offer, kept reference value {val}")
        else:
            try:
                val = float(str(raw_val).replace(",", ""))
            except ValueError:
                val = float(getattr(ref_terms, field_name))
                notes.append(f"{spec.id}: non-numeric value '{raw_val}', kept reference value {val}")

        bounded = _within_agent_limit(agent, spec, val)
        if bounded != val:
            notes.append(f"{spec.id}: {val} crossed agent walk-away limit, pulled back to {bounded}")
        snapped = _snap_to_issue(spec, bounded)
        # Re-check agent limit after snapping (in case rounding crossed limit).
        rechecked = _within_agent_limit(agent, spec, float(snapped))
        if rechecked != float(snapped):
            snapped = _snap_to_issue(spec, rechecked)
        values[spec.id] = snapped

    if constraint is not None:
        derived_spec = specs_by_id[constraint.derived]
        derived_field = IssueTermField[constraint.derived]
        derived_ideal = float(getattr(agent.target, derived_field))
        derived_limit = float(getattr(agent.batna, derived_field))
        derived_lo = max(float(derived_spec.min), min(derived_ideal, derived_limit))
        derived_hi = min(float(derived_spec.max), max(derived_ideal, derived_limit))

        def current_derived() -> float:
            return float(constraint.total) - sum(float(values[i]) for i in constraint.of)

        ops_val = current_derived()
        if ops_val < derived_lo or ops_val > derived_hi:
            # Adjust unconstrained components toward reference terms / valid bounds so ops fits.
            adjustable = sorted(constraint.of, key=lambda iid: agent.weights.get(iid, 0.0))
            for iid in adjustable:
                ops_val = current_derived()
                if derived_lo <= ops_val <= derived_hi:
                    break
                spec = specs_by_id[iid]
                field_name = IssueTermField[iid]
                ideal = float(getattr(agent.target, field_name))
                limit = float(getattr(agent.batna, field_name))
                iid_lo = max(float(spec.min), min(ideal, limit))
                iid_hi = min(float(spec.max), max(ideal, limit))
                need_delta = (derived_lo - ops_val) if ops_val < derived_lo else (derived_hi - ops_val)
                # Decreasing values[iid] increases derived_val by the same amount.
                target_iid = float(values[iid]) - need_delta
                clamped_iid = max(iid_lo, min(iid_hi, target_iid))
                values[iid] = _snap_to_issue(spec, clamped_iid)

            ops_val = current_derived()
            if not (derived_lo <= ops_val <= derived_hi):
                # Fallback to guaranteed-valid reference terms.
                notes.append("sum constraint could not be satisfied from LLM values; used valid reference terms")
                return ref_terms, notes

        values[constraint.derived] = _snap_to_issue(derived_spec, ops_val)
        total_check = sum(float(values[i]) for i in constraint.of) + float(values[constraint.derived])
        if not isclose(total_check, float(constraint.total), abs_tol=1e-6):
            notes.append("sum constraint rounding fallback applied")
            return ref_terms, notes

    term_kwargs: dict[str, Any] = {
        IssueTermField[issue_id]: val for issue_id, val in values.items()
    }
    if scenario == "vendor" and "payment" not in values:
        term_kwargs["payment_days"] = agent.target.payment_days
    return Terms.model_validate(term_kwargs), notes


def _analyze_history(
    agent: AgentProfile,
    context: NegotiationContext,
    issues: list[NegotiationIssue],
) -> str:
    """Summarize opponent movements from the public conversation history."""
    if not context.conversation_history:
        return "Opening turn: no prior offers on record; anchoring with my target terms."

    opponent_offers: list[dict[str, float]] = []
    for entry in context.conversation_history:
        if entry.get("speaker_id") != agent.id and entry.get("offer"):
            converted: dict[str, float] = {}
            for issue in issues:
                field_name = IssueTermField[issue.id]
                raw = entry["offer"].get(field_name, entry["offer"].get(issue.id))
                if raw is not None:
                    converted[issue.id] = float(raw)
            if converted:
                opponent_offers.append(converted)

    if len(opponent_offers) < 2:
        last_entry = context.conversation_history[-1]
        return (
            f"Reviewing {len(context.conversation_history)} prior turn(s); "
            f"latest move by {last_entry.get('speaker', 'counterpart')}."
        )

    prev_offer, curr_offer = opponent_offers[-2], opponent_offers[-1]
    movements: list[str] = []
    for issue in issues:
        if issue.id in prev_offer and issue.id in curr_offer and prev_offer[issue.id] != curr_offer[issue.id]:
            field_name = IssueTermField[issue.id]
            ideal = float(getattr(agent.target, field_name))
            limit = float(getattr(agent.batna, field_name))
            toward_me = (curr_offer[issue.id] - prev_offer[issue.id]) * (ideal - limit) > 0
            label = ISSUE_META[issue.id][0]
            movements.append(f"{label} ({'conceded toward me' if toward_me else 'moved away'})")

    if not movements:
        return "Counterpart held their previous terms without new concessions."
    return "Counterpart adjusted " + ", ".join(movements) + "."


class AgentReasoningEngine:
    """Generates contextually reasoned offers, reasoning, and public messages per turn."""

    def __init__(
        self,
        provider: str = "auto",
        model: Optional[str] = None,
        temperature: float = 0.7,
        client: Optional[LLMClient] = None,
    ) -> None:
        self.client = client if client is not None else make_client(
            provider=provider, model=model, temperature=temperature
        )
        self.engine = WordingEngine(
            provider="offline" if self.client is None else self.client.provider,
            model=model,
            temperature=temperature,
            client=self.client,
        )

    @property
    def is_llm_active(self) -> bool:
        return self.client is not None

    def build_wording_request(
        self,
        agent: AgentProfile,
        context: NegotiationContext,
        issues: Optional[list[NegotiationIssue]] = None,
        constraint: Optional[SumConstraint] = None,
        decision_hint: Optional[str] = None,
        is_opening: bool = False,
    ) -> WordingRequest:
        """Assemble persona, goals, constraints, and full public history into a WordingRequest."""
        specs = _issue_specs(context.scenario, issues)
        wording_issues: list[WordingIssue] = []

        for spec in specs:
            field_name = IssueTermField[spec.id]
            ideal = getattr(agent.target, field_name)
            limit = getattr(agent.batna, field_name)
            if ideal is None or limit is None:
                continue
            label, unit, _, _, _ = ISSUE_META[spec.id]
            weight_key = WEIGHT_ALIASES.get(spec.id, spec.id)
            weight = float(agent.weights.get(spec.id, agent.weights.get(weight_key, 1.0)))
            wording_issues.append(
                WordingIssue(
                    id=spec.id,
                    label=label,
                    ideal=float(ideal),
                    limit=float(limit),
                    weight=weight,
                    unit=unit,
                    min=float(spec.min),
                    max=float(spec.max),
                    step=float(spec.step),
                )
            )

        total_weight = sum(max(0.0, i.weight) for i in wording_issues)
        if total_weight <= 0 and wording_issues:
            for i in wording_issues:
                i.weight = 1.0 / len(wording_issues)
        else:
            for i in wording_issues:
                i.weight = max(0.0, i.weight) / total_weight

        sorted_issues = sorted(wording_issues, key=lambda i: i.weight, reverse=True)
        goals = [
            f"Target {i.label}: {i.ideal:g} {i.unit} (priority weight {round(i.weight * 100)}%)."
            for i in sorted_issues
        ]
        constraints = [
            f"Walk-away limit for {i.label}: {i.limit:g} {i.unit} "
            f"(valid range {i.min:g}..{i.max:g}, step {i.step:g})."
            for i in wording_issues
        ]
        if constraint is not None:
            source_labels = " + ".join(ISSUE_META[iid][0] for iid in constraint.of)
            derived_label = ISSUE_META[constraint.derived][0]
            constraints.append(
                f"Mandatory budget rule: {source_labels} + {derived_label} must equal {constraint.total:g} lakhs."
            )

        # Public conversation history only (never leak private reasoning from other agents).
        history: list[Turn] = []
        for entry in context.conversation_history:
            raw_offer = entry.get("offer")
            canonical_offer: Optional[dict[str, float]] = None
            if isinstance(raw_offer, dict):
                canonical_offer = {}
                for spec in specs:
                    field_name = IssueTermField[spec.id]
                    val = raw_offer.get(field_name, raw_offer.get(spec.id))
                    if val is not None:
                        canonical_offer[spec.id] = float(val)
            history.append(
                Turn(
                    speaker=str(entry.get("speaker", "Unknown")),
                    message=str(entry.get("message", "")),
                    offer=canonical_offer,
                    decision=entry.get("decision"),
                    round=entry.get("round"),
                )
            )

        skill_note = SKILL_PERSONA_NOTES.get(agent.skill, "")
        wording_agent = WordingAgentProfile(
            id=agent.id,
            name=agent.role,
            role=agent.role,
            personality=agent.personality,
            persona=f"You are a {agent.skill} negotiator representing {agent.role}. {skill_note}".strip(),
            goals=goals,
            constraints=constraints,
            issues=wording_issues,
            batna="Your walk-away alternative is defined by your private limits; do not accept worse.",
            batna_utility=0.3,
        )

        offer_on_table = None if is_opening else terms_to_issue_dict(context.current_offer, context.scenario)
        offer_by = None if is_opening else context.offer_by

        return WordingRequest(
            agent=wording_agent,
            scenario=context.scenario,
            history=history,
            offer_on_table=offer_on_table,
            offer_by=offer_by,
            round=context.round_number,
            max_rounds=context.max_rounds,
            decision_hint=decision_hint,
        )

    def reason_turn(
        self,
        agent: AgentProfile,
        context: NegotiationContext,
        issues: Optional[list[NegotiationIssue]] = None,
        constraint: Optional[SumConstraint] = None,
        eval_decision: Optional[Decision] = None,
        is_opening: bool = False,
        counter_index: int = 0,
        issue_index: Optional[int] = None,
        deal_reached: bool = False,
    ) -> AgentTurnResult:
        """Run one reasoning step for an agent using LLM (when active) + guardrails."""
        specs = _issue_specs(context.scenario, issues)
        eval_issues = issues if issues is not None else None
        table_utility = utility(agent, context.current_offer, eval_issues)

        if self.is_llm_active:
            # Let the LLM reason autonomously unless evaluation already hit a final-round hard reject.
            hint = None
            if not is_opening and eval_decision is not None and eval_decision.decision == "reject":
                hint = "reject"

            req = self.build_wording_request(
                agent=agent,
                context=context,
                issues=issues,
                constraint=constraint,
                decision_hint=hint,
                is_opening=is_opening,
            )
            res = self.engine.reason(req)
            if res.source == "llm":
                notes = list(res.guardrail_notes)
                if is_opening:
                    offer_terms, offer_notes = _issue_dict_to_terms(
                        res.offer or {},
                        context.scenario,
                        agent,
                        issues=issues,
                        constraint=constraint,
                        fallback_terms=agent.target,
                    )
                    notes.extend(offer_notes)
                    return AgentTurnResult(
                        decision="open",
                        utility=utility(agent, offer_terms, eval_issues),
                        offer=offer_terms,
                        reasoning=res.reasoning,
                        message=res.message,
                        tone=res.tone,  # type: ignore[arg-type]
                        source="llm",
                        provider=res.provider,
                        model=res.model,
                        guardrail_notes=notes,
                    )

                decision = res.decision
                # Extra BATNA guardrail on acceptance using backend utility/BATNA rules.
                if decision == "accept" and _beyond_batna(agent, context.current_offer, eval_issues):
                    notes.append("table offer crossed agent walk-away limit; converted accept to counter")
                    decision = "counter"

                if decision == "accept":
                    return AgentTurnResult(
                        decision="accept",
                        utility=table_utility,
                        offer=None,
                        reasoning=res.reasoning,
                        message=res.message,
                        tone=res.tone,  # type: ignore[arg-type]
                        source="llm",
                        provider=res.provider,
                        model=res.model,
                        guardrail_notes=notes,
                    )

                if decision == "reject":
                    return AgentTurnResult(
                        decision="reject",
                        utility=table_utility,
                        offer=None,
                        reasoning=res.reasoning,
                        message=res.message,
                        tone=res.tone,  # type: ignore[arg-type]
                        source="llm",
                        provider=res.provider,
                        model=res.model,
                        guardrail_notes=notes,
                    )

                fallback_terms = (
                    eval_decision.counter_offer
                    if eval_decision and eval_decision.counter_offer is not None
                    else (context.previous_offer or agent.target)
                )
                offer_terms, offer_notes = _issue_dict_to_terms(
                    res.offer or {},
                    context.scenario,
                    agent,
                    issues=issues,
                    constraint=constraint,
                    fallback_terms=fallback_terms,
                )
                notes.extend(offer_notes)
                return AgentTurnResult(
                    decision="counter",
                    utility=table_utility,
                    offer=offer_terms,
                    reasoning=res.reasoning,
                    message=res.message,
                    tone=res.tone,  # type: ignore[arg-type]
                    source="llm",
                    provider=res.provider,
                    model=res.model,
                    guardrail_notes=notes,
                )

        # Deterministic offline / fallback path (preserves evaluation.py + write_message contracts).
        tone = {"aggressive": "firm", "collaborative": "warm", "risk_averse": "wary"}[agent.personality]
        history_note = _analyze_history(agent, context, specs)
        top_issue_id = max(specs, key=lambda s: agent.weights.get(s.id, 0.0)).id
        top_label = ISSUE_META[top_issue_id][0]

        if is_opening:
            opening_terms = agent.target
            return AgentTurnResult(
                decision="open",
                utility=utility(agent, opening_terms, eval_issues),
                offer=opening_terms,
                reasoning=f"Opening with my ideal terms, prioritizing {top_label}. {history_note}",
                message=write_message(agent, "open", opening_terms),
                tone=tone,  # type: ignore[arg-type]
                source="offline",
                provider="offline",
                model="rule-based",
            )

        assert eval_decision is not None
        terms_for_msg = (
            context.current_offer if eval_decision.decision == "reject" else eval_decision.counter_offer
        )
        msg = write_message(
            agent,
            eval_decision.decision,
            terms_for_msg,
            counter_index=counter_index,
            issue_index=issue_index,
            deal_reached=deal_reached,
        )
        # Preserve custom reasoning strings (e.g. mocked Decisions in tests), enrich default evaluator lines.
        base_reasoning = eval_decision.reasoning
        if base_reasoning.startswith(("Utility ", "Offer is ")):
            contextual_reasoning = (
                f"{base_reasoning} {history_note} Protecting {top_label} (round {context.round_number}/{context.max_rounds})."
            )
        else:
            contextual_reasoning = base_reasoning

        return AgentTurnResult(
            decision=eval_decision.decision,
            utility=eval_decision.utility,
            offer=eval_decision.counter_offer,
            reasoning=contextual_reasoning,
            message=msg,
            tone=tone,  # type: ignore[arg-type]
            source="offline" if self.client is None else "fallback",
            provider="offline" if self.client is None else self.client.provider,
            model="rule-based" if self.client is None else self.client.model,
        )
