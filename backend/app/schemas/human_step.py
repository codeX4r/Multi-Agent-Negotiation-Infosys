"""Schemas for turn-by-turn Human vs AI negotiation steps."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

from app.models import NegotiationConfig


class HumanAction(BaseModel):
    """Action submitted by the human participant on their turn."""
    type: Literal["offer", "accept", "message", "walk"]
    terms: Optional[dict[str, float | int]] = None
    text: Optional[str] = None


class HumanStepRequest(BaseModel):
    """State payload sent by the frontend to advance a Human vs AI negotiation."""
    scenario: Literal["vendor", "job", "budget"]
    config: NegotiationConfig
    human_party_id: str = Field(min_length=1)
    round_number: int = Field(default=1, ge=1, le=100)
    turn_index: int = Field(default=0, ge=0)
    table_offer: Optional[dict[str, Any]] = None
    last_proposer_id: Optional[str] = None
    approvals: list[str] = Field(default_factory=list)
    last_offers_by_party: dict[str, dict[str, Any]] = Field(default_factory=dict)
    transcript: list[dict[str, Any]] = Field(default_factory=list)
    stalled_rounds: int = Field(default=0, ge=0)
    human_action: Optional[HumanAction] = None


class HumanStepResponse(BaseModel):
    """Updated negotiation state after processing the human action and subsequent AI turns."""
    status: Literal["running", "deal", "breakdown", "deadlock"]
    outcome: Optional[Literal["deal", "breakdown", "deadlock"]] = None
    outcome_reason: Optional[str] = None
    waiting_human: bool
    round_number: int
    turn_index: int
    table_offer: Optional[dict[str, Any]] = None
    last_proposer_id: Optional[str] = None
    approvals: list[str] = Field(default_factory=list)
    last_offers_by_party: dict[str, dict[str, Any]] = Field(default_factory=dict)
    new_entries: list[dict[str, Any]] = Field(default_factory=list)
    transcript: list[dict[str, Any]] = Field(default_factory=list)
    utilities: dict[str, float] = Field(default_factory=dict)
    stalled_rounds: int = 0
    climate_pressure: float = 0.32
    analytics: Optional[dict[str, Any]] = None
    total_input_tokens: int = 0
    total_output_tokens: int = 0
    parties: list[dict[str, Any]] = Field(default_factory=list)
