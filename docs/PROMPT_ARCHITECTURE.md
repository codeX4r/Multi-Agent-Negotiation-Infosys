# Prompt architecture

The project has separate prompts for negotiation decisions and wording generation; they are not one shared prompt.

```mermaid
flowchart TD
  Config[Party config and current context] --> DecisionPrompt[LLMAgent._build_prompt]
  DecisionPrompt --> DecisionClient[LLM provider]
  DecisionClient --> Parse[Parse structured decision]
  Parse --> Validate[Validate action and terms]
  Validate -->|valid| Orchestrator[Update negotiation state]
  Validate -->|invalid or provider error| Retry[Add feedback and retry]
  Retry --> DecisionClient
  WordingRequest[WordingRequest] --> WordingPrompt[llm_wording_engine/prompts.py]
  WordingPrompt --> WordingEngine[WordingEngine.reason]
  WordingEngine --> PublicMessage[Message, source, provider metadata]
```

The decision prompt is assembled in `backend/app/engine/llm_agent.py`; it includes the acting party profile and current negotiation context and requires a structured decision response. Parsing and validation remain in application code; the model does not directly mutate the offer or approval state.

The optional wording endpoint has its own request, prompt builder, response schema, and fallback behavior in `backend/llm_wording_engine/`. The full-run orchestration does not depend on the wording endpoint. For maintained prompt behavior, read those source functions directly; see [Prompt notes](PROMPT.md).
