# API documentation

The FastAPI service mounts health, negotiation, session, and voice routers under `/api/v1`. For the live schema, run the backend and open `http://localhost:8000/docs` (Swagger UI), `http://localhost:8000/redoc`, or `http://localhost:8000/openapi.json`.

See [HTTP API contract](API_CONTRACT.md) for endpoint purposes, request requirements, status behavior, and source locations. That contract summarizes the checked-in code; the running OpenAPI schema is authoritative for exact JSON field types and optionality.

## Current routes

| Method | Path | Database needed | Provider needed |
|---|---|---:|---:|
| GET | `/api/v1/health` | No | No |
| POST | `/api/v1/negotiate/run` | No (best-effort save) | No; uses provider when configured |
| POST | `/api/v1/negotiate/run/stream` | No (best-effort save) | No; uses provider when configured |
| POST | `/api/v1/negotiate/step` | No | Yes |
| POST | `/api/v1/negotiate/message-intent` | No | Only ambiguous text needs a provider |
| POST | `/api/v1/negotiate/analyze` | No | No |
| POST | `/api/v1/negotiate/mediate` | No | No; calculates a fallback compromise |
| POST | `/api/v1/negotiate/deadlock-check` | No | No |
| POST | `/api/v1/negotiate/wording` | No | Provider dependent; returns fallback metadata when unavailable |
| POST, GET | `/api/v1/sessions` | Yes | No |
| GET | `/api/v1/sessions/count` | Yes | No |
| GET | `/api/v1/sessions/summaries` | Yes | No |
| GET | `/api/v1/sessions/stats` | Yes | No |
| GET, PATCH, DELETE | `/api/v1/sessions/{session_id}` | Yes | No |
| GET | `/api/v1/voice/status` | No | No |
| POST | `/api/v1/voice/transcribe` | No | Deepgram key required |
| POST | `/api/v1/voice/speak` | No | Deepgram key required |
| GET | `/api/v1/voice/speak/stream` | No | Deepgram key required |
| WebSocket | `/api/v1/voice/stream` | No | Deepgram key required |

No authentication layer is implemented. Session routes therefore should only be exposed to trusted clients in deployments that require access control.
