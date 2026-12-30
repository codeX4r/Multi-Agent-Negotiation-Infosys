"""Tests for the Milestone 3 Deadlock Detection & Resolution Module."""

import json
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from app.engine.deadlock import DeadlockDetector
from app.engine.llm_agent import _format_terms
from app.engine.llm_mediator import MediationProposalError
from app.engine.orchestrator import run_negotiation
from app.engine.scenarios import build_frontend_config
from app.main import app
from app.schemas.llm_negotiation import LLMAgentDecision
from llm_wording_engine.llm_client import LLMError
from app.models import (
    IssueTermField,
    NegotiationConfig,
    NegotiationIssue,
    NegotiationParty,
    Terms,
)


def _opening_decision(agent):
    terms = agent.required_opening_offer or agent.config.target
    return LLMAgentDecision(
        action="open",
        reasoning_summary="Opening with the configured terms.",
        message="I propose these opening terms.",
        proposed_terms=terms,
    )


def _decide_only_after_mediator(
    agent, context, _issues, _constraint, _profile, on_stream_text=None, **_kwargs
):
    if context.current_offer is None:
        return _opening_decision(agent)
    has_recommendation = any(
        entry.get("kind") == "mediator_recommendation"
        for entry in context.conversation_history
    )
    if has_recommendation:
        return agent.decide(context, on_stream_text=on_stream_text)
    return LLMAgentDecision(
        action="counter",
        reasoning_summary="Maintaining the current proposal.",
        message="I maintain the current proposal.",
        proposed_terms=context.current_offer,
    )


def _counter_current_offer(
    agent, context, _issues, _constraint, _profile, _on_stream_text=None, **_kwargs
):
    if context.current_offer is None:
        return _opening_decision(agent)
    return LLMAgentDecision(
        action="counter",
        reasoning_summary="Maintaining the current proposal.",
        message="I maintain the current proposal.",
        proposed_terms=context.current_offer,
    )


def _accept_after_mediator(
    agent, context, _issues, _constraint, _profile, _on_stream_text=None, **_kwargs
):
    if context.current_offer is None:
        return _opening_decision(agent)
    has_recommendation = any(
        entry.get("kind") == "mediator_recommendation"
        for entry in context.conversation_history
    )
    if not has_recommendation:
        return _counter_current_offer(
            agent, context, _issues, _constraint, _profile, _on_stream_text, **_kwargs
        )
    return LLMAgentDecision(
        action="accept",
        reasoning_summary="I accept the current mediator offer.",
        message="I accept these exact terms.",
    )


def test_deadlock_detector_triggers_after_n_stalled_rounds():
    for threshold in (2, 3):
        detector = DeadlockDetector(threshold=threshold, autonomy=2)
        detector.record_round(1, max_rounds=8, round_had_new_offer=True, margin=0.25)
        assert not detector.should_trigger()
        for round_no in range(2, threshold + 1):
            detector.record_round(
                round_no,
                max_rounds=8,
                round_had_new_offer=False,
                margin=0.25,
            )
            assert not detector.should_trigger()
        detector.record_round(
            threshold + 1,
            max_rounds=8,
            round_had_new_offer=False,
            margin=0.25,
        )
        assert detector.should_trigger()
        assert detector.stalled_rounds_peak == threshold
        assert len(detector.risk_history) == threshold + 1


def test_deadlock_after_mediation_resets_count_and_does_not_repeat_auto_mediation():
    detector = DeadlockDetector(threshold=2, autonomy=2)
    detector.last_accepts = ["buyer"]
    detector.record_round(1, 8, round_had_new_offer=True, margin=0.25)
    detector.record_round(2, 8, round_had_new_offer=False, margin=0.25)
    detector.record_round(3, 8, round_had_new_offer=False, margin=0.25)

    assert detector.should_trigger()
    assert detector.begin_mediation(3)
    assert detector.stalled_rounds == 0
    assert detector.last_accepts == []

    detector.record_round(4, 8, round_had_new_offer=False, margin=0.25)
    assert detector.stalled_rounds == 1
    assert not detector.should_trigger()
    detector.record_round(5, 8, round_had_new_offer=False, margin=0.25)
    assert detector.should_trigger()
    assert not detector.begin_mediation(5)

    action, _, reason = detector.resolve(5, [], [], None, set())
    assert action == "breakdown"
    assert "after mediator intervention" in reason
    assert [item["action"] for item in detector.interventions] == [
        "mediate",
        "declare_breakdown",
    ]


def test_deadlock_reason_describes_lack_of_progress_when_counters_were_submitted():
    config = build_frontend_config("vendor", "collaborative", "collaborative", 8)
    counteroffers = [
        Terms(price=1100000, delivery_days=30, warranty_months=18, payment_days=30),
        Terms(price=1100000, delivery_days=30, warranty_months=24, payment_days=30),
    ]
    detector = DeadlockDetector(threshold=2, autonomy=1, stalled_rounds=2)

    action, _, reason = detector.resolve(
        4, counteroffers, config.issues, config.constraint, set()
    )

    assert action == "breakdown"
    assert "No meaningful progress was made for 2 consecutive rounds" in reason
    assert "No new offer appeared" not in reason


def test_practice_deadlock_check_uses_configured_threshold():
    with TestClient(app) as client:
        for scenario in ("vendor", "job", "budget"):
            for threshold in (2, 3):
                config = build_frontend_config(
                    scenario, "collaborative", "collaborative", 8
                )
                config.deadlock_after_stalled_rounds = threshold
                opener = next(
                    party for party in config.parties
                    if party.id == config.opener_id
                )
                table = {
                    IssueTermField[issue.id]: opener.target[issue.id]
                    for issue in config.issues
                }
                request = {
                    "scenario": scenario,
                    "config": config.model_dump(),
                    "current_round": 1,
                    "table": table,
                    "table_by": config.opener_id,
                    "previous_table": None,
                    "stalled_rounds": 0,
                    "last_progress_score": None,
                    "accepts": [],
                    "last_accepts": [],
                    "repeated_offer": False,
                }

                for expected_stalls in range(threshold + 1):
                    response = client.post(
                        "/api/v1/negotiate/deadlock-check", json=request
                    )
                    assert response.status_code == 200
                    data = response.json()
                    assert data["stalled_rounds"] == expected_stalls
                    assert data["threshold"] == threshold
                    assert data["meaningful_progress"] is (expected_stalls == 0)
                    assert data["detected"] is (expected_stalls == threshold)
                    request.update({
                        "current_round": request["current_round"] + 1,
                        "previous_table": table,
                        "stalled_rounds": data["stalled_rounds"],
                        "last_progress_score": data["progress_score"],
                        "repeated_offer": True,
                    })


def test_deadlock_mediator_compromise_respects_budget_constraint():
    config = build_frontend_config("budget", "aggressive", "collaborative", 10)
    last_offers = [
        Terms(eng=28, mkt=14, ops=8, timeline=9),
        Terms(eng=10, mkt=22, ops=18, timeline=4),
        Terms(eng=10, mkt=22, ops=18, timeline=7),
    ]
    compromise = DeadlockDetector.suggest_compromise(
        last_offers, config.issues, config.constraint
    )
    assert compromise is not None
    assert compromise.eng + compromise.mkt + compromise.ops == 50
    assert 8 <= compromise.eng <= 34
    assert 6 <= compromise.mkt <= 30
    assert 5 <= compromise.ops <= 28
    assert 3 <= compromise.timeline <= 9


def test_deadlock_mediator_resolves_stalled_llm_negotiation_into_deal():
    """When LLM agents repeat identical offers, Mediator intervenes and parties can accept."""
    config = NegotiationConfig(
        parties=[
            NegotiationParty(
                id="vendor",
                role="Vendor",
                personality="aggressive",
                skill="expert",
                target={"price": 1250000, "delivery": 30, "warranty": 24, "payment": 30},
                walk_away={"price": 1000000, "delivery": 45, "warranty": 6, "payment": 60},
                weights={"price": 0.5, "delivery": 0.2, "warranty": 0.2, "payment": 0.1},
            ),
            NegotiationParty(
                id="buyer",
                role="Buyer",
                personality="collaborative",
                skill="skilled",
                target={"price": 950000, "delivery": 15, "warranty": 36, "payment": 60},
                walk_away={"price": 1200000, "delivery": 35, "warranty": 12, "payment": 30},
                weights={"price": 0.4, "delivery": 0.3, "warranty": 0.2, "payment": 0.1},
            ),
        ],
        issues=[
            NegotiationIssue(id="price", min=900000, max=1300000, step=10000),
            NegotiationIssue(id="delivery", min=10, max=45, step=1),
            NegotiationIssue(id="warranty", min=6, max=36, step=6),
            NegotiationIssue(id="payment", min=0, max=60, step=15),
        ],
        opener_id="vendor",
        rounds_limit=8,
        deadlock_after_stalled_rounds=2,
        orchestrator_autonomy=2,
    )

    mediation = {
        "analysis": "The mediator recommends this feasible package as a basis for discussion.",
        "recommendation_message": (
            "The Vendor gives up further price movement and gets 30-day delivery; the Buyer "
            "gets an 18-month warranty at the proposed price."
        ),
        "reasoning": "Each participant must independently respond to these exact terms.",
        "terms": {
            "price": 1100000,
            "delivery_days": 30,
            "warranty_months": 18,
            "payment_days": 30,
        },
        "token_usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
    }
    buyer_countered = False

    def decide(agent, context, _issues, _constraint, profile, _on_stream_text=None, **_kwargs):
        nonlocal buyer_countered
        if context.current_offer is None:
            return _opening_decision(agent)
        has_recommendation = any(
            entry.get("kind") == "mediator_recommendation"
            for entry in context.conversation_history
        )
        if has_recommendation and profile.id == "buyer" and not buyer_countered:
            buyer_countered = True
            return LLMAgentDecision(
                action="counter",
                reasoning_summary="This package leaves room for a different trade-off.",
                message="I counter with these terms to address the remaining gap.",
                proposed_terms=Terms(**mediation["terms"]),
            )
        if has_recommendation:
            return LLMAgentDecision(
                action="accept",
                reasoning_summary="The package supports a workable agreement.",
                message="I accept the current offer.",
            )
        return LLMAgentDecision(
            action="counter",
            reasoning_summary="This proposal leaves room for a different trade-off.",
            message="I counter with the current terms to keep negotiating.",
            proposed_terms=context.current_offer,
        )

    with (
        patch("app.engine.llm_provider.create_provider") as mock_create,
        patch("app.engine.llm_mediator.generate_mediation", return_value=mediation),
        patch(
            "app.engine.orchestrator._decide_llm_turn",
            side_effect=decide,
        ),
        patch(
            "app.engine.orchestrator.DeadlockDetector.should_trigger",
            side_effect=[True] + [False] * config.rounds_limit,
        ),
    ):
        mock_create.return_value = Mock()

        result = run_negotiation("vendor", "aggressive", "collaborative", 8, config=config)

    assert result["outcome"] == "deal"
    assert result["final_terms"]["price"] == 1100000
    assert result["analytics"]["deadlock"]["detected"] is True
    assert any(i["action"] == "mediate" for i in result["analytics"]["deadlock"]["interventions"])
    kinds = [entry.get("kind") for entry in result["transcript"]]
    assert result["transcript"][0]["message"].startswith("Negotiation started.")
    assert "round" in kinds
    assert "deadlock" in kinds
    assert "mediator_analysis" in kinds
    assert "mediator_recommendation" in kinds
    counter_index = next(
        index for index, entry in enumerate(result["transcript"])
        if entry.get("decision") == "counter"
        and entry.get("speaker_id") == "buyer"
        and entry.get("round") > next(
            item["round"] for item in result["transcript"]
            if item.get("kind") == "mediator_recommendation"
        )
    )
    assert result["transcript"][counter_index]["speaker_id"] == "buyer"
    next_participant_turn = next(
        entry for entry in result["transcript"][counter_index + 1:]
        if entry.get("speaker_id") in {"vendor", "buyer"}
    )
    assert next_participant_turn["speaker_id"] == "vendor"
    assert next_participant_turn["decision"] == "accept"
    recommendation = next(
        entry for entry in result["transcript"]
        if entry.get("kind") == "mediator_recommendation"
    )
    assert result["transcript"][counter_index]["offer_version"] == recommendation["offer_version"] + 1
    assert next_participant_turn["offer_version"] == result["transcript"][counter_index]["offer_version"]
    deadlock_index = kinds.index("deadlock")
    analysis_index = kinds.index("mediator_analysis")
    recommendation_index = kinds.index("mediator_recommendation")
    assert deadlock_index < analysis_index < recommendation_index
    recommendation = result["transcript"][recommendation_index]
    assert recommendation["deadlock_status"]["stalled_rounds"] == 0
    assert recommendation["deadlock_status"]["threshold"] == config.deadlock_after_stalled_rounds


def test_mediator_rejection_still_collects_every_participant_response():
    config = build_frontend_config("vendor", "aggressive", "collaborative", 4)
    config.opening_offer = {
        "price": 1100000,
        "delivery_days": 30,
        "warranty_months": 18,
        "payment_days": 30,
    }
    config.deadlock_after_stalled_rounds = 1
    config.orchestrator_autonomy = 2
    recommendation_terms = {
        "price": 1100000,
        "delivery_days": 30,
        "warranty_months": 18,
        "payment_days": 30,
    }

    def decide(
        agent,
        context,
        _issues,
        _constraint,
        profile,
        _on_stream_text=None,
        allow_configured_opening=False,
        **_kwargs,
    ):
        if context.current_offer is None:
            return _opening_decision(agent)
        if any(
            entry.get("kind") == "mediator_recommendation"
            for entry in context.conversation_history
        ):
            return LLMAgentDecision(
                action="reject",
                reasoning_summary="This recommendation does not resolve my concern.",
                message="I reject the mediator recommendation.",
            )
        return LLMAgentDecision(
            action="counter",
            reasoning_summary="I am moving toward the other parties' offer.",
            message="I counter with these revised terms.",
            proposed_terms=profile.target,
        )

    mediation = {
        "analysis": "The current package is unaccepted and price remains the largest gap.",
        "recommendation_message": (
            "The Vendor gives up price and receives delivery terms; the Buyer and Finance "
            "receive the proposed price and service package."
        ),
        "reasoning": "The package narrows the current public disagreement.",
        "terms": recommendation_terms,
        "token_usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
    }
    with (
        patch("app.engine.llm_provider.create_provider", return_value=Mock()),
        patch("app.engine.llm_mediator.generate_mediation", return_value=mediation),
        patch("app.engine.orchestrator._decide_llm_turn", side_effect=decide),
        patch("app.engine.orchestrator.DeadlockDetector.should_trigger", return_value=True),
    ):
        result = run_negotiation(
            "vendor", "aggressive", "collaborative", 4, config=config,
        )

    recommendation_index = next(
        index for index, entry in enumerate(result["transcript"])
        if entry.get("kind") == "mediator_recommendation"
    )
    recommendation_round = result["transcript"][recommendation_index]["round"]
    participant_ids = {party.id for party in config.parties}
    responses = [
        entry for entry in result["transcript"][recommendation_index + 1:]
        if entry.get("round") == recommendation_round + 1
        and entry.get("speaker_id") in participant_ids
    ]

    assert [entry["speaker_id"] for entry in responses] == [
        "buyer", "finance", "vendor",
    ]
    assert all(entry["decision"] == "reject" for entry in responses)
    assert result["outcome"] == "breakdown"
    assert "rejected by Buyer, Finance, Supplier" in result["outcome_reason"]


@pytest.mark.parametrize(
    ("failure", "logged_detail"),
    [
        pytest.param(
            LLMError(
                'HTTP 503: {"error":{"message":"Spikes in demand are usually temporary."}}'
            ),
            "HTTP 503",
            id="provider-error",
        ),
        pytest.param(
            MediationProposalError("No feasible budget package"),
            "No feasible budget package",
            id="invalid-recommendation",
        ),
    ],
)
def test_deadlock_ends_in_breakdown_without_exposing_failure_detail(
    caplog, failure, logged_detail
):
    """A failed mediator recommendation ends the negotiation with an explicit reason."""
    config_data = build_frontend_config("budget", "aggressive", "collaborative", 12).model_dump()
    config_data["deadlock_after_stalled_rounds"] = 2
    config_data["orchestrator_autonomy"] = 2
    fixed_by_party = {
        "eng": {"eng": 30, "mkt": 10, "ops": 10, "timeline": 9},
        "mkt": {"eng": 10, "mkt": 30, "ops": 10, "timeline": 3},
        "ops": {"eng": 12, "mkt": 10, "ops": 28, "timeline": 6},
    }
    for party in config_data["parties"]:
        party["target"] = fixed_by_party[party["id"]]
        party["walk_away"] = fixed_by_party[party["id"]]

    config = NegotiationConfig.model_validate(config_data)
    with (
        patch("app.engine.llm_provider.create_provider", return_value=None),
        patch(
            "app.engine.llm_mediator.generate_mediation",
            side_effect=failure,
        ),
    ):
        result = run_negotiation("budget", "aggressive", "collaborative", 12, config=config)

    public_message = (
        "Mediation is currently unavailable. We couldn't generate a suitable resolution, "
        "so the negotiation ended without an agreement."
    )
    transcript = json.dumps(result["transcript"])
    assert result["outcome"] == "breakdown"
    assert result["outcome_reason"] == public_message
    assert result["transcript"][-1]["message"] == public_message
    assert "HTTP 503" not in transcript
    assert "Spikes in demand" not in transcript
    assert logged_detail in caplog.text
    assert any(entry.get("kind") == "deadlock" for entry in result["transcript"])
    assert result["transcript"][-1]["kind"] == "breakdown"
    assert result["rounds"] < 12
    assert result["analytics"]["deadlock"]["detected"] is True
    actions = [i["action"] for i in result["analytics"]["deadlock"]["interventions"]]
    assert "mediate" in actions and "declare_breakdown" in actions


def test_budget_simulation_runs_llm_mediation_and_resumes_agent_turns():
    config_data = build_frontend_config("budget", "aggressive", "collaborative", 8).model_dump()
    config_data.update({
        "deadlock_after_stalled_rounds": 3,
        "orchestrator_autonomy": 2,
        "opening_offer": {"eng": 20, "mkt": 16, "ops": 14, "timeline": 6},
    })
    for party in config_data["parties"]:
        party["goal"] = f"Protect {party['role']}'s allocation and delivery priorities."
        party["constraints"] = [f"{party['role']} must stay within the shared 50 lakh budget."]
        party["batna_text"] = f"{party['role']} can reject an infeasible allocation."
    config = NegotiationConfig.model_validate(config_data)

    stalled_terms = {"eng": 20, "mkt": 16, "ops": 14, "timeline": 6}
    counter = json.dumps({
        "action": "counter",
        "reasoning_summary": "Maintain current allocation.",
        "message": "I maintain this allocation.",
        "proposed_terms": stalled_terms,
        "concessions": [],
        "confidence": 0.8,
    })
    acceptance = json.dumps({
        "action": "accept",
        "reasoning_summary": "The mediator recommendation meets my constraints.",
        "message": "I accept the mediator recommendation.",
        "proposed_terms": None,
        "concessions": [],
        "confidence": 0.9,
    })
    agent_provider = Mock()
    agent_provider.complete.side_effect = lambda system, _user: (
        acceptance if "Mediator recommendation." in system else counter
    )

    mediator_provider = Mock()
    mediator_provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "The mediator recommends this feasible package as a basis for discussion.",
            "recommendation_message": (
                "The Engineering group gives up part of its request and receives the proposed "
                "timeline; Marketing and Operations get the listed allocations."
            ),
            "reasoning": "Each participant must independently respond to these exact terms.",
            "terms": {"eng": 21, "mkt": 15, "ops": 14, "timeline": 5},
        }),
        80,
        25,
    )

    with (
        patch("app.engine.llm_provider.create_provider", return_value=agent_provider),
        patch("app.engine.llm_mediator.create_provider", return_value=mediator_provider),
        patch(
            "app.engine.orchestrator._decide_llm_turn",
            side_effect=_accept_after_mediator,
        ),
        patch(
            "app.engine.orchestrator.DeadlockDetector.should_trigger",
            return_value=True,
        ),
    ):
        result = run_negotiation("budget", "aggressive", "collaborative", 8, config=config)

    assert result["outcome"] == "deal"
    assert result["final_terms"] == {"eng": 21, "mkt": 15, "ops": 14, "timeline": 5}
    assert sum(result["final_terms"][key] for key in ("eng", "mkt", "ops")) == 50

    transcript = result["transcript"]
    kinds = [entry.get("kind") for entry in transcript]
    deadlock_index = kinds.index("deadlock")
    analysis_index = kinds.index("mediator_analysis")
    recommendation_index = kinds.index("mediator_recommendation")
    assert deadlock_index < analysis_index < recommendation_index
    assert transcript[deadlock_index]["deadlock_status"]["threshold"] == 3
    assert "basis for discussion" in transcript[analysis_index]["message"]
    assert transcript[recommendation_index]["offer"] == result["final_terms"]

    subsequent_responses = [
        entry for entry in transcript[recommendation_index + 1:]
        if entry.get("speaker_id") in {"eng", "mkt", "ops"}
        and entry.get("decision") in {"accept", "reject", "counter"}
    ]
    assert [entry["speaker_id"] for entry in subsequent_responses] == ["mkt", "ops", "eng"]
    assert all(entry["decision"] == "accept" for entry in subsequent_responses)
    assert subsequent_responses[-1]["deal_reached"] is True

    mediation_prompt = json.loads(mediator_provider.complete_with_tokens.call_args.args[1])
    context = mediation_prompt["negotiation_context"]
    assert context["shared_derived_constraint"]["total"] == 50
    assert any(entry["offer"] == stalled_terms for entry in context["complete_transcript"])
    assert context["participants"][0]["goal"] == config.parties[0].goal
    assert context["participants"][0]["hard_constraints"] == config.parties[0].constraints
    assert result["total_input_tokens"] >= 80
    assert result["total_output_tokens"] >= 25


@pytest.mark.parametrize(
    ("scenario", "opening_terms", "recommendation"),
    [
        (
            "vendor",
            {"price": 1150000, "delivery_days": 35, "warranty_months": 18, "payment_days": 30},
            {"price": 1110000, "delivery_days": 30, "warranty_months": 18, "payment_days": 30},
        ),
        (
            "job",
            {"salary": 20, "bonus": 2, "start": 4, "remote": 2},
            {"salary": 18, "bonus": 1.5, "start": 3, "remote": 3},
        ),
        (
            "budget",
            {"eng": 18, "mkt": 16, "ops": 16, "timeline": 6},
            {"eng": 20, "mkt": 14, "ops": 16, "timeline": 6},
        ),
    ],
)
def test_mediator_recommendation_reaches_agents_in_every_scenario(
    scenario, opening_terms, recommendation
):
    config_data = build_frontend_config(
        scenario, "aggressive", "collaborative", 8
    ).model_dump()
    config_data.update({
        "deadlock_after_stalled_rounds": 1,
        "orchestrator_autonomy": 2,
        "opening_offer": opening_terms,
    })
    config = NegotiationConfig.model_validate(config_data)
    counter = json.dumps({
        "action": "counter",
        "reasoning_summary": "Hold the current terms.",
        "message": "I maintain my current position.",
        "proposed_terms": opening_terms,
        "concessions": [],
        "confidence": 0.8,
    })
    acceptance = json.dumps({
        "action": "accept",
        "reasoning_summary": "The mediator recommendation is acceptable.",
        "message": "I accept the mediator recommendation.",
        "proposed_terms": None,
        "concessions": [],
        "confidence": 0.9,
    })
    agent_provider = Mock()
    agent_provider.complete.side_effect = lambda system, _user: (
        acceptance if "Mediator recommendation." in system else counter
    )
    mediator_provider = Mock()
    mediator_provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "The mediator recommends this feasible package as a basis for discussion.",
            "recommendation_message": (
                "The Engineering group gives up part of its request and receives the proposed "
                "timeline; Marketing and Operations get the listed allocations."
            ),
            "reasoning": "Each participant must independently respond to these exact terms.",
            "terms": recommendation,
        }),
        30,
        10,
    )

    with (
        patch("app.engine.llm_provider.create_provider", return_value=agent_provider),
        patch("app.engine.llm_mediator.create_provider", return_value=mediator_provider),
        patch(
            "app.engine.orchestrator._decide_llm_turn",
            side_effect=_accept_after_mediator,
        ),
        patch(
            "app.engine.orchestrator.DeadlockDetector.should_trigger",
            return_value=True,
        ),
    ):
        result = run_negotiation(
            scenario, "aggressive", "collaborative", 8, config=config
        )

    assert result["outcome"] == "deal"
    transcript = result["transcript"]
    recommendation_index = next(
        index for index, entry in enumerate(transcript)
        if entry.get("kind") == "mediator_recommendation"
    )
    recommendation_event = transcript[recommendation_index]
    assert recommendation_event["offer"] == recommendation
    assert recommendation_event["deal_reached"] is False
    participant_ids = {party.id for party in config.parties}
    responses = [
        entry for entry in transcript[recommendation_index + 1:]
        if entry.get("speaker_id") in participant_ids
        and entry.get("decision") in {"accept", "reject", "counter"}
    ]
    assert {entry["speaker_id"] for entry in responses} == participant_ids
    assert all(entry["decision"] == "accept" for entry in responses)



def test_second_simulation_deadlock_after_mediation_ends_without_repeating_mediator():
    config_data = build_frontend_config("budget", "aggressive", "collaborative", 8).model_dump()
    config_data.update({
        "deadlock_after_stalled_rounds": 2,
        "orchestrator_autonomy": 2,
        "opening_offer": {"eng": 20, "mkt": 16, "ops": 14, "timeline": 6},
    })
    config = NegotiationConfig.model_validate(config_data)
    repeated_counter = json.dumps({
        "action": "counter",
        "reasoning_summary": "Maintain the current allocation.",
        "message": "I maintain this allocation.",
        "proposed_terms": {"eng": 20, "mkt": 16, "ops": 14, "timeline": 6},
        "concessions": [],
        "confidence": 0.8,
    })
    agent_provider = Mock()
    agent_provider.complete.side_effect = lambda _system, _user: repeated_counter
    mediator_provider = Mock()
    mediator_provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "The mediator recommends this feasible package as a basis for discussion.",
            "recommendation_message": (
                "The Engineering group gives up part of its request and receives the proposed "
                "timeline; Marketing and Operations get the listed allocations."
            ),
            "reasoning": "Each participant must independently respond to these exact terms.",
            "terms": {"eng": 21, "mkt": 15, "ops": 14, "timeline": 5},
        }),
        30,
        10,
    )

    with (
        patch("app.engine.llm_provider.create_provider", return_value=agent_provider),
        patch("app.engine.llm_mediator.create_provider", return_value=mediator_provider),
        patch(
            "app.engine.orchestrator._decide_llm_turn",
            side_effect=_counter_current_offer,
        ),
        patch(
            "app.engine.orchestrator.DeadlockDetector.should_trigger",
            return_value=True,
        ),
    ):
        result = run_negotiation("budget", "aggressive", "collaborative", 8, config=config)

    interventions = result["analytics"]["deadlock"]["interventions"]
    assert result["outcome"] == "breakdown"
    assert result["outcome_reason"].endswith("after mediator intervention.")
    assert [item["action"] for item in interventions] == ["mediate", "declare_breakdown"]
    kinds = [entry.get("kind") for entry in result["transcript"]]
    assert kinds.count("mediator_recommendation") == 1
    assert kinds.count("deadlock") == 2
    assert kinds[-1] == "breakdown"


def test_step_validation_accepts_mediator_compromise_offer_on_table():
    from app.engine.orchestrator import _validate_step_offer_matches_transcript
    from app.models import Terms

    mediator_terms = {
        "price": 1075000,
        "delivery_days": 28,
        "warranty_months": 12,
        "payment_days": 30,
    }
    transcript = [
        {
            "round": 1,
            "speaker": "Buyer",
            "speaker_id": "buyer",
            "decision": "open",
            "message": "Opening offer",
            "offer": {
                "price": 950000,
                "delivery_days": 15,
                "warranty_months": 24,
                "payment_days": 60,
            },
        },
        {
            "round": 3,
            "speaker": "Moderator",
            "speaker_id": "orchestrator",
            "decision": "counter",
            "message": "Mediator: split-the-difference proposal.",
            "offer": mediator_terms,
        },
    ]

    _validate_step_offer_matches_transcript(
        "vendor",
        Terms(**mediator_terms),
        transcript,
        {"buyer", "vendor", "finance"},
    )
