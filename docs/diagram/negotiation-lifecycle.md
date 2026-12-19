# Negotiation lifecycle

```mermaid
stateDiagram-v2
  [*] --> Initialize
  Initialize --> OpeningOffer: opener/config selected
  OpeningOffer --> Turn: initialize transcript and opener approval
  Turn --> Decide: party not approved current offer
  Turn --> NextParty: party already approved current offer
  Decide --> Accept: accepts current offer
  Decide --> Counter: proposes new valid terms
  Decide --> Reject: rejects or walks away
  Accept --> CheckAgreement: add approval
  Counter --> UpdateTable: replace current offer
  UpdateTable --> Turn: reset approvals to countering party
  Reject --> Breakdown: terminal rejection
  CheckAgreement --> Deal: every party approved current offer
  CheckAgreement --> NextParty: approvals incomplete
  NextParty --> Turn: continue round
  Turn --> DeadlockCheck: round/stall threshold reached
  DeadlockCheck --> Mediate: compromise available
  Mediate --> Turn: compromise added
  DeadlockCheck --> Deadlock: no resolution
  Turn --> RoundLimit: maximum rounds reached
  Deal --> [*]
  Breakdown --> [*]
  Deadlock --> [*]
  RoundLimit --> [*]
```

The current offer, transcript, approval set, and round counter are owned by `backend/app/engine/orchestrator.py`. Exact branches and outcome strings in source take precedence over this overview.
