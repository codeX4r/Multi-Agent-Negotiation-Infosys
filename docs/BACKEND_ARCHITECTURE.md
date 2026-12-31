# Backend architecture

`backend/app/main.py` creates the FastAPI app, opens and closes the optional MongoDB connection through lifespan hooks, installs CORS and error handlers, and mounts routers below `/api/v1`.

```mermaid
flowchart TD
  Main[app/main.py] --> Routes[health / negotiation / sessions routes]
  Routes --> Schemas[Pydantic request and response schemas]
  Routes --> NegotiationService[negotiation_service.py]
  NegotiationService --> Orchestrator[engine/orchestrator.py]
  Orchestrator --> Agent[engine/llm_agent.py]
  Agent --> Provider[engine/llm_provider.py]
  Provider --> Clients[llm_wording_engine/llm_client.py]
  Orchestrator --> Eval[evaluation / validation / deadlock / analytics]
  Routes --> Wording[app/llm_wording.py]
  Wording --> WordingEngine[llm_wording_engine/engine.py]
  Routes --> SessionService[services/session_service.py]
  SessionService --> DB[(MongoDB)]
```

`POST /negotiate/run` calls the negotiation service and schedules a best-effort save; `/negotiate/run/stream` emits transcript and result events. `POST /negotiate/step` executes one LLM turn, while message-intent, mediation, and deadlock-check routes serve specialized Practice flows. `/analyze` calculates ZOPA/Pareto information and `/wording` invokes the separate wording engine.

The voice router exposes status, batch transcription, buffered speech, streamed MP3 speech, and a live WebSocket transcription stream. Voice operations require `DEEPGRAM_API_KEY`.

Session routes use MongoDB and return `503` when the connection is not initialized. Count and summary helpers supplement create, list, read, update, and delete operations.

The backend sources are under `backend/app/`; exact route behavior is summarized in [API contract](API_CONTRACT.md). Provider selection and offline behavior are documented in [LLM integration](LLM_INTEGRATION.md).
