# API request flow

```mermaid
sequenceDiagram
  participant Browser as Frontend
  participant API as FastAPI /api/v1
  participant Schema as Pydantic schemas
  participant Service as Route/service
  participant Engine as Engine
  participant Mongo as MongoDB
  Browser->>API: HTTP request
  API->>Schema: Parse and validate body
  alt invalid request
    Schema-->>Browser: 422 validation response
  else negotiate/run
    Schema->>Service: Valid RunRequest
    Service->>Engine: Full negotiation
    Engine-->>Browser: Result, transcript, analytics
    Service-)Mongo: Best-effort background save
  else negotiate/step
    Schema->>Service: Valid StepRequest
    Service->>Engine: One LLM-backed turn
    Engine-->>Browser: Step result or 503 if provider unavailable
  else sessions
    Schema->>Service: Session operation
    Service->>Mongo: CRUD or stats query
    Mongo-->>Browser: Record/result or 503
  end
```

Routes are in `backend/app/api/routes/`; current paths and status behavior are listed in [API contract](../API_CONTRACT.md).
