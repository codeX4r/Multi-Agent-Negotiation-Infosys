# Negotiation Arena API Contract

**Version:** 1.1  
**Last Updated:** 2026-11-22  
**Backend:** FastAPI 0.109+ (Python)  
**Frontend:** Next.js 15 (TypeScript)  
**Base URL:** `http://localhost:8000` (configurable via `NEXT_PUBLIC_API_URL`)

---

## Table of Contents

1. [API Overview](#1-api-overview)
2. [Endpoints](#2-endpoints)
3. [Request Contract](#3-request-contract)
4. [Response Contract](#4-response-contract)
5. [Standardized Identifiers](#5-standardized-identifiers)
6. [Error Contract](#6-error-contract)
7. [Frontend–Backend Integration](#7-frontend--backend-integration)
8. [Contract Limitations](#8-contract-limitations)

---

## 1. API Overview

### 1.1 Technology Stack

| Layer | Technology |
|-------|------------|
| API Framework | FastAPI (Starlette) |
| Validation | Pydantic v2 |
| Serialization | JSON |
| CORS | Enabled for all origins (`*`) |
| Documentation | Swagger UI at `/docs`, ReDoc at `/redoc` |

### 1.2 Base URL Configuration

- **Development:** `http://localhost:8000`
- **Frontend Configuration:** `NEXT_PUBLIC_API_URL` environment variable
- **Default Frontend Fallback:** `http://localhost:8000`

### 1.3 Authentication & Authorization

> **Not implemented.** The current API has no authentication, authorization, or rate limiting. All endpoints are public.

---

## 2. Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/` | Redirects to `/docs` (Swagger UI) |
| `GET` | `/demo` | Serves legacy HTML demo file |
| `GET` | `/health` | Health check endpoint |
| `POST` | `/negotiate/run` | Execute a negotiation simulation |
| `POST` | `/negotiate/run/stream` | Execute a simulation and stream transcript events as they are produced |
| `POST` | `/negotiate/step` | Execute one configured party turn |
| `POST` | `/negotiate/message-intent` | Classify free-text Practice Mode chat |
| `POST` | `/negotiate/mediate` | Analyze the full negotiation and generate a validated mediator recommendation |

---

## 3. Request Contract

### 3.1 POST `/negotiate/run`

Execute a multi-agent negotiation simulation.

The Simulation Mode UI uses `POST /negotiate/run/stream` with this same request
body. It returns Server-Sent Events (`text/event-stream`): each `transcript`
event contains one newly appended transcript entry, followed by a `result`
event containing the complete response. A terminal `error` event contains a
`detail` string. The existing `/negotiate/run` JSON endpoint remains available
for clients that need a single response.

#### 3.1.1 Request Schema

```json
{
  "scenario": "vendor",
  "opener_personality": "aggressive",
  "responder_personality": "collaborative",
  "max_rounds": 12,
  "config": {
    "parties": [...],
    "issues": [...],
    "opener_id": "vendor",
    "opening_offer": null,
    "rounds_limit": 12,
    "deadlock_after_stalled_rounds": 3,
    "constraint": null
  }
}
```

#### 3.1.2 Field Definitions

##### Root Fields

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `scenario` | `"vendor" \| "job" \| "budget"` | No | `"vendor"` | Scenario identifier |
| `opener_personality` | `"aggressive" \| "collaborative" \| "risk_averse"` | No | Scenario default | Opener's personality (used only when `config` is not provided) |
| `responder_personality` | `"aggressive" \| "collaborative" \| "risk_averse"` | No | Scenario default | Responder's personality (used only when `config` is not provided) |
| `max_rounds` | `integer` | No | `12` | Maximum negotiation rounds (1–100); used only when `config` is not provided |
| `config` | `NegotiationConfig` | No | `null` | Full multi-party configuration; when provided, its `rounds_limit` takes precedence over root `max_rounds` |

##### Config Object (`NegotiationConfig`)

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `currency` | `"INR"` | No | `"INR"` | Currency for monetary issue values; built-in scenarios use Indian rupees |
| `parties` | `PartyConfig[]` | **Yes** (2–5) | — | Negotiation parties |
| `issues` | `IssueConfig[]` | **Yes** | — | Issue definitions |
| `opener_id` | `string` | **Yes** | — | Must match a party `id` |
| `opening_offer` | `Terms \| null` | No | `null` | Optional custom opening terms. In a full simulation, null lets the opener generate the Round 1 offer; offline mode falls back to the opener's target. Values must satisfy scenario ranges, steps, and constraints. |
| `rounds_limit` | `integer` | **Yes** | — | Max rounds (1–100) |
| `deadlock_after_stalled_rounds` | `integer` | **Yes** | — | Stalled rounds before deadlock (1–100) |
| `constraint` | `ConstraintConfig \| null` | No | `null` | Sum constraint (Budget only) |

##### PartyConfig

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `id` | `string` | **Yes** | — | Unique machine ID (alphanumeric + `_` `-`) |
| `role` | `string` | **Yes** | — | Human-readable role name |
| `personality` | `"aggressive" \| "collaborative" \| "risk_averse"` | **Yes** | — | Personality identifier |
| `skill` | `"novice" \| "skilled" \| "expert"` | No | `"skilled"` | Skill level |
| `target` | `Record<string, number>` | **Yes** | — | Ideal values for all issues |
| `walk_away` | `Record<string, number>` | **Yes** | — | Reservation values for all issues |
| `weights` | `Record<string, number>` | No | `{}` | Relative importance per issue |
| `goal` | `string` | No | `""` | Participant's stated negotiation goal |
| `constraints` | `string[]` | No | `[]` | Participant's stated constraints |
| `batna_text` | `string` | No | `""` | Participant's stated BATNA description |

##### IssueConfig

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `id` | `string` | **Yes** | — | Canonical issue identifier |
| `min` | `number` | **Yes** | — | Minimum value |
| `max` | `number` | **Yes** | — | Maximum value |
| `step` | `number` | **Yes** | — | Quantization step ( > 0 ) |
| `derived` | `boolean` | No | `false` | True for computed issues (Budget `ops`) |
| `unit` | `string \| null` | No | `null` | Monetary scale, e.g. `INR`, `INR lakh/year`, or `INR lakh` |

Built-in monetary values retain their existing numeric scales: Vendor `price` is rupees, Job `salary` is lakh per year and `bonus` is lakh, and Budget allocations are lakh. Values are not converted by the API.

##### ConstraintConfig

| Field | Type | Required | Default | Description |
|-------|------|----------|---------|-------------|
| `type` | `"sum"` | **Yes** | — | Constraint type |
| `total` | `number` | **Yes** | — | Sum total (Budget: 50) |
| `derived` | `string` | **Yes** | — | Derived issue ID (Budget: `ops`) |
| `of` | `string[]` | **Yes** | — | Source issue IDs (Budget: `["eng", "mkt"]`) |

#### 3.1.3 Validation Rules

| Rule | Error Category | HTTP Status |
|------|----------------|-------------|
| `scenario` must be `vendor`, `job`, or `budget` | `validation_error` | 422 |
| `personality` must be `aggressive`, `collaborative`, or `risk_averse` | `validation_error` | 422 |
| `max_rounds` must be 1–100 | `validation_error` | 422 |
| `parties` count must be 2–5 | `validation_error` | 422 |
| Party `id`s must be unique | `validation_error` | 422 |
| `opener_id` must match a party `id` | `validation_error` | 422 |
| Issue `id`s must be unique | `validation_error` | 422 |
| Issues must match scenario's canonical set | `validation_error` | 422 |
| Party `target`/`walk_away` keys must match all issues | `validation_error` | 422 |
| Values must be within issue `min`/`max` | `validation_error` | 422 |
| Values must align with issue `step` | `validation_error` | 422 |
| Budget requires `constraint` with `total=50`, `derived=ops`, `of=["eng","mkt"]` | `validation_error` | 422 |
| Non-Budget scenarios must not have `constraint` | `validation_error` | 422 |
| Config issues must match `scenario` | `validation_error` | 422 |

#### 3.1.4 Scenario-Specific Requirements

| Scenario | Required Issues | Constraint | Default Opener | Default Personalities |
|----------|-----------------|------------|----------------|----------------------|
| `vendor` | `price`, `delivery`, `warranty`, `payment` | None | `vendor` | `aggressive`, `collaborative` |
| `job` | `salary`, `bonus`, `start`, `remote` | None | `recruiter` | `collaborative`, `collaborative` |
| `budget` | `eng`, `mkt`, `ops`, `timeline` | **Required**: sum=50, derived=ops, of=[eng,mkt] | `eng` | `aggressive`, `collaborative` |

**Canonical Issue IDs (used in `target`, `walk_away`, `weights`, `config.issues`):**
- Vendor: `price`, `delivery`, `warranty`, `payment`
- Job: `salary`, `bonus`, `start`, `remote`
- Budget: `eng`, `mkt`, `ops`, `timeline`

**Serialized Term Field Names (used in backend `Terms` model and response `final_terms`/`offer`):**
- Vendor: `price`, `delivery_days`, `warranty_months`, `payment_days`
- Job: `salary`, `bonus`, `start`, `remote`
- Budget: `eng`, `mkt`, `ops`, `timeline`

> **Note:** Canonical Issue IDs are used in request configuration (`target`, `walk_away`, `weights`, `issues`). Serialized Term Field Names are used in backend `Terms` model, response `final_terms`, and transcript `offer` objects. The frontend adapter handles the conversion between these two naming conventions.
>
> `opening_offer` uses serialized Term Field Names (for example `delivery_days` and `warranty_months` for Vendor). In a full simulation, an omitted or null value is generated by the configured opener as its first Round 1 turn; offline mode uses the opener's target. A custom offer is presented exactly as configured.

#### 3.1.5 Complete Request Examples

**Minimal Request (uses scenario defaults):**
```json
{
  "scenario": "vendor",
  "max_rounds": 12
}
```

**Full Multi-Party Config (Vendor):**
```json
{
  "scenario": "vendor",
  "max_rounds": 12,
  "config": {
    "parties": [
      {
        "id": "vendor",
        "role": "Supplier",
        "personality": "aggressive",
        "skill": "skilled",
        "target": { "price": 1250000, "delivery": 40, "warranty": 6, "payment": 0 },
        "walk_away": { "price": 980000, "delivery": 12, "warranty": 30, "payment": 60 },
        "weights": { "price": 0.5, "delivery": 0.15, "warranty": 0.2, "payment": 0.15 }
      },
      {
        "id": "buyer",
        "role": "Buyer",
        "personality": "collaborative",
        "skill": "skilled",
        "target": { "price": 950000, "delivery": 15, "warranty": 24, "payment": 60 },
        "walk_away": { "price": 1180000, "delivery": 40, "warranty": 6, "payment": 0 },
        "weights": { "price": 0.45, "delivery": 0.25, "warranty": 0.2, "payment": 0.1 }
      },
      {
        "id": "finance",
        "role": "Finance",
        "personality": "risk_averse",
        "skill": "expert",
        "target": { "price": 950000, "delivery": 20, "warranty": 24, "payment": 60 },
        "walk_away": { "price": 1150000, "delivery": 45, "warranty": 6, "payment": 15 },
        "weights": { "price": 0.5, "delivery": 0, "warranty": 0.2, "payment": 0.3 }
      }
    ],
    "currency": "INR",
    "issues": [
      { "id": "price", "min": 900000, "max": 1300000, "step": 10000, "unit": "INR" },
      { "id": "delivery", "min": 10, "max": 45, "step": 1 },
      { "id": "warranty", "min": 6, "max": 36, "step": 6 },
      { "id": "payment", "min": 0, "max": 60, "step": 15 }
    ],
    "opener_id": "vendor",
    "max_rounds": 12,
    "deadlock_after_stalled_rounds": 3,
    "constraint": null
  }
}
```

**Full Multi-Party Config (Job):**
```json
{
  "scenario": "job",
  "config": {
    "parties": [
      {
        "id": "candidate",
        "role": "Candidate",
        "personality": "collaborative",
        "skill": "skilled",
        "target": { "salary": 22, "bonus": 3, "start": 8, "remote": 4 },
        "walk_away": { "salary": 15, "bonus": 0, "start": 3, "remote": 1 },
        "weights": { "salary": 0.45, "bonus": 0.15, "start": 0.15, "remote": 0.25 }
      },
      {
        "id": "recruiter",
        "role": "Recruiter",
        "personality": "collaborative",
        "skill": "skilled",
        "target": { "salary": 14, "bonus": 0, "start": 3, "remote": 2 },
        "walk_away": { "salary": 21, "bonus": 2.5, "start": 10, "remote": 4 },
        "weights": { "salary": 0.4, "bonus": 0.2, "start": 0.25, "remote": 0.15 }
      },
      {
        "id": "manager",
        "role": "Hiring Mgr",
        "personality": "risk_averse",
        "skill": "skilled",
        "target": { "salary": 15, "bonus": 0, "start": 2, "remote": 1 },
        "walk_away": { "salary": 22, "bonus": 3, "start": 8, "remote": 4 },
        "weights": { "salary": 0.2, "bonus": 0, "start": 0.5, "remote": 0.3 }
      }
    ],
    "currency": "INR",
    "issues": [
      { "id": "salary", "min": 12, "max": 24, "step": 0.5, "unit": "INR lakh/year" },
      { "id": "bonus", "min": 0, "max": 3, "step": 0.25, "unit": "INR lakh" },
      { "id": "start", "min": 2, "max": 12, "step": 1 },
      { "id": "remote", "min": 0, "max": 5, "step": 1 }
    ],
    "opener_id": "recruiter",
    "max_rounds": 12,
    "deadlock_after_stalled_rounds": 3,
    "constraint": null
  }
}
```

**Full Multi-Party Config (Budget):**
```json
{
  "scenario": "budget",
  "config": {
    "parties": [
      {
        "id": "eng",
        "role": "Eng Head",
        "personality": "aggressive",
        "skill": "skilled",
        "target": { "eng": 28, "mkt": 14, "ops": 8, "timeline": 9 },
        "walk_away": { "eng": 14, "mkt": 30, "ops": 6, "timeline": 4 },
        "weights": { "eng": 0.65, "mkt": 0, "ops": 0, "timeline": 0.35 }
      },
      {
        "id": "mkt",
        "role": "Mkt Head",
        "personality": "collaborative",
        "skill": "skilled",
        "target": { "eng": 10, "mkt": 22, "ops": 18, "timeline": 4 },
        "walk_away": { "eng": 30, "mkt": 10, "ops": 10, "timeline": 9 },
        "weights": { "eng": 0, "mkt": 0.7, "ops": 0, "timeline": 0.3 }
      },
      {
        "id": "ops",
        "role": "Ops Head",
        "personality": "risk_averse",
        "skill": "skilled",
        "target": { "eng": 10, "mkt": 22, "ops": 18, "timeline": 7 },
        "walk_away": { "eng": 30, "mkt": 12, "ops": 8, "timeline": 3 },
        "weights": { "eng": 0, "mkt": 0, "ops": 0.6, "timeline": 0.4 }
      }
    ],
    "currency": "INR",
    "issues": [
      { "id": "eng", "min": 8, "max": 34, "step": 1, "unit": "INR lakh" },
      { "id": "mkt", "min": 6, "max": 30, "step": 1, "unit": "INR lakh" },
      { "id": "ops", "min": 5, "max": 28, "step": 1, "derived": true, "unit": "INR lakh" },
      { "id": "timeline", "min": 3, "max": 9, "step": 1 }
    ],
    "opener_id": "eng",
    "max_rounds": 12,
    "deadlock_after_stalled_rounds": 3,
    "constraint": { "type": "sum", "total": 50, "derived": "ops", "of": ["eng", "mkt"] }
  }
}
```

---

### 3.2 POST `/negotiate/step`

Execute exactly one turn for `acting_party_id`. `config` uses the full
`NegotiationConfig` schema described above. For the opening turn, use round 0,
the configured `opener_id`, and a null `table`; the response uses
`opening_offer` or the opener's configured target. Later turns require the
current offer in `table`. `transcript_so_far` is the transcript prefix used to
provide conversation context to the agent.

`table` must match the terms in the latest non-null structured `offer` in
`transcript_so_far`. If the transcript contains no structured offer, `table`
must be null. A mismatch is rejected with HTTP 400 before the LLM is called.

#### Request

```json
{
  "scenario": "vendor",
  "config": { "...": "full NegotiationConfig" },
  "current_round": 0,
  "table": null,
  "transcript_so_far": [],
  "acting_party_id": "vendor"
}
```

#### Response

The response is one transcript entry; it does not continue the negotiation.
For discussion-only turns, `decision` may be `"message"` and `offer` is null.
This records a reply to a question or greeting without changing the table offer
or counting as acceptance. This action is available only on `/negotiate/step`;
`/negotiate/run` retains its existing action set and behavior.

```json
{
  "round": 0,
  "speaker": "Vendor",
  "speaker_id": "vendor",
  "decision": "open",
  "utility": 0.94,
  "message": "Here is our proposal.",
  "offer": {
    "price": 1250000,
    "delivery_days": 30,
    "warranty_months": 24,
    "payment_days": 30
  },
  "reasoning": "Opening offer",
  "deal_reached": false
}
```

### 3.2.1 POST `/negotiate/message-intent`

Classify free-text Practice Mode messages before treating them as negotiation
turns. Common greetings and unrelated topics are detected with rules. Ambiguous
messages are sent to the configured LLM with the current offer and recent
transcript for contextual classification. The endpoint never changes offers,
approvals, participant positions, rounds, or deadlock state. Structured offers
submitted through the offer form do not use this endpoint.

```json
{
  "scenario": "vendor",
  "message": "What's the weather?",
  "current_round": 2,
  "table": {
    "price": 1100000,
    "delivery_days": 30,
    "warranty_months": 18,
    "payment_days": 30
  },
  "transcript_so_far": []
}
```

Response:

```json
{
  "intent": "off_topic",
  "method": "rule"
}
```

`intent` is either `off_topic` or `negotiation_related`; `method` identifies
rule-based or LLM classification. A missing provider or invalid classifier
response is returned as an explicit HTTP error. The frontend records off-topic
chat and a polite redirection in the transcript without advancing the
negotiation turn or deadlock counters.

---

### 3.3 POST `/negotiate/mediate`

Generate a mediator analysis and recommendation from the participant goals,
weighted preferences, reservation values, BATNA descriptions, stated
constraints, current offer, and complete transcript. The recommendation is not
accepted automatically. Terms must satisfy the configured issue bounds,
steps, shared scenario constraint, and every party's reservation values.
Transcript entries authored by the human participant are marked with
`"human": true` and are also supplied as `human_context`. The mediator treats
their stated preferences and objections as non-binding evidence, compares them
with configured goals and limits, flags conflicts, and explains why a feasible
recommendation differs from the human's requested terms. This context does not
change reservation values, hard constraints, or acceptance rules. Mathematical
feasibility must never be presented as human acceptance; structured offers are
proposals until explicitly accepted.

#### Request

The request uses the configured scenario and full `NegotiationConfig` from
`/negotiate/step`, plus the current round, table offer, and complete
`transcript_so_far`.

```json
{
  "scenario": "vendor",
  "config": { "...": "full NegotiationConfig" },
  "current_round": 4,
  "table": {
    "price": 1100000,
    "delivery_days": 30,
    "warranty_months": 18,
    "payment_days": 30
  },
  "transcript_so_far": []
}
```

#### Response

```json
{
  "analysis": "The current price is 1100000 and no participant has accepted it. The largest public gap is price, leaving the vendor and buyer apart.",
  "recommendation_message": "The Vendor gives up further price movement and gets 28-day delivery; the Buyer gives up its earlier counter and gets the proposed warranty and payment terms.",
  "reasoning": "The package addresses the largest public gap while preserving useful trade-offs.",
  "terms": {
    "price": 1100000,
    "delivery_days": 28,
    "warranty_months": 24,
    "payment_days": 30
  },
  "token_usage": {
    "input_tokens": 500,
    "output_tokens": 120,
    "total_tokens": 620
  }
}
```

`analysis` and `recommendation_message` are distinct public messages. The
analysis describes current acceptance status, largest gaps, who remains apart,
and why talks are stuck. The recommendation names a specific feasible package
and what each participant gives and gets; neither public field may disclose
private targets, reservation values, or hard constraints. `reasoning` is a
private mediator explanation and is not included in the public transcript.
The frontend records analysis and recommendation as separate transcript
events. Each participant explicitly accepts, rejects, or counters the exact
recommendation; a deal is finalized only when every required participant
accepts the same offer version.
Infeasible LLM output is retried and rejected; the endpoint does not silently
snap or substitute terms.
If no LLM provider is configured, it returns HTTP 503; if three attempts do
not produce valid feasible terms, it returns HTTP 502.

### 3.4 POST `/negotiate/deadlock-check`

Evaluate one completed Practice-mode round using the same backend deadlock
detector used by `/negotiate/run`. The frontend supplies the current and prior
round state; the endpoint returns the updated stall count, risk, progress
baseline, and whether the configured threshold has been reached. It does not
trigger mediation merely because the maximum round count was reached.

```json
{
  "scenario": "vendor",
  "config": { "...": "full NegotiationConfig" },
  "current_round": 3,
  "table": {
    "price": 1100000,
    "delivery_days": 30,
    "warranty_months": 18,
    "payment_days": 30
  },
  "table_by": "vendor",
  "previous_table": {
    "price": 1100000,
    "delivery_days": 30,
    "warranty_months": 18,
    "payment_days": 30
  },
  "stalled_rounds": 1,
  "last_progress_score": 0.62,
  "accepts": [],
  "last_accepts": [],
  "repeated_offer": false
}
```

The response contains `stalled_rounds`, `risk` (0–1), `progress_score`
(`number | null`), `detected`, and the configured `threshold`.

## 4. Response Contract

### 4.1 Successful Response (200)

```json
{
  "scenario": "vendor",
  "personalities": {
    "Supplier": "aggressive",
    "Buyer": "collaborative",
    "Finance": "risk_averse"
  },
  "parties": [
    { "id": "vendor", "role": "Supplier", "personality": "aggressive", "skill": "skilled" },
    { "id": "buyer", "role": "Buyer", "personality": "collaborative", "skill": "skilled" },
    { "id": "finance", "role": "Finance", "personality": "risk_averse", "skill": "expert" }
  ],
  "outcome": "deal",
  "outcome_reason": "All parties accepted the offer at round 8.",
  "rounds": 8,
  "final_terms": {
    "price": 1100000,
    "delivery_days": 25,
    "warranty_months": 12,
    "payment_days": 30
  },
  "satisfaction": {
    "Supplier": 0.72,
    "Buyer": 0.68,
    "Finance": 0.65
  },
  "transcript": [
    {
      "round": 0,
      "speaker": "Supplier",
      "speaker_id": "vendor",
      "decision": "open",
      "utility": 0.95,
      "message": "Our position is clear: we need price at ₹12,50,000 and delivery at 40 days.",
      "offer": { "price": 1250000, "delivery_days": 40, "warranty_months": 6, "payment_days": 0 },
      "reasoning": "Opening with my ideal terms."
    },
    {
      "round": 1,
      "speaker": "Buyer",
      "speaker_id": "buyer",
      "decision": "counter",
      "utility": 0.32,
      "message": "Could we meet nearer my position on price? I can trade on other terms, but need price to move to ₹9,80,000.",
      "offer": { "price": 980000, "delivery_days": 15, "warranty_months": 24, "payment_days": 60 },
      "reasoning": "Offer below this party's target. Conceded on delivery (lower priority); pushed on price."
    }
    // ... more entries
  ]
}
```

### 4.2 Response Field Definitions

| Field | Type | Description |
|-------|------|-------------|
| `scenario` | `"vendor" \| "job" \| "budget"` | Scenario identifier |
| `personalities` | `Record<string, string>` | Role → personality mapping |
| `parties` | `PartyInfo[]` | All parties with id, role, personality, skill |
| `outcome` | `"deal" \| "breakdown"` | Final result; a detected deadlock is a transcript event, not a terminal outcome |
| `outcome_reason` | `string` | Human-readable explanation |
| `rounds` | `integer` | Final round number reached |
| `final_terms` | `Record<string, number> \| null` | Agreed terms (canonical issue IDs) |
| `satisfaction` | `Record<string, number>` | Role → utility score [0,1] |
| `transcript` | `TranscriptEntry[]` | Chronological log of all actions |

#### PartyInfo

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | Machine ID |
| `role` | `string` | Human-readable role |
| `personality` | `string` | Personality identifier |
| `skill` | `string` | Skill level |

#### TranscriptEntry

| Field | Type | Description |
|-------|------|-------------|
| `round` | `integer` | Round number (0 = opening) |
| `speaker` | `string` | Human-readable role name |
| `speaker_id` | `string` | Party machine ID |
| `decision` | `"open" \| "counter" \| "accept" \| "reject"` | Decision type |
| `utility` | `number` | Acting party's utility [0,1] |
| `message` | `string` | User-facing message |
| `offer` | `Record<string, number> \| null` | Offer terms (serialized term field names, e.g., `delivery_days`, `warranty_months`, `payment_days`) |
| `reasoning` | `string` | Concise decision explanation |
| `kind` | `string \| null` | Optional transcript event type. Orchestrator events include `system`, `turn_assignment`, `round`, `deadlock`, and terminal `deal` or `breakdown`; mediator events use `mediator_analysis` and `mediator_recommendation`. `turn_assignment` is retained for internal turn tracking and omitted from the public transcript UI. |
| `deadlock_status` | `object \| null` | Optional `stalled_rounds`, `risk`, and `threshold` snapshot attached to round, detection, and mediation events. |

Coordinator entries identify themselves with `speaker_id: "orchestrator"` and
are not negotiation participants. Explicit `round` entries delimit the
orchestrator's round sequence; the frontend displays them as round separators
instead of inferring rounds from the number of transcript messages.

### 4.3 Outcome Values

| Backend Value | Meaning | Frontend Mapping |
|---------------|---------|------------------|
| `"deal"` | All required parties explicitly accepted the same final structured terms | `Agreement` |
| `"breakdown"` | Negotiations ended without agreement, including failed mediation, walk-away, or the round limit | `Breakdown` |

A deadlock indicates stalled progress and triggers mediation; it is recorded in
the transcript and does not itself end the negotiation. If resolution fails,
the final outcome is `breakdown`, with the deadlock event and breakdown reason
preserved in the history.

### 4.4 Response Examples by Outcome

#### Agreement (Deal)
```json
{
  "scenario": "vendor",
  "outcome": "deal",
  "outcome_reason": "All parties accepted the offer at round 8.",
  "rounds": 8,
  "final_terms": { "price": 1100000, "delivery_days": 25, "warranty_months": 12, "payment_days": 30 },
  "satisfaction": { "Supplier": 0.72, "Buyer": 0.68, "Finance": 0.65 }
}
```

#### No Agreement (Breakdown)
```json
{
  "scenario": "job",
  "outcome": "breakdown",
  "outcome_reason": "Candidate rejected at round 6: salary terms were beyond their walk-away limit.",
  "rounds": 6,
  "final_terms": null,
  "satisfaction": { "Candidate": 0.28, "Recruiter": 0.63, "Hiring Mgr": 0.55 }
}
```

#### Breakdown after deadlock
```json
{
  "scenario": "budget",
  "outcome": "breakdown",
  "outcome_reason": "Breakdown after deadlock detection: no meaningful progress was made for 3 consecutive rounds.",
  "rounds": 10,
  "final_terms": null,
  "satisfaction": { "Eng Head": 0.60, "Mkt Head": 0.50, "Ops Head": 0.46 }
}
```

---

## 5. Standardized Identifiers

### 5.1 Scenario IDs

| Canonical ID | Display Name | Description |
|--------------|--------------|-------------|
| `vendor` | Vendor Pricing | Commercial terms between buyer, vendor, finance |
| `job` | Job Offer | Compensation, joining date, work flexibility |
| `budget` | Project Budget | Allocate constrained budget across departments |

> **Must use canonical IDs** in all API requests and responses. Frontend display names (`vendor_pricing`, `job_offer`, `project_budget`) are UI-only.

### 5.2 Personality IDs

| Canonical ID | Display Label | Description |
|--------------|---------------|-------------|
| `aggressive` | Aggressive | Opens high, concedes slowly, jumps late |
| `collaborative` | Collaborative | Moderate opening, steady concessions, seeks trades |
| `risk_averse` | Risk-averse | Concedes early to secure deal, then holds |

> **Must use `risk_averse` (underscore)** in all API requests, backend models, and frontend engine types. The hyphenated form `risk-averse` is legacy and no longer used.

### 5.3 Skill Levels

| ID | Label |
|----|-------|
| `novice` | Novice |
| `skilled` | Skilled |
| `expert` | Expert |

### 5.4 Decision Types

| Value | Description |
|-------|-------------|
| `open` | First offer in negotiation |
| `counter` | Counter-offer |
| `accept` | Accept current offer |
| `reject` | Reject current offer (walk-away) |

---

## 6. Error Contract

### 6.1 Standardized Error Response Format

```json
{
  "error": "validation_error",
  "message": "Request validation failed",
  "details": [
    {
      "code": "literal_error",
      "field": "body -> scenario",
      "message": "Input should be 'vendor', 'job' or 'budget'"
    }
  ]
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `error` | `string` | **Yes** | Machine-readable error category |
| `message` | `string` | **Yes** | Human-readable summary |
| `details` | `ErrorDetail[]` | No | Per-field validation details |

#### ErrorDetail

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `code` | `string` | **Yes** | Pydantic error type (e.g., `literal_error`, `value_error`, `greater_than_equal`) |
| `field` | `string` | No | Field path (e.g., `body -> config -> parties -> 0 -> personality`) |
| `message` | `string` | **Yes** | Human-readable description |

### 6.2 HTTP Status Codes

| Status | Category | Error Value | Usage |
|--------|----------|-------------|-------|
| **422** | `validation_error` | Request validation failure | Invalid JSON, invalid enum values, range violations, model validator failures |
| **400** | `invalid_request` | Application-level error | Orchestrator `ValueError` (config mismatch, invalid opener) |
| **404** | `http_error` | Not found | Non-existent endpoint |
| **500** | `internal_server_error` | Unexpected error | Unhandled exceptions (no stack trace exposed) |

### 6.3 Error Examples

#### 422 — Validation Error
```json
{
  "error": "validation_error",
  "message": "Request validation failed",
  "details": [
    { "code": "literal_error", "field": "body -> scenario", "message": "Input should be 'vendor', 'job' or 'budget'" },
    { "code": "greater_than_equal", "field": "body -> max_rounds", "message": "Input should be greater than or equal to 1" }
  ]
}
```

#### 400 — Application Error
```json
{
  "error": "invalid_request",
  "message": "config issues do not match the vendor scenario"
}
```

#### 404 — Not Found
```json
{
  "error": "http_error",
  "message": "Not Found",
  "details": null
}
```

The catch-all route at `/` with `HTTPException(404, "Not Found")` ensures standardized error format for all unmatched routes.

#### 500 — Internal Server Error
```json
{
  "error": "internal_server_error",
  "message": "An unexpected error occurred"
}
```

### 6.4 Frontend Error Handling

The frontend parses errors via `BackendApiError`:

```typescript
interface BackendErrorDetail {
  code: string;
  field?: string;
  message: string;
}

interface BackendErrorResponse {
  error: string;
  message: string;
  details?: BackendErrorDetail[];
}

class BackendApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorResponse: BackendErrorResponse,
  ) { ... }
}
```

**Legacy Fallback:** If the backend returns the old `{"detail": "string"}` format, the adapter wraps it as:
```json
{ "error": "http_error", "message": "FastAPI request failed (422)." }
```

---

## 7. Frontend–Backend Integration

### 7.1 Request Construction

**File:** `frontend/src/lib/backendAdapter.ts` → `buildBackendScenarioConfig()`

1. Frontend engine config (`EngineConfig`) contains scenario, agents, issues, constraints
2. `buildBackendScenarioConfig()` maps to backend `BackendScenarioConfig`:
   - Agent `prefs.ideal` → `target`
   - Agent `prefs.reserve` → `walk_away`
   - Agent `w` (normalized weights) → `weights`
   - Engine issues → backend issues (with `derived` flag)
   - Engine constraint → backend constraint
3. Personality passed through unchanged (`risk_averse` standardized)

### 7.2 Request Sending

**File:** `frontend/src/features/arena/backend-simulation-api.ts` → `runBackendNegotiation()`

```typescript
const request: BackendNegotiationRequest = {
  scenario: "vendor",
  opener_personality: "aggressive",
  responder_personality: "collaborative",
  max_rounds: 12,
  config: backendConfig  // optional
};

await apiRequest("/negotiate/run", {
  method: "POST",
  body: request
});
```

### 7.3 Response Parsing

**File:** `frontend/src/features/arena/backend-simulation-api.ts` → `isBackendNegotiationResult()`

Validates:
- `scenario` matches request
- `outcome` in `["deal", "breakdown"]` (legacy `deadlock` responses are normalized to `breakdown`)
- `final_terms` structure matches scenario
- `transcript` entries have required fields

Normalizes party names via `mapPartyName()` (e.g., `"Supplier"` → `"Vendor"`).

### 7.4 Error Handling Flow

```typescript
try {
  const result = await runBackendNegotiation(request);
  // Success: process result
} catch (err) {
  if (err instanceof BackendApiError) {
    // Standardized error: err.status, err.errorResponse
    handleApiError(err.errorResponse);
  } else if (err instanceof BackendUnavailableError) {
    // Network failure
    startFallbackSimulation();
  } else {
    // Unexpected
    throw err;
  }
}
```

### 7.5 Personality Identifier Passing

| Layer | Identifier |
|-------|------------|
| Frontend UI (`types/negotiation.ts`) | `risk_averse` |
| Frontend Engine (`engine/types.ts`) | `risk_averse` |
| Backend Adapter (`toBackendPersonality`) | Identity (no conversion) |
| Backend API (`RunRequest`) | `risk_averse` |
| Backend Models (`NegotiationParty`, `AgentProfile`) | `risk_averse` |

---

## 8. Contract Limitations

### 8.1 Unimplemented Endpoints

| Endpoint | Status |
|----------|--------|
| `GET /negotiate/history` | Not implemented |
| `GET /negotiate/:id` | Not implemented |
| `POST /negotiate/stream` | Not implemented |
| WebSocket support | Not implemented |

### 8.2 Missing Features (Frontend Handoff vs Backend)

| Feature | Frontend Document | Backend Support |
|---------|-------------------|-----------------|
| Climate configuration (`stable`/`volatile`/`crisis`) | `SessionConfiguration.climate` | Not in API request |
| Orchestrator roles (`timekeeper`, `mediator`, etc.) | `SessionConfiguration.orchestratorRole` | Not in API request |
| Orchestrator autonomy levels | `SessionConfiguration.orchestratorAutonomy` | Not in API request |
| Practice mode (human participation) | `NegotiationMode = "practice"` | Not in API request |
| Custom scenarios | `ScenarioId = "custom"` | Not in API request |
| Event injection system | Frontend engine events | Not in backend |
| Emotion/trust tracking | `AgentReport`, `TrustMatrix` | Not in response |

### 8.3 Authentication & Authorization

| Feature | Status |
|---------|--------|
| User authentication | Not implemented |
| Role-based access control | Not implemented |
| Rate limiting | Not implemented |
| Request signing | Not implemented |

### 8.4 Known Contract Gaps

| Gap | Impact | Mitigation |
|-----|--------|------------|
| Frontend sends `mode` (`simulation`/`practice`) | Ignored by backend | Backend defaults to simulation |
| Frontend sends `climate` | Ignored by backend | Backend uses scenario defaults |
| Frontend sends `orchestrator` config | Ignored by backend | Backend uses scenario defaults |
| Budget `ops` issue marked `derived: true` | Backend expects it | Correctly handled |
| `final_terms` uses canonical IDs (`delivery`) vs `Terms` fields (`delivery_days`) | Frontend handles mapping | `mapBackendTerms` in adapter |

### 8.5 Response Fields Not Documented in Task 3

The actual backend response includes fields not in the Task 3 proposed schema:
- `personalities` (role → personality map)
- `parties` (full party info with skill)
- `satisfaction` keyed by role (not party_id)

These are documented in Section 4.2 above.

---

## Appendix: Quick Reference

### Canonical IDs Summary

| Category | Values |
|----------|--------|
| Scenarios | `vendor`, `job`, `budget` |
| Personalities | `aggressive`, `collaborative`, `risk_averse` |
| Skills | `novice`, `skilled`, `expert` |
| Decisions | `open`, `counter`, `accept`, `reject` |
| Final outcomes | `deal`, `breakdown` |
| Deadlock | Transcript event that may be followed by mediation and continued negotiation |

### Issue IDs by Scenario

| Vendor | Job | Budget |
|--------|-----|--------|
| `price` | `salary` | `eng` |
| `delivery` | `bonus` | `mkt` |
| `warranty` | `start` | `ops` |
| `payment` | `remote` | `timeline` |

### HTTP Status Quick Reference

| Status | Error Category | When |
|--------|----------------|------|
| 200 | — | Success |
| 400 | `invalid_request` | Orchestrator ValueError |
| 422 | `validation_error` | Pydantic validation failure |
| 404 | `http_error` | Unknown endpoint |
| 500 | `internal_server_error` | Unhandled exception |

---

*This document reflects the actual implemented system as of 2026-11-22. For historical task audit, see `docs/MILESTONE_2_TASK_1_MODEL_AUDIT.md`.*