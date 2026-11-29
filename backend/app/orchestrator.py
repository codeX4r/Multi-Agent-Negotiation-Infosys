"""Orchestrator Agent and negotiation execution loop.

Manages turn order, tracks current negotiation state and round count, packages
public conversation history into NegotiationContext for each turn, coordinates
the Counteroffer Evaluation & Concession Module with the LLM-Powered Agent
Reasoning Engine, and detects deals, breakdowns, and deadlocks.
"""

from __future__ import annotations

from typing import Any, Optional

from .evaluation import evaluate_offer, first_issue_beyond_batna, utility
from .llm_client import LLMClient
from .messages import issue_for_terms
from .models import (
    AgentProfile,
    NegotiationConfig,
    NegotiationContext,
    NegotiationIssue,
    NegotiationState,
    SCENARIO_ISSUES,
    SumConstraint,
    Terms,
)
from .reasoning import AgentReasoningEngine
from .scenarios import build_configured_agents, build_frontend_config, build_scenario


def _offer_key(terms: Terms) -> tuple[tuple[str, Any], ...]:
    return tuple(sorted(terms.model_dump(exclude_none=True).items()))


def _public_history(transcript: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Strip private reasoning before passing conversation history to agents."""
    return [
        {
            "round": entry["round"],
            "speaker": entry["speaker"],
            "speaker_id": entry["speaker_id"],
            "decision": entry["decision"],
            "utility": entry["utility"],
            "message": entry["message"],
            "offer": entry["offer"],
        }
        for entry in transcript
    ]


class OrchestratorAgent:
    """Stateful coordinator for multi-agent negotiation sessions."""

    def __init__(
        self,
        scenario: str,
        agents: list[AgentProfile],
        opener_id: str,
        max_rounds: int = 12,
        deadlock_after_stalled_rounds: int = 3,
        issues: Optional[list[NegotiationIssue]] = None,
        constraint: Optional[SumConstraint] = None,
        reasoning_engine: Optional[AgentReasoningEngine] = None,
        provider: str = "auto",
        client: Optional[LLMClient] = None,
        single_turn_per_round: bool = False,
    ) -> None:
        if not agents:
            raise ValueError("OrchestratorAgent requires at least one agent")

        self.scenario = scenario
        self.agents = list(agents)
        self.agents_by_id = {agent.id: agent for agent in self.agents}
        if opener_id not in self.agents_by_id:
            raise ValueError(f"opener_id '{opener_id}' must match a configured party")

        self.opener_id = opener_id
        self.max_rounds = max_rounds
        self.deadlock_after_stalled_rounds = deadlock_after_stalled_rounds
        self.issues = issues
        self.constraint = constraint
        self.single_turn_per_round = single_turn_per_round
        self.reasoning_engine = reasoning_engine or AgentReasoningEngine(
            provider=provider, client=client
        )

        opener_index = next(
            idx for idx, agent in enumerate(self.agents) if agent.id == opener_id
        )
        turn_order = [
            agent.id
            for agent in (self.agents[opener_index:] + self.agents[:opener_index])
        ]

        self.state = NegotiationState(
            scenario=scenario,  # type: ignore[arg-type]
            round_number=0,
            max_rounds=max_rounds,
            turn_count=0,
            turn_order=turn_order,
            current_turn_index=0,
            current_speaker_id=turn_order[0],
            offer_on_table=None,
            offer_by=None,
            approvals=[],
            last_offers={agent.id: None for agent in self.agents},
            stalled_rounds=0,
            deadlock_after_stalled_rounds=deadlock_after_stalled_rounds,
            status="initialized",
            outcome_reason="",
            transcript=[],
        )
        self._seen_offers: set[tuple[tuple[str, Any], ...]] = set()
        self._counter_index = 0
        self._round_had_new_offer = False
        self._turns_in_round = 0

    def get_state(self) -> NegotiationState:
        """Return a deep copy of the current orchestration state."""
        return self.state.model_copy(deep=True)

    def current_speaker(self) -> AgentProfile:
        """Return the agent whose turn it currently is."""
        speaker_id = self.state.current_speaker_id or self.state.turn_order[0]
        return self.agents_by_id[speaker_id]

    def build_context(self, speaker: AgentProfile, round_number: int) -> NegotiationContext:
        """Package current table state and public conversation history for an agent."""
        current_offer = self.state.offer_on_table or speaker.target
        return NegotiationContext(
            scenario=self.scenario,  # type: ignore[arg-type]
            round_number=round_number,
            max_rounds=self.max_rounds,
            current_offer=current_offer,
            offer_by=self.state.offer_by,
            previous_offer=self.state.last_offers.get(speaker.id),
            conversation_history=_public_history(self.state.transcript),
        )

    def open_negotiation(self) -> dict[str, Any]:
        """Execute Round 0 opening proposal by the designated opener."""
        if self.state.status != "initialized":
            raise RuntimeError("Negotiation has already been opened.")

        opener = self.agents_by_id[self.opener_id]
        context = self.build_context(opener, round_number=0)
        turn_result = self.reasoning_engine.reason_turn(
            agent=opener,
            context=context,
            issues=self.issues,
            constraint=self.constraint,
            is_opening=True,
        )
        opening_offer = turn_result.offer or opener.target

        entry = {
            "round": 0,
            "speaker": opener.role,
            "speaker_id": opener.id,
            "decision": "open",
            "utility": turn_result.utility,
            "message": turn_result.message,
            "offer": opening_offer.model_dump(exclude_none=True),
            "reasoning": turn_result.reasoning,
        }
        self.state.transcript.append(entry)
        self.state.offer_on_table = opening_offer
        self.state.offer_by = opener.id
        self.state.approvals = [opener.id]
        self.state.last_offers[opener.id] = opening_offer
        self._seen_offers.add(_offer_key(opening_offer))

        self.state.turn_count = 1
        self.state.round_number = 1 if self.max_rounds >= 1 else 0
        self.state.current_turn_index = 1 % len(self.state.turn_order)
        self.state.current_speaker_id = self.state.turn_order[self.state.current_turn_index]
        self.state.status = "running"
        self.state.outcome_reason = (
            f"No agreement was reached within {self.max_rounds} rounds."
        )
        self._round_had_new_offer = False
        self._turns_in_round = 0
        return entry

    def _advance_pointer(self) -> None:
        self.state.current_turn_index = (self.state.current_turn_index + 1) % len(
            self.state.turn_order
        )
        self.state.current_speaker_id = self.state.turn_order[self.state.current_turn_index]

    def step_turn(self) -> Optional[dict[str, Any]]:
        """Advance the negotiation by one active agent turn."""
        if self.state.status == "initialized":
            return self.open_negotiation()
        if self.state.status != "running":
            return None

        round_no = self.state.round_number
        if round_no > self.max_rounds:
            self.state.status = "deadlock"
            self.state.outcome_reason = (
                f"No agreement was reached within {self.max_rounds} rounds."
            )
            return None

        speaker = self.current_speaker()
        self._advance_pointer()
        self._turns_in_round += 1

        if speaker.id in self.state.approvals:
            self._finish_round_if_complete()
            return None

        on_table = self.state.offer_on_table
        assert on_table is not None

        context = self.build_context(speaker, round_number=round_no)
        eval_decision = evaluate_offer(
            speaker,
            on_table,
            self.state.last_offers.get(speaker.id),
            round_no,
            self.max_rounds,
            context=context,
            issues=self.issues,
            constraint=self.constraint,
        )

        # Peek deal_reached accurately for both deterministic and LLM phrasing.
        prospective_deal = (
            eval_decision.decision == "accept"
            and len(set(self.state.approvals) | {speaker.id}) == len(self.agents)
        )
        rejected_issue_index = (
            first_issue_beyond_batna(speaker, on_table, self.issues)
            if (eval_decision.decision == "reject" and self.issues is not None)
            else None
        )

        turn_result = self.reasoning_engine.reason_turn(
            agent=speaker,
            context=context,
            issues=self.issues,
            constraint=self.constraint,
            eval_decision=eval_decision,
            is_opening=False,
            counter_index=self._counter_index,
            issue_index=rejected_issue_index,
            deal_reached=prospective_deal,
        )

        entry = {
            "round": round_no,
            "speaker": speaker.role,
            "speaker_id": speaker.id,
            "decision": turn_result.decision,
            "utility": turn_result.utility,
            "message": turn_result.message,
            "offer": (
                turn_result.offer.model_dump(exclude_none=True)
                if turn_result.offer is not None
                else None
            ),
            "reasoning": turn_result.reasoning,
        }
        self.state.transcript.append(entry)
        self.state.turn_count += 1

        if turn_result.decision == "accept":
            if speaker.id not in self.state.approvals:
                self.state.approvals.append(speaker.id)
            if len(self.state.approvals) == len(self.agents):
                self.state.status = "deal"
                if len(self.agents) == 2:
                    self.state.outcome_reason = (
                        f"{speaker.role} accepted the offer at round {round_no}."
                    )
                else:
                    self.state.outcome_reason = (
                        f"All parties accepted the offer at round {round_no}."
                    )
                return entry
            self._finish_round_if_complete()
            return entry

        if turn_result.decision == "reject":
            self.state.status = "breakdown"
            if self.issues is not None and rejected_issue_index is None:
                rejected_issue_index = first_issue_beyond_batna(
                    speaker, on_table, self.issues
                )
            issue_name = issue_for_terms(
                on_table,
                self._counter_index
                if rejected_issue_index is None
                else rejected_issue_index,
            )
            self.state.outcome_reason = (
                f"{speaker.role} rejected at round {round_no}: {issue_name} terms were "
                "beyond their walk-away limit."
            )
            return entry

        next_offer = turn_result.offer
        if next_offer is None:
            raise RuntimeError("A counter decision must include a counter offer.")

        key = _offer_key(next_offer)
        if key not in self._seen_offers:
            self._round_had_new_offer = True
        self._seen_offers.add(key)

        self.state.last_offers[speaker.id] = next_offer
        self.state.offer_on_table = next_offer
        self.state.offer_by = speaker.id
        self.state.approvals = [speaker.id]
        self._counter_index += 1

        self._finish_round_if_complete()
        return entry

    def _finish_round_if_complete(self) -> None:
        if self.state.status != "running":
            return
        turns_needed = 1 if self.single_turn_per_round else len(self.agents)
        if self._turns_in_round < turns_needed:
            return

        self.state.stalled_rounds = (
            0 if self._round_had_new_offer else self.state.stalled_rounds + 1
        )
        if self.state.stalled_rounds >= self.deadlock_after_stalled_rounds:
            self.state.status = "deadlock"
            self.state.outcome_reason = (
                f"No new offer appeared for {self.state.stalled_rounds} consecutive rounds; "
                "the configured deadlock limit was reached."
            )
            return

        if self.state.round_number >= self.max_rounds:
            self.state.status = "deadlock"
            self.state.outcome_reason = (
                f"No agreement was reached within {self.max_rounds} rounds."
            )
            return

        self.state.round_number += 1
        self._round_had_new_offer = False
        self._turns_in_round = 0

    def step_round(self) -> list[dict[str, Any]]:
        """Execute all turns for the current round (or open if initialized)."""
        if self.state.status == "initialized":
            return [self.open_negotiation()]
        if self.state.status != "running":
            return []

        target_round = self.state.round_number
        entries: list[dict[str, Any]] = []
        while self.state.status == "running" and self.state.round_number == target_round:
            entry = self.step_turn()
            if entry is not None:
                entries.append(entry)
        return entries

    def run(self) -> dict[str, Any]:
        """Run the full negotiation loop until deal, breakdown, or deadlock."""
        if self.state.status == "initialized":
            self.open_negotiation()

        while self.state.status == "running":
            self.step_turn()

        return self.result()

    def result(self) -> dict[str, Any]:
        """Serialize the final negotiation outcome and transcript."""
        outcome = self.state.status if self.state.status in ("deal", "breakdown", "deadlock") else "deadlock"
        on_table = self.state.offer_on_table
        rounds = self.state.transcript[-1]["round"] if self.state.transcript else 0

        return {
            "scenario": self.scenario,
            "personalities": {agent.role: agent.personality for agent in self.agents},
            "parties": [
                {
                    "id": agent.id,
                    "role": agent.role,
                    "personality": agent.personality,
                    "skill": agent.skill,
                }
                for agent in self.agents
            ],
            "outcome": outcome,
            "outcome_reason": self.state.outcome_reason,
            "rounds": rounds,
            "final_terms": (
                on_table.model_dump(exclude_none=True)
                if outcome == "deal" and on_table is not None
                else None
            ),
            "satisfaction": {
                agent.role: utility(agent, on_table, self.issues)
                for agent in self.agents
            }
            if on_table is not None
            else {agent.role: 0.0 for agent in self.agents},
            "transcript": list(self.state.transcript),
        }


def _run_configured_negotiation(
    config: NegotiationConfig,
    scenario: str,
    provider: str = "auto",
    client: Optional[LLMClient] = None,
) -> dict[str, Any]:
    agents = build_configured_agents(config)
    orchestrator = OrchestratorAgent(
        scenario=scenario,
        agents=agents,
        opener_id=config.opener_id,
        max_rounds=config.rounds_limit,
        deadlock_after_stalled_rounds=config.deadlock_after_stalled_rounds,
        issues=config.issues,
        constraint=config.constraint,
        provider=provider,
        client=client,
    )
    return orchestrator.run()


def run_negotiation(
    scenario: str,
    opener_personality: str,
    responder_personality: str,
    max_rounds: int = 12,
    config: NegotiationConfig | None = None,
    provider: str = "auto",
    client: Optional[LLMClient] = None,
) -> dict[str, Any]:
    if config is not None:
        if scenario not in SCENARIO_ISSUES:
            raise ValueError("scenario must be vendor, job, or budget")
        if {issue.id for issue in config.issues} != SCENARIO_ISSUES[scenario]:
            raise ValueError(f"config issues do not match the {scenario} scenario")
        return _run_configured_negotiation(config, scenario, provider=provider, client=client)

    if scenario in ("job", "budget"):
        config = build_frontend_config(
            scenario, opener_personality, responder_personality, max_rounds
        )
        return _run_configured_negotiation(config, scenario, provider=provider, client=client)

    opener, responder = build_scenario(scenario, opener_personality, responder_personality)
    orchestrator = OrchestratorAgent(
        scenario=scenario,
        agents=[opener, responder],
        opener_id=opener.id,
        max_rounds=max_rounds,
        deadlock_after_stalled_rounds=max_rounds + 1,
        issues=None,
        constraint=None,
        provider=provider,
        client=client,
        single_turn_per_round=True,
    )
    return orchestrator.run()
