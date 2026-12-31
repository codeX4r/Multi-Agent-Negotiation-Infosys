# Agent decision flow

```mermaid
flowchart TD
  Request[Current offer, history, acting profile] --> Context[Build turn context]
  Context --> Agent[LLMAgent prompt and provider request]
  Agent --> Parse[Parse response as LLMAgentDecision]
  Parse --> Shape{Action and response shape valid?}
  Shape -->|no| Feedback[Add validation feedback]
  Shape -->|yes| Terms{Terms required and present?}
  Terms -->|no| Feedback
  Terms -->|yes| Bounds{Range, step, sum constraint, BATNA valid?}
  Bounds -->|no| Feedback
  Bounds -->|yes| Return[Return validated decision]
  Feedback --> Retry{Retries remain?}
  Retry -->|yes| Agent
  Retry -->|no| SafeFallback[Build safe rule-based action]
  SafeFallback --> Revalidate[Validate fallback decision]
  Revalidate -->|valid| Return
  Revalidate -->|invalid| Failure[Raise turn failure]
  NoProvider[Provider unavailable]
  NoProvider --> FullRun{Full-run orchestrator?}
  FullRun -->|yes| RuleEval[Evaluate offer with rule engine]
  FullRun -->|no, /step| ServiceError[HTTP 503]
```

The full-run path uses rule-based evaluation when no provider exists. It also
validates a safe decision if an agent decision fails after retries. The
single-turn `/negotiate/step` route returns HTTP 503 when no provider exists.
See `backend/app/engine/llm_agent.py`, `orchestrator.py`, and `validation.py`.
