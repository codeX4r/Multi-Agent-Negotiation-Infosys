"""Tests for the Milestone 3 Deadlock Detection & Resolution Module."""

from unittest.mock import Mock, patch

from app.engine.deadlock import DeadlockDetector
from app.engine.orchestrator import run_negotiation
from app.engine.scenarios import build_frontend_config
from app.models import NegotiationConfig, NegotiationIssue, NegotiationParty, Terms


def test_deadlock_detector_triggers_after_n_stalled_rounds():
    detector = DeadlockDetector(threshold=2, autonomy=2)
    detector.record_round(1, max_rounds=8, round_had_new_offer=True, margin=0.25)
    assert not detector.should_trigger()
    detector.record_round(2, max_rounds=8, round_had_new_offer=False, margin=0.25)
    assert not detector.should_trigger()
    detector.record_round(3, max_rounds=8, round_had_new_offer=False, margin=0.25)
    assert detector.should_trigger()
    assert detector.stalled_rounds_peak == 2
    assert len(detector.risk_history) == 3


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
    accept_reply = '{"action": "accept", "reasoning_summary": "Mediator split works", "message": "We accept the compromise.", "proposed_terms": null, "concessions": [], "confidence": 0.9}'

    with patch("app.engine.llm_provider.create_provider") as mock_create:
        mock_provider = Mock()
        mock_provider.complete.side_effect = [
            '{"action": "open", "reasoning_summary": "Open", "message": "12.5L", "proposed_terms": {"price": 1250000, "delivery_days": 30, "warranty_months": 24, "payment_days": 30}, "concessions": [], "confidence": 0.9}',
            buyer_stall,
            vendor_stall,
            buyer_stall,
            vendor_stall,
            buyer_stall,
            vendor_stall,
            accept_reply,
            accept_reply,
        ]
        mock_create.return_value = mock_provider

        result = run_negotiation("vendor", "aggressive", "collaborative", 8, config=config)

    assert result["outcome"] == "deal"
    assert result["final_terms"]["price"] == 1100000
    assert result["analytics"]["deadlock"]["detected"] is True
    assert any(i["action"] == "mediate" for i in result["analytics"]["deadlock"]["interventions"])


def test_deadlock_declares_terminal_deadlock_when_compromise_also_stalls():
    """When mediation fails to break a cycle, terminal deadlock is declared."""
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
    with patch("app.engine.llm_provider.create_provider", return_value=None):
        result = run_negotiation("budget", "aggressive", "collaborative", 12, config=config)

    assert result["outcome"] == "deadlock"
    assert result["rounds"] < 12
    assert result["analytics"]["deadlock"]["detected"] is True
    actions = [i["action"] for i in result["analytics"]["deadlock"]["interventions"]]
    assert "mediate" in actions and "declare_deadlock" in actions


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
