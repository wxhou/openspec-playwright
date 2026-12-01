# API acceptance tests

This directory is an API-target Playwright suite. Tests use the `request`
fixture and `APIRequestContext`; no browser binaries are required.

- `api-client.ts` — `createApiClient(request)` wraps GET/POST/PUT/PATCH/DELETE
  and attaches `E2E_API_TOKEN` when it is set. Its
  `openspec-pw:target=api` marker marks the project as the API target.
- `test-data.ts` — `test` / `expect` plus `data.unique()` and
  `data.onCleanup()` for isolated write tests.
- `seed.spec.ts` — reachability check, plus an optional auth check.

## Environment

| Variable | Purpose |
| -------- | ------- |
| `BASE_URL` | API base URL; when set, the tests use it and no local server is started |
| `E2E_SERVER_COMMAND` | Shell command that starts your API (any stack); Playwright runs it when `BASE_URL` is unset |
| `PORT` | Port the local server is expected on (defaults to 3000) |
| `E2E_API_TOKEN` | Bearer token attached to every request |
| `E2E_AUTH_API` + `E2E_USERNAME` + `E2E_PASSWORD` | Log in through the API and reuse cookies on the test's request context |

Startup order: `BASE_URL` → `E2E_SERVER_COMMAND` (run in this config's
directory) → the nearest `package.json` with a `start`/`serve`/`dev` script,
searched upward from this config's directory → no server (you run it
yourself). A local startup command
must serve `PORT`; apps that ignore it should set `BASE_URL` instead.
Credentials are never written to this suite. When no auth variable is set,
tests run unauthenticated.

## Run

```bash
npm install          # once, when this scaffold created package.json
npm run test:api     # or: npx playwright test
```

Change-mode specs live under `tests/playwright/changes/<name>/` and import
`../../test-data` / `../../api-client`.
