# Prompt execution flow

```mermaid
flowchart TD
  Party[Acting party private profile] --> Decision[LLMAgent decision prompt]
  Public[Scenario, offer, round, transcript] --> Decision
  Decision --> Provider[Configured LLM provider]
  Provider --> Parser[Parse decision JSON]
  Parser --> Validator[Validate action and terms]
  Validator --> Orchestrator[Orchestrator applies valid decision]
  Request[WordingRequest] --> WPrompt[Separate wording prompt]
  WPrompt --> WEngine[WordingEngine]
  WEngine --> Message[Public message and source metadata]
```

The decision and wording paths use different prompt builders. Agent-private values are included in the decision prompt and are therefore sent to the configured external provider when one is used. `backend/llm_wording_engine/prompts.py` owns wording prompts; `backend/app/engine/llm_agent.py` owns decision prompts.
