# Configuration

Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env.local`. The backend loads `.env` from its working directory. Do not commit credentials.

## Backend variables

| Variable | Purpose | Notes |
| --- | --- | --- |
| `MONGODB_URI` | MongoDB connection | Defaults to `mongodb://localhost:27017`; MongoDB is optional at startup |
| `MONGODB_DB_NAME` | Database name | Defaults to `negotiation_arena` |
| `LLM_PROVIDER` | Provider selection | `auto`, `gemini`, `claude`, `openai`, `ollama`, or `offline`; default selection is auto |
| `LLM_MODEL` | Model override | Optional provider model name |
| `LLM_API_KEY` | Generic API credential | Optional; provider-specific key variables are also supported |
| `LLM_BASE_URL` | Endpoint override | Used for local/custom provider endpoints |
| `LLM_TEMPERATURE` | Sampling temperature | Defaults to `0.7` in the provider config |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | Provider credentials | Used when the corresponding provider is selected; `auto` chooses among configured keyed providers |
| `GEMINI_MODEL`, `CLAUDE_MODEL`, `OPENAI_MODEL` | Legacy provider model overrides | Used if `LLM_MODEL` is not set |
| `OLLAMA_HOST`, `OLLAMA_MODEL` | Ollama endpoint and model | Select `LLM_PROVIDER=ollama` to use Ollama |
| `CORS_ORIGINS` | Allowed browser origins | Comma-separated; defaults to `http://localhost:3000` and `http://127.0.0.1:3000` |

The word `auto` selects a provider with a configured API key. Ollama has no API key and should be selected explicitly. `offline` disables provider calls. Without a provider, full negotiation runs use rule-based fallback; `/negotiate/step` returns `503`.

## Frontend variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Backend origin | `http://localhost:8000` |
| `NEXT_PUBLIC_API_BASE_URL` | Legacy backend-origin name | Read only when `NEXT_PUBLIC_API_URL` is unset |

These settings are read by `backend/app/engine/llm_provider.py`, `backend/app/core/config.py`, `backend/app/main.py`, and `frontend/src/lib/api-client.ts`. The backend `.env.example` documents the primary local defaults.
