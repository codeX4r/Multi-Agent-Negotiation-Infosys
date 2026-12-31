# Project documentation

These pages describe the checked-in implementation. Runtime contracts and source files take precedence if code changes before the docs are updated. Mermaid in `diagram/` is the maintained diagram source.

## Start here

- [Project overview](PROJECT_OVERVIEW.md) — what runs in the browser and backend.
- [Installation](INSTALLATION.md) and [configuration](CONFIGURATION.md) — local setup and environment variables.
- [User guide](USER_GUIDE.md) — current screens and session behavior.
- [Project report](PROJECT_REPORT.md) — consolidated implementation report.

## Implementation

| Topic | Document |
| --- | --- |
| System and frontend | [System architecture](SYSTEM_ARCHITECTURE.md), [Frontend architecture](FRONTEND_ARCHITECTURE.md) |
| Backend and negotiation | [Backend architecture](BACKEND_ARCHITECTURE.md), [Negotiation engine](NEGOTIATION_ENGINE.md), [Multi-agent model](MULTI_AGENT_ARCHITECTURE.md) |
| Scenarios and data | [Scenarios](SCENARIOS.md), [Database design](DATABASE_DESIGN.md) |
| HTTP API | [API documentation](API_DOCUMENTATION.md), [API contract](API_CONTRACT.md) |
| LLM behavior | [LLM integration](LLM_INTEGRATION.md), [Prompt architecture](PROMPT_ARCHITECTURE.md), [Prompt notes](PROMPT.md) |
| Exports | [Export and reporting](EXPORT_AND_REPORTING.md), [export implementation map](EXPORT_IMPLEMENTATION.md) |
| Maintenance | [Developer guide](DEVELOPER_GUIDE.md), [Testing](TESTING.md), [Security](SECURITY.md) |
| Requirements | [Software requirements](SOFTWARE_REQUIREMENTS.md) — current observable behavior, not a roadmap |

## Diagrams and design references

- [As-built Mermaid diagrams](diagram/README.md) describe current source behavior.
- [Concept and wireframe images](digitalDiagramsAnnika/README.md) preserve design references and distinguish sketches from implemented behavior.

## Documentation maintenance

When changing behavior, update the closest source-backed page and any affected Mermaid diagram. Keep API route names aligned with `backend/app/api/routes/`, schema details with Pydantic models, and frontend behavior with `frontend/src/`. Do not record test counts or completion dates in maintained docs; test results belong to the relevant run or change report.
