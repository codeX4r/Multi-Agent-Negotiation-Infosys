# Project implementation audit

This audit records implementation visible in the current repository. It replaces
proposal-style milestone estimates and historical test output. A status marked
complete means the corresponding source path exists; it does not imply that an
external provider, MongoDB, or deployment environment was tested.

## Summary

| Area | Status |
| --- | --- |
| FastAPI application and route mounting | Implemented |
| Negotiation orchestration | Implemented |
| Vendor, job, and budget scenarios | Implemented |
| Simulation complete-run flow | Implemented |
| Practice single-turn flow | Implemented |
| LLM provider abstraction | Implemented |
| Rule-based full-run fallback | Implemented |
| Message intent, mediation, and deadlock helpers | Implemented |
| Optional MongoDB session storage | Implemented |
| Next.js setup and arena workflow | Implemented |
| Browser custom-scenario engine | Implemented |
| JSON, CSV, and PDF export | Implemented |
| Deepgram voice status/STT/TTS | Implemented |
| Replay transcript, playback, perspectives, concession review | Implemented |
| Replay fork | Implemented for running browser-engine snapshots only |
| Replay fork for saved sessions or backend Simulation | Not available; no engine snapshots are persisted |
| Authentication and authorization | Not implemented |
| Backend turn/report session wrappers | Not implemented; frontend helpers are not active routes |

## Backend

The backend application is initialized in `backend/app/main.py`. It mounts
health, negotiation, session, and voice routers below `/api/v1`, configures
CORS, lifecycle database access, and shared exception handlers.

Implemented negotiation routes include complete runs, server-sent run streaming,
single turns, intent classification, analysis, mediation, deadlock checks,
wording, and voice operations.

The core engine contains scenario models, orchestrator code, utility evaluation,
validation, provider integration, session services, and LLM wording support.

## Frontend

The frontend is organized under `frontend/src/features/` and provides Home,
Mode, Scenario, Setup, Briefing, Arena, Outcome, and Replay screens. Zustand
stores hold UI state, negotiation configuration, and active session state.

The built-in scenario flow selects the backend for complete Simulation runs and
Practice AI turns. Custom configurations use the browser engine in
`frontend/src/engine/`. API mapping and frontend/backend field conversion are
implemented in `frontend/src/lib/backendAdapter.ts`.

## Persistence

MongoDB is optional for startup. Session CRUD and count, summary, and statistics
routes require a live database connection. Completed backend runs attempt a
best-effort session save. Session records do not have authentication or user
ownership boundaries.

## Testing

The repository includes backend unit tests, wording-engine tests, frontend unit
tests, and Playwright end-to-end specifications. The exact suites and commands
are recorded in [Testing](TESTING.md). Provider and database tests may require
mocking or live configuration.

## Known boundaries

- The public API has no authentication or authorization.
- Practice mode AI turns require a supported provider.
- MongoDB is required for session history and saved-session operations.
- Replay scrubbing, playback, round jumps, participant perspectives, and
  concession-change review work from transcript data. Forking requires a
  running browser-engine snapshot; archived and backend Simulation sessions
  remain read-only.
- Concept wireframes under `docs/digitalDiagramsAnnika/` are design references,
  not proof of additional runtime behavior.
- Session-turn/report helper routes referenced by frontend code do not exist in
  the current FastAPI route set.
