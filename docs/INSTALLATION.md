# Installation and local setup

Run the API and web app as separate processes. Commands below use PowerShell and assume you start in the repository root. Use Python 3.10 or newer and Node.js/npm compatible with the checked-in frontend lockfile.

## Backend

```powershell
cd backend
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload --port 8000
```

The API is available at `http://localhost:8000`; its OpenAPI UI is at `http://localhost:8000/docs`. The root path redirects to the API docs, and `/demo` serves the standalone backend demo page.

MongoDB is optional at startup. If it is unavailable, the API logs a warning and continues, but session persistence and session management endpoints are unavailable. Set `MONGODB_URI` and `MONGODB_DB_NAME` in `backend/.env` to configure the database. Practice turns require a supported LLM provider; complete full runs can use rule-based decisions without one, and the wording endpoint has fallback behavior. See [Configuration](CONFIGURATION.md) and [LLM integration](LLM_INTEGRATION.md).

## Frontend

Open a second terminal at the repository root:

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

Visit `http://localhost:3000`. `NEXT_PUBLIC_API_URL` defaults to `http://localhost:8000`; change it in `frontend/.env.local` when the API runs elsewhere. The frontend also accepts the legacy `NEXT_PUBLIC_API_BASE_URL` variable if `NEXT_PUBLIC_API_URL` is unset.

## Tests

```powershell
cd backend
python -m pytest tests/ -v
python -m pytest llm_wording_engine/tests/ -v
cd ..\frontend
npm test
npm run test:e2e
```

The backend and wording-engine test suites use provider fakes/mocks and do not require a live LLM key. Playwright end-to-end tests may require browser setup; backend-backed flows also need the API running. See [Testing](TESTING.md).
