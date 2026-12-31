# API request flow

```mermaid
sequenceDiagram
  participant Browser as Frontend
  participant API as FastAPI /api/v1
  participant Schema as Pydantic schemas
  participant Service as Route and service
  participant Engine as Negotiation engine
  participant Provider as LLM or Deepgram
  participant Mongo as Optional MongoDB
  Browser->>API: HTTP or WebSocket request
  API->>Schema: Parse and validate HTTP body
  alt Invalid HTTP body
    Schema-->>Browser: 422 validation response
  else Complete run
    Schema->>Service: Valid RunRequest
    Service->>Engine: Run full negotiation
    loop Progress events
      Engine-->>Service: transcript, turn text, round metrics
      Service-->>Browser: SSE event
    end
    Engine-->>Service: Final result
    Service-->>Browser: SSE result or JSON response
    Service-)Mongo: Best-effort session save
  else Practice turn or mediation
    Schema->>Service: Valid operation request
    Service->>Engine: One turn or recommendation
    Engine->>Provider: Provider request when needed
    Provider-->>Engine: Model output
    Engine-->>Browser: Validated response or explicit provider error
  else Session operation
    Service->>Mongo: CRUD, count, summary, or stats
    Mongo-->>Browser: Record/result, 404, or 503
  else Voice operation
    Service->>Provider: Deepgram STT/TTS request
    Provider-->>Browser: Transcript or audio bytes
  end
```

Routes are in `backend/app/api/routes/`. Session operations fail with HTTP 503
when MongoDB is unavailable. Voice operations require Deepgram configuration.
See the [API contract](../API_CONTRACT.md) for route names and response details.
