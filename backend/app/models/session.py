"""MongoDB models for negotiation session storage."""

from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field
from bson import ObjectId
from pydantic.json_schema import JsonSchemaValue


class PyObjectId(ObjectId):
    """Custom Pydantic type for MongoDB ObjectId."""

    @classmethod
    def __get_pydantic_json_schema__(cls, core_schema, handler):
        return JsonSchemaValue(type="string")

    @classmethod
    def __get_pydantic_core_schema__(cls, core_schema, handler):
        from pydantic_core import core_schema as cs
        return cs.with_info_plain_validator_function(cls.validate)

    @classmethod
    def validate(cls, v):
        if isinstance(v, ObjectId):
            return v
        if isinstance(v, str) and ObjectId.is_valid(v):
            return ObjectId(v)
        raise ValueError("Invalid ObjectId")


class NegotiationSessionBase(BaseModel):
    """Base model for negotiation session data."""
    scenario: Literal["vendor", "job", "budget"]
    opener_personality: str
    responder_personality: str
    max_rounds: int
    config: Optional[dict] = None  # Full NegotiationConfig if custom

    # Results
    outcome: Literal["deal", "breakdown", "deadlock"]
    outcome_reason: str
    rounds: int
    final_terms: Optional[dict] = None
    satisfaction: dict[str, float]
    transcript: list[dict[str, Any]]
    analytics: Optional[dict[str, Any]] = None

    # Metadata
    parties: list[dict[str, str]]  # PartyInfo list


class NegotiationSessionCreate(NegotiationSessionBase):
    """Model for creating a new negotiation session."""
    pass


class NegotiationSessionInDB(NegotiationSessionBase):
    """Model for negotiation session as stored in MongoDB."""
    id: PyObjectId = Field(default_factory=PyObjectId, alias="_id")
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)

    model_config = ConfigDict(
        populate_by_name=True,
        arbitrary_types_allowed=True,
    )


class NegotiationSessionResponse(NegotiationSessionBase):
    """Model for API response."""
    id: str
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)