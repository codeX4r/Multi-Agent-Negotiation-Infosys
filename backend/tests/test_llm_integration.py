"""Tests for LLM layering refinements, Project Budget constraints, and FastAPI endpoints."""

from unittest.mock import Mock, patch
import pytest
from fastapi.testclient import TestClient

from app.engine.evaluation import _concede
from app.engine.llm_agent import LLMAgent
from app.engine.llm_wording import generate_wording_result
from app.engine.scenarios import build_frontend_config
from app.engine.validation import normalize_budget_terms, validate_decision
from app.main import app
from app.models import AgentProfile, NegotiationContext, Terms
from app.schemas.llm_negotiation import LLMAgentConfig, LLMAgentDecision
from llm_wording_engine.safety import check_offer, fallback_offer
from llm_wording_engine.schema import AgentProfile as WordingAgent, Issue as WordingIssue


def test_concede_enforces_budget_sum_and_ops_bounds():
    """Deterministic concession keeps eng + mkt + ops = 50 and ops within [5, 28] and BATNA."""
    config = build_frontend_config("budget", "aggressive", "collaborative", 12)
    ops_party = next(p for p in config.parties if p.id == "ops")
    ops_agent = AgentProfile(
        id=ops_party.id,
        role=ops_party.role,
        personality=ops_party.personality,
        skill=ops_party.skill,
        wants_higher_price=False,
        target=Terms(**ops_party.target),
        batna=Terms(**ops_party.walk_away),
        weights=ops_party.weights,
    )
    current = ops_agent.target
    for round_no in range(1, 13):
        current = _concede(
            ops_agent,
            current,
            round_no=round_no,
            max_rounds=12,
            issues=config.issues,
            constraint=config.constraint,
            climate="crisis",
        )
        assert current.eng + current.mkt + current.ops == 50
        assert 8 <= current.eng <= 34
        assert 6 <= current.mkt <= 30
        assert 5 <= current.ops <= 28
        assert current.ops >= ops_agent.batna.ops


def test_normalize_budget_terms_repairs_invalid_sums():
    repaired = normalize_budget_terms({"eng": 34, "mkt": 30, "ops": 10, "timeline": 6})
    assert repaired["eng"] + repaired["mkt"] + repaired["ops"] == 50
    assert 8 <= repaired["eng"] <= 34
    assert 6 <= repaired["mkt"] <= 30
    assert 5 <= repaired["ops"] <= 28


def test_llm_agent_normalizes_budget_on_final_retry():
    """If LLM fails arithmetic on every retry, final attempt deterministically repairs budget sum."""
    mock_provider = Mock()
    mock_provider.complete.return_value = (
        '{"action": "counter", "reasoning_summary": "Proposal", "message": "Here is our split.", '
        '"proposed_terms": {"eng": 25, "mkt": 20, "ops": 10, "timeline": 6}, '
        '"concessions": [], "confidence": 0.7}'
    )
    config = LLMAgentConfig(
        agent_id="eng",
        role="Eng Head",
        personality="collaborative",
        skill_level="expert",
        target=Terms(eng=26, mkt=14, ops=10, timeline=6),
        walk_away=Terms(eng=14, mkt=28, ops=8, timeline=3),
        weights={"eng": 0.65, "mkt": 0.0, "ops": 0.0, "timeline": 0.35},
    )
    agent = LLMAgent(config, mock_provider, max_retries=2)
    context = NegotiationContext(
        scenario="budget",
        round_number=1,
        max_rounds=8,
        current_offer=Terms(eng=22, mkt=14, ops=14, timeline=6),
        previous_offer=None,
        conversation_history=[],
    )
    decision = agent.decide(context)
    assert decision.proposed_terms is not None
    assert decision.proposed_terms.eng + decision.proposed_terms.mkt + decision.proposed_terms.ops == 50


def test_validate_decision_rejects_batna_violation():
    config = build_frontend_config("vendor", "aggressive", "collaborative", 8)
    buyer_party = next(p for p in config.parties if p.id == "buyer")
    buyer = AgentProfile(
        id=buyer_party.id,
        role=buyer_party.role,
        personality=buyer_party.personality,
        skill=buyer_party.skill,
        wants_higher_price=False,
        target=Terms(**buyer_party.target),
        batna=Terms(**buyer_party.walk_away),
        weights=buyer_party.weights,
    )
    bad_offer = Terms(price=1250000, delivery_days=20, warranty_months=24, payment_days=30)
    context = NegotiationContext(
        scenario="vendor",
        round_number=1,
        max_rounds=8,
        current_offer=bad_offer,
        previous_offer=None,
        conversation_history=[],
    )
    accept_bad = LLMAgentDecision(
        action="accept",
        reasoning_summary="Accepting",
        message="Deal",
        proposed_terms=None,
        concessions=[],
        confidence=0.8,
    )
    res = validate_decision(accept_bad, context, config.issues, config.constraint, agent=buyer)
    assert not res.is_valid
    assert any("walk-away" in err for err in res.errors)


def test_wording_safety_enforces_budget_sum():
    agent = WordingAgent(
        id="eng",
        name="Eng Head",
        role="Head of Engineering",
        personality="collaborative",
        issues=[
            WordingIssue("eng", "Engineering", ideal=28, limit=14, weight=0.65, unit="lakhs", min=8, max=34, step=1),
            WordingIssue("mkt", "Marketing", ideal=14, limit=28, weight=0.0, unit="lakhs", min=6, max=30, step=1),
            WordingIssue("ops", "Operations", ideal=8, limit=28, weight=0.0, unit="lakhs", min=5, max=28, step=1),
            WordingIssue("timeline", "Timeline", ideal=9, limit=4, weight=0.35, unit="months", min=3, max=9, step=1),
        ],
    )
    cleaned, notes = check_offer(agent, {"eng": 25, "mkt": 20, "ops": 12, "timeline": 6})
    assert cleaned is not None
    assert cleaned["eng"] + cleaned["mkt"] + cleaned["ops"] == 50
    assert notes

    fb = fallback_offer(agent, 4, 8)
    assert fb["eng"] + fb["mkt"] + fb["ops"] == 50


def test_generate_wording_handles_open_without_current_offer():
    config = build_frontend_config("budget", "aggressive", "collaborative", 8)
    eng_party = next(p for p in config.parties if p.id == "eng")
    agent = AgentProfile(
        id=eng_party.id,
        role=eng_party.role,
        personality=eng_party.personality,
        skill=eng_party.skill,
        wants_higher_price=True,
        target=Terms(**eng_party.target),
        batna=Terms(**eng_party.walk_away),
        weights=eng_party.weights,
    )
    res = generate_wording_result(
        agent=agent,
        scenario="budget",
        decision="open",
        current_offer=None,
        transcript=[],
        round_number=0,
        max_rounds=8,
    )
    assert res is not None
    assert res["message"]
    assert res["source"] in ("llm", "fallback")


def test_generate_wording_normalizes_foreign_currency_symbols():
    config = build_frontend_config("vendor", "aggressive", "collaborative", 8)
    party = config.parties[0]
    agent = AgentProfile(
        id=party.id,
        role=party.role,
        personality=party.personality,
        skill=party.skill,
        wants_higher_price=True,
        target=Terms(**party.target),
        batna=Terms(**party.walk_away),
        weights=party.weights,
    )
    engine = Mock()
    engine.reason_dict.return_value = {
        "message": "My offer is $1,250,000.",
        "source": "llm",
    }

    with patch("app.engine.llm_wording._get_engine", return_value=engine):
        result = generate_wording_result(
            agent=agent,
            scenario="vendor",
            decision="open",
            current_offer=None,
            transcript=[],
            round_number=0,
            max_rounds=8,
        )

    assert result is not None
    assert result["message"] == "My offer is ₹12,50,000."


def test_fastapi_endpoints_run_on_localhost():
    with TestClient(app) as client:
        health = client.get("/api/v1/health")
        assert health.status_code == 200
        assert health.json()["status"] == "healthy"

        demo = client.get("/demo")
        assert demo.status_code == 200
        assert "/api/v1/negotiate/run" in demo.text

        run_resp = client.post(
            "/api/v1/negotiate/run",
            json={"scenario": "budget", "opener_personality": "aggressive", "responder_personality": "collaborative"},
        )
        assert run_resp.status_code == 200
        data = run_resp.json()
        assert data["scenario"] == "budget"
        assert "analytics" in data
        for entry in data["transcript"]:
            if entry["offer"] is not None:
                assert entry["offer"]["eng"] + entry["offer"]["mkt"] + entry["offer"]["ops"] == 50

        wording_resp = client.post(
            "/api/v1/negotiate/wording",
            json={
                "agent": {
                    "id": "eng",
                    "role": "Eng Head",
                    "personality": "aggressive",
                    "skill": "skilled",
                    "wants_higher_price": True,
                    "target": {"eng": 28, "mkt": 14, "ops": 8, "timeline": 9},
                    "walk_away": {"eng": 14, "mkt": 30, "ops": 6, "timeline": 4},
                    "weights": {"eng": 0.65, "mkt": 0.0, "ops": 0.0, "timeline": 0.35},
                },
                "scenario": "budget",
                "decision": "open",
                "current_offer": None,
                "transcript": [],
                "round_number": 0,
                "max_rounds": 8,
            },
        )
        assert wording_resp.status_code == 200
        assert wording_resp.json()["message"]
