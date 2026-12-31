# Negotiation lifecycle

```mermaid
stateDiagram-v2
  [*] --> Initialize: validate config and select opener
  Initialize --> OpeningOffer: opener creates or receives opening terms
  OpeningOffer --> RoundTurns: approvals start empty
  RoundTurns --> Decide: select next party not approved
  Decide --> Accept: accept current offer
  Decide --> Counter: propose validated terms
  Decide --> Reject: reject current offer
  Accept --> AgreementCheck: record approval for current offer version
  AgreementCheck --> Deal: all parties accepted same offer version
  AgreementCheck --> RoundTurns: approvals remain
  Counter --> ReplaceOffer: replace offer and clear approvals
  ReplaceOffer --> RoundTurns: continue with new offer version
  Reject --> Breakdown: participant rejection ends full run
  RoundTurns --> RoundCheck: every party had a turn this round
  RoundCheck --> DeadlockCheck: record offer, quality, and approvals
  DeadlockCheck --> Mediation: threshold reached and autonomy >= 2
  DeadlockCheck --> RoundTurns: no threshold, continue
  Mediation --> ReplaceOffer: validated recommendation
  Mediation --> Breakdown: unavailable or invalid recommendation
  Mediation --> MediationReview: participants review recommendation
  MediationReview --> Deal: all parties accept same recommendation
  MediationReview --> Breakdown: recommendation rejected
  MediationReview --> RoundTurns: accepted by some, continue negotiation
  RoundCheck --> Breakdown: round limit reached without agreement
  Deal --> [*]
  Breakdown --> [*]
```

The backend starts with an empty approval set. A counter or mediator offer
replaces the current offer and clears approvals. Reaching the deadlock threshold
can trigger one mediator attempt at autonomy level 2 or higher. Failure or
rejection of the mediator recommendation ends the full run as a breakdown.
The backend response normalizes non-agreement outcomes to `breakdown`.
