# Backend

The backend is a FastAPI service. Its routers are mounted under `/api/v1`; the request and response schemas live in `app/schemas/`, and API handlers are in `app/api/routes/`.

## Start the API

From this directory:

```powershell
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload --port 8000
```

Open `http://localhost:8000/docs` for the interactive API reference. Configuration, including database and LLM provider settings, is documented in [../docs/CONFIGURATION.md](../docs/CONFIGURATION.md).

## Main endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/health` | Service health check |
| POST | `/api/v1/negotiate/run` | Run a complete negotiation |
| POST | `/api/v1/negotiate/step` | Generate one negotiation turn |
| POST | `/api/v1/negotiate/analyze` | Analyze negotiation terms |
| POST | `/api/v1/sessions` | Save a negotiation session |
| GET | `/api/v1/sessions` | List saved sessions |
| GET | `/api/v1/sessions/{session_id}` | Retrieve a saved session |
| DELETE | `/api/v1/sessions/{session_id}` | Delete a saved session |

Session endpoints require MongoDB. The complete contract and schemas are in [../docs/API_DOCUMENTATION.md](../docs/API_DOCUMENTATION.md).

## Tests

From this directory:

```powershell
python -m pytest tests/ -v
python -m pytest llm_wording_engine/tests/ -v
```

The LLM wording engine is under `llm_wording_engine/`; provider adapters and fallback behavior are described in [../docs/LLM_INTEGRATION.md](../docs/LLM_INTEGRATION.md).
