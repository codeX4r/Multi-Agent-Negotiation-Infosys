"""LLM-Driven Negotiation Orchestrator.

Replaces the deterministic rule-based engine with LLM-powered agents.
"""

from __future__ import annotations
from app.engine import llm_provider
from app.engine.analytics import analyze_zopa, pareto_efficiency
from app.engine.deadlock import DeadlockDetector
import logging
import time
from llm_wording_engine.llm_client import LLMError, get_gemini_telemetry
from typing import Optional

from app.engine.llm_agent import LLMAgent
from app.schemas.llm_negotiation import LLMAgentDecision, Concession
from app.engine.llm_provider import create_provider, LLMProvider
from app.engine.messages import write_message
from app.engine.validation import validate_decision
from app.models import (
    NegotiationConfig,
    NegotiationParty,
    NegotiationContext,
    Terms,
    SCENARIO_ISSUES,
    IssueTermField,
    NegotiationIssue,
    AgentProfile,
    SumConstraint,
)
from app.schemas.llm_negotiation import LLMAgentConfig, LLMAgentDecision
from app.engine.evaluation import evaluate_offer, first_issue_beyond_batna, utility

logger = logging.getLogger(__name__)


class LLMProviderUnavailableError(RuntimeError):
    """Raised when an LLM-backed operation is requested without a provider."""


def _party_to_llm_config(
    party: NegotiationParty,
    issues: list[NegotiationIssue],
    parties: Optional[list[NegotiationParty]] = None,
) -> LLMAgentConfig:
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
        goal=party.goal,
        constraints=party.constraints,
        other_participant_names=[
            name
            for other in (parties or [])
            if other.id != party.id
            for name in (other.role, other.id)
        ],
    )


def _party_to_profile(party, issues: list[NegotiationIssue]) -> AgentProfile:
    """Convert a configured party to the profile used for evaluation."""
    target_terms = Terms(**{IssueTermField[issue.id]: party.target[issue.id] for issue in issues})
    batna_terms = Terms(**{IssueTermField[issue.id]: party.walk_away[issue.id] for issue in issues})
    return AgentProfile(
        id=party.id,
        role=party.role,
        personality=party.personality,
        skill=party.skill,
        wants_higher_price=party.role.lower() in ("vendor", "supplier", "seller"),
        target=target_terms,
        batna=batna_terms,
        weights=party.weights,
        goal=party.goal,
        constraints=party.constraints,
    )


def _decide_llm_turn(
    agent: LLMAgent,
    context: NegotiationContext,
    issues: list[NegotiationIssue],
    constraint: Optional[SumConstraint],
    profile: AgentProfile,
) -> LLMAgentDecision:
    """Get and validate one LLM decision using the configured negotiation path."""
    decision = agent.decide(context)
    validation = validate_decision(
        decision,
        context,
        issues,
        constraint,
        agent=profile,
    )
    if not validation.is_valid:
        raise RuntimeError(
            f"Agent {profile.id} failed validation after retries: {validation.errors}"
        )
    return decision


def _run_configured_negotiation(config: NegotiationConfig, scenario: str) -> dict:
    """Run a negotiation using LLM-driven agents, falling back to rule-based evaluation offline."""
    t_start = time.perf_counter()
    stats_before = get_gemini_telemetry()
    logger.info(
        "[SIMULATION START] Scenario=%s Parties=%s MaxRounds=%s",
        scenario,
        [p.id for p in config.parties],
        config.rounds_limit,
    )
    try:
        res = _run_configured_negotiation_impl(config, scenario)
    finally:
        elapsed = time.perf_counter() - t_start
        stats_after = get_gemini_telemetry()
        delta_calls = stats_after["calls"] - stats_before["calls"]
        delta_tokens = stats_after["total_tokens"] - stats_before["total_tokens"]
        logger.info(
            "[SIMULATION END] Scenario=%s GeminiCalls=%d Tokens=%d Elapsed=%.2fs ServerTotalCalls=%d",
            scenario,
            delta_calls,
            delta_tokens,
            elapsed,
            stats_after["calls"],
        )
    return res


def _run_configured_negotiation_impl(config: NegotiationConfig, scenario: str) -> dict:
    issues = config.issues
    provider = llm_provider.create_provider()

    total_input_tokens = 0
    total_output_tokens = 0

    # Convert NegotiationParty to AgentProfile for utility calculations and fallback evaluation
    agent_profiles = {}
    for party in config.parties:
        agent_profiles[party.id] = _party_to_profile(party, issues)

    use_llm = provider is not None
    llm_agents = {}
    if use_llm:
        for party in config.parties:
            agent_config = _party_to_llm_config(party, issues, config.parties)
            llm_agents[party.id] = LLMAgent(
                agent_config,
                provider,
                issues=issues,
                constraint=config.constraint,
                currency=config.currency,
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
    participant_ids = {party.id for party in config.parties}
    seen_offers = set()
    detector = DeadlockDetector(
        threshold=config.deadlock_after_stalled_rounds,
        autonomy=config.orchestrator_autonomy,
    )
    last_proposer_id: Optional[str] = None
    counter_index = 0
    outcome = "breakdown"
    outcome_reason = f"No agreement was reached within {config.rounds_limit} rounds."
    transcript.extend([
        {
            "round": 1,
            "speaker": "Orchestrator",
            "speaker_id": "orchestrator",
            "decision": "message",
            "utility": 0.0,
            "message": "Negotiation started. The orchestrator will coordinate participant turns and monitor progress.",
            "offer": None,
            "reasoning": "",
            "kind": "system",
            "deal_reached": False,
        },
        {
            "round": 1,
            "speaker": "Orchestrator",
            "speaker_id": "orchestrator",
            "decision": "message",
            "utility": 0.0,
            "message": f"Round 1 / {config.rounds_limit}",
            "offer": None,
            "reasoning": "",
            "kind": "round",
            "deadlock_status": {
                "stalled_rounds": detector.stalled_rounds,
                "risk": detector.risk,
                "threshold": detector.threshold,
            },
            "deal_reached": False,
        },
    ])

    # Opening round (round 0) - opener makes opening offer
    opener_id = config.opener_id
    opener_profile = agent_profiles[opener_id]
    opener_role = next(p.role for p in config.parties if p.id == opener_id)

    on_table = (
        Terms(**config.opening_offer)
        if config.opening_offer is not None
        else opener_profile.target
    )
    opening_message = write_message(opener_profile, "open", on_table)
    opening_reasoning = f"Configured opening offer for {opener_profile.role}."

    last_offer_by_party[opener_id] = on_table
    last_proposer_id = opener_id
    approvals = set()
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
        ended = False
        if round_no > 1:
            transcript.append({
                "round": round_no,
                "speaker": "Orchestrator",
                "speaker_id": "orchestrator",
                "decision": "message",
                "utility": 0.0,
                "message": f"Round {round_no} / {config.rounds_limit}",
                "offer": None,
                "reasoning": "",
                "kind": "round",
                "deadlock_status": {
                    "stalled_rounds": detector.stalled_rounds,
                    "risk": detector.risk,
                    "threshold": detector.threshold,
                },
                "deal_reached": False,
            })

        # Each party gets one turn per round (skipping those who accepted current offer)
        for _ in config.parties:
            speaker_id = party_order[current_turn_idx % len(party_order)]
            current_turn_idx += 1

            # Skip if this party already accepted the current offer
            if speaker_id in approvals:
                continue

            speaker_profile = agent_profiles[speaker_id]
            speaker_role = next(p.role for p in config.parties if p.id == speaker_id)
            transcript.append({
                "round": round_no,
                "speaker": "Orchestrator",
                "speaker_id": "orchestrator",
                "decision": "message",
                "utility": 0.0,
                "message": f"Orchestrator assigned the Round {round_no} turn to {speaker_role}.",
                "offer": None,
                "reasoning": "",
                "kind": "turn_assignment",
                "deal_reached": False,
            })

            # Build context for this agent
            context = NegotiationContext(
                scenario=scenario,
                round_number=round_no,
                max_rounds=config.rounds_limit,
                current_offer=on_table,
                previous_offer=last_offer_by_party[speaker_id],
                conversation_history=[
                    entry
                    for entry in transcript
                    if entry.get("speaker_id") in participant_ids
                    or entry.get("kind") in ("mediator_analysis", "mediator_recommendation")
                ],
            )

            if use_llm:
                speaker_agent = llm_agents[speaker_id]
                decision = _decide_llm_turn(
                    speaker_agent,
                    context,
                    issues,
                    config.constraint,
                    speaker_profile,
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
                if last_proposer_id == "mediator":
                    approvals.clear()
                    continue

                outcome = "breakdown"
                outcome_reason = f"{speaker_role} rejected at round {round_no}: offer was unacceptable."
                ended = True
                break

            elif action == "counter":
                if proposed_terms is None:
                    raise RuntimeError(f"Counter decision from {speaker_id} missing proposed_terms")

                next_offer = proposed_terms
                last_offer_by_party[speaker_id] = next_offer

                # A proposal does not count as explicit acceptance of its own terms.
                approvals = set()
                on_table = next_offer
                last_proposer_id = speaker_id
                counter_index += 1

                offer_key = tuple(sorted(next_offer.model_dump(exclude_none=True).items()))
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
        offers_in_order = [
            tuple(sorted(entry["offer"].items()))
            for entry in transcript
            if entry.get("speaker_id") in participant_ids
            and entry.get("decision") in ("open", "counter")
            and entry.get("offer") is not None
        ]
        repeated_offer = (
            len(offers_in_order) >= 3
            and offers_in_order[-1] == offers_in_order[-3]
        )
        detector.record_progress_round(
            round_no=round_no,
            max_rounds=config.rounds_limit,
            offer_key=detector.offer_key(on_table),
            quality=detector.compute_quality(
                list(agent_profiles.values()),
                on_table,
                issues,
            ),
            accepted_ids=sorted(approvals),
            margin=margin,
            repeated_offer=repeated_offer,
        )

        if detector.should_trigger():
            transcript.append({
                "round": round_no,
                "speaker": "Orchestrator",
                "speaker_id": "orchestrator",
                "decision": "message",
                "utility": 0.0,
                "message": (
                    f"Deadlock detected after {detector.stalled_rounds} consecutive stalled "
                    f"rounds (threshold {detector.threshold})."
                ),
                "offer": None,
                "reasoning": "",
                "kind": "deadlock",
                "deadlock_status": {
                    "stalled_rounds": detector.stalled_rounds,
                    "risk": detector.risk,
                    "threshold": detector.threshold,
                },
                "deal_reached": False,
            })
            last_offers = [o for o in last_offer_by_party.values() if o is not None]
            if detector.begin_mediation(round_no):
                from app.engine.llm_mediator import (
                    MediationProposalError,
                    MediatorProviderUnavailableError,
                    generate_mediation,
                )
                from app.schemas.negotiation import MediationRequest

                try:
                    mediation = generate_mediation(MediationRequest(
                        scenario=scenario,
                        config=config,
                        current_round=round_no,
                        table=on_table.model_dump(exclude_none=True) if on_table else None,
                        transcript_so_far=transcript,
                    ))
                except (
                    LLMError,
                    MediationProposalError,
                    MediatorProviderUnavailableError,
                ) as exc:
                    failed_stall_count = detector.interventions[-1]["stalled_rounds"]
                    detector.interventions.append({
                        "round": round_no,
                        "action": "declare_breakdown",
                        "stalled_rounds": failed_stall_count,
                        "risk": detector.risk,
                    })
                    outcome = "breakdown"
                    outcome_reason = (
                        f"Mediation failed after deadlock detection: {exc}. "
                        "Negotiation ended without agreement."
                    )
                    transcript.append({
                        "round": round_no,
                        "speaker": "Orchestrator",
                        "speaker_id": "orchestrator",
                        "decision": "message",
                        "utility": 0.0,
                        "message": outcome_reason,
                        "offer": None,
                        "reasoning": "",
                        "kind": "breakdown",
                        "deal_reached": False,
                    })
                    break

                compromise = Terms(**mediation["terms"])
                on_table = compromise
                approvals = set()
                last_proposer_id = "mediator"
                offer_key = tuple(sorted(compromise.model_dump(exclude_none=True).items()))
                seen_offers.add(offer_key)
                detector.last_offer_key = offer_key
                detector.last_progress_score = detector.compute_quality(
                    list(agent_profiles.values()),
                    compromise,
                    issues,
                )
                detector.last_accepts = []
                detector.interventions[-1]["terms"] = compromise.model_dump(exclude_none=True)
                token_usage = mediation.get("token_usage") or {}
                total_input_tokens += int(token_usage.get("input_tokens", 0))
                total_output_tokens += int(token_usage.get("output_tokens", 0))
                avg_util = round(
                    sum(utility(agent, compromise, issues) for agent in agent_profiles.values())
                    / max(1, len(agent_profiles)),
                    3,
                )
                transcript.append({
                    "round": round_no,
                    "speaker": "Mediator",
                    "speaker_id": "orchestrator",
                    "decision": "message",
                    "utility": 0.0,
                    "message": mediation["analysis"],
                    "offer": None,
                    "reasoning": mediation["analysis"],
                    "kind": "mediator_analysis",
                    "deadlock_status": {
                        "stalled_rounds": detector.stalled_rounds,
                        "risk": detector.risk,
                        "threshold": detector.threshold,
                    },
                    "deal_reached": False,
                })
                transcript.append({
                    "round": round_no,
                    "speaker": "Mediator",
                    "speaker_id": "orchestrator",
                    "decision": "counter",
                    "utility": avg_util,
                    "message": (
                        "Mediator recommendation. Each participant must evaluate the proposal "
                        "and respond; it is not an agreement."
                    ),
                    "offer": compromise.model_dump(exclude_none=True),
                    "reasoning": mediation["reasoning"],
                    "kind": "mediator_recommendation",
                    "deadlock_status": {
                        "stalled_rounds": detector.stalled_rounds,
                        "risk": detector.risk,
                        "threshold": detector.threshold,
                    },
                    "deal_reached": False,
                })
                continue

            _, _, res_reason = detector.resolve(
                round_no, last_offers, issues, config.constraint, seen_offers
            )
            outcome = "breakdown"
            outcome_reason = f"Breakdown after deadlock detection: {res_reason}"
            transcript.append({
                "round": round_no,
                "speaker": "Orchestrator",
                "speaker_id": "orchestrator",
                "decision": "message",
                "utility": 0.0,
                "message": outcome_reason,
                "offer": None,
                "reasoning": "",
                "kind": "breakdown",
                "deal_reached": False,
            })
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
    # Calculate total token usage from all agents
    for agent in llm_agents.values():
        usage = agent.get_token_usage()
        total_input_tokens += usage.get("input", 0)
        total_output_tokens += usage.get("output", 0)

    final_kind = "deal" if outcome == "deal" else "breakdown"
    if not transcript or transcript[-1].get("kind") != final_kind:
        transcript.append({
            "round": transcript[-1]["round"] if transcript else 0,
            "speaker": "Orchestrator",
            "speaker_id": "orchestrator",
            "decision": "message",
            "utility": 0.0,
            "message": outcome_reason,
            "offer": None,
            "reasoning": "",
            "kind": final_kind,
            "deal_reached": outcome == "deal",
        })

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
        "total_input_tokens": total_input_tokens,
        "total_output_tokens": total_output_tokens,
    }


def _validate_step_offer_matches_transcript(
    scenario: str,
    table: Optional[Terms],
    transcript_so_far: list[dict],
    participant_ids: set[str],
) -> None:
    """Ensure the supplied table is the latest structured offer in the transcript."""
    latest_offer_entry = None
    for entry in reversed(transcript_so_far):
        if not isinstance(entry, dict):
            continue
        speaker_id = entry.get("speaker_id")
        is_mediator_offer = speaker_id == "orchestrator" and entry.get("offer") is not None
        if speaker_id not in participant_ids and not is_mediator_offer:
            continue
        if entry.get("decision") in ("open", "counter"):
            if entry.get("offer") is None:
                raise ValueError(
                    "open and counter transcript entries must include offer terms"
                )
            latest_offer_entry = entry
            break
        if entry.get("offer") is not None:
            latest_offer_entry = entry
            break

    if latest_offer_entry is None:
        if table is not None:
            raise ValueError(
                "table must be null when transcript_so_far has no structured offer"
            )
        return

    latest_offer = latest_offer_entry.get("offer")
    if not isinstance(latest_offer, dict):
        raise ValueError(
            "the latest structured offer in transcript_so_far must include offer terms"
        )
    if table is None:
        raise ValueError(
            "table must match the latest structured offer in transcript_so_far"
        )

    transcript_terms = Terms(**latest_offer)
    if any(
        getattr(table, IssueTermField[issue_id])
        != getattr(transcript_terms, IssueTermField[issue_id])
        for issue_id in SCENARIO_ISSUES[scenario]
    ):
        raise ValueError(
            "table does not match the latest structured offer in transcript_so_far"
        )


def run_negotiation_step(
    scenario: str,
    config: NegotiationConfig,
    current_round: int,
    table: Optional[Terms],
    transcript_so_far: list[dict],
    acting_party_id: str,
) -> dict:
    """Run exactly one configured party turn using the LLM-backed agent."""
    t_start = time.perf_counter()
    stats_before = get_gemini_telemetry()
    logger.info(
        "[PRACTICE TURN START] Scenario=%s Round=%s/%s Party=%s",
        scenario,
        current_round,
        config.rounds_limit,
        acting_party_id,
    )
    try:
        return _run_negotiation_step_impl(
            scenario=scenario,
            config=config,
            current_round=current_round,
            table=table,
            transcript_so_far=transcript_so_far,
            acting_party_id=acting_party_id,
        )
    finally:
        elapsed = time.perf_counter() - t_start
        stats_after = get_gemini_telemetry()
        delta_calls = stats_after["calls"] - stats_before["calls"]
        logger.info(
            "[PRACTICE TURN END] Party=%s GeminiCalls=%d ServerTotalCalls=%d Elapsed=%.2fs",
            acting_party_id,
            delta_calls,
            stats_after["calls"],
            elapsed,
        )


def _run_negotiation_step_impl(
    scenario: str,
    config: NegotiationConfig,
    current_round: int,
    table: Optional[Terms],
    transcript_so_far: list[dict],
    acting_party_id: str,
) -> dict:
    if scenario not in SCENARIO_ISSUES:
        raise ValueError("scenario must be vendor, job, or budget")
    if {issue.id for issue in config.issues} != SCENARIO_ISSUES[scenario]:
        raise ValueError(f"config issues do not match the {scenario} scenario")
    if current_round < 0 or current_round > config.rounds_limit:
        raise ValueError("current_round must be within the configured round limit")

    party_by_id = {party.id: party for party in config.parties}
    if acting_party_id not in party_by_id:
        raise ValueError(f"acting_party_id {acting_party_id} is not in the configuration")
    if table is not None and current_round == 0:
        raise ValueError("Round 0 must not have an offer on the table")
    participant_history = [
        entry
        for entry in transcript_so_far
        if isinstance(entry, dict) and (
            entry.get("speaker_id") in party_by_id
            or (
                entry.get("speaker_id") == "orchestrator"
                and entry.get("kind") in ("mediator_analysis", "mediator_recommendation")
            )
        )
    ]
    _validate_step_offer_matches_transcript(
        scenario,
        table,
        transcript_so_far,
        set(party_by_id),
    )

    party = party_by_id[acting_party_id]
    profile = _party_to_profile(party, config.issues)
    if table is None and acting_party_id != config.opener_id:
        raise ValueError("The configured opener must make the first structured offer")

    provider = llm_provider.create_provider()
    if provider is None:
        raise LLMProviderUnavailableError("No LLM provider is configured")

    if table is None:
        offer = (
            Terms(**config.opening_offer)
            if config.opening_offer is not None
            else profile.target
        )
        agent = LLMAgent(
            _party_to_llm_config(party, config.issues, config.parties),
            provider,
            issues=config.issues,
            constraint=config.constraint,
            currency=config.currency,
            required_opening_offer=offer,
        )
        context = NegotiationContext(
            scenario=scenario,
            round_number=current_round,
            max_rounds=config.rounds_limit,
            current_offer=None,
            conversation_history=participant_history,
        )
        decision = _decide_llm_turn(
            agent,
            context,
            config.issues,
            config.constraint,
            profile,
        )
        tu = agent.get_token_usage()
        in_tok = int(tu.get("input", 0) or 0)
        out_tok = int(tu.get("output", 0) or 0)
        return {
            "round": current_round,
            "speaker": party.role,
            "speaker_id": acting_party_id,
            "decision": decision.action,
            "utility": utility(profile, offer, config.issues),
            "message": decision.message,
            "offer": offer.model_dump(exclude_none=True),
            "reasoning": decision.reasoning_summary,
            "deal_reached": False,
            "token_usage": {
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "total_tokens": in_tok + out_tok,
            },
        }

    agent = LLMAgent(
        _party_to_llm_config(party, config.issues, config.parties),
        provider,
        issues=config.issues,
        constraint=config.constraint,
        currency=config.currency,
        allow_message_action=True,
    )
    previous_offer = None
    for entry in reversed(transcript_so_far):
        if entry.get("speaker_id") == acting_party_id and entry.get("offer") is not None:
            previous_offer = Terms(**entry["offer"])
            break

    context = NegotiationContext(
        scenario=scenario,
        round_number=current_round,
        max_rounds=config.rounds_limit,
        current_offer=table,
        previous_offer=previous_offer,
        conversation_history=participant_history,
    )

    decision = _decide_llm_turn(
        agent,
        context,
        config.issues,
        config.constraint,
        profile,
    )
    action = decision.action
    offer = decision.proposed_terms if action == "counter" else None

    evaluated_terms = offer if action in ("open", "counter") else table
    turn_utility = utility(profile, evaluated_terms, config.issues) if evaluated_terms else 0.0
    approvals = set()
    last_offer_index = next(
        (
            index
            for index in range(len(transcript_so_far) - 1, -1, -1)
            if transcript_so_far[index].get("decision") in ("open", "counter")
            and transcript_so_far[index].get("offer") is not None
        ),
        None,
    )
    if last_offer_index is not None:
        approvals.update(
            entry["speaker_id"]
            for entry in transcript_so_far[last_offer_index + 1:]
            if entry.get("decision") == "accept"
            and entry.get("speaker_id") in party_by_id
        )

    tu = agent.get_token_usage()
    in_tok = int(tu.get("input", 0) or 0)
    out_tok = int(tu.get("output", 0) or 0)
    return {
        "round": current_round,
        "speaker": party.role,
        "speaker_id": acting_party_id,
        "decision": action,
        "utility": turn_utility,
        "message": decision.message,
        "offer": offer.model_dump(exclude_none=True) if offer is not None else None,
        "reasoning": decision.reasoning_summary,
        "deal_reached": action == "accept" and len(approvals | {acting_party_id}) == len(config.parties),
        "token_usage": {
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "total_tokens": in_tok + out_tok,
        },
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