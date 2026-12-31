"""LLM Agent - Core LLM Decision Making for Negotiation.

Each agent maintains private context and makes decisions via LLM calls.
"""

from __future__ import annotations

import json
import logging
import re
import time
from typing import Callable, Optional, List, Dict, Any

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
_PRIVATE_REASONING_DETAIL = re.compile(
    r"[\d₹$€£¥]|\b(?:batna|walk[\s-]?away|reserve|reservation|reserved|lakh|crore|lpa|"
    r"rupees?|inr|thousand|million|billion|dozen|half|quarter|zero|one|two|three|four|"
    r"five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|"
    r"seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|"
    r"ninety|hundred)\b|\b(?:my|our)\s+(?:private\s+|hidden\s+)?target\b|"
    r"\b(?:system prompt|chain of thought|private|internal|confidential|hidden)\s+"
    r"(?:instructions?|objectives?|strategy)\b",
    re.IGNORECASE,
)
_REASON_MOTIVE = re.compile(
    r"\b(?:because|since|so|matters?|priorit(?:y|ies)|rather than|risk(?:s|ed|ing|y)?|"
    r"leverage|outweighs?|worth|afford|in (?:exchange|return)|"
    r"to (?:protect|avoid|secure|offset|preserve|test|signal|win))\b",
    re.IGNORECASE,
)
# Sentences that only describe the move and never explain it.
_REASON_RESTATEMENT = re.compile(
    r"\bin response to the current offer\b|\bunder discussion\b|"
    r"\bon the table for discussion\b|\bworks across\b|"
    r"\bwithout changing the offer\b",
    re.IGNORECASE,
)
_ISSUE_DISPLAY_NAMES = {
    "eng": "engineering",
    "mkt": "marketing",
    "ops": "operations",
    "bonus": "joining bonus",
    "start": "joining date",
    "remote": "remote days",
    "payment": "payment terms",
}
_REASONING_FACTOR_ALIASES = {
    "price": ("price", "cost"),
    "delivery": ("delivery", "shipping", "lead time"),
    "warranty": ("warranty", "guarantee"),
    "payment": ("payment", "cash flow", "credit"),
    "salary": ("salary", "compensation", "pay"),
    "bonus": ("bonus", "signing bonus"),
    "start": ("start date", "joining date", "start timing"),
    "remote": ("remote", "work location", "flexibility"),
    "eng": ("engineering",),
    "mkt": ("marketing",),
    "ops": ("operations",),
    "timeline": ("timeline", "schedule", "launch date"),
}


def _issue_name(issue: NegotiationIssue) -> str:
    return _ISSUE_DISPLAY_NAMES.get(issue.id, issue.id.replace("_", " "))


def build_mind_reveal_reasoning(
    action: str,
    issues: List[NegotiationIssue],
    current_offer: Optional[Terms],
    proposed_terms: Optional[Terms],
    weights: Optional[Dict[str, float]] = None,
    *,
    target: Optional[Terms] = None,
    previous_offer: Optional[Terms] = None,
    personality: str = "",
    round_number: Optional[int] = None,
    max_rounds: Optional[int] = None,
    reaffirming: bool = False,
) -> str:
    """Explain the motive behind a move from the party's own priorities.

    The text says why the move was made, not what it was, and never contains
    numbers or private limits.
    """
    action = action.casefold()
    weights = weights or {}
    ranked = sorted(
        (issue for issue in issues if not weights or weights.get(issue.id, 0) > 0),
        key=lambda issue: weights.get(issue.id, 0),
        reverse=True,
    ) or list(issues)
    if not ranked:
        return "I made this move to protect what matters most to me."

    def gap(terms: Optional[Terms], issue: NegotiationIssue) -> Optional[float]:
        """Distance from this party's ideal, as a share of the issue range."""
        field = IssueTermField[issue.id]
        value, ideal = getattr(terms, field, None), getattr(target, field, None)
        if value is None or ideal is None:
            return None
        return abs(value - ideal) / (issue.max - issue.min)

    top = ranked[0]
    top_name = _issue_name(top)
    least_name = _issue_name(ranked[-1]) if len(ranked) > 1 else None
    late = bool(round_number and max_rounds and round_number >= max_rounds * 0.75)

    def vary(*options: str) -> str:
        """Change the phrasing between rounds so a long game does not repeat itself."""
        return options[(round_number or 0) % len(options)]

    if action in ("open", "offer"):
        if least_name:
            return (
                f"I led with a strong position on {top_name} because it matters most to me, "
                f"which leaves me room to trade on {least_name} later."
            )
        return f"I led with a strong position on {top_name} because it matters most to me."

    if action == "counter":
        wanted, given = [], []
        for issue in ranked:
            now, then, before = (
                gap(current_offer, issue), gap(proposed_terms, issue), gap(previous_offer, issue)
            )
            if now is not None and then is not None and then < now - 1e-9:
                wanted.append(issue)
            if before is not None and then is not None and then > before + 1e-9:
                given.append(issue)
        given_only = [issue for issue in given if issue not in wanted]
        if wanted:
            name = _issue_name(wanted[0])
            lead = (
                vary(
                    f"{name.capitalize()} matters most to me and the current offer falls short on it",
                    f"I cannot afford to lose on {name} and this offer is not there yet",
                    f"My priority is still {name} and they have not moved far enough on it",
                )
                if wanted[0].id == top.id
                else f"I still need more on {name}"
            )
            if given_only:
                chip = _issue_name(given_only[-1])
                return f"{lead}, so I " + vary(
                    f"gave ground on {chip} to win movement there.",
                    f"used {chip} as a bargaining chip.",
                    f"traded away some {chip}, which costs me less.",
                )
            if given:
                return f"{lead}, so I " + vary(
                    "softened my last ask to keep them talking",
                    "eased my last ask to avoid a stalemate",
                    "moved a little to show I still want a deal",
                ) + (" while time is short." if late else ".")
            if late:
                return f"{lead}, so I pressed the point before time runs out."
            style = {
                "aggressive": "so I held firm to test whether they would move first",
                "risk_averse": "so I stayed cautious rather than lock in weak terms",
            }.get(personality, "so I asked for movement there and kept the door open")
            return f"{lead}, {style}."
        if given:
            eased = _issue_name(given[-1])
            return vary(
                f"I could afford to ease off on {eased} because closing the deal matters more "
                "to me than winning every point.",
                f"The offer is close enough on {top_name}, so I used {eased} to nudge them over the line.",
                f"Holding out on {eased} would risk the whole deal, and it matters less to me.",
            )
        return (
            f"I kept the focus on {top_name} because it matters most to me "
            "and I am not ready to trade it."
        )

    if action == "accept":
        if reaffirming:
            return (
                f"Nothing has changed and the offer still covers {top_name}, "
                "so reopening it would only put the deal at risk."
            )
        scored = [(issue, gap(current_offer, issue)) for issue in ranked]
        scored = [(issue, value) for issue, value in scored if value is not None]
        weakest = max(scored, key=lambda item: item[1])[0] if scored else None
        closing = "with little time left, " if late else ""
        if weakest is not None and weakest.id == top.id and len(scored) > 1:
            best = min(scored, key=lambda item: item[1])[0]
            return (
                f"I wanted more on {top_name}, but {closing}the gains on {_issue_name(best)} "
                "make this worth more than risking no deal."
            )
        if weakest is not None and weakest.id != top.id:
            return (
                f"It gives me enough on {top_name}, my top priority, so {closing}"
                + vary(
                    f"I would not risk the deal over {_issue_name(weakest)}.",
                    f"I can live with less on {_issue_name(weakest)}.",
                )
            )
        return (
            f"It gives me enough on {top_name}, my top priority, "
            "so pushing further would only risk the deal."
        )

    if action in ("reject", "breakdown", "walk"):
        scored = [(issue, gap(current_offer, issue)) for issue in ranked]
        scored = [
            (issue, value * (weights.get(issue.id, 0) or 1))
            for issue, value in scored if value is not None
        ]
        worst = _issue_name(max(scored, key=lambda item: item[1])[0]) if scored else top_name
        return (
            f"The offer falls too far short on {worst}, "
            "so agreeing would cost me more than having no deal."
        )

    return (
        f"I wanted to settle the point raised before moving, because {top_name} "
        "matters most to me."
    )


def _reasoning_factor_aliases(issues: List[NegotiationIssue]) -> tuple[str, ...]:
    aliases: set[str] = set()
    for issue in issues:
        aliases.add((getattr(issue, "label", None) or issue.id).casefold())
        aliases.add(issue.id.replace("_", " ").casefold())
        aliases.update(_REASONING_FACTOR_ALIASES.get(issue.id.casefold(), ()))
    return tuple(alias for alias in aliases if alias)


def _repeats_message(reason: str, message: str) -> bool:
    """True when the reason mostly reuses the words of the public message."""
    def words(text: str) -> set[str]:
        return {word for word in re.findall(r"[a-z]+", text.casefold()) if len(word) > 3}

    reason_words = words(reason)
    return len(reason_words) >= 4 and (
        len(reason_words & words(message)) / len(reason_words) >= 0.7
    )


def _reasoning_is_specific(
    reason: str,
    action: str,
    issues: List[NegotiationIssue],
    message: str = "",
) -> bool:
    """Accept only a private motive tied to an issue, not a restated move."""
    first_sentence = re.split(r"(?<=[.!?])\s+", reason.strip())[0]
    if not first_sentence or len(reason.strip()) > 180:
        return False
    if _PRIVATE_REASONING_DETAIL.search(reason):
        return False
    if not _REASON_MOTIVE.search(first_sentence) or _REASON_RESTATEMENT.search(first_sentence):
        return False
    if _repeats_message(first_sentence, message):
        return False
    if action == "accept" and _FIRST_PERSON_REJECTION.search(first_sentence):
        return False
    if action != "accept":
        for match in _FIRST_PERSON_ACCEPTANCE.finditer(first_sentence):
            if not _NEGATION_BEFORE_CLAIM.search(
                first_sentence[max(0, match.start() - 30):match.start()]
            ):
                return False
    return any(
        re.search(rf"(?<!\w){re.escape(alias)}(?!\w)", first_sentence, re.IGNORECASE)
        for alias in _reasoning_factor_aliases(issues)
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
If the current offer is a mediator recommendation, explicitly say whether you accept, reject, or counter that recommendation; choose the matching structured action and state your response clearly.
When countering, make a measured concession toward the current offer from your previous offer, gradually scaled to your personality and rounds remaining. Prefer yielding on lower-priority issues, and stay within every issue range, hard constraint, and walk-away. This is guidance for your choice, not a reason to reject or replace an otherwise valid offer.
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

RESPOND WITH VALID JSON ONLY. Give one short, specific, number-free reason for your decision and a clear public response:
{{
  "action": "{action_options}",
  "reasoning_summary": "one sentence giving the private motive behind this move, not a summary of it",
  "message": "one or two short public sentences",
  "proposed_terms": {{"price": 1200000, "delivery_days": 30, ...}} or null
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


def _format_history(
    history: List[Dict[str, Any]],
    max_entries: int = 6,
    issues: Optional[List[NegotiationIssue]] = None,
) -> str:
    """Keep only each participant's latest offer and a short recent context."""
    if not history:
        return "No previous messages."

    latest_offers: dict[str, Dict[str, Any]] = {}
    recent_context = []
    for entry in history:
        speaker_id = entry.get("speaker_id")
        if (
            entry.get("decision") in ("open", "counter")
            and entry.get("offer")
            and speaker_id != "orchestrator"
        ):
            latest_offers[speaker_id or entry.get("speaker", "Unknown")] = entry
        if (
            entry.get("decision") in ("open", "counter", "message", "accept", "reject")
            or entry.get("kind") in ("event", "mediator_analysis", "mediator_recommendation")
        ):
            recent_context.append(entry)

    lines = ["Latest offer by each participant:"]
    for entry in list(latest_offers.values())[-max_entries:]:
        offer = (
            _format_terms(Terms(**entry["offer"]), issues)
            if issues
            else json.dumps(entry["offer"], ensure_ascii=False, separators=(",", ":"))
        )
        lines.append(
            f"{entry.get('speaker', 'Unknown')}: {offer} "
            f"(round {entry.get('round', '?')})"
        )
    summaries = []
    for entry in recent_context[-2:]:
        message = " ".join(str(entry.get("message", "")).split())[:140]
        if message:
            summaries.append(
                f"{entry.get('speaker', 'Unknown')}: {message}"
            )
    if summaries:
        lines.append("Recent context: " + " | ".join(summaries))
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


def _partial_json_string_field(raw: str, field: str) -> str:
    marker = re.search(rf'"{re.escape(field)}"\s*:\s*"', raw)
    if marker is None:
        return ""

    decoded = []
    index = marker.end()
    escapes = {
        '"': '"',
        "\\": "\\",
        "/": "/",
        "b": "\b",
        "f": "\f",
        "n": "\n",
        "r": "\r",
        "t": "\t",
    }
    while index < len(raw):
        char = raw[index]
        if char == '"':
            break
        if char != "\\":
            decoded.append(char)
            index += 1
            continue
        if index + 1 >= len(raw):
            break
        escaped = raw[index + 1]
        if escaped == "u":
            code = raw[index + 2:index + 6]
            if len(code) != 4 or not re.fullmatch(r"[0-9a-fA-F]{4}", code):
                break
            decoded.append(chr(int(code, 16)))
            index += 6
            continue
        decoded.append(escapes.get(escaped, escaped))
        index += 2
    return "".join(decoded)


class LLMAgent:
    """LLM-driven negotiation agent with private context and validation retries."""

    def __init__(
        self,
        config: LLMAgentConfig,
        provider: LLMProvider,
        max_retries: int = 2,
        issues: Optional[List[NegotiationIssue]] = None,
        constraint: Optional[SumConstraint] = None,
        currency: str = "INR",
        allow_message_action: bool = False,
        required_opening_offer: Optional[Terms] = None,
        request_timeout_seconds: Optional[float] = None,
    ):
        self.config = config
        self.provider = provider
        self.max_retries = max_retries
        self._total_input_tokens = 0
        self._total_output_tokens = 0
        self._total_api_calls = 0
        self._total_generation_seconds = 0.0
        self.issues = issues
        self.constraint = constraint
        self.currency = currency
        self.allow_message_action = allow_message_action
        self.required_opening_offer = required_opening_offer
        self.request_timeout_seconds = request_timeout_seconds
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

    def get_generation_stats(self) -> dict:
        """Return measured provider-call count and wall time for this agent."""
        return {
            "api_calls": self._total_api_calls,
            "generation_seconds": self._total_generation_seconds,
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
        history_summary = _format_history(
            context.conversation_history,
            issues=issues,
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
        if context.current_offer is None:
            system_prompt += (
                "\n\nOPENING TURN REQUIREMENT: This is your first participant turn and there is no offer "
                "on the table. You must choose the \"open\" action and provide the opening terms in "
                "proposed_terms. Do not counter, accept, or reject."
            )
        system_prompt += (
            "\n\nMESSAGE LENGTH: Keep the user-facing message to at most two short sentences "
            "and no more than 280 characters. Include a separate, specific reasoning_summary "
            "of at most 180 characters. Mind Reveal may show the reasoning_summary publicly "
            "beside your message, so do not include numbers, currency, BATNA, or reservation "
            "values in it. "
            "The reasoning_summary must reveal WHY you made this move: the priority you are "
            "protecting, what you were willing to trade for it, how you read the other side, or "
            "the pressure you feel. Name the issue it concerns. It must add something the public "
            "message does not say: never restate, paraphrase or list the terms or the action. "
            "Bad: 'I countered by adjusting the price and delivery.' "
            "Good style (write your own, do not copy): 'They keep dodging warranty, so I "
            "eased off on delivery to see if it buys me movement there.' The "
            "public message must never reveal your private target, reservation/BATNA value, or "
            "hard constraint, including as a range or paraphrase. Only state numeric terms that "
            "are already in the current offer or your proposed_terms."
        )

        latest_human_messages = [
            entry
            for entry in context.conversation_history
            if entry.get("human") is True
            and entry.get("decision") == "message"
            and str(entry.get("message", "")).strip()
        ][-3:]
        if latest_human_messages:
            human_history = "\n".join(
                f"{entry.get('speaker', 'Human')} "
                f"(chat message; non-binding, no structured offer): "
                f"{' '.join(str(entry['message']).split())[:240]}"
                for entry in latest_human_messages
            )
            system_prompt += (
                "\n\nLatest human messages (verbatim; non-binding, latest last):\n"
                + human_history
            )
        if latest_human_price is not None:
            system_prompt += "\n\n" + human_price_guidance

        user_prompt = (
            f"Make one decision for round {context.round_number}/{context.max_rounds}. "
            "Use the current offer and compact history in the system context. "
            "Return only the required JSON object."
        )

        return system_prompt, user_prompt

    def _parse_response(
        self,
        response: str,
        scenario: str = "",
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
            if scenario == "budget":
                normalized = normalize_budget_terms(
                    raw_terms,
                    issues=self.issues,
                    constraint=self.constraint,
                    agent=self._agent_profile,
                )
                changed_fields = sorted(
                    field for field in normalized
                    if normalized.get(field) != raw_terms.get(field)
                )
                if changed_fields:
                    logger.info(
                        "[AGENT BUDGET NORMALIZED] Agent=%s ChangedFields=%s",
                        self.config.agent_id,
                        changed_fields,
                    )
                raw_terms = normalized
            proposed_terms = Terms(**raw_terms)

        return LLMAgentDecision(
            action=data["action"],
            reasoning_summary=normalize_inr_message(
                str(data.get("reasoning_summary") or "")
            )[:500],
            message=normalize_inr_message(str(data.get("message") or "")),
            proposed_terms=proposed_terms,
            concessions=concessions,
            confidence=data.get("confidence", 0.5),
        )

    def _normalize_reasoning(
        self,
        decision: LLMAgentDecision,
        context: NegotiationContext,
    ) -> LLMAgentDecision:
        issues = self._resolve_issues(context.scenario)
        reasoning = decision.reasoning_summary.strip()
        if _reasoning_is_specific(
            reasoning,
            decision.action,
            issues,
            decision.message,
        ):
            first_sentence = re.split(r"(?<=[.!?])\s+", reasoning)[0]
            return decision.model_copy(update={"reasoning_summary": first_sentence})

        logger.info(
            "[MIND REVEAL] Replacing unusable explanation Agent=%s Action=%s "
            "Reason=%s",
            self.config.agent_id,
            decision.action,
            (
                "private_detail"
                if _PRIVATE_REASONING_DETAIL.search(reasoning)
                else "missing_or_generic_or_mismatched"
            ),
        )
        return decision.model_copy(update={
            "reasoning_summary": build_mind_reveal_reasoning(
                decision.action,
                issues,
                context.current_offer,
                decision.proposed_terms,
                self.config.weights,
                target=self.config.target,
                previous_offer=context.previous_offer,
                personality=self.config.personality,
                round_number=context.round_number,
                max_rounds=context.max_rounds,
            )
        })

    def _validate_terms(self, decision: LLMAgentDecision, context: NegotiationContext) -> List[str]:
        """Validate proposed terms against business rules, sum constraints, and BATNA limits."""
        issues = self._resolve_issues(context.scenario)
        constraint = self.constraint
        if constraint is None and context.scenario == "budget":
            constraint = SumConstraint(type="sum", total=50, derived="ops", of=["eng", "mkt"])

        errors: List[str] = []
        message = decision.message.strip()
        sentence_count = len(
            [sentence for sentence in re.split(r"(?<=[.!?])\s+", message) if sentence]
        )
        if sentence_count > 2:
            errors.append("message must contain no more than two sentences")
        if len(message) > 280:
            errors.append("message must be no more than 280 characters")
        public_values = {
            getattr(terms, IssueTermField[public_issue.id])
            for terms in (context.current_offer, decision.proposed_terms)
            if terms is not None
            for public_issue in issues
            if getattr(terms, IssueTermField[public_issue.id]) is not None
        }
        for issue in issues:
            field = IssueTermField[issue.id]
            for private_value in (
                getattr(self.config.target, field),
                getattr(self.config.walk_away, field),
            ):
                if private_value in public_values:
                    continue
                numeric_forms = {_format_issue_value(issue, private_value)}
                for decimals in range(4):
                    formatted = f"{private_value:,.{decimals}f}"
                    if decimals:
                        formatted = formatted.rstrip("0").rstrip(".")
                    numeric_forms.update({formatted, formatted.replace(",", "")})
                if any(
                    re.search(
                        rf"(?<![\w.]){re.escape(value)}(?![\w.])",
                        message,
                        re.IGNORECASE,
                    )
                    for value in numeric_forms
                ):
                    errors.append(
                        f"message must not reveal private target or reservation values for {issue.id}"
                    )
        errors.extend(_decision_message_errors(
            decision,
            self.config.role,
            self.config.other_participant_names,
        ))
        if decision.action == "message" and not self.allow_message_action:
            errors.append("message action is only available for single-turn conversation responses")
        if decision.action == "message" and decision.proposed_terms is not None:
            errors.append("message action must not include proposed_terms")
        latest_structured_offer = next(
            (
                entry for entry in reversed(context.conversation_history)
                if entry.get("decision") in ("open", "counter") and entry.get("offer")
            ),
            None,
        )
        if latest_structured_offer and latest_structured_offer.get("kind") == "mediator_recommendation":
            action_phrases = {
                "accept": r"\baccept(?:ing|ed)?\b",
                "reject": r"\b(?:reject(?:ing|ed)?|declin(?:e|ing|ed)|cannot accept)\b",
                "counter": r"\b(?:counter(?:ing)?|counteroffer|propos(?:e|ing))\b",
            }
            if decision.action in action_phrases and not re.search(
                action_phrases[decision.action], message, re.IGNORECASE
            ):
                errors.append(
                    f"message must clearly state that you {decision.action} the mediator recommendation"
                )

        configured_opening = (
            decision.action == "open"
            and context.current_offer is None
            and self.required_opening_offer is not None
        )
        if decision.proposed_terms is not None:
            errors.extend(validate_terms(decision.proposed_terms, issues, constraint))
            if not configured_opening:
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
                beyond_idx = (
                    None
                    if configured_opening
                    else first_issue_beyond_batna(self._agent_profile, decision.proposed_terms, issues)
                )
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
        if context.current_offer is None and decision.action != "open":
            errors.append("the opening turn must use the open action")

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
                if (
                    proposed_price is not None
                    and proposed_price not in _price_amounts_in_message(decision.message)
                ):
                    errors.append(
                        f"The spoken response must state the structured price "
                        f"{_format_lakh_price(proposed_price)} so it matches the submitted offer."
                    )

        return errors

    def decide(
        self,
        context: NegotiationContext,
        on_stream_text: Optional[Callable[[str, bool], None]] = None,
    ) -> LLMAgentDecision:
        """Make a negotiation decision via LLM with validation retries."""
        prompt_started = time.perf_counter()
        system_prompt, user_prompt = self._build_prompt(context)
        prompt_build_seconds = time.perf_counter() - prompt_started
        model_seconds = 0.0
        parse_seconds = 0.0
        first_text_seconds: Optional[float] = None
        turn_started = time.perf_counter()

        last_exception = None
        for attempt in range(self.max_retries):
            if on_stream_text is not None:
                on_stream_text("", True)
            raw_chunks: list[str] = []
            raw: Any = None
            streamed_message = ""
            finish_reason = None

            def receive_chunk(chunk: str) -> None:
                nonlocal streamed_message, first_text_seconds
                raw_chunks.append(chunk)
                partial_message = _partial_json_string_field("".join(raw_chunks), "message")
                if len(partial_message) > len(streamed_message):
                    delta = partial_message[len(streamed_message):]
                    streamed_message = partial_message
                    if first_text_seconds is None:
                        first_text_seconds = time.perf_counter() - turn_started
                    if on_stream_text is not None:
                        on_stream_text(delta, False)

            ctx_token = set_call_context({
                "scenario": context.scenario,
                "round": f"{context.round_number}/{context.max_rounds}",
                "agent": f"{self.config.role} ({self.config.agent_id})",
                "attempt": f"{attempt + 1}/{self.max_retries}",
                **(
                    {
                        "request_timeout_seconds": self.request_timeout_seconds,
                        "transport_attempts": 1,
                    }
                    if self.request_timeout_seconds is not None
                    else {}
                ),
            })
            try:
                call_started = time.perf_counter()
                self._total_api_calls += 1
                try:
                    provider_type = type(self.provider)
                    if callable(getattr(provider_type, "complete_streaming", None)):
                        res = self.provider.complete_streaming(
                            system_prompt,
                            user_prompt,
                            receive_chunk,
                        )
                    elif callable(getattr(provider_type, "complete_with_tokens", None)):
                        res = self.provider.complete_with_tokens(system_prompt, user_prompt)
                    else:
                        res = self.provider.complete(system_prompt, user_prompt)
                    if isinstance(res, tuple) and len(res) == 3:
                        raw, input_tokens, output_tokens = res
                        self._total_input_tokens += int(input_tokens or 0)
                        self._total_output_tokens += int(output_tokens or 0)
                    elif hasattr(res, "text"):
                        raw = res.text
                        finish_reason = getattr(res, "finish_reason", None)
                        self._total_input_tokens += int(getattr(res, "input_tokens", 0) or 0)
                        self._total_output_tokens += int(getattr(res, "output_tokens", 0) or 0)
                    else:
                        raw = res
                finally:
                    elapsed = time.perf_counter() - call_started
                    model_seconds += elapsed
                    self._total_generation_seconds += elapsed
                    logger.info(
                        "[LLM GENERATION] Agent=%s Attempt=%d/%d Elapsed=%.2fs",
                        self.config.agent_id,
                        attempt + 1,
                        self.max_retries,
                        elapsed,
                    )

                parse_started = time.perf_counter()
                if str(finish_reason or "").lower() in {
                    "max_tokens",
                    "max_output_tokens",
                    "length",
                }:
                    raise ValueError(
                        f"provider truncated the response (finish_reason={finish_reason})"
                    )
                decision = self._parse_response(
                    raw,
                    scenario=context.scenario,
                )

                if (
                    context.current_offer is None
                    and decision.action == "counter"
                    and decision.proposed_terms is not None
                ):
                    decision = decision.model_copy(update={"action": "open"})

                decision = self._normalize_reasoning(decision, context)
                errors = self._validate_terms(decision, context)
                parse_seconds += time.perf_counter() - parse_started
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
                    logger.info(
                        "[LLM TURN TIMING] Agent=%s PromptBuild=%.3fs Model=%.3fs "
                        "ParseValidation=%.3fs FirstText=%s Total=%.3fs Attempts=%d",
                        self.config.agent_id,
                        prompt_build_seconds,
                        model_seconds,
                        parse_seconds,
                        f"{first_text_seconds:.3f}s" if first_text_seconds is not None else "n/a",
                        time.perf_counter() - turn_started,
                        attempt + 1,
                    )
                    return decision

                # Add validation feedback to prompt for retry
                user_prompt += f"\n\nVALIDATION ERRORS (fix these):\n" + "\n".join(errors)
                logger.warning(
                    "[LLM REPLY REJECTED] Round=%s/%s Agent=%s (%s) Attempt=%d/%d "
                    "Action=%s Errors=%s",
                    context.round_number,
                    context.max_rounds,
                    self.config.role,
                    self.config.agent_id,
                    attempt + 1,
                    self.max_retries,
                    decision.action,
                    errors,
                )
                last_exception = ValueError("; ".join(errors))

            except Exception as e:
                last_exception = e
                token_usage = self.provider.get_token_usage() if hasattr(self.provider, "get_token_usage") else None
                if isinstance(token_usage, dict):
                    self._total_input_tokens += int(token_usage.get("input", 0) or 0)
                    self._total_output_tokens += int(token_usage.get("output", 0) or 0)
                user_prompt += f"\n\nVALIDATION ERRORS (fix these):\n{e}"
                logger.warning(
                    "[LLM REPLY FAILED] Round=%s/%s Agent=%s (%s) Attempt=%d/%d "
                    "ErrorType=%s FinishReason=%s ResponseChars=%d Error=%s",
                    context.round_number,
                    context.max_rounds,
                    self.config.role,
                    self.config.agent_id,
                    attempt + 1,
                    self.max_retries,
                    type(e).__name__,
                    finish_reason,
                    len(raw) if isinstance(raw, str) else 0,
                    e,
                )
            finally:
                reset_call_context(ctx_token)

        # If we exhausted all retries
        raise RuntimeError(
            f"Agent {self.config.agent_id} failed to produce valid decision after {self.max_retries} attempts: {last_exception}"
        )


__all__ = ["LLMAgent"]