# Built-in Simulation sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Next.js Arena
  participant API as POST /api/v1/negotiate/run
  participant Engine as Backend orchestrator
  participant Provider as LLM provider
  participant DB as MongoDB
  User->>UI: Start built-in Simulation
  UI->>API: scenario, config, opener, round limit
  API->>Engine: validate and run full negotiation
  loop turns until terminal state or round limit
    Engine->>Provider: request decision when configured
    Provider-->>Engine: structured decision
    Note over Engine: Without provider, full run uses rule-based decisions
  end
  Engine-->>API: outcome, transcript, analytics, usage
  API-->>UI: negotiation result
  API-)DB: best-effort session save
  UI->>User: Play transcript and show outcome
```

The save is best-effort; the negotiation response does not depend on database availability. This sequence describes the built-in Simulation path selected by `useSimulation.ts`.
