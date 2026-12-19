# As-built diagrams

These Mermaid diagrams describe current behavior from `frontend/src/` and `backend/app/`. The source in each `.md` file is canonical and renders in Mermaid-capable Markdown viewers.

1. [System architecture](system-architecture.md) — browser, API, local engine, providers, and storage.
2. [Frontend architecture](frontend-architecture.md) — screens, stores, simulation hook, adapters, and exports.
3. [Backend architecture](backend-architecture.md) — router, service, engine, wording, provider, and Mongo paths.
4. [Multi-agent architecture](multi-agent-architecture.md) — parties, decisions, and orchestration.
5. [Agent decision flow](agent-decision-flow.md) — decision generation and validation boundary.
6. [Negotiation lifecycle](negotiation-lifecycle.md) — offer approval, countering, and termination.
7. [Simulation sequence](simulation-mode-sequence.md) — built-in AI-versus-AI full run.
8. [Practice sequence](practice-mode-sequence.md) — browser-held user interaction and backend AI turns.
9. [API request flow](api-request-flow.md) — HTTP route processing and optional saves.
10. [Prompt execution flow](prompt-execution-flow.md) — decision prompt versus wording prompt.
11. [Database model](database-model.md) — persisted session fields and routes.
12. [User navigation](user-navigation-flow.md) — implemented screens and modal/replay limits.

The sibling `.png` files are older static renderings; they can clip long labels and do not update from Mermaid source. Treat the Markdown diagrams as the current diagrams. Historical concept and wireframe images are documented separately in [digitalDiagramsAnnika](../digitalDiagramsAnnika/README.md).
