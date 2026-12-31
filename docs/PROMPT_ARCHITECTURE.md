# Prompt architecture

The project has separate prompts for negotiation decisions and wording generation; they are not one shared prompt.

```mermaid
flowchart TD
  Config[Party config and current context] --> DecisionPrompt[LLMAgent._build_prompt]
  DecisionPrompt --> DecisionClient[LLM provider]
  DecisionClient --> Parse[Parse structured decision]
  Parse --> Validate[Validate action and terms]
  Validate -->|valid| Orchestrator[Update negotiation state]
  Validate -->|invalid| Retry[Add validation feedback]
  Retry -->|attempts remain| DecisionClient
  Retry -->|attempts exhausted| SafeFallback[Validate safe full-run fallback]
  SafeFallback -->|valid| Orchestrator
  SafeFallback -->|invalid| Error[Raise turn failure]
  DecisionClient -->|provider unavailable in /step| ServiceError[HTTP 503]
  WordingRequest[WordingRequest] --> WordingPrompt[llm_wording_engine/prompts.py]
  WordingPrompt --> WordingEngine[WordingEngine.reason]
  WordingEngine --> PublicMessage[Message, source, provider metadata]
```

The decision prompt is assembled in `backend/app/engine/llm_agent.py`; it includes the acting party profile and current negotiation context and requires a structured decision response. Parsing and validation remain in application code; the model does not directly mutate the offer or approval state. Full runs can fall back to a safe validated decision after selected provider or response errors. `/negotiate/step` requires a provider and returns HTTP 503 when none is available.

The optional wording endpoint has its own request, prompt builder, response schema, and fallback behavior in `backend/llm_wording_engine/`. The full-run orchestration does not depend on the wording endpoint. For maintained prompt behavior, read those source functions directly; see [Prompt notes](PROMPT.md).
