# As-built diagrams

These Mermaid diagrams describe current behavior from `frontend/src/` and `backend/app/`. The source in each `.md` file is canonical and renders in Mermaid-capable Markdown viewers. Each sibling PNG is rendered from its source for viewers that do not render Mermaid. Regenerate the PNG after changing its diagram source.

1. [System architecture](system-architecture.md): browser, API, local engine, providers, voice, and storage
2. [Frontend architecture](frontend-architecture.md): screens, stores, adapters, execution paths, exports, and replay
3. [Backend architecture](backend-architecture.md): routers, services, engine, providers, voice, and MongoDB
4. [Multi-agent architecture](multi-agent-architecture.md): party context, decisions, approval, mediation, and outcomes
5. [Agent decision flow](agent-decision-flow.md): structured response validation, retries, and fallback
6. [Negotiation lifecycle](negotiation-lifecycle.md): offer versions, approvals, deadlock, mediation, and termination
7. [Simulation sequence](simulation-mode-sequence.md): built-in AI-versus-AI streaming run
8. [Practice sequence](practice-mode-sequence.md): browser-held user turns and backend AI support
9. [API request flow](api-request-flow.md): validation, SSE, sessions, providers, and voice
10. [Prompt execution flow](prompt-execution-flow.md): decision prompt and separate wording prompt
11. [Database model](database-model.md): persisted session fields and routes
12. [User navigation](user-navigation-flow.md): implemented screens, replay, and navigation limits
13. [Replay behavior](replay-flow.md): transcript playback, perspectives, and fork availability
14. [Voice flow](voice-api-flow.md): batch/live speech input and buffered/streamed speech output

Review the Markdown sources for the current contract. PNGs can clip long labels. Historical concept and wireframe images are documented separately in [digitalDiagramsAnnika](../digitalDiagramsAnnika/README.md).
