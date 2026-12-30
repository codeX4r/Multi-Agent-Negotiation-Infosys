"""Scenario response models."""
from typing import Any
from pydantic import BaseModel
from typing import Literal, Optional


class TranscriptEntry(BaseModel):
    round: int
    speaker: str
    speaker_id: str
    decision: Literal["open", "counter", "accept", "reject", "message"]
    utility: float
    message: str
    offer: Optional[dict] = None
    reasoning: str
    generation_source: Optional[Literal["llm", "fallback"]] = None
    kind: Literal[
        "system",
        "turn_assignment",
        "round",
        "deadlock",
        "breakdown",
        "deal",
        "mediator_analysis",
        "mediator_recommendation",
    ] | None = None
    deadlock_status: Optional[dict[str, Any]] = None


class PartyInfo(BaseModel):
    id: str
    role: str
    personality: str
    skill: str


class NegotiationResponse(BaseModel):
    scenario: Literal["vendor", "job", "budget"]
    personalities: dict[str, str]
    parties: list[PartyInfo]
    outcome: Literal["deal", "breakdown"]
    outcome_reason: str
    rounds: int
    final_terms: Optional[dict] = None
    satisfaction: dict[str, float]
    transcript: list[TranscriptEntry]
    analytics: dict[str, Any] | None = None
    # Token usage tracking for LLM-driven negotiations
    total_input_tokens: int = 0
    total_output_tokens: int = 0