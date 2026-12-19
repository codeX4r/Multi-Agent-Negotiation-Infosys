# Built-in Practice sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Arena and session store
  participant API as POST /api/v1/negotiate/step
  participant Engine as Backend single-turn engine
  participant Provider as LLM provider
  User->>UI: Submit a message or structured action
  Note over UI: Human action and public transcript stay in browser state
  UI->>API: scenario, config, current party, current offer, history
  API->>Engine: validate request and build acting context
  Engine->>Provider: request one AI decision
  Provider-->>Engine: structured decision
  Engine-->>API: validated turn and token usage
  API-->>UI: transcript entry and updated offer state
  UI->>User: Render the AI response
  Note over API,Provider: Missing provider returns HTTP 503
  UI->>API: POST /api/v1/sessions when session is saved
```

The browser owns the ongoing Practice session and requests one backend turn at a time. The session save is a separate request and requires MongoDB.
