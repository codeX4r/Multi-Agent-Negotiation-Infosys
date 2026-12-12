"""Evaluation API endpoints for human move assessment, MAUT utility, and ZOPA/Pareto analytics."""

from fastapi import APIRouter

from app.engine.human_turn import evaluate_human_turn
from app.schemas.human_step import HumanStepRequest, HumanStepResponse

router = APIRouter(prefix="/evaluation", tags=["evaluation"])


@router.post(
    "/human-turn",
    response_model=HumanStepResponse,
    summary="Evaluate a human participant's negotiation move",
    description=(
        "Validates the human participant's offer, acceptance, walk-away, or free-text message, "
        "redirects off-topic/greeting chat back to the table, and computes MAUT utility plus ZOPA/Pareto scores."
    ),
)
async def post_evaluate_human_turn(request: HumanStepRequest) -> HumanStepResponse:
    return evaluate_human_turn(request)
