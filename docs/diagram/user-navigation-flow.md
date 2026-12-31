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
  Outcome -->|review transcript| Replay
  Replay -->|active session| Fork[Fork local engine snapshot]
  Fork --> Arena
  Replay -->|active session| Outcome
  Replay -->|saved replay| Home
  Home -->|saved sessions| Saved
  Saved -->|open stored transcript| Replay
  Home -->|quick demo| Arena
```

`ScreenRouter` displays the main workflow screens and Home opens saved sessions
in a modal. Replay supports scrubbing, playback, round jumps, participant
perspective, transcript review, and concession changes. Forking works only for
available running snapshots from the browser engine. Saved-session and backend
Simulation replays are read-only. Replay does not export reports; use the
Outcome export controls. Design sketches are not the interaction contract.
