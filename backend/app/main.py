"""FastAPI application entry point."""

import logging
import os
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse

from app.api.errors import register_exception_handlers
from app.api.routes import health, negotiation, sessions, voice
from app.database import connect_to_mongo, close_mongo_connection


if os.environ.get("LLM_TELEMETRY", "").strip().lower() in {"1", "true", "yes", "on"}:
    _telemetry_handler = logging.StreamHandler()
    _telemetry_handler.setFormatter(
        logging.Formatter("[%(asctime)s] %(levelname)s %(name)s: %(message)s", "%H:%M:%S")
    )
    for _logger_name in ("app", "llm_wording_engine"):
        _lg = logging.getLogger(_logger_name)
        _lg.setLevel(logging.INFO)
        if not _lg.handlers:
            _lg.addHandler(_telemetry_handler)
        _lg.propagate = False


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    await connect_to_mongo()
    yield
    # Shutdown
    await close_mongo_connection()


app = FastAPI(
    title="Negotiation Arena API",
    description="AI-driven multi-agent negotiation platform",
    version="0.1.0",
    lifespan=lifespan,
)

_default_origins = (
    "http://localhost:3000,http://127.0.0.1:3000,"
    "http://localhost:3001,http://127.0.0.1:3001"
)
_cors_origins = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", _default_origins).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register exception handlers
register_exception_handlers(app)

# Include routers
app.include_router(health.router, prefix="/api/v1")
app.include_router(negotiation.router, prefix="/api/v1")
app.include_router(sessions.router, prefix="/api/v1")
app.include_router(voice.router, prefix="/api/v1")


@app.get("/", include_in_schema=False)
async def root():
    return RedirectResponse(url="/docs")


@app.get("/demo", include_in_schema=False)
async def demo():
    demo_path = Path(__file__).resolve().parent.parent / "demo_ui.html"
    return FileResponse(demo_path, media_type="text/html")


# Catch-all route for 404 handling (must be last)
@app.api_route("/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"], include_in_schema=False)
async def catch_all(path: str):
    from fastapi import HTTPException
    raise HTTPException(status_code=404, detail="Not Found")