# Frontend architecture

```mermaid
flowchart TD
  Page[app/page.tsx] --> Home[Home and mode screens]
  Page --> Setup[Scenario, setup, briefing]
  Page --> Arena[Arena and outcome]
  Page --> Replay[Replay screen]
  Home --> UIStore[ui-store]
  Setup --> ConfigStore[config-store]
  Arena --> SessionStore[session-store]
  Arena --> Hook[useSimulation]
  Hook --> LocalEngine[engine/* for custom configs]
  Hook --> Adapter[lib/backendAdapter]
  Adapter --> Client[lib/api-client]
  Client --> API[FastAPI /api/v1]
  Outcome --> Export[lib/export JSON / CSV / PDF]
  Home --> Saved[Saved sessions modal]
  Saved --> Client
```

The built-in Simulation path posts a full negotiation. The built-in Practice path posts one AI turn at a time. The local engine runs custom configurations. The session store is in-memory; the config store persists setup state. Some screen components and session API wrappers are not currently wired to routes; consult `page.tsx` and the API contract before relying on them.
