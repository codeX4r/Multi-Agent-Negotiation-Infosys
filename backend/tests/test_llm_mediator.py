import json
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from app.engine.llm_mediator import MediationProposalError, generate_mediation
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
    assert sent_context["participants"][0]["constraints"] == [
        "Delivery cannot be faster than 20 days."
    ]
    assert sent_context["participants"][0]["preferences"]["price"]["weight"] == 0.5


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
