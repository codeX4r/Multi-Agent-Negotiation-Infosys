# Multi-Agent Negotiation Arena

An AI-powered negotiation training and simulation platform for practicing
vendor pricing, job offer, and project budget negotiations.

The system combines a Next.js frontend with a FastAPI backend. Multiple
AI agents use personas, goals, constraints, and personality traits to
generate offers, evaluate responses, and manage negotiation outcomes.
It also supports human participation in Practice Mode.

## Features

- **Simulation Mode** - observe AI agents negotiate with one another
- **Practice Mode** - participate as a human negotiator against AI agents
- **Three scenarios** - vendor pricing, job offer, and project budget
- **Negotiation engine** - turn orchestration, concession evaluation,
  acceptance thresholds, and deadlock detection
- **LLM integration** - Gemini, Claude, OpenAI, or local Ollama models
- **Graceful fallback** - template-based wording when no LLM is configured
- **Session management** - create, update, retrieve, list, and delete sessions
- **MongoDB persistence** - optional session storage with an offline fallback
- **Voice support** - optional transcription and text-to-speech through
  the backend voice API
- **Outcome analysis** - final terms, satisfaction scores, concessions,
  agreement status, and negotiation transcripts
- **Interactive UI** - scenario setup, negotiation arena, results,
  analytics, and replay views

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | Next.js 15, React 19, TypeScript, Tailwind CSS 4 |
| Frontend state | Zustand |
| Frontend forms | React Hook Form and Zod |
| Frontend testing | Vitest and Playwright |
| Backend | Python, FastAPI, Pydantic |
| Database | MongoDB with Motor |
| LLM providers | Gemini, Anthropic, OpenAI, Ollama |
| Voice providers | Deepgram integration |

## Repository Structure

```text
.
├── frontend/                 # Next.js user interface
│   ├── src/app/              # Application routes
│   ├── src/components/       # Shared components
│   ├── src/features/         # Negotiation feature modules
│   ├── src/lib/              # API clients and utilities
│   └── tests/                # Frontend tests
├── backend/                  # FastAPI application
│   ├── app/api/              # REST and WebSocket routes
│   ├── app/engine/           # Negotiation and orchestration logic
│   ├── app/models/           # Internal domain models
│   ├── app/schemas/          # API contracts
│   ├── app/services/         # Application services
│   └── llm_wording_engine/   # Standalone natural-language engine
├── docs/                     # Architecture and implementation documentation
├── m4-llm-integration/       # LLM integration assets
└── LICENSE                   # MIT license
```

## Getting Started

### Prerequisites

- Python 3.10 or newer
- Node.js 18 or newer
- npm
- MongoDB (optional; the backend continues if MongoDB is unavailable)
- An LLM API key or local Ollama installation (optional)

### 1. Start the Backend

```bash
cd backend
python -m venv .venv
```

Activate the virtual environment:

```powershell
.venv\Scripts\Activate.ps1
```

Install dependencies and start FastAPI:

```bash
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Open:

- API documentation: <http://127.0.0.1:8000/docs>
- Browser demo: <http://127.0.0.1:8000/demo>
- Health check: <http://127.0.0.1:8000/api/v1/health>

### 2. Start the Frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open <http://localhost:3000>.

The frontend uses `http://127.0.0.1:8000` by default. Override it with
`NEXT_PUBLIC_API_URL` or `NEXT_PUBLIC_API_BASE_URL` in
`frontend/.env.local`.

```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

## Environment Configuration

Create `backend/.env` if provider, database, CORS, or voice settings are
needed.

```env
# Database
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=negotiation_arena

# LLM provider
LLM_PROVIDER=gemini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OLLAMA_HOST=http://localhost:11434
OLLAMA_MODEL=llama3.2

# Optional voice provider
DEEPGRAM_API_KEY=
DEEPGRAM_LANGUAGE=en-IN

# Comma-separated frontend origins
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

No provider key is required for basic negotiation engine operation. Without
an LLM provider, the wording engine uses offline templates.

## API Overview

The API is available below `/api/v1`.

| Area | Description |
|---|---|
| `/health` | Backend health status |
| `/negotiate/run` | Run a complete negotiation |
| `/negotiate/run/stream` | Stream negotiation progress |
| `/negotiate/step` | Run a single negotiation turn |
| `/negotiate/analyze` | Analyze negotiation state |
| `/negotiate/wording` | Generate agent wording |
| `/sessions` | Create, read, update, list, and delete sessions |
| `/voice` | Voice transcription, speech synthesis, and streaming |

FastAPI also exposes the complete interactive contract at `/docs`.

## Running Tests

Backend tests:

```bash
cd backend
python -m pytest tests/ -v
python -m pytest llm_wording_engine/tests/ -v
```

Frontend unit tests:

```bash
cd frontend
npm test
```

Frontend browser tests:

```bash
cd frontend
npx playwright install
npm run test:e2e
```

Lint and production build:

```bash
cd frontend
npm run lint
npm run build
```

## Negotiation Scenarios

| Scenario | Key issues |
|---|---|
| Vendor pricing | Unit price, delivery days, warranty, and payment terms |
| Job offer | Salary, bonus, start date, and remote work |
| Project budget | Engineering, marketing, operations, and timeline |

Each scenario supports configurable personalities such as aggressive,
collaborative, and risk-averse behavior, along with different agent
skill levels and objectives.

## Documentation

- [Backend documentation](backend/README.md)
- [Frontend documentation](frontend/README.md)
- [API contract](docs/API_CONTRACT.md)
- [System architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Implementation progress](docs/PROJECT_PROGRESS_AUDIT.md)
- [Export implementation](docs/EXPORT_IMPLEMENTATION.md)

## License

This project is licensed under the [MIT License](LICENSE).
