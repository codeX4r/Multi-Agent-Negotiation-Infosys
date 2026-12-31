# Backend architecture

```mermaid
flowchart TD
  Main[FastAPI app and lifespan] --> Health[Health router]
  Main --> Negotiation[Negotiation router]
  Main --> Sessions[Session router]
  Main --> Voice[Voice router]
  Negotiation --> Schemas[Pydantic schemas]
  Negotiation --> Service[Negotiation service]
  Service --> Orchestrator[Orchestrator]
  Orchestrator --> Agent[LLMAgent]
  Agent --> Provider[Provider wrapper]
  Provider --> LLMClient[Gemini, Claude, OpenAI, Ollama clients]
  Agent --> Validation[Decision parsing and validation]
  Orchestrator --> Rules[Utility evaluation and safe fallback]
  Orchestrator --> Deadlock[Deadlock detector]
  Deadlock --> Mediator[Single mediator intervention]
  Negotiation --> Practice[Step, intent, analysis, deadlock check]
  Practice --> Agent
  Practice --> MediatorAPI[Mediation service]
  Negotiation --> Wording[Separate wording route and engine]
  Sessions --> SessionService[Session service]
  SessionService --> Mongo[(MongoDB)]
  Negotiation -->|run result save| SessionService
  Voice --> Deepgram[Deepgram transcription and speech]
```

The full-run route can use rule-based decisions without a provider and safe,
validated fallback decisions after some provider or response failures. The
single-turn route requires a provider. Streaming runs emit transcript, turn
text, and round-metric events. MongoDB is optional at startup; session
operations require a live connection. Voice operations require a Deepgram key.
