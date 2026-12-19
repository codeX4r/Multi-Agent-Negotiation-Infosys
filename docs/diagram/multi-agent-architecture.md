# Multi-agent architecture

```mermaid
flowchart TB
  Config[NegotiationConfig: 2–5 parties] --> Orchestrator
  Orchestrator[Orchestrator owns order, table, approvals, rounds, transcript]
  Orchestrator --> Context[Current public context]
  Context --> Profile[Acting party profile]
  Profile --> Prompt[LLMAgent prompt builder]
  Prompt --> Provider[Configured provider]
  Provider --> Decision[Structured decision]
  Decision --> Validate[Action and term validation]
  Validate -->|valid| Apply[Apply offer or approval]
  Validate -->|invalid| Retry[Feedback and retry]
  Retry --> Provider
  Orchestrator -->|provider unavailable in full run| Rules[Rule-based evaluator]
  Rules --> Apply
  Apply --> Orchestrator
  Orchestrator -->|terminal outcome| Result[Transcript, terms, analytics]
```

Private profile data goes into the acting party's prompt. The visible transcript is assembled separately. See [Multi-agent architecture](../MULTI_AGENT_ARCHITECTURE.md) for the privacy and validation notes.
