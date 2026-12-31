# Built-in Simulation sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Next.js Arena
  participant API as POST /api/v1/negotiate/run/stream
  participant Engine as Backend orchestrator
  participant Provider as LLM provider
  participant DB as MongoDB
  User->>UI: Start built-in Simulation
  UI->>API: scenario and validated config
  API->>Engine: Run negotiation with progress callbacks
  loop turns until terminal state or round limit
    Engine->>Provider: request decision when configured
    Provider-->>Engine: structured decision
    Note over Engine: Offline evaluation or validated fallback can handle unavailable decisions
    Engine-->>API: transcript, turn text, round metrics
    API-->>UI: SSE transcript, turn_text, round_metrics events
  end
  Engine-->>API: outcome, transcript, analytics, usage
  API-->>UI: SSE result event
  API-)DB: best-effort background session save
  UI->>User: Present streamed transcript and outcome
```

The frontend consumes Server-Sent Events (SSE) to update the transcript,
provisional metrics, and turn text before the final result arrives. The save is
best-effort and does not determine whether the negotiation response succeeds.
This sequence describes the built-in Simulation path in `useSimulation.ts`.
