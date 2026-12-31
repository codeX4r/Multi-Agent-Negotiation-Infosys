# Developer guide

## Code ownership

- HTTP endpoints: `backend/app/api/routes/`; mount new route modules in `backend/app/main.py` under `/api/v1`.
- Request and domain validation: `backend/app/schemas/` and `backend/app/models/`.
- Backend decisions and turn lifecycle: `backend/app/engine/`.
- Browser screens and workflow: `frontend/src/features/`, routed from `frontend/src/app/page.tsx`.
- Frontend local simulation: `frontend/src/engine/`; backend transport and term mapping: `frontend/src/lib/backendAdapter.ts` and `frontend/src/lib/api-client.ts`.
- Session persistence: `backend/app/services/session_service.py` and Mongo connection code in `backend/app/database.py`.
- Browser exports: `frontend/src/lib/export/`.

## Adding a backend scenario

A built-in scenario must be added consistently to backend scenario IDs, issue sets, default builder, range/step and sum-constraint validation, response term mappings, frontend scenario display/configuration, and backend adapter tests. Current backend schemas deliberately allow only the `vendor`, `job`, and `budget` scenario issue sets. A new built-in scenario therefore changes the API's supported contract; update [Scenarios](SCENARIOS.md), [API contract](API_CONTRACT.md), and affected diagrams with the code.

For a frontend-only custom scenario, define it in `frontend/src/engine/scenarios.ts` and keep it on the local engine path; do not send it to the backend until backend schemas and mappings support it.

## Editing agent behavior

Use `llm_agent.py` for prompt parsing and retries, `validation.py` for decision invariants, `evaluation.py` for utility, `orchestrator.py` for turn/state changes, and `deadlock.py` for stalling behavior. Keep decision validation outside the model response contract.

Run the focused suites from [Testing](TESTING.md). Update the source-backed page and Mermaid diagrams when behavior changes; remove historical pass counts and completion claims from maintained docs.
