# Multi-Agent Negotiation Arena

Multi-Agent Negotiation Arena is an AI-powered negotiation training and
simulation platform. It supports AI-versus-AI simulation and human-versus-AI
practice across vendor pricing, job offer, and project budget scenarios.

The repository contains a Next.js frontend and a FastAPI backend. Agents use
personas, goals, constraints, and personality traits to create offers,
evaluate concessions, detect deadlocks, and generate negotiation outcomes.

## Features

- **Simulation Mode:** Observe autonomous AI agents negotiate
- **Practice Mode:** Participate as a human negotiator against AI agents
- **Three scenarios:** Vendor pricing, job offer, and project budget
- **Negotiation engine:** Turn orchestration, offer evaluation, concessions,
  utility scoring, mediation, and deadlock detection
- **LLM providers:** Gemini, Anthropic Claude, OpenAI, or local Ollama
- **Offline fallback:** Template-based wording when no LLM provider is available
- **Session management:** Create, retrieve, update, summarize, and delete sessions
- **Optional persistence:** MongoDB session storage through Motor
- **Voice support:** Speech transcription and text-to-speech through the API
- **Outcome reporting:** Final terms, satisfaction scores, transcript, exports,
  analytics, and replay

## Screenshots

<table>
  <tr>
    <td align="center"><strong>Home screen</strong><br><img src="docs/screenshots/home-screen.png" alt="Negotiation Arena home screen" width="100%"></td>
    <td align="center"><strong>Mode selection</strong><br><img src="docs/screenshots/mode-selection.png" alt="Simulation and practice mode selection" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><strong>Live negotiation</strong><br><img src="docs/screenshots/live-negotiation.png" alt="Live negotiation arena with transcript and metrics" width="100%"></td>
    <td align="center"><strong>Negotiation outcome</strong><br><img src="docs/screenshots/negotiation-outcome.png" alt="Negotiation outcome summary and analytics" width="100%"></td>
  </tr>
</table>

## Technology Stack

| Area | Technology |
|---|---|
| Frontend | Next.js 15, React 19, TypeScript, Tailwind CSS 4 |
| Frontend state | Zustand |
| Frontend forms | React Hook Form and Zod |
| Frontend testing | Vitest and Playwright |
| Backend | Python, FastAPI, Pydantic |
| Database | MongoDB with Motor |
| LLM providers | Gemini, Anthropic, OpenAI, Ollama |
| Voice | Deepgram integration |

## Repository Structure

```text
.
├── frontend/                 # Next.js application
│   ├── src/app/              # Application routes
│   ├── src/components/       # Shared components
│   ├── src/features/         # Arena feature modules
│   ├── src/lib/              # API, export, and utility code
│   ├── src/stores/           # Zustand stores
│   └── tests/                # Unit and Playwright tests
├── backend/                  # FastAPI application
│   ├── app/api/              # REST and WebSocket routes
│   ├── app/engine/           # Negotiation engine
│   ├── app/models/           # Internal domain models
│   ├── app/schemas/          # API request and response models
│   ├── app/services/         # Session and negotiation services
│   └── llm_wording_engine/   # LLM wording engine
├── docs/                     # Architecture and implementation documents
├── m4-llm-integration/       # LLM integration assets
└── LICENSE                   # MIT license
```

## Getting Started

### Prerequisites

- Python 3.10 or newer
- Node.js 18 or newer
- npm
- MongoDB (optional)
- An LLM API key or local Ollama installation (optional)

### Start the Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Backend URLs:

- API documentation: <http://127.0.0.1:8000/docs>
- Browser demo: <http://127.0.0.1:8000/demo>
- Health check: <http://127.0.0.1:8000/api/v1/health>

### Start the Frontend

Open a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open <http://localhost:3000>.

The frontend uses `http://127.0.0.1:8000` by default. Configure another
backend with `NEXT_PUBLIC_API_URL` or `NEXT_PUBLIC_API_BASE_URL` in
`frontend/.env.local`.

```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

## Environment Configuration

Create `backend/.env` for database, LLM, CORS, or voice settings.

```env
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=negotiation_arena

LLM_PROVIDER=gemini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OLLAMA_HOST=http://localhost:11434
OLLAMA_MODEL=llama3.2

DEEPGRAM_API_KEY=
DEEPGRAM_LANGUAGE=en-IN

CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

The negotiation engine can run without an external LLM provider. Without a
configured provider, the wording engine uses template-based responses.

## API Overview

The FastAPI routes are available below `/api/v1`.

| Area | Description |
|---|---|
| `/health` | Backend health status |
| `/negotiate/run` | Run a complete negotiation |
| `/negotiate/run/stream` | Stream negotiation progress |
| `/negotiate/step` | Run a single negotiation turn |
| `/negotiate/analyze` | Analyze negotiation state |
| `/negotiate/mediate` | Mediate a negotiation |
| `/negotiate/wording` | Generate or evaluate agent wording |
| `/sessions` | Session create, read, update, list, and delete operations |
| `/voice` | Voice transcription, speech synthesis, and streaming |

The interactive API contract is available at `/docs`.

## Negotiation Scenarios

| Scenario | Negotiation issues |
|---|---|
| Vendor pricing | Unit price, delivery days, warranty, and payment terms |
| Job offer | Salary, bonus, start date, and remote work |
| Project budget | Engineering, marketing, operations, and timeline |

Personalities include aggressive, collaborative, and risk-averse behavior.
Agents may also have different skill levels and role-specific objectives.

## Running Tests

Backend:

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

Lint and build:

```bash
cd frontend
npm run lint
npm run build
```

## Documentation

- [Complete documentation index](docs/README.md)
- [Project report](docs/PROJECT_REPORT.md)
- [Installation guide](docs/INSTALLATION.md)
- [Configuration guide](docs/CONFIGURATION.md)
- [User guide](docs/USER_GUIDE.md)
- [System architecture](docs/SYSTEM_ARCHITECTURE.md)
- [API contract](docs/API_CONTRACT.md)
- [Testing guide](docs/TESTING.md)
- [Security notes](docs/SECURITY.md)
- [Backend documentation](backend/README.md)
- [Frontend documentation](frontend/README.md)

## License

This project is licensed under the [MIT License](LICENSE).
