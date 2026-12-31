# Current behavior and requirements

This page records behavior visible in the current source. It replaces the original proposal-style list as the implementation reference; unimplemented ideas are not stated as requirements.

## User-visible capabilities

- Choose Simulation or Practice, select a built-in scenario, configure parties, and enter the arena.
- Run built-in AI negotiations through the backend; in Practice, submit human actions and request an AI response.
- Run non-built-in configurations through the browser engine.
- Review the result and create JSON, CSV, or PDF exports.
- Save completed sessions and manage saved records when MongoDB is available.
- Open the Replay screen for a session held in the current browser store.

## Runtime requirements

- Python dependencies in `backend/requirements.txt` for the API.
- Node.js/npm dependencies in `frontend/package.json` for the web app.
- A configured supported LLM provider for `/negotiate/step` and provider-backed AI decisions. Complete `/negotiate/run` can fall back to rule-based decisions.
- MongoDB for create/list/read/update/delete session routes and durable session saves.

## Validation rules

Requests are validated by Pydantic schemas and domain checks. The supported backend scenarios are `vendor`, `job`, and `budget`; party count is bounded from two through five. Issue values must be within configured ranges and align to configured steps. The budget scenario enforces its sum constraint. The browser adapter translates between frontend issue IDs and backend term-field names.

## Explicit implementation boundaries

There is no authentication or authorization layer. Replay implements transcript timeline scrubbing, playback, round jumps, participant perspectives, and concession-change review. Forking is limited to running snapshots from the browser engine. Backend Simulation results and archived saved sessions are read-only because they do not contain engine snapshots. Replay has no report export action; use the Outcome export controls. The images under `digitalDiagramsAnnika/` are retained as design history, not as current product requirements.
