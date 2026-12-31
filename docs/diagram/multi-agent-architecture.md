# Multi-agent architecture

```mermaid
flowchart TB
  Config[Validated config: 2 to 5 parties] --> Orchestrator
  Orchestrator[Turn order, offer, approvals, rounds, transcript]
  Orchestrator --> Turn[Select next unapproved party]
  Turn --> Context[Public history and current offer]
  Turn --> Profile[Acting party private profile]
  Context --> Agent[LLMAgent]
  Profile --> Agent
  Agent --> Provider[Configured provider]
  Provider --> Decision[Structured decision]
  Decision --> Validate[Validate action, terms, constraints, BATNA]
  Validate -->|valid| Apply[Apply acceptance, counter, or rejection]
  Validate -->|invalid after retries| SafeFallback[Validated safe fallback]
  SafeFallback --> Apply
  Orchestrator -->|provider absent in full run| Rules[Rule-based evaluation]
  Rules --> Apply
  Apply --> Agreement{All parties accept same offer?}
  Agreement -->|no| Progress[Update round and deadlock state]
  Progress -->|stall threshold, autonomy permits| Mediation[One mediator recommendation]
  Mediation -->|validated terms| Orchestrator
  Progress -->|continue| Orchestrator
  Agreement -->|yes| Result[Deal and outcome analytics]
  Progress -->|reject, failed mediation, round limit| Breakdown[Breakdown result]
  Breakdown --> Result
```

Private profile data goes into the acting party's prompt. The visible transcript
is assembled separately. Backend full runs use a rule-based path when no
provider is configured; Practice single turns require a provider. Deadlock
handling permits one mediator intervention when configured autonomy is at
least level 2. See [Multi-agent architecture](../MULTI_AGENT_ARCHITECTURE.md)
for privacy and validation notes.
