# HTTP API contract

This page summarizes the API currently implemented by `backend/app/api/routes/`. The running FastAPI OpenAPI schema at `/openapi.json` and interactive reference at `/docs` are the final authority for field-level schemas. Routes are mounted at `/api/v1` by `backend/app/main.py`.

## Endpoints

| Method | Path | Request | Result |
|---|---|---|---|
| GET | `/api/v1/health` | none | Service health JSON |
| POST | `/api/v1/negotiate/run` | `RunRequest` | Completed result matching `NegotiationResponse`; session save is attempted in a background task |
| POST | `/api/v1/negotiate/run/stream` | `RunRequest` | Server-Sent Events: `transcript`, `turn_text`, and `round_metrics` progress events, then `result` or terminal `error` |
| POST | `/api/v1/negotiate/step` | `StepRequest` | One turn as `StepResponse`; returns `503` when the LLM provider is unavailable |
| POST | `/api/v1/negotiate/message-intent` | `MessageIntentRequest` | Rule-based common cases; an LLM classifies ambiguous text |
| POST | `/api/v1/negotiate/analyze` | `AnalyzeRequest` | `{zopa, pareto}`; `pareto` is null when `final_terms` is omitted |
| POST | `/api/v1/negotiate/mediate` | `MediationRequest` | Validated LLM recommendation, with calculated compromise fallback |
| POST | `/api/v1/negotiate/deadlock-check` | `DeadlockCheckRequest` | Deadlock assessment for the current negotiation state |
| POST | `/api/v1/negotiate/wording` | `WordingRequest` | `{message, source, provider, model, token_usage}`; message may be null on fallback |
| POST | `/api/v1/sessions` | `NegotiationSessionCreate` | Stored session, status `201`; requires MongoDB |
| GET | `/api/v1/sessions` | `scenario?`, `outcome?`, `limit?` (1–100, default 50), `skip?` (default 0) | Session array; requires MongoDB |
| GET | `/api/v1/sessions/count` | none | Total session count; requires MongoDB |
| GET | `/api/v1/sessions/summaries` | `skip?`, `limit?` | Session summary array; requires MongoDB |
| GET | `/api/v1/sessions/stats` | none | Aggregated session statistics; requires MongoDB |
| GET | `/api/v1/sessions/{session_id}` | Mongo document id | Stored session or `404`; requires MongoDB |
| PATCH | `/api/v1/sessions/{session_id}` | JSON object of updates | Updated session or `404`; requires MongoDB |
| DELETE | `/api/v1/sessions/{session_id}` | Mongo document id | Empty response, status `204`, or `404`; requires MongoDB |
| GET | `/api/v1/voice/status` | none | Deepgram voice feature availability and model metadata |
| POST | `/api/v1/voice/transcribe` | Raw audio body; optional `scenario` query | Transcript JSON, or `503` if Deepgram is not configured |
| POST | `/api/v1/voice/speak` | `{text, speaker_id?}` | Buffered MP3 audio |
| GET | `/api/v1/voice/speak/stream` | `text`, optional `speaker_id` | Streamed MP3 audio |
| WebSocket | `/api/v1/voice/stream` | Browser PCM plus `scenario` query | Live interim/final transcription JSON |

The root path redirects to `/docs`; `/demo` serves the standalone HTML demo. They are not `/api/v1` endpoints.

The streaming negotiation endpoint emits `transcript` entries as the
orchestrator appends them. It can also emit `turn_text` deltas and
`round_metrics`. The final `result` contains the completed response. An
`error` event ends the stream when the run fails.

## Shared domain constraints

- Supported scenario IDs are `vendor`, `job`, and `budget`.
- Run requests may omit `config`; otherwise its issue IDs must match the selected scenario.
- Step and analyze requests require a complete `config` with issue IDs matching the scenario.
- Run `max_rounds` is between 1 and 100 (default 12). Each party uses a `Personality` of `aggressive`, `collaborative`, or `risk_averse`.
- Term ranges, steps, party completeness, opener identity, and budget constraints are validated by Pydantic/domain validators. Budget allocations are in INR lakh and must satisfy `eng + mkt + ops = 50`.
- Internal term names can differ from frontend IDs; the adapter maps fields such as `delivery` to `delivery_days`, `warranty` to `warranty_months`, and `payment` to `payment_days`.

## Failure behavior

FastAPI/Pydantic rejects invalid request bodies with `422`. Session routes return `503` if MongoDB is unavailable, `404` for missing records, and `204` for a successful delete. `/negotiate/step` converts an unavailable provider to `503`. `/negotiate/run` does not fail solely because its best-effort background persistence fails.

Clear negotiation-related messages and obvious greetings/off-topic text use
rule-based intent classification. Ambiguous messages require a provider;
provider absence returns `503`, and classifier failure returns `502`.

Mediation tries the configured LLM first and calculates a compromise when
provider or proposal generation fails. The mediation request returns an error
when no valid compromise can be constructed.

Voice endpoints require `DEEPGRAM_API_KEY`. `/voice/transcribe` accepts a raw
audio or WebM body up to 10 MB. `/voice/speak/stream` streams MP3 bytes and
`/voice/stream` accepts live browser PCM for Deepgram Nova-3 transcription.

There is no authentication or authorization middleware in the current API. CORS defaults to the two localhost frontend origins and can be replaced with a comma-separated `CORS_ORIGINS` environment variable.

## Source of truth

- Route behavior: `backend/app/api/routes/`
- Request schemas: `backend/app/schemas/negotiation.py`
- Session schemas: `backend/app/models/session.py`
- Domain validation: `backend/app/models/negotiation.py` and `backend/app/engine/validation.py`
- Frontend mapping: `frontend/src/lib/backendAdapter.ts`
