# Frontend architecture

`frontend/src/app/page.tsx` is the client entry point and renders the selected screen. `useUIStore` owns screen and modal state; `useConfigStore` owns the editable setup and persists configuration in browser storage; `useSessionStore` holds the active negotiation in memory.

```mermaid
flowchart TD
  Page[app/page.tsx] --> Features[features: Home / Mode / Scenario / Setup / Briefing / Arena / Outcome / Replay]
  Features --> Stores[Zustand UI, config, session stores]
  Stores --> Hook[hooks/useSimulation.ts]
  Hook --> Engine[engine: local custom-scenario simulation]
  Hook --> Adapter[lib/backendAdapter.ts]
  Adapter --> Client[lib/api-client.ts]
  Hook --> BackendAPI[built-in full run or single Practice turn]
  Features --> Export[lib/export: model, JSON, CSV, PDF]
  Features --> SessionAPI[features/sessions/session-api.ts]
```

The active built-in scenario flows use the backend: Simulation sends one complete run; Practice sends one AI turn per backend request while the human and visible transcript stay in browser state. Configurations outside the built-in scenario set use the local engine. `backendAdapter.ts` converts frontend issue identifiers and terms to backend schemas.

Some screen components are selectable by the screen switch but are not reached by the main user flow. `BackendSimulationScreen.tsx` is imported by `page.tsx`, but the current mode flow runs built-in Simulation from the Arena instead of navigating to that screen. `session-api.ts` also contains wrappers for `/turns` and `/report` paths that the backend does not implement. Do not treat those helpers as active capabilities.
