# API companion acceptance tests

This directory is a browserless Playwright suite that runs beside the Web
scaffold. It has its own config (`playwright.api.config.ts`), root
(`tests/api/`) and result directory (`tests/api/test-results/`); the Web
`playwright.config.ts` and `tests/playwright/` are not involved.

- `api-client.ts` — `createApiClient(request, { role })` wraps
  GET/POST/PUT/PATCH/DELETE. Without a role it uses the `default` role, then
  `E2E_API_TOKEN` or the legacy login variables. Its
  `openspec-pw:api-suite` marker identifies this suite.
- `test-data.ts` — `test` / `expect` plus `data.unique()` and
  `data.onCleanup()` for isolated write tests.
- `seed.spec.ts` — origin reachability check, plus an optional auth check.

This suite intentionally has no `BasePage`, `auth.setup.ts`,
`credentials.yaml`, `storageState` or UI login. Do not add them: the API
suite authenticates with request credentials only.

## Environment

| Variable | Purpose |
| -------- | ------- |
| `E2E_API_BASE_URL` | API origin; when set, the suite uses it and starts no local server |
| `E2E_API_SERVER_COMMAND` | Shell command that starts the API; Playwright runs it when `E2E_API_BASE_URL` is unset |
| `E2E_API_PORT` | Port the local API command must serve (default `3100`) |
| `E2E_API_TOKEN` | Bearer token for the single-role path |
| `E2E_API_ROLES` | JSON map of role name to `{ token }` or `{ username, password, endpoint? }`; `default` is used when no role is passed |
| `E2E_AUTH_API` + `E2E_USERNAME` + `E2E_PASSWORD` | Local-only legacy login through the API |

Startup order: `E2E_API_BASE_URL` → `E2E_API_SERVER_COMMAND` on
`E2E_API_PORT` → explicit missing-origin failure. The Web `BASE_URL`,
`E2E_SERVER_COMMAND` and `PORT` are never read, and an already-listening
server is never reused. If you run the API yourself, set
`E2E_API_BASE_URL`; if Playwright should start it, the command must serve
`E2E_API_PORT` (also exported as `PORT` to the child process).

Credentials are never written to this suite. When no auth variable is set,
tests run unauthenticated.

## Multiple roles

`E2E_API_ROLES` is a JSON object. Each entry uses exactly one auth method: a
token, or a username/password pair with an optional login `endpoint`:

```json
{
  "admin": { "token": "..." },
  "user": { "username": "...", "password": "..." },
  "auditor": { "username": "...", "password": "...", "endpoint": "/api/auditor/login" }
}
```

`createApiClient(request, { role: "admin" })` selects a role. `api.auth` is
`token`, `login` or `none`; call `api.login()` only when it is `login`. A role
login falls back to `E2E_AUTH_API` when the role has no `endpoint`.

CI must provide credentials through `E2E_API_ROLES`. The Web
`E2E_USERNAME` / `E2E_PASSWORD` are not passed to this suite in CI.

Use one `APIRequestContext` per role. A context that logged in as one role
carries that role's cookies, and a shared context would send them with another
role's requests:

```ts
test('admin and user see different data', async ({ playwright }, testInfo) => {
  const contextOptions = { baseURL: testInfo.project.use.baseURL };
  const adminContext = await playwright.request.newContext(contextOptions);
  const userContext = await playwright.request.newContext(contextOptions);
  try {
    const admin = createApiClient(adminContext, { role: 'admin' });
    const user = createApiClient(userContext, { role: 'user' });
    if (user.auth === 'login') await user.login();
    // ...
  } finally {
    await adminContext.dispose();
    await userContext.dispose();
  }
});
```

## Test data

Write tests use `test-data.ts`: `data.unique()` generates a value per test and
`data.onCleanup()` registers cleanup that runs even when the test fails. Do
not fabricate business entities or rely on another test's leftovers.

## Run

```bash
npx playwright test --config playwright.api.config.ts
# or, when the managed package script is installed:
npm run test:api
```

Change-mode specs live under `tests/api/changes/<name>/` and import
`../../test-data` / `../../api-client`.
