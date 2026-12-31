# Negotiation Arena — Project Report

## Abstract

Negotiation Arena is a web application for practicing and observing multi-party negotiations. Its implementation combines a Next.js interface, a FastAPI negotiation service, an optional LLM provider layer, a browser-side simulation engine, MongoDB session storage, and client-side report exports. This report describes the current repository implementation; it does not treat the retained design sketches as shipped functionality.

## Problem and objectives

Negotiation exercises involve competing priorities, changing offers, and hard limits. The project provides a way to configure parties and scenarios, observe a full AI negotiation, or take part in a Practice session. The main engineering objectives visible in the source are:

- Keep scenario, party, offer, and action data validated at the API boundary.
- Separate orchestration and utility evaluation from LLM response generation.
- Support both complete AI runs and one-turn AI responses.
- Allow the frontend to run configurations that the backend does not support.
- Preserve completed sessions when MongoDB is available and provide portable browser-generated exports.

## Implemented scope

| Area | Current implementation |
| --- | --- |
| Web client | Next.js screens for home, mode, scenario, setup, briefing, arena, outcome, and replay |
| Built-in scenarios | `vendor`, `job`, and `budget`, with scenario-specific issues, ranges, steps, and party profiles |
| Simulation | Built-in Simulation submits a full negotiation to the backend; custom configurations use the browser engine |
| Practice | Built-in Practice requests each AI turn from the backend and retains the human/public session flow in browser state |
| Decisions | Structured LLM agent response with parsing and validation; full-run rule-based fallback when no provider is available |
| Analysis | Utility, satisfaction, ZOPA/Pareto, transcript, and deadlock data where supported by the selected path |
| Persistence | Optional MongoDB session collection and session management API |
| Reporting | Outcome screen exports session data as JSON, CSV, or PDF |

Replay supports transcript scrubbing, timed playback, round jumps, participant perspectives, and concession-change review. Forking can resume a running browser-engine snapshot, but backend Simulation runs and archived saved sessions do not include forkable snapshots. Replay has no report export action; use the Outcome export menu. Session-turn/report wrappers have no matching backend routes and are not part of the active flow.

## Architecture and execution paths

```mermaid
flowchart LR
  User --> Frontend[Next.js UI and Zustand state]
  Frontend --> Hook[useSimulation]
  Hook -->|custom configuration| BrowserEngine[Browser engine]
  Hook -->|built-in Simulation| Run[POST /api/v1/negotiate/run]
  Hook -->|built-in Practice turn| Step[POST /api/v1/negotiate/step]
  Run --> API[FastAPI and Pydantic validation]
  Step --> API
  API --> Orchestrator[Backend negotiation engine]
  Orchestrator --> Provider[Configured LLM provider]
  Orchestrator --> Fallback[Rule-based full-run decision]
  API --> Sessions[Session service]
  Sessions --> Mongo[(MongoDB)]
  Frontend --> Export[JSON / CSV / PDF]
```

The frontend adapter translates UI scenario and term names to backend schema names. The backend orchestrator owns party order, the current offer, approvals, rounds, transcript, and terminal outcome. The decision prompt and the separate wording prompt use distinct code paths. Requests and model responses are validated before state changes.

## Domain and data constraints

Backend requests accept only the three built-in scenario IDs and require matching issue sets. Negotiation configurations contain two to five parties. Issue values must meet scenario ranges and steps. The budget scenario enforces the shared INR 50 lakh total across `eng`, `mkt`, and `ops`. A deal requires approval of the same current offer by all configured parties. A full run returns its outcome, transcript, terms when agreed, satisfaction, analytics, and token totals where reported.

MongoDB stores sessions in `negotiation_sessions` in the `negotiation_arena` database by default. The model includes scenario/configuration, outcome, rounds, transcript, parties, analytics, and timestamps. Token totals are part of negotiation responses when available; they are not fields on the stored session model. Startup continues if MongoDB is unavailable, but session management endpoints require a live connection.

## HTTP interface

The API is mounted at `/api/v1` and currently implements:

| Method | Route | Use |
| --- | --- | --- |
| GET | `/api/v1/health` | Health check |
| POST | `/api/v1/negotiate/run` | Complete negotiation; save is best-effort |
| POST | `/api/v1/negotiate/run/stream` | Complete negotiation delivered as Server-Sent Events |
| POST | `/api/v1/negotiate/step` | One LLM-backed Practice turn; provider required |
| POST | `/api/v1/negotiate/message-intent` | Classify human Practice text |
| POST | `/api/v1/negotiate/analyze` | ZOPA and Pareto analysis |
| POST | `/api/v1/negotiate/mediate` | Generate a mediated recommendation |
| POST | `/api/v1/negotiate/deadlock-check` | Assess deadlock risk and state |
| POST | `/api/v1/negotiate/wording` | Separate wording generation with fallback metadata |
| POST / GET | `/api/v1/sessions` | Create or list stored sessions |
| GET | `/api/v1/sessions/count` | Return the total session count |
| GET | `/api/v1/sessions/summaries` | Return paginated session summaries |
| GET | `/api/v1/sessions/stats` | Session statistics |
| GET / PATCH / DELETE | `/api/v1/sessions/{session_id}` | Read, update, or delete a stored session |
| GET / POST / WebSocket | `/api/v1/voice/*` | Voice status, transcription, speech, streaming TTS/STT |

Exact request fields and status behavior are in [API contract](API_CONTRACT.md). The running OpenAPI document is available from the backend at `/openapi.json`.

## Local operation

Follow [Installation](INSTALLATION.md). In short, install `backend/requirements.txt`, configure `backend/.env`, and start Uvicorn on port 8000; in a second terminal install frontend dependencies and run `npm run dev` on port 3000. MongoDB is optional except for saved-session operations. A provider key is needed for Practice AI turns; full runs can use the rule-based fallback.

## Verification

The repository contains backend tests, wording-engine tests, frontend unit tests, and Playwright end-to-end tests. Their locations and commands are documented in [Testing](TESTING.md). No test run is claimed by this report; execute the suites against the current checkout before using it as a verification record.

## Security and limitations

The API currently has no authentication, authorization, per-user session ownership, or tenant boundary. Session records are shared by all callers who can reach the service; CORS is not access control. Agent-private negotiation profiles are sent to the selected provider in decision prompts. Keep the API on a trusted network and review provider data handling before using sensitive information.

Current limitations are visible in source: backend Simulation replay is read-only because the backend does not persist engine snapshots; saved session replay also has no snapshots to fork; the standalone `BackendSimulationScreen` can be rendered by the screen switch but the main mode flow does not navigate to it; and `session-api.ts` includes wrappers for turn/report endpoints not implemented by the backend. MongoDB persistence is best-effort for full runs and unavailable when the database cannot connect.

## Conclusion

The repository implements the core negotiation workflow with explicit validation, separate decision and wording paths, optional persistence, and browser exports. Its most important operational boundary is access control: the service and session API are currently suitable only for trusted environments. For detailed implementation and design-source distinctions, continue with the [documentation index](README.md) and [as-built diagrams](diagram/README.md).
