# Tests and checks

The checked-in suites are Python tests under `backend/tests/` and `backend/llm_wording_engine/tests/`, frontend unit tests under `frontend/tests/unit/`, and Playwright tests under `frontend/tests/e2e/`.

Run from the repository root in PowerShell:

```powershell
cd backend
python -m pytest tests/ -v
python -m pytest llm_wording_engine/tests/ -v
cd ..\frontend
npm test
npm run test:e2e
```

The Python tests use provider fakes/mocks for provider behavior and do not need live credentials. E2E tests may need Playwright browser installation; tests that exercise API paths need the backend available. Frontend package scripts are defined in `frontend/package.json`.

This page documents commands and coverage areas, not a current pass count. Check the output from your own run when reporting verification.
