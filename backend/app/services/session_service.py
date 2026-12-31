"""Service layer for negotiation session persistence."""

from datetime import datetime
from typing import Any, Optional
from motor.motor_asyncio import AsyncIOMotorDatabase
from bson import ObjectId

from app.models.session import (
    NegotiationSessionCreate,
    NegotiationSessionInDB,
    NegotiationSessionResponse,
)


async def create_session(db: AsyncIOMotorDatabase, session: NegotiationSessionCreate) -> NegotiationSessionResponse:
    """Create a new negotiation session in MongoDB."""
    session_in_db = NegotiationSessionInDB(**session.model_dump())
    session_dict = session_in_db.model_dump(by_alias=True)
    # Remove _id to let MongoDB generate it
    session_dict.pop("_id", None)

    result = await db.negotiation_sessions.insert_one(session_dict)
    created_session = await db.negotiation_sessions.find_one({"_id": result.inserted_id})

    return NegotiationSessionResponse(
        id=str(created_session["_id"]),
        **{k: v for k, v in created_session.items() if k != "_id"}
    )


async def get_session(db: AsyncIOMotorDatabase, session_id: str) -> Optional[NegotiationSessionResponse]:
    """Get a negotiation session by ID."""
    if not ObjectId.is_valid(session_id):
        return None
    session = await db.negotiation_sessions.find_one({"_id": ObjectId(session_id)})
    if not session:
        return None
    return NegotiationSessionResponse(
        id=str(session["_id"]),
        **{k: v for k, v in session.items() if k != "_id"}
    )


async def list_sessions(
    db: AsyncIOMotorDatabase,
    scenario: Optional[str] = None,
    outcome: Optional[str] = None,
    limit: int = 50,
    skip: int = 0,
) -> list[NegotiationSessionResponse]:
    """List negotiation sessions with optional filters."""
    query = {}
    if scenario:
        query["scenario"] = scenario
    if outcome:
        query["outcome"] = outcome

    cursor = db.negotiation_sessions.find(query).sort("created_at", -1).skip(skip).limit(limit)
    sessions = []
    async for session in cursor:
        sessions.append(NegotiationSessionResponse(
            id=str(session["_id"]),
            **{k: v for k, v in session.items() if k != "_id"}
        ))
    return sessions


async def list_session_summaries(db: AsyncIOMotorDatabase, skip: int, limit: int) -> list[dict]:
    pipeline = [
        {"$sort": {"created_at": -1, "_id": -1}},
        {"$skip": skip},
        {"$limit": limit},
        {"$project": {
            "_id": 0, "id": {"$toString": "$_id"}, "created_at": 1, "scenario": 1,
            "rounds": 1, "outcome": {"$cond": [{"$eq": ["$outcome", "deadlock"]}, "breakdown", "$outcome"]},
            "message_count": {"$size": {"$filter": {
                "input": {"$ifNull": ["$transcript", []]}, "as": "entry",
                "cond": {"$not": [{"$in": [{"$ifNull": ["$$entry.kind", ""]}, ["system", "turn_assignment"]]}]},
            }}},
        }},
    ]
    return await db.negotiation_sessions.aggregate(pipeline).to_list(length=limit)


async def get_session_stats(db: AsyncIOMotorDatabase) -> dict[str, Any]:
    """Get aggregated statistics about negotiation sessions."""
    pipeline = [
        {
            "$group": {
                "_id": "$outcome",
                "count": {"$sum": 1},
                "avg_rounds": {"$avg": "$rounds"},
                "avg_satisfaction": {"$avg": {"$avg": {"$objectToArray": "$satisfaction"}}},
            }
        }
    ]
    results = {}
    async for doc in db.negotiation_sessions.aggregate(pipeline):
        results[doc["_id"]] = {
            "count": doc["count"],
            "avg_rounds": round(doc["avg_rounds"], 2) if doc["avg_rounds"] else 0,
        }

    # Total count
    total = await db.negotiation_sessions.count_documents({})

    # By scenario
    scenario_pipeline = [
        {"$group": {"_id": "$scenario", "count": {"$sum": 1}}}
    ]
    by_scenario = {}
    async for doc in db.negotiation_sessions.aggregate(scenario_pipeline):
        by_scenario[doc["_id"]] = doc["count"]

    return {
        "total_sessions": total,
        "by_outcome": results,
        "by_scenario": by_scenario,
    }


async def update_session(
    db: AsyncIOMotorDatabase,
    session_id: str,
    updates: dict[str, Any],
) -> Optional[NegotiationSessionResponse]:
    """Update a negotiation session."""
    if not ObjectId.is_valid(session_id):
        return None

    updates["updated_at"] = datetime.utcnow()
    result = await db.negotiation_sessions.find_one_and_update(
        {"_id": ObjectId(session_id)},
        {"$set": updates},
        return_document=True,
    )
    if not result:
        return None
    return NegotiationSessionResponse(
        id=str(result["_id"]),
        **{k: v for k, v in result.items() if k != "_id"}
    )


async def delete_session(db: AsyncIOMotorDatabase, session_id: str) -> bool:
    """Delete a negotiation session."""
    if not ObjectId.is_valid(session_id):
        return False
    result = await db.negotiation_sessions.delete_one({"_id": ObjectId(session_id)})
    return result.deleted_count > 0