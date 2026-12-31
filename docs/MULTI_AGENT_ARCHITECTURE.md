# Multi-agent negotiation architecture

The backend orchestrator owns turn order, offer state, approvals, transcript, round limit, and deadlock handling. Each configured party becomes an `AgentProfile` for utility/evaluation and an `LLMAgentConfig` for model decisions. In a configured full run, all parties can use the selected provider; without one the full-run path uses rule-based evaluation. If a provider-backed decision fails after retries, the full-run path tries a validated safe decision. The Practice step route requires a provider.

```mermaid
sequenceDiagram
  participant Route as FastAPI route
  participant Orch as orchestrator
  participant A as Current party
  participant LLM as LLMAgent/provider
  participant Eval as validation/evaluation
  Route->>Orch: config, scenario, public history
  Orch->>Orch: order parties and create opening offer
  loop until deal, rejection, mediation failure, or round limit
    Orch->>A: context: current offer and transcript
    alt provider configured
      A->>LLM: prompt with private profile and public context
      LLM-->>A: structured decision JSON
      A->>Eval: validate action and proposed terms
    else no provider in full run
      Orch->>Eval: rule-based decision
    end
    Eval-->>Orch: validated action and utility
    Orch->>Orch: update offer, approvals, transcript, stall state
  end
  Orch-->>Route: outcome, transcript, terms, analytics
```

The prompt receives the acting party's target, walk-away boundary, weights, role, personality, skill, and relevant public negotiation state. Those private fields are not emitted as ordinary transcript messages. However, the session API stores party information and has no authentication or authorization boundary; do not expose it to untrusted users without adding access controls.

The deadlock detector tracks repeated offers, utility quality, and acceptance
progress. When the configured threshold is reached, orchestrator autonomy of
2 or higher permits one mediator recommendation. All parties must accept the
same mediator offer to reach a deal; unavailable or rejected mediation ends the
full run as a breakdown.

Source: `backend/app/engine/orchestrator.py`, `llm_agent.py`, `evaluation.py`, `validation.py`, and `deadlock.py`.
