"""LLM-Driven Negotiation Orchestrator.

Replaces the deterministic rule-based engine with LLM-powered agents.
"""

from __future__ import annotations
from app.engine import llm_provider
from app.engine.analytics import analyze_zopa, pareto_efficiency
from app.engine.deadlock import DeadlockDetector
import logging
from typing import Optional

from app.engine.llm_agent import LLMAgent
from app.engine.messages import write_message
from app.engine.validation import validate_decision
from app.models import (
    NegotiationConfig,
    NegotiationContext,
    Terms,
    SCENARIO_ISSUES,
    IssueTermField,
    NegotiationIssue,
    AgentProfile,
)
from app.schemas.llm_negotiation import LLMAgentConfig
from app.engine.evaluation import evaluate_offer, first_issue_beyond_batna, utility

logger = logging.getLogger(__name__)


def _create_empty_offer(scenario: str) -> Terms:
    """Create a minimal Terms object for opening round (NegotiationContext requires it)."""
    if scenario == "vendor":
        return Terms(price=0, delivery_days=0, warranty_months=0, payment_days=0)
    elif scenario == "job":
        return Terms(salary=0, bonus=0, start=0, remote=0)
    elif scenario == "budget":
        # Budget requires eng+mkt+ops=50
        return Terms(eng=20, mkt=15, ops=15, timeline=0)
    else:
        return Terms()


def _party_to_llm_config(party, issues: list[NegotiationIssue]) -> LLMAgentConfig:
    """Convert a NegotiationParty to LLMAgentConfig."""
    # Map party target/walk_away from issue IDs to Term fields
    target_dict = {}
    walk_away_dict = {}
    for issue in issues:
        field = IssueTermField[issue.id]
        target_dict[field] = party.target[issue.id]
        walk_away_dict[field] = party.walk_away[issue.id]

    return LLMAgentConfig(
        agent_id=party.id,
        role=party.role,
        personality=party.personality,
        skill_level=party.skill,
        target=Terms(**target_dict),
        walk_away=Terms(**walk_away_dict),
        weights=party.weights,
    )


def _run_configured_negotiation(config: NegotiationConfig, scenario: str) -> dict:
    """Run a negotiation using LLM-driven agents, falling back to rule-based evaluation offline."""
    issues = config.issues
    provider = llm_provider.create_provider()

    # Convert NegotiationParty to AgentProfile for utility calculations and fallback evaluation
    agent_profiles = {}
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

    if provider is None:
        raise RuntimeError("Live LLM provider is required (offline fallback disabled). Check LLM_PROVIDER and API keys in backend/.env.")
    llm_agents = {}
    if True:
        for party in config.parties:
            agent_config = _party_to_llm_config(party, issues)
            llm_agents[party.id] = LLMAgent(
                agent_config,
                provider,
                issues=issues,
                constraint=config.constraint,
            )

    # Determine turn order (opener goes first)
    party_order = [p.id for p in config.parties]
    opener_idx = party_order.index(config.opener_id)
    party_order = party_order[opener_idx:] + party_order[:opener_idx]

    # Initialize state
    on_table: Optional[Terms] = None
    last_offer_by_party = {p.id: None for p in config.parties}
    approvals = set()  # Parties who accepted the CURRENT offer
    transcript = []
    seen_offers = set()
    detector = DeadlockDetector(
        threshold=config.deadlock_after_stalled_rounds,
        autonomy=config.orchestrator_autonomy,
    )
    last_proposer_id: Optional[str] = None
    counter_index = 0
    outcome = "deadlock"
    outcome_reason = f"No agreement was reached within {config.rounds_limit} rounds."

    # Opening round (round 0) - opener makes opening offer
    opener_id = config.opener_id
    opener_profile = agent_profiles[opener_id]
    opener_role = next(p.role for p in config.parties if p.id == opener_id)

    if True:
        opening_context = NegotiationContext(
            scenario=scenario,
            round_number=0,
            max_rounds=config.rounds_limit,
            current_offer=_create_empty_offer(scenario),
            previous_offer=None,
            conversation_history=[],
        )
        opening_decision = llm_agents[opener_id].decide(opening_context)
        if opening_decision.action != "open":
            logger.warning(f"Opener {opener_id} did not open (action: {opening_decision.action}), treating as open")
        if opening_decision.proposed_terms is None:
            raise RuntimeError("Opening offer must have proposed_terms")
        on_table = opening_decision.proposed_terms
        opening_message = opening_decision.message
        opening_reasoning = opening_decision.reasoning_summary
    else:
        on_table = opener_profile.target
        opening_message = write_message(opener_profile, "open", on_table)
        opening_reasoning = f"Opening with {opener_profile.role}'s target terms."

    last_offer_by_party[opener_id] = on_table
    last_proposer_id = opener_id
    approvals = {opener_id}  # Opener implicitly accepts their own offer
    counter_index += 1

    offer_key = tuple(sorted(on_table.model_dump(exclude_none=True).items()))
    seen_offers.add(offer_key)

    transcript.append({
        "round": 0,
        "speaker": opener_role,
        "speaker_id": opener_id,
        "decision": "open",
        "utility": utility(opener_profile, on_table, issues),
        "message": opening_message,
        "offer": on_table.model_dump(exclude_none=True),
        "reasoning": opening_reasoning,
        "deal_reached": False,
    })

    # Main negotiation loop
    current_turn_idx = 1  # Start with second party

    for round_no in range(1, config.rounds_limit + 1):
        round_had_new_offer = False
        ended = False

        # Each party gets one turn per round (skipping those who accepted current offer)
        for _ in config.parties:
            speaker_id = party_order[current_turn_idx % len(party_order)]
            current_turn_idx += 1

            # Skip if this party already accepted the current offer
            if speaker_id in approvals:
                continue

            speaker_profile = agent_profiles[speaker_id]
            speaker_role = next(p.role for p in config.parties if p.id == speaker_id)

            # Build context for this agent
            context = NegotiationContext(
                scenario=scenario,
                round_number=round_no,
                max_rounds=config.rounds_limit,
                current_offer=on_table,
                previous_offer=last_offer_by_party[speaker_id],
                conversation_history=transcript.copy(),
            )

            if True:
                speaker_agent = llm_agents[speaker_id]
                decision = speaker_agent.decide(context)
                validation = validate_decision(
                    decision,
                    context,
                    issues,
                    config.constraint,
                    agent=speaker_profile,
                )
                if not validation.is_valid:
                    raise RuntimeError(
                        f"Agent {speaker_id} failed validation after retries: {validation.errors}"
                    )
                action = decision.action
                message = decision.message
                reasoning = decision.reasoning_summary
                proposed_terms = decision.proposed_terms
                turn_utility = utility(
                    speaker_profile,
                    proposed_terms if action == "counter" and proposed_terms else on_table,
                    issues,
                )
            else:
                eval_decision = evaluate_offer(
                    speaker_profile,
                    on_table,
                    last_offer_by_party[speaker_id],
                    round_no,
                    config.rounds_limit,
                    context=context,
                    issues=issues,
                    constraint=config.constraint,
                    climate=config.climate,
                )
                action = eval_decision.decision
                reasoning = eval_decision.reasoning
                proposed_terms = eval_decision.counter_offer
                turn_utility = eval_decision.utility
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

            # Handle decision
            if action == "accept":
                approvals.add(speaker_id)
                deal_reached = len(approvals) == len(config.parties)

                transcript.append({
                    "round": round_no,
                    "speaker": speaker_role,
                    "speaker_id": speaker_id,
                    "decision": "accept",
                    "utility": turn_utility,
                    "message": message,
                    "offer": None,
                    "reasoning": reasoning,
                    "deal_reached": deal_reached,
                })

                if deal_reached:
                    outcome = "deal"
                    outcome_reason = f"All parties accepted the offer at round {round_no}."
                    ended = True
                    break

                continue

            elif action == "reject":
                outcome = "breakdown"
                outcome_reason = f"{speaker_role} rejected at round {round_no}: offer was unacceptable."

                transcript.append({
                    "round": round_no,
                    "speaker": speaker_role,
                    "speaker_id": speaker_id,
                    "decision": "reject",
                    "utility": turn_utility,
                    "message": message,
                    "offer": None,
                    "reasoning": reasoning,
                    "deal_reached": False,
                })
                ended = True
                break

            elif action == "counter":
                if proposed_terms is None:
                    raise RuntimeError(f"Counter decision from {speaker_id} missing proposed_terms")

                next_offer = proposed_terms
                last_offer_by_party[speaker_id] = next_offer

                # New counteroffer: reset approvals (only countering party "accepts" their own offer)
                approvals = {speaker_id}
                on_table = next_offer
                last_proposer_id = speaker_id
                counter_index += 1

                offer_key = tuple(sorted(next_offer.model_dump(exclude_none=True).items()))
                if offer_key not in seen_offers:
                    round_had_new_offer = True
                seen_offers.add(offer_key)

                transcript.append({
                    "round": round_no,
                    "speaker": speaker_role,
                    "speaker_id": speaker_id,
                    "decision": "counter",
                    "utility": utility(speaker_profile, next_offer, issues),
                    "message": message,
                    "offer": next_offer.model_dump(exclude_none=True),
                    "reasoning": reasoning,
                    "deal_reached": False,
                })

                continue

            else:
                logger.error(f"Unknown action {action} from {speaker_id}")
                continue

        if ended:
            break

        # Deadlock detection & mediator resolution
        waiting_agents = [
            agent_profiles[p.id] for p in config.parties if p.id != last_proposer_id
        ]
        margin = detector.compute_margin(waiting_agents, on_table, issues)
        detector.record_round(round_no, config.rounds_limit, round_had_new_offer, margin)

        if detector.should_trigger():
            last_offers = [o for o in last_offer_by_party.values() if o is not None]
            res_action, compromise, res_reason = detector.resolve(
                round_no, last_offers, issues, config.constraint, seen_offers
            )
            if res_action == "mediate" and compromise is not None:
                on_table = compromise
                approvals = set()
                last_proposer_id = "mediator"
                offer_key = tuple(sorted(compromise.model_dump(exclude_none=True).items()))
                seen_offers.add(offer_key)
                avg_util = round(
                    sum(utility(a, compromise, issues) for a in agent_profiles.values())
                    / max(1, len(agent_profiles)),
                    3,
                )
                transcript.append({
                    "round": round_no,
                    "speaker": "Mediator",
                    "speaker_id": "mediator",
                    "decision": "counter",
                    "utility": avg_util,
                    "message": f"Mediator intervention: {res_reason}",
                    "offer": compromise.model_dump(exclude_none=True),
                    "reasoning": res_reason,
                    "deal_reached": False,
                })
                continue
            outcome = "deadlock"
            outcome_reason = res_reason
            break

    # Build final response
    final_terms = on_table.model_dump(exclude_none=True) if outcome == "deal" else None
    # Compute ZOPA & Pareto analytics
    agent_list = [agent_profiles[party.id] for party in config.parties]
    zopa_report = analyze_zopa(agent_list, issues)
    pareto_report = (
        pareto_efficiency(agent_list, on_table, issues)
        if outcome == "deal" and on_table is not None
        else None
    )
    return {
        "scenario": scenario,
        "personalities": {party.role: party.personality for party in config.parties},
        "parties": [
            {
                "id": party.id,
                "role": party.role,
                "personality": party.personality,
                "skill": party.skill,
            }
            for party in config.parties
        ],
        "outcome": outcome,
        "outcome_reason": outcome_reason,
        "rounds": transcript[-1]["round"] if transcript else 0,
        "final_terms": final_terms,
        "satisfaction": {
            party.role: utility(agent_profiles[party.id], on_table, issues) if on_table else 0.0
            for party in config.parties
        },
        "transcript": transcript,
        "analytics": {
            "zopa": zopa_report,
            "pareto": pareto_report,
            "deadlock": detector.summary(),
        },
        "total_input_tokens": sum(a.get_token_usage().get("input", 0) for a in llm_agents.values()),
        "total_output_tokens": sum(a.get_token_usage().get("output", 0) for a in llm_agents.values()),
    }


def run_negotiation(scenario: str, opener_personality: str,
                    responder_personality: str, max_rounds: int = 12,
                    config: NegotiationConfig | None = None) -> dict:
    """Run a negotiation simulation.

    If config is provided, uses it directly. Otherwise builds a standard
    2-party config for the given scenario.
    """
    from app.engine.scenarios import build_frontend_config

    if config is not None:
        if scenario not in SCENARIO_ISSUES:
            raise ValueError("scenario must be vendor, job, or budget")
        if {issue.id for issue in config.issues} != SCENARIO_ISSUES[scenario]:
            raise ValueError(f"config issues do not match the {scenario} scenario")
        return _run_configured_negotiation(config, scenario)

    if scenario in ("vendor", "job", "budget"):
        config = build_frontend_config(
            scenario, opener_personality, responder_personality, max_rounds
        )
        return _run_configured_negotiation(config, scenario)

    raise ValueError(f"Unknown scenario: {scenario}")