# OpenSpec + Playwright E2E Verification

[中文说明](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/openspec-playwright.svg)](https://www.npmjs.com/package/openspec-playwright)
[![npm downloads](https://img.shields.io/npm/dm/openspec-playwright.svg)](https://www.npmjs.com/package/openspec-playwright)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node >= 22](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](https://nodejs.org)
[![CI](https://github.com/wxhou/openspec-playwright/actions/workflows/ci.yml/badge.svg)](https://github.com/wxhou/openspec-playwright/actions/workflows/ci.yml)

Turn an OpenSpec change — the `openspec/changes/<name>/` folder with its delta specs — into Playwright E2E tests from your AI editor: one command plans, generates, runs, and reports the tests without hand-wiring a harness.

`spec → plan → generate → run → heal → report`: tests come from the change spec (each keeps a `// spec: capability#requirement` anchor), and each run ends with a per-change report.

![One change through the loop: change spec → editor command → Playwright specs → quality gate → report](https://raw.githubusercontent.com/wxhou/openspec-playwright/main/docs/public/assets/workflow.svg)

## Why this exists

Playwright gives you a runner, not the link between a behavior and the test that proves it. Hand-written E2E drifts from the spec, and asking a model for tests without that link produces plausible code with no anchor back to intent. Here every test starts from a requirement in the change's delta spec and keeps a `// spec:` anchor, so a deleted requirement becomes a visible audit finding instead of silent coverage loss.

| | Bare Playwright | Hand-written E2E | Prompted tests | openspec-pw |
|---|---|---|---|---|
| Source of truth | your code | your code | the prompt | the change's delta spec |
| Link back to behavior | naming and comments | naming and comments | none by default | one `// spec:` anchor per test |
| Requirement changed | edit by hand | edit by hand | regenerate | update in place; `audit` flags orphans |
| End of run | runner report | runner report | runner report | coverage, audit, gate and a per-change report |

## Requirements

- Node.js 22+
- OpenSpec 1.x or 2.x initialized in the project (3.x is not supported)
- One supported AI coding editor (table below)

## Install

```bash
npm install -g openspec-playwright@latest
```

Use npm. `openspec-pw update` self-updates through `npm install -g`, so a pnpm/bun/yarn global install would create a second, conflicting copy.

## Quick start

This walkthrough uses the Web target. For API, run `openspec-pw init --api` and skip the browser install; for mini-program, run `openspec-pw init --miniprogram` and follow [Mini program](#mini-program).

```bash
# in the project root
npm install -g @fission-ai/openspec@latest
openspec init --scope project        # OpenSpec 1.x: openspec init
openspec-pw init                     # writes the editor command and test scaffold
npm i -D @playwright/test@^1.65      # if the project does not have it
npx playwright install chromium      # Linux CI: add --with-deps
```

Start the dev server in a second terminal and keep it running:

```bash
npm run dev                          # set BASE_URL if detection misses it
```

Then check that the browser, server and config work:

```bash
npx playwright test tests/playwright/seed.spec.ts
```

`seed.spec.ts` is the smoke test for the setup. After it passes, run the generated command from the editor table, for example `/openspec-e2e <change>`. Create the change and its delta specs first if needed: `openspec new change <name>`. Add `--auto` for a headless run with no human checkpoint. Specs are written to `tests/playwright/changes/<name>/<name>.spec.ts`; reports to `openspec/reports/`.

`init` writes the editor command, a `tests/playwright/` scaffold (config, seed, page object, auth), the coding-standards section in `AGENTS.md`, and `lint-guidelines.md`.

## Editors

`init` auto-detects configured editors and installs the command or skill for each. On OpenSpec 1.x the same artifacts install at `opsx-` paths: `/opsx:e2e` in Claude Code, CodeBuddy and Gemini CLI, `/opsx-e2e` elsewhere, `$opsx-e2e` in Codex, `/skill:opsx-e2e` in Kimi Code.

| Editor | `--tools` id |
|---|---|
| Claude Code | `claude` |
| OpenCode | `opencode` |
| Cline | `cline` |
| Cursor | `cursor` |
| Pi | `pi` |
| Oh My Pi | `omp` |
| CodeBuddy CLI | `codebuddy` |
| MiniMax Code | `minimax` |
| DeepSeek Harness | `dsh` |
| Gemini CLI | `gemini` |
| Qwen Code | `qwen` |
| GitHub Copilot | `github-copilot` |
| Roo Code | `roocode` |
| Trae | `trae` |
| Codex | `codex` |
| Kimi Code | `kimi` |

Invoke the installed command as `/openspec-e2e <change>` in every editor except DeepSeek Harness (the `openspec-e2e` skill), Codex (`$openspec-e2e <change>`) and Kimi Code (`/skill:openspec-e2e <change>`).

`oh-my-pi` is an alias for `omp`, `minimax-code` for `minimax`; IDs are case-insensitive. Limit the install set with `--tools claude,cursor`, `--tools all`, or `--tools none`.

## MCP

Playwright MCP is user-managed and the default browser tool: add the browser-only `playwright` server (`npx @playwright/mcp@latest`) in your editor's MCP configuration (Claude Code: `claude mcp add --scope project playwright npx @playwright/mcp@latest`); see the [Playwright MCP docs](https://playwright.dev/docs/getting-started-mcp). Use only Playwright MCP unless it is absent or cannot complete the step; [Chrome DevTools MCP](https://developer.chrome.com/blog/chrome-devtools-mcp) is the fallback. openspec-pw never writes MCP config; without either, the workflow uses `openspec-pw explore`, the CLI, and run artifacts. Pi and DeepSeek Harness fall back to `openspec-pw explore`.

## Targets

`init` uses Web when it detects a frontend project. With no web or mini-program signal and no target flag, it installs minimal mode: `tests/README.md` plus the standards, no Playwright scaffold. Choose another target with a flag; `--frontend` / `--no-frontend` force or suppress the browser scaffold.

### Web

Full browser scaffold: `playwright.config.ts`, `seed.spec.ts`, `BasePage.ts`, auth setup and test data. The dev script and port are detected for Vite, Next, Nuxt and Astro; `test-data.ts` provides unique values and cleanup hooks. Specs live in `tests/playwright/` (all mode) or `tests/playwright/changes/<name>/` (change mode). `--no-frontend` installs only `tests/README.md` and the coding-standards section for non-browser projects.

### API

```bash
openspec-pw init --api
npm install                                                    # only if the scaffold created package.json
npm i -D @playwright/test@^1.65                                # if the project does not have it
E2E_SERVER_COMMAND="uvicorn app.main:app --port 3000" npx playwright test
BASE_URL=https://api.example.com npx playwright test           # external service
```

Browserless Playwright project with `api-client.ts` and a seed test. Auth uses `E2E_API_TOKEN`, or `E2E_AUTH_API` + `E2E_USERNAME` / `E2E_PASSWORD`; per-role clients come from `E2E_API_ROLES`. If neither `BASE_URL` nor `E2E_SERVER_COMMAND` is set, the config runs the nearest `start` / `serve` / `dev` script and waits for its port.

Rust backend? The same target works. For faster builds in CI or parallel worktrees, we recommend [`huacnlee/cargo`](https://huacnlee.github.io/cargo/) — a drop-in Cargo replacement that shares compiled dependencies across projects and caps `target/` size.

### Mini program

```bash
openspec-pw init --miniprogram
npm i -D @playwright/test@^1.65 chokidar@^3 express@^4 esbuild less sass ws
npx playwright install chrome
npx playwright test
```

The runner ships inside the project at `tests/playwright/runner/`; templates import it by relative path, so no `@open-wxa/wxa-runner-*` packages are needed. For Taro and uni-app, build the output first (`build:weapp` / `build:mp-weixin`); native projects without a build script can run tests directly. Without WeChat DevTools (CI/Linux), also install `@open-wxa/wxa-baselib` and `miniprogram-compiler`. Tests run in headless Chrome, not DevTools; real login, payment and native components are outside the harness. Taro projects build, but Taro's runtime may fail to initialize in the headless runner (`没有找到页面实例`); run the seed first and treat a failing seed as that app being unsupported.

To explore pages in a browser without writing a spec, run `openspec-pw mini-dev <wxaProject> --path pages/index/index --open`; Ctrl+C stops the server. `--setup`, `--port`, `--host <host>`, `--no-watch` and `--webview-window` map to the runner's options. `--host` requires a value: use `--host 0.0.0.0` to listen on all interfaces.

### Web + API companion

`openspec-pw add api` adds `tests/api/` and `playwright.api.config.ts` without changing the Web config or suite. `init --with-api` creates both in a fresh project. The API suite reads `E2E_API_BASE_URL`, `E2E_API_SERVER_COMMAND` and `E2E_API_PORT` (default `3100`), and never reuses the Web `BASE_URL` or dev server. The `E2E_API_*` names keep the companion independent from the Web suite's `E2E_*` variables.

## Commands

| Command | Purpose |
|---|---|
| `openspec-pw -v` | Print the version. |
| `openspec-pw init` | Install the integration and scaffold a target. |
| `openspec-pw update` | Update the CLI and refresh generated files; your edits to tool files are kept. A project that was never initialized stops with an `init` hint. |
| `openspec-pw doctor` | Check prerequisites; exits non-zero when a required check fails. `--json` for machine output. |
| `openspec-pw mini-dev [project]` | Start the mini-program dev server for page exploration; `--path <page>` opens a page, `--open` launches the browser. |
| `openspec-pw gate [change]` | Run every quality check: validate → lint → typecheck → test → flake → e2e. A change with `## REMOVED Requirements` also runs `removal` after validate. |
| `openspec-pw add api` | Add a browserless API suite to an existing Web project. |
| `openspec-pw coverage <change>` | Report spec–test coverage with deterministic scenario mapping (a `@tag` unique to one scenario, a normalized title unique across the change, or a duplicate title bound by a `// spec: capability#requirement` anchor); repeated/generic tags and keyword/substring overlaps are advisory only, while unbound duplicate titles are reported as `duplicate-title` and not mapped. `--fail-under <pct>` sets a threshold (exit `2` when no suite or change can be found); `--plan <file>` checks visible Markdown plan content and exits `2` when the change, delta specs or plan cannot be read; `--require-mapped` fails on any unmapped scenario. |
| `openspec-pw summary` | Render a compact Markdown summary from `--gate`, repeatable `--report` and `--ledger` JSON (including gate verification status, verified counts and unverified scenarios); `--artifacts-url` adds a run link. Missing, invalid or oversized inputs are marked unavailable; exits 0 with at least one input. |
| `openspec-pw report [change]` | Print a read-only spec → scenario → test traceability matrix; prompts for a change when omitted. `--json` emits structured data; `--out <path>` writes inside the project; `--ledger` / `--report` supply evidence matched by suite, file and full title path, with explicit `stale`, `mismatch`, `ambiguous` and `unavailable` statuses (including stale ledger spec hashes); `--force` overwrites an existing output. |
| `openspec-pw audit` | Audit tests for stale spec anchors (including active change deltas), same-file duplicate full test titles, advisory cross-file/body/repeated-code hints and scaffold issues; `--gate` exits 1 on blocking findings. |
| `openspec-pw flake` | Detect flake patterns; `--gate <severity>` (HIGH, MEDIUM or ALL) exits non-zero on findings. |
| `openspec-pw migrate` | Migrate old test files to the current layout. |
| `openspec-pw explore` | Explore app routes with Playwright. |
| `openspec-pw remove` | Remove tool-owned files; `--all` scans the home directory, `--yes` skips confirmation. Single-project removal also strips the managed git `pre-push` hook block. |
| `openspec-pw install --claude` | Print or run the official Claude Code installer; `--run` executes it, `--verify` checks an existing install. |

`gate` exits `0` (pass), `1` (fail) or `2` (cannot decide). A change scoped by the run must exist and contain readable delta specs; missing, empty or unreadable specs exit `2` before checks run. `--keep-going` runs all checks, `--only` / `--skip` select checks, `--coverage-min <pct>` sets the coverage threshold, `--strict-flake` fails on flakes, `--repeat N` reruns failed E2E tests, and `--ledger <path>` writes a scenario ledger. `--require-verified` fails unless every delta-spec scenario has a passing executed test (requires e2e; no `--ledger` needed). Ledgers list `mapped-not-run` scenarios and include an `evidence` block (command, git commit/dirty state, spec SHA-256, retained report paths and gate result). `removal` fails when a test anchored to a removed requirement is still live (or disabled without a reason); retire or keep it with `spec-retire` / `spec-keep`.

Common `init` flags: `--tools` (editors), `--lang zh|en`, `--standards general|ml` (`ml` is the ML-first standards body), `--hook[=static|full]`, `--git-hook[=static|full]`, `--no-git-hook`, `--ci`, `--auto-pipeline`.

Target flags: `--api`, `--miniprogram`, `--with-api`, `--frontend` / `--no-frontend` (see Targets). Run `openspec-pw <command> --help` for the full list.

**CI.** `init --ci` writes a GitHub Actions workflow that runs Playwright, captures a JSON report per suite in the runner temp directory when Playwright supports `--add-reporter`, and appends a compact job summary with test counts, failures and a run artifacts link. An existing JSON reporter in the project config is left untouched (its output file is reused, or capture is skipped when it only prints to stdout). Older Playwright installs fall back to the original test command and mark the report unavailable; the summary step does not change the test result or receive secrets. `--auto-pipeline` adds the headless agent workflow (started by the `openspec:auto` label or a manual dispatch), which needs the `ANTHROPIC_API_KEY` secret (plus the E2E auth secrets for authenticated apps). Its `gate` and agent `Gate` steps also write the verdict, check results and scenario ledger to the job summary visible on the PR checks page. When Playwright supports the JSON reporter, the agent `Gate` step also passes `--require-verified`.

**Hooks and lint.** `--hook[=static|full]` installs a Claude Code Stop hook that runs `gate` and blocks the agent on failure. When no change is active or several are open, change-scoped checks (`validate`, `removal`, `e2e`, `coverage`) are reported as skipped instead of blocking the turn; resolver failures such as a missing `openspec` still block. Re-run `init --hook` after upgrading to pick up new checks (e.g. `removal`). `--git-hook[=static|full]` independently installs a git `pre-push` hook in the repository's active hooks directory (respecting `core.hooksPath` and linked worktrees), reusing the same tiers and `gate --hook` semantics with `/dev/null` stdin so push ref lines are not consumed. The hook sets `OPENSPEC_PW_GIT_HOOK=1`, so a gate deadline exits non-zero and blocks the push; the Claude Stop hook keeps its fail-open deadline. Existing user hooks are preserved around a managed block (including shebang-only files and content appended after the block); symlinked paths, malformed markers, non-git directories, and hooks directories outside the project or git common directory (such as a global `core.hooksPath`) are refused. `--no-git-hook`, or single-project `remove`, strips the managed block and deletes tool-only hook files while keeping user content; `remove --all` does not scan `.git/hooks`. Re-run `init --git-hook` after upgrading to refresh the tier and checks. `--lint-config` adds an ESLint/ruff config for the swallow-error checklist. The installed `lint-guidelines.md` also covers JavaScript/TypeScript, Python, Rust, Go and Java rules; `doctor` points to them when it detects those projects, while configuration stays project-owned.

**Reference.** The [project site](https://openspec-playwright.pages.dev/) covers features and workflows; [`docs/llms.txt`](https://github.com/wxhou/openspec-playwright/blob/main/docs/llms.txt) is a compact index; [`CHANGELOG.md`](https://github.com/wxhou/openspec-playwright/blob/main/CHANGELOG.md) records behavior changes.

## Authentication

This section applies to the Web scaffold; the API target uses `E2E_API_TOKEN` / `E2E_API_ROLES`, and the mini-program target uses `wxa.setup.ts`. Skip it if the app has no login. Otherwise, record the session once:

```bash
export E2E_AUTH_REQUIRED=true
export E2E_AUTH_METHOD=api            # or ui
export E2E_USERNAME=you@example.com
export E2E_PASSWORD=secret

npx playwright test --project=setup   # record the session once
```

Every later test reuses the saved session. On Windows PowerShell, set the same names with `$env:NAME=value`. Role-based tests read users from `tests/playwright/credentials.yaml` and `E2E_<ROLE>_USERNAME` / `E2E_<ROLE>_PASSWORD`. Credentials and storage state are gitignored; keep secrets out of committed files.

## Troubleshooting

- Run `openspec-pw doctor` first; it checks Node, OpenSpec, Playwright, Chrome, the runner manifest, runtime dependency majors, MCP and the app server.
- Seed test fails: start the dev server, set `BASE_URL`, or fix `webServer` in `playwright.config.ts`.
- Mini program: install the dependencies listed above and run `npx playwright install chrome`.
- Auth: rerun `npx playwright test --project=setup` and check the `E2E_AUTH_*` values.

## Related tools

- [cluede](https://github.com/dwisiswant0/cluede): lossless, searchable memory for Claude Code. It archives session transcripts and exposes them as MCP tools, so an agent can recall earlier test runs across sessions. Optional and independent of this project.

## Contributing and feedback

Report bugs and propose features in [issues](https://github.com/wxhou/openspec-playwright/issues). Pull requests are welcome: run `npm run lint`, `npm run typecheck` and `npm run test:run` before sending one.

### Docs site

The marketing site under `docs/` builds with Vite and deploys `docs/dist`:

```bash
npm run dev:docs        # live preview
npm run typecheck:docs  # type-check docs/src
npm run build:docs      # static output in docs/dist
```

## License

MIT
