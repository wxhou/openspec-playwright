# App Knowledge

## Routes
- /health — no auth — ready signal: 200 `{ "ok": true }`
- /api/login — no auth — returns a bearer token
- /api/projects — bearer auth — scoped by role and owner

## Risks
- Project state is shared across tests; use unique project names and clean up created projects through the API.
- Use the existing `tests/playwright/shared/project-helpers.ts` helpers for login and project operations.
- Ownership and role checks matter: member isolation and admin visibility must both be verified.
- Status transitions are stateful; illegal transitions must not mutate the project.

## Exploration State
- Initial exploration complete.
