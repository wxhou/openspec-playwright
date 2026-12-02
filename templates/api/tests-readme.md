# API acceptance tests

This directory is an API-target Playwright suite. Tests use the `request`
fixture and `APIRequestContext`; no browser binaries are required.

- `api-client.ts` — `createApiClient(request, { role })` wraps
  GET/POST/PUT/PATCH/DELETE. Without a role it uses the `default` role, then
  `E2E_API_TOKEN` or the legacy login variables. Its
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
| `E2E_API_TOKEN` | Bearer token for the single-role path |
| `E2E_AUTH_API` + `E2E_USERNAME` + `E2E_PASSWORD` | Log in through the API and reuse cookies on the test's request context |
| `E2E_API_ROLES` | JSON map of role name to `{ token }` or `{ username, password, endpoint? }`; `default` is used when no role is passed |

Startup order: `BASE_URL` → `E2E_SERVER_COMMAND` (run in this config's
directory) → the nearest `package.json` with a `start`/`serve`/`dev` script,
searched upward from this config's directory → no server (you run it
yourself). A local startup command must serve `PORT`; apps that ignore it
should set `BASE_URL` instead. Credentials are never written to this suite.
When no auth variable is set, tests run unauthenticated.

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

## Run

```bash
npm install          # once, when this scaffold created package.json
npm run test:api     # or: npx playwright test
```

Change-mode specs live under `tests/playwright/changes/<name>/` and import
`../../test-data` / `../../api-client`.
