# Project overview

Negotiation Arena is a browser application for multi-party negotiation practice and AI-versus-AI demonstrations. The repository contains a Next.js frontend, a FastAPI backend, two negotiation paths, a separate message-wording package, and optional MongoDB persistence.

## What the code runs

- The browser provides setup, a negotiation arena, outcomes, saved-session controls, and replay UI.
- Built-in scenarios (`vendor`, `job`, `budget`) use the backend: simulation requests run a complete negotiation; practice requests ask the backend for an AI turn while the browser holds the public interaction state.
- Other/custom scenarios use the frontend engine in `frontend/src/engine/`.
- The backend can use a configured LLM provider for AI decisions. Full runs have a rule-based fallback when no provider is available; the single-turn practice endpoint requires a provider.
- MongoDB stores session records when reachable. Startup continues without it, but session persistence and session routes then fail as documented.
- The outcome screen builds JSON, CSV, or PDF exports in the frontend.
- Optional Deepgram voice routes provide status, batch/live transcription, buffered playback, and streamed speech.

The screen names and flow are in [User guide](USER_GUIDE.md). The code paths are mapped in [System architecture](SYSTEM_ARCHITECTURE.md) and [Frontend architecture](FRONTEND_ARCHITECTURE.md). See the [project report](PROJECT_REPORT.md) for a consolidated implementation summary.

## Repository map

| Path | Responsibility |
| --- | --- |
| `frontend/src/features/` | User-facing screens and features |
| `frontend/src/engine/` | Browser simulation, evaluation, and analytics |
| `frontend/src/hooks/useSimulation.ts` | Selects the local, full-run, or backend-turn path |
| `frontend/src/lib/backendAdapter.ts` | Maps UI scenario/term data to API contracts |
| `frontend/src/lib/export/` | Export data, JSON, CSV, and PDF generation |
| `backend/app/api/` | FastAPI route handlers |
| `backend/app/schemas/` and `models/` | Request and domain validation |
| `backend/app/engine/` | Negotiation orchestration, decisions, validation, and analytics |
| `backend/llm_wording_engine/` | Provider clients and wording generation |
| `backend/app/services/` | Session persistence service |
| `docs/` | Source-backed documentation and Mermaid diagrams |

## Runtime limits visible in source

The service has no authentication or per-user ownership model. Session records are globally listable and mutable through the API. Replay supports scrubbing, playback, round jumps, perspective views, concession review, and limited browser-engine snapshot forks. Saved-session and backend Simulation replay remain read-only because they do not include engine snapshots. The images under `digitalDiagramsAnnika/` are concept and wireframe references, not an as-built specification.
