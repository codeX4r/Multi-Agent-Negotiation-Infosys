# Session storage

MongoDB persistence uses Motor. The default database is `negotiation_arena`; the collection is `negotiation_sessions`. At startup `backend/app/database.py` verifies connectivity and creates indexes on `created_at`, `scenario`, and `outcome`. If the connection fails, startup continues without persistence and session routes return `503`.

```mermaid
erDiagram
  NEGOTIATION_SESSION {
    string _id PK
    string scenario
    string opener_personality
    string responder_personality
    int max_rounds
    object config
    string outcome
    string outcome_reason
    int rounds
    object final_terms
    object satisfaction
    array transcript
    object analytics
    array parties
    datetime created_at
    datetime updated_at
  }
```

`NegotiationSessionBase` in `backend/app/models/session.py` defines the persisted fields. Mongo's ObjectId is returned as a string `id`. A full `/negotiate/run` schedules a best-effort save; completed Practice and manual-save UI paths also POST session records. Session APIs expose create, list (scenario/outcome filters and pagination), stats, read, patch, and delete.

The API has no authentication, user identifier, tenant boundary, or ownership filter. Stored sessions are globally accessible to callers that can reach the service. Treat the database and API as trusted-only until access control is added.
