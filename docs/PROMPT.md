# Prompt behavior and source

This page records where prompts are built and what trust boundary they cross. Prompt strings are generated from source functions at runtime; this document intentionally does not copy a second, easily stale version of the full prompt text.

## Negotiation decision prompt

- Builder: `LLMAgent._build_prompt` in `backend/app/engine/llm_agent.py`.
- Inputs include the acting party's role, personality, skill, target, walk-away values, issue weights, scenario issue definitions, current and previous offer, round, and relevant transcript history.
- The response is parsed into `LLMAgentDecision`, then validated for action shape, term ranges/steps, scenario sum constraints, and BATNA boundaries before the orchestrator applies it.
- Invalid outputs and retry feedback are handled by `LLMAgent`; retry limits are source constants/configuration, not this document's contract.

## Wording prompt

- Builder: `system_prompt()` and `user_prompt()` in `backend/llm_wording_engine/prompts.py`.
- Called by `WordingEngine.reason()` and the `/api/v1/negotiate/wording` route.
- This path generates explanatory/public wording and response metadata. It is separate from the decision-and-terms prompt.

Agent profiles include private information. Provider-backed requests send the acting profile to the configured provider. For control flow and retry boundaries, see [Prompt architecture](PROMPT_ARCHITECTURE.md) and [LLM integration](LLM_INTEGRATION.md).
