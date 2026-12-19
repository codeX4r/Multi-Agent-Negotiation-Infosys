# System architecture

```mermaid
flowchart LR
  User --> Next[Next.js application]
  Next --> Stores[Config and session stores]
  Stores --> Hook[useSimulation]
  Hook -->|custom configuration| Local[Browser negotiation engine]
  Hook -->|built-in Simulation| Run[POST negotiate/run]
  Hook -->|built-in Practice AI turn| Step[POST negotiate/step]
  Run --> API[FastAPI /api/v1]
  Step --> API
  API --> Engine[Backend orchestrator]
  Engine --> Provider[LLM provider when configured]
  Engine --> Fallback[Rule-based full-run decisions]
  API --> Wording[Separate wording endpoint]
  Run -->|best-effort save| Mongo[(MongoDB sessions)]
  Next -->|practice/manual save| API
  API --> Mongo
  Next --> Export[JSON / CSV / PDF]
```

Custom frontend configurations use the browser engine. Built-in Simulation sends a full run to the backend. Built-in Practice asks the backend for an AI turn while the browser retains the user's messages and public session state. MongoDB is optional at startup but required by session endpoints.
