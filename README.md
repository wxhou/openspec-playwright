# OpenSpec + Playwright E2E Verification

[中文说明](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/openspec-playwright.svg)](https://www.npmjs.com/package/openspec-playwright)
[![npm downloads](https://img.shields.io/npm/dm/openspec-playwright.svg)](https://www.npmjs.com/package/openspec-playwright)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node >= 22](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](https://nodejs.org)

**OpenSpec projects get AI-driven E2E verification that lives where your code does.** One `/openspec-e2e <change>` command — sixteen editors supported — plans, generates, executes, and self-heals Playwright tests against the spec, with a per-change report and no manual harness wiring.

> **Why this exists**: spec-driven development without test automation is a half-finished loop. This tool completes it — write a change spec, run one command, get tests traceable to spec anchors and a report on what passed, what healed, and what is left for human review.

## Contents

- [Install](#install)
- [Setup](#setup)
- [Supported AI Coding Assistants](#supported-ai-coding-assistants)
- [Usage](#usage)
- [Prerequisites](#prerequisites)
- [Init Modes: frontend vs minimal](#init-modes-frontend-vs-minimal)
- [How It Works](#how-it-works)
- [CLI Commands](#cli-commands)
- [Selecting Editors on Init](#selecting-editors-on-init)
- [Managed `.gitignore` paths](#managed-gitignore-paths)
- [Official Playwright Agents](#official-playwright-agents)
- [What `openspec-pw init` Does](#what-openspec-pw-init-does)
- [`openspec-pw doctor` Checks](#what-openspec-pw-doctor-checks)
- [App Server Detection](#app-server-detection)
- [Authentication](#authentication)
- [Customization](#customization)
- [Architecture](#architecture)
- [License](#license)

## Install

```bash
npm install -g openspec-playwright@latest
```

> npm is the supported installation channel. Global installs via pnpm/bun/yarn are not supported — `openspec-pw update` self-updates through `npm install -g`, which would create a second, conflicting install.

## Setup

```bash
# In your project directory
npm install -g @fission-ai/openspec@latest
openspec init --scope project  # 2.x keeps skills in the repo; on a 1.x CLI run: openspec init
openspec-pw init          # Install Playwright E2E integration (--tools to pick editors, --agents for the official agents)
```

Then, once per project:

1. `npx playwright install chromium` — on Linux CI images add `--with-deps`; on macOS run `xcode-select --install` first if the install fails.
2. Start your dev server (`npm run dev`) in a separate terminal; set `BASE_URL` if the app is not on the detected port.
3. `npx playwright test tests/playwright/seed.spec.ts` validates the environment — if it fails, check `webServer` in `playwright.config.ts`.
4. Run `/openspec-e2e <change-name>`; reports land in `openspec/reports/`. Configure auth first if the app needs login ([Authentication](#authentication); debug with `npx playwright test --project=setup`).

## Supported AI Coding Assistants

Naming follows the installed OpenSpec major: the table below uses the 2.x names; on 1.x the same products install `opsx-e2e` artifacts at `opsx-` paths (for example `.claude/commands/opsx/e2e.md`) and invoke them as `/opsx:e2e` in Claude Code, CodeBuddy CLI, and Gemini CLI, `/opsx-e2e` elsewhere, `$opsx-e2e` in Codex, and `/skill:opsx-e2e` in Kimi Code.

| Editor | Command | Artifact | Playwright MCP | AGENTS.md hook |
|---|---|---|---|---|
| **Claude Code** (Anthropic) | `/openspec-e2e <change-name>` | `.claude/skills/openspec-e2e/SKILL.md` + shared `.agents/skills/openspec-e2e/SKILL.md` | yes (project `.mcp.json`) | via `CLAUDE.md` → `@AGENTS.md` |
| **OpenCode** (SST) | `/openspec-e2e <change-name>` | `.opencode/commands/openspec-e2e.md` | yes (`opencode.jsonc`) | `instructions` field |
| **Cline** | `/openspec-e2e <change-name>` | `.cline/skills/openspec-e2e/SKILL.md` | yes (`.cline/mcp.json`) | native |
| **Cursor** | `/openspec-e2e <change-name>` | `.cursor/commands/openspec-e2e.md` + `.cursor/skills/openspec-e2e/SKILL.md` | yes (`.cursor/mcp.json`) | native |
| **Pi** (earendil-works) | `/openspec-e2e <change-name>` | `.pi/prompts/openspec-e2e.md` (filename = command) | **no MCP client** — `openspec-pw explore` + `npx playwright test`, no Healer step | native |
| **Oh My Pi (omp)** | `/openspec-e2e <change-name>` | `.omp/commands/openspec-e2e.md` | yes (`.omp/mcp.json`) | native |
| **CodeBuddy CLI** (Tencent) | `/openspec-e2e <change-name>` | `.codebuddy/commands/openspec-e2e.md` | yes (project `.mcp.json`) | via `CODEBUDDY.md` → `@AGENTS.md` |
| **MiniMax Code** (`mcode` CLI) | `/openspec-e2e <change-name>` | `.agents/skills/openspec-e2e/SKILL.md` (skill) | yes (project `.mcp.json`) | native (`AGENTS.md`) |
| **DeepSeek Harness** (`dsh`) | `openspec-e2e` skill | `.dsh/skills/openspec-e2e/SKILL.md` (skill) | **no project-level carrier** — configure Playwright MCP in your `$DSH_HOME` profile patch | native (`AGENTS.md`) |
| **Gemini CLI** | `/openspec-e2e <change-name>` | `.gemini/commands/openspec-e2e.toml` (TOML) | yes (`.gemini/settings.json`) | `GEMINI.md` |
| **Qwen Code** | `/openspec-e2e <change-name>` | `.qwen/commands/openspec-e2e.md` | yes (`.qwen/settings.json`) | `QWEN.md` |
| **GitHub Copilot** (VS Code) | `/openspec-e2e <change-name>` | `.github/prompts/openspec-e2e.prompt.md` | yes (project `.mcp.json`) | `.github/copilot-instructions.md` |
| **Roo Code** | `/openspec-e2e <change-name>` | `.roo/commands/openspec-e2e.md` | yes (`.roo/mcp.json`) | `.roo/rules/openspec-pw.md` |
| **Trae** | `/openspec-e2e <change-name>` | `.trae/commands/openspec-e2e.md` | yes (`.trae/mcp.json`, Project MCP beta) | `.trae/rules/project_rules.md` |
| **Codex** | `$openspec-e2e <change-name>` | `.agents/skills/openspec-e2e/SKILL.md` (skill) | **no JSON carrier** — project MCP lives in `.codex/config.toml` (TOML, not supported) | native (`AGENTS.md`) |
| **Kimi Code** | `/skill:openspec-e2e <change-name>` | `.kimi-code/skills/openspec-e2e/SKILL.md` (skill) | yes (`.kimi-code/mcp.json`) | native (`AGENTS.md`) |

## Usage

The command body is identical across editors; only the name and artifact location differ. Invoke it with a change name, e.g. `/openspec-e2e add-checkout` (`$openspec-e2e add-checkout` in Codex, `/skill:openspec-e2e add-checkout` in Kimi Code). Per-editor MCP, detection, and auth details are in [Prerequisites](#prerequisites).

<details>
<summary><strong>Per-editor nuances</strong> (expand only if init reports a divergence)</summary>

- **Cursor**: skill uses `disable-model-invocation: true` (only runs when explicitly invoked). If you want Cursor support but have no `.cursor/` yet: `mkdir -p .cursor`.
- **Oh My Pi**: also inherits MCP servers already configured in `.claude/` / `.cursor/` / `opencode.jsonc` when those are present.
- **MiniMax Code**: skills are the only user-extensible command mechanism in the `mcode` CLI, which loads no user-defined command files. **Integration target is the `mcode` CLI; the desktop app is not covered.**
- **DeepSeek Harness**: `.dsh/skills` is dsh's rank-100 project root, so it beats the `.agents/skills` copy a MiniMax setup leaves behind. Developer preview — the adapter relies only on its documented skill-discovery contract.
- **GitHub Copilot**: targets the VS Code surface — MCP entries are `stdio` and shared with Claude/CodeBuddy/MiniMax; detection uses Copilot-specific markers only, so a plain `.github/` directory in any repository does not count.
- **Roo Code**: Roo loads every file in `.roo/rules/`.
- **Trae**: Project MCP is beta — older IDE builds may ignore `.trae/mcp.json`.
- **Codex**: the skill directory is shared with MiniMax Code, so deselecting Codex keeps the skill while MiniMax stays selected; browser exploration falls back to `openspec-pw explore` and `npx playwright test`.
- **Kimi Code**: Kimi's automatic `AGENTS.md` loading is not documented, so treat that hook as unverified.

</details>

### Selecting Editors on Init

<details>
<summary>Pre-select logic, deselect = remove, editor territory</summary>

`openspec-pw init` normally auto-detects the editors in your project and
configures all of them. To install only a subset (or none), use `--tools` —
matching the semantics of `openspec init --tools`:

```bash
openspec-pw init --tools claude,cursor   # only Claude Code and Cursor
openspec-pw init --tools all             # every supported editor
openspec-pw init --tools none            # no editors; scaffold only
```

Supported ids: `claude`, `opencode`, `cline`, `cursor`, `pi`, `omp`,
`codebuddy`, `minimax`, `dsh`, `gemini`, `qwen`, `github-copilot`,
`roocode`, `trae`, `codex`, `kimi` (`oh-my-pi` is accepted as an alias for
`omp`, `minimax-code` for `minimax`). Ids are
case-insensitive, repeats are de-duplicated, and `all`/`none` cannot be
mixed with specific ids. A `--tools` id is configured even when the editor
is not detected (its config directory is created).

Without `--tools`, a TTY shows a multi-select grouped as `Configured` / `Detected` / `Other`: editors this project already uses are pre-checked, editors installed globally but unused are listed unchecked, and a first-run project pre-checks only project-level signals (root `CLAUDE.md`, `.cursorrules`, `opencode.json(c)`, `CODEBUDDY.md`). `--tools` picks *which* editors; `--no-mcp` decides *whether* their Playwright MCP server is installed.

**Standards language.** `init --lang zh|en` selects the language of the AGENTS.md standards block; without the flag, an installed block's language wins, then the OS locale, then the terminal locale, then English. `update --lang` switches an installed block. IP and region are never detected.

**Standards profile.** `init --standards general|ml` selects which standards body is installed; without the flag an installed block's profile wins, then `general`. On a TTY with no flag, init asks once with the installed profile pre-selected, so Enter keeps it; non-interactive runs never prompt. `update --standards` switches an installed block. The ML profile is ML-first — evaluation integrity, data boundaries, training budgets, reproducibility, artifacts, and reporting — and carries the large-artifact source rules; the general profile covers frontend, backend, and general codebases.

Init prints a pre-select hint (not the install set) and a `Selected editors:` line (the actual install set).

**Choosing what to ignore.** Interactive init lists the managed `.gitignore` paths as four group toggles (`--auto-pipeline` keeps `openspec/` committable), all checked — Enter keeps them ignored; unchecking a group commits every path in it, focusing a group shows all of its paths below the list, and the "Customize" row opens the per-path list. Committed paths are recorded on the block's `# openspec-pw: skip=…` line, so `update` leaves them out and a later init can restore an exactly recorded path. An opt-out for a path inside a managed directory keeps that whole directory committable — git cannot re-include a file under an ignored directory — and the directory stops being offered. Rule files are always injected (use `--no-rule-files` to install only AGENTS.md). Non-interactive runs keep the previous choices; a fresh project ignores everything managed.

**Deselect = remove.** In interactive init, deselecting a detected editor offers to delete its openspec-pw products (one confirmation). Only tool-owned territory is touched — your own config entries and edited vendored agents stay. A shared `.mcp.json` entry is kept while another selected editor (Claude Code, CodeBuddy, MiniMax, Copilot) still reads that file. `--tools` and non-TTY runs never remove anything.

**Editor territory**: `update` only maintains editors already configured in the project; to add one, run `openspec-pw init --tools <id>`.

</details>

### Managed `.gitignore` paths

The block itself lists all 40 paths it covers (AI coding assistants, test artifacts and credentials, MCP config, other tools and runtime files, and the always-ignored rule files) — open `.gitignore` to see them. Editor roots are ignored whole, so your own files under them (e.g. `.agents/skills/team-skill/`) need `git add -f`. If the block cannot be written, a warning lists the uncovered paths. Ignore rules do not apply to already-tracked files: if credentials were committed before, run `git rm --cached tests/playwright/credentials.yaml`.

### Init Modes: frontend vs minimal

`openspec-pw init` picks an install mode from the frontend signal
(`vite/next/nuxt/...` config files > framework dependencies > `dev` script
keywords > monorepo workspace members):

- **frontend mode** (signal hit): the full Playwright scaffold — e2e
  command, seed test, `BasePage`, test plan, `playwright.config.ts`, auth
  setup, credentials, MCP gate, agents gate.
- **minimal mode** (no signal, or no readable `package.json` — e.g.
  Python/Go backends): only a `tests/README.md` describing the
  acceptance-test contract (real requests against a real running service,
  framework of your choice) plus the employee-grade standards block. No
  Playwright scaffold, no e2e command, no MCP, no agents.

The Summary prints the mode and its basis (`Mode: frontend (signal:
vite.config.ts)` / `Mode: minimal (no frontend signal)`), so a misjudgment
is visible on the spot. Detect blind spots (frontend in an untracked
subdirectory; `vite.config.ts` hosting only vitest) are covered by an
explicit override:

```bash
openspec-pw init --frontend      # force the full scaffold despite no signal
openspec-pw init --no-frontend   # force minimal mode despite a hit
```

Later, `--frontend` (or a newly detected signal) adds the full scaffold incrementally and prunes the untouched `tests/README.md`; minimal projects stay supported by `update`, `doctor`, and `remove`.

On a first run with no target flag and no existing Playwright scaffold, `init` also asks which target to build. The default is whatever the current detection would pick — including the mini-program priority — so Enter keeps the previous behavior:

- **Web** — full browser scaffold, even when no frontend signal was found.
- **API** — request-only scaffold (`api-client.ts`, no browser).
- **小程序** — bundled runner scaffold for mini-program automation.
- **通用（仅规范）** — `tests/README.md` plus standards; no Playwright target scaffold.

The menu is skipped for non-TTY runs, `--api` / `--miniprogram` / `--no-miniprogram` / `--no-frontend`, or an existing Web/API/mini-program scaffold. Options that cannot work in the current run are disabled with the reason shown: API under `--agents`, and 通用（仅规范） under `--frontend` / `--ci` / `--auto-pipeline`. Ctrl+C cancels before any file is written, and a menu choice is reported as `selected` in the Summary basis line.

### Mini-Program Target

`init` can scaffold E2E for a WeChat mini-program instead of a web app. The
target is a separate dimension from the install mode: a mini-program project
is always frontend mode.

Detection looks for `project.config.json`, a built `mp-weixin` output, `@tarojs/*` / `@dcloudio/*` dependencies, or a genuine `app.json` (with `pages` and a companion file); override with `--miniprogram` / `--no-miniprogram`. After generation, `update` / `remove` / `doctor` follow the generated artifacts (`wxa-test.ts` or `wxaProject`) instead of re-detecting, and re-running `init --miniprogram` over a web scaffold stops with a migration instruction instead of a half-converted project.

The scaffold ships the runner inside the generated project: `init` copies
`tests/playwright/runner/` (entry, types and browser runtime resources) from
the CLI package, and `wxa-test.ts`, `wxa.setup.ts`, `playwright.config.ts` and
`pages/BasePage.ts` import it by relative path — no `@open-wxa/wxa-runner-*`
packages from the registry. `update` refreshes untouched runner files from the
CLI's manifest and keeps files you edited; `doctor` reports files that no
longer match; `remove` deletes only files that still match. Install the runtime
dependencies yourself: `@playwright/test@^1.65`, `chokidar@^3`, `express@^4`
(Express 5's route parser rejects the runner's patterns), `esbuild`, `less`,
`sass`, `ws`, and Chrome (`npx playwright install chrome`).
The base library (`@open-wxa/wxa-baselib`) and `miniprogram-compiler` still
come from npm; install them too when WeChat DevTools is unavailable
(CI/Linux). Generated CI installs
Chrome and runs the app build (`build:weapp` for Taro, `build:mp-weixin` for
uni-app) before the tests. Existing projects scaffolded with the npm runner
packages keep working; re-run `init --miniprogram` to add
`tests/playwright/runner/`, then point the imports in those four files at the
relative paths — `init` and `update` report any file that still imports the old
packages.

Limitations: tests run in headless Chrome, not WeChat DevTools. DevTools-only
APIs (real login, payment, native components) are outside the harness. CI
support targets x86-64 Linux; there is no WebKit or Firefox project. Taro
projects resolve and build, but Taro's own runtime may fail to initialize in
the browser runner (`没有找到页面实例`); run the seed first and treat a
failing seed as that app being unsupported, not as a reason to write specs.

### API Target

`init --api` scaffolds a browserless Playwright project for any HTTP API. The
tests are TypeScript (the runner is Node), but nothing assumes the backend
stack: Python, Java or Go services work the same way. The target is detected
later by the `openspec-pw:target=api` marker in
`tests/playwright/api-client.ts` (projects scaffolded before the marker fall
back to the API-only config signature), so `update`, `doctor` and `remove`
keep following it without a state file. A bare `api-client.ts` in a web
project is not treated as an API target.

- **Scaffold**: `playwright.config.ts` (no browser projects, `BASE_URL`/`PORT`),
  `seed.spec.ts`, `api-client.ts` (GET/POST/PUT/PATCH/DELETE wrapper plus API
  login), the shared `test-data.ts`, and an API-specific
  `tests/playwright/README.md`. No `BasePage`, `auth.setup.ts`,
  `credentials.yaml`, test plan or app-knowledge. A repo without
  `package.json` gets a minimal one (`@playwright/test` + `npm run test:api`);
  existing manifests are never modified, so the next steps recommend
  `npx playwright test` when that script is absent.
- **Server startup**: `BASE_URL` set → external service, no `webServer`;
  otherwise `E2E_SERVER_COMMAND` (any shell command) is run in the config's
  directory; otherwise the nearest `package.json` with a `start`/`serve`/`dev`
  script, searched upward from the config's directory, is run there; otherwise
  you start the server yourself. The generated config resolves its own directory, so `--config`
  works from any cwd. Local modes wait for that port to accept connections (a
  404 root still counts) and pass `PORT` down — the command must serve it.
- **Auth**: `E2E_API_TOKEN` is attached as a bearer token; alternatively
  `E2E_AUTH_API` + `E2E_USERNAME` / `E2E_PASSWORD` logs in through the API and
  reuses the test's request-context cookies. `E2E_API_ROLES` is a JSON map of
  role names to `{ token }` or `{ username, password, endpoint? }`;
  `createApiClient(request, { role })` selects one, no role uses `default` then
  the single-role variables; in a Web + API companion, CI ignores that legacy
  pair (use `E2E_API_ROLES` or `E2E_API_TOKEN`), and `api.auth` reports
  `token` / `login` / `none`.
  Give each role its own `APIRequestContext` so cookies never cross roles.
  Credentials are never written to disk; without them tests run unauthenticated.
- **Lifecycle**: `doctor` exempts Chromium, Playwright MCP, editor and agent
  checks and reports the same startup matrix; generated CI skips
  `playwright install`, passes `BASE_URL` (secret) to the doctor and test
  steps while `E2E_SERVER_COMMAND` (repository variable) sits at job level,
  so both steps resolve the same mode without exposing the secret to install
  scripts, and uses `npm install` when the repo has no lockfile. `E2E_API_ROLES`
  stays on the test step with `E2E_API_TOKEN`; neither enters install or
  doctor steps. The auto-pipeline variant applies the same split per job — no
  browser installs, `E2E_SERVER_COMMAND` at the agent-job level, `BASE_URL` /
  `E2E_API_TOKEN` / `E2E_API_ROLES` on the E2E steps, and no E2E credentials
  on the static gate job. `remove` keeps the config, client and tests and only
  deletes an untouched README.
- **Not included**: OpenAPI schema/contract validation or Python/Go test
  templates. `--api` cannot be combined with `--miniprogram`,
  `--no-miniprogram`, `--no-frontend` or `--agents`, and an existing Web/mini
  scaffold is refused with a migration hint; use `add api` / `init --with-api`
  when a Web project also needs the API suite.

```bash
openspec-pw init --api
npm install                                   # only when the scaffold created package.json
E2E_SERVER_COMMAND="uvicorn app.main:app --port 3000" npm run test:api
BASE_URL=https://api.example.com npx playwright test   # external service instead
```

### Web + API companion

`openspec-pw add api` adds a browserless API suite to an existing Web project
without touching `playwright.config.ts` or `tests/playwright/`. The companion
lives in `tests/api/`, is driven by `playwright.api.config.ts`, and carries the
`openspec-pw:api-suite` marker in `tests/api/api-client.ts` (authoritative) and
in the config. It reads only `E2E_API_BASE_URL`, `E2E_API_SERVER_COMMAND` and
`E2E_API_PORT` (default `3100`); the Web `BASE_URL`, `E2E_SERVER_COMMAND`,
`PORT` and an already-listening server are never used. If neither API origin
variable is set, the config and seed fail with an explicit missing-origin
message. `init --with-api` creates both suites in a fresh project; the
interactive menu also offers **Web + API**. `add api` refuses API-only,
mini-program, minimal and non-Web projects, and never overwrites an unmarked
`tests/api/` directory or `playwright.api.config.ts`.

Lifecycle: `update` follows the client marker, backfills a missing
`playwright.api.config.ts`, and warns (without overwriting) when a companion
file has drifted; `doctor` reports both markers and the API origin as
informational rows, explicitly not inheriting the Web origin; `remove` keeps
`tests/api/**` and the companion config, deleting only a pristine generated
`tests/api/README.md`.

Suite-aware commands: `gate` runs the API suite before the Web suite when both
change directories exist and reports one combined `e2e` result (each suite
keeps its own retry evidence); `coverage` scans both roots, matches scenarios
against the union (no double counting), prints per-suite counts, and applies
`--fail-under` to the combined percentage; `audit` and `flake` scan both roots,
with API specs exempt from the Web sitemap and `auth.setup.ts` checks.

### Official Playwright Agents

<details>
<summary>opt-in <code>--agents</code> — what gets vendored and how updates treat it</summary>

```bash
openspec-pw init --tools claude --agents   # additionally install the official planner agent
```

`--agents` (off by default) vendors one byte-identical snapshot of Playwright's official `init-agents` output into `.claude/agents/`: `playwright-test-planner.md`, which explores the app and drafts the test plan (delegable for context isolation). The official `generator` and `healer` agents are deliberately not installed — generation runs inside the pipeline, and the official healer edits assertions to force green, the opposite of the honest-failure exit the Healer step keeps.

Ownership is content-based: unmodified snapshots are refreshed by `update` and removed by `remove`, edited copies are never overwritten or deleted, and `doctor` warns (non-blocking) when their `playwright-test` MCP entry is missing. Init asks once (default No); minimal-mode projects skip agents along with MCP.

> **Running `npx playwright init-agents` yourself is clobber-type**: it rewrites `.mcp.json` wholesale (your own entries are destroyed) and creates a parallel `opencode.json`. Run it *before* `openspec-pw init` with your editor's `--loop` (`claude`, `opencode`, `codex`, `copilot`, `vscode`; omitting it writes the Copilot set) if you must, and check `git diff .mcp.json`. With `--agents` you don't need it.

</details>

### CLI Commands

```bash
openspec-pw -v            # Print version (also -V / --version)
openspec-pw init          # Initialize integration (--tools all|none|ids… to select editors; --agents adds the official agents; --frontend/--no-frontend force the install mode; --miniprogram/--no-miniprogram select the mini-program target; --api generates a browserless API scaffold; --with-api generates a fresh Web scaffold plus the browserless API companion; --rule-files/--no-rule-files toggle per-editor rules copies; --lint-config generates/extends ESLint and ruff config for the swallow-error checklist; --hook[=static|full] installs a Claude Code Stop hook; --auto-pipeline generates the headless CI workflow; --lang zh|en selects the employee-standards language; --standards general|ml selects the standards profile)
openspec-pw add api       # Add the browserless API companion to an existing Web project (additive; playwright.config.ts and tests/playwright/ are untouched)
openspec-pw update        # Update CLI and commands to latest version (--lang zh|en and --standards general|ml switch an installed standards block)
openspec-pw doctor        # Check prerequisites (Node, Playwright, OpenSpec, config, tests) + app server diagnostics
openspec-pw install --claude # Install or verify Claude Code via the official native installer (default: print only; --run executes; --verify checks)
openspec-pw audit         # Audit tests for orphaned specs and issues (--gate exits 1 when any issue is found)
openspec-pw coverage      # Analyze spec–test coverage for changes (--fail-under <pct> exits 1 below it; --plan <file> exits 1 unless every delta-spec scenario appears in that plan; --require-mapped exits 1 unless every scenario has a shared @tag or an identical test title)
                          # Route lists include only visible static request calls; skipped/commented calls are excluded, and --fail-under still uses scenario matching
openspec-pw flake         # Detect flake patterns in test files (static patterns + raised timeouts)
openspec-pw gate [change] # Run every quality check and exit 0 / 1 / 2 (pass / fail / cannot decide; --repeat N reruns failed E2E tests to classify flaky vs real and attribute the suspected cause; --ledger <path> writes a scenario ledger for the E2E run)
openspec-pw migrate       # Migrate old test files to new structure
openspec-pw explore       # Explore app routes with Playwright (--file <path> selects app-exploration.md)
openspec-pw remove        # Remove integration (--all scans home + Windows drives; asks before removing on a TTY, --yes skips)
```

`install --claude` prints the official native installer command (`--run` executes it, `--verify` checks an existing install, `--channel stable|latest`, `--version x.y.z`). It uses official Anthropic channels only — no mirrors, proxies, or region workarounds.

**`remove`** deletes only tool-owned artifacts (editor commands, MCP entries, rules blocks, the managed `.gitignore` block, hooks, the schema, the lint checklist, vendored agents) plus template files still byte-identical to the bundled copies. Your own files, `tests/**`, `credentials.yaml`, and `openspec/specs` are never touched; edited tool files are kept with a notice; paths that resolve outside the project through a symlink are skipped.

`remove --all` scans your home directory (every drive root on Windows) for projects holding any of those artifacts. It lists the plan first: on a TTY it asks once before deleting, `--yes` skips the question, and non-TTY runs only print the plan. `--root <dir>` (repeatable) replaces the scan roots. One project's failure never stops the rest; the run ends with `removed N / skipped M / failed K` and a non-zero exit when anything failed.

`openspec-pw gate` runs `validate → lint → typecheck → test → flake → e2e`, stops at the first failure unless `--keep-going`, and exits `0` / `1` / `2` (pass / fail / cannot decide). It also fails a change that declares scenarios but has no E2E tests, and any newly added `test.fixme(`; edits to lint/TS/Playwright configs and raised timeouts are reported under `flags`, not failed.

**Scenario mapping.** `coverage <change> --require-mapped` is a deterministic gate: a scenario counts only when it shares an `@tag` with a test, or the two titles are identical after normalizing case, whitespace and punctuation. Tags may contain letters (including CJK), digits, `_` and `-`, so `@auth-fail` and `@auth-success` stay distinct; a tag must be on the test title or its options, not on `test.describe`. Keyword overlap and substring containment appear in the report but never pass. `gate --only coverage --require-mapped` runs the same check and needs no `--coverage-min`; it cannot be combined with `--plan` or `--hook`.

**Runtime flake evidence.** `gate --repeat <N>` reruns only the E2E tests that failed on the first run (`--retries=N`). Tests that pass at least once are listed as flaky and do not fail the gate unless `--strict-flake` is given. Every failing test with a readable error gets a deterministic suspected cause — `timing`, `network`, `environment`, `test-data`, `product`, `test-code`, or `unknown` — with one evidence line and one fix hint (`advice`); expected failures and error-free recoveries are excluded. `--json` adds optional `cause` / `evidence` on flaky entries and a top-level `failureCauses[]` whose entries carry the cause, evidence, advice and a `recovered` flag; attribution never changes the verdict. Playwright artifacts land in `tmp/gate-flake-*`. `--hook` cannot be combined with `--repeat`.

**Scenario ledger.** `gate <change> --ledger out/ledger` writes `out/ledger.json` plus `out/ledger.md` for the E2E run: every delta-spec scenario, its mapped tests, per-test status (`passed` / `failed` / `flaky` / `expected` / `skipped`), attempts, duration, and the suspected cause when one exists. Mapping uses the `--require-mapped` rule; executed tests with no static counterpart are kept and marked `source: "report"`. The option requires the e2e check and Playwright ≥ 1.63 (for `--add-reporter`), cannot be combined with `--hook`, and never changes the verdict — an unreadable report marks the ledger `unavailable` instead of inventing results. `--json` adds the written JSON path as `ledgerPath`. Failure artifacts stay in Playwright's configured `outputDir`: a ledger-only run no longer redirects traces or screenshots into the temporary report directory. Same-titled tests in different describes keep their own tags and failure causes.

**Stop hook.** `init --hook` installs a Claude Code Stop hook that runs `gate --hook`: `static` (default) or `full` (adds flake and e2e — use it only once the change's E2E tests exist). A red gate exits 2, so the agent keeps working instead of claiming done. `--no-hook` or `remove` takes it out; your own hooks are untouched.

**Autonomous pipeline.** `init --auto-pipeline` writes `.github/workflows/openspec-auto.yml` once and never overwrites it. Every pull request runs `gate` only — mark that job a **required status check** — while an `openspec:auto` label or manual dispatch starts the headless agent (apply → static gate → generate E2E → full gate) and opens the PR. Required secret: `ANTHROPIC_API_KEY`; authenticated apps also need `E2E_USERNAME` / `E2E_PASSWORD` secrets and the `E2E_AUTH_*` variables. For API projects `--api --auto-pipeline` generates the same two jobs without browser installs: `E2E_SERVER_COMMAND` sits at the agent-job level, `BASE_URL` (secret) and optional `E2E_API_TOKEN` / `E2E_API_ROLES` stay on the E2E steps, and a repo without a lockfile installs with `npm install` and no npm cache. `--with-api` renders the companion variant: `init --with-api --ci` inserts an API step before the browser install that carries only the API origin/auth variables (no Web `E2E_USERNAME` / `E2E_PASSWORD`), leaves the doctor step informational and uploads both result directories; `init --with-api --auto-pipeline` puts `E2E_API_SERVER_COMMAND` at the agent-job level, adds the API env to both E2E steps and keeps the static gate job credential-free. Stages run cheapest-first; apply is judged by `openspec list --json` task counts, and the final verify pass is advisory. Because CI checks out the repository, `openspec/` must stay committed in pipeline projects. Generated workflows are never overwritten: after `add api`, paste the API step or env it prints into the existing workflow. With E2E enabled the agent job also writes a scenario ledger under the runner's temp directory, outside the checkout: the PR body gains its per-scenario table and the JSON/Markdown uploads as a separate `openspec-ledger-<run_id>` artifact. This needs Playwright ≥ 1.63; older installs log a warning and skip the ledger rather than failing the gate.

## How It Works

### Spec anchors & stale-test audit

Every test the Generator writes carries a **spec anchor** — one comment line above each `test()`:

```typescript
// spec: coupon#优惠券七天后过期
test('coupon expires after 7 days', async ({ page }) => { ... });
```

The anchor's `<capability>#<requirement>` uses the requirement's **exact title text** from the delta spec (no slug conversion), so `openspec-pw audit` can check it against the live main spec. The audit flags a requirement that no longer exists (retire candidate), a change name used as the capability (generator slip — fix the anchor), and a missing capability directory (likely rename); anchor-free tests are listed as info, and `test.fixme` tests are skipped. Audit is **report-only** — it never deletes or edits tests.

<details>
<summary><strong>Workflow tree</strong> — 10 steps from change selection to per-change report</summary>

```
/openspec-e2e <change-name>          # Codex `$openspec-e2e`, Kimi `/skill:openspec-e2e`
/openspec-e2e <change-name> --auto   # headless — no human checkpoint (see Autonomous pipeline)
  │
  ├── 1. Select change → read openspec/changes/<name>/specs/
  │
  ├── 2. Detect auth → check specs for login/auth markers
  │
  ├── 3. Validate env → run seed.spec.ts
  │
  ├── 4. Explore app → browser exploration (Playwright MCP / `openspec-pw explore`)
  │       └─ Write app-exploration.md; extract shared patterns → app-knowledge.md
  │
  ├── 5. Planner → generates test-plan.md
  │
  ├── 6. Generator → creates tests/playwright/changes/<name>/<name>.spec.ts
  │
  ├── 7. Configure auth → auth.setup.ts (if required)
  │
  ├── 8. Configure playwright → playwright.config.ts
  │
  ├── 9. Execute tests → npx playwright test (Healer repairs failures via MCP)
  │
  └── 10. Report → openspec/reports/playwright-e2e-<name>-<timestamp>.md
```

The numbered steps are the same on OpenSpec 1.x; only the command name changes (see the [naming note](#supported-ai-coding-assistants)).

</details>

## Prerequisites

**Required:**

1. **Node.js >= 22**
2. **One or more supported editors** — see the [Supported AI Coding Assistants](#supported-ai-coding-assistants) table. Pi, Oh My Pi, MiniMax Code, DeepSeek Harness, Gemini CLI, Qwen Code, GitHub Copilot, Roo Code, Codex and Kimi Code are also detected via their global config dirs (`~/.pi/agent/`, `~/.omp/agent/`, `~/.minimax-code/`, `~/.dsh/`, `~/.gemini/`, `~/.qwen/`, `~/.copilot/`, `~/.roo/`, `~/.codex/`, `~/.kimi-code/`).
3. **OpenSpec** initialized — see [Setup](#setup) (1.x is supported too: install `@1` and run plain `openspec init`)
4. **Playwright MCP** (for test execution + Healer) — installed automatically by `openspec-pw init` when a frontend signal is detected (skipped for API-only projects — API tests use the `request` fixture), **project-scoped** (written to the editor's project file from the table above, never your global config):
   - `playwright-test` — the official `playwright init-agents` test-runner server: `{ "command": "npx", "args": ["playwright", "run-test-mcp-server"] }` under `mcpServers` (Claude Code: `claude mcp add --scope project` → project-root `.mcp.json`; `opencode.jsonc` nests it under `mcp`). CodeBuddy and MiniMax Code are written directly, never through their CLIs — CodeBuddy's `mcp` CLI starts a port-bound service that conflicts with running sessions.
   - Pi and DeepSeek Harness have no project-level MCP client; browser exploration uses `openspec-pw explore` instead.

> **OpenSpec 1.x and 2.x supported**: naming follows the installed major (see the [naming note](#supported-ai-coding-assistants)). `openspec-pw doctor` accepts both; 3.x is rejected.

> Project-scoped servers prompt for approval the first time they are used interactively (`claude mcp reset-project-choices` resets those choices).

> **Server name `playwright-test`**: this is the server Playwright's own `playwright init-agents` ships (same `npx playwright run-test-mcp-server` transport). It is **not** `@playwright/mcp` (a separate package registering as `playwright` with ~67 `browser_*` tools) — the test-runner is its superset, adding the structured `test_run` / `test_debug` / `test_list` tools the Healer loop uses. The two coexist; searching "Playwright MCP" usually surfaces `@playwright/mcp` docs.

## What `openspec-pw init` Does

1. Detects supported editors in the project — project markers, or the global config dirs listed under [Prerequisites](#prerequisites) — and picks up the editors already configured by openspec-pw (see [Selecting Editors on Init](#selecting-editors-on-init))
2. Installs the E2E command or skill for each selected editor (paths in the [Supported AI Coding Assistants](#supported-ai-coding-assistants) table)
3. Generates `tests/playwright/seed.spec.ts`, `auth.setup.ts`, `credentials.yaml`, `app-knowledge.md`, `test-plan.template.md`, `test-data.ts`, `pages/BasePage.ts`, plus the project-root `lint-guidelines.md` swallow-error and docstring lint checklist (refreshed by `update` while unmodified, removed by `remove`)

> **`--lint-config` (opt-in)**: creates a minimal `eslint.config.mjs` (eslint 9+ projects with no config anywhere up to the git root) and extends the ruff config with a managed `extend-select = ["B904"]` block. Existing configs are never edited — a paste-ready snippet is printed instead.
4. Generates `playwright.config.ts` with automatic dev script and port detection (Vite/Next/Nuxt/Astro, `.env`, and `--port`)
5. Picks the install mode from the frontend signal (see [Init Modes](#init-modes-frontend-vs-minimal)); with none found, prints guidance in the Summary — run `openspec-pw init` in the app directory (monorepo), or use Playwright's `request` fixture for API-only projects
6. Installs the employee-grade standards block into `AGENTS.md` (plus each selected editor's rules copy) in the chosen language and profile — `--lang zh|en`, `--standards general|ml`; on a TTY init asks for the profile once, pre-selecting what is already installed

## What `openspec-pw doctor` checks

`openspec-pw doctor` verifies prerequisites and exits non-zero if any **required** check fails.

| Category | Required checks | Optional checks |
|---|---|---|
| **Node.js** | `node` version | `engines` compatibility |
| **npm** | `npm` availability | — |
| **Playwright Config** | config file exists (`ts`/`js`/`mjs`/`mts`) | — |
| **OpenSpec** | directory initialized, CLI major 1 or 2 | `.spec.md` count |
| **Playwright Browsers** | CLI version, Chromium downloaded | — |
| **Playwright Test** | `@playwright/test` installed | — |
| **Mini Program** | Chrome, bundled runner matches its manifest, `chokidar@^3` / `express@^4` / `ws@^8` / `esbuild`, `@playwright/test` >=1.64, `wxaProject` output | — |
| **Playwright MCP** | server configured for each configured editor | `playwright-cli` on PATH |
| **Cursor E2E** | command + skill files when Cursor is configured | hint pointing at `init --tools cursor` |
| **Vendored Agents** | — | snapshots' presence and ownership |
| **Sync** | standards in sync when initialized | not initialized |
| **Tests** | `tests/playwright/` exists | `auth.setup.ts` presence, `storageState` file present |
| **Seed Test** | — | `seed.spec.ts` presence |
| **Test Data** | — | `test-data.ts` presence (web) |
| **Lint** | — | swallow-error checklist coverage (semantic check when the linter can resolve its config, text probe otherwise) |
| **App Server** | — | dev script, base URL, reachability |
| **API Companion** | — | client/config markers, API origin (informational), Web-origin isolation |
| **CodeGraph** | — | CLI availability, index presence, MCP installation |

Run with `--json` for machine-readable output.

## App Server Detection

<details>
<summary>Priority chain and existing-config handling</summary>

Generated `playwright.config.ts` automatically detects the app URL in this priority order:

1. `BASE_URL` environment variable
2. environment variables: `PLAYWRIGHT_PORT`, `E2E_PORT`, `VITE_PORT`, `PORT`
3. port flags in `package.json` scripts, e.g. `vite --port 5125`
4. `vite.config.*` `server.port`
5. `.env.local`, `.env.development`, `.env` (same env var names)
6. framework defaults: Vite `5173`, Astro `4321`, Next/Nuxt `3000`
7. `seed.spec.ts` `BASE_URL` constant
8. fallback: `http://localhost:3000`

Run `openspec-pw doctor` to see the detected dev script and base URL. If your project already has `playwright.config.ts`, `init` will not overwrite it — it prints patch hints for missing `webServer`, `testDir`, `storageState`, and setup-project wiring.

</details>

## Authentication

If your app requires login, set up credentials once, then all tests run authenticated automatically.

> **Credentials are ignored automatically** by the managed `.gitignore` block (see [Managed `.gitignore` paths](#managed-gitignore-paths)). Ignore rules do not apply to already-tracked files: if credentials were committed before, run `git rm --cached tests/playwright/credentials.yaml`. Alternatively keep them in the `E2E_USERNAME` / `E2E_PASSWORD` env vars.

```bash
# 1. (Optional) Edit test users for role-based tests
vim tests/playwright/credentials.yaml

# 2. Enable auth and set environment variables
export E2E_AUTH_REQUIRED=true # without it auth.setup.ts is skipped
export E2E_AUTH_METHOD=api # or ui
export E2E_AUTH_API=/api/auth/login # optional; this is the default
export E2E_USERNAME=your-email@example.com
export E2E_PASSWORD=your-password

# 3. Record login (one-time; UI login opens the browser)
npx playwright test --project=setup

# 4. All subsequent tests use the saved session
/openspec-e2e my-feature
```

Supports **API login** (preferred, cookie-based) and **UI login** (fallback, for token/localStorage auth). For multi-user tests (admin vs user), add multiple users in `credentials.yaml` and run `/openspec-e2e` (Codex `$openspec-e2e`, Kimi `/skill:openspec-e2e`) — it reads role labels from specs and users from `credentials.yaml`, then generates one setup per role. Each setup reads `E2E_<ROLE>_USERNAME` and `E2E_<ROLE>_PASSWORD` (role name uppercased; non-alphanumeric characters become `_`).

## Customization

### Customize seed test

Edit `tests/playwright/seed.spec.ts` to match your app's:
- Base URL
- Common selectors
- Page object methods

### Authentication credentials

Edit `tests/playwright/credentials.yaml`:
- Add one entry per role for role-based tests

Auth variables are shown in the quick start above; `E2E_AUTH_CHECK_PATH` optionally asserts a path after login, before the session is saved.

In CI, set the `E2E_AUTH_*` values as repository variables; the workflow passes them to the test step. For multi-user CI, add the per-role credential pairs as secrets and forward them in the workflow env — the shipped workflow forwards only `E2E_USERNAME` / `E2E_PASSWORD`.

### Test data isolation

Web projects get `tests/playwright/test-data.ts`. An all-mode spec in that directory imports it as `./test-data`; a change-mode spec in `tests/playwright/changes/<name>/` imports `../../test-data`:

```ts
import { test, expect } from "./test-data";

test("creates a fresh record", async ({ data }) => {
  const name = data.unique("record"); // base + UUID, unique per attempt
  data.onCleanup(async () => {
    // TODO(user): delete the record through your API
  });
  // TODO(user): create the record using `name`
  expect(name.length).toBeGreaterThan(0);
});
```

Cleanup runs in reverse registration order after each test, including when the test fails. The `data` fixture depends on Playwright's `request` fixture, so cleanup actions can still call your API; do not rely on `page` or `context` in cleanup — their teardown order relative to `data` follows the fixture parameter list. Use the API, or open a fresh context inside the action. Values are unique across parallel workers, retries, and machines. Set `E2E_RUN_ID` (`A-Z`, `a-z`, `0-9`, `.`, `_`, `-`) to prefix every value with one run identifier; uniqueness still comes from the UUID. The helper does not create business objects or ship sample data — create them in the test with your own API or UI. The file is user-owned: `init` and `update` only create it when missing, `update` warns on drift without overwriting, and `remove` leaves it in place.

## Architecture

<details>
<summary>Standards delivery and coexistence</summary>

Employee-grade standards live in **AGENTS.md** as the single source of truth; the hook column in the [Supported table](#supported-ai-coding-assistants) is how each editor reaches it. Claude Code needs CLAUDE.md to import it with `@AGENTS.md` (it does not read AGENTS.md by default): the `@` line may sit anywhere outside backticks/code blocks, and outside the OPENSPEC-PW markers. CodeBuddy prefers CODEBUDDY.md when both exist.

**Per-editor rules copies.** AGENTS.md is the only mandatory rules file; the wrapper and per-editor rules files are convenience copies. `init --no-rule-files` installs AGENTS.md and removes those copies (unless they hold user content outside the block); `init --rule-files` restores them. The choice is recorded on the managed `.gitignore` block's skip line and honored by later runs.

**Standards profiles.** Two bodies ship per language: `general` (§0–§7 — code quality, tooling, large tasks, anti-fabrication, temp files, testing, resource bounds) for frontend, backend, and general codebases, and `ml` (ML-first — evaluation integrity, data boundaries, training budgets, reproducibility, dependencies, artifacts, reporting, baseline safety) for training and experiment work. The installed block itself is the only persisted signal: its profile is detected from a section heading, so `update` and `doctor` follow whatever was installed unless `--standards` overrides it.

> **Coexisting with the official `@fission-ai/openspec` CLI**: its `openspec update` deletes root AGENTS.md/CLAUDE.md blocks wrapped in plain `OPENSPEC:START/END` markers. openspec-pw uses the exclusive `OPENSPEC-PW:` namespace, which that matcher cannot see; if a block was already wiped, `openspec-pw init` restores it.

</details>

## License

MIT
