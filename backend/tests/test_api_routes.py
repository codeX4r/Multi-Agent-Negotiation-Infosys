"""Route behavior tests for the public FastAPI surface."""

import asyncio
from unittest.mock import AsyncMock, Mock, patch

import pytest
from fastapi import BackgroundTasks, HTTPException

from app.api.routes import health, negotiation, sessions
from app.engine.orchestrator import LLMProviderUnavailableError
from app.engine.scenarios import build_frontend_config
from app.models.session import NegotiationSessionCreate
from app.schemas.negotiation import AnalyzeRequest, RunRequest, StepRequest, WordingRequest


def run(coro):
    return asyncio.run(coro)


def test_health_reports_service_status():
    assert run(health.health_check()) == {
        "status": "healthy",
        "service": "negotiation-arena-api",
    }


def test_run_negotiation_schedules_persistence_and_returns_result():
    result = {
        "scenario": "vendor",
        "personalities": {"opener": "aggressive", "responder": "collaborative"},
        "parties": [],
        "outcome": "deadlock",
        "outcome_reason": "No agreement",
        "rounds": 1,
        "final_terms": None,
        "satisfaction": {},
        "transcript": [],
    }
    tasks = BackgroundTasks()
    with patch.object(negotiation, "run_negotiation", return_value=result) as run_mock:
        response = run(negotiation.negotiate(RunRequest(), tasks))

    assert response["outcome"] == "deadlock"
    run_mock.assert_called_once()
    assert len(tasks.tasks) == 1
    assert tasks.tasks[0].func == negotiation._save_negotiation_session


def test_analyze_returns_zopa_and_pareto_reports():
    config = build_frontend_config("vendor", "collaborative", "collaborative", 4)
    request = AnalyzeRequest(scenario="vendor", config=config, final_terms={"price": 150})
    with patch("app.engine.analytics.analyze_zopa", return_value={"has_zopa": True}) as zopa, \
         patch("app.engine.analytics.pareto_efficiency", return_value={"score": 0.9}) as pareto:
        result = run(negotiation.analyze_negotiation(request))

    assert result == {"zopa": {"has_zopa": True}, "pareto": {"score": 0.9}}
    zopa.assert_called_once()
    pareto.assert_called_once()


def test_step_forwards_configured_turn_and_maps_provider_failure_to_503():
    config = build_frontend_config("vendor", "collaborative", "collaborative", 4)
    request = StepRequest(scenario="vendor", config=config, current_round=1, table=None,
                          transcript_so_far=[], acting_party_id="b")
    with patch.object(negotiation, "run_negotiation_step", side_effect=LLMProviderUnavailableError("offline")) as step:
        with pytest.raises(HTTPException) as raised:
            run(negotiation.negotiate_step(request))
    assert raised.value.status_code == 503
    step.assert_called_once()


def test_wording_maps_frontend_terms_and_returns_provider_metadata():
    request = WordingRequest(
        agent={"id": "seller", "role": "Seller", "personality": "collaborative", "skill": "skilled",
               "target": {"price": 100, "delivery": 20, "warranty": 12, "payment": 30},
               "walk_away": {"price": 200, "delivery": 30, "warranty": 6, "payment": 0},
               "weights": {"price": 1}},
        scenario="vendor", decision="counter", current_offer={"price": 150, "delivery": 25, "warranty": 12, "payment": 15},
        transcript=[], round_number=1, max_rounds=8,
    )
    generated = {"message": "Countering", "source": "llm", "provider": "mock", "model": "test",
                 "token_usage": {"input_tokens": 4, "output_tokens": 2, "total_tokens": 6}}
    with patch.object(negotiation, "generate_wording_result", return_value=generated) as wording:
        response = run(negotiation.get_wording(request))
    agent = wording.call_args.kwargs["agent"]
    assert agent.target.delivery_days == 20
    assert agent.batna.payment_days == 0
    assert response.message == "Countering"
    assert response.token_usage.total_tokens == 6


def test_session_routes_require_database_and_report_not_found():
    with patch.object(sessions, "get_database", side_effect=RuntimeError("MongoDB unavailable")):
        with pytest.raises(HTTPException) as raised:
            run(sessions.get_session_statistics())
    assert raised.value.status_code == 503

    with patch.object(sessions, "get_database", return_value=object()), \
         patch.object(sessions, "get_session", new=AsyncMock(return_value=None)):
        with pytest.raises(HTTPException) as missing:
            run(sessions.get_negotiation_session("not-found"))
    assert missing.value.status_code == 404


def test_session_routes_delegate_create_list_stats_update_and_delete():
    db = object()
    session = Mock(spec=NegotiationSessionCreate)
    response = {"id": "session-id"}
    with patch.object(sessions, "get_database", return_value=db), \
         patch.object(sessions, "create_session", new=AsyncMock(return_value=response)) as create, \
         patch.object(sessions, "list_sessions", new=AsyncMock(return_value=[response])) as listing, \
         patch.object(sessions, "get_session_stats", new=AsyncMock(return_value={"count": 1})) as stats, \
         patch.object(sessions, "update_session", new=AsyncMock(return_value=response)) as update, \
         patch.object(sessions, "delete_session", new=AsyncMock(return_value=True)) as delete:
        assert run(sessions.create_negotiation_session(session)) == response
        assert run(sessions.get_negotiation_sessions(scenario="vendor", outcome="deal", limit=10, skip=2)) == [response]
        assert run(sessions.get_session_statistics()) == {"count": 1}
        assert run(sessions.update_negotiation_session("session-id", {"notes": "reviewed"})) == response
        assert run(sessions.delete_negotiation_session("session-id")) is None

    create.assert_awaited_once_with(db, session)
    listing.assert_awaited_once_with(db, "vendor", "deal", 10, 2)
    stats.assert_awaited_once_with(db)
    update.assert_awaited_once_with(db, "session-id", {"notes": "reviewed"})
    delete.assert_awaited_once_with(db, "session-id")


def test_session_update_and_delete_return_404_when_record_is_missing():
    with patch.object(sessions, "get_database", return_value=object()), \
         patch.object(sessions, "update_session", new=AsyncMock(return_value=None)), \
         patch.object(sessions, "delete_session", new=AsyncMock(return_value=False)):
        with pytest.raises(HTTPException) as update_error:
            run(sessions.update_negotiation_session("missing", {}))
        with pytest.raises(HTTPException) as delete_error:
            run(sessions.delete_negotiation_session("missing"))
    assert update_error.value.status_code == 404
    assert delete_error.value.status_code == 404
