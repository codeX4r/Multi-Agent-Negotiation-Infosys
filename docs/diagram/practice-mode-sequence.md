# Built-in Practice sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Arena and browser engine
  participant Adapter as Backend adapter
  participant API as FastAPI Practice routes
  participant Engine as Backend turn and mediation engines
  participant Provider as LLM provider
  participant DB as MongoDB
  User->>UI: Submit a message or structured action
  UI->>UI: Classify text intent when needed
  UI->>Adapter: Classify free-text message
  Adapter->>API: POST /api/v1/negotiate/message-intent
  API->>Provider: Classify message if provider is configured
  Provider-->>API: Intent and extracted action
  API-->>Adapter: Classification response
  Adapter-->>UI: Intent and offer/action data
  UI->>UI: Apply human action to browser session state
  UI->>Adapter: Request next configured AI turn
  Adapter->>API: POST /api/v1/negotiate/step
  API->>Engine: Validate request and build acting context
  Engine->>Provider: Request one AI decision
  Provider-->>Engine: structured decision
  Engine-->>API: validated decision and token use
  API-->>Adapter: AI action and proposed terms
  Adapter-->>UI: Mapped turn response
  UI->>UI: Update transcript, offer, and approvals
  opt Deadlock evaluation
    UI->>Adapter: Evaluate completed round
    Adapter->>API: POST /api/v1/negotiate/deadlock-check
    API-->>Adapter: Risk, stalled count, trigger decision
    Adapter-->>UI: Deadlock status
  end
  opt Mediation is triggered
    UI->>Adapter: Request mediator recommendation
    Adapter->>API: POST /api/v1/negotiate/mediate
    API->>Provider: Generate and validate recommendation
    Provider-->>API: Mediation proposal
    API-->>Adapter: Recommendation terms and analysis
    Adapter-->>UI: Mapped mediator offer
  end
  opt Analytics or persistence
    UI->>Adapter: Request outcome analytics
    Adapter->>API: POST /api/v1/negotiate/analyze
    API-->>Adapter: ZOPA and Pareto data
    Adapter-->>UI: Analytics result
    UI->>Adapter: Save completed session
    Adapter->>API: POST /api/v1/sessions
    API->>DB: Store session record
    DB-->>API: Stored session
    API-->>Adapter: Session response
    Adapter-->>UI: Save result
  end
  UI->>User: Render updated practice turn
```

The browser owns the Practice session and applies participant actions locally.
Backend requests provide AI turns and optional intent, deadlock, mediation, and
analytics support. `/negotiate/step` requires an LLM provider. Session saving
requires MongoDB and runs separately from turn generation.
