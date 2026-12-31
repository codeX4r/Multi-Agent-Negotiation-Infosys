"""Intent classification for free-text Practice Mode messages."""

from __future__ import annotations

import json
import re
from typing import Any

from app.engine.llm_agent import _parse_json_response
from app.engine.llm_provider import create_provider
from app.schemas.negotiation import MessageIntentRequest
from llm_wording_engine.llm_client import LLMError


class MessageIntentProviderUnavailableError(RuntimeError):
    """Raised when ambiguous message classification needs an unavailable LLM."""


class MessageIntentClassificationError(ValueError):
    """Raised when the LLM returns an invalid message classification."""


_NEGOTIATION_TERMS = re.compile(
    r"\b(?:"
    r"offer|counteroffer|counter|proposal|propose|accept|reject|agree|disagree|"
    r"price|cost|budget|afford|lakh|lac|rupees?|inr|salary|lpa|bonus|"
    r"joining|start date|remote|work from home|delivery|warranty|payment|"
    r"allocation|engineering|marketing|operations|timeline|terms|"
    r"cannot meet|can't meet|can accept|would accept|my limit|our limit"
    r")\b",
    re.IGNORECASE,
)
_GREETING_ONLY = re.compile(
    r"^\s*(?:(?:hi|hello|hey|howdy)(?:\s+there)?"
    r"(?:[,! ]+how\s+are\s+you(?:\s+doing)?)?|"
    r"good\s+(?:morning|afternoon|evening)|"
    r"how\s+are\s+you(?:\s+doing)?|what'?s\s+up)"
    r"[\s!?.;,]*$",
    re.IGNORECASE,
)
_OFF_TOPIC_TERMS = re.compile(
    r"\b(?:weather|forecast|joke|funny|comedy|football|cricket|movie|film|"
    r"song|music|recipe|politics|celebrity|weekend plans)\b",
    re.IGNORECASE,
)


def _rule_intent(message: str) -> str | None:
    if _NEGOTIATION_TERMS.search(message):
        return "negotiation_related"
    if _GREETING_ONLY.fullmatch(message) or _OFF_TOPIC_TERMS.search(message):
        return "off_topic"
    return None


def classify_practice_message(request: MessageIntentRequest) -> dict[str, str]:
    """Classify common chat with rules and ask the configured LLM only if ambiguous."""
    intent = _rule_intent(request.message)
    if intent is not None:
        return {"intent": intent, "method": "rule"}

    provider = create_provider()
    if provider is None:
        raise MessageIntentProviderUnavailableError(
            "An LLM provider is required to classify this ambiguous message."
        )

    recent_history = [
        {
            "speaker": entry.get("speaker"),
            "decision": entry.get("decision"),
            "message": entry.get("message", ""),
            "offer": entry.get("offer"),
        }
        for entry in request.transcript_so_far[-8:]
        if isinstance(entry, dict)
    ]
    system_prompt = """Classify a human's free-text message in an active negotiation.
Return only JSON: {"intent":"negotiation_related"} or {"intent":"off_topic"}.
Negotiation-related includes questions, explanations, preferences, objections, budget
limits, conditional willingness, and comments about any current or previous negotiation
terms. Greetings or casual conversation with no negotiation content are off-topic.
Use the scenario, current offer, and recent transcript to interpret ambiguous references.
Do not treat chat as a structured offer or acceptance."""
    user_prompt = json.dumps({
        "scenario": request.scenario,
        "current_round": request.current_round,
        "current_offer": request.table,
        "recent_transcript": recent_history,
        "message": request.message,
    }, ensure_ascii=False)
    try:
        raw = provider.complete(system_prompt, user_prompt)
    except LLMError as exc:
        raise MessageIntentClassificationError(
            f"The message classifier could not complete: {exc}"
        ) from exc
    try:
        result: Any = _parse_json_response(raw)
    except (TypeError, ValueError, json.JSONDecodeError) as exc:
        raise MessageIntentClassificationError(
            "The message classifier returned invalid JSON."
        ) from exc

    if not isinstance(result, dict) or result.get("intent") not in {
        "negotiation_related",
        "off_topic",
    }:
        raise MessageIntentClassificationError(
            "The message classifier returned an invalid intent."
        )
    return {"intent": result["intent"], "method": "llm"}
