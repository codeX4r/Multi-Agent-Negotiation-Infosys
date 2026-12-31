# Frontend architecture

```mermaid
flowchart TD
  Page[app/page.tsx and ScreenRouter] --> Home[Home]
  Page --> Wizard[Mode, scenario, setup, briefing]
  Page --> Arena[Arena]
  Page --> Outcome[Outcome]
  Page --> Replay[Replay]
  Home --> UIStore[ui-store]
  Wizard --> ConfigStore[config-store]
  Arena --> SessionStore[session-store]
  Arena --> Hook[useSimulation]
  Hook -->|custom configuration| LocalEngine[Browser engine]
  Hook -->|built-in simulation| StreamAdapter[Streaming run adapter]
  Hook -->|built-in practice| TurnAdapter[Step, mediation, deadlock, analysis]
  StreamAdapter --> APIClient[api-client and backend adapter]
  TurnAdapter --> APIClient
  APIClient --> API[FastAPI /api/v1]
  Home --> Saved[Saved sessions modal]
  Saved --> APIClient
  Outcome --> Exports[Client JSON, CSV, PDF writers]
  Outcome --> Replay
  Replay --> Timeline[Scrub, play, round jumps, perspective]
  Replay -->|local running snapshots only| Fork[Fork into new arena run]
```

Built-in Simulation sends a full negotiation to the streaming endpoint.
Built-in Practice calls the backend for each AI turn and for mediation,
deadlock checks, and analysis. Custom configurations use the local engine.

The active session store is in memory; the configuration store persists setup
state in browser storage. Replay supports timeline scrubbing, playback, round
jumps, and participant perspectives for available transcript data. Forking
requires a running local-engine snapshot. Saved-session and backend Simulation
replays are read-only. Session turn and report wrappers do not have matching
backend routes and are not part of this active path.
