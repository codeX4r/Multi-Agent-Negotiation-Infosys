# Replay flow

The Replay screen can inspect active or saved transcript data. Forking depends
on whether the active browser engine retained a running snapshot for that turn.

```mermaid
flowchart TD
  Source{Replay source}
  Active[Active browser session]
  Saved[Saved MongoDB session]
  Transcript[Transcript entries and scenario]
  Controls[Scrub, play, step, round jump]
  Perspective[Select participant perspective]
  Concessions[Show offer changes through selected turn]
  Snapshots{Running local engine snapshot exists?}
  Fork[Restore snapshot and return to Arena]
  ReadOnly[Keep replay read-only]
  Outcome[Outcome export menu]

  Source --> Active
  Source --> Saved
  Active --> Transcript
  Saved --> Transcript
  Transcript --> Controls
  Transcript --> Perspective
  Transcript --> Concessions
  Active --> Snapshots
  Saved --> ReadOnly
  Snapshots -->|yes| Fork
  Snapshots -->|no| ReadOnly
  ReadOnly --> Outcome
```

Active and saved replays support transcript navigation and participant
perspective. Forking works only for a running browser-engine snapshot. Backend
Simulation runs and archived saved sessions do not store engine snapshots.
Replay has no export action; return to Outcome to download JSON, CSV, or PDF.

Source: `frontend/src/features/replay/ReplayScreen.tsx`,
`frontend/src/features/replay/replay-model.ts`, and
`frontend/src/hooks/useSimulation.ts`.
