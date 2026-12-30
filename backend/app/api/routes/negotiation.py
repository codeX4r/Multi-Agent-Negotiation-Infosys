"""Negotiation endpoints."""

import asyncio
import json
import logging
import queue
import time

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse

from app.schemas.negotiation import (
    AnalyzeRequest,
    DeadlockCheckRequest,
    DeadlockCheckResponse,
    MediationRequest,
    MediationResponse,
    MessageIntentRequest,
    MessageIntentResponse,
    RunRequest,
    StepRequest,
    StepResponse,
    NegotiationResponse,
    WordingRequest,
    WordingResponse,
)
from app.services.negotiation_service import run_negotiation
from app.engine.orchestrator import (
    LLMProviderUnavailableError,
    _party_to_profile,
    run_negotiation_step,
)
from app.engine.deadlock import DeadlockDetector
from app.engine.llm_mediator import (
    MediationProposalError,
    MediatorProviderUnavailableError,
    generate_mediation,
)
from app.engine.message_intent import (
    MessageIntentClassificationError,
    MessageIntentProviderUnavailableError,
    classify_practice_message,
)
from app.services.session_service import create_session as create_session_service
from app.models.session import NegotiationSessionCreate
from app.database import get_database
from app.engine.llm_wording import generate_wording, generate_wording_result
from app.models import AgentProfile, Terms
from llm_wording_engine.llm_client import is_quota_error

router = APIRouter(prefix="/negotiate", tags=["negotiation"])
logger = logging.getLogger(__name__)


@router.post("/run", response_model=NegotiationResponse)
async def negotiate(req: RunRequest, background_tasks: BackgroundTasks):
    """Run a negotiation simulation and save session to database."""
    result = run_negotiation(req)

    # Save session in background
    background_tasks.add_task(_save_negotiation_session, result, req)

    return result


@router.post("/run/stream")
async def negotiate_stream(req: RunRequest, background_tasks: BackgroundTasks):
    """Run a simulation and stream transcript events as participant turns complete."""
    events: queue.Queue[tuple[str, object]] = queue.Queue()

    def run_in_background():
        try:
            def on_progress(entry: dict) -> None:
                if entry.get("_stream_event") == "round_metrics":
                    events.put(("round_metrics", {
                        **entry,
                        "emitted_at_ms": time.time() * 1000,
                    }))
                    return
                events.put(("transcript", {
                    "entry": entry,
                    "emitted_at_ms": time.time() * 1000,
                }))

            result = run_negotiation(
                req,
                on_progress=on_progress,
                on_turn_text=lambda update: events.put((
                    "turn_text",
                    {**update, "emitted_at_ms": time.time() * 1000},
                )),
            )
            events.put(("result", result))
        except Exception as exc:
            logger.exception("Streaming negotiation failed")
            detail = (
                "The AI service is temporarily at its usage limit. Please try again later."
                if is_quota_error(exc)
                else "The negotiation could not be completed due to a temporary service issue. Please try again."
            )
            events.put(("error", {"detail": detail}))

    async def stream_events():
        task = asyncio.create_task(asyncio.to_thread(run_in_background))
        while True:
            event_type, payload = await asyncio.to_thread(events.get)
            encoded = json.dumps(jsonable_encoder(payload), separators=(",", ":"))
            yield f"event: {event_type}\ndata: {encoded}\n\n"
            if event_type == "result":
                background_tasks.add_task(_save_negotiation_session, payload, req)
                break
            if event_type == "error":
                break
        await task

    return StreamingResponse(
        stream_events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        background=background_tasks,
    )


@router.post("/analyze")
async def analyze_negotiation(req: AnalyzeRequest):
    """Compute ZOPA and Pareto analytics for any configured session (including Practice mode)."""
    from app.engine.analytics import analyze_zopa, pareto_efficiency
    from app.engine.orchestrator import _party_to_profile

    agent_list = [_party_to_profile(party, req.config.issues) for party in req.config.parties]
    zopa_report = analyze_zopa(agent_list, req.config.issues)
    pareto_report = None
    if req.final_terms is not None:
        agreement = Terms(**req.final_terms)
        pareto_report = pareto_efficiency(agent_list, agreement, req.config.issues)
    return {
        "zopa": zopa_report,
        "pareto": pareto_report,
    }


@router.post("/step", response_model=StepResponse)
async def negotiate_step(req: StepRequest):
    """Run one LLM-backed turn for the specified configured party."""
    try:
        table = Terms(**req.table) if req.table is not None else None
        return run_negotiation_step(
            scenario=req.scenario,
            config=req.config,
            current_round=req.current_round,
            table=table,
            transcript_so_far=req.transcript_so_far,
            acting_party_id=req.acting_party_id,
        )
    except LLMProviderUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/message-intent", response_model=MessageIntentResponse)
async def classify_message_intent(req: MessageIntentRequest):
    """Classify free-text chat without changing negotiation state."""
    try:
        return classify_practice_message(req)
    except MessageIntentProviderUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except MessageIntentClassificationError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/mediate", response_model=MediationResponse)
async def mediate_negotiation(req: MediationRequest):
    """Generate an LLM-backed mediation analysis and validated recommendation."""
    try:
        return generate_mediation(req)
    except MediatorProviderUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except MediationProposalError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/deadlock-check", response_model=DeadlockCheckResponse)
async def check_deadlock(req: DeadlockCheckRequest):
    """Evaluate one completed Practice-mode round with shared detector logic."""
    party_ids = {party.id for party in req.config.parties}
    if req.table_by is not None and req.table_by not in party_ids:
        raise HTTPException(status_code=422, detail="table_by must identify a configured participant")
    if any(party_id not in party_ids for party_id in [*req.accepts, *req.last_accepts]):
        raise HTTPException(status_code=422, detail="acceptance state contains an unknown participant")

    table = Terms(**req.table) if req.table is not None else None
    previous_table = Terms(**req.previous_table) if req.previous_table is not None else None
    profiles = [
        _party_to_profile(party, req.config.issues)
        for party in req.config.parties
    ]
    waiting_profiles = [
        profile for profile in profiles
        if profile.id != req.table_by
    ]
    margin = DeadlockDetector.compute_margin(
        waiting_profiles,
        table,
        req.config.issues,
    )
    detector = DeadlockDetector(
        threshold=req.config.deadlock_after_stalled_rounds,
        autonomy=req.config.orchestrator_autonomy,
        stalled_rounds=req.stalled_rounds,
        last_progress_score=req.last_progress_score,
        last_offer_key=DeadlockDetector.offer_key(previous_table),
        last_accepts=req.last_accepts,
    )
    detector.record_progress_round(
        round_no=req.current_round,
        max_rounds=req.config.rounds_limit,
        offer_key=DeadlockDetector.offer_key(table),
        quality=DeadlockDetector.compute_quality(
            profiles,
            table,
            req.config.issues,
        ),
        accepted_ids=req.accepts,
        margin=margin,
        repeated_offer=req.repeated_offer,
    )
    return DeadlockCheckResponse(
        stalled_rounds=detector.stalled_rounds,
        risk=detector.risk,
        progress_score=detector.last_progress_score,
        meaningful_progress=detector.last_round_made_progress,
        detected=detector.should_trigger(),
        threshold=detector.threshold,
    )


async def _save_negotiation_session(result: dict, req: RunRequest):
    """Save negotiation session to MongoDB if connected."""
    try:
        db = get_database()
    except RuntimeError:
        # MongoDB not configured/running locally; skip persistence cleanly.
        return
    try:
        session = NegotiationSessionCreate(
            scenario=req.scenario,
            opener_personality=req.opener_personality or "aggressive",
            responder_personality=req.responder_personality or "collaborative",
            max_rounds=req.max_rounds,
            config=req.config.model_dump() if req.config else None,
            outcome=result["outcome"],
            outcome_reason=result["outcome_reason"],
            rounds=result["rounds"],
            final_terms=result["final_terms"],
            satisfaction=result["satisfaction"],
            transcript=result["transcript"],
            analytics=result.get("analytics"),
            parties=result["parties"],
        )
        await create_session_service(db, session)
    except Exception:
        # Log but don't fail the request
        import logging
        logging.getLogger(__name__).exception("Failed to save negotiation session")


@router.post("/wording", response_model=WordingResponse)
async def get_wording(req: WordingRequest):
    """Get LLM-generated wording for a negotiation turn."""
    # Convert frontend field names to internal model field names
    agent_data = req.agent.copy()

    # Map walk_away to batna (internal model uses batna)
    if "walk_away" in agent_data:
        agent_data["batna"] = agent_data.pop("walk_away")

    # Convert target field names
    target = agent_data.get("target", {})
    field_mapping = {
        "delivery": "delivery_days",
        "warranty": "warranty_months",
        "payment": "payment_days",
        "start": "start",
        "remote": "remote",
        "bonus": "bonus",
        "salary": "salary",
        "eng": "eng",
        "mkt": "mkt",
        "ops": "ops",
        "timeline": "timeline",
    }
    internal_target = {field_mapping.get(k, k): v for k, v in target.items()}
    agent_data["target"] = internal_target

    # Convert batna field names
    batna = agent_data.get("batna", {})
    internal_batna = {field_mapping.get(k, k): v for k, v in batna.items()}
    agent_data["batna"] = internal_batna

    # Convert weights field names
    weights = agent_data.get("weights", {})
    internal_weights = {field_mapping.get(k, k): v for k, v in weights.items()}
    agent_data["weights"] = internal_weights

    # Convert current_offer field names
    current_offer = None
    if req.current_offer:
        co = req.current_offer.copy()
        current_offer = Terms(**{field_mapping.get(k, k): v for k, v in co.items()})

    # Convert transcript offers
    transcript = []
    for item in req.transcript:
        t = item.copy()
        if t.get("offer"):
            t["offer"] = {field_mapping.get(k, k): v for k, v in t["offer"].items()}
        transcript.append(t)

    # Convert approved_terms
    approved_terms = None
    if req.approved_terms:
        at = req.approved_terms.copy()
        approved_terms = Terms(**{field_mapping.get(k, k): v for k, v in at.items()})

    # Convert dict to AgentProfile (internal model)
    agent = AgentProfile(**agent_data)

    # Generate wording using the adapter
    wording_result = generate_wording_result(
        agent=agent,
        scenario=req.scenario,
        decision=req.decision,
        current_offer=current_offer,
        transcript=transcript,
        round_number=req.round_number,
        max_rounds=req.max_rounds,
        deal_reached=req.deal_reached,
        approved_terms=approved_terms,
    )

    from app.schemas.negotiation import TokenUsage

    if wording_result is not None:
        tu = wording_result.get("token_usage")
        return WordingResponse(
            message=wording_result["message"],
            source=wording_result["source"],
            provider=wording_result.get("provider"),
            model=wording_result.get("model"),
            token_usage=TokenUsage(**tu) if isinstance(tu, dict) else None,
        )

    return WordingResponse(
        message=None,
        source="fallback",
        provider=None,
        model=None,
        token_usage=None,
    )