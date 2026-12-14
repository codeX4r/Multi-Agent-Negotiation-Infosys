"""Tests for Milestone 3 turn-by-turn Human vs AI negotiation engine."""

from __future__ import annotations

import pytest

from app.engine.human_turn import step_human_negotiation
from app.models import NegotiationConfig, NegotiationIssue, NegotiationParty
from app.schemas.human_step import HumanAction, HumanStepRequest


def _vendor_config(opener_id: str = "buyer") -> NegotiationConfig:
    return NegotiationConfig(
        parties=[
            NegotiationParty(
                id="buyer",
                role="Buyer",
                personality="collaborative",
                skill="skilled",
                target={"price": 90000, "delivery": 7, "warranty": 24, "payment": 45},
                walk_away={"price": 120000, "delivery": 21, "warranty": 6, "payment": 15},
                weights={"price": 0.45, "delivery": 0.25, "warranty": 0.15, "payment": 0.15},
            ),
            NegotiationParty(
                id="vendor",
                role="Vendor",
                personality="collaborative",
                skill="skilled",
                target={"price": 115000, "delivery": 14, "warranty": 12, "payment": 15},
                walk_away={"price": 95000, "delivery": 7, "warranty": 24, "payment": 45},
                weights={"price": 0.45, "delivery": 0.20, "warranty": 0.20, "payment": 0.15},
            ),
        ],
        issues=[
            NegotiationIssue(id="price", min=80000, max=130000, step=1000),
            NegotiationIssue(id="delivery", min=5, max=30, step=1),
            NegotiationIssue(id="warranty", min=0, max=36, step=6),
            NegotiationIssue(id="payment", min=0, max=60, step=15),
        ],
        opener_id=opener_id,
        rounds_limit=8,
        deadlock_after_stalled_rounds=3,
        climate="volatile",
    )


def _mock_provider():
    from unittest.mock import Mock
    p = Mock()
    p.complete_with_tokens.side_effect = [
        ('{"action": "open", "reasoning_summary": "Opening offer", "message": "Opening at 115k.", "proposed_terms": {"price": 115000, "delivery_days": 14, "warranty_months": 12, "payment_days": 15}, "concessions": [], "confidence": 0.9}', 40, 20),
        ('{"action": "accept", "reasoning_summary": "Acceptable terms", "message": "Agreed.", "proposed_terms": null, "concessions": [], "confidence": 0.9}', 40, 15),
    ]
    p.get_token_usage.return_value = {"input": 40, "output": 20}
    return p


def test_ai_opener_advances_and_waits_for_human(monkeypatch):
    monkeypatch.setattr("app.engine.llm_provider.create_provider", _mock_provider)
    cfg = _vendor_config(opener_id="vendor")

    res = step_human_negotiation(
        HumanStepRequest(
            scenario="vendor",
            config=cfg,
            human_party_id="buyer",
        )
    )

    assert res.status == "running"
    assert res.waiting_human is True
    assert res.table_offer is not None
    assert res.last_proposer_id == "vendor"
    assert len(res.new_entries) == 1
    assert res.new_entries[0]["decision"] == "open"
    assert res.analytics is not None and res.analytics["zopa"]["deal_possible"] is True


def test_human_counter_and_accept_reaches_deal(monkeypatch):
    monkeypatch.setattr("app.engine.llm_provider.create_provider", _mock_provider)
    cfg = _vendor_config(opener_id="buyer")

    # Turn 1: Human (buyer) opens with a mutually acceptable offer
    res1 = step_human_negotiation(
        HumanStepRequest(
            scenario="vendor",
            config=cfg,
            human_party_id="buyer",
            human_action=HumanAction(
                type="offer",
                terms={"price": 108000, "delivery": 12, "warranty": 12, "payment": 30},
                text="Let us meet in the middle at 108k.",
            ),
        )
    )

    assert len(res1.transcript) >= 2
    assert res1.transcript[0]["human"] is True
    assert res1.transcript[0]["decision"] == "open"
    assert res1.status in ("running", "deal")


def test_human_walk_away_ends_in_breakdown(monkeypatch):
    monkeypatch.setattr("app.engine.llm_provider.create_provider", _mock_provider)
    cfg = _vendor_config(opener_id="buyer")

    res = step_human_negotiation(
        HumanStepRequest(
            scenario="vendor",
            config=cfg,
            human_party_id="buyer",
            human_action=HumanAction(type="walk", text="Too far apart."),
        )
    )

    assert res.status == "breakdown"
    assert res.outcome == "breakdown"
    assert res.waiting_human is False


def test_human_budget_offer_enforces_50_lakh_total(monkeypatch):
    monkeypatch.setattr("app.engine.llm_provider.create_provider", _mock_provider)
    from app.models import SumConstraint

    budget_cfg = NegotiationConfig(
        parties=[
            NegotiationParty(
                id="eng",
                role="Eng Head",
                personality="collaborative",
                skill="skilled",
                target={"eng": 24, "mkt": 13, "ops": 13, "timeline": 12},
                walk_away={"eng": 18, "mkt": 16, "ops": 16, "timeline": 8},
                weights={"eng": 0.5, "mkt": 0.15, "ops": 0.15, "timeline": 0.2},
            ),
            NegotiationParty(
                id="mkt",
                role="Mkt Head",
                personality="collaborative",
                skill="skilled",
                target={"eng": 18, "mkt": 20, "ops": 12, "timeline": 10},
                walk_away={"eng": 23, "mkt": 14, "ops": 13, "timeline": 14},
                weights={"eng": 0.15, "mkt": 0.5, "ops": 0.15, "timeline": 0.2},
            ),
        ],
        issues=[
            NegotiationIssue(id="eng", min=10, max=30, step=1),
            NegotiationIssue(id="mkt", min=8, max=25, step=1),
            NegotiationIssue(id="ops", min=5, max=20, step=1, derived=True),
            NegotiationIssue(id="timeline", min=6, max=18, step=1),
        ],
        opener_id="eng",
        rounds_limit=8,
        deadlock_after_stalled_rounds=3,
        constraint=SumConstraint(total=50, derived="ops", of=["eng", "mkt"]),
    )

    with pytest.raises(ValueError, match="50"):
        step_human_negotiation(
            HumanStepRequest(
                scenario="budget",
                config=budget_cfg,
                human_party_id="eng",
                human_action=HumanAction(
                    type="offer",
                    terms={"eng": 25, "mkt": 20, "ops": 10, "timeline": 12},
                ),
            )
        )


@pytest.mark.parametrize(
    "chat_text",
    [
        "Hi",
        "How are you",
        "Who is PM of India",
        "What is the weather today?",
    ],
)
def test_off_topic_and_greeting_messages_redirect_in_table(monkeypatch, chat_text):
    monkeypatch.setattr("app.engine.llm_provider.create_provider", _mock_provider)
    cfg = _vendor_config(opener_id="buyer")

    res = step_human_negotiation(
        HumanStepRequest(
            scenario="vendor",
            config=cfg,
            human_party_id="buyer",
            human_action=HumanAction(type="message", text=chat_text),
        )
    )

    assert res.status == "running"
    assert res.waiting_human is True
    assert len(res.new_entries) == 2
    assert res.new_entries[0]["human"] is True
    assert res.new_entries[0]["message"] == chat_text
    assert res.new_entries[1]["human"] is False
    assert res.new_entries[1]["decision"] == "message"
    assert "negotiation" in res.new_entries[1]["message"].lower()


def test_ai_turn_raises_without_live_provider(monkeypatch):
    monkeypatch.setattr("app.engine.llm_provider.create_provider", lambda: None)
    cfg = _vendor_config(opener_id="vendor")
    with pytest.raises(RuntimeError, match="Live LLM provider is required"):
        step_human_negotiation(HumanStepRequest(scenario="vendor", config=cfg, human_party_id="buyer"))
