"""Turn-by-turn Human vs AI negotiation & evaluation engine (Milestone 3).

Provides separate evaluation (`evaluate_human_turn`) and AI negotiation
(`run_ai_turns`) execution steps with clear terminal logging for demos,
while keeping `step_human_negotiation` backward-compatible.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Optional

from app.engine import llm_provider
from app.engine.analytics import analyze_zopa, pareto_efficiency
from app.engine.evaluation import evaluate_offer, first_issue_beyond_batna, utility
from app.engine.llm_agent import LLMAgent
from app.engine.messages import write_message
from app.engine.validation import validate_decision, validate_terms
from app.models import (
    AgentProfile,
    IssueTermField,
    NegotiationConfig,
    NegotiationContext,
    NegotiationIssue,
    Terms,
)
from app.schemas.human_step import HumanStepRequest, HumanStepResponse
from app.schemas.llm_negotiation import LLMAgentConfig

logger = logging.getLogger(__name__)

_CLIMATE_BASE = {
    "stable": 0.12,
    "volatile": 0.32,
    "crisis": 0.55,
}

_FRONTEND_TO_TERM_FIELD = {
    "price": "price",
    "delivery": "delivery_days",
    "delivery_days": "delivery_days",
    "warranty": "warranty_months",
    "warranty_months": "warranty_months",
    "payment": "payment_days",
    "payment_days": "payment_days",
    "salary": "salary",
    "bonus": "bonus",
    "start": "start",
    "remote": "remote",
    "eng": "eng",
    "mkt": "mkt",
    "ops": "ops",
    "timeline": "timeline",
}

_SCENARIO_ISSUE_LABELS = {
    "vendor": "Price, Delivery, Warranty, and Payment terms",
    "job": "Salary, Signing Bonus, Start Date, and Remote Days",
    "budget": "Engineering, Marketing, Operations (₹50L total), and Timeline",
}

_NEGOTIATION_KEYWORDS = {
    "price", "cost", "delivery", "days", "warranty", "months", "payment", "net",
    "salary", "ctc", "lakh", "lakhs", "bonus", "joining", "start", "remote", "wfh",
    "budget", "engineering", "eng", "marketing", "mkt", "operations", "ops", "timeline",
    "offer", "counter", "deal", "accept", "reject", "terms", "discount", "concede",
    "concession", "margin", "batna", "walk", "negotiate", "negotiation", "proposal",
    "agree", "agreement", "split", "allocation", "value", "utility", "round",
}

_GREETING_PATTERNS = re.compile(
    r"^(hi+|hello+|hey+|hlo+|yo+|namaste|good\s+(morning|afternoon|evening)|"
    r"how\s+are\s+you(\s+doing)?|what'?s\s+up|sup|howdy|greetings|thanks|thank\s+you)[!?. ,]*$",
    re.IGNORECASE,
)


def _classify_human_chat(text: str) -> str:
    """Classify a text-only human message as 'greeting', 'off_topic', or 'negotiation_chat'."""
    cleaned = (text or "").strip()
    if not cleaned:
        return "off_topic"
    if _GREETING_PATTERNS.match(cleaned):
        return "greeting"
    tokens = set(re.findall(r"[a-zA-Z]+", cleaned.lower()))
    if tokens & _NEGOTIATION_KEYWORDS:
        return "negotiation_chat"
    return "off_topic"


def _format_table_summary(on_table: Optional[Terms], scenario: str) -> str:
    """Format current table terms concisely for in-table AI replies."""
    if on_table is None:
        return ""
    data = on_table.model_dump(exclude_none=True)
    if scenario == "vendor":
        return (
            f"₹{int(data.get('price', 0)):,}, {data.get('delivery_days')}d delivery, "
            f"{data.get('warranty_months')}m warranty, Net {data.get('payment_days')}d"
        )
    if scenario == "job":
        return (
            f"₹{data.get('salary')} LPA salary, ₹{data.get('bonus')}L bonus, "
            f"{data.get('start')}w start, {data.get('remote')}d/wk remote"
        )
    if scenario == "budget":
        return (
            f"Eng ₹{data.get('eng')}L, Mkt ₹{data.get('mkt')}L, "
            f"Ops ₹{data.get('ops')}L, {data.get('timeline')}m timeline"
        )
    return ", ".join(f"{k}={v}" for k, v in data.items())


def _build_table_redirect_reply(
    human_text: str,
    scenario: str,
    on_table: Optional[Terms],
) -> str:
    """Generate an in-character negotiation table reply steering off-topic/greeting chat back to the deal."""
    kind = _classify_human_chat(human_text)
    issues_label = _SCENARIO_ISSUE_LABELS.get(scenario, "the negotiation issues")
    table_summary = _format_table_summary(on_table, scenario)

    if kind == "greeting":
        if table_summary:
            return (
                f"Hello! I'm doing well, thanks. Let's talk about the negotiation—we currently have "
                f"({table_summary}) on the table. Would you like to accept those terms or send a "
                f"counter-offer on {issues_label}?"
            )
        return (
            f"Hello! I'm doing well, thanks. Let's talk about the negotiation—please use Counter "
            f"to submit your opening offer on {issues_label}."
        )

    if kind == "off_topic":
        if re.fullmatch(r"[₹$,.\d\s]+", (human_text or "").strip()):
            range_hint = {
                "vendor": "Price must be between ₹9,00,000 and ₹13,00,000 (in ₹10,000 steps)",
                "job": "Salary must be between ₹12 LPA and ₹24 LPA",
                "budget": "Engineering (₹8L–₹34L), Marketing (₹6L–₹30L), and Operations must sum to ₹50L",
            }.get(scenario, "within the allowed issue bounds")
            return (
                f"That number is outside the valid range for this table ({range_hint}). "
                f"Use Counter or enter a valid figure on {issues_label}."
            )
        if table_summary:
            return (
                f"Let's talk about the negotiation, not unrelated topics or questions. "
                f"We currently have ({table_summary}) on the table—please review it and either "
                f"Accept or use Counter to propose terms on {issues_label}."
            )
        return (
            f"Let's talk about the negotiation, not unrelated topics or questions. "
            f"Please use Counter to submit a concrete proposal on {issues_label} so we can move forward."
        )

    if table_summary:
        return (
            f"I hear your point on the terms. Right now ({table_summary}) is on the table—"
            f"use the Counter button to propose specific numbers on {issues_label}, or click Accept to close the deal."
        )
    return (
        f"Understood. Please use the Counter button to put concrete numbers on the table for "
        f"{issues_label} so we can evaluate your proposal."
    )


def _raw_to_terms(raw: dict[str, Any], scenario: str) -> Terms:
    """Convert raw offer dictionary (UI or canonical keys) into validated Terms."""
    mapped: dict[str, Any] = {}
    for key, val in raw.items():
        if val is None:
            continue
        target_field = _FRONTEND_TO_TERM_FIELD.get(key, key)
        if target_field in Terms.model_fields:
            mapped[target_field] = val

    if scenario == "budget" and "eng" in mapped and "mkt" in mapped and "ops" not in mapped:
        mapped["ops"] = round(50.0 - float(mapped["eng"]) - float(mapped["mkt"]), 4)

    return Terms(**mapped)


def _empty_offer(scenario: str) -> Terms:
    if scenario == "vendor":
        return Terms(price=0, delivery_days=0, warranty_months=0, payment_days=0)
    if scenario == "job":
        return Terms(salary=0, bonus=0, start=0, remote=0)
    if scenario == "budget":
        return Terms(eng=20, mkt=15, ops=15, timeline=0)
    return Terms()


def _party_to_llm_config(party, issues: list[NegotiationIssue]) -> LLMAgentConfig:
    target_dict = {IssueTermField[i.id]: party.target[i.id] for i in issues}
    walk_away_dict = {IssueTermField[i.id]: party.walk_away[i.id] for i in issues}
    return LLMAgentConfig(
        agent_id=party.id,
        role=party.role,
        personality=party.personality,
        skill_level=party.skill,
        target=Terms(**target_dict),
        walk_away=Terms(**walk_away_dict),
        weights=party.weights,
    )


def _compute_climate_pressure(
    climate: str,
    round_no: int,
    max_rounds: int,
    stalled_rounds: int,
) -> float:
    base = _CLIMATE_BASE.get(climate, 0.32)
    progress = min(1.0, max(0.0, (round_no - 1) / max(1, max_rounds - 1)))
    stall_boost = min(0.25, stalled_rounds * 0.06)
    return round(min(1.0, base + 0.35 * progress + stall_boost), 3)


def _build_runtime_context(req: HumanStepRequest):
    config: NegotiationConfig = req.config
    issues = config.issues
    party_order = [p.id for p in config.parties]
    opener_idx = party_order.index(config.opener_id)
    party_order = party_order[opener_idx:] + party_order[:opener_idx]

    if req.human_party_id not in party_order:
        raise ValueError(f"human_party_id '{req.human_party_id}' is not in configured parties.")

    role_by_id = {p.id: p.role for p in config.parties}
    agent_profiles: dict[str, AgentProfile] = {}
    for party in config.parties:
        target_terms = Terms(**{IssueTermField[i.id]: party.target[i.id] for i in issues})
        batna_terms = Terms(**{IssueTermField[i.id]: party.walk_away[i.id] for i in issues})
        agent_profiles[party.id] = AgentProfile(
            id=party.id,
            role=party.role,
            personality=party.personality,
            skill=party.skill,
            wants_higher_price=party.role.lower() in ("vendor", "supplier", "seller"),
            target=target_terms,
            batna=batna_terms,
            weights=party.weights,
        )

    on_table: Optional[Terms] = (
        _raw_to_terms(req.table_offer, req.scenario) if req.table_offer else None
    )
    last_offers: dict[str, Optional[Terms]] = {
        pid: (_raw_to_terms(raw, req.scenario) if raw else None)
        for pid, raw in req.last_offers_by_party.items()
    }
    for pid in party_order:
        last_offers.setdefault(pid, None)

    return config, issues, party_order, role_by_id, agent_profiles, on_table, last_offers


def _finalize_response(
    req: HumanStepRequest,
    config: NegotiationConfig,
    issues: list[NegotiationIssue],
    agent_profiles: dict[str, AgentProfile],
    status: str,
    outcome: Optional[str],
    outcome_reason: Optional[str],
    waiting_human: bool,
    round_no: int,
    turn_idx: int,
    on_table: Optional[Terms],
    last_proposer_id: Optional[str],
    approvals: set[str],
    last_offers: dict[str, Optional[Terms]],
    new_entries: list[dict[str, Any]],
    transcript: list[dict[str, Any]],
    stalled_rounds: int,
) -> HumanStepResponse:
    profiles_list = [agent_profiles[p.id] for p in config.parties]
    utilities = {
        p.id: round(utility(agent_profiles[p.id], on_table, issues), 4) if on_table else 0.0
        for p in config.parties
    }
    zopa_report = analyze_zopa(profiles_list, issues)
    pareto_report = (
        pareto_efficiency(profiles_list, on_table, issues)
        if on_table is not None
        else None
    )
    climate_pressure = _compute_climate_pressure(
        config.climate,
        min(round_no, config.rounds_limit),
        config.rounds_limit,
        stalled_rounds,
    )
    parties_summary = [
        {
            "id": p.id,
            "role": p.role,
            "personality": p.personality,
            "skill": p.skill,
            "human": p.id == req.human_party_id,
        }
        for p in config.parties
    ]
    return HumanStepResponse(
        status=status,  # type: ignore[arg-type]
        outcome=outcome,  # type: ignore[arg-type]
        outcome_reason=outcome_reason,
        waiting_human=waiting_human,
        round_number=min(round_no, config.rounds_limit),
        turn_index=turn_idx,
        table_offer=on_table.model_dump(exclude_none=True) if on_table else None,
        last_proposer_id=last_proposer_id,
        approvals=list(approvals),
        last_offers_by_party={
            pid: (t.model_dump(exclude_none=True) if t else {})
            for pid, t in last_offers.items()
            if t is not None
        },
        new_entries=new_entries,
        transcript=transcript,
        utilities=utilities,
        stalled_rounds=stalled_rounds,
        climate_pressure=climate_pressure,
        analytics={
            "zopa": zopa_report,
            "pareto": pareto_report,
        },
        parties=parties_summary,
    )


def evaluate_human_turn(req: HumanStepRequest) -> HumanStepResponse:
    """Evaluate a human participant's action (offer, accept, walk, or message) and compute metrics."""
    config, issues, party_order, role_by_id, agent_profiles, on_table, last_offers = (
        _build_runtime_context(req)
    )
    round_no = req.round_number
    turn_idx = req.turn_index % len(party_order)
    last_proposer_id = req.last_proposer_id
    approvals = set(req.approvals)
    transcript = [dict(entry) for entry in req.transcript]
    new_entries: list[dict[str, Any]] = []
    stalled_rounds = req.stalled_rounds

    def _advance_turn(had_new_offer: bool) -> None:
        nonlocal turn_idx, round_no, stalled_rounds
        turn_idx += 1
        if turn_idx >= len(party_order):
            turn_idx = 0
            stalled_rounds = 0 if had_new_offer else stalled_rounds + 1
            round_no += 1

    status = "running"
    outcome: Optional[str] = None
    outcome_reason: Optional[str] = None
    waiting_human = False

    if req.human_action is not None:
        current_actor = party_order[turn_idx]
        if current_actor != req.human_party_id:
            raise ValueError(f"Expected turn for '{current_actor}', not '{req.human_party_id}'.")

        human_profile = agent_profiles[req.human_party_id]
        human_role = role_by_id[req.human_party_id]
        act = req.human_action

        if act.type == "walk":
            u_val = round(utility(human_profile, on_table, issues), 4) if on_table else 0.0
            entry = {
                "round": round_no,
                "speaker": human_role,
                "speaker_id": req.human_party_id,
                "decision": "reject",
                "utility": u_val,
                "message": act.text or "I am walking away from this negotiation.",
                "offer": None,
                "reasoning": "Human participant chose to walk away.",
                "deal_reached": False,
                "human": True,
            }
            transcript.append(entry)
            new_entries.append(entry)
            status = "breakdown"
            outcome = "breakdown"
            outcome_reason = f"{human_role} (You) walked away at round {round_no}."

        elif act.type == "accept":
            if on_table is None or last_proposer_id == req.human_party_id:
                raise ValueError("There is no active offer from another party to accept.")
            approvals.add(req.human_party_id)
            deal_reached = len(approvals) == len(config.parties)
            u_val = round(utility(human_profile, on_table, issues), 4)
            entry = {
                "round": round_no,
                "speaker": human_role,
                "speaker_id": req.human_party_id,
                "decision": "accept",
                "utility": u_val,
                "message": act.text or "I accept these terms.",
                "offer": None,
                "reasoning": "Human participant accepted the offer on the table.",
                "deal_reached": deal_reached,
                "human": True,
            }
            transcript.append(entry)
            new_entries.append(entry)
            _advance_turn(had_new_offer=False)

            if deal_reached:
                status = "deal"
                outcome = "deal"
                outcome_reason = f"All parties accepted the offer at round {round_no}."

        elif act.type == "offer":
            if not act.terms:
                raise ValueError("Offer action requires issue terms.")
            proposed = _raw_to_terms(act.terms, req.scenario)
            val_errors = validate_terms(proposed, issues, config.constraint)
            if val_errors:
                raise ValueError("; ".join(val_errors))

            decision_kind = "open" if on_table is None else "counter"
            on_table = proposed
            last_offers[req.human_party_id] = proposed
            last_proposer_id = req.human_party_id
            approvals = {req.human_party_id}
            u_val = round(utility(human_profile, proposed, issues), 4)

            entry = {
                "round": round_no,
                "speaker": human_role,
                "speaker_id": req.human_party_id,
                "decision": decision_kind,
                "utility": u_val,
                "message": act.text or "Here is my proposal.",
                "offer": proposed.model_dump(exclude_none=True),
                "reasoning": "Human participant submitted terms.",
                "deal_reached": False,
                "human": True,
            }
            transcript.append(entry)
            new_entries.append(entry)
            _advance_turn(had_new_offer=True)

        elif act.type == "message":
            u_val = round(utility(human_profile, on_table, issues), 4) if on_table else 0.0
            human_entry = {
                "round": round_no,
                "speaker": human_role,
                "speaker_id": req.human_party_id,
                "decision": "message",
                "utility": u_val,
                "message": act.text or "…",
                "offer": None,
                "reasoning": "Human participant sent a message without changing terms.",
                "deal_reached": False,
                "human": True,
            }
            transcript.append(human_entry)
            new_entries.append(human_entry)

            next_ai_id = next((pid for pid in party_order if pid != req.human_party_id), None)
            if next_ai_id is not None:
                ai_profile = agent_profiles[next_ai_id]
                ai_role = role_by_id[next_ai_id]
                reply_text = _build_table_redirect_reply(
                    human_text=act.text or "",
                    scenario=req.scenario,
                    on_table=on_table,
                )
                ai_reply_entry = {
                    "round": round_no,
                    "speaker": ai_role,
                    "speaker_id": next_ai_id,
                    "decision": "message",
                    "utility": round(utility(ai_profile, on_table, issues), 4) if on_table else 0.0,
                    "message": reply_text,
                    "offer": None,
                    "reasoning": "Redirected off-topic or non-offer chat back to negotiation terms.",
                    "deal_reached": False,
                    "human": False,
                }
                transcript.append(ai_reply_entry)
                new_entries.append(ai_reply_entry)

            waiting_human = True

    resp = _finalize_response(
        req=req,
        config=config,
        issues=issues,
        agent_profiles=agent_profiles,
        status=status,
        outcome=outcome,
        outcome_reason=outcome_reason,
        waiting_human=waiting_human,
        round_no=round_no,
        turn_idx=turn_idx,
        on_table=on_table,
        last_proposer_id=last_proposer_id,
        approvals=approvals,
        last_offers=last_offers,
        new_entries=new_entries,
        transcript=transcript,
        stalled_rounds=stalled_rounds,
    )

    zopa_ok = resp.analytics.get("zopa", {}).get("deal_possible") if resp.analytics else None
    pareto_pct = (
        resp.analytics.get("pareto", {}).get("efficiency_score")
        if resp.analytics and resp.analytics.get("pareto")
        else None
    )
    print(
        "\n========================================================================\n"
        f"[EVALUATION API] POST /api/v1/evaluation/human-turn | scenario={req.scenario}\n"
        f"  Human Seat : {role_by_id[req.human_party_id]} ({req.human_party_id}) | "
        f"Action: {req.human_action.type if req.human_action else 'none'}\n"
        f"  Utility    : {resp.utilities.get(req.human_party_id, 0.0):.4f} | "
        f"ZOPA Deal Possible: {zopa_ok} | Pareto Score: {pareto_pct}\n"
        f"  Table Offer: {resp.table_offer}\n"
        f"  Status     : {resp.status} | waiting_human={resp.waiting_human}\n"
        "========================================================================",
        flush=True,
    )
    return resp


def run_ai_turns(req: HumanStepRequest) -> HumanStepResponse:
    """Advance AI counterparties' turns until control returns to the human seat or session ends."""
    config, issues, party_order, role_by_id, agent_profiles, on_table, last_offers = (
        _build_runtime_context(req)
    )

    provider = llm_provider.create_provider()
    if provider is None:
        raise RuntimeError("Live LLM provider is required (offline fallback disabled). Check LLM_PROVIDER and API keys in backend/.env.")
    llm_agents: dict[str, LLMAgent] = {}
    if True:
        for party in config.parties:
            if party.id == req.human_party_id:
                continue
            llm_agents[party.id] = LLMAgent(
                _party_to_llm_config(party, issues),
                provider,
                issues=issues,
                constraint=config.constraint,
            )

    round_no = req.round_number
    turn_idx = req.turn_index % len(party_order)
    last_proposer_id = req.last_proposer_id
    approvals = set(req.approvals)
    transcript = [dict(entry) for entry in req.transcript]
    new_entries: list[dict[str, Any]] = []
    stalled_rounds = req.stalled_rounds
    round_had_new_offer = False

    def _advance_turn() -> None:
        nonlocal turn_idx, round_no, stalled_rounds, round_had_new_offer
        turn_idx += 1
        if turn_idx >= len(party_order):
            turn_idx = 0
            stalled_rounds = 0 if round_had_new_offer else stalled_rounds + 1
            round_had_new_offer = False
            round_no += 1

    status = "running"
    outcome: Optional[str] = None
    outcome_reason: Optional[str] = None
    waiting_human = False
    counter_index = sum(1 for e in transcript if e.get("decision") in ("open", "counter"))

    print(
        "\n========================================================================\n"
        f"[NEGOTIATION API] POST /api/v1/negotiate/ai-turn | scenario={req.scenario} | round={round_no}",
        flush=True,
    )

    while status == "running" and not waiting_human:
        if round_no > config.rounds_limit:
            status = "deadlock"
            outcome = "deadlock"
            outcome_reason = f"No agreement was reached within {config.rounds_limit} rounds."
            break

        if stalled_rounds >= config.deadlock_after_stalled_rounds and on_table is not None:
            status = "deadlock"
            outcome = "deadlock"
            outcome_reason = (
                f"Negotiation deadlocked after {stalled_rounds} stalled rounds without new offers."
            )
            break

        speaker_id = party_order[turn_idx]

        if speaker_id == req.human_party_id:
            waiting_human = True
            break

        if on_table is not None and speaker_id in approvals:
            _advance_turn()
            continue

        speaker_profile = agent_profiles[speaker_id]
        speaker_role = role_by_id[speaker_id]

        # AI Opening Move (when table is empty)
        if on_table is None:
            proposed_open: Terms = speaker_profile.target
            open_msg = write_message(speaker_profile, "open", proposed_open)
            open_reason = f"Opening with {speaker_role}'s target terms."

            if speaker_id in llm_agents:
                try:
                    open_ctx = NegotiationContext(
                        scenario=req.scenario,
                        round_number=round_no,
                        max_rounds=config.rounds_limit,
                        current_offer=_empty_offer(req.scenario),
                        previous_offer=None,
                        conversation_history=transcript.copy(),
                    )
                    llm_open = llm_agents[speaker_id].decide(open_ctx)
                    if llm_open.proposed_terms is not None:
                        check_errors = validate_terms(llm_open.proposed_terms, issues, config.constraint)
                        if not check_errors:
                            proposed_open = llm_open.proposed_terms
                            open_msg = llm_open.message
                            open_reason = llm_open.reasoning_summary
                except Exception as exc:
                    raise RuntimeError(f"Live LLM open failed for {speaker_id}: {exc}") from exc

            on_table = proposed_open
            last_offers[speaker_id] = proposed_open
            last_proposer_id = speaker_id
            approvals = {speaker_id}
            round_had_new_offer = True
            counter_index += 1
            u_open = round(utility(speaker_profile, proposed_open, issues), 4)

            entry = {
                "round": round_no,
                "speaker": speaker_role,
                "speaker_id": speaker_id,
                "decision": "open",
                "utility": u_open,
                "message": open_msg,
                "offer": proposed_open.model_dump(exclude_none=True),
                "reasoning": open_reason,
                "deal_reached": False,
                "human": False,
            }
            transcript.append(entry)
            new_entries.append(entry)
            print(
                f"  -> AI Agent : {speaker_role} ({speaker_id}) | Action: OPEN | Utility: {u_open:.4f}\n"
                f"     Offer    : {entry['offer']}",
                flush=True,
            )
            _advance_turn()
            continue

        # AI Response to existing offer
        context = NegotiationContext(
            scenario=req.scenario,
            round_number=round_no,
            max_rounds=config.rounds_limit,
            current_offer=on_table,
            previous_offer=last_offers[speaker_id],
            conversation_history=transcript.copy(),
        )

        action: Optional[str] = None
        message: str = ""
        reasoning: str = ""
        proposed_terms: Optional[Terms] = None
        turn_utility: float = 0.0

        if speaker_id in llm_agents:
            try:
                decision = llm_agents[speaker_id].decide(context)
                val = validate_decision(
                    decision,
                    context,
                    issues,
                    config.constraint,
                    agent=speaker_profile,
                )
                if val.is_valid:
                    action = decision.action
                    message = decision.message
                    reasoning = decision.reasoning_summary
                    proposed_terms = decision.proposed_terms
                    turn_utility = utility(
                        speaker_profile,
                        proposed_terms if action == "counter" and proposed_terms else on_table,
                        issues,
                    )
            except Exception as exc:
                raise RuntimeError(f"Live LLM turn failed for {speaker_id}: {exc}") from exc

        if action is None:
            eval_dec = evaluate_offer(
                speaker_profile,
                on_table,
                last_offers[speaker_id],
                round_no,
                config.rounds_limit,
                context=context,
                issues=issues,
                constraint=config.constraint,
                climate=config.climate,
            )
            action = eval_dec.decision
            reasoning = eval_dec.reasoning
            proposed_terms = eval_dec.counter_offer
            turn_utility = eval_dec.utility
            will_close = action == "accept" and len(approvals) + 1 == len(config.parties)
            bad_issue_idx = (
                first_issue_beyond_batna(speaker_profile, on_table, issues)
                if action == "reject"
                else None
            )
            message = write_message(
                speaker_profile,
                action,
                proposed_terms if action == "counter" else on_table,
                counter_index=counter_index,
                issue_index=bad_issue_idx,
                deal_reached=will_close,
            )

        if action == "accept":
            approvals.add(speaker_id)
            deal_reached = len(approvals) == len(config.parties)
            entry = {
                "round": round_no,
                "speaker": speaker_role,
                "speaker_id": speaker_id,
                "decision": "accept",
                "utility": round(turn_utility, 4),
                "message": message,
                "offer": None,
                "reasoning": reasoning,
                "deal_reached": deal_reached,
                "human": False,
            }
            transcript.append(entry)
            new_entries.append(entry)
            print(
                f"  -> AI Agent : {speaker_role} ({speaker_id}) | Action: ACCEPT | "
                f"Utility: {turn_utility:.4f} | deal_reached={deal_reached}",
                flush=True,
            )
            _advance_turn()

            if deal_reached:
                status = "deal"
                outcome = "deal"
                outcome_reason = f"All parties accepted the offer at round {round_no}."
                break

        elif action == "reject":
            entry = {
                "round": round_no,
                "speaker": speaker_role,
                "speaker_id": speaker_id,
                "decision": "reject",
                "utility": round(turn_utility, 4),
                "message": message,
                "offer": None,
                "reasoning": reasoning,
                "deal_reached": False,
                "human": False,
            }
            transcript.append(entry)
            new_entries.append(entry)
            status = "breakdown"
            outcome = "breakdown"
            outcome_reason = f"{speaker_role} rejected at round {round_no}: offer was unacceptable."
            print(
                f"  -> AI Agent : {speaker_role} ({speaker_id}) | Action: REJECT | Utility: {turn_utility:.4f}",
                flush=True,
            )
            break

        elif action == "counter" and proposed_terms is not None:
            on_table = proposed_terms
            last_offers[speaker_id] = proposed_terms
            last_proposer_id = speaker_id
            approvals = {speaker_id}
            round_had_new_offer = True
            counter_index += 1
            u_counter = round(utility(speaker_profile, proposed_terms, issues), 4)

            entry = {
                "round": round_no,
                "speaker": speaker_role,
                "speaker_id": speaker_id,
                "decision": "counter",
                "utility": u_counter,
                "message": message,
                "offer": proposed_terms.model_dump(exclude_none=True),
                "reasoning": reasoning,
                "deal_reached": False,
                "human": False,
            }
            transcript.append(entry)
            new_entries.append(entry)
            print(
                f"  -> AI Agent : {speaker_role} ({speaker_id}) | Action: COUNTER | Utility: {u_counter:.4f}\n"
                f"     Offer    : {entry['offer']}",
                flush=True,
            )
            _advance_turn()

    print(
        f"  Handoff    : status={status} | waiting_human={waiting_human} ({req.human_party_id})\n"
        "========================================================================",
        flush=True,
    )

    return _finalize_response(
        req=req,
        config=config,
        issues=issues,
        agent_profiles=agent_profiles,
        status=status,
        outcome=outcome,
        outcome_reason=outcome_reason,
        waiting_human=waiting_human,
        round_no=round_no,
        turn_idx=turn_idx,
        on_table=on_table,
        last_proposer_id=last_proposer_id,
        approvals=approvals,
        last_offers=last_offers,
        new_entries=new_entries,
        transcript=transcript,
        stalled_rounds=stalled_rounds,
    ).model_copy(
        update={
            "total_input_tokens": sum(
                a.get_token_usage().get("input", 0)
                for a in llm_agents.values()
                if hasattr(a, "get_token_usage")
            ),
            "total_output_tokens": sum(
                a.get_token_usage().get("output", 0)
                for a in llm_agents.values()
                if hasattr(a, "get_token_usage")
            ),
        }
    )


def step_human_negotiation(req: HumanStepRequest) -> HumanStepResponse:
    """Combined backward-compatible turn execution (evaluate human turn -> run AI turns)."""
    if req.human_action is not None:
        eval_res = evaluate_human_turn(req)
        if eval_res.status != "running" or eval_res.waiting_human:
            return eval_res
        next_req = req.model_copy(
            update={
                "round_number": eval_res.round_number,
                "turn_index": eval_res.turn_index,
                "table_offer": eval_res.table_offer,
                "last_proposer_id": eval_res.last_proposer_id,
                "approvals": eval_res.approvals,
                "last_offers_by_party": eval_res.last_offers_by_party,
                "transcript": eval_res.transcript,
                "stalled_rounds": eval_res.stalled_rounds,
                "human_action": None,
            }
        )
        ai_res = run_ai_turns(next_req)
        combined_new = eval_res.new_entries + ai_res.new_entries
        return ai_res.model_copy(update={"new_entries": combined_new})

    return run_ai_turns(req)
