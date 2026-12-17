"""Negotiation endpoints."""

from fastapi import APIRouter, BackgroundTasks, HTTPException

from app.schemas.negotiation import (
    AnalyzeRequest,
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
    run_negotiation_step,
)
from app.services.session_service import create_session as create_session_service
from app.models.session import NegotiationSessionCreate
from app.database import get_database
from app.engine.llm_wording import generate_wording, generate_wording_result
from app.models import AgentProfile, Terms

router = APIRouter(prefix="/negotiate", tags=["negotiation"])


@router.post("/run", response_model=NegotiationResponse)
async def negotiate(req: RunRequest, background_tasks: BackgroundTasks):
    """Run a negotiation simulation and save session to database."""
    result = run_negotiation(req)

    # Save session in background
    background_tasks.add_task(_save_negotiation_session, result, req)

    return result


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