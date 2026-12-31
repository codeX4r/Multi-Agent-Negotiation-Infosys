"""Session management endpoints for negotiation history."""

from fastapi import APIRouter, HTTPException, Query
from typing import Optional

from app.database import get_database
from app.services.session_service import (
    create_session,
    get_session,
    list_sessions,
    list_session_summaries,
    get_session_stats,
    update_session,
    delete_session,
)
from app.models.session import (
    NegotiationSessionCreate,
    NegotiationSessionResponse,
)

router = APIRouter(prefix="/sessions", tags=["sessions"])


def _require_db():
    try:
        return get_database()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("", response_model=NegotiationSessionResponse, status_code=201)
async def create_negotiation_session(session: NegotiationSessionCreate):
    """Save a completed negotiation session."""
    db = _require_db()
    return await create_session(db, session)


@router.get("", response_model=list[NegotiationSessionResponse])
async def get_negotiation_sessions(
    scenario: Optional[str] = Query(None, description="Filter by scenario"),
    outcome: Optional[str] = Query(None, description="Filter by outcome"),
    limit: int = Query(50, ge=1, le=100, description="Max results"),
    skip: int = Query(0, ge=0, description="Results to skip"),
):
    """List negotiation sessions with optional filters."""
    db = _require_db()
    return await list_sessions(db, scenario, outcome, limit, skip)


@router.get("/count")
async def session_count() -> int:
    return await _require_db().negotiation_sessions.count_documents({})


@router.get("/summaries")
async def session_summaries(skip: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100)):
    return await list_session_summaries(_require_db(), skip, limit)


@router.get("/stats", response_model=dict)
async def get_session_statistics():
    """Get aggregated statistics about negotiation sessions."""
    db = _require_db()
    return await get_session_stats(db)


@router.get("/{session_id}", response_model=NegotiationSessionResponse)
async def get_negotiation_session(session_id: str):
    """Get a specific negotiation session by ID."""
    db = _require_db()
    session = await get_session(db, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.patch("/{session_id}", response_model=NegotiationSessionResponse)
async def update_negotiation_session(session_id: str, updates: dict):
    """Update a negotiation session (e.g., add tags, notes)."""
    db = _require_db()
    session = await update_session(db, session_id, updates)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.delete("/{session_id}", status_code=204)
async def delete_negotiation_session(session_id: str):
    """Delete a negotiation session."""
    db = _require_db()
    deleted = await delete_session(db, session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found")