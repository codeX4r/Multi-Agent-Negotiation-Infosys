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
from app.models import (
    IssueTermField,
    NegotiationConfig,
    NegotiationIssue,
    NegotiationParty,
    Terms,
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

    vendor_stall = '{"action": "counter", "reasoning_summary": "Holding", "message": "12.5L", "proposed_terms": {"price": 1250000, "delivery_days": 30, "warranty_months": 24, "payment_days": 30}, "concessions": [], "confidence": 0.8}'
    buyer_stall = '{"action": "counter", "reasoning_summary": "Holding", "message": "9.5L", "proposed_terms": {"price": 950000, "delivery_days": 15, "warranty_months": 36, "payment_days": 60}, "concessions": [], "confidence": 0.8}'
    reject_reply = '{"action": "reject", "reasoning_summary": "The package still does not work.", "message": "I cannot accept these terms.", "proposed_terms": null, "concessions": [], "confidence": 0.9}'
    accept_reply = '{"action": "accept", "reasoning_summary": "Mediator split works", "message": "We accept the compromise.", "proposed_terms": null, "concessions": [], "confidence": 0.9}'

    mediation = {
        "analysis": "The parties are stalled between the vendor's margin and buyer's budget.",
        "reasoning": "These terms are feasible for both parties.",
        "terms": {
            "price": 1100000,
            "delivery_days": 30,
            "warranty_months": 18,
            "payment_days": 30,
        },
        "token_usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
    }
    with (
        patch("app.engine.llm_provider.create_provider") as mock_create,
        patch("app.engine.llm_mediator.generate_mediation", return_value=mediation),
    ):
        mock_provider = Mock()
        mock_provider.complete.side_effect = [
            '{"action": "open", "reasoning_summary": "Open", "message": "12.5L", "proposed_terms": {"price": 1250000, "delivery_days": 30, "warranty_months": 24, "payment_days": 30}, "concessions": [], "confidence": 0.9}',
            buyer_stall,
            vendor_stall,
            buyer_stall,
            vendor_stall,
            buyer_stall,
            vendor_stall,
            reject_reply,
            accept_reply,
            accept_reply,
        ]
        mock_create.return_value = mock_provider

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
    reject_index = next(
        index for index, entry in enumerate(result["transcript"])
        if entry.get("decision") == "reject"
    )
    assert result["transcript"][reject_index]["speaker_id"] == "buyer"
    next_participant_turn = next(
        entry for entry in result["transcript"][reject_index + 1:]
        if entry.get("speaker_id") in {"vendor", "buyer"}
    )
    assert next_participant_turn["speaker_id"] == "vendor"
    assert next_participant_turn["decision"] == "accept"
    deadlock_index = kinds.index("deadlock")
    analysis_index = kinds.index("mediator_analysis")
    recommendation_index = kinds.index("mediator_recommendation")
    assert deadlock_index < analysis_index < recommendation_index
    recommendation = result["transcript"][recommendation_index]
    assert recommendation["deadlock_status"]["stalled_rounds"] == 0
    assert recommendation["deadlock_status"]["threshold"] == config.deadlock_after_stalled_rounds


def test_deadlock_ends_in_breakdown_when_compromise_also_stalls():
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
            side_effect=MediationProposalError("No feasible budget package"),
        ),
    ):
        result = run_negotiation("budget", "aggressive", "collaborative", 12, config=config)

    assert result["outcome"] == "breakdown"
    assert "Mediation failed after deadlock detection" in result["outcome_reason"]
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
    agent_provider.complete.side_effect = [counter] * 12 + [acceptance] * 3

    mediator_provider = Mock()
    mediator_provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "Engineering, Marketing and Operations have repeated the same budget split.",
            "reasoning": "This allocation balances the stated priorities and preserves the 50 lakh cap.",
            "terms": {"eng": 21, "mkt": 15, "ops": 14, "timeline": 5},
        }),
        80,
        25,
    )

    with (
        patch("app.engine.llm_provider.create_provider", return_value=agent_provider),
        patch("app.engine.llm_mediator.create_provider", return_value=mediator_provider),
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
    assert transcript[deadlock_index]["deadlock_status"]["stalled_rounds"] == 3
    assert transcript[deadlock_index]["deadlock_status"]["threshold"] == 3
    assert transcript[analysis_index]["message"] == (
        "Engineering, Marketing and Operations have repeated the same budget split."
    )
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
    agent_provider.complete.side_effect = [counter] * 6 + [acceptance] * 3
    mediator_provider = Mock()
    mediator_provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": f"Reviewing the {scenario} participant priorities.",
            "reasoning": "The recommendation respects reservation values and constraints.",
            "terms": recommendation,
        }),
        30,
        10,
    )

    with (
        patch("app.engine.llm_provider.create_provider", return_value=agent_provider),
        patch("app.engine.llm_mediator.create_provider", return_value=mediator_provider),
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

    resumed_prompts = [
        call.args[1]
        for call in agent_provider.complete.call_args_list[6:]
    ]
    expected_offer = _format_terms(Terms(**recommendation), config.issues)
    assert len(resumed_prompts) == len(config.parties)
    assert all(f"Reviewing the {scenario} participant priorities." in prompt for prompt in resumed_prompts)
    assert all("Mediator recommendation." in prompt for prompt in resumed_prompts)
    assert all(expected_offer in prompt for prompt in resumed_prompts)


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
    agent_provider.complete.side_effect = [repeated_counter] * 30
    mediator_provider = Mock()
    mediator_provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "All participants continue to repeat the same allocation.",
            "reasoning": "The recommendation respects the shared budget.",
            "terms": {"eng": 21, "mkt": 15, "ops": 14, "timeline": 5},
        }),
        30,
        10,
    )

    with (
        patch("app.engine.llm_provider.create_provider", return_value=agent_provider),
        patch("app.engine.llm_mediator.create_provider", return_value=mediator_provider),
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
