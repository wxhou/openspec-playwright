# App Exploration — project-api

BASE_URL: from playwright.config.ts (`use.baseURL`)
Browser tools: none

## Routes

| Route | Purpose | Auth | Ready signal |
|-------|---------|------|--------------|
| /health | Health check | none | 200 `{ "ok": true }` |
| /api/login | Exchange email/password for a bearer token | none | 200 `{ token, user }` |
| /api/projects | List or create projects | Bearer token | 200 / 201 |

## Test accounts

- admin@example.com / admin-pass-123 — role admin
- alice@example.com / alice-pass-123 — role member
- bob@example.com / bob-pass-123 — role member

## API contract

- POST /api/login `{ email, password }` → 200 `{ token, user: { email, role } }` or 401 `{ error: "Invalid credentials" }`. Send subsequent requests with `Authorization: Bearer <token>`.
- GET /api/projects → 200 `{ projects }`; admins see all projects, members see only their own. Missing or invalid token → 401 `{ error: "Unauthorized" }`.
- POST /api/projects `{ name }` → 201 `{ project }`; missing or blank name → 400 `{ error: "Name is required" }`. New projects start with status `draft` and ownerEmail equal to the caller.
- GET /api/projects/:id → 200 `{ project }`; owner and admin allowed; another member → 403 `{ error: "Forbidden" }`; missing → 404 `{ error: "Project not found" }`.
- PATCH /api/projects/:id/status `{ status }` → 200 `{ project }`. Allowed transitions are `draft` → `active` and `active` → `archived`; any other transition → 409 `{ error: "Invalid transition" }` and the status stays unchanged.
- DELETE /api/projects/:id → 204; owner and admin allowed; another member → 403 `{ error: "Forbidden" }`; missing → 404 `{ error: "Project not found" }`.
- Project fields: `{ id, name, ownerEmail, status }`; status is `draft`, `active`, or `archived`.

## Observed behaviors

- Invalid credentials, missing tokens, and forbidden ownership checks return JSON errors with the status codes above.
- Project status changes persist and are visible on subsequent GET requests.
- Deleting a project removes it so a later GET returns 404.
- State is in-memory and shared across requests and tests in the same server process.

## Exploration failures
None.
