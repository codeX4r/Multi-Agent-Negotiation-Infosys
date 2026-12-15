# Multi-Agent Negotiation Training & Simulation Platform
## Engineering Audit Report

**Audit Date:** 2026-12-05
**Auditor:** Claude Fable 5.2
**Repository:** https://github.com/codeX4r/Multi-Agent-Negotiation-Infosys

---

## 1. Executive Summary

### Overall Implementation Assessment

The project has **two completely independent negotiation engines** that are not integrated:

| Component | Status |
|-----------|--------|
| Backend FastAPI + Python | PARTIALLY IMPLEMENTED |
| Frontend Next.js + TypeScript | PARTIALLY IMPLEMENTED |
| LLM Integration | BACKEND ONLY |
| Simulation Mode (AI vs AI) | WORKS with running backend |
| Practice Mode (Human vs AI) | WORKS with local engine only |

### Most Important Working Features

1. **Complete negotiation UI** with chat transcript, stance indicators, and metrics (ArenaScreen.tsx)
2. **Three scenario templates** fully defined in both frontend and backend
3. **Personality system** implemented consistently across both engines
4. **Deadlock detection** present in both engines

### Most Important Missing/Broken Components

1. **DISCONNECTED ENGINES** - Practice mode uses rule-based local engine, Simulation mode uses LLM backend
2. **No runtime verification** - All tests mock LLM/api responses
3. **Pareto efficiency missing** from frontend report
4. **Security exposure** - API key in backend/.env

### Critical Integration Gap

The frontend Practice Mode does NOT use the FastAPI negotiation engine. It runs a completely separate TypeScript-based simulation. This means:

- AI behavior differs between modes
- LLM responses are never tested
- Backend features (analytics, ZOPA) are unavailable in Practice mode

---

## 2. Actual Technology Stack

| Layer | Technology | Version/Notes |
|-------|------------|---------------|
| Frontend | Next.js App Router | 15.5.6 |
| Language | TypeScript | Strict, no `any` |
| Styling | Tailwind CSS | 4.3.5 |
| State Management | Zustand | v5.1.0, persistent |
| API Calls | Fetch API | Custom wrapper |
| Testing | Vitest, Playwright | Unit + E2E |
| Backend | FastAPI | Python 3.12 |
| Pydantic | v2 | Schemas and models |
| Database | MongoDB Atlas | Motor async driver |
| LLM Client | Custom abstraction | Gemini, Claude, OpenAI, Ollama |
| API | REST/JSON | /api/v1/* endpoints |

---

## 3. Actual Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        FRONTEND (Next.js 15)                       │
├─────────────────────────────────────────────────────────────────────┤
│  Pages: /app/page.tsx → ArenaScreen.tsx                           │
│  Features:                                                         │
│    - Simulation Mode: Calls FastAPI /api/v1/negotiate/run        │
│    - Practice Mode: Uses LOCAL TypeScript negotiation engine       │
│                                                                     │
│  State Management: Zustand (ui-store, config-store, session-store) │
│  Local Engine: frontend/src/engine/                                  │
│    - orchestrator.ts (Deterministic rule-based)                     │
│    - scenarios.ts (3 scenario definitions)                          │
│    - utility.ts (Concession curves, ZOPA, Pareto)                 │
│  API Client: backendAdapter.ts, api-client.ts                       │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ REST API (localhost:8000)
                                │
┌───────────────────────────────▼─────────────────────────────────────┐
│                       BACKEND (FastAPI)                           │
├─────────────────────────────────────────────────────────────────────┤
│  Routes:                                                             │
│    POST /api/v1/negotiate/run   → Orchestration via LLM             │
│    POST /api/v1/negotiate/wording → LLM wording generation          │
│    Session management (CRUD)                                       │
│                                                                     │
│  LLM Provider: llm_wording_engine/                                   │
│    - GeminiClient (main, default)                                    │
│    - ClaudeClient, OpenAIClient, OllamaClient                       │
│    - ScriptedClient (testing)                                       │
│                                                                     │
│  Negotiation Engine: app/engine/                                     │
│    - orchestrator.py (LLM-driven negotiation flow)                   │
│    - llm_agent.py (agent decision making via LLM)                   │
│    - evaluation.py (utility, concession curves)                     │
│    - analytics.py (ZOPA, Pareto)                                    │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 4. Repository Structure

```
mans/ (project root)
├── backend/
│   ├── app/
│   │   ├── main.py                    # FastAPI entry point
│   │   ├── api/routes/*.py            # API endpoints
│   │   ├── models/*.py                # Domain models
│   │   ├── schemas/*.py               # Pydantic schemas
│   │   ├── services/*.py              # Business logic
│   │   └── engine/*.py                # LLM-powered negotiation
│   ├── llm_wording_engine/            # Standalone LLM module
│   ├── tests/                         # 23 backend tests
│   └── .env                           # EXPOSED API KEY (security issue)
├── frontend/
│   ├── src/
│   │   ├── app/page.tsx               # Main router
│   │   ├── features/arena/ArenaScreen.tsx  # Main negotiation UI
│   │   ├── engine/                    # LOCAL (NOT LLM) engine
│   │   ├── hooks/useSimulation.ts     # Simulation orchestration
│   │   ├── lib/backendAdapter.ts      # API adapter layer
│   │   └── stores/*.ts                # Zustand stores
│   └── tests/
│       ├── e2e/ai-simulation.spec.ts  # MOCKS backend
│       └── unit/*.test.ts             # Unit tests
└── ENGINEERING_AUDIT_REPORT.md        # This file
```

---

## 5. Frontend Implementation Audit

### Key Files

| File | Purpose |
|------|---------|
| `src/features/arena/ArenaScreen.tsx` | Complete arena UI with transcript, metrics, controls |
| `src/engine/orchestrator.ts` | **Deterministic TypeScript engine** (NO LLM) |
| `src/engine/simulation.ts` | Simulation wrapper class |
| `src/engine/utility.ts` | Utility calculations, concession curves |
| `src/hooks/useSimulation.ts` | **CRITICAL:** Dual-path logic (backend vs local) |
| `src/lib/backendAdapter.ts` | API request/response adaptation |

### Execution Paths

**Simulation Mode (AI vs AI):**
```
ArenaScreen.togglePlay() → useSimulation.runLoop() 
  → runBackendScenarioNegotiation() → POST /api/v1/negotiate/run
  → FastAPI orchestrator → LLM agent decisions → Response
  → adaptBackendResult() → UI renders transcript
```

**Practice Mode (Human vs AI):**
```
ArenaScreen.togglePlay() → useSimulation.runLoop()
  → sim.step() [LOCAL ENGINE]
  → NegotiationEngine.step() 
    → aiAct() [rule-based decision making]
    → humanAct() [handles human input]
  → UI renders local state
```

### Key Finding: Mode Selection Logic

**File:** `useSimulation.ts:129-134`
```typescript
const isSimMode = engineConfig.mode === 'simulation' && isBuiltInBackendScenario;

// In onTurn hook:
if (isSimMode) return; // Backend handles thinking display
// ... local engine code runs otherwise
```

**Practice mode NEARLY NEVER uses the backend.**

---

## 6. Backend Implementation Audit

### Key Files

| File | Purpose |
|------|---------|
| `app/main.py` | FastAPI app initialization |
| `app/api/routes/negotiation.py` | `/negotiate/run`, `/negotiate/wording` |
| `app/engine/orchestrator.py` | **LLM-driven negotiation loop** |
| `app/engine/llm_agent.py` | LLM decision making via prompts |
| `app/engine/llm_provider.py` | Provider abstraction |
| `app/models/negotiation.py` | NegotiationConfig, Party, Issue |
| `llm_wording_engine/llm_client.py` | Multi-provider LLM client |

### LLM Integration Evidence

**File:** `backend/app/engine/llm_agent.py:20-64` (System Prompt)
```
You are a {personality} negotiator acting as {role}.
Your private objectives: {private_objectives}
Your targets: {target_summary}
Your BATNA: {walk_away_summary}
Conversation history: {history_summary}
```

**Function:** `LLMAgent.decide()` (line 355)
- Builds comprehensive prompt with persona, goals, history
- Calls `provider.complete()` to get LLM response
- Parses JSON, validates against business rules
- Retries with validation feedback on errors

### API Endpoints

| Method | Path | Handler | Purpose |
|--------|------|---------|---------|
| POST | `/api/v1/negotiate/run` | `negotiate.py:16` | Run full negotiation |
| POST | `/api/v1/negotiate/wording` | `negotiate.py:53` | Generate LLM wording |
| GET | `/api/v1/sessions` | `sessions.py` | List sessions |
| POST | `/api/v1/sessions` | `sessions.py` | Create session |
| GET | `/health` | `health.py` | Health check |

---

## 7. LLM Integration and Agent Reasoning Audit

### Is actual LLM integrated?

**✅ YES, in Backend Only**

### Provider Evidence

**File:** `llm_wording_engine/llm_client.py`
- `GeminiClient` (default, auto-detected)
- `ClaudeClient` (ANTHROPIC_API_KEY)
- `OpenAIClient` (OPENAI_API_KEY)
- `OllamaClient` (local)

**File:** `llm_provider.py:100-141`
```python
def create_provider(config: Optional[ProviderConfig] = None) -> Optional[LLMProvider]:
    # Auto-detects first provider with valid API key
    # Returns None if no keys configured (offline mode)
```

### Prompt Content Evidence

**Persona:** `llm_agent.py:20` - Personality in prompt
**Goals:** `llm_agent.py:193` - Target and walk_away in prompt
**Constraints:** Included in prompt summary
**History:** `llm_agent.py:221` - Last 8 transcript entries
**Previous offers:** Included in context

### LLM Influence on Decisions

**Backend:** LLM generates complete JSON response with:
- `action`: open/counter/accept/reject
- `message`: Natural language
- `proposed_terms`: Offer terms
- `reasoning`: Strategic explanation
- `confidence`: 0-1 score

**Frontend Local Engine:** Deterministic rules:
```typescript
// orchestrator.ts:452-460
if (u >= lateDealThreshold || u >= P.acceptBar) {
  decision = 'accept';
} else if (!table) {
  decision = 'open';
  x = generateOffer(agent, ...);
} else {
  decision = 'counter';
  x = generateOffer(agent, T, ...);
}
```

---

## 8. Frontend-Backend Wiring Audit

### Confirmed Wiring Faults

| ID | Severity | Issue | Evidence |
|----|----------|-------|----------|
| WF-001 | CRITICAL | Practice Mode uses local engine, NOT backend | `useSimulation.ts:486-495` never calls backend in practice mode |
| WF-002 | HIGH | API URL hardcoded to localhost:8000 | `backendAdapter.ts:283-287` |
| WF-003 | MEDIUM | Wording endpoint exists but rarely used | Only called in `rephrase` hook |
| WF-004 | MEDIUM | No session persistence in tests | All tests mock responses |

### Expected vs Actual Behavior

| Feature | Expected | Actual |
|---------|----------|--------|
| Practice Mode AI | LLM-powered decisions | Rule-based decisions |
| Simulation Mode AI | LLM-powered decisions | LLM-powered (if backend running) |
| Both modes consistent | Same behavior | Different behavior |
| Backend reachable | Production URL | localhost:8000 only |

---

## 9. Detailed Wiring Faults and Failures

### WF-001: Practice Mode Engine Disconnect (CRITICAL)

**File:** `frontend/src/hooks/useSimulation.ts:486-495`
```typescript
if (draft.mode === 'simulation') {
  runLoop(true);  // Goes to backend
  return;
}

// FOR PRACTICE MODE - starts LOCAL ENGINE loop
ui.setArenaPlaying(true);
runLoop(true);  // Uses sim.step(), NEVER calls backend
```

**Root Cause:** Separate code paths for each mode

**Impact:** Human participants get different AI behavior than observers

**Fix:** Make practice mode call backend for AI decisions, pass human input to backend

---

## 10. AI-vs-AI Simulation Assessment

**Status:** IMPLEMENTED (with running backend)

**Evidence:**
- `useSimulation.ts:445-461`: Runs backend negotiation
- `backend-simulation-api.ts:503-521`: Posts to `/api/v1/negotiate/run`
- E2E tests mock successful backend responses
- Tests verify: outcome in ["deal","breakdown","deadlock"], transcript exists

**Verification Gap:** No test runs against real LLM API

---

## 11. Human-vs-AI Practice Assessment

**Status:** IMPLEMENTED (using LOCAL ENGINE)

**Evidence:**
- `useSimulation.ts:716`: `humanAct()` operates on local Simulation
- `orchestrator.ts:598-774`: Local `humanAct()` handles practice mode
- AI uses rule-based (`aiAct()`) not LLM-based
- Offer generation: Perturbations with constraints

**CRITICAL GAP:** Practice mode AI does NOT use LLM

---

## 12. Three Scenario Template Assessment

| Scenario | Status | Evidence |
|----------|--------|----------|
| Vendor Pricing | COMPLETE | `scenarios.ts:68-186`, `SCENARIO_ISSUES["vendor"]` |
| Job Offer | COMPLETE | `scenarios.ts:188-298`, `SCENARIO_ISSUES["job"]` |
| Project Budget | COMPLETE | `scenarios.ts:300-411`, `SCENARIO_ISSUES["budget"]` |

All three have:
- Complete issue definitions
- Three pre-built roles with goals
- Personality configuration
- Event triggers
- Constraint handling (budget only)

---

## 13. Eight-Module Compliance Matrix

| Module | Status | Confidence | Evidence |
|--------|--------|------------|----------|
| 1. Scenario Selection | IMPLEMENTED | HIGH | `scenarios.ts`, `SetupScreen.tsx` |
| 2. Orchestrator | PARTIALLY IMPLEMENTED | HIGH | Backend=LLM, Frontend=local engine separate |
| 3. LLM-Powered Reasoning | PARTIALLY IMPLEMENTED | HIGH | Backend only (`llm_agent.py:355`) |
| 4. Counteroffer Evaluation | IMPLEMENTED | HIGH | Both engines (`evaluation.py:257`, `orchestrator.ts:439-470`) |
| 5. Deadlock Detection | IMPLEMENTED | HIGH | Both (`checkDeadlock()` in both engines) |
| 6. Negotiation Arena UI | IMPLEMENTED | HIGH | `ArenaScreen.tsx` complete |
| 7. Human Participant Interface | IMPLEMENTED | HIGH | `humanAct()` in local engine |
| 8. Outcome Evaluation | PARTIALLY IMPLEMENTED | MEDIUM | Missing Pareto in frontend |

---

## 14. Milestone Assessment

| Milestone | Status | Evidence |
|-----------|--------|----------|
| M1 - Theory/Design | COMPLETE | All scenarios, personalities, goals documented |
| M2 - Core Engine | PARTIALLY COMPLETE | Backend is LLM-based, Frontend is rule-based - DISCONNECTED |
| M3 - Interactive Arena | PARTIALLY COMPLETE | UI complete, but AI behavior differs by mode |
| M4 - Evaluation/Reporting | PARTIALLY COMPLETE | Most features work, Pareto missing |

---

## 15. API Endpoint and Data Contract Inventory

### Request Contracts

**RunRequest** (`backend/schemas/negotiation.py:12-25`)
```python
{
  scenario: "vendor"|"job"|"budget",
  opener_personality: "aggressive"|"collaborative"|"risk_averse" | None,
  responder_personality: same | None,
  max_rounds: int (1-100),
  config: NegotiationConfig | None
}
```

**BackendNegotiationRequest** (`backendAdapter.ts:9-15`)
```typescript
{
  scenario: "vendor"|"job"|"budget",
  opener_personality: "aggressive"|"collaborative"|"risk_averse",
  responder_personality: same,
  max_rounds: number,
  config?: BackendScenarioConfig
}
```

✅ Contracts align via `buildBackendScenarioConfig()`

### Response Contracts

**BackendRunResponse** has:
- outcome: "deal"|"breakdown"|"deadlock"
- transcript: array with turn data
- final_terms, satisfaction, analytics
- parties with personality/skill

---

## 16. Runtime and End-to-End Test Results

### Tests Exist But Mock LLM/API

**Backend Tests (pytest):**
- File: `tests/test_orchestrator_llm.py`
- Mock with `ScriptedClient` returning JSON strings
- Verify structure, not LLM behavior

**Frontend E2E Tests (Playwright):**
- File: `tests/e2e/ai-simulation.spec.ts`
- Mock: `page.route('**/api/v1/negotiate/run')`
- Cannot test real LLM without running backend with API keys

### Cannot Verify Runtime Because:
1. LLM API credentials required
2. MongoDB Atlas required
3. Tests mock all external calls

---

## 17. Database and Persistence Assessment

**MongoDB Atlas configured in `backend/.env`:**
- `MONGODB_URI` - Connection string
- `MONGODB_DB_NAME` - Database name

**Model:** `NegotiationSessionInDB` (`models/session.py`)
- Stores: outcome, terms, transcript, satisfaction
- Indexes on created_at, scenario, outcome
- NOT used in frontend Practice Mode

---

## 18. Known Bugs and Missing Functionality

| ID | Type | Description | File |
|----|------|-------------|------|
| BUG-001 | CRITICAL | Practice Mode uses different AI engine | `useSimulation.ts` |
| BUG-002 | HIGH | Pareto efficiency not computed in frontend | `orchestrator.ts` |
| BUG-003 | MEDIUM | API URL hardcoded to localhost | `backendAdapter.ts` |
| BUG-004 | SECURITY | API key in version-controlled file | `backend/.env` |

---

## 19. Technical Debt and Maintainability

| Issue | Severity | Location |
|-------|----------|----------|
| Two negotiation engines | CRITICAL | `engine/orchestrator.py` vs `orchestrator.ts` |
| Mock-heavy tests | HIGH | All test files |
| No integration tests | HIGH | No backend-frontend tests |
| API key exposure | CRITICAL | `backend/.env` |

---

## 20. Prioritized Implementation Roadmap

### P0 — Critical Blockers

| ID | Problem | Fix | Files |
|----|---------|-----|-------|
| P0-001 | Disconnected engines | Unify on backend LLM for both modes | `useSimulation.ts`, `ArenaScreen.tsx` |

### P1 — Essential Requirements

| ID | Problem | Fix | Files |
|----|---------|-----|-------|
| P1-001 | Security: exposed API key | Delete `backend/.env`, use `.env.example` | `backend/.env` |
| P1-002 | No runtime verification | Run integration tests with real API | Tests |
| P1-003 | Pareto missing in frontend | Implement or import from backend | `orchestrator.ts` |

### P2 — Quality and Reliability

| ID | Problem | Fix | Files |
|----|---------|-----|-------|
| P2-001 | API URL not configurable | Read from NEXT_PUBLIC vars properly | `backendAdapter.ts` |
| P2-002 | Mock-heavy tests | Add integration test mode | Test config |

### P3 — Enhancements

| ID | Problem | Fix | Files |
|----|---------|-----|-------|
| P3-001 | Unused wording endpoint | Remove or document | `negotiation.py` |

---

## 21. Final Readiness Verdict

1. **How much implemented?** ~60% - Core pieces work but are disconnected
2. **Percentage:** Not meaningfully calculable without weighting subjective factors
3. **Milestone 1:** COMPLETE
4. **Milestone 2:** PARTIALLY COMPLETE
5. **Milestone 3:** PARTIALLY COMPLETE
6. **Milestone 4:** PARTIALLY COMPLETE
7. **AI-vs-AI end to end?** YES (with running backend)
8. **Human-vs-AI end to end?** YES (using local engine, not LLM)
9. **All 3 scenarios functional?** YES
10. **Actual LLM integrated?** YES in backend only
11. **Frontend communicates with FastAPI?** PARTIALLY (only Simulation mode)
12. **Same negotiation state?** NO (Practice uses local state)
13. **Wiring failures confirmed?** YES (WF-001)
14. **Deadlock detection operational?** YES (both engines)
15. **Outcome reports accurate?** PARTIALLY (missing Pareto)

### Five Most Critical Problems

1. **CRITICAL:** Practice Mode uses rule-based engine, not LLM backend
2. **CRITICAL:** API key exposed in repository
3. **HIGH:** No runtime verification without credentials
4. **HIGH:** Pareto efficiency missing from frontend
5. **MEDIUM:** Hardcoded API URL prevents production deployment

### Recommended Next Priority

**Delete `backend/.env`** to remove exposed API key before any further development.

Then **unify the engines** by making Practice Mode call the FastAPI backend for AI decisions, passing human input to the backend.

---

*Report generated by Claude Fable 5.2 - Engineering Audit Tool*