# User navigation flow

```mermaid
flowchart TD
  Home[Home]
  Mode[Mode selection]
  Scenario[Scenario selection]
  Setup[Table setup]
  Briefing[Briefing]
  Arena[Arena]
  Outcome[Outcome]
  Replay[Replay screen]
  Saved[Saved sessions modal]
  Home -->|new negotiation| Mode
  Mode --> Scenario
  Scenario --> Setup
  Setup --> Briefing
  Briefing --> Arena
  Arena --> Outcome
  Outcome -->|replay| Replay
  Replay -->|back| Outcome
  Home -->|saved sessions| Saved
  Home -->|quick demo| Arena
```

`page.tsx` switches among screens; Home opens saved sessions as a modal. The Replay screen is present, but timeline, playback, perspective, fork, and export controls are placeholders. The wireframe images show earlier ideas and are not the interaction contract.
