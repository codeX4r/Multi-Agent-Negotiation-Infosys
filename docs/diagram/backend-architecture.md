# Backend architecture

```mermaid
flowchart TD
  Main[FastAPI app and lifespan] --> Health[Health router]
  Main --> Negotiation[Negotiation router]
  Main --> Sessions[Session router]
  Negotiation --> Schemas[Pydantic schemas]
  Negotiation --> Service[Negotiation service]
  Service --> Orchestrator[Orchestrator]
  Orchestrator --> Decisions[LLMAgent and validation]
  Decisions --> Provider[Provider wrapper]
  Provider --> LLMClient[Gemini / Claude / OpenAI / Ollama clients]
  Orchestrator --> Rules[Evaluation and deadlock handling]
  Negotiation --> Wording[Separate wording service]
  Sessions --> SessionService[Session service]
  SessionService --> Mongo[(MongoDB)]
  Negotiation -->|run result save| SessionService
```

The full-run route may use rule-based decisions when there is no provider. The single-turn route requires an LLM. MongoDB is optional for startup; session operations require an active connection.
