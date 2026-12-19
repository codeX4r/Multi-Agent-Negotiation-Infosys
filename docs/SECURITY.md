# Security and privacy notes

## Trust boundaries

- API request bodies are validated by Pydantic and domain validators for known scenarios, complete issue sets, party count, ranges, steps, action shapes, and the budget total.
- LLM credentials are read from environment variables or `.env`; keep those files out of version control. Do not put provider keys in frontend variables or requests.
- Backend prompts include the acting agent's private targets, walk-away values, weights, and role/profile information. Provider-backed turns send those values to the configured provider.
- The browser receives the response transcript and result. Export files are generated in the browser from the data held there.

## Current access-control limit

There is no authentication, authorization, user/session ownership, or tenant filtering in the API. Session create/list/read/update/delete endpoints operate on the shared collection. CORS limits browser origins but is not an access-control mechanism; direct API clients can bypass it. Keep this service on a trusted network until an authorization boundary is implemented.

## Operational configuration

Use a trusted MongoDB URI with appropriate database permissions and TLS where required. Restrict CORS to the actual frontend origins with `CORS_ORIGINS`. Store provider keys in secret management for deployed environments. Review provider retention/privacy terms before sending private negotiation profiles.

Relevant code: `backend/app/main.py`, `backend/app/models/negotiation.py`, `backend/app/engine/validation.py`, and `backend/app/api/routes/sessions.py`.
