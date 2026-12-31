"""Tests for LLMAgent class."""

import json
import pytest
from unittest.mock import Mock
from app.engine.llm_agent import LLMAgent, _snap_terms_to_issues
from app.schemas.llm_negotiation import LLMAgentConfig, LLMAgentDecision
from app.models import (
    AgentProfile,
    IssueTermField,
    NegotiationContext,
    NegotiationIssue,
    Terms,
)
from app.engine.llm_provider import LLMProvider
from app.engine.scenarios import build_frontend_config
from app.engine.orchestrator import _party_to_llm_config
from app.engine.evaluation import evaluate_offer
from app.engine.constraint_validation import stated_constraint_errors


def make_vendor_config():
    """Create a standard vendor agent config for testing."""
    return LLMAgentConfig(
        agent_id="vendor",
        role="Vendor",
        personality="aggressive",
        skill_level="expert",
        target=Terms(price=1250000, delivery_days=30, warranty_months=24, payment_days=30),
        walk_away=Terms(price=1000000, delivery_days=45, warranty_months=6, payment_days=60),
        weights={"price": 0.5, "delivery": 0.2, "warranty": 0.2, "payment": 0.1},
    )


def make_context(scenario: str = "vendor", round_number: int = 0, current_offer: Terms = None, previous_offer: Terms = None):
    """Create a NegotiationContext for testing."""
    # NegotiationContext requires current_offer to be a Terms object (not None)
    # For opening offer (round 0), use a minimal Terms object
    if current_offer is None:
        if scenario == "vendor":
            current_offer = Terms(price=0, delivery_days=0, warranty_months=0, payment_days=0)
        elif scenario == "job":
            current_offer = Terms(salary=0, bonus=0, start=0, remote=0)
        elif scenario == "budget":
            # Budget requires eng+mkt+ops=50
            current_offer = Terms(eng=20, mkt=15, ops=15, timeline=0)
        else:
            current_offer = Terms()

    return NegotiationContext(
        scenario=scenario,
        round_number=round_number,
        max_rounds=10,
        current_offer=current_offer,
        previous_offer=previous_offer,
        conversation_history=[],
    )


def test_llm_agent_generates_open_offer():
    """Test agent generates opening offer."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "open",
        "reasoning_summary": "Opening with ideal terms",
        "message": "Here is our opening offer",
        "proposed_terms": {"price": 1250000, "delivery_days": 30, "warranty_months": 24, "payment_days": 30},
        "concessions": [],
        "confidence": 0.9
    }'''

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider)
    context = make_context(scenario="vendor", round_number=0, current_offer=None, previous_offer=None)

    decision = agent.decide(context)

    assert decision.action == "open"
    assert decision.proposed_terms is not None
    assert decision.proposed_terms.price == 1250000
    assert decision.confidence == 0.9
    assert len(decision.concessions) == 0

    # Verify provider was called
    mock_provider.complete.assert_called_once()


def test_llm_prompt_requires_open_action_when_no_offer_exists():
    agent = LLMAgent(make_vendor_config(), Mock(spec=LLMProvider))
    context = NegotiationContext(
        scenario="vendor",
        round_number=1,
        max_rounds=4,
        current_offer=None,
        previous_offer=None,
        conversation_history=[],
    )

    system_prompt, _ = agent._build_prompt(context)

    assert "OPENING TURN REQUIREMENT" in system_prompt
    assert 'must choose the "open" action' in system_prompt


def test_prompt_requires_all_structured_fields_and_final_round_acceptance():
    agent = LLMAgent(make_vendor_config(), Mock(spec=LLMProvider))
    final_context = make_context(
        scenario="vendor",
        round_number=10,
        current_offer=agent.config.target,
    )

    system_prompt, _ = agent._build_prompt(final_context)

    assert "proposed_terms must include every required field exactly once" in system_prompt
    for field in ("price", "delivery_days", "warranty_months", "payment_days"):
        assert field in system_prompt
    assert "configured range and step size" in system_prompt
    assert "FINAL TURN" in system_prompt
    assert "Accept this exact offer now" in system_prompt

    earlier_context = make_context(
        scenario="vendor",
        round_number=9,
        current_offer=agent.config.target,
    )
    earlier_prompt, _ = agent._build_prompt(earlier_context)
    assert "FINAL TURN" not in earlier_prompt


@pytest.mark.parametrize("scenario", ["vendor", "job", "budget"])
def test_prompt_lists_required_fields_ranges_and_steps_for_each_scenario(scenario):
    scenario_config = build_frontend_config(
        scenario, "collaborative", "collaborative", 4
    )
    party = scenario_config.parties[0]
    agent = LLMAgent(
        _party_to_llm_config(party, scenario_config.issues),
        Mock(spec=LLMProvider),
        issues=scenario_config.issues,
        constraint=scenario_config.constraint,
    )
    context = NegotiationContext(
        scenario=scenario,
        round_number=1,
        max_rounds=scenario_config.rounds_limit,
        current_offer=agent.config.target,
        previous_offer=None,
        conversation_history=[],
    )

    system_prompt, _ = agent._build_prompt(context)

    required_fields = ", ".join(
        str(IssueTermField[issue.id]) for issue in scenario_config.issues
    )
    assert required_fields in system_prompt
    for issue in scenario_config.issues:
        issue_line = next(
            line for line in system_prompt.splitlines()
            if f"{issue.id} (" in line
        )
        assert "range=[" in issue_line
        assert f"step={issue.step}" in issue_line


def test_off_step_open_offer_is_snapped_to_the_nearest_configured_increment():
    provider = Mock(spec=LLMProvider)
    provider.complete.return_value = json.dumps({
        "action": "open",
        "reasoning_summary": "I opened with a price position that reflects my priorities.",
        "message": "I propose a package focused on price.",
        "proposed_terms": {
            "price": 1254000,
            "delivery_days": 30,
            "warranty_months": 24,
            "payment_days": 30,
        },
        "concessions": [],
        "confidence": 0.9,
    })
    agent = LLMAgent(make_vendor_config(), provider)

    decision = agent.decide(make_context(scenario="vendor", round_number=0))

    assert decision.action == "open"
    assert decision.proposed_terms.price == 1250000


def test_step_snapping_stays_within_the_highest_valid_increment():
    issue = NegotiationIssue(id="price", min=0, max=10, step=6)

    snapped = _snap_terms_to_issues({"price": 10}, [issue])

    assert snapped["price"] == 6


def test_capability_wording_does_not_reject_a_valid_counteroffer():
    provider = Mock(spec=LLMProvider)
    provider.complete.return_value = json.dumps({
        "action": "counter",
        "reasoning_summary": "I countered on price and warranty to balance the package.",
        "message": "I can accept a revised package if we adjust price to ₹1,210,000 and warranty to 18 months.",
        "proposed_terms": {
            "price": 1210000,
            "delivery_days": 30,
            "warranty_months": 18,
            "payment_days": 30,
        },
        "concessions": [],
        "confidence": 0.8,
    })
    agent = LLMAgent(make_vendor_config(), provider)
    context = make_context(
        scenario="vendor",
        round_number=1,
        current_offer=agent.config.target,
    )

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.proposed_terms.price == 1210000
    provider.complete.assert_called_once()


def test_llm_agent_treats_first_proposed_terms_as_the_opening_offer():
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = json.dumps({
        "action": "counter",
        "reasoning_summary": "These are my proposed terms.",
        "message": "I propose these terms.",
        "proposed_terms": {
            "price": 1250000,
            "delivery_days": 30,
            "warranty_months": 24,
            "payment_days": 30,
        },
        "concessions": [],
        "confidence": 0.9,
    })
    agent = LLMAgent(make_vendor_config(), mock_provider)
    context = NegotiationContext(
        scenario="vendor",
        round_number=1,
        max_rounds=4,
        current_offer=None,
        previous_offer=None,
        conversation_history=[],
    )

    decision = agent.decide(context)

    assert decision.action == "open"
    assert decision.proposed_terms.price == 1250000


def test_llm_agent_retries_messages_over_the_turn_length_limit():
    long_message = "I accept these terms. " * 20
    concise_message = "I accept these terms because the delivery schedule is workable."
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.side_effect = [
        json.dumps({
            "action": "accept",
            "reasoning_summary": "The complete package works.",
            "message": long_message,
            "proposed_terms": None,
            "concessions": [],
            "confidence": 0.9,
        }),
        json.dumps({
            "action": "accept",
            "reasoning_summary": "The complete package works.",
            "message": concise_message,
            "proposed_terms": None,
            "concessions": [],
            "confidence": 0.9,
        }),
    ]
    agent = LLMAgent(make_vendor_config(), mock_provider)
    context = make_context(
        round_number=1,
        current_offer=Terms(
            price=1100000,
            delivery_days=30,
            warranty_months=18,
            payment_days=30,
        ),
    )

    decision = agent.decide(context)

    assert decision.message == concise_message
    assert len(decision.message) <= 280
    assert mock_provider.complete.call_count == 2


def test_llm_agent_normalizes_foreign_currency_symbols_and_labels():
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "open",
        "reasoning_summary": "The package reflects my priorities.",
        "message": "We offer $1,250,000 or €50.",
        "proposed_terms": {"price": 1250000, "delivery_days": 30, "warranty_months": 24, "payment_days": 30},
        "concessions": [],
        "confidence": 0.9
    }'''

    agent = LLMAgent(make_vendor_config(), mock_provider)
    decision = agent.decide(make_context(scenario="vendor", round_number=0))

    assert decision.message == "We offer ₹12,50,000 or ₹50."
    assert decision.action == "open"
    assert "opened" in decision.reasoning_summary.lower()
    assert any(
        factor in decision.reasoning_summary.lower()
        for factor in ("price", "delivery")
    )
    assert not any(character.isdigit() for character in decision.reasoning_summary)


@pytest.mark.parametrize("scenario", ["vendor", "job", "budget"])
@pytest.mark.parametrize("reason_kind", ["generic", "private", "specific"])
def test_mind_reveal_reason_normalizes_without_changing_llm_decision(
    scenario, reason_kind,
):
    scenario_config = build_frontend_config(
        scenario, "collaborative", "collaborative", 3
    )
    party = scenario_config.parties[0]
    agent_config = _party_to_llm_config(party, scenario_config.issues)
    target = agent_config.target
    changed_issue = next(
        issue for issue in scenario_config.issues
        if abs(
            getattr(agent_config.target, IssueTermField[issue.id])
            - getattr(agent_config.walk_away, IssueTermField[issue.id])
        ) >= issue.step
    )
    field = IssueTermField[changed_issue.id]
    target_value = getattr(target, field)
    walk_away_value = getattr(agent_config.walk_away, field)
    current_value = target_value + (
        changed_issue.step
        if walk_away_value > target_value
        else -changed_issue.step
    )
    current_updates = {field: current_value}
    if scenario == "budget" and field in {
        IssueTermField["eng"],
        IssueTermField["mkt"],
    }:
        current_updates[IssueTermField["ops"]] = target.ops - (current_value - target_value)
    current_offer = target.model_copy(update=current_updates)
    factor = getattr(changed_issue, "label", None) or changed_issue.id
    reason = {
        "generic": "I made this decision to achieve a good outcome.",
        "private": f"I countered by adjusting {factor} against my hidden target.",
        "specific": f"I countered by adjusting {factor} in response to the current offer.",
    }[reason_kind]
    response = {
        "action": "counter",
        "reasoning_summary": reason,
        "message": "I counter with this complete package.",
        "proposed_terms": target.model_dump(exclude_none=True),
    }
    provider = Mock(spec=LLMProvider)
    provider.complete.return_value = json.dumps(response)
    agent = LLMAgent(
        agent_config,
        provider,
        issues=scenario_config.issues,
        constraint=scenario_config.constraint,
        currency=scenario_config.currency,
    )
    context = NegotiationContext(
        scenario=scenario,
        round_number=1,
        max_rounds=scenario_config.rounds_limit,
        current_offer=current_offer,
        previous_offer=target,
        conversation_history=[],
    )

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.proposed_terms == target
    if reason_kind == "specific":
        assert decision.reasoning_summary == reason
    else:
        assert "countered" in decision.reasoning_summary.lower()
        assert any(
            issue.id.replace("_", " ").lower() in decision.reasoning_summary.lower()
            for issue in scenario_config.issues
        )
    assert not any(character.isdigit() for character in decision.reasoning_summary)


def test_llm_prompt_provides_inr_units_for_all_monetary_scenarios():
    provider = Mock(spec=LLMProvider)
    expected_units = {
        "vendor": "price (price; unit=INR)",
        "job": "salary (salary; unit=INR lakh/year)",
        "budget": "eng (eng; unit=INR lakh)",
    }

    for scenario, expected_unit in expected_units.items():
        config = build_frontend_config(scenario, "collaborative", "collaborative", 4)
        party = config.parties[0]
        agent = LLMAgent(
            _party_to_llm_config(party, config.issues),
            provider,
            issues=config.issues,
            constraint=config.constraint,
            currency=config.currency,
        )
        context = NegotiationContext(
            scenario=scenario,
            round_number=1,
            max_rounds=config.rounds_limit,
            current_offer=agent.config.target,
            previous_offer=None,
            conversation_history=[],
        )

        system_prompt, _ = agent._build_prompt(context)

        assert "CURRENCY: INR" in system_prompt
        assert expected_unit in system_prompt
        assert "Use the ₹ symbol" in system_prompt


def test_party_goals_and_constraints_are_forwarded_to_agent_prompt():
    config = build_frontend_config("vendor", "collaborative", "collaborative", 4)
    party = config.parties[0].model_copy(update={
        "goal": "Protect the approved budget.",
        "constraints": ["Price must not exceed ₹10,50,000."],
    })
    parties = [party, *config.parties[1:]]
    agent_config = _party_to_llm_config(party, config.issues, parties)
    agent = LLMAgent(agent_config, Mock(spec=LLMProvider), issues=config.issues)
    context = NegotiationContext(
        scenario="vendor",
        round_number=1,
        max_rounds=config.rounds_limit,
        current_offer=agent.config.target,
        previous_offer=None,
        conversation_history=[],
    )

    system_prompt, _ = agent._build_prompt(context)

    assert "Your goal: Protect the approved budget." in system_prompt
    assert "Your stated hard constraints: Price must not exceed ₹10,50,000." in system_prompt
    assert config.parties[1].role in system_prompt
    assert config.parties[1].id in system_prompt


def test_rule_based_evaluator_does_not_accept_terms_against_hard_constraint():
    agent = AgentProfile(
        id="buyer",
        role="Buyer",
        personality="collaborative",
        skill="skilled",
        wants_higher_price=False,
        target=Terms(price=900000, delivery_days=15, warranty_months=36, payment_days=60),
        batna=Terms(price=1100000, delivery_days=30, warranty_months=12, payment_days=30),
        weights={"price": 0.4, "delivery": 0.2, "warranty": 0.2, "payment": 0.2},
        constraints=["Price must not exceed ₹10,50,000."],
    )
    issues = [
        NegotiationIssue(id="price", min=900000, max=1300000, step=10000),
        NegotiationIssue(id="delivery", min=10, max=45, step=1),
        NegotiationIssue(id="warranty", min=6, max=36, step=6),
        NegotiationIssue(id="payment", min=0, max=60, step=15),
    ]
    offer = Terms(price=1080000, delivery_days=25, warranty_months=18, payment_days=30)

    decision = evaluate_offer(agent, offer, None, 1, 6, issues=issues)

    assert decision.decision == "counter"


def test_net_payment_constraint_parses_net_15_as_positive_days():
    constraints = ["Payment ≥ Net-15"]

    assert stated_constraint_errors(constraints, "Finance", "payment", 0)
    assert not stated_constraint_errors(constraints, "Finance", "payment", 15)


@pytest.mark.parametrize(
    ("human_message", "agent_message"),
    [
        (
            "I'm concerned about the proposed joining date. Can you explain why 3 weeks is necessary?",
            "Three weeks is needed for the planned handover.",
        ),
        (
            "Hello, thanks for sharing the offer.",
            "Thank you for reaching out. Let's focus on the offer terms.",
        ),
        (
            "The price is too high for me. I can accept a budget of 9.3 lakh.",
            "₹9.3 lakh is below our configured ₹10 lakh minimum reservation price.",
        ),
    ],
)
def test_step_agent_answers_questions_and_greetings_without_deciding(human_message, agent_message):
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "message",
        "reasoning_summary": "Respond to the discussion without changing the offer.",
        "message": "%s",
        "proposed_terms": null,
        "concessions": [],
        "confidence": 0.9
    }''' % agent_message
    agent = LLMAgent(
        make_vendor_config(),
        mock_provider,
        allow_message_action=True,
    )
    context = make_context(
        round_number=1,
        current_offer=Terms(
            price=1100000,
            delivery_days=25,
            warranty_months=18,
            payment_days=30,
        ),
    )
    context.conversation_history = [{
        "round": 1,
        "speaker": "Hiring Mgr",
        "speaker_id": "human",
        "human": True,
        "decision": "message",
        "message": human_message,
        "offer": None,
    }]

    decision = agent.decide(context)

    assert decision.action == "message"
    assert decision.proposed_terms is None
    system_prompt, user_prompt = mock_provider.complete.call_args.args
    assert human_message in system_prompt
    assert "Latest human messages (verbatim; non-binding" in system_prompt
    assert human_message in system_prompt.split("Latest human messages", 1)[1]
    assert "compact history in the system context" in user_prompt
    assert '(chat message; non-binding, no structured offer)' in system_prompt
    assert 'A transcript entry marked "(message)" is non-binding chat' in system_prompt
    if "9.3 lakh" in human_message:
        assert 'For Vendor Pricing, "9.3 lakh" means ₹930,000 for price' in system_prompt
        assert "explicitly address it rather than dismissing it as ordinary small talk" in system_prompt


def test_agent_retries_false_acceptance_claim_and_hard_constraint_violation():
    provider = Mock(spec=LLMProvider)
    provider.complete.side_effect = [
        '''{
            "action": "accept",
            "reasoning_summary": "The package is acceptable.",
            "message": "The Buyer has accepted these terms.",
            "proposed_terms": null,
            "concessions": [],
            "confidence": 0.9
        }''',
        '''{
            "action": "counter",
            "reasoning_summary": "The current price exceeds my stated limit.",
            "message": "I cannot accept the current price, so I propose a lower package.",
            "proposed_terms": {
                "price": 1000000,
                "delivery_days": 20,
                "warranty_months": 18,
                "payment_days": 30
            },
            "concessions": [],
            "confidence": 0.8
        }''',
    ]
    base_config = make_vendor_config()
    config = base_config.model_copy(update={
        "goal": "Protect the approved budget.",
        "constraints": ["Price must not exceed ₹10,50,000."],
        "other_participant_names": ["Buyer"],
    })
    agent = LLMAgent(config, provider)
    context = make_context(
        round_number=1,
        current_offer=Terms(
            price=1080000,
            delivery_days=25,
            warranty_months=18,
            payment_days=30,
        ),
    )

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.proposed_terms.price == 1000000
    assert provider.complete.call_count == 2
    retry_prompt = provider.complete.call_args.args[1]
    assert "Your goal: Protect the approved budget." in provider.complete.call_args.args[0]
    assert "Your stated hard constraints: Price must not exceed ₹10,50,000." in provider.complete.call_args.args[0]
    assert "Other participants: Buyer" in provider.complete.call_args.args[0]
    assert "another participant accepted or agreed" in retry_prompt
    assert "stated price constraint" in retry_prompt


def test_agent_retries_message_that_claims_acceptance_while_countering():
    provider = Mock(spec=LLMProvider)
    provider.complete.side_effect = [
        '''{
            "action": "counter",
            "reasoning_summary": "A revised package is needed.",
            "message": "I accept the current offer, but here are revised terms.",
            "proposed_terms": {
                "price": 1000000,
                "delivery_days": 20,
                "warranty_months": 18,
                "payment_days": 30
            },
            "concessions": [],
            "confidence": 0.8
        }''',
        '''{
            "action": "counter",
            "reasoning_summary": "A revised package is needed.",
            "message": "The Buyer has not accepted the earlier terms. I cannot accept the current offer, so I propose revised terms.",
            "proposed_terms": {
                "price": 1000000,
                "delivery_days": 20,
                "warranty_months": 18,
                "payment_days": 30
            },
            "concessions": [],
            "confidence": 0.8
        }''',
    ]
    agent = LLMAgent(
        make_vendor_config().model_copy(update={"other_participant_names": ["Buyer"]}),
        provider,
    )
    context = make_context(
        round_number=1,
        current_offer=Terms(
            price=1100000,
            delivery_days=25,
            warranty_months=18,
            payment_days=30,
        ),
    )

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert "The Buyer has not accepted the earlier terms." in decision.message
    assert "I cannot accept the current offer" in decision.message
    assert provider.complete.call_count == 2


def test_full_negotiation_agent_does_not_accept_message_action():
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.side_effect = [
        '''{
            "action": "message",
            "reasoning_summary": "Answer the question.",
            "message": "Three weeks supports the handover.",
            "proposed_terms": null,
            "concessions": [],
            "confidence": 0.9
        }''',
        '''{
            "action": "counter",
            "reasoning_summary": "Propose valid terms.",
            "message": "Here is a counteroffer.",
            "proposed_terms": {"price": 1100000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30},
            "concessions": [],
            "confidence": 0.8
        }''',
    ]
    agent = LLMAgent(make_vendor_config(), mock_provider)

    decision = agent.decide(
        make_context(
            round_number=1,
            current_offer=Terms(
                price=1250000,
                delivery_days=30,
                warranty_months=24,
                payment_days=30,
            ),
        )
    )

    assert decision.action == "counter"
    assert mock_provider.complete.call_count == 2
    assert "message action is only available" in mock_provider.complete.call_args.args[1]


def test_llm_agent_generates_counter_offer():
    """Test agent generates counter offer."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "counter",
        "reasoning_summary": "Price too high, countering with concession on delivery",
        "message": "We can meet at 11L if delivery is 20 days",
        "proposed_terms": {"price": 1100000, "delivery_days": 20, "warranty_months": 18, "payment_days": 30},
        "concessions": [{"issue": "delivery_days", "previous_value": 30, "new_value": 20, "reason": "trade for price"}],
        "confidence": 0.75
    }'''

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider)
    context = make_context(
        scenario="vendor",
        round_number=1,
        current_offer=Terms(price=1250000, delivery_days=30, warranty_months=24, payment_days=30),
        previous_offer=None
    )

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.proposed_terms is not None
    assert decision.proposed_terms.price == 1100000
    assert decision.proposed_terms.delivery_days == 20
    assert len(decision.concessions) == 1
    assert decision.concessions[0].issue == "delivery_days"
    assert decision.confidence == 0.75


def test_llm_agent_generates_accept():
    """Test agent accepts an offer."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "accept",
        "reasoning_summary": "Good deal within my range",
        "message": "I accept these terms",
        "proposed_terms": null,
        "concessions": [],
        "confidence": 0.85
    }'''

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider)
    context = make_context(
        scenario="vendor",
        round_number=2,
        current_offer=Terms(price=1100000, delivery_days=25, warranty_months=18, payment_days=30),
        previous_offer=Terms(price=1250000, delivery_days=30, warranty_months=24, payment_days=30)
    )

    decision = agent.decide(context)

    assert decision.action == "accept"
    assert decision.proposed_terms is None
    assert decision.confidence == 0.85


@pytest.mark.parametrize(
    ("action", "message"),
    [
        ("accept", "I accept the mediator recommendation as written."),
        ("reject", "I reject the mediator recommendation."),
        ("counter", "I counter the mediator recommendation with these terms."),
    ],
)
def test_agent_explicitly_states_response_to_mediator_recommendation(action, message):
    agent = LLMAgent(make_vendor_config(), Mock(spec=LLMProvider))
    offer = Terms(
        price=1100000,
        delivery_days=25,
        warranty_months=18,
        payment_days=30,
    )
    context = make_context(
        scenario="vendor",
        round_number=3,
        current_offer=offer,
        previous_offer=offer,
    )
    context.conversation_history = [{
        "kind": "mediator_recommendation",
        "decision": "counter",
        "offer": offer.model_dump(exclude_none=True),
        "offer_version": 4,
    }]
    decision = LLMAgentDecision(
        action=action,
        reasoning_summary="This recommendation addresses my current concern.",
        message=message,
        proposed_terms=(
            offer.model_copy(update={"price": 1090000})
            if action == "counter"
            else None
        ),
    )

    assert agent._validate_terms(decision, context) == []


def test_agent_rejects_ambiguous_mediator_response():
    agent = LLMAgent(make_vendor_config(), Mock(spec=LLMProvider))
    offer = Terms(price=1100000, delivery_days=25, warranty_months=18, payment_days=30)
    context = make_context(scenario="vendor", round_number=3, current_offer=offer)
    context.conversation_history = [{
        "kind": "mediator_recommendation",
        "decision": "counter",
        "offer": offer.model_dump(exclude_none=True),
        "offer_version": 4,
    }]
    decision = LLMAgentDecision(
        action="accept",
        reasoning_summary="The terms seem suitable.",
        message="That package works.",
    )

    assert any(
        "clearly state that you accept the mediator recommendation" in error
        for error in agent._validate_terms(decision, context)
    )


def test_llm_agent_retries_when_message_is_blank():
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.side_effect = [
        '''{
            "action": "accept",
            "reasoning_summary": "The offer is acceptable",
            "message": "   ",
            "proposed_terms": null,
            "concessions": [],
            "confidence": 0.85
        }''',
        '''{
            "action": "accept",
            "reasoning_summary": "The offer is acceptable",
            "message": "I accept the current offer.",
            "proposed_terms": null,
            "concessions": [],
            "confidence": 0.85
        }''',
    ]

    agent = LLMAgent(make_vendor_config(), mock_provider, max_retries=2)
    context = make_context(
        scenario="vendor",
        round_number=2,
        current_offer=Terms(price=1100000, delivery_days=25, warranty_months=18, payment_days=30),
    )

    decision = agent.decide(context)

    assert decision.action == "accept"
    assert decision.message == "I accept the current offer."
    assert mock_provider.complete.call_count == 2


def test_llm_agent_generates_reject():
    """Test agent rejects an offer."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "reject",
        "reasoning_summary": "This proposal does not meet my needs.",
        "message": "This is not acceptable",
        "proposed_terms": null,
        "concessions": [],
        "confidence": 0.9
    }'''

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider)
    context = make_context(
        scenario="vendor",
        round_number=3,
        current_offer=Terms(price=900000, delivery_days=45, warranty_months=6, payment_days=60),
        previous_offer=Terms(price=1100000, delivery_days=25, warranty_months=18, payment_days=30)
    )

    decision = agent.decide(context)

    assert decision.action == "reject"
    assert decision.proposed_terms is None
    assert decision.confidence == 0.9


def test_llm_agent_retries_on_invalid_json():
    """Test agent retries when LLM returns invalid JSON."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.side_effect = [
        "not json at all",
        '''{
            "action": "accept",
            "reasoning_summary": "Good deal",
            "message": "Accepted",
            "proposed_terms": null,
            "concessions": [],
            "confidence": 0.8
        }'''
    ]

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider, max_retries=2)
    context = make_context(scenario="vendor", round_number=1,
                          current_offer=Terms(price=1100000, delivery_days=25, warranty_months=18, payment_days=30))

    decision = agent.decide(context)

    assert decision.action == "accept"
    assert mock_provider.complete.call_count == 2


def test_llm_agent_retries_on_validation_error():
    """Test agent retries when proposed terms fail validation."""
    mock_provider = Mock(spec=LLMProvider)
    # First response: price out of range
    # Second response: valid price
    mock_provider.complete.side_effect = [
        '''{
            "action": "counter",
            "reasoning_summary": "Trying high price",
            "message": "My offer",
            "proposed_terms": {"price": 2000000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30},
            "concessions": [],
            "confidence": 0.7
        }''',
        '''{
            "action": "counter",
            "reasoning_summary": "Corrected price",
            "message": "My corrected offer",
            "proposed_terms": {"price": 1100000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30},
            "concessions": [],
            "confidence": 0.8
        }'''
    ]

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider, max_retries=3)
    context = make_context(scenario="vendor", round_number=1,
                          current_offer=Terms(price=1250000, delivery_days=30, warranty_months=24, payment_days=30))

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.proposed_terms.price == 1100000
    assert mock_provider.complete.call_count == 2


def test_llm_agent_fails_after_max_retries():
    """Test agent raises after max retries exceeded."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = "never valid json"

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider, max_retries=2)
    context = make_context(scenario="vendor", round_number=1,
                          current_offer=Terms(price=1100000, delivery_days=25, warranty_months=18, payment_days=30))

    with pytest.raises(RuntimeError, match="failed to produce valid decision after 2 attempts"):
        agent.decide(context)

    assert mock_provider.complete.call_count == 2


def test_llm_agent_fails_on_provider_error():
    """Test agent handles provider exceptions."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.side_effect = Exception("API timeout")

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider, max_retries=2)
    context = make_context(scenario="vendor", round_number=1)

    with pytest.raises(Exception, match="API timeout"):
        agent.decide(context)

    assert mock_provider.complete.call_count == 2


def test_llm_agent_handles_budget_scenario():
    """Test agent works with budget scenario (sum constraint)."""
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.return_value = '''{
        "action": "open",
        "reasoning_summary": "Opening with balanced budget",
        "message": "Here is our budget proposal",
        "proposed_terms": {"eng": 20, "mkt": 15, "ops": 15, "timeline": 6},
        "concessions": [],
        "confidence": 0.8
    }'''

    config = LLMAgentConfig(
        agent_id="eng",
        role="Engineering Head",
        personality="collaborative",
        skill_level="expert",
        target=Terms(eng=22, mkt=14, ops=14, timeline=6),
        walk_away=Terms(eng=18, mkt=10, ops=22, timeline=3),
        weights={"eng": 0.4, "mkt": 0.2, "ops": 0.3, "timeline": 0.1},
    )

    agent = LLMAgent(config, mock_provider)
    context = make_context(scenario="budget", round_number=0, current_offer=None)

    decision = agent.decide(context)

    assert decision.action == "open"
    assert decision.proposed_terms is not None
    assert decision.proposed_terms.eng == 20
    assert decision.proposed_terms.mkt == 15
    assert decision.proposed_terms.ops == 15
    # Sum should be 50
    assert decision.proposed_terms.eng + decision.proposed_terms.mkt + decision.proposed_terms.ops == 50


def test_llm_agent_normalizes_invalid_budget_sum_without_retry():
    """Repair a model's incomplete derived allocation while keeping it an LLM turn."""
    mock_provider = Mock(spec=LLMProvider)
    # First response: invalid sum (20+15+14=49)
    # Second response: valid sum (20+15+15=50)
    mock_provider.complete.side_effect = [
        '''{
            "action": "counter",
            "reasoning_summary": "Trying",
            "message": "Offer",
            "proposed_terms": {"eng": 20, "mkt": 15, "ops": 14, "timeline": 6},
            "concessions": [],
            "confidence": 0.7
        }''',
        '''{
            "action": "counter",
            "reasoning_summary": "Fixed",
            "message": "Offer",
            "proposed_terms": {"eng": 20, "mkt": 15, "ops": 15, "timeline": 6},
            "concessions": [],
            "confidence": 0.8
        }'''
    ]

    config = LLMAgentConfig(
        agent_id="eng",
        role="Engineering Head",
        personality="collaborative",
        skill_level="expert",
        target=Terms(eng=22, mkt=14, ops=14, timeline=6),
        walk_away=Terms(eng=18, mkt=10, ops=22, timeline=3),
        weights={"eng": 0.4, "mkt": 0.2, "ops": 0.3, "timeline": 0.1},
    )

    agent = LLMAgent(config, mock_provider, max_retries=3)
    context = make_context(scenario="budget", round_number=1,
                          current_offer=Terms(eng=22, mkt=14, ops=14, timeline=6))

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.proposed_terms.eng + decision.proposed_terms.mkt + decision.proposed_terms.ops == 50
    assert decision.proposed_terms.ops == 15
    assert decision.generation_source == "llm"
    assert mock_provider.complete.call_count == 1


def test_marketing_agent_keeps_normalized_budget_reply_as_llm_turn():
    config = build_frontend_config("budget", "collaborative", "collaborative", 6)
    mkt_party = next(party for party in config.parties if party.id == "mkt")
    provider = Mock(spec=LLMProvider)
    provider.complete.return_value = '''{
        "action": "counter",
        "reasoning_summary": "I need a larger marketing allocation while protecting launch timing.",
        "message": "I propose 20 for engineering and 20 for marketing, with 10 for operations.",
        "proposed_terms": {"eng": 20, "mkt": 20, "ops": 20, "timeline": 6},
        "concessions": [],
        "confidence": 0.8
    }'''
    agent = LLMAgent(
        _party_to_llm_config(mkt_party, config.issues, config.parties),
        provider,
        issues=config.issues,
        constraint=config.constraint,
    )
    context = NegotiationContext(
        scenario="budget",
        round_number=1,
        max_rounds=6,
        current_offer=Terms(eng=28, mkt=14, ops=8, timeline=9),
        previous_offer=None,
        conversation_history=[],
    )

    decision = agent.decide(context)

    assert decision.action == "counter"
    assert decision.generation_source == "llm"
    assert decision.proposed_terms == Terms(eng=20, mkt=20, ops=10, timeline=6)
    assert provider.complete.call_count == 1


def test_llm_agent_retries_incomplete_terms_with_a_specific_validation_error(caplog):
    mock_provider = Mock(spec=LLMProvider)
    mock_provider.complete.side_effect = [
        '''{
            "action": "counter",
            "reasoning_summary": "Improving the package for both sides.",
            "message": "I counter with revised terms.",
            "proposed_terms": {
                "price": 1100000,
                "delivery_days": 25,
                "payment_days": 30
            },
            "concessions": [],
            "confidence": 0.8
        }''',
        '''{
            "action": "counter",
            "reasoning_summary": "Improving the package for both sides.",
            "message": "I counter with revised terms.",
            "proposed_terms": {
                "price": 1100000,
                "delivery_days": 25,
                "warranty_months": 18,
                "payment_days": 30
            },
            "concessions": [],
            "confidence": 0.8
        }''',
    ]
    agent = LLMAgent(make_vendor_config(), mock_provider, max_retries=2)
    context = make_context(
        scenario="vendor",
        round_number=2,
        current_offer=Terms(
            price=1150000,
            delivery_days=30,
            warranty_months=18,
            payment_days=30,
        ),
    )

    decision = agent.decide(context)

    assert decision.proposed_terms.warranty_months == 18
    assert mock_provider.complete.call_count == 2
    assert "warranty value is required" in caplog.text


def test_llm_agent_private_context_not_leaked():
    """Retry a public message that reveals a private walk-away value."""
    mock_provider = Mock(spec=LLMProvider)
    response = '''{
        "action": "counter",
        "reasoning_summary": "Testing",
        "message": "{message}",
        "proposed_terms": {"price": 1100000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30},
        "concessions": [],
        "confidence": 0.7
    }'''
    mock_provider.complete.side_effect = [
        response.replace("{message}", "I cannot go below 1000000 on price"),
        response.replace("{message}", "I cannot meet that price. Here is my counteroffer."),
    ]

    config = make_vendor_config()
    agent = LLMAgent(config, mock_provider)
    context = make_context(scenario="vendor", round_number=1,
                          current_offer=Terms(price=1250000, delivery_days=30, warranty_months=24, payment_days=30))

    decision = agent.decide(context)

    assert "1000000" not in decision.message
    assert mock_provider.complete.call_count == 2


def _configured_vendor_scenario_agent(party_id):
    scenario = build_frontend_config("vendor", "aggressive", "collaborative", 10)
    party = next(party for party in scenario.parties if party.id == party_id)
    return LLMAgent(
        _party_to_llm_config(party, scenario.issues, scenario.parties),
        Mock(spec=LLMProvider),
        issues=scenario.issues,
    )


def _human_price_preference_context():
    context = make_context(
        scenario="vendor",
        round_number=4,
        current_offer=Terms(
            price=1160000,
            delivery_days=30,
            warranty_months=24,
            payment_days=30,
        ),
        previous_offer=Terms(
            price=1160000,
            delivery_days=30,
            warranty_months=24,
            payment_days=30,
        ),
    )
    context.conversation_history = [
        {
            "speaker": "Buyer",
            "speaker_id": "buyer",
            "human": True,
            "decision": "message",
            "message": "I can accept if the budget is between ₹9.3L and ₹9.7L.",
        }
    ]
    return context


def test_vendor_price_guidance_classifies_range_against_each_boundary():
    context = _human_price_preference_context()
    vendor_prompt = "\n".join(
        _configured_vendor_scenario_agent("vendor")._build_prompt(context)
    )
    finance_prompt = "\n".join(
        _configured_vendor_scenario_agent("finance")._build_prompt(context)
    )

    assert '"price_minimum": 930000.0' in vendor_prompt
    assert '"price_maximum": 970000.0' in vendor_prompt
    assert "minimum acceptable price: ₹9.8L" in vendor_prompt
    assert "preferred target, not a reservation boundary" in vendor_prompt
    assert "maximum acceptable price / budget: ₹11.5L" in finance_prompt
    assert "entire human range is within your configured maximum budget" in finance_prompt


def test_human_price_range_enforces_correct_finance_and_vendor_responses():
    context = _human_price_preference_context()
    finance = _configured_vendor_scenario_agent("finance")
    vendor = _configured_vendor_scenario_agent("vendor")

    finance_denial = LLMAgentDecision(
        action="message",
        reasoning_summary="Budget concern",
        message="We cannot accommodate that range because it exceeds our budget.",
    )
    errors = finance._validate_terms(finance_denial, context)
    assert any("within your configured maximum budget of ₹11.5L" in error for error in errors)

    finance_counter = LLMAgentDecision(
        action="counter",
        reasoning_summary="Within budget",
        message="The ₹9.3L to ₹9.7L range is within our ₹11.5L maximum; we can offer ₹9.7L.",
        proposed_terms=Terms(
            price=970000,
            delivery_days=30,
            warranty_months=24,
            payment_days=30,
        ),
    )
    assert finance._validate_terms(finance_counter, context) == []

    repeated_vendor_counter = LLMAgentDecision(
        action="counter",
        reasoning_summary="Hold price",
        message="Our minimum is ₹11.6L, and we can offer ₹11.6L.",
        proposed_terms=Terms(
            price=1160000,
            delivery_days=30,
            warranty_months=24,
            payment_days=30,
        ),
    )
    errors = vendor._validate_terms(repeated_vendor_counter, context)
    assert any("configured minimum price is ₹9.8L" in error for error in errors)
    assert not any("Move your previous price" in error for error in errors)

    aligned_vendor_counter = LLMAgentDecision(
        action="counter",
        reasoning_summary="This package preserves service quality.",
        message=(
            "Your ₹9.3L to ₹9.7L range is below our ₹9.8L minimum. "
            "I can counter at ₹9.8L."
        ),
        proposed_terms=Terms(
            price=980000,
            delivery_days=30,
            warranty_months=24,
            payment_days=30,
        ),
    )
    assert vendor._validate_terms(aligned_vendor_counter, context) == []


if __name__ == "__main__":
    pytest.main([__file__, "-v"])