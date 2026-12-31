# LLM integration

The backend exposes two LLM uses with different contracts:

1. **Negotiation decisions** are implemented by `backend/app/engine/llm_agent.py` and called by the orchestrator. The model returns a structured action and proposed terms; application code validates the decision before changing state.
2. **Wording generation** is implemented by `backend/llm_wording_engine/` and exposed separately at `POST /api/v1/negotiate/wording`. It generates public message text from a request and may return fallback/template metadata when the provider is unavailable.

Provider clients for Gemini, Claude, OpenAI, and Ollama are selected through `backend/app/engine/llm_provider.py` and `backend/llm_wording_engine/llm_client.py`. The full negotiation path can use local rule-based decisions when no provider is available. The single-turn Practice endpoint requires a provider and returns `503` when unavailable.

Set `LLM_PROVIDER`, credentials, and optional model/base URL/temperature overrides in `backend/.env`. `auto` selects a configured keyed provider; choose `ollama` explicitly for a local Ollama service. See [Configuration](CONFIGURATION.md) for environment names.

Private agent profile fields are included in model prompts. Do not send sensitive information to a provider unless its privacy and retention terms are acceptable. Token use is returned where the provider reports it; usage can be absent on fallbacks or providers that do not report token counts.

Source: `backend/app/engine/llm_agent.py`, `llm_provider.py`, `backend/app/llm_wording.py`, and `backend/llm_wording_engine/`.
