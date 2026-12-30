"""API request/response schemas for negotiation endpoints."""

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, FiniteFloat, model_validator

from app.models import NegotiationConfig, SCENARIO_ISSUES


Personality = Literal["aggressive", "collaborative", "risk_averse"]


class RunRequest(BaseModel):
    scenario: Literal["vendor", "job", "budget"] = "vendor"
    opener_personality: Personality | None = None
    responder_personality: Personality | None = None
    max_rounds: int = Field(default=12, ge=1, le=100)
    config: NegotiationConfig | None = None

    @model_validator(mode="after")
    def validate_config_scenario(self):
        if self.config is not None:
            issue_ids = {issue.id for issue in self.config.issues}
            if issue_ids != SCENARIO_ISSUES[self.scenario]:
                raise ValueError(f"config issues do not match the {self.scenario} scenario")
        return self


class StepRequest(BaseModel):
    """Request for one configured agent turn."""
    scenario: Literal["vendor", "job", "budget"]
    config: NegotiationConfig
    current_round: int = Field(ge=0)
    table: dict[str, Any] | None
    transcript_so_far: list[dict[str, Any]]
    acting_party_id: str = Field(min_length=1)

    @model_validator(mode="after")
    def validate_config_scenario(self):
        issue_ids = {issue.id for issue in self.config.issues}
        if issue_ids != SCENARIO_ISSUES[self.scenario]:
            raise ValueError(f"config issues do not match the {self.scenario} scenario")
        return self


class MediationRequest(BaseModel):
    """Full negotiation context supplied for an LLM-generated mediation."""
    scenario: Literal["vendor", "job", "budget"]
    config: NegotiationConfig
    current_round: int = Field(ge=0)
    table: dict[str, Any] | None
    transcript_so_far: list[dict[str, Any]]

    @model_validator(mode="after")
    def validate_config_scenario(self):
        issue_ids = {issue.id for issue in self.config.issues}
        if issue_ids != SCENARIO_ISSUES[self.scenario]:
            raise ValueError(f"config issues do not match the {self.scenario} scenario")
        if self.current_round > self.config.rounds_limit:
            raise ValueError("current_round must be within the configured round limit")
        return self


class DeadlockCheckRequest(BaseModel):
    """Practice-mode round state evaluated by the shared backend detector."""
    scenario: Literal["vendor", "job", "budget"]
    config: NegotiationConfig
    current_round: int = Field(ge=1)
    table: dict[str, Any] | None
    table_by: str | None = None
    previous_table: dict[str, Any] | None = None
    stalled_rounds: int = Field(ge=0)
    last_progress_score: FiniteFloat | None = None
    accepts: list[str] = Field(default_factory=list)
    last_accepts: list[str] = Field(default_factory=list)
    repeated_offer: bool = False

    @model_validator(mode="after")
    def validate_config_scenario(self):
        issue_ids = {issue.id for issue in self.config.issues}
        if issue_ids != SCENARIO_ISSUES[self.scenario]:
            raise ValueError(f"config issues do not match the {self.scenario} scenario")
        return self


class DeadlockCheckResponse(BaseModel):
    stalled_rounds: int
    risk: float
    progress_score: FiniteFloat | None
    meaningful_progress: bool
    detected: bool
    threshold: int


class TokenUsage(BaseModel):
    """Token usage for an LLM call."""
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0


class MediationResponse(BaseModel):
    """LLM mediator analysis and a validated recommendation."""
    analysis: str = Field(min_length=1, max_length=4000)
    recommendation_message: str = Field(min_length=1, max_length=4000)
    reasoning: str = Field(min_length=1, max_length=4000)
    terms: dict[str, Any]
    token_usage: TokenUsage | None = None


class StepResponse(BaseModel):
    """One negotiation turn, in the same shape as a transcript entry."""
    round: int
    speaker: str
    speaker_id: str
    decision: Literal["open", "counter", "accept", "reject", "message", "walk"]
    utility: float
    message: str
    offer: dict[str, Any] | None
    reasoning: str
    deal_reached: bool
    token_usage: TokenUsage | None = None


class MessageIntentRequest(BaseModel):
    """Context used to classify free-text Practice Mode messages."""
    scenario: Literal["vendor", "job", "budget"]
    message: str = Field(min_length=1, max_length=2000)
    current_round: int = Field(ge=0)
    table: dict[str, Any] | None
    transcript_so_far: list[dict[str, Any]]


class MessageIntentResponse(BaseModel):
    """Classification outcome for a free-text Practice Mode message."""
    intent: Literal["negotiation_related", "off_topic"]
    method: Literal["rule", "llm"]


class AnalyzeRequest(BaseModel):
    """Request to compute ZOPA and Pareto analytics for a configured session."""
    scenario: Literal["vendor", "job", "budget"]
    config: NegotiationConfig
    final_terms: dict[str, Any] | None = None

    @model_validator(mode="after")
    def validate_config_scenario(self):
        issue_ids = {issue.id for issue in self.config.issues}
        if issue_ids != SCENARIO_ISSUES[self.scenario]:
            raise ValueError(f"config issues do not match the {self.scenario} scenario")
        return self


class WordingRequest(BaseModel):
    """Request for LLM-generated wording for a negotiation turn.

    Note: The agent dict uses frontend field names (walk_away, target with
    frontend field names like 'delivery', 'warranty', 'payment' instead of
    internal names 'delivery_days', 'warranty_months', 'payment_days').
    The endpoint converts these to the internal model format.
    """
    agent: dict[str, Any]  # AgentProfile-like dict with frontend field names
    scenario: Literal["vendor", "job", "budget"]
    decision: Literal["open", "counter", "accept", "reject", "message", "walk"]
    current_offer: dict[str, Any] | None
    transcript: list[dict[str, Any]]
    round_number: int
    max_rounds: int
    deal_reached: bool = False
    approved_terms: dict[str, Any] | None = None

    model_config = {
        "extra": "allow",
    }


class WordingResponse(BaseModel):
    """Response with LLM-generated wording."""
    message: str | None
    source: Literal["llm", "fallback"] = "fallback"
    provider: str | None = None
    model: str | None = None
    token_usage: TokenUsage | None = None


# Re-export NegotiationResponse from models for API use
from app.models import NegotiationResponse

__all__ = [
    "RunRequest",
    "StepRequest",
    "StepResponse",
    "MediationRequest",
    "MediationResponse",
    "DeadlockCheckRequest",
    "DeadlockCheckResponse",
    "AnalyzeRequest",
    "NegotiationResponse",
    "Personality",
    "TokenUsage",
    "WordingRequest",
    "WordingResponse",
]
