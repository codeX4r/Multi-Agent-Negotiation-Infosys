# Multi-Agent Negotiation Arena

Multi-Agent Negotiation Arena is an AI-powered negotiation training and
simulation platform. It supports AI-versus-AI simulation and human-versus-AI
practice across vendor pricing, job offer, and project budget scenarios.

<div align="center">
  <video src="docs/NegotiationArena.mp4" width="100%" controls autoplay muted loop>
    Your browser does not support the video tag.
  </video>
</div>

<table align="center">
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

<table align="center">
  <tr><th>Area</th><th>Technology</th></tr>
  <tr><td>Frontend</td><td>Next.js 15, React 19, TypeScript, Tailwind CSS 4</td></tr>
  <tr><td>Frontend state</td><td>Zustand</td></tr>
  <tr><td>Frontend forms</td><td>React Hook Form and Zod</td></tr>
  <tr><td>Frontend testing</td><td>Vitest and Playwright</td></tr>
  <tr><td>Backend</td><td>Python, FastAPI, Pydantic</td></tr>
  <tr><td>Database</td><td>MongoDB with Motor</td></tr>
  <tr><td>LLM providers</td><td>Gemini, Anthropic, OpenAI, Ollama</td></tr>
  <tr><td>Voice</td><td>Deepgram integration</td></tr>
</table>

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


## License

This project is licensed under the [MIT License](LICENSE).
