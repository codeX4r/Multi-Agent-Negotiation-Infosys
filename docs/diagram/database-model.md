# Database model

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

Sessions are stored in the `negotiation_sessions` collection. The model is defined in `backend/app/models/session.py`; CRUD and statistics operations are in `backend/app/services/session_service.py`. MongoDB indexes are created at startup for `created_at`, `scenario`, and `outcome`. The API does not associate documents with an authenticated user.
