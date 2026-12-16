"""Tests for LLM-driven orchestrator."""

import json
from unittest.mock import Mock, patch
import pytest
from fastapi.testclient import TestClient
from app.engine.orchestrator import run_negotiation
from app.main import app
from app.engine.scenarios import build_frontend_config
from app.models import (
    NegotiationConfig,
    NegotiationParty,
    NegotiationIssue,
    SumConstraint,
    Terms
)
from app.schemas.llm_negotiation import LLMAgentDecision


def make_vendor_config():
    """Create a minimal 2-party vendor config for testing."""
    return NegotiationConfig(
        parties=[
            NegotiationParty(
                id="vendor",
                role="Vendor",
                personality="aggressive",
                skill="expert",
                target={"price": 1250000, "delivery": 30, "warranty": 24, "payment": 30},
                walk_away={"price": 1000000, "delivery": 45, "warranty": 6, "payment": 60},
                weights={"price": 0.5, "delivery": 0.2, "warranty": 0.2, "payment": 0.1}
            ),
            NegotiationParty(
                id="buyer",
                role="Buyer",
                personality="collaborative",
                skill="skilled",
                target={"price": 900000, "delivery": 15, "warranty": 36, "payment": 60},
                walk_away={"price": 1100000, "delivery": 30, "warranty": 12, "payment": 30},
                weights={"price": 0.4, "delivery": 0.3, "warranty": 0.2, "payment": 0.1}
            ),
        ],
        issues=[
            NegotiationIssue(id="price", min=900000, max=1300000, step=10000),
            NegotiationIssue(id="delivery", min=10, max=45, step=1),
            NegotiationIssue(id="warranty", min=6, max=36, step=6),
            NegotiationIssue(id="payment", min=0, max=60, step=15),
        ],
        opener_id="vendor",
        rounds_limit=6,
        deadlock_after_stalled_rounds=3,
        climate="volatile",
    )


def test_orchestrator_runs_llm_negotiation():
    """Test orchestrator runs a complete LLM-driven negotiation."""
    config = make_vendor_config()

    # Mock LLM provider to return scripted decisions
    with patch('app.engine.llm_provider.create_provider') as mock_create:
        mock_provider = Mock()
        # The configured opening offer is placed before LLM turns begin.
        mock_provider.complete.side_effect = [
            # Buyer counters
            '{"action": "counter", "reasoning_summary": "Too high", "message": "We can do 10L", "proposed_terms": {"price": 1000000, "delivery_days": 20, "warranty_months": 18, "payment_days": 30}, "concessions": [], "confidence": 0.7}',
            # Vendor accepts
            '{"action": "accept", "reasoning_summary": "Within range", "message": "Deal", "proposed_terms": null, "concessions": [], "confidence": 0.8}',
        ]
        mock_create.return_value = mock_provider

        result = run_negotiation("vendor", "aggressive", "collaborative", 6, config=config)

        assert result["outcome"] in ["deal", "breakdown", "deadlock"]
        assert "transcript" in result
        assert len(result["transcript"]) >= 2
        # First entry should be open
        assert result["transcript"][0]["decision"] == "open"
        # Should have proper structure
        assert "final_terms" in result
        assert "satisfaction" in result


def test_orchestrator_three_party_budget():
    """Test orchestrator handles 3-party budget scenario."""
    config = NegotiationConfig(
        parties=[
            NegotiationParty(
                id="eng",
                role="Eng Head",
                personality="collaborative",
                skill="expert",
                target={"eng": 22, "mkt": 14, "ops": 14, "timeline": 6},
                walk_away={"eng": 18, "mkt": 10, "ops": 22, "timeline": 3},
                weights={"eng": 0.4, "mkt": 0.2, "ops": 0.3, "timeline": 0.1}
            ),
            NegotiationParty(
                id="mkt",
                role="Mkt Head",
                personality="aggressive",
                skill="skilled",
                target={"eng": 18, "mkt": 20, "ops": 12, "timeline": 6},
                walk_away={"eng": 12, "mkt": 13, "ops": 25, "timeline": 3},
                weights={"eng": 0.2, "mkt": 0.5, "ops": 0.2, "timeline": 0.1}
            ),
            NegotiationParty(
                id="ops",
                role="Ops Head",
                personality="risk_averse",
                skill="expert",
                target={"eng": 18, "mkt": 12, "ops": 20, "timeline": 6},
                walk_away={"eng": 12, "mkt": 10, "ops": 28, "timeline": 3},
                weights={"eng": 0.2, "mkt": 0.1, "ops": 0.6, "timeline": 0.1}
            ),
        ],
        issues=[
            NegotiationIssue(id="eng", min=8, max=34, step=1),
            NegotiationIssue(id="mkt", min=6, max=30, step=1),
            NegotiationIssue(id="ops", min=5, max=28, step=1, derived=True),
            NegotiationIssue(id="timeline", min=3, max=9, step=1),
        ],
        opener_id="eng",
        rounds_limit=8,
        deadlock_after_stalled_rounds=3,
        climate="volatile",
        constraint=SumConstraint(type="sum", total=50, derived="ops", of=["eng", "mkt"]),
    )

    with patch('app.engine.llm_provider.create_provider') as mock_create:
        mock_provider = Mock()
        # Eng's configured offer is followed by Mkt/Ops counters and acceptances.
        mock_provider.complete.side_effect = [
            # Mkt counters
            '{"action": "counter", "reasoning_summary": "Need more marketing", "message": "Counter", "proposed_terms": {"eng": 20, "mkt": 18, "ops": 12, "timeline": 6}, "concessions": [], "confidence": 0.7}',
            # Ops counters
            '{"action": "counter", "reasoning_summary": "Need more ops", "message": "Counter", "proposed_terms": {"eng": 18, "mkt": 14, "ops": 18, "timeline": 6}, "concessions": [], "confidence": 0.7}',
            # Eng accepts
            '{"action": "accept", "reasoning_summary": "Good", "message": "Accept", "proposed_terms": null, "concessions": [], "confidence": 0.8}',
            # Mkt accepts
            '{"action": "accept", "reasoning_summary": "Good", "message": "Accept", "proposed_terms": null, "concessions": [], "confidence": 0.8}',
            # Ops accepts
            '{"action": "accept", "reasoning_summary": "Good", "message": "Accept", "proposed_terms": null, "concessions": [], "confidence": 0.8}',
        ]
        mock_create.return_value = mock_provider

        result = run_negotiation("budget", "collaborative", "aggressive", 8, config=config)

        assert result["outcome"] == "deal"
        assert result["final_terms"] is not None
        # Budget sum should be 50
        terms = result["final_terms"]
        assert abs(terms["eng"] + terms["mkt"] + terms["ops"] - 50) < 1e-8


def test_orchestrator_reject_causes_breakdown():
    """Test that explicit reject causes breakdown."""
    config = make_vendor_config()

    with patch('app.engine.llm_provider.create_provider') as mock_create:
        mock_provider = Mock()
        # Buyer rejects the configured Vendor opening offer.
        mock_provider.complete.side_effect = [
            '{"action": "reject", "reasoning_summary": "Unacceptable", "message": "No deal", "proposed_terms": null, "concessions": [], "confidence": 0.9}',
        ]
        mock_create.return_value = mock_provider

        result = run_negotiation("vendor", "aggressive", "collaborative", 6, config=config)

        assert result["outcome"] == "breakdown"


def test_orchestrator_round_limit_deadlock():
    """Test that round limit causes deadlock."""
    config = make_vendor_config()
    config.rounds_limit = 2  # Very short limit

    with patch('app.engine.llm_provider.create_provider') as mock_create:
        mock_provider = Mock()
        # Keep countering without accepting (configured open + 2 rounds * 2 parties).
        mock_provider.complete.side_effect = [
            '{"action": "counter", "reasoning_summary": "Counter", "message": "Counter", "proposed_terms": {"price": 1000000, "delivery_days": 20, "warranty_months": 18, "payment_days": 30}, "concessions": [], "confidence": 0.7}',
            '{"action": "counter", "reasoning_summary": "Counter", "message": "Counter", "proposed_terms": {"price": 1100000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30}, "concessions": [], "confidence": 0.7}',
            '{"action": "counter", "reasoning_summary": "Counter", "message": "Counter", "proposed_terms": {"price": 1050000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30}, "concessions": [], "confidence": 0.7}',
            '{"action": "counter", "reasoning_summary": "Counter", "message": "Counter", "proposed_terms": {"price": 1080000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30}, "concessions": [], "confidence": 0.7}',
        ]
        mock_create.return_value = mock_provider

        result = run_negotiation("vendor", "aggressive", "collaborative", 2, config=config)

        assert result["outcome"] in ["deadlock", "breakdown"]


def test_orchestrator_three_party_job():
    """Test orchestrator handles 3-party job scenario end-to-end with mocked LLM."""
    from app.engine.scenarios import build_frontend_config

    config = build_frontend_config("job", "collaborative", "collaborative", 6)

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.side_effect = [
            '{"action": "counter", "reasoning_summary": "Need earlier start", "message": "Can we do 18 LPA and 3 weeks?", "proposed_terms": {"salary": 18.0, "bonus": 1.5, "start": 3, "remote": 3}, "concessions": [], "confidence": 0.8}',
            '{"action": "accept", "reasoning_summary": "Matches band and start date", "message": "That works for us.", "proposed_terms": null, "concessions": [], "confidence": 0.9}',
            '{"action": "accept", "reasoning_summary": "Within band", "message": "Agreed.", "proposed_terms": null, "concessions": [], "confidence": 0.9}',
        ]
        mock_create.return_value = mock_provider

        result = run_negotiation("job", "collaborative", "collaborative", 6, config=config)

        assert result["outcome"] == "deal"
        assert result["final_terms"] == {"salary": 18.0, "bonus": 1.5, "start": 3, "remote": 3}
        assert result["analytics"]["zopa"]["deal_possible"] is True


def test_orchestrator_offline_fallback_without_provider():
    """When no LLM provider is configured, orchestrator falls back to rule-based engine."""
    with patch("app.engine.llm_provider.create_provider", return_value=None):
        result = run_negotiation("budget", "aggressive", "collaborative", 8)

    assert result["outcome"] in ("deal", "breakdown", "deadlock")
    assert len(result["transcript"]) >= 2
    for entry in result["transcript"]:
        if entry["offer"] is not None:
            assert entry["offer"]["eng"] + entry["offer"]["mkt"] + entry["offer"]["ops"] == 50


def test_negotiate_step_returns_one_llm_turn():
    """The step endpoint returns one validated reply without running a full negotiation."""
    config = make_vendor_config()
    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.return_value = (
            '{"action": "counter", "reasoning_summary": "Adjusting the price", '
            '"message": "We can meet at $1,000,000.", "proposed_terms": '
            '{"price": 1000000, "delivery_days": 20, "warranty_months": 18, '
            '"payment_days": 30}, "concessions": [], "confidence": 0.9}'
        )
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": "vendor",
                    "config": config.model_dump(),
                    "current_round": 1,
                    "table": {
                        "price": 1250000,
                        "delivery_days": 30,
                        "warranty_months": 24,
                        "payment_days": 30,
                    },
                    "transcript_so_far": [
                        {
                            "round": 0,
                            "speaker": "Vendor",
                            "speaker_id": "vendor",
                            "decision": "open",
                            "utility": 0.9,
                            "message": "Here is our proposal.",
                            "offer": {
                                "price": 1250000,
                                "delivery_days": 30,
                                "warranty_months": 24,
                                "payment_days": 30,
                            },
                            "reasoning": "Opening offer",
                            "deal_reached": False,
                        }
                    ],
                    "acting_party_id": "buyer",
                },
            )

    assert response.status_code == 200
    result = response.json()
    assert result["decision"] == "counter"
    assert result["offer"] == {
        "price": 1000000.0,
        "delivery_days": 20,
        "warranty_months": 18,
        "payment_days": 30,
    }
    assert result["speaker_id"] == "buyer"
    assert result["message"] == "We can meet at ₹10,00,000."
    assert result["reasoning"] == "Adjusting the price"
    assert mock_provider.complete.call_count == 1
    system_prompt, _ = mock_provider.complete.call_args.args
    assert "price=₹1,250,000" in system_prompt
    assert "Here is our proposal." in system_prompt
    assert "authoritative" in system_prompt.lower()


def test_negotiate_step_replays_stalled_rounds_and_returns_mediator_offer():
    config = make_vendor_config()
    config.deadlock_after_stalled_rounds = 2
    config.orchestrator_autonomy = 2
    opening_offer = {
        "price": 1250000,
        "delivery_days": 30,
        "warranty_months": 24,
        "payment_days": 30,
    }
    buyer_counter = {
        "price": 1000000,
        "delivery_days": 20,
        "warranty_months": 18,
        "payment_days": 30,
    }
    transcript = [
        {
            "round": 0,
            "speaker": "Vendor",
            "speaker_id": "vendor",
            "decision": "open",
            "message": "Opening offer.",
            "offer": opening_offer,
        },
        {
            "round": 1,
            "speaker": "Buyer",
            "speaker_id": "buyer",
            "decision": "counter",
            "message": "Counteroffer.",
            "offer": buyer_counter,
        },
        {
            "round": 2,
            "speaker": "Vendor",
            "speaker_id": "vendor",
            "decision": "message",
            "message": "The terms remain difficult.",
            "offer": None,
        },
        {
            "round": 3,
            "speaker": "Buyer",
            "speaker_id": "buyer",
            "decision": "message",
            "message": "I still need movement.",
            "offer": None,
        },
    ]

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": "vendor",
                    "config": config.model_dump(),
                    "current_round": 4,
                    "table": buyer_counter,
                    "transcript_so_far": transcript,
                    "acting_party_id": "vendor",
                },
            )

    assert response.status_code == 200
    result = response.json()
    assert result["decision"] == "counter"
    assert result["offer"] is not None
    assert result["deadlock_triggered"] is True
    assert result["deadlock_action"] == "mediate"
    assert result["stalled_rounds"] == 0
    assert result["deadlock_risk"] > 0
    assert result["message"].startswith("Mediator intervention:")
    mock_create.assert_not_called()


def test_negotiate_step_does_not_trigger_for_changing_round_margins():
    config = make_vendor_config()
    config.deadlock_after_stalled_rounds = 2
    opening_offer = {
        "price": 1250000,
        "delivery_days": 30,
        "warranty_months": 24,
        "payment_days": 30,
    }
    counters = [
        {
            "price": 1000000,
            "delivery_days": 20,
            "warranty_months": 18,
            "payment_days": 30,
        },
        {
            "price": 1100000,
            "delivery_days": 25,
            "warranty_months": 24,
            "payment_days": 45,
        },
        {
            "price": 1050000,
            "delivery_days": 15,
            "warranty_months": 30,
            "payment_days": 15,
        },
    ]
    transcript = [
        {
            "round": 0,
            "speaker": "Vendor",
            "speaker_id": "vendor",
            "decision": "open",
            "message": "Opening offer.",
            "offer": opening_offer,
        },
        *[
            {
                "round": round_no,
                "speaker": "Buyer",
                "speaker_id": "buyer",
                "decision": "counter",
                "message": f"Counter {round_no}.",
                "offer": offer,
            }
            for round_no, offer in enumerate(counters, start=1)
        ],
    ]
    latest_offer = counters[-1]

    with (
        patch(
            "app.engine.orchestrator.DeadlockDetector.compute_margin",
            side_effect=[0.1, 0.2, 0.3],
        ),
        patch("app.engine.llm_provider.create_provider") as mock_create,
    ):
        mock_provider = Mock()
        mock_provider.complete.return_value = (
            '{"action": "message", "reasoning_summary": "Still negotiating.", '
            '"message": "Let us continue.", "proposed_terms": null, '
            '"concessions": [], "confidence": 0.8}'
        )
        mock_create.return_value = mock_provider
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": "vendor",
                    "config": config.model_dump(),
                    "current_round": 4,
                    "table": latest_offer,
                    "transcript_so_far": transcript,
                    "acting_party_id": "vendor",
                },
            )

    assert response.status_code == 200
    result = response.json()
    assert result["decision"] == "message"
    assert result["deadlock_triggered"] is False
    assert result["deadlock_action"] is None
    assert result["stalled_rounds"] == 0
    assert result["deadlock_risk"] > 0
    mock_provider.complete.assert_called_once()


def test_negotiate_step_returns_terminal_deadlock_signal():
    config = make_vendor_config()
    config.deadlock_after_stalled_rounds = 2
    opening_offer = {
        "price": 1250000,
        "delivery_days": 30,
        "warranty_months": 24,
        "payment_days": 30,
    }
    transcript = [
        {
            "round": 0,
            "speaker": "Vendor",
            "speaker_id": "vendor",
            "decision": "open",
            "message": "Opening offer.",
            "offer": opening_offer,
        },
        {
            "round": 1,
            "speaker": "Vendor",
            "speaker_id": "vendor",
            "decision": "message",
            "message": "No new terms.",
            "offer": None,
        },
        {
            "round": 2,
            "speaker": "Buyer",
            "speaker_id": "buyer",
            "decision": "message",
            "message": "Still no agreement.",
            "offer": None,
        },
    ]

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": "vendor",
                    "config": config.model_dump(),
                    "current_round": 3,
                    "table": opening_offer,
                    "transcript_so_far": transcript,
                    "acting_party_id": "vendor",
                },
            )

    assert response.status_code == 200
    result = response.json()
    assert result["decision"] == "reject"
    assert result["deadlock_triggered"] is True
    assert result["deadlock_action"] == "deadlock"
    assert result["outcome_reason"]
    assert result["stalled_rounds"] == 2
    assert result["deadlock_risk"] > 0
    mock_create.assert_not_called()


def test_budget_step_uses_normalized_human_offer_and_history():
    config = build_frontend_config("budget", "aggressive", "collaborative", 9)
    human_offer = {"eng": 27, "mkt": 14, "ops": 9, "timeline": 9}
    human_message = (
        "I propose: Engineering: ₹27 L; Marketing: ₹14 L; "
        "Operations: ₹9 L; Timeline: 9 mo."
    )
    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.return_value = (
            '{"action": "message", "reasoning_summary": "Address the proposal.", '
            '"message": "I understand the revised allocation.", "proposed_terms": null, '
            '"concessions": [], "confidence": 0.8}'
        )
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": "budget",
                    "config": config.model_dump(),
                    "current_round": 1,
                    "table": human_offer,
                    "transcript_so_far": [
                        {
                            "round": 1,
                            "speaker": "You",
                            "speaker_id": "eng",
                            "decision": "open",
                            "utility": 0.8,
                            "message": human_message,
                            "offer": human_offer,
                            "reasoning": "",
                            "deal_reached": False,
                        },
                        {
                            "round": 1,
                            "speaker": "Moderator",
                            "speaker_id": "orchestrator",
                            "decision": "message",
                            "utility": 0.0,
                            "message": "Round 1 / 9",
                            "offer": None,
                        },
                    ],
                    "acting_party_id": "mkt",
                },
            )

    assert response.status_code == 200
    result = response.json()
    assert result["decision"] == "message"
    assert result["offer"] is None
    assert mock_provider.complete.call_count == 1
    system_prompt, user_prompt = mock_provider.complete.call_args.args
    for term in ("eng=₹27 lakh", "mkt=₹14 lakh", "ops=₹9 lakh", "timeline=9"):
        assert term in system_prompt
        assert term in user_prompt
    assert human_message in system_prompt
    assert "Round 1 / 9" not in system_prompt


@pytest.mark.parametrize(
    ("scenario", "old_offer", "latest_offer", "expected_prompt_terms"),
    [
        (
            "vendor",
            {"price": 1180000, "delivery_days": 30, "warranty_months": 12, "payment_days": 30},
            {"price": 1210000, "delivery_days": 25, "warranty_months": 18, "payment_days": 15},
            ("price=₹1,210,000", "delivery=25", "warranty=18", "payment=15"),
        ),
        (
            "job",
            {"salary": 16, "bonus": 1, "start": 5, "remote": 3},
            {"salary": 15.5, "bonus": 1.25, "start": 4, "remote": 2},
            ("salary=₹15.5 LPA", "bonus=₹1.25 lakh", "start=4", "remote=2"),
        ),
        (
            "budget",
            {"eng": 25, "mkt": 15, "ops": 10, "timeline": 6},
            {"eng": 26, "mkt": 14, "ops": 10, "timeline": 7},
            ("eng=₹26 lakh", "mkt=₹14 lakh", "ops=₹10 lakh", "timeline=7"),
        ),
    ],
)
def test_all_step_agents_receive_latest_offer_and_human_message(
    scenario, old_offer, latest_offer, expected_prompt_terms
):
    config = build_frontend_config(scenario, "collaborative", "collaborative", 8)
    opener = next(party for party in config.parties if party.id == config.opener_id)
    human_author = next(party for party in config.parties if party.id != config.opener_id)
    human_message = "Please respond to this latest package and clarify the delivery timing."
    transcript = [
        {
            "round": 2,
            "speaker": opener.role,
            "speaker_id": opener.id,
            "decision": "open",
            "message": "Earlier structured proposal.",
            "offer": old_offer,
        },
        {
            "round": 3,
            "speaker": human_author.role,
            "speaker_id": human_author.id,
            "decision": "counter",
            "message": "Updated structured proposal.",
            "offer": latest_offer,
        },
        {
            "round": 3,
            "speaker": human_author.role,
            "speaker_id": human_author.id,
            "decision": "message",
            "message": human_message,
            "offer": None,
        },
    ]
    responders = [party for party in config.parties if party.id != human_author.id]
    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.side_effect = [
            json.dumps({
                "action": "message",
                "reasoning_summary": "Answer using the latest context.",
                "message": "I will respond to the current proposal.",
                "proposed_terms": None,
                "concessions": [],
                "confidence": 0.9,
            })
            for _ in responders
        ]
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            responses = [
                client.post(
                    "/api/v1/negotiate/step",
                    json={
                        "scenario": scenario,
                        "config": config.model_dump(),
                        "current_round": 3,
                        "table": latest_offer,
                        "transcript_so_far": transcript,
                        "acting_party_id": party.id,
                    },
                )
                for party in responders
            ]

    assert all(response.status_code == 200 for response in responses)
    assert all(response.json()["decision"] == "message" for response in responses)
    assert all(response.json()["offer"] is None for response in responses)
    assert mock_provider.complete.call_count == len(responders)
    for call, response in zip(mock_provider.complete.call_args_list, responses):
        system_prompt, user_prompt = call.args
        assert response.json()["speaker_id"] in {
            party.id for party in responders
        }
        assert human_message in system_prompt
        assert human_message in user_prompt
        for term in expected_prompt_terms:
            assert term in system_prompt
            assert term in user_prompt
        assert "Earlier structured proposal." in system_prompt
        assert "Round 1 / 9" not in system_prompt


@pytest.mark.parametrize(
    ("scenario", "custom_offer"),
    [
        ("vendor", None),
        ("job", None),
        ("budget", None),
        ("vendor", {"price": 1200000, "delivery_days": 30, "warranty_months": 12, "payment_days": 15}),
        ("job", {"salary": 16.5, "bonus": 1.25, "start": 4, "remote": 3}),
        ("budget", {"eng": 26, "mkt": 14, "ops": 10, "timeline": 7}),
    ],
)
def test_negotiate_step_uses_configured_opener_and_opening_terms(scenario, custom_offer):
    config = build_frontend_config(scenario, "collaborative", "collaborative", 8)
    if custom_offer is not None:
        config = NegotiationConfig.model_validate({
            **config.model_dump(),
            "opening_offer": custom_offer,
        })
    opener = next(party for party in config.parties if party.id == config.opener_id)
    if custom_offer is not None:
        expected_offer = custom_offer
    elif scenario == "vendor":
        expected_offer = {
            "price": opener.target["price"],
            "delivery_days": opener.target["delivery"],
            "warranty_months": opener.target["warranty"],
            "payment_days": opener.target["payment"],
        }
    else:
        expected_offer = opener.target

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.return_value = json.dumps({
            "action": "open",
            "reasoning_summary": "Use the configured opening position.",
            "message": "I propose these configured opening terms.",
            "proposed_terms": expected_offer,
            "concessions": [],
            "confidence": 0.9,
        })
        mock_create.return_value = mock_provider
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": scenario,
                    "config": config.model_dump(),
                    "current_round": 0,
                    "table": None,
                    "transcript_so_far": [],
                    "acting_party_id": config.opener_id,
                },
            )

    assert response.status_code == 200
    assert response.json()["decision"] == "open"
    assert response.json()["speaker_id"] == config.opener_id
    assert response.json()["offer"] == expected_offer
    assert response.json()["deal_reached"] is False
    mock_provider.complete.assert_called_once()
    system_prompt, _ = mock_provider.complete.call_args.args
    assert "Use exactly these configured terms" in system_prompt
    assert "Current offer on table: None" in system_prompt


@pytest.mark.parametrize("scenario", ["vendor", "job", "budget"])
def test_negotiate_step_does_not_allow_a_non_opener_to_make_the_first_offer(scenario):
    config = build_frontend_config(scenario, "collaborative", "collaborative", 8)
    non_opener = next(party.id for party in config.parties if party.id != config.opener_id)

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_create.return_value = Mock()
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json={
                    "scenario": scenario,
                    "config": config.model_dump(),
                    "current_round": 0,
                    "table": None,
                    "transcript_so_far": [],
                    "acting_party_id": non_opener,
                },
            )

    assert response.status_code == 400
    assert "configured opener" in response.json()["message"]
    mock_create.assert_not_called()


@pytest.mark.parametrize("scenario", ["vendor", "job", "budget"])
def test_negotiate_run_uses_the_configured_scenario_default_opening_offer(scenario):
    config = build_frontend_config(scenario, "collaborative", "collaborative", 2)
    opener = next(party for party in config.parties if party.id == config.opener_id)

    with patch("app.engine.llm_provider.create_provider", return_value=None):
        result = run_negotiation(
            scenario,
            "collaborative",
            "collaborative",
            2,
            config=config,
        )

    opening = result["transcript"][0]
    expected_offer = opener.target.copy()
    if scenario == "vendor":
        expected_offer = {
            "price": opener.target["price"],
            "delivery_days": opener.target["delivery"],
            "warranty_months": opener.target["warranty"],
            "payment_days": opener.target["payment"],
        }
    assert opening["speaker_id"] == config.opener_id
    assert opening["decision"] == "open"
    assert opening["offer"] == expected_offer


@pytest.mark.parametrize(
    ("scenario", "custom_offer"),
    [
        ("vendor", {"price": 1200000, "delivery_days": 30, "warranty_months": 12, "payment_days": 15}),
        ("job", {"salary": 16.5, "bonus": 1.25, "start": 4, "remote": 3}),
        ("budget", {"eng": 26, "mkt": 14, "ops": 10, "timeline": 7}),
    ],
)
def test_negotiate_run_uses_custom_opening_offer_for_each_scenario(scenario, custom_offer):
    config = build_frontend_config(scenario, "collaborative", "collaborative", 1)
    config = NegotiationConfig.model_validate({
        **config.model_dump(),
        "opening_offer": custom_offer,
    })
    rejection = (
        '{"action": "reject", "reasoning_summary": "Not acceptable.", '
        '"message": "I cannot accept these terms.", "proposed_terms": null, '
        '"concessions": [], "confidence": 0.9}'
    )

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.return_value = rejection
        mock_create.return_value = mock_provider
        result = run_negotiation(
            scenario,
            "collaborative",
            "collaborative",
            1,
            config=config,
        )

    assert result["transcript"][0]["speaker_id"] == config.opener_id
    assert result["transcript"][0]["decision"] == "open"
    assert result["transcript"][0]["offer"] == custom_offer
    assert mock_provider.complete.call_count == 1


def test_negotiate_run_returns_inr_formatted_llm_messages():
    config = NegotiationConfig.model_validate({
        **make_vendor_config().model_dump(),
        "opening_offer": {
            "price": 1050000,
            "delivery_days": 30,
            "warranty_months": 24,
            "payment_days": 30,
        },
    })
    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.return_value = (
            '{"action": "accept", "reasoning_summary": "Acceptable", '
            '"message": "Agreed at USD 1,050,000.", "proposed_terms": null, '
            '"concessions": [], "confidence": 0.9}'
        )
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/run",
                json={
                    "scenario": "vendor",
                    "config": config.model_dump(),
                },
            )

    assert response.status_code == 200
    transcript = response.json()["transcript"]
    assert transcript[0]["offer"]["price"] == 1050000
    assert "My offer: ₹10,50,000" in transcript[0]["message"]
    messages = [entry["message"] for entry in transcript]
    assert "Agreed at ₹10,50,000." in messages
    assert all(not any(symbol in message for symbol in "$€£¥") for message in messages)
    assert mock_provider.complete.call_count == 1


def make_job_step_request(config, table, transcript, acting_party_id):
    return {
        "scenario": "job",
        "config": config.model_dump(),
        "current_round": 5,
        "table": table,
        "transcript_so_far": transcript,
        "acting_party_id": acting_party_id,
    }


def test_negotiate_step_rejects_stale_job_table_before_calling_llm():
    config = build_frontend_config("job", "collaborative", "collaborative", 12)
    old_offer = {"salary": 18.5, "bonus": 1.5, "start": 5, "remote": 3}
    latest_offer = {"salary": 12, "bonus": 0.25, "start": 2, "remote": 1}
    transcript = [
        {
            "round": 3,
            "speaker": "Recruiter",
            "speaker_id": "recruiter",
            "decision": "counter",
            "message": "Earlier package.",
            "offer": old_offer,
        },
        {
            "round": 4,
            "speaker": "Hiring Mgr",
            "speaker_id": "manager",
            "decision": "counter",
            "message": "Updated package.",
            "offer": latest_offer,
        },
    ]

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/step",
                json=make_job_step_request(
                    config, old_offer, transcript, "candidate"
                ),
            )

    assert response.status_code == 400
    assert response.json() == {
        "error": "invalid_request",
        "message": "table does not match the latest structured offer in transcript_so_far",
        "details": None,
    }
    mock_create.assert_not_called()


def test_candidate_and_recruiter_receive_the_same_latest_job_offer():
    config = build_frontend_config("job", "collaborative", "collaborative", 12)
    old_offer = {"salary": 18.5, "bonus": 1.5, "start": 5, "remote": 3}
    latest_offer = {"salary": 12, "bonus": 0.25, "start": 2, "remote": 1}
    transcript = [
        {
            "round": 3,
            "speaker": "Recruiter",
            "speaker_id": "recruiter",
            "decision": "counter",
            "message": "Earlier package.",
            "offer": old_offer,
        },
        {
            "round": 4,
            "speaker": "Hiring Mgr",
            "speaker_id": "manager",
            "decision": "counter",
            "message": "Latest package: ₹12 LPA.",
            "offer": latest_offer,
        },
    ]
    rejection = (
        '{"action": "reject", "reasoning_summary": "Not acceptable.", '
        '"message": "I cannot accept these terms.", "proposed_terms": null, '
        '"concessions": [], "confidence": 0.9}'
    )

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.side_effect = [rejection, rejection]
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            candidate_response = client.post(
                "/api/v1/negotiate/step",
                json=make_job_step_request(
                    config, latest_offer, transcript, "candidate"
                ),
            )
            recruiter_response = client.post(
                "/api/v1/negotiate/step",
                json=make_job_step_request(
                    config, latest_offer, transcript, "recruiter"
                ),
            )

    assert candidate_response.status_code == 200
    assert recruiter_response.status_code == 200
    assert candidate_response.json()["speaker_id"] == "candidate"
    assert recruiter_response.json()["speaker_id"] == "recruiter"
    prompts = [call.args[0] for call in mock_provider.complete.call_args_list]
    current_offer_lines = [
        next(line for line in prompt.splitlines() if "Current offer on table:" in line)
        for prompt in prompts
    ]
    assert current_offer_lines[0] == current_offer_lines[1]
    assert "salary=₹12 LPA" in current_offer_lines[0]
    assert "bonus=₹0.25 lakh" in current_offer_lines[0]
    assert "Latest package: ₹12 LPA." in prompts[0]
    assert "Latest package: ₹12 LPA." in prompts[1]


def test_negotiate_step_answers_questions_and_greetings_without_deciding():
    config = build_frontend_config("job", "collaborative", "collaborative", 12)
    latest_offer = {"salary": 12, "bonus": 0.25, "start": 2, "remote": 1}
    human_messages = [
        "I'm concerned about the proposed joining date. Can you explain why 3 weeks is necessary?",
        "Hello, thanks for sharing the offer.",
    ]
    message_response = (
        '{"action": "message", "reasoning_summary": "Respond to the discussion.", '
        '"message": "Three weeks supports the handover.", "proposed_terms": null, '
        '"concessions": [], "confidence": 0.9}'
    )
    transcript = [
        {
            "round": 4,
            "speaker": "Hiring Mgr",
            "speaker_id": "manager",
            "decision": "counter",
            "message": "Latest package.",
            "offer": latest_offer,
        },
    ]

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.side_effect = [message_response, message_response]
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            responses = []
            for human_message in human_messages:
                current_transcript = [
                    *transcript,
                    {
                        "round": 5,
                        "speaker": "Hiring Mgr",
                        "speaker_id": "manager",
                        "decision": "message",
                        "message": human_message,
                        "offer": None,
                    },
                ]
                responses.append(
                    client.post(
                        "/api/v1/negotiate/step",
                        json=make_job_step_request(
                            config, latest_offer, current_transcript, "candidate"
                        ),
                    )
                )

    for response in responses:
        assert response.status_code == 200
        assert response.json()["decision"] == "message"
        assert response.json()["offer"] is None
        assert response.json()["deal_reached"] is False

    for call, human_message in zip(mock_provider.complete.call_args_list, human_messages):
        assert human_message in call.args[1]
        assert 'A transcript entry marked "(message)" is discussion only' in call.args[0]


def test_negotiate_step_preserves_explicit_accept_and_reject_decisions():
    config = build_frontend_config("job", "collaborative", "collaborative", 12)
    latest_offer = {"salary": 18.5, "bonus": 1.5, "start": 5, "remote": 3}
    transcript = [
        {
            "round": 4,
            "speaker": "Hiring Mgr",
            "speaker_id": "manager",
            "decision": "counter",
            "message": "Latest package.",
            "offer": latest_offer,
        },
    ]
    accepted = (
        '{"action": "accept", "reasoning_summary": "The package works.", '
        '"message": "I accept these terms.", "proposed_terms": null, '
        '"concessions": [], "confidence": 0.9}'
    )
    rejected = (
        '{"action": "reject", "reasoning_summary": "The package does not work.", '
        '"message": "I cannot accept these terms.", "proposed_terms": null, '
        '"concessions": [], "confidence": 0.9}'
    )

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.side_effect = [accepted, rejected]
        mock_create.return_value = mock_provider

        with TestClient(app) as client:
            candidate_response = client.post(
                "/api/v1/negotiate/step",
                json=make_job_step_request(
                    config, latest_offer, transcript, "candidate"
                ),
            )
            recruiter_response = client.post(
                "/api/v1/negotiate/step",
                json=make_job_step_request(
                    config, latest_offer, transcript, "recruiter"
                ),
            )

    assert candidate_response.status_code == 200
    assert candidate_response.json()["decision"] == "accept"
    assert candidate_response.json()["deal_reached"] is False
    assert recruiter_response.status_code == 200
    assert recruiter_response.json()["decision"] == "reject"
    assert recruiter_response.json()["deal_reached"] is False


if __name__ == "__main__":
    pytest.main([__file__, "-v"])