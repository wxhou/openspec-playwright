# API acceptance tests

This directory is an API-target Playwright suite. Tests use the `request`
fixture and `APIRequestContext`; no browser binaries are required.

- `api-client.ts` — `createApiClient(request)` wraps GET/POST/PUT/PATCH/DELETE
  and attaches `E2E_API_TOKEN` when it is set. Its presence marks the project
  as the API target.
- `test-data.ts` — `test` / `expect` plus `data.unique()` and
  `data.onCleanup()` for isolated write tests.
- `seed.spec.ts` — reachability check, plus an optional auth check.

## Environment

| Variable | Purpose |
| -------- | ------- |
| `BASE_URL` | API base URL; defaults to `http://localhost:${PORT:-3000}` |
| `E2E_API_TOKEN` | Bearer token attached to every request |
| `E2E_AUTH_API` + `E2E_USERNAME` + `E2E_PASSWORD` | Log in through the API and reuse cookies on the test's request context |

Credentials are never written to this suite. When no auth variable is set,
tests run unauthenticated.

## Run

```bash
npx playwright test
```

Change-mode specs live under `tests/playwright/changes/<name>/` and import
`../../test-data` / `../../api-client`.
