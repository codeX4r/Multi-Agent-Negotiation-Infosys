import json
from unittest.mock import Mock, patch

import pytest
from fastapi.testclient import TestClient

from app.engine.message_intent import (
    MessageIntentClassificationError,
    classify_practice_message,
)
from app.main import app
from app.schemas.negotiation import MessageIntentRequest


@pytest.mark.parametrize("scenario", ["vendor", "job", "budget"])
@pytest.mark.parametrize(
    ("message", "expected_intent"),
    [
        ("Hi", "off_topic"),
        ("Hello, how are you?", "off_topic"),
        ("Tell me a joke.", "off_topic"),
        ("What's the weather?", "off_topic"),
        ("I cannot afford the current price; my budget is ₹9.5 lakh.", "negotiation_related"),
    ],
)
def test_common_messages_are_classified_without_an_llm(scenario, message, expected_intent):
    request = MessageIntentRequest(
        scenario=scenario,
        message=message,
        current_round=2,
        table={"price": 1100000} if scenario == "vendor" else None,
        transcript_so_far=[],
    )

    with patch("app.engine.message_intent.create_provider") as provider_factory:
        result = classify_practice_message(request)

    assert result == {"intent": expected_intent, "method": "rule"}
    provider_factory.assert_not_called()


@pytest.mark.parametrize("scenario", ["vendor", "job", "budget"])
def test_ambiguous_message_uses_contextual_llm_classifier(scenario):
    message = "Could we move that part a little earlier?"
    request = MessageIntentRequest(
        scenario=scenario,
        message=message,
        current_round=4,
        table={"salary": 18} if scenario == "job" else None,
        transcript_so_far=[{
            "speaker": "You",
            "decision": "message",
            "message": "The package is close to what I need.",
            "offer": None,
        }],
    )
    provider = Mock()
    provider.complete.return_value = json.dumps({"intent": "negotiation_related"})

    with patch("app.engine.message_intent.create_provider", return_value=provider):
        result = classify_practice_message(request)

    assert result == {"intent": "negotiation_related", "method": "llm"}
    assert provider.complete.call_count == 1
    system_prompt, user_prompt = provider.complete.call_args.args
    assert "Do not treat chat as a structured offer or acceptance" in system_prompt
    assert message in user_prompt
    assert "The package is close to what I need." in user_prompt
    assert scenario in user_prompt


def test_classifier_rejects_invalid_llm_output():
    request = MessageIntentRequest(
        scenario="vendor",
        message="Maybe that's workable?",
        current_round=2,
        table=None,
        transcript_so_far=[],
    )
    provider = Mock()
    provider.complete.return_value = '{"intent":"maybe"}'

    with (
        patch("app.engine.message_intent.create_provider", return_value=provider),
        pytest.raises(MessageIntentClassificationError, match="invalid intent"),
    ):
        classify_practice_message(request)


def test_message_intent_endpoint_preserves_rule_classification_contract():
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/negotiate/message-intent",
            json={
                "scenario": "budget",
                "message": "Tell me a joke.",
                "current_round": 3,
                "table": {"eng": 20, "mkt": 15, "ops": 15, "timeline": 6},
                "transcript_so_far": [],
            },
        )

    assert response.status_code == 200
    assert response.json() == {"intent": "off_topic", "method": "rule"}
