# Agent decision flow

```mermaid
flowchart TD
  Context[Turn context and acting profile] --> Prompt[Build system and user prompts]
  Prompt --> Call[Call configured provider]
  Call --> Parse[Parse JSON into LLMAgentDecision]
  Parse --> Shape{Action shape valid?}
  Shape -->|no| Retry[Add error feedback and retry]
  Shape -->|yes| Terms{Proposed terms valid?}
  Terms -->|no| Retry
  Terms -->|yes| Boundary{Within ranges, steps, constraints, BATNA?}
  Boundary -->|no| Retry
  Boundary -->|yes| Return[Return validated decision]
  Retry -->|retries remain| Call
  Retry -->|exhausted| Error[Raise decision failure]
```

This diagram is the LLM-backed path. In complete negotiations with no provider, the orchestrator uses its rule-based evaluator instead. `/negotiate/step` has no such fallback. See `backend/app/engine/llm_agent.py` and `validation.py`.
