# Contributing

Thank you for helping improve the Multi-Agent Negotiation Arena. Contributions
of bug reports, documentation, tests, and code are welcome.

## Before you start

- Search existing issues and pull requests to avoid duplicating work.
- For a substantial change, open an issue first to discuss the approach.
- For security concerns, follow [the security policy](docs/SECURITY.md) rather
  than opening a public issue.

## Development setup

The application has separate frontend and backend projects. Follow the
instructions in the [root README](README.md) to install and run them.

### Backend

From `backend/`, install dependencies and run the test suites:

```bash
python -m pip install -r requirements.txt
python -m pytest tests/ -v
python -m pytest llm_wording_engine/tests/ -v
```

### Frontend

From `frontend/`, install dependencies and run the available checks:

```bash
npm install
npm run lint
npm test
npm run build
```

Run browser tests with `npm run test:e2e` when your change affects browser
behavior. Install Playwright browsers first if needed with
`npx playwright install`.

## Making a change

- Keep changes focused and consistent with the existing code and project
  structure.
- Add or update tests for behavior your change introduces or fixes.
- Update relevant documentation when behavior, setup, or configuration changes.
- Never commit API keys, `.env` files, database credentials, or other secrets.
- Do not put LLM provider credentials in frontend environment variables.

## Pull requests

1. Create a branch for your change.
2. Make the change and run the relevant tests and checks.
3. Open a pull request describing the problem, solution, and verification.
4. Link related issues and call out any follow-up work or known limitations.

Keep pull requests reviewable and explain any user-facing or API changes.
