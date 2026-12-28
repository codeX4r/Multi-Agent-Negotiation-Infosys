from datetime import datetime

import pytest
from pydantic import ValidationError

from app.models.scenario import NegotiationResponse
from app.models.session import NegotiationSessionCreate, NegotiationSessionResponse


def legacy_deadlock_session():
    return {
        "scenario": "vendor",
        "opener_personality": "collaborative",
        "responder_personality": "collaborative",
        "max_rounds": 10,
        "outcome": "deadlock",
        "outcome_reason": "No meaningful progress was made for 3 consecutive rounds.",
        "rounds": 4,
        "final_terms": None,
        "satisfaction": {},
        "transcript": [],
        "parties": [],
    }


def test_new_session_input_normalizes_legacy_deadlock_to_breakdown():
    session = NegotiationSessionCreate.model_validate(legacy_deadlock_session())

    assert session.outcome == "breakdown"
    assert session.outcome_reason.startswith("Breakdown after deadlock detection:")


def test_saved_legacy_session_response_normalizes_outcome_and_preserves_cause():
    saved = {
        **legacy_deadlock_session(),
        "id": "676a75f0abcdef1234567890",
        "created_at": datetime(2026, 1, 1),
        "updated_at": datetime(2026, 1, 1),
    }

    response = NegotiationSessionResponse.model_validate(saved)

    assert response.outcome == "breakdown"
    assert "3 consecutive rounds" in response.outcome_reason
    assert response.outcome_reason.startswith("Breakdown after deadlock detection:")


def test_negotiation_response_contract_rejects_deadlock_as_final_outcome():
    with pytest.raises(ValidationError):
        NegotiationResponse.model_validate({
            "scenario": "vendor",
            "personalities": {},
            "parties": [],
            "outcome": "deadlock",
            "outcome_reason": "Stalled.",
            "rounds": 3,
            "final_terms": None,
            "satisfaction": {},
            "transcript": [],
        })
