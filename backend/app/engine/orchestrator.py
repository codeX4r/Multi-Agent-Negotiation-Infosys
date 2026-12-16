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
    SumConstraint,
)
from app.schemas.llm_negotiation import LLMAgentConfig, LLMAgentDecision
from app.engine.evaluation import evaluate_offer, first_issue_beyond_batna, utility

logger = logging.getLogger(__name__)


class LLMProviderUnavailableError(RuntimeError):
    """Raised when an LLM-backed operation is requested without a provider."""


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


def _record_deadlock_round(
    detector: DeadlockDetector,
    round_no: int,
    max_rounds: int,
    round_had_new_offer: bool,
    last_proposer_id: Optional[str],
    party_ids: list[str],
    agent_profiles: dict[str, AgentProfile],
    on_table: Optional[Terms],
    issues: list[NegotiationIssue],
) -> None:
    waiting_agents = [
        agent_profiles[party_id]
        for party_id in party_ids
        if party_id != last_proposer_id
    ]
    margin = detector.compute_margin(waiting_agents, on_table, issues)
    detector.record_round(round_no, max_rounds, round_had_new_offer, margin)


def _offer_signature(offer: Terms) -> tuple:
    return tuple(sorted(offer.model_dump(exclude_none=True).items()))


def _is_mediator_entry(entry: dict) -> bool:
    return (
        entry.get("speaker_id") == "mediator"
        or (
            isinstance(entry.get("message"), str)
            and entry["message"].startswith("Mediator intervention:")
        )
    )


def _rebuild_step_deadlock_state(
    config: NegotiationConfig,
    current_round: int,
    transcript_so_far: list[dict],
    agent_profiles: dict[str, AgentProfile],
) -> tuple[DeadlockDetector, list[Terms], set, Optional[int], bool]:
    """Rebuild completed-round deadlock state from a stateless step transcript."""
    detector = DeadlockDetector(
        threshold=config.deadlock_after_stalled_rounds,
        autonomy=config.orchestrator_autonomy,
    )
    party_ids = [party.id for party in config.parties]
    last_offer_by_party: dict[str, Optional[Terms]] = {
        party_id: None for party_id in party_ids
    }
    seen_offers = set()
    table: Optional[Terms] = None
    last_proposer_id: Optional[str] = None
    completed_rounds: dict[int, list[dict]] = {}
    current_round_has_mediator_entry = False

    for entry in transcript_so_far:
        if not isinstance(entry, dict):
            continue
        round_no = entry.get("round")
        if not isinstance(round_no, int) or isinstance(round_no, bool) or round_no < 0:
            continue
        is_mediator = _is_mediator_entry(entry)
        if entry.get("speaker_id") not in agent_profiles and not is_mediator:
            continue
        if round_no == current_round and is_mediator:
            current_round_has_mediator_entry = True
        if round_no == 0 or round_no < current_round:
            completed_rounds.setdefault(round_no, []).append(entry)

    for round_no in sorted(completed_rounds):
        entries = completed_rounds[round_no]
        round_had_new_offer = False

        for entry in entries:
            if _is_mediator_entry(entry):
                raw_offer = entry.get("offer")
                if isinstance(raw_offer, dict):
                    offer = Terms.model_validate(raw_offer)
                    table = offer
                    seen_offers.add(_offer_signature(offer))
                last_proposer_id = "mediator"
                continue
            if entry.get("decision") not in ("open", "counter"):
                continue
            raw_offer = entry.get("offer")
            if not isinstance(raw_offer, dict):
                continue
            offer = Terms.model_validate(raw_offer)
            table = offer
            speaker_id = entry.get("speaker_id")
            last_proposer_id = speaker_id
            last_offer_by_party[speaker_id] = offer
            seen_offers.add(_offer_signature(offer))
            round_had_new_offer = True

        if round_no > 0:
            _record_deadlock_round(
                detector=detector,
                round_no=round_no,
                max_rounds=config.rounds_limit,
                round_had_new_offer=round_had_new_offer,
                last_proposer_id=last_proposer_id,
                party_ids=party_ids,
                agent_profiles=agent_profiles,
                on_table=table,
                issues=config.issues,
            )

        next_round_has_mediator_entry = any(
            _is_mediator_entry(entry)
            for entry in completed_rounds.get(round_no + 1, [])
        ) or (
            round_no + 1 == current_round and current_round_has_mediator_entry
        )
        if (
            round_no > 0
            and detector.should_trigger()
            and next_round_has_mediator_entry
        ):
            resolution, compromise, _ = detector.resolve(
                round_no,
                [offer for offer in last_offer_by_party.values() if offer is not None],
                config.issues,
                config.constraint,
                seen_offers,
            )
            if resolution == "mediate" and compromise is not None:
                table = compromise
                seen_offers.add(_offer_signature(compromise))
            detector.mediated = True
            detector.stalled_rounds = 0

    last_completed_round = max(
        (round_no for round_no in completed_rounds if round_no > 0),
        default=None,
    )
    if current_round_has_mediator_entry and detector.should_trigger():
        if not detector.mediated:
            detector.resolve(
                last_completed_round or 0,
                [offer for offer in last_offer_by_party.values() if offer is not None],
                config.issues,
                config.constraint,
                seen_offers,
            )
        detector.stalled_rounds = 0
    elif current_round_has_mediator_entry:
        detector.mediated = True
        detector.stalled_rounds = 0

    return (
        detector,
        [offer for offer in last_offer_by_party.values() if offer is not None],
        seen_offers,
        last_completed_round,
        current_round_has_mediator_entry,
    )


def _run_configured_negotiation(config: NegotiationConfig, scenario: str) -> dict:
    """Run a negotiation using LLM-driven agents, falling back to rule-based evaluation offline."""
    issues = config.issues
    provider = llm_provider.create_provider()

    # Convert NegotiationParty to AgentProfile for utility calculations and fallback evaluation
    agent_profiles = {}
    for party in config.parties:
        agent_profiles[party.id] = _party_to_profile(party, issues)

    use_llm = provider is not None
    llm_agents = {}
    if use_llm:
        for party in config.parties:
            agent_config = _party_to_llm_config(party, issues)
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

    on_table = (
        Terms(**config.opening_offer)
        if config.opening_offer is not None
        else opener_profile.target
    )
    opening_message = write_message(opener_profile, "open", on_table)
    opening_reasoning = f"Configured opening offer for {opener_profile.role}."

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
        _record_deadlock_round(
            detector=detector,
            round_no=round_no,
            max_rounds=config.rounds_limit,
            round_had_new_offer=round_had_new_offer,
            last_proposer_id=last_proposer_id,
            party_ids=[p.id for p in config.parties],
            agent_profiles=agent_profiles,
            on_table=on_table,
            issues=issues,
        )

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
        if entry.get("speaker_id") not in participant_ids:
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
        if isinstance(entry, dict) and entry.get("speaker_id") in party_by_id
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

    agent_profiles = {
        configured_party.id: _party_to_profile(configured_party, config.issues)
        for configured_party in config.parties
    }
    (
        detector,
        last_offers,
        seen_offers,
        last_completed_round,
        current_round_has_mediator_entry,
    ) = _rebuild_step_deadlock_state(
        config,
        current_round,
        transcript_so_far,
        agent_profiles,
    )

    if detector.should_trigger() and not current_round_has_mediator_entry:
        resolution, compromise, resolution_reason = detector.resolve(
            last_completed_round or 0,
            last_offers,
            config.issues,
            config.constraint,
            seen_offers,
        )
        if resolution == "mediate" and compromise is not None:
            average_utility = round(
                sum(
                    utility(agent, compromise, config.issues)
                    for agent in agent_profiles.values()
                )
                / max(1, len(agent_profiles)),
                3,
            )
            return {
                "round": current_round,
                "speaker": party.role,
                "speaker_id": acting_party_id,
                "decision": "counter",
                "utility": average_utility,
                "message": f"Mediator intervention: {resolution_reason}",
                "offer": compromise.model_dump(exclude_none=True),
                "reasoning": resolution_reason,
                "deal_reached": False,
                "deadlock_triggered": True,
                "deadlock_action": "mediate",
                "outcome_reason": resolution_reason,
                "deadlock_risk": detector.risk,
                "stalled_rounds": detector.stalled_rounds,
            }

        return {
            "round": current_round,
            "speaker": party.role,
            "speaker_id": acting_party_id,
            "decision": "reject",
            "utility": utility(profile, table, config.issues) if table else 0.0,
            "message": f"Negotiation deadlocked: {resolution_reason}",
            "offer": None,
            "reasoning": resolution_reason,
            "deal_reached": False,
            "deadlock_triggered": True,
            "deadlock_action": "deadlock",
            "outcome_reason": resolution_reason,
            "deadlock_risk": detector.risk,
            "stalled_rounds": detector.stalled_rounds,
        }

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
            _party_to_llm_config(party, config.issues),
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
            "deadlock_triggered": False,
            "deadlock_action": None,
            "outcome_reason": None,
            "deadlock_risk": detector.risk,
            "stalled_rounds": detector.stalled_rounds,
        }

    agent = LLMAgent(
        _party_to_llm_config(party, config.issues),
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
        offer_entry = transcript_so_far[last_offer_index]
        if offer_entry.get("speaker_id") in party_by_id:
            approvals.add(offer_entry["speaker_id"])
        approvals.update(
            entry["speaker_id"]
            for entry in transcript_so_far[last_offer_index + 1:]
            if entry.get("decision") == "accept"
            and entry.get("speaker_id") in party_by_id
        )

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
        "deadlock_triggered": False,
        "deadlock_action": None,
        "outcome_reason": None,
        "deadlock_risk": detector.risk,
        "stalled_rounds": detector.stalled_rounds,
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