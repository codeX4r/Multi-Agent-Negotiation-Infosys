# System architecture

The app has two execution paths. The frontend selects a built-in backend path for `vendor`, `job`, and `budget`: Simulation posts one complete run, while Practice posts each AI turn. Custom scenarios use the browser engine. The backend validates requests, runs the engine, and may persist sessions in MongoDB.

```mermaid
flowchart LR
  User --> UI[Next.js screens]
  UI --> State[Zustand config and session stores]
  State --> Hook[useSimulation]
  Hook -->|custom scenario| Local[frontend engine]
  Hook -->|built-in Simulation| Run[POST /api/v1/negotiate/run]
  Hook -->|built-in Practice AI turn| Step[POST /api/v1/negotiate/step]
  Run --> Routes[FastAPI routes and Pydantic schemas]
  Step --> Routes
  Routes --> Service[negotiation service]
  Service --> Engine[backend orchestrator]
  Engine --> Provider[LLM provider when configured]
  Engine --> Fallback[rule-based evaluation when no provider]
  Run -->|best-effort save| Sessions[session service]
  UI -->|save completed Practice/manual save| Sessions
  Sessions --> DB[(MongoDB negotiation_sessions)]
  UI --> Export[JSON / CSV / PDF export]
```

The practice route calls the LLM-backed single-turn operation and returns `503` if no provider is configured. The full-run path can run without a provider. The wording endpoint is separate from negotiation decisions.

See [frontend components](FRONTEND_ARCHITECTURE.md), [backend components](BACKEND_ARCHITECTURE.md), and [request contract](API_CONTRACT.md). Mermaid source for detailed flows is in [diagram/](diagram/README.md).
