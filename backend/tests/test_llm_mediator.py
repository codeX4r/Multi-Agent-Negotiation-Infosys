import json
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from app.engine.llm_mediator import (
    MediationProposalError,
    _context_for_prompt,
    generate_mediation,
)
from app.engine.scenarios import build_frontend_config
from app.main import app
from app.models import NegotiationConfig, NegotiationIssue, NegotiationParty
from app.schemas.negotiation import MediationRequest


@pytest.fixture
def mediation_request():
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
                goal="Protect margin and service quality.",
                constraints=["Delivery cannot be faster than 20 days."],
                batna_text="Can walk away if margin is not met.",
            ),
            NegotiationParty(
                id="buyer",
                role="Buyer",
                personality="collaborative",
                skill="skilled",
                target={"price": 950000, "delivery": 15, "warranty": 36, "payment": 60},
                walk_away={"price": 1200000, "delivery": 35, "warranty": 12, "payment": 30},
                weights={"price": 0.4, "delivery": 0.3, "warranty": 0.2, "payment": 0.1},
                goal="Stay within the approved budget.",
                constraints=["Price must not exceed ₹11,50,000."],
                batna_text="Alternative supplier available at ₹12,00,000.",
            ),
        ],
        issues=[
            NegotiationIssue(id="price", min=900000, max=1300000, step=10000),
            NegotiationIssue(id="delivery", min=10, max=45, step=1),
            NegotiationIssue(id="warranty", min=6, max=36, step=6),
            NegotiationIssue(id="payment", min=0, max=60, step=15),
        ],
        opener_id="vendor",
        rounds_limit=12,
        deadlock_after_stalled_rounds=3,
    )
    return MediationRequest(
        scenario="vendor",
        config=config,
        current_round=4,
        table={
            "price": 1100000,
            "delivery_days": 30,
            "warranty_months": 18,
            "payment_days": 30,
        },
        transcript_so_far=[
            {
                "round": 1,
                "speaker": "Buyer",
                "speaker_id": "buyer",
                "decision": "counter",
                "message": "Budget is firm.",
                "offer": {"price": 1000000, "delivery_days": 20, "warranty_months": 24, "payment_days": 30},
                "concessions": [{"price": 950000, "to": 1000000}],
            },
            {
                "round": 4,
                "speaker": "Vendor",
                "speaker_id": "vendor",
                "decision": "counter",
                "message": "This is our current offer.",
                "offer": {
                    "price": 1100000,
                    "delivery_days": 30,
                    "warranty_months": 18,
                    "payment_days": 30,
                },
            },
        ],
    )


def _scenario_mediation_request(scenario, terms):
    config = build_frontend_config(scenario, "collaborative", "collaborative", 8)
    party_by_id = {party.id: party for party in config.parties}
    if scenario == "vendor":
        party_by_id["vendor"].goal = "Target ₹11.5L+ and keep warranty short."
        party_by_id["vendor"].constraints = [
            "Price ≥ ₹9,80,000",
            "Delivery ≥ 12 days",
            "No free repairs beyond 30 months",
        ]
        party_by_id["buyer"].constraints = [
            "Price ≤ ₹11,80,000",
            "Delivery ≤ 40 days",
            "Warranty ≥ 6 months",
        ]
        party_by_id["finance"].constraints = [
            "Approved budget ₹11.5L",
            "Payment ≥ Net-15",
        ]
    elif scenario == "job":
        party_by_id["candidate"].goal = "Target ₹20 LPA+ with at least 3 remote days."
        party_by_id["candidate"].constraints = [
            "Salary ≥ ₹15 LPA",
            "Remote ≥ 1 day",
            "Needs ≥ 3 weeks notice",
        ]
        party_by_id["recruiter"].constraints = [
            "Salary band ≤ ₹21 LPA",
            "Bonus ≤ ₹2.5L",
            "Remote policy ≤ 4 days",
        ]
        party_by_id["manager"].goal = "Target a start within 4 weeks."
        party_by_id["manager"].constraints = [
            "Joining ≤ 8 weeks",
            "Remote ≤ 4 days",
        ]
    else:
        party_by_id["eng"].goal = "Target ₹26L+ and at least 7 months."
        party_by_id["eng"].constraints = [
            "Engineering ≥ ₹14L",
            "Timeline ≥ 4 months",
        ]
        party_by_id["mkt"].goal = "Target ₹20L+ and launch inside 5 months."
        party_by_id["mkt"].constraints = [
            "Marketing ≥ ₹10L",
            "Timeline ≤ 9 months",
        ]
        party_by_id["ops"].goal = "Protect ₹15L+ for support."
        party_by_id["ops"].constraints = [
            "Operations ≥ ₹8L",
            "Timeline ≥ 3 months",
        ]

    return MediationRequest(
        scenario=scenario,
        config=config,
        current_round=4,
        table=terms,
        transcript_so_far=[],
    )


def test_llm_mediator_uses_full_participant_and_transcript_context(mediation_request):
    provider = Mock()
    provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "The buyer prioritizes price while the vendor needs margin.",
            "reasoning": "This package stays inside both parties' reservation values.",
            "terms": {
                "price": 1100000,
                "delivery_days": 28,
                "warranty_months": 24,
                "payment_days": 30,
            },
        }),
        120,
        40,
    )
    with patch("app.engine.llm_mediator.create_provider", return_value=provider):
        response = generate_mediation(mediation_request)

    assert response["terms"]["price"] == 1100000
    assert response["token_usage"]["total_tokens"] == 160
    sent_context = json.loads(provider.complete_with_tokens.call_args.args[1])["negotiation_context"]
    assert len(sent_context["complete_transcript"]) == 2
    assert sent_context["participants"][0]["goal"] == "Protect margin and service quality."
    assert sent_context["participants"][0]["hard_constraints"] == [
        "Delivery cannot be faster than 20 days."
    ]
    assert sent_context["participants"][0]["issue_preferences"]["price"]["weight"] == 0.5


def test_mediator_context_separates_human_preferences_from_configured_limits():
    request = _scenario_mediation_request(
        "vendor",
        {
            "price": 1130000,
            "delivery_days": 30,
            "warranty_months": 24,
            "payment_days": 30,
        },
    )
    request.transcript_so_far = [
        {
            "round": 3,
            "speaker": "You",
            "speaker_id": "buyer",
            "human": True,
            "decision": "message",
            "message": "₹11.3 lakh is unaffordable; I could accept ₹9.3 lakh.",
            "offer": None,
        },
        {
            "round": 3,
            "speaker": "You",
            "speaker_id": "buyer",
            "human": True,
            "decision": "counter",
            "message": "This is my structured counteroffer.",
            "offer": {
                "price": 930000,
                "delivery_days": 20,
                "warranty_months": 24,
                "payment_days": 30,
            },
        },
        {
            "round": 3,
            "speaker": "Vendor",
            "speaker_id": "vendor",
            "human": False,
            "decision": "counter",
            "message": "The price must cover our minimum margin.",
            "offer": {"price": 1100000},
        },
    ]

    context = _context_for_prompt(request)

    assert context["human_context"] == request.transcript_so_far[:2]
    buyer = next(party for party in context["participants"] if party["id"] == "buyer")
    assert buyer["issue_preferences"]["price"]["preferred_target"] == 950000
    assert buyer["issue_preferences"]["price"]["reservation_value"] == 1180000
    assert buyer["hard_constraints"] == [
        "Price ≤ ₹11,80,000",
        "Delivery ≤ 40 days",
        "Warranty ≥ 6 months",
    ]
    vendor = next(party for party in context["participants"] if party["id"] == "vendor")
    vendor_price_floor = vendor["issue_preferences"]["price"]["reservation_acceptance_bounds"]["minimum"]
    assert request.transcript_so_far[1]["offer"]["price"] < vendor_price_floor
    price_feasibility = context["issue_feasibility"]["price"]
    assert price_feasibility["common_reservation_range"] == {
        "minimum": 980000,
        "maximum": 1150000,
    }
    assert price_feasibility["lower_bound_set_by"] == vendor["role"]
    assert price_feasibility["upper_bound_set_by"] == "Finance"


def test_mediator_prompt_requires_human_preference_reconciliation_without_acceptance(
    monkeypatch,
):
    request = _scenario_mediation_request(
        "vendor",
        {
            "price": 1130000,
            "delivery_days": 30,
            "warranty_months": 24,
            "payment_days": 30,
        },
    )
    request.transcript_so_far = [{
        "round": 3,
        "speaker": "You",
        "speaker_id": "buyer",
        "human": True,
        "decision": "message",
        "message": "₹11.3 lakh is unaffordable; I could accept ₹9.3 lakh.",
        "offer": None,
    }]
    provider = Mock()
    provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": (
                "The buyer states ₹9.3L is acceptable and objects to ₹11.3L. "
                "That preference differs from the configured ₹11.8L reservation ceiling."
            ),
            "reasoning": (
                "₹11.3L is feasible within configured limits, but it exceeds the buyer's "
                "stated preference and is not an acceptance."
            ),
            "terms": {
                "price": 1130000,
                "delivery_days": 30,
                "warranty_months": 24,
                "payment_days": 30,
            },
        }),
        120,
        40,
    )
    monkeypatch.setattr("app.engine.llm_mediator.create_provider", lambda: provider)

    response = generate_mediation(request)

    assert response["terms"]["price"] == 1130000
    assert "accepted" not in response
    sent_context = json.loads(provider.complete_with_tokens.call_args.args[1])[
        "negotiation_context"
    ]
    assert sent_context["human_context"][0]["message"] == (
        "₹11.3 lakh is unaffordable; I could accept ₹9.3 lakh."
    )
    system_prompt = provider.complete_with_tokens.call_args.args[0]
    assert "Explicitly flag any conflict" in system_prompt
    assert "specific feasibility or participant trade-off" in system_prompt
    assert "Do not say or imply" in system_prompt
    assert "mathematically feasible or within" in system_prompt
    assert "Do not interpret greetings or unrelated chat" in system_prompt
    buyer = next(party for party in request.config.parties if party.id == "buyer")
    assert buyer.walk_away["price"] == 1180000


def test_budget_mediator_context_separates_marketing_goal_and_reservation():
    terms = {"eng": 20, "mkt": 14, "ops": 16, "timeline": 6}
    request = _scenario_mediation_request("budget", terms)

    context = _context_for_prompt(request)
    marketing = next(p for p in context["participants"] if p["id"] == "mkt")
    engineering = next(p for p in context["participants"] if p["id"] == "eng")
    operations = next(p for p in context["participants"] if p["id"] == "ops")

    assert marketing["goal"] == "Target ₹20L+ and launch inside 5 months."
    assert marketing["issue_preferences"]["mkt"]["preferred_target"] == 22
    assert marketing["issue_preferences"]["mkt"]["reservation_value"] == 10
    assert marketing["issue_preferences"]["mkt"]["reservation_acceptance_bounds"] == {
        "minimum": 10,
        "maximum": 30,
    }
    assert marketing["issue_preferences"]["mkt"]["acceptance_rule"] == "value >= 10"
    assert marketing["hard_constraints"] == [
        "Marketing ≥ ₹10L",
        "Timeline ≤ 9 months",
    ]
    assert engineering["issue_preferences"]["ops"]["reservation_acceptance_bounds"] == {
        "minimum": 6,
        "maximum": 28,
    }
    assert operations["issue_preferences"]["ops"]["reservation_acceptance_bounds"] == {
        "minimum": 8,
        "maximum": 28,
    }
    assert context["joint_reservation_bounds"] == {
        "eng": {"minimum": 14, "maximum": 28},
        "mkt": {"minimum": 12, "maximum": 26},
        "ops": {"minimum": 10, "maximum": 24},
        "timeline": {"minimum": 4, "maximum": 9},
    }
    assert context["issue_feasibility"]["mkt"]["common_reservation_range"] == {
        "minimum": 12,
        "maximum": 26,
    }
    assert context["issue_feasibility"]["mkt"]["lower_bound_set_by"] == "Ops Head"
    assert context["shared_derived_constraint"]["equation"] == "ops = 50 - eng - mkt"


@pytest.mark.parametrize(
    ("scenario", "terms"),
    [
        (
            "vendor",
            {"price": 1110000, "delivery_days": 30, "warranty_months": 18, "payment_days": 30},
        ),
        ("job", {"salary": 18, "bonus": 1.5, "start": 3, "remote": 3}),
        ("budget", {"eng": 20, "mkt": 14, "ops": 16, "timeline": 6}),
    ],
)
def test_mediator_proposals_are_feasible_and_contextual_in_every_scenario(scenario, terms):
    request = _scenario_mediation_request(scenario, terms)
    provider = Mock()
    provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "The recommendation balances each participant's target and reservation.",
            "reasoning": "The terms satisfy the reservation values and explicit hard constraints.",
            "terms": terms,
        }),
        30,
        20,
    )

    with patch("app.engine.llm_mediator.create_provider", return_value=provider):
        response = generate_mediation(request)

    assert response["terms"] == terms
    system_prompt, user_prompt = provider.complete_with_tokens.call_args.args
    assert "aspiration, not a hard minimum or maximum" in system_prompt
    assert "Explicit hard_constraints are independently mandatory." in system_prompt
    assert "joint_reservation_bounds" in user_prompt
    if scenario == "vendor":
        context = json.loads(user_prompt)["negotiation_context"]
        vendor = next(p for p in context["participants"] if p["id"] == "vendor")
        assert vendor["goal"].startswith("Target ₹11.5L+")
        assert vendor["issue_preferences"]["price"]["reservation_value"] == 980000
        assert response["terms"]["price"] == 1110000
    elif scenario == "job":
        context = json.loads(user_prompt)["negotiation_context"]
        manager = next(p for p in context["participants"] if p["id"] == "manager")
        assert manager["issue_preferences"]["start"]["preferred_target"] == 2
        assert manager["issue_preferences"]["start"]["reservation_value"] == 8
        assert manager["hard_constraints"] == ["Joining ≤ 8 weeks", "Remote ≤ 4 days"]


def test_llm_mediator_retries_terms_outside_a_participant_reservation(mediation_request):
    provider = Mock()
    provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "Disagreement remains.",
            "reasoning": "Attempting a compromise.",
            "terms": {
                "price": 950000,
                "delivery_days": 28,
                "warranty_months": 24,
                "payment_days": 30,
            },
        }),
        10,
        5,
    )
    with patch("app.engine.llm_mediator.create_provider", return_value=provider):
        with pytest.raises(MediationProposalError, match="reservation value"):
            generate_mediation(mediation_request)

    assert provider.complete_with_tokens.call_count == 3
    retry_prompt = provider.complete_with_tokens.call_args.args[1]
    assert "reservation value" in retry_prompt


def test_llm_mediator_enforces_explicit_numeric_party_constraints(mediation_request):
    provider = Mock()
    provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "The buyer can tolerate this price.",
            "reasoning": "This offer is inside the reservation values.",
            "terms": {
                "price": 1180000,
                "delivery_days": 28,
                "warranty_months": 24,
                "payment_days": 30,
            },
        }),
        10,
        5,
    )
    with patch("app.engine.llm_mediator.create_provider", return_value=provider):
        with pytest.raises(MediationProposalError, match="stated price constraint"):
            generate_mediation(mediation_request)


def test_mediation_request_requires_scenario_issue_set(mediation_request):
    with pytest.raises(ValueError, match="do not match"):
        MediationRequest(
            scenario="job",
            config=mediation_request.config,
            current_round=4,
            table=mediation_request.table,
            transcript_so_far=[],
        )


def test_mediation_endpoint_returns_reasoned_validated_recommendation(mediation_request):
    provider = Mock()
    provider.complete_with_tokens.return_value = (
        json.dumps({
            "analysis": "Price and delivery are the remaining disagreements.",
            "reasoning": "This package stays within both reservation values.",
            "terms": {
                "price": 1100000,
                "delivery_days": 28,
                "warranty_months": 24,
                "payment_days": 30,
            },
        }),
        40,
        20,
    )
    with patch("app.engine.llm_mediator.create_provider", return_value=provider):
        with TestClient(app) as client:
            response = client.post(
                "/api/v1/negotiate/mediate",
                json=mediation_request.model_dump(),
            )

    assert response.status_code == 200
    assert response.json()["analysis"] == "Price and delivery are the remaining disagreements."
    assert response.json()["terms"]["price"] == 1100000
    assert response.json()["token_usage"]["total_tokens"] == 60
