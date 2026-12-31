# System architecture

This page explains how the browser, FastAPI service, negotiation engines,
providers, and session storage work together. Use the linked Mermaid diagrams
for detailed execution paths.

## Runtime components

| Component | Responsibility |
|---|---|
| Next.js browser app | Screens, setup state, live session display, replay, and exports |
| Browser engine | Runs custom configurations and owns Practice session progression |
| Backend adapter | Maps frontend issue/term names to API schemas and converts responses back |
| FastAPI service | Validates requests and routes negotiation, session, and voice operations |
| Backend engine | Runs full built-in negotiations and computes decisions, outcomes, and analytics |
| LLM provider layer | Sends structured decision, mediation, intent, or wording requests |
| MongoDB | Stores session history when the database is reachable |
| Deepgram | Provides optional speech transcription and synthesis |

## Negotiation execution paths

The browser chooses an engine path based on scenario and mode:

1. Built-in Simulation sends one full negotiation to `POST /api/v1/negotiate/run/stream`. The browser receives transcript, turn-text, and round-metric events, then a final result.
2. Built-in Practice uses the browser engine for participant actions and session progression. Backend calls provide AI turns and optional intent classification, deadlock checks, mediation, and analytics.
3. Custom configurations use the browser engine without the backend full-run endpoint.

The backend validates scenario configuration, issue ranges, steps, party values,
and scenario constraints before it applies agent decisions. A configured
provider supplies structured LLM decisions. Full runs can use rule evaluation
when no provider exists and a safe validated decision after some provider
failures. The Practice step endpoint returns HTTP 503 when no provider is
available.

## Session storage

MongoDB starts as an optional dependency. Full-run routes attempt a
best-effort session save after returning the negotiation result. Session CRUD,
history, counts, summaries, and statistics require a live MongoDB connection.
The browser keeps the active session in memory, so a page refresh does not
restore an unsaved negotiation.

## Voice and reports

Voice controls call the backend REST and WebSocket routes. The backend proxies
transcription and speech synthesis to Deepgram when `DEEPGRAM_API_KEY` is
configured. The frontend builds JSON, CSV, and PDF reports from session data.

## Access and privacy boundary

The API has no authentication, authorization, per-user ownership, or tenant
filter. CORS configuration does not protect direct API clients. Prompts can
contain private party goals, targets, weights, and walk-away values. Restrict
the service to trusted users and review provider privacy terms before sending
sensitive data.

## Detailed diagrams

- [As-built diagrams](diagram/README.md)
- [Backend architecture](BACKEND_ARCHITECTURE.md)
- [Frontend architecture](FRONTEND_ARCHITECTURE.md)
- [API contract](API_CONTRACT.md)
- [Database design](DATABASE_DESIGN.md)
