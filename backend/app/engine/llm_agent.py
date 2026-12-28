"""LLM Agent - Core LLM Decision Making for Negotiation.

Each agent maintains private context and makes decisions via LLM calls.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Optional, List, Dict, Any

from app.engine.evaluation import first_issue_beyond_batna
from app.engine.currency import normalize_inr_message
from app.engine.constraint_validation import stated_constraint_errors
from app.engine.llm_provider import LLMProvider
from llm_wording_engine.llm_client import set_call_context, reset_call_context
from app.engine.validation import normalize_budget_terms, validate_terms
from app.schemas.llm_negotiation import LLMAgentConfig, LLMAgentDecision, Concession
from app.models import (
    AgentProfile,
    IssueTermField,
    NegotiationContext,
    NegotiationIssue,
    SCENARIO_ISSUES,
    SumConstraint,
    Terms,
)

logger = logging.getLogger(__name__)

_ACCEPTANCE_CLAIM_VERB = (
    r"(?:accept(?:s|ed|ing)?|agree(?:s|d|ing)?|approve(?:s|d|ing)?|"
    r"confirm(?:s|ed|ing)?|sign(?:s|ed|ing)?|finaliz(?:e|es|ed|ing)|"
    r"settle(?:s|d|ing))"
)
_ACCEPTANCE_ASSERTION_VERB = (
    r"(?:accept|accepts|accepted|agree|agrees|agreed|approve|approves|approved|"
    r"confirm|confirms|confirmed|"
    r"signed|finalized|settled)"
)
_NEGATION_BEFORE_CLAIM = re.compile(
    r"\b(?:not|never|cannot|can't|won't|wouldn't|isn't|aren't|hasn't|"
    r"haven't|didn't|doesn't|no longer|not yet)\b[^.!?]{0,24}$",
    re.IGNORECASE,
)
_FIRST_PERSON_ACCEPTANCE = re.compile(
    rf"\b(?:i|we)\s+(?:(?:do|can|will|would|have|has|am)\s+)*"
    rf"{_ACCEPTANCE_CLAIM_VERB}\b",
    re.IGNORECASE,
)
_FIRST_PERSON_REJECTION = re.compile(
    r"\b(?:i|we)\s+(?:(?:do|will|would)\s+)?(?:reject|refuse|decline)\b"
    r"|\b(?:i|we)\s+(?:do\s+not|don't|cannot|can't|will\s+not|won't|wouldn't)"
    r"\s+(?:accept|agree|approve)\b",
    re.IGNORECASE,
)
_LAKH_PRICE_AMOUNT = re.compile(
    r"(?<![\w.])(?:₹\s*)?(\d[\d,]*(?:\.\d+)?)\s*(?:lakhs?|lacs?|l)\b",
    re.IGNORECASE,
)
_RUPEE_PRICE_AMOUNT = re.compile(
    r"₹\s*(\d[\d,]*(?:\.\d+)?)\b(?!\s*(?:lakhs?|lacs?|l)\b)",
    re.IGNORECASE,
)
_PRICE_RANGE_CONNECTOR = re.compile(r"\b(?:to|through|and)\b|[-–—]", re.IGNORECASE)
_FINANCE_BUDGET_DENIAL = re.compile(
    r"\b(?:cannot|can't|unable to|not able to|won't)\b[^.!?]{0,100}"
    r"\b(?:accommodate|meet|support|fit)\b[^.!?]{0,100}"
    r"\b(?:budget|maximum|cap|ceiling|limit)\b"
    r"|\b(?:exceeds?|above|over|beyond|outside|too high for)\b[^.!?]{0,60}"
    r"\b(?:budget|maximum|cap|ceiling|limit)\b"
    r"|\b(?:budget|maximum|cap|ceiling|limit)\b[^.!?]{0,60}"
    r"\b(?:exceeds?|above|over|beyond|outside|cannot|can't|won't|doesn't allow)\b",
    re.IGNORECASE,
)
def _price_amount_matches(message: str) -> list[tuple[int, int, float]]:
    matches = [
        (
            match.start(),
            match.end(),
            round(float(match.group(1).replace(",", "")) * 100000, 2),
        )
        for match in _LAKH_PRICE_AMOUNT.finditer(message)
    ]
    matches.extend(
        (match.start(), match.end(), amount)
        for match in _RUPEE_PRICE_AMOUNT.finditer(message)
        if (amount := float(match.group(1).replace(",", ""))) >= 10000
    )
    return sorted(matches)


def _price_amounts_in_message(message: str) -> set[float]:
    return {amount for _, _, amount in _price_amount_matches(message)}


def _latest_human_price_preference(context: NegotiationContext) -> Optional[Dict[str, Any]]:
    """Extract the latest explicit lakh/INR price statement from human chat."""
    if context.scenario != "vendor":
        return None

    for entry in reversed(context.conversation_history):
        if entry.get("human") is not True or entry.get("decision") != "message":
            continue
        message = str(entry.get("message", ""))
        amount_matches = _price_amount_matches(message)
        amounts = sorted({amount for _, _, amount in amount_matches})
        if not amounts:
            continue
        explicit_range = any(
            _PRICE_RANGE_CONNECTOR.search(message[left[1]:right[0]])
            for left, right in zip(amount_matches, amount_matches[1:])
        )
        if len(amounts) > 1 and explicit_range:
            minimum, maximum = amounts[0], amounts[-1]
        else:
            minimum = maximum = amounts[-1]
        return {
            "speaker": entry.get("speaker", "Human"),
            "speaker_id": entry.get("speaker_id"),
            "message": message,
            "price_minimum": minimum,
            "price_maximum": maximum,
        }
    return None


def _format_lakh_price(value: float) -> str:
    return f"₹{value / 100000:g}L"


def _decision_message_errors(
    decision: LLMAgentDecision,
    role: str,
    other_participant_names: List[str],
) -> List[str]:
    """Reject message text that contradicts the action or speaks for another party."""
    errors = []

    subjects = [
        r"everyone",
        r"all\s+(?:the\s+)?parties",
        r"both\s+(?:the\s+)?parties",
        r"both\s+sides",
        r"the\s+other\s+party",
        r"the\s+opposing\s+party",
        r"the\s+counterparty",
        r"you",
        r"they",
        *(re.escape(name) for name in other_participant_names if name.strip()),
    ]
    for field_name, text in (
        ("Message", decision.message),
        ("Reasoning", decision.reasoning_summary),
    ):
        if decision.action != "accept":
            for match in _FIRST_PERSON_ACCEPTANCE.finditer(text):
                if not _NEGATION_BEFORE_CLAIM.search(text[max(0, match.start() - 30):match.start()]):
                    errors.append(
                        f"{role} {field_name.lower()} conflicts with action '{decision.action}': "
                        "do not claim your own acceptance."
                    )
                    break
        elif _FIRST_PERSON_REJECTION.search(text):
            errors.append(
                f"{role} {field_name.lower()} conflicts with action 'accept': "
                "do not say you reject or cannot accept."
            )

        for subject in subjects:
            prefix = rf"\b(?:the\s+)?{subject}\b"
            assertion = re.compile(
                rf"{prefix}(?:\s+(?:has|have|had|is|are|was|were|already|also|now|just|finally)){{0,2}}"
                rf"\s+{_ACCEPTANCE_ASSERTION_VERB}\b",
                re.IGNORECASE,
            )
            reverse_assertion = re.compile(
                rf"\b{_ACCEPTANCE_ASSERTION_VERB}\b[^.!?]{{0,35}}\bby\s+(?:the\s+)?{subject}\b",
                re.IGNORECASE,
            )
            claimed = False
            for pattern in (assertion, reverse_assertion):
                for match in pattern.finditer(text):
                    verb = re.search(_ACCEPTANCE_ASSERTION_VERB, match.group(0), re.IGNORECASE)
                    if verb is None:
                        continue
                    verb_start = match.start() + verb.start()
                    if not _NEGATION_BEFORE_CLAIM.search(
                        text[max(0, verb_start - 30):verb_start]
                    ):
                        claimed = True
                        break
                if claimed:
                    break
            if claimed:
                errors.append(
                    f"{role} {field_name.lower()} claims another participant accepted or agreed; "
                    "report only your own decision."
                )
                break

    return errors


SYSTEM_PROMPT_TEMPLATE = """You are a {personality} negotiator acting as {role}.
Your skill level: {skill_level}.

YOUR PRIVATE NEGOTIATION PROFILE (NEVER SHARE THIS):
- Your goal: {goal_summary}
- Your stated hard constraints: {hard_constraints}
- Ideal target for each issue: {target_summary}
- Walk-away limits (BATNA): {walk_away_summary}
- Issue importance weights: {weights_summary}
- Private objectives: {private_objectives}
- Negotiation priorities: {priorities}
- Risk tolerance: {risk_tolerance}/1.0
- Communication style: {communication_style}

Goals and ideal targets are preferences, not hard limits. Reservation values are your numeric
walk-away boundaries; stated hard constraints are separate and mandatory. Do not describe a
goal or target as an absolute minimum or maximum unless it is also a reservation boundary or
an explicit hard constraint.

SCENARIO: {scenario}
ISSUES: {issues_description}
CURRENCY: {currency}

CURRENCY FORMATTING RULES:
- All monetary values in the Vendor Pricing, Job Offer, and Budget Allocation scenarios are in INR.
- Use the ₹ symbol for monetary values and never use $, €, £, ¥, or another currency symbol.
- Interpret natural-language amounts using the canonical unit of the relevant issue. For Vendor Pricing, "9.3 lakh" means ₹930,000 for price; for Budget Allocation, where issue values are already in lakhs, it means 9.3.
- Normalize amounts only for internal comparisons and proposed_terms. Preserve a speaker's wording when quoting them, and never change the current offer because of a chat message.
- Include ₹ in monetary amounts mentioned in your message.

CURRENT NEGOTIATION STATE:
- Round: {round_number} of {max_rounds}
- Other participants: {other_participant_names}
- Current offer on table: {current_offer}
- Your previous offer: {previous_offer}
- Opening offer requirement: {opening_offer_requirement}
- Conversation history: {history_summary}

The current offer on the table is authoritative and supersedes every earlier offer in the history.
Never respond to, accept, or describe an earlier offer as though it were current.
When proposing structured terms, make your message accurately describe those exact terms.
A proposal is not an acceptance: every required party, including the proposer, must explicitly accept the exact current offer before the negotiation is a deal.
Use "accept" only for the exact current offer shown above. If you want different terms, use "counter" with those terms instead; never describe a counteroffer as acceptance.
Only state your own decision. Never state or imply that another participant has accepted, agreed to, or approved terms; an acceptance must be recorded as that participant's own explicit action.
Your message must agree with your structured action: do not say you accept or agree when your action is counter, reject, open, or message, and do not say you reject or cannot accept when your action is accept.
A chat message is not a structured offer and does not change the current offer. However, chat may state a real budget, limit, willingness, objection, or condition; interpret it and explicitly address it rather than dismissing it as ordinary small talk.
If the latest chat is unrelated to the negotiation, respond politely and redirect the discussion with the "message" action and null proposed_terms; do not counteroffer or alter negotiation terms.
If a speaker states a numeric budget or limit, acknowledge that exact amount (or its correct canonical equivalent) in your response. If it is outside your acceptable range, say you cannot meet it and explain why without revealing private limits. Do not claim to accept it unless the decision and terms actually accept it.
Do not call a chat message an offer, counteroffer, or revised terms unless it was submitted as a structured open/counter offer.

DECISION REQUIRED: Choose ONE action:
- "open": Make the opening offer (only if no current offer)
- "counter": Propose a counteroffer with new terms
- "accept": Accept the current offer exactly as-is
- "reject": Reject the current offer and walk away
{message_action_rule}

RESPOND WITH VALID JSON ONLY matching this schema:
{{
  "action": "{action_options}",
  "reasoning_summary": "Brief strategic explanation (max 500 chars)",
  "message": "Non-empty natural language message to other parties (max 1000 chars)",
  "proposed_terms": {{"price": 1200000, "delivery_days": 30, ...}} or null,
  "concessions": [{{"issue": "...", "previous_value": ..., "new_value": ..., "reason": "..."}}],
  "confidence": 0.0-1.0
}}

CONSTRAINTS:
- proposed_terms MUST contain valid values within issue ranges
- message MUST contain a non-empty user-facing response; never return an empty or whitespace-only message
- accept MUST NOT include proposed_terms
- reject MUST NOT include proposed_terms
- counter MUST include valid proposed_terms
- open MUST include valid proposed_terms
- NEVER reveal your walk-away limits or private objectives in the message{budget_rule}
"""


def _format_terms(terms: Terms, issues: List[NegotiationIssue]) -> str:
    """Format terms for display in prompt."""
    if terms is None:
        return "None"
    parts = []
    for issue in issues:
        field = IssueTermField[issue.id]
        value = getattr(terms, field)
        parts.append(f"{issue.id}={_format_issue_value(issue, value)}")
    return "{" + ", ".join(parts) + "}"


def _format_terms_summary(terms: Terms, issues: List[NegotiationIssue]) -> str:
    """Format terms as human-readable summary."""
    if terms is None:
        return "None"
    parts = []
    for issue in issues:
        field = IssueTermField[issue.id]
        value = getattr(terms, field)
        parts.append(f"{issue.id}: {_format_issue_value(issue, value)}")
    return "; ".join(parts)


def _format_history(history: List[Dict[str, Any]], max_entries: int = 8) -> str:
    """Format conversation history for prompt."""
    if not history:
        return "No previous messages."

    entries = history[-max_entries:]
    lines = []
    for entry in entries:
        speaker = entry.get("speaker", "Unknown")
        message = entry.get("message", "")
        decision = entry.get("decision", "")
        offer = entry.get("offer")
        round_num = entry.get("round", "?")

        if decision == "message":
            lines.append(
                f"[Round {round_num}] {speaker} (chat message; non-binding, no structured offer): {message}"
            )
        elif decision in ("open", "counter") and offer:
            lines.append(f"[Round {round_num}] {speaker} ({decision}): {message} | Offer: {offer}")
        else:
            lines.append(f"[Round {round_num}] {speaker} ({decision}): {message}")

    return "\n".join(lines)


def _get_issues_for_scenario(scenario: str) -> List[NegotiationIssue]:
    """Get issue definitions for a scenario."""
    issue_ids = SCENARIO_ISSUES.get(scenario, set())
    issues = []
    for issue_id in sorted(issue_ids):
        # Use default ranges - in practice these come from config
        defaults = {
            "price": (900000, 1300000, 10000),
            "delivery": (10, 45, 1),
            "warranty": (6, 36, 6),
            "payment": (0, 60, 15),
            "salary": (12, 24, 0.5),
            "bonus": (0, 3, 0.25),
            "start": (2, 12, 1),
            "remote": (0, 5, 1),
            "eng": (8, 34, 1),
            "mkt": (6, 30, 1),
            "ops": (5, 28, 1),
            "timeline": (3, 9, 1),
        }
        min_val, max_val, step = defaults.get(issue_id, (0, 100, 1))
        issues.append(NegotiationIssue(
            id=issue_id,
            min=min_val,
            max=max_val,
            step=step,
            unit=_issue_unit(issue_id),
        ))
    return issues


def _issue_unit(issue_id: str, configured_unit: str | None = None) -> str | None:
    if configured_unit:
        return configured_unit
    return {
        "price": "INR",
        "salary": "INR lakh/year",
        "bonus": "INR lakh",
        "eng": "INR lakh",
        "mkt": "INR lakh",
        "ops": "INR lakh",
    }.get(issue_id)


def _format_issue_value(issue: NegotiationIssue, value: Any) -> str:
    unit = _issue_unit(issue.id, issue.unit)
    if unit == "INR":
        return f"₹{value:,.0f}"
    if unit == "INR lakh/year":
        return f"₹{value:g} LPA"
    if unit == "INR lakh":
        return f"₹{value:g} lakh"
    return str(value)


def _parse_json_response(response: str) -> Dict[str, Any]:
    """Extract and parse JSON from LLM response, handling fences and prose."""
    if not response or not response.strip():
        raise ValueError("Empty response from LLM")

    # Remove markdown code fences
    text = re.sub(r"```(?:json)?", "", response).strip()

    # Find first JSON object
    start = text.find("{")
    if start < 0:
        raise ValueError("No JSON object found in response")

    depth = 0
    in_string = False
    escape = False

    for i in range(start, len(text)):
        c = text[i]
        if in_string:
            if escape:
                escape = False
            elif c == "\\":
                escape = True
            elif c == '"':
                in_string = False
            continue
        if c == '"':
            in_string = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                json_str = text[start:i+1]
                return json.loads(json_str)

    raise ValueError("Unterminated JSON object in response")


class LLMAgent:
    """LLM-driven negotiation agent with private context and validation retries."""

    def __init__(
        self,
        config: LLMAgentConfig,
        provider: LLMProvider,
        max_retries: int = 3,
        issues: Optional[List[NegotiationIssue]] = None,
        constraint: Optional[SumConstraint] = None,
        currency: str = "INR",
        allow_message_action: bool = False,
        required_opening_offer: Optional[Terms] = None,
    ):
        self.config = config
        self.provider = provider
        self.max_retries = max_retries
        self._total_input_tokens = 0
        self._total_output_tokens = 0
        self.issues = issues
        self.constraint = constraint
        self.currency = currency
        self.allow_message_action = allow_message_action
        self.required_opening_offer = required_opening_offer
        self._agent_profile = AgentProfile(
            id=config.agent_id,
            role=config.role,
            personality=config.personality,
            skill=config.skill_level,
            wants_higher_price=config.role.lower() in ("vendor", "supplier", "seller"),
            target=config.target,
            batna=config.walk_away,
            weights=config.weights,
            goal=config.goal,
            constraints=config.constraints,
        )

    def get_token_usage(self) -> dict:
        """Return accumulated token usage for this agent."""
        return {
            "input": self._total_input_tokens,
            "output": self._total_output_tokens,
        }

    def _resolve_issues(self, scenario: str) -> List[NegotiationIssue]:
        return self.issues if self.issues is not None else _get_issues_for_scenario(scenario)

    def _build_prompt(self, context: NegotiationContext) -> tuple[str, str]:
        """Build system and user prompts with all negotiation context."""
        issues = self._resolve_issues(context.scenario)

        # Format target summary
        target_summary = _format_terms_summary(self.config.target, issues)
        walk_away_summary = _format_terms_summary(self.config.walk_away, issues)

        # Format weights
        weights_parts = []
        for issue in issues:
            w = self.config.weights.get(issue.id, 0.0)
            weights_parts.append(f"{issue.id}: {w:.2f}")
        weights_summary = "; ".join(weights_parts)

        # Format issues description
        issues_desc_parts = []
        for issue in issues:
            field = IssueTermField[issue.id]
            ideal = getattr(self.config.target, field)
            limit = getattr(self.config.walk_away, field)
            issues_desc_parts.append(
                f"{issue.id} ({field}; unit={_issue_unit(issue.id, issue.unit) or 'none'}): "
                f"ideal={_format_issue_value(issue, ideal)}, "
                f"limit={_format_issue_value(issue, limit)}, "
                f"range=[{_format_issue_value(issue, issue.min)}, "
                f"{_format_issue_value(issue, issue.max)}], step={issue.step}"
            )
        issues_description = "\n".join(issues_desc_parts)

        # Current offer
        current_offer_str = _format_terms(context.current_offer, issues) if context.current_offer else "None (opening)"

        # Previous offer
        previous_offer_str = _format_terms(context.previous_offer, issues) if context.previous_offer else "None"

        opening_offer_requirement = (
            f"Use exactly these configured terms and do not change any value: "
            f"{_format_terms(self.required_opening_offer, issues)}"
            if self.required_opening_offer is not None and context.current_offer is None
            else "None"
        )

        # History
        history_summary = _format_history(context.conversation_history)
        recent_chat_messages = [
            {
                "round": entry.get("round"),
                "speaker": entry.get("speaker"),
                "message": entry.get("message", ""),
            }
            for entry in context.conversation_history
            if entry.get("decision") == "message"
        ][-4:]
        recent_chat_summary = json.dumps(recent_chat_messages, ensure_ascii=False) if recent_chat_messages else "[]"
        recent_human_messages = [
            {
                "round": entry.get("round"),
                "speaker": entry.get("speaker"),
                "message": entry.get("message", ""),
            }
            for entry in context.conversation_history
            if entry.get("human") is True and entry.get("decision") == "message"
        ][-4:]
        recent_human_summary = (
            json.dumps(recent_human_messages, ensure_ascii=False)
            if recent_human_messages else "[]"
        )
        latest_human_price = _latest_human_price_preference(context)
        human_price_guidance = "No explicit human price preference is present."
        if latest_human_price is not None:
            target_price = self.config.target.price
            reservation_price = self.config.walk_away.price
            if target_price is None or reservation_price is None:
                raise ValueError("Vendor Pricing agent config must define price target and reservation.")

            human_minimum = latest_human_price["price_minimum"]
            human_maximum = latest_human_price["price_maximum"]
            if target_price > reservation_price:
                own_boundary = reservation_price
                own_limit_type = "minimum acceptable price"
                if human_maximum < own_boundary:
                    comparison = (
                        f"The human's upper bound is {_format_lakh_price(own_boundary - human_maximum)} "
                        f"below your reservation minimum."
                    )
                elif human_minimum >= own_boundary:
                    comparison = "The human's range is at or above your reservation minimum."
                else:
                    comparison = "The human's range crosses your reservation minimum."
                role_guidance = (
                    "Your target/asking price is a preference, not your minimum. "
                    "State your configured reservation minimum accurately; if countering, "
                    "move price toward the human range where feasible and do not propose below it."
                )
            elif target_price < reservation_price:
                own_boundary = reservation_price
                own_limit_type = "maximum acceptable price / budget"
                if human_maximum <= own_boundary:
                    comparison = "The entire human range is within your configured maximum budget."
                elif human_minimum > own_boundary:
                    comparison = "The entire human range exceeds your configured maximum budget."
                else:
                    comparison = "Part of the human range is within your configured maximum budget."
                role_guidance = (
                    "A lower price satisfies a maximum-budget constraint. Never say a price "
                    "below your maximum exceeds your budget. A budget ceiling does not mean "
                    "that lower prices are infeasible, and it does not guarantee another party's acceptance."
                )
            else:
                own_boundary = reservation_price
                own_limit_type = "fixed reservation price"
                comparison = "Compare the human range with this fixed reservation value."
                role_guidance = "Do not describe a fixed reservation value as a maximum budget."

            human_price_guidance = (
                "LATEST HUMAN PRICE PREFERENCE (non-binding; prioritize over older history):\n"
                + json.dumps(latest_human_price, ensure_ascii=False)
                + f"\nYour configured price {own_limit_type}: {_format_lakh_price(own_boundary)}. "
                + comparison
                + f"\nYour configured price target: {_format_lakh_price(target_price)}; "
                + "this is a preferred target, not a reservation boundary.\n"
                + role_guidance
            )
        message_action_rule = ""
        action_options = "open|counter|accept|reject"
        if self.allow_message_action:
            message_action_rule = (
                '- "message": Respond conversationally to the message and address any stated budget, limit, or condition. '
                "Do not accept, reject, or change the current offer; proposed_terms must be null.\n"
                '- A transcript entry marked "(message)" is non-binding chat, not a structured offer, acceptance, or rejection; '
                "its meaning is still relevant context."
            )
            action_options += "|message"

        # Private objectives
        goal_summary = self.config.goal or "Not specified"
        hard_constraints = "; ".join(self.config.constraints) if self.config.constraints else "None stated"
        private_objectives = self.config.private_objectives or "Not specified"
        priorities = ", ".join(self.config.negotiation_priorities) if self.config.negotiation_priorities else "Not specified"
        other_participant_names = (
            ", ".join(self.config.other_participant_names)
            if self.config.other_participant_names
            else "Not specified"
        )

        budget_rule = ""
        if context.scenario == "budget":
            budget_rule = "\n- BUDGET SUM RULE: eng + mkt + ops MUST equal exactly 50 (ops = 50 - eng - mkt, with ops in [5, 28])."

        system_prompt = SYSTEM_PROMPT_TEMPLATE.format(
            personality=self.config.personality,
            role=self.config.role,
            skill_level=self.config.skill_level,
            goal_summary=goal_summary,
            hard_constraints=hard_constraints,
            target_summary=target_summary,
            walk_away_summary=walk_away_summary,
            weights_summary=weights_summary,
            private_objectives=private_objectives,
            priorities=priorities,
            risk_tolerance=self.config.risk_tolerance,
            communication_style=self.config.communication_style,
            scenario=context.scenario,
            issues_description=issues_description,
            currency=self.currency,
            round_number=context.round_number,
            max_rounds=context.max_rounds,
            other_participant_names=other_participant_names,
            current_offer=current_offer_str,
            previous_offer=previous_offer_str,
            opening_offer_requirement=opening_offer_requirement,
            history_summary=history_summary,
            budget_rule=budget_rule,
            message_action_rule=message_action_rule,
            action_options=action_options,
        )

        user_prompt = f"""Current situation:
- Round: {context.round_number} of {context.max_rounds}
- Offer on table: {current_offer_str}
- Your last offer: {previous_offer_str}

        {human_price_guidance}

Recent history:
{history_summary}

Recent chat messages (verbatim; non-binding and not structured offers):
{recent_chat_summary}

Latest human messages (verbatim; non-binding, do not omit their stated objections or preferences):
{recent_human_summary}

Make your decision now. Return ONLY the JSON object."""

        return system_prompt, user_prompt

    def _parse_response(
        self,
        response: str,
        scenario: str = "",
        normalize_budget: bool = False,
    ) -> LLMAgentDecision:
        """Parse JSON response into LLMAgentDecision."""
        data = _parse_json_response(response)

        # Convert concessions to Concession objects
        concessions = []
        for c in data.get("concessions", []) or []:
            if not isinstance(c, dict):
                continue
            try:
                if c.get("previous_value") is None:
                    c = {**c, "previous_value": c.get("new_value", 0)}
                if c.get("new_value") is None:
                    continue
                concessions.append(Concession(**c))
            except Exception:
                continue

        # Handle proposed_terms
        proposed_terms = None
        if data.get("proposed_terms") is not None:
            raw_terms = dict(data["proposed_terms"])
            if normalize_budget and scenario == "budget":
                raw_terms = normalize_budget_terms(
                    raw_terms,
                    issues=self.issues,
                    constraint=self.constraint,
                    agent=self._agent_profile,
                )
            proposed_terms = Terms(**raw_terms)

        return LLMAgentDecision(
            action=data["action"],
            reasoning_summary=normalize_inr_message(
                str(data.get("reasoning_summary") or "")
            )[:500],
            message=normalize_inr_message(str(data.get("message") or ""))[:1000],
            proposed_terms=proposed_terms,
            concessions=concessions,
            confidence=data.get("confidence", 0.5),
        )

    def _validate_terms(self, decision: LLMAgentDecision, context: NegotiationContext) -> List[str]:
        """Validate proposed terms against business rules, sum constraints, and BATNA limits."""
        issues = self._resolve_issues(context.scenario)
        constraint = self.constraint
        if constraint is None and context.scenario == "budget":
            constraint = SumConstraint(type="sum", total=50, derived="ops", of=["eng", "mkt"])

        errors: List[str] = []
        errors.extend(_decision_message_errors(
            decision,
            self.config.role,
            self.config.other_participant_names,
        ))
        if decision.action == "message" and not self.allow_message_action:
            errors.append("message action is only available for single-turn conversation responses")
        if decision.action == "message" and decision.proposed_terms is not None:
            errors.append("message action must not include proposed_terms")

        if decision.proposed_terms is not None:
            errors.extend(validate_terms(decision.proposed_terms, issues, constraint))
            for issue in issues:
                errors.extend(
                    stated_constraint_errors(
                        self.config.constraints,
                        self.config.role,
                        issue.id,
                        getattr(decision.proposed_terms, IssueTermField[issue.id]),
                    )
                )
            if decision.action in ("open", "counter"):
                beyond_idx = first_issue_beyond_batna(self._agent_profile, decision.proposed_terms, issues)
                if beyond_idx is not None:
                    bad_issue = issues[beyond_idx]
                    field = IssueTermField[bad_issue.id]
                    errors.append(
                        f"Proposed {bad_issue.id} ({getattr(decision.proposed_terms, field)}) "
                        f"crosses walk-away limit ({getattr(self.config.walk_away, field)})"
                    )

        if self.required_opening_offer is not None and context.current_offer is None:
            if decision.action != "open":
                errors.append("the configured opener must use the open action")
            elif decision.proposed_terms is None or any(
                getattr(decision.proposed_terms, IssueTermField[issue.id])
                != getattr(self.required_opening_offer, IssueTermField[issue.id])
                for issue in issues
            ):
                errors.append("the opening offer must match the configured terms exactly")

        if decision.action == "accept" and context.current_offer is not None and context.round_number > 0:
            beyond_idx = first_issue_beyond_batna(self._agent_profile, context.current_offer, issues)
            if beyond_idx is not None:
                bad_issue = issues[beyond_idx]
                field = IssueTermField[bad_issue.id]
                errors.append(
                    f"Cannot accept offer: {bad_issue.id} ({getattr(context.current_offer, field)}) "
                    f"crosses walk-away limit ({getattr(self.config.walk_away, field)})"
                )
            for issue in issues:
                errors.extend(
                    stated_constraint_errors(
                        self.config.constraints,
                        self.config.role,
                        issue.id,
                        getattr(context.current_offer, IssueTermField[issue.id]),
                    )
                )

        human_price = _latest_human_price_preference(context)
        if human_price is not None:
            target_price = self.config.target.price
            reservation_price = self.config.walk_away.price
            if target_price is not None and reservation_price is not None:
                human_maximum = human_price["price_maximum"]
                if (
                    self.config.role.casefold() == "finance"
                    and target_price < reservation_price
                    and human_maximum <= reservation_price
                    and _FINANCE_BUDGET_DENIAL.search(decision.message)
                ):
                    errors.append(
                        f"The human's stated price range ends at {_format_lakh_price(human_maximum)}, "
                        f"which is within your configured maximum budget of "
                        f"{_format_lakh_price(reservation_price)}. Do not reject it as exceeding your budget."
                    )

                if (
                    target_price > reservation_price
                    and human_maximum < reservation_price
                ):
                    mentioned_prices = _price_amounts_in_message(decision.message)
                    if reservation_price not in mentioned_prices:
                        errors.append(
                            f"Explicitly explain that your configured minimum price is "
                            f"{_format_lakh_price(reservation_price)}; do not present your "
                            "preferred target as your minimum."
                        )
                    if decision.action in ("open", "counter") and decision.proposed_terms:
                        proposed_price = decision.proposed_terms.price
                        price_issue = next(issue for issue in issues if issue.id == "price")
                        previous_price = (
                            context.previous_offer.price
                            if context.previous_offer is not None
                            else None
                        )
                        if (
                            decision.action == "counter"
                            and previous_price is not None
                            and previous_price > reservation_price
                            and proposed_price is not None
                            and proposed_price > previous_price - price_issue.step + 1e-8
                        ):
                            errors.append(
                                f"The human's latest range is below your "
                                f"{_format_lakh_price(reservation_price)} minimum. "
                                f"Move your previous price of {_format_lakh_price(previous_price)} "
                                f"down by at least one configured price step when countering."
                            )

            if decision.action in ("open", "counter") and decision.proposed_terms:
                proposed_price = decision.proposed_terms.price
                if (
                    proposed_price is not None
                    and proposed_price not in _price_amounts_in_message(decision.message)
                ):
                    errors.append(
                        f"The spoken response must state the structured price "
                        f"{_format_lakh_price(proposed_price)} so it matches the submitted offer."
                    )

        return errors

    def decide(self, context: NegotiationContext) -> LLMAgentDecision:
        """Make a negotiation decision via LLM with validation retries."""
        system_prompt, user_prompt = self._build_prompt(context)

        last_exception = None
        for attempt in range(self.max_retries):
            ctx_token = set_call_context({
                "scenario": context.scenario,
                "round": f"{context.round_number}/{context.max_rounds}",
                "agent": f"{self.config.role} ({self.config.agent_id})",
                "attempt": f"{attempt + 1}/{self.max_retries}",
            })
            try:
                res = self.provider.complete_with_tokens(system_prompt, user_prompt) if hasattr(self.provider, "complete_with_tokens") else None
                if isinstance(res, tuple) and len(res) == 3:
                    raw, input_tokens, output_tokens = res
                    self._total_input_tokens += int(input_tokens or 0)
                    self._total_output_tokens += int(output_tokens or 0)
                else:
                    raw = self.provider.complete(system_prompt, user_prompt)

                is_last_attempt = attempt == self.max_retries - 1
                decision = self._parse_response(
                    raw,
                    scenario=context.scenario,
                    normalize_budget=is_last_attempt,
                )

                errors = self._validate_terms(decision, context)
                if not errors:
                    offer_preview = (
                        decision.proposed_terms.model_dump(exclude_none=True)
                        if decision.proposed_terms is not None
                        else "none"
                    )
                    logger.info(
                        "[AGENT OK] Round=%s/%s Agent=%s (%s) action=%s offer=%s",
                        context.round_number,
                        context.max_rounds,
                        self.config.role,
                        self.config.agent_id,
                        decision.action,
                        offer_preview,
                    )
                    logger.info(f"Agent {self.config.agent_id} decided: {decision.action} (attempt {attempt+1})")
                    return decision

                # Add validation feedback to prompt for retry
                user_prompt += f"\n\nVALIDATION ERRORS (fix these):\n" + "\n".join(errors)
                logger.warning(
                    "[AGENT RETRY] Round=%s/%s Agent=%s (%s) attempt=%d/%d rejected=%s",
                    context.round_number,
                    context.max_rounds,
                    self.config.role,
                    self.config.agent_id,
                    attempt + 1,
                    self.max_retries,
                    errors,
                )
                logger.warning(f"Agent {self.config.agent_id} validation failed (attempt {attempt+1}): {errors}")
                last_exception = ValueError("; ".join(errors))

            except Exception as e:
                last_exception = e
                token_usage = self.provider.get_token_usage() if hasattr(self.provider, "get_token_usage") else None
                if isinstance(token_usage, dict):
                    self._total_input_tokens += int(token_usage.get("input", 0) or 0)
                    self._total_output_tokens += int(token_usage.get("output", 0) or 0)
                user_prompt += f"\n\nVALIDATION ERRORS (fix these):\n{e}"
                logger.warning(
                    "[AGENT ERR] Round=%s/%s Agent=%s (%s) attempt=%d/%d error=%s",
                    context.round_number,
                    context.max_rounds,
                    self.config.role,
                    self.config.agent_id,
                    attempt + 1,
                    self.max_retries,
                    e,
                )
                logger.warning(f"Agent {self.config.agent_id} LLM error (attempt {attempt+1}): {e}")
            finally:
                reset_call_context(ctx_token)

        # If we exhausted all retries
        raise RuntimeError(
            f"Agent {self.config.agent_id} failed to produce valid decision after {self.max_retries} attempts: {last_exception}"
        )


__all__ = ["LLMAgent"]