# Negotiation Arena

Negotiation Arena is a local web application for exploring multi-party negotiations. It includes a Next.js interface, a FastAPI service for negotiation turns and analysis, and optional MongoDB persistence for session history.

## Run locally

Use two terminals from the repository root.

```powershell
# Terminal 1: API
cd backend
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload --port 8000
```

```powershell
# Terminal 2: web app
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The API's interactive reference is at [http://localhost:8000/docs](http://localhost:8000/docs). The frontend defaults to `http://localhost:8000`; set `NEXT_PUBLIC_API_URL` in `frontend/.env.local` to use another API origin.

MongoDB is optional for running negotiations. Without a reachable database, the API continues to serve non-persistent operations; session history endpoints require MongoDB. Configure `MONGODB_URI` and `MONGODB_DB_NAME` in `backend/.env` to enable persistence. Configure a supported LLM provider key in that file for LLM-backed operations; see [Configuration](docs/CONFIGURATION.md).

## Project map

- `frontend/` — Next.js user interface and browser-side simulation flow.
- `backend/app/` — FastAPI routes, request schemas, negotiation engine, and session services.
- `backend/llm_wording_engine/` — Provider clients and wording generation.
- `docs/` — setup, user guidance, architecture, API contracts, security, and development notes.

## Where to go next

- [Installation and local setup](docs/INSTALLATION.md)
- [User guide](docs/USER_GUIDE.md)
- [Documentation index](docs/README.md)
- [Project report](docs/PROJECT_REPORT.md)
- [API reference](docs/API_DOCUMENTATION.md)
- [Developer guide](docs/DEVELOPER_GUIDE.md) and [testing](docs/TESTING.md)

## Verify changes

From the repository root, run the relevant suite:

```powershell
cd backend
python -m pytest tests/ -v
python -m pytest llm_wording_engine/tests/ -v
cd ..\frontend
npm test
npm run test:e2e
```

See [Testing](docs/TESTING.md) for coverage notes and end-to-end prerequisites.
