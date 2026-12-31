# Negotiation engine

There are two engines in the repository. The backend engine in `backend/app/engine/` handles built-in scenarios and HTTP requests. The browser engine in `frontend/src/engine/` handles custom configurations and presentation state. They share concepts but do not share an implementation.

## Backend full run

1. The route validates a `RunRequest`; the service builds a default scenario config when no config was supplied.
2. The orchestrator orders parties around `opener_id`, uses the configured `opening_offer` or opener target, and initializes the approval set with the opener.
3. For each turn, the acting party receives the current offer, its previous offer, and a copy of the public transcript. If an LLM provider is available, the response is parsed and validated; otherwise the full-run path evaluates the offer and chooses a rule-based action.
4. A counter replaces the current offer and resets approval to the countering party. Acceptances add approvals for the current offer. A deal requires all configured parties to approve the same offer.
5. The loop ends on agreement, a terminal breakdown/deadlock, or the round limit. The backend adds ZOPA, Pareto (for a deal), deadlock summary, satisfaction, transcript, and token usage to the response.

`DeadlockDetector` tracks repeated offers, stalled rounds, participant approvals, and utility quality. At the configured threshold, autonomy level 2 or higher permits one mediator attempt. A failed mediation or a rejected mediator offer ends the run as a breakdown. Exact action and term checks live in `validation.py` and `llm_agent.py`.

## Backend single turn

`POST /api/v1/negotiate/step` checks the configured scenario, current table, transcript, and acting party, then asks that party's LLM agent for one action. The route returns `503` without a configured provider. The browser manages the overall Practice loop and submits each turn.

## Browser engine

`frontend/src/engine/` owns custom-scenario simulation state, transcript events, and frontend analytics. Built-in scenario IDs are mapped to backend identifiers in `backendAdapter.ts`; the UI keeps a separate term vocabulary and uses this adapter at the HTTP boundary.

Source of truth: `backend/app/engine/orchestrator.py`, `evaluation.py`, `validation.py`, `deadlock.py`, and `frontend/src/engine/`.
