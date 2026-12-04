import { existsSync, lstatSync, readdirSync, readFileSync } from "fs";
import { homedir } from "os";
import { createRequire } from "node:module";
import { join, basename, sep } from "path";
import chalk from "chalk";
import { execFileSync } from "../shared/exec.js";
import { readTextFileCapped } from "../shared/file-read.js";
import {
  buildCommandMeta,
  detectAdapters,
  getAllAdapters,
  listCommandArtifactPaths,
  hasCommandArtifacts,
  slashCommandForAdapter,
  claudeAdapter,
  codebuddyAdapter,
  claudeWrapperStandardsContent,
  enumerateVendoredAgents,
  installedAgentsSnapshotDir,
} from "../commands/editors.js";
import {
  detectAppServer,
  isTestRunnerMcpInstalled,
  detectCodeGraphStatus,
  findEslintConfig,
  findRuffConfig,
  findSourceFile,
  resolveProjectTarget,
  resolveApiStartup,
  resolveWxaProject,
  resolveBuildCommand,
  readManagedSkipsSafe,
  managedPathFor,
  type ApiStartup,
} from "../shared/index.js";
import { bundledStandardsPath, compareBlock, OPENSPEC_START, hasLegacyTerritoryStart } from "../shared/drift.js";
import { detectStandardsSignals } from "./standards-source.js";
import {
  openSpecCliStatus,
} from "../shared/openspec-version.js";
import { hasRuleFileMarkers, wrapperRulesFile, fullRulesFile, wrapperHasMarkers } from "./editors/project-rules.js";
import { companionDoctorChecks, invalidShapeChecks } from "./doctor-api-suite.js";

/** One line describing how the API target's server is provided. */
function apiStartupMessage(startup: ApiStartup): string {
  switch (startup.kind) {
    case "external":
      return "external service (BASE_URL set)";
    case "command":
      return `E2E_SERVER_COMMAND: ${startup.command}`;
    case "script":
      return `${startup.command} (package.json scripts.${startup.scriptName})`;
    case "none":
      return "no startup method (set E2E_SERVER_COMMAND or BASE_URL, or add a root start/serve/dev script)";
  }
}

/**
 * App Server rows for the API target. Mirrors the generated config instead of
 * Web's Vite detection so doctor never points at a frontend dev server.
 */
export function apiStartupChecks(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): DoctorCheck[] {
  const startup = resolveApiStartup(projectRoot, env);
  return [
    {
      category: "App Server",
      name: "dev-script",
      ok: startup.kind !== "none",
      message: apiStartupMessage(startup),
    },
    {
      category: "App Server",
      name: "base-url",
      ok: true,
      message: `${startup.baseUrl} (${
        startup.kind === "external" ? "BASE_URL env" : "PORT env or default 3000"
      })`,
    },
  ];
}

/** Editors whose project rules file is a thin wrapper (not AGENTS.md). */
const WRAPPER_EDITORS = [claudeAdapter, codebuddyAdapter];

export interface DoctorOptions {
  json?: boolean;
}

const OPTIONAL_NAMES = new Set([
  "engines",
  "specs",
  "auth-setup",
  "storage-state",
  "seed",
  "test-data",
  "dev-script",
  "base-url",
  "reachable",
  "codegraph-cli",
  "codegraph-index",
  "codegraph-mcp",
  "playwright-cli",
  "lint-config",
  "lint-eslint",
  "lint-ruff",
  "lint-ruff-cli",
  "lint-pylint-cli",
  "vendored-agents-mcp",
  "api-suite-client",
  "api-suite-config",
  "api-suite-origin",
  "api-suite-origin-url",
  "api-suite-web-origin-isolation",
]);

// Per-editor optional checks can't be enumerated by exact name — match
// the test-runner MCP checks (one per detected adapter) by prefix.
export function isOptionalCheck(name: string): boolean {
  return OPTIONAL_NAMES.has(name) || name.startsWith("test-runner-mcp-");
}

/**
 * PATH probe for an optional CLI. `which`/`where` exits non-zero when the tool
 * is absent — that is the expected miss. Any other failure (spawn error,
 * EACCES) is surfaced in `note` instead of being reported as "not installed".
 */
function probeOnPath(tool: string): { onPath: boolean; note: string | null } {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [tool], {
      stdio: "ignore",
    });
    return { onPath: true, note: null };
  } catch (err) {
    const missed =
      err instanceof Error &&
      typeof (err as { status?: unknown }).status === "number";
    if (missed) return { onPath: false, note: null };
    return {
      onPath: false,
      note: `probe failed — ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Result of a semantic lint probe; `ok: false` triggers the literal fallback. */
type SemanticProbe =
  | { ok: true; enabled: boolean }
  | { ok: false; reason: string };

const SEMANTIC_PROBE_TIMEOUT_MS = 20_000;

/** First line of an exec failure — keeps stderr noise out of the doctor log. */
function describeExecError(err: unknown): string {
  if (err instanceof Error) {
    const stderr = (err as { stderr?: unknown }).stderr;
    if (typeof stderr === "string" && stderr.trim()) {
      return stderr.trim().split(/\r?\n/)[0];
    }
    return err.message.split(/\r?\n/)[0];
  }
  return String(err);
}

/**
 * Project-local ESLint binary first, then PATH. Yarn PnP has no
 * `node_modules/.bin`; if neither resolves, the semantic probe fails and the
 * literal fallback runs (conservative direction).
 */
function findEslintBinary(projectRoot: string): string | null {
  const names =
    process.platform === "win32" ? ["eslint.cmd", "eslint"] : ["eslint"];
  for (const name of names) {
    const local = join(projectRoot, "node_modules", ".bin", name);
    if (existsSync(local)) return local;
  }
  return probeOnPath("eslint").onPath ? "eslint" : null;
}

/**
 * Ask ESLint whether `no-empty` is in effect for a representative source
 * file. Inherited recommended presets resolve to a severity, so this
 * distinguishes "inherited" from "explicitly off" — the literal probe cannot.
 */
function probeEslintNoEmpty(projectRoot: string): SemanticProbe {
  const binary = findEslintBinary(projectRoot);
  if (!binary) return { ok: false, reason: "eslint executable not found" };
  const file = findSourceFile(projectRoot, [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
  ]);
  if (!file) return { ok: false, reason: "no representative source file" };
  try {
    const output = execFileSync(binary, ["--print-config", file], {
      cwd: projectRoot,
      encoding: "utf-8",
      timeout: SEMANTIC_PROBE_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    // ESLint exits 0 and prints the literal "undefined" when no config
    // matches the file — a definitive "not enabled", not a probe failure.
    if (output.trim() === "undefined") return { ok: true, enabled: false };
    const parsed: unknown = JSON.parse(output);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "print-config output is not a config object" };
    }
    const rules = (parsed as { rules?: unknown }).rules;
    const severity =
      rules && typeof rules === "object"
        ? (rules as Record<string, unknown>)["no-empty"]
        : undefined;
    // Missing key = rule not configured — not enabled.
    if (severity === undefined) return { ok: true, enabled: false };
    const level = Array.isArray(severity) ? severity[0] : severity;
    if (typeof level !== "number") {
      return { ok: false, reason: "unexpected no-empty severity shape" };
    }
    return { ok: true, enabled: level > 0 };
  } catch (err) {
    return { ok: false, reason: describeExecError(err) };
  }
}

/** Enabled-rules block from `ruff check --show-settings` (null when absent). */
function ruffEnabledRulesSection(output: string): string | null {
  const lines = output.split(/\r?\n/);
  const start = lines.findIndex((line) =>
    /^linter\.rules\.enabled\s*=/.test(line),
  );
  if (start === -1) return null;
  const body: string[] = [];
  for (let i = start; i < lines.length; i++) {
    // Next top-level `linter.*` key ends the array.
    if (i > start && /^[A-Za-z_][\w.-]*\s*=/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join("\n");
}

/** Ask ruff's resolver whether B904 is enabled (categories expand to ids). */
function probeRuffB904(projectRoot: string): SemanticProbe {
  const file = findSourceFile(projectRoot, [".py"]);
  if (!file) return { ok: false, reason: "no representative .py file" };
  try {
    const output = execFileSync("ruff", ["check", "--show-settings", file], {
      cwd: projectRoot,
      encoding: "utf-8",
      timeout: SEMANTIC_PROBE_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const section = ruffEnabledRulesSection(output);
    if (section === null) {
      return {
        ok: false,
        reason: "show-settings output has no enabled-rules section",
      };
    }
    return { ok: true, enabled: /\(B904\)/.test(section) };
  } catch (err) {
    return { ok: false, reason: describeExecError(err) };
  }
}

/**
 * Command hint for a project where no editor is authorized yet: every
 * supported editor, grouped by the command form it actually accepts.
 *
 * Only Claude Code and CodeBuddy CLI use the colon form (`/opsx:e2e`);
 * OpenCode, Cline, Cursor, Pi, Oh My Pi and MiniMax Code invoke the skill
 * command with a hyphen (`/opsx-e2e`). The list is built from the registry
 * so a new adapter can never drift out of the hint.
 */
export function allEditorCommandHints(): string {
  const byCommand = new Map<string, string[]>();
  for (const adapter of getAllAdapters()) {
    const command = slashCommandForAdapter(adapter);
    const names = byCommand.get(command) ?? [];
    names.push(adapter.displayName);
    byCommand.set(command, names);
  }
  return [...byCommand.entries()]
    .map(([command, names]) => {
      const last = names[names.length - 1];
      const head = names.slice(0, -1);
      const label = head.length
        ? `${head.join(", ")}${head.length > 1 ? "," : ""} or ${last}`
        : last;
      return `${command} (in ${label})`;
    })
    .join("  or  ");
}

interface DoctorCheck {
  category: string;
  name: string;
  ok: boolean;
  message?: string;
}

function findGoogleChrome(): boolean {
  if (process.platform === "darwin") {
    return existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  }
  if (process.platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(
      (root): root is string => Boolean(root),
    );
    return roots.some((root) => existsSync(join(root, "Google", "Chrome", "Application", "chrome.exe")));
  }
  for (const bin of ["google-chrome", "google-chrome-stable"]) {
    try {
      execFileSync("which", [bin], { stdio: "pipe" });
      return true;
    } catch {
      // try the next binary name
    }
  }
  return false;
}

function playwrightTestVersion(projectRoot: string): string | null {
  try {
    const projectRequire = createRequire(join(projectRoot, "package.json"));
    const pkgPath = projectRequire.resolve("@playwright/test/package.json");
    return (JSON.parse(readFileSync(pkgPath, "utf-8")) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

export function miniProgramChecks(projectRoot: string): DoctorCheck[] {
  const checks: DoctorCheck[] = [];

  const chrome = findGoogleChrome();
  checks.push({
    category: "Mini Program",
    name: "chrome",
    ok: chrome,
    message: chrome ? "Google Chrome installed" : "not found (run: npx playwright install chrome)",
  });

  const projectRequire = createRequire(join(projectRoot, "package.json"));
  let fixtureOk = false;
  try {
    projectRequire.resolve("@open-wxa/wxa-runner-playwright");
    fixtureOk = true;
  } catch {
    // missing
  }
  checks.push({
    category: "Mini Program",
    name: "wxa-fixture",
    ok: fixtureOk,
    message: fixtureOk
      ? "installed"
      : "not installed (npm i -D @open-wxa/wxa-runner-playwright@^0.13 @open-wxa/wxa-runner-core@^0.13 wxa-runner@^0.13)",
  });

  const pwVersion = playwrightTestVersion(projectRoot);
  let versionOk = false;
  if (pwVersion) {
    const [major, minor] = pwVersion.split(".").map(Number);
    versionOk = major > 1 || (major === 1 && minor >= 64);
  }
  checks.push({
    category: "Mini Program",
    name: "playwright-test-version",
    ok: versionOk,
    message: pwVersion
      ? versionOk
        ? pwVersion
        : `${pwVersion} — requires >=1.64 (upgrade: npm i -D @playwright/test@^1.65)`
      : "not installed (npm i -D @playwright/test@^1.65)",
  });

  const wxa = resolveWxaProject(projectRoot);
  const build = resolveBuildCommand(projectRoot);
  checks.push({
    category: "Mini Program",
    name: "wxa-project",
    ok: wxa.exists,
    message: wxa.exists
      ? `${wxa.projectPath} (${wxa.source})`
      : `${wxa.projectPath} (${wxa.source}) — build first: ${build ?? "no build script found (add one to package.json)"}`,
  });

  return checks;
}

/**
 * Test-data helper check. Web only: the mini target uses wxa fixtures and
 * has no test-data.ts. Optional, so a missing file is a warning, not a failure.
 */
export function testDataChecks(
  target: ReturnType<typeof resolveProjectTarget>,
  hasFile: boolean,
): Array<{ category: string; name: string; ok: boolean; message: string }> {
  if (target === "miniprogram") return [];
  return [
    {
      category: "Test Data",
      name: "test-data",
      ok: hasFile,
      message: hasFile ? "found" : "not found (optional)",
    },
  ];
}

export async function doctor(options: DoctorOptions = {}) {
  const checks: Array<{
    category: string;
    name: string;
    ok: boolean;
    message?: string;
    /** Set on editor-scoped checks: tool-owned command artifacts exist. */
    authorized?: boolean;
  }> = [];

  const projectRoot = process.cwd();
  const target = resolveProjectTarget(projectRoot);

  let nodeMajor = 0;
  let nodeVersion = "";

  // Node.js
  try {
    const node = execFileSync("node", ["--version"], {
      encoding: "utf-8",
    }).trim();
    const majorMatch = node.match(/v?(\d+)\./);
    nodeMajor = majorMatch ? parseInt(majorMatch[1], 10) : 0;
    nodeVersion = node;
    const deprecated = nodeMajor > 0 && nodeMajor < 22;
    checks.push({
      category: "Node.js",
      name: "node",
      ok: true,
      message: deprecated
        ? `${node}  ⚠  Node < 22 deprecated by GitHub Actions; recommend Node 22+`
        : node,
    });
  } catch {
    checks.push({
      category: "Node.js",
      name: "node",
      ok: false,
      message: "not found",
    });
  }

  // Node.js engines compatibility
  let engineOk = true;
  let engineMsg = "no engines.node requirement";
  try {
    const pkgPath = join(projectRoot, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
      if (pkg.engines?.node) {
        const req = pkg.engines.node;
        engineMsg = `requires ${req}`;
        const minMatch = req.match(/>=?\s*(\d+)/);
        if (minMatch && nodeMajor > 0 && nodeMajor < parseInt(minMatch[1], 10)) {
          engineOk = false;
          engineMsg = `requires ${req}, current is ${nodeVersion}`;
        }
      }
    }
  } catch {
    // ignore parse errors
  }
  checks.push({
    category: "Node.js",
    name: "engines",
    ok: engineOk,
    message: engineMsg,
  });

  // npm
  try {
    const npm = execFileSync("npm", ["--version"], {
      encoding: "utf-8",
    }).trim();
    checks.push({
      category: "npm",
      name: "npm",
      ok: true,
      message: npm,
    });
  } catch {
    checks.push({
      category: "npm",
      name: "npm",
      ok: false,
      message: "not found",
    });
  }

  // Playwright Config file (all four extension variants)
  const configFiles = ["playwright.config.ts", "playwright.config.js", "playwright.config.mjs", "playwright.config.mts"];
  const configPath = configFiles.find((f) => existsSync(join(projectRoot, f)));

  // Playwright scaffold presence gates every Playwright-specific check
  // (config, browsers, @playwright/test, tests dir): minimal-mode projects
  // (no frontend signal) have none and must not fail doctor on missing
  // Playwright (init-minimal-mode — the checks degrade to ok:true info lines).
  // Same config file set the check above accepts, plus the tests dir — a
  // narrower gate here would contradict its own config verdict for
  // .js/.mjs/.mts configs.
  const hasPlaywrightScaffold =
    Boolean(configPath) || existsSync(join(projectRoot, "tests", "playwright"));

  checks.push({
    category: "Playwright Config",
    name: "config",
    ok: hasPlaywrightScaffold ? Boolean(configPath) : true,
    message: configPath
      ? `found ${configPath}`
      : hasPlaywrightScaffold
        ? "not found"
        : "no Playwright scaffold (minimal mode)",
  });

  // OpenSpec
  const hasOpenSpec = existsSync(join(projectRoot, "openspec"));
  checks.push({
    category: "OpenSpec",
    name: "openspec",
    ok: hasOpenSpec,
    message: hasOpenSpec ? "initialized" : "not initialized",
  });

  // OpenSpec specs
  const specCount = countSpecFiles(join(projectRoot, "openspec"));
  checks.push({
    category: "OpenSpec",
    name: "specs",
    ok: specCount > 0,
    message: specCount > 0 ? `${specCount} spec(s) found` : "no .spec.md files",
  });

  // OpenSpec CLI major — 1.x ships `/opsx:*` command files, 2.x ships skills
  // under `.agents/skills/`; both are supported.
  const openspec = openSpecCliStatus();
  checks.push({
    category: "OpenSpec",
    name: "cli-version",
    ok: openspec.ok,
    message: openspec.ok ? `${openspec.major}.x` : openspec.message,
  });

  // Playwright CLI (package installed) — gated on the scaffold presence
  // like the other Playwright-specific checks (minimal-mode projects have
  // no @playwright/test and get an ok:true info line instead).
  if (!hasPlaywrightScaffold) {
    checks.push({
      category: "Playwright Browsers",
      name: "cli",
      ok: true,
      message: "no Playwright scaffold (minimal mode)",
    });
  } else {
    try {
      const pw = execFileSync("npx", ["playwright", "--version"], {
        encoding: "utf-8",
        }).trim();
      checks.push({
        category: "Playwright Browsers",
        name: "cli",
        ok: true,
        message: pw,
      });
    } catch {
      checks.push({
        category: "Playwright Browsers",
        name: "cli",
        ok: false,
        message: "not installed",
      });
    }
  }

  // Playwright environment checks (browsers, @playwright/test) are gated on
  // the Playwright scaffold presence computed above (minimal-mode projects
  // degrade to ok:true info lines).

  // Playwright browser binaries installed
  if (!hasPlaywrightScaffold) {
    checks.push({
      category: "Playwright Browsers",
      name: "browsers",
      ok: true,
      message: "no Playwright scaffold (minimal mode)",
    });
  } else if (target === "miniprogram") {
    // The mini scaffold runs Google Chrome (channel: chrome); the Mini
    // Program checks above cover it, so chromium is the wrong binary here.
    checks.push({
      category: "Playwright Browsers",
      name: "browsers",
      ok: true,
      message: "mini-program target uses Google Chrome (channel: chrome)",
    });
  } else if (target === "api") {
    checks.push({
      category: "Playwright Browsers",
      name: "browsers",
      ok: true,
      message: "API target uses the request fixture (no browser needed)",
    });
  } else {
    let hasBrowsers = false;
    let browsersMsg = "not installed";
    try {
      execFileSync("node", ["-e", "const {chromium} = require('playwright'); chromium.executablePath()"], {
        encoding: "utf-8",
          stdio: "pipe",
        timeout: 5000,
      });
      hasBrowsers = true;
      browsersMsg = "chromium installed";
    } catch {
      browsersMsg = "not installed (run: npx playwright install chromium)";
    }
    checks.push({
      category: "Playwright Browsers",
      name: "browsers",
      ok: hasBrowsers,
      message: browsersMsg,
    });
  }

  // Playwright Test framework (imported by spec files)
  if (!hasPlaywrightScaffold) {
    checks.push({
      category: "Playwright Test",
      name: "playwright-test",
      ok: true,
      message: "no Playwright scaffold (minimal mode)",
    });
  } else {
  let hasPwTest = false;
  let pwTestMsg = "not installed";
  try {
    const require = createRequire(import.meta.url);
    require.resolve("@playwright/test");
    hasPwTest = true;
    pwTestMsg = "installed";
  } catch {
    // Try from current project
    try {
      const projectRequire = createRequire(join(projectRoot, "package.json"));
      projectRequire.resolve("@playwright/test");
      hasPwTest = true;
      pwTestMsg = "installed (project)";
    } catch {
      // not installed
    }
  }
  checks.push({
    category: "Playwright Test",
    name: "playwright-test",
    ok: hasPwTest,
    message: pwTestMsg,
  });
  }

  // Mini-program target: Chrome, the wxa fixture, @playwright/test >=1.64,
  // and the compiled output directory. Each check is independent.
  if (target === "miniprogram") {
    for (const check of miniProgramChecks(projectRoot)) checks.push(check);
  }

  // Playwright MCP — check each detected editor adapter
  const adapters = detectAdapters(projectRoot);
  if (target === "api") {
    // No browser tool is part of the API target: a missing editor, MCP server
    // or vendored agents is not a failure, and the generated CI runs this
    // doctor step on a browserless runner.
    checks.push({
      category: "Playwright MCP",
      name: "playwright-mcp",
      ok: true,
      message: "API target uses the request fixture (no browser MCP)",
    });
  } else if (adapters.length === 0) {
    checks.push({
      category: "Playwright MCP",
      name: "playwright-mcp",
      ok: false,
      message: `no editors detected (configure one of: ${getAllAdapters()
        .map((a) => a.declaration?.detection.projectPaths?.[0])
        .filter((p): p is string => Boolean(p))
        .join(", ")})`,
    });
  } else {
    for (const adapter of adapters) {
      // Editors without an MCP client (Pi) get an informational, non-blocking
      // check instead of a failing one — there is nothing to configure.
      if (adapter.supportsMcp === false) {
        checks.push({
          category: "Playwright MCP",
          name: `playwright-mcp-${adapter.label}`,
          ok: true,
          authorized: hasCommandArtifacts(projectRoot, adapter),
          message: `${adapter.displayName} has no project-level MCP config (use openspec-pw explore)`,
        });
        continue;
      }
      // Gate on write authorization (tool-owned command artifacts exist),
      // not on detection: a global config dir or a hand-created marker
      // directory does not authorize openspec-pw writes, so nagging about
      // "run update" for it would send the user into a loop update cannot
      // fix (update never expands territory). Unauthorized → info line
      // pointing at the init extension path.
      const authorized = hasCommandArtifacts(projectRoot, adapter);
      const testRunnerInstalled = isTestRunnerMcpInstalled(adapter, projectRoot);
      checks.push({
        category: "Playwright MCP",
        name: `test-runner-mcp-${adapter.label}`,
        ok: authorized ? testRunnerInstalled : true,
        authorized,
        message: authorized
          ? testRunnerInstalled
            ? "installed"
            : `not configured for ${adapter.label} (run openspec-pw update)`
          : `not configured in this project (run "openspec-pw init --tools ${adapter.id}" to add)`,
      });

      // Claude Code MCP moved to project scope (0.3.69): a legacy user-scope
      // playwright entry in ~/.claude.json is invisible to the project-level
      // check above. With the single-server layout the project server is
      // `playwright-test`, so any user-scope `playwright` entry is legacy —
      // surface it (Claude Code would load it into every session).
      if (adapter.id === "claude") {
        try {
          const globalCfg = JSON.parse(
            readFileSync(join(homedir(), ".claude.json"), "utf-8"),
          );
          if (globalCfg?.mcpServers?.playwright) {
            checks.push({
              category: "Playwright MCP",
              name: "playwright-mcp-legacy-global",
              ok: true,
              message:
                "legacy user-scope playwright MCP found — remove with: claude mcp remove playwright",
            });
          }
        } catch {
          // no ~/.claude.json or unparseable — nothing to report
        }
      }
    }

    // Vendored Playwright agents (claude, opt-in via `init --agents`).
    // Presence + ownership are informational; the only warning is the
    // agents' MCP dependency — every tool they reference lives on the
    // playwright-test server.
    const claude = adapters.find((a) => a.id === "claude");
    if (claude) {
      const agentInv = enumerateVendoredAgents(projectRoot, installedAgentsSnapshotDir());
      const agentsPresent = agentInv.owned.length + agentInv.modified.length;
      if (agentsPresent > 0) {
        checks.push({
          category: "Vendored Agents",
          name: "vendored-agents",
          ok: true,
          message: `${agentsPresent} file(s) (${agentInv.owned.length} owned, ${agentInv.modified.length} modified)`,
        });
        if (agentInv.modified.length > 0) {
          checks.push({
            category: "Vendored Agents",
            name: "vendored-agents-drift",
            ok: true,
            message:
              "differs from the bundled snapshot (manual edit or newer init-agents output) — update leaves it untouched",
          });
        }
        if (!isTestRunnerMcpInstalled(claude, projectRoot)) {
          checks.push({
            category: "Vendored Agents",
            name: "vendored-agents-mcp",
            ok: false,
            message:
              'agents depend on the playwright-test MCP server, which is missing — run "openspec-pw init" or: claude mcp add --scope project playwright-test npx playwright run-test-mcp-server',
          });
        }
      } else if (hasCommandArtifacts(projectRoot, claude)) {
        checks.push({
          category: "Vendored Agents",
          name: "vendored-agents",
          ok: true,
          message: "not installed (opt-in: openspec-pw init --tools claude --agents)",
        });
      }
    }

    // Cursor-specific: command + skill readiness (spec requirement). Gated
    // on write authorization — a hand-created .cursor/ with the user's own
    // config must not red-flag doctor (update would not create the files).
    const cursor = adapters.find((a) => a.id === "cursor");
    if (cursor) {
      const cursorAuthorized = hasCommandArtifacts(projectRoot, cursor);
      // Resolve the active style's paths instead of hardcoding the 1.x names.
      const cursorPaths = listCommandArtifactPaths(
        cursor,
        buildCommandMeta(""),
      );
      const cmdPath = join(projectRoot, cursorPaths[0]);
      const skillRel = cursorPaths.find((p) => p.endsWith("SKILL.md"));
      const skillPath = join(projectRoot, skillRel ?? cursorPaths[0]);
      const cmdLabel = cursorPaths[0].split(sep).join("/");
      const skillLabel = (skillRel ?? cursorPaths[0]).split(sep).join("/");
      const hasCmd = existsSync(cmdPath);
      const hasSkill = existsSync(skillPath);
      const notConfigured =
        'not configured in this project (run "openspec-pw init --tools cursor" to add)';
      checks.push({
        category: "Cursor E2E",
        name: "cursor-e2e-command",
        ok: cursorAuthorized ? hasCmd : true,
        authorized: cursorAuthorized,
        message: cursorAuthorized
          ? hasCmd
            ? `${cmdLabel} found`
            : `${cmdLabel} missing`
          : notConfigured,
      });
      checks.push({
        category: "Cursor E2E",
        name: "cursor-e2e-skill",
        ok: cursorAuthorized ? hasSkill : true,
        authorized: cursorAuthorized,
        message: cursorAuthorized
          ? hasSkill
            ? `${skillLabel} found`
            : `${skillLabel} missing`
          : notConfigured,
      });
    }
  }

  // @playwright/cli — awareness only (0.x, no semver promise; never a
  // dependency). Editor-independent, hence outside the adapter branch.
  // Gated on the Playwright scaffold like the other browser-tooling checks:
  // minimal-mode projects have no agents/MCP to feed it.
  if (hasPlaywrightScaffold) {
    let cliAvailable = false;
    try {
      execFileSync(
        process.platform === "win32" ? "where" : "which",
        ["playwright-cli"],
        { stdio: "ignore" },
      );
      cliAvailable = true;
    } catch {
      /* not installed — optional */
    }
    checks.push({
      category: "Playwright MCP",
      name: "playwright-cli",
      ok: cliAvailable,
      message: cliAvailable
        ? "available"
        : "not installed (optional token-efficient browser CLI for agents)",
    });
  }

  // Sync — employee standards drift (AGENTS.md / CLAUDE.md OPENSPEC blocks)
  // Gated on "initialized": a project that never ran init is `ok:true` so CI
  // is not tripped; an initialized project with stale standards is `ok:false`.
  const hasCommand = getAllAdapters().some((adapter) =>
    hasCommandArtifacts(projectRoot, adapter),
  );
  const initialized = hasCommand || hasOpenSpec;
  if (!initialized) {
    checks.push({
      category: "Sync",
      name: "standards",
      ok: true,
      message: "not initialized (run openspec-pw init first)",
    });
  } else {
    // AGENTS.md — 标记即领土: only the tool-owned block is maintained
    // (update repairs it when present). A wiped block IS a failure when pw
    // command artifacts exist OR another rules file carries our marker
    // (minimal-mode projects — the surviving wrapper proves the territory;
    // init-minimal-mode) — the removed territory was possibly taken by the
    // official `openspec update` legacy cleanup; the message points at
    // INIT, whose append branch repairs it (环闭合 — never at update,
    // avoiding the 0.3.76 doctor-nags → update-can't-fix loop). A surviving
    // legacy OPENSPEC block is still ours (signature-gated migration
    // converges on the next update) → ok:true info line.
    const territory = hasCommand || hasRuleFileMarkers(projectRoot);
    const agentsPath = join(projectRoot, "AGENTS.md");
    if (!existsSync(agentsPath)) {
      checks.push({
        category: "Sync",
        name: "standards-agents",
        ok: true,
        authorized: territory,
        message: territory
          ? 'AGENTS.md missing (standards block removed) — restore via "openspec-pw init"'
          : "employee standards not installed — select an editor: openspec-pw init --tools <id>",
      });
    } else {
      const fileContent = readFileSync(agentsPath, "utf-8");
      // Compare against the SSOT in the language and profile the project
      // actually has — otherwise an English or ML block would always read as
      // drift from the general Chinese template. Legacy blocks without either
      // anchor stay Chinese/general.
      const signals = detectStandardsSignals(fileContent);
      const standardsPath = bundledStandardsPath(
        signals.language ?? "zh",
        signals.profile ?? "general",
      );
      const standardsExpected = existsSync(standardsPath)
        ? readFileSync(standardsPath, "utf-8")
        : "";
      const noMarkers = !fileContent.includes(OPENSPEC_START);
      const missing = noMarkers && !hasLegacyTerritoryStart(fileContent);
      const drift = noMarkers
        ? { stale: false }
        : compareBlock(fileContent, standardsExpected);
      checks.push({
        category: "Sync",
        name: "standards-agents",
        ok: missing ? !territory : !drift.stale,
        authorized: missing ? territory : true,
        message: missing
          ? territory
            ? 'AGENTS.md has no OPENSPEC-PW block (removed — possibly by the official `openspec update` legacy cleanup) — restore via "openspec-pw init"'
            : "employee standards not installed — select an editor: openspec-pw init --tools <id>"
          : noMarkers
            ? "AGENTS.md carries a legacy OPENSPEC block — run openspec-pw update to migrate markers"
            : drift.stale
              ? "AGENTS.md differs from bundled version — run openspec-pw update"
              : "standards in sync",
      });
    }

    // Rule-copy opt-out (--no-rule-files) is recorded on the managed block's
    // skip line; those files are expected to be absent, not missing.
    const ruleSkips = new Set(readManagedSkipsSafe(projectRoot));

    // Wrapper files (CLAUDE.md / CODEBUDDY.md) are checked when their editor
    // is authorized (command artifacts) OR the wrapper marker block itself
    // is present (minimal-mode projects have standards but no command files
    // — init-minimal-mode) — not on detection: a global config dir or a
    // project marker dir without openspec-pw artifacts never implies a
    // wrapper. A bare `@AGENTS.md` import without markers is left
    // untouched — not stale.
    for (const wrapperAdapter of WRAPPER_EDITORS) {
      const wrapperFile = wrapperRulesFile(wrapperAdapter, projectRoot);
      if (!wrapperFile) continue;
      const wrapperLabel = basename(wrapperFile);
      const authorized =
        hasCommandArtifacts(projectRoot, wrapperAdapter) || wrapperHasMarkers(wrapperAdapter, projectRoot);
      if (!authorized) continue;
      if (ruleSkips.has(managedPathFor(projectRoot, wrapperFile))) {
        checks.push({
          category: "Sync",
          name: `standards-${wrapperAdapter.id}`,
          ok: true,
          message: `${wrapperLabel}: rules copies disabled (--no-rule-files)`,
        });
        continue;
      }
      // A symlinked wrapper (→ AGENTS.md, the official reuse pattern) is
      // covered by the standards-agents check above — comparing it against
      // the wrapper expectation would false-positive.
      if (existsSync(wrapperFile) && lstatSync(wrapperFile).isSymbolicLink()) {
        checks.push({
          category: "Sync",
          name: `standards-${wrapperAdapter.id}`,
          ok: true,
          message: `${wrapperLabel} symlinks AGENTS.md — covered by standards-agents`,
        });
      } else if (!existsSync(wrapperFile)) {
        checks.push({
          category: "Sync",
          name: `standards-${wrapperAdapter.id}`,
          ok: false,
          message: `${wrapperLabel} missing — run openspec-pw update`,
        });
      } else {
        const fileContent = readFileSync(wrapperFile, "utf-8");
        let stale: boolean;
        if (!fileContent.includes(OPENSPEC_START)) {
          stale = !/^@AGENTS\.md\r?$/m.test(fileContent);
        } else {
          stale = compareBlock(
            fileContent,
            claudeWrapperStandardsContent(),
          ).stale;
        }
        checks.push({
          category: "Sync",
          name: `standards-${wrapperAdapter.id}`,
          ok: !stale,
          message: stale
            ? "OPENSPEC block differs from bundled version（手动修改或旧版模板）— run openspec-pw update"
            : "standards in sync",
        });
      }
    }

    // Full-standards rules files (GEMINI.md, QWEN.md, copilot-instructions,
    // Roo/Trae rule files): report drift only when our block is present.
    for (const fullAdapter of getAllAdapters()) {
      const fullFile = fullRulesFile(fullAdapter, projectRoot);
      if (!fullFile || !existsSync(fullFile)) continue;
      if (ruleSkips.has(managedPathFor(projectRoot, fullFile))) continue;
      if (lstatSync(fullFile).isSymbolicLink()) continue;
      const read = readTextFileCapped(fullFile);
      if (read.kind === "too-large") {
        checks.push({
          category: "Sync",
          name: `standards-${fullAdapter.id}`,
          ok: false,
          message: `${basename(fullFile)} is too large to verify (>1 MB) — reduce it, then run openspec-pw update`,
        });
        continue;
      }
      if (read.kind !== "ok") continue;
      const fullContent = read.content;
      if (!fullContent.includes(OPENSPEC_START)) continue;
      const fullSignals = detectStandardsSignals(fullContent);
      const fullStandardsPath = bundledStandardsPath(
        fullSignals.language ?? "zh",
        fullSignals.profile ?? "general",
      );
      const fullExpected = existsSync(fullStandardsPath)
        ? readFileSync(fullStandardsPath, "utf-8")
        : "";
      const fullStale = compareBlock(fullContent, fullExpected).stale;
      checks.push({
        category: "Sync",
        name: `standards-${fullAdapter.id}`,
        ok: !fullStale,
        message: fullStale
          ? `${basename(fullFile)} differs from bundled version — run openspec-pw update`
          : "standards in sync",
      });
    }

    // If a project is initialized but has no editor directories, AGENTS.md is
    // still checked above; surface that explicitly rather than silently
    // emitting no Sync checks.
    if (adapters.length === 0) {
      checks.push({
        category: "Sync",
        name: "editors",
        ok: true,
        message: "no editors detected — AGENTS.md checked above",
      });
    }
  }

  // Tests directory structure (Playwright-specific — minimal-mode projects
  // have tests/ but no tests/playwright; gate like the env checks above,
  // auth-setup/seed already carry "optional" semantics)
  const testsDir = join(projectRoot, "tests", "playwright");
  const hasTestsDir = existsSync(testsDir);
  checks.push({
    category: "Tests",
    name: "directory",
    ok: hasPlaywrightScaffold ? hasTestsDir : true,
    message: hasPlaywrightScaffold
      ? hasTestsDir
        ? "tests/playwright/ exists"
        : "not found"
      : "no Playwright scaffold (minimal mode)",
  });

  const hasAuthSetup = existsSync(join(testsDir, "auth.setup.ts"));
  checks.push({
    category: "Tests",
    name: "auth-setup",
    ok: hasAuthSetup,
    message: hasAuthSetup ? "found" : "not found (optional)",
  });

  // storageState declared but state file missing → every non-setup context
  // launches anonymous; the login flows under test then 401 silently.
  if (configPath) {
    let text = "";
    try {
      text = readFileSync(join(projectRoot, configPath), "utf-8");
    } catch {
      // report the skip instead of swallowing it silently
      checks.push({
        category: "Tests",
        name: "storage-state",
        ok: true,
        message: "config unreadable — storage-state check skipped",
      });
    }
    if (/\bstorageState\b/.test(text)) {
      const literals = [...text.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const explicit =
        literals.find((s) => /(^|\/)user\.json$/.test(s) && s.includes("/")) ??
        literals.find((s) => s.includes(".auth") && s.includes("/")) ??
        (/\bjoin\([^)]*['"]\.auth['"]/.test(text) ? "playwright/.auth/user.json" : undefined);
      // No literal and no template layout (auth.setup.ts) → the path is
      // user-owned; guessing the default would report their custom layout
      // as broken, so leave it out entirely.
      const stateFile = explicit ?? (hasAuthSetup ? "playwright/.auth/user.json" : undefined);
      if (stateFile) {
        const file = stateFile.startsWith("/") ? stateFile : join(projectRoot, stateFile);
        const hasState = existsSync(file);
        checks.push({
          category: "Tests",
          name: "storage-state",
          ok: hasState,
          message: hasState
            ? `found ${stateFile}`
            : `storage state file missing (${stateFile}) — test contexts launch anonymous (run: npx playwright test --project=setup)`,
        });
      }
    }
  }

  // Seed test
  const hasSeed = existsSync(
    join(testsDir, "seed.spec.ts"),
  );
  checks.push({
    category: "Seed Test",
    name: "seed",
    ok: hasSeed,
    message: hasSeed ? "found" : "not found (optional)",
  });

  // Test data helper — web target only; the mini target uses wxa fixtures.
  checks.push(
    ...testDataChecks(target, existsSync(join(testsDir, "test-data.ts"))),
  );

  // App server detection (diagnostic only — not a prerequisite). The
  // mini-program target has no webServer: each worker starts its own
  // wxa-runner server, so dev script and base URL do not apply.
  if (target === "miniprogram") {
    checks.push({
      category: "App Server",
      name: "dev-script",
      ok: true,
      message: "not needed (wxa-runner serves the mini program per worker)",
    });
  } else if (target === "api") {
    // Same matrix as the generated config: BASE_URL -> command -> npm script
    // -> none. The API target never inherits Web's Vite detection.
    checks.push(...apiStartupChecks(projectRoot));
    const startup = resolveApiStartup(projectRoot);
    const reachable = await checkUrl(startup.baseUrl);
    checks.push({
      category: "App Server",
      name: "reachable",
      ok: reachable.ok,
      message: reachable.ok
        ? `responded ${reachable.status ?? "ok"}`
        : `${reachable.message} (diagnostic only; Playwright webServer may start it)`,
    });
  } else {
    const app = detectAppServer(projectRoot);
    checks.push({
      category: "App Server",
      name: "dev-script",
      ok: Boolean(app.devCommand),
      message: app.devCommand
        ? `${app.devCommand}${app.scriptCommand ? ` (${app.scriptCommand})` : ""}`
        : "not detected (configure webServer manually)",
    });
    checks.push({
      category: "App Server",
      name: "base-url",
      ok: true,
      message: `${app.baseUrl} (${app.baseUrlSource})`,
    });
    const reachable = await checkUrl(app.baseUrl);
    checks.push({
      category: "App Server",
      name: "reachable",
      ok: reachable.ok,
      message: reachable.ok
        ? `responded ${reachable.status ?? "ok"}`
        : `${reachable.message} (diagnostic only; Playwright webServer may start it)`,
    });
  }

  // Web + API companion rows (informational; absent for plain Web projects).
  checks.push(...companionDoctorChecks(projectRoot), ...invalidShapeChecks(projectRoot));

  // Lint — swallow-error checklist coverage (lint-guidelines capability).
  // Semantic-first: ESLint's own resolver (`--print-config`) and ruff's
  // (`check --show-settings`) decide coverage; literal probes are the fallback
  // when the tool cannot resolve the config. Optional-check tier
  // (isOptionalCheck — never affects the ok verdict or exit code). A missing
  // config silences that probe face; both faces absent → one info line.
  // Wording is always "not found — see lint-guidelines.md", never "missing":
  // even semantic results are per representative file, so they must not
  // conclude globally.
  const eslintConfig = findEslintConfig(projectRoot);
  const ruffConfig = findRuffConfig(projectRoot);
  const ruffOnPath = probeOnPath("ruff");

  // pyproject.toml is read for pylint discovery (local only — ancestor-aware
  // probing covers ESLint/ruff). An unreadable file is recorded as an info
  // row: the ruff face reports it only when it also qualifies as a ruff
  // config, which is not the case next to a dedicated ruff.toml.
  let pyprojectText: string | null = null;
  if (existsSync(join(projectRoot, "pyproject.toml"))) {
    try {
      pyprojectText = readFileSync(
        join(projectRoot, "pyproject.toml"),
        "utf-8",
      );
    } catch (err) {
      checks.push({
        category: "Lint",
        name: "lint-config",
        ok: true,
        message: `pyproject.toml unreadable — its pylint section was not probed (${err instanceof Error ? err.message : String(err)})`,
      });
    }
  }
  let pyLintConfigFile: string | null = [".pylintrc", "pylintrc", "setup.cfg"].find((f) =>
    existsSync(join(projectRoot, f)),
  ) ?? null;
  if (
    pyLintConfigFile === null &&
    pyprojectText &&
    /\[tool\.pylint(?:\.[^\]]*)?\]/.test(pyprojectText)
  ) {
    pyLintConfigFile = "pyproject.toml";
  }

  if (eslintConfig) {
    if (eslintConfig.text === null) {
      const label = eslintConfig.inProject
        ? eslintConfig.file
        : join(eslintConfig.dir, eslintConfig.file);
      checks.push({
        category: "Lint",
        name: "lint-eslint",
        ok: true,
        message: `${label} unreadable — no-empty probe skipped (${eslintConfig.error ?? "read failed"})`,
      });
    } else {
      const semantic = probeEslintNoEmpty(projectRoot);
      const covered = semantic.ok
        ? semantic.enabled
        : // `-` belongs to rule ids: no-empty-function / no-empty-pattern must
          // not count as coverage for no-empty itself.
          /(?<![\w-])no-empty(?![\w-])/.test(eslintConfig.text);
      if (!semantic.ok) {
        console.error(
          `doctor: ESLint semantic probe unavailable — literal fallback (${semantic.reason})`,
        );
      }
      if (!covered) {
        checks.push({
          category: "Lint",
          name: "lint-eslint",
          ok: false,
          message:
            'no-empty not found in eslint config — the recommended config already enables it; if you build your rule list by hand, see lint-guidelines.md (rule: ["no-empty": "error"])',
        });
      }
    }
  }

  if (ruffConfig) {
    if (ruffConfig.text === null) {
      const label = ruffConfig.inProject
        ? ruffConfig.file
        : join(ruffConfig.dir, ruffConfig.file);
      checks.push({
        category: "Lint",
        name: "lint-config",
        ok: true,
        message: `${label} unreadable — ruff probes skipped (${ruffConfig.error ?? "read failed"})`,
      });
    } else {
      const semantic: SemanticProbe = ruffOnPath.onPath
        ? probeRuffB904(projectRoot)
        : { ok: false, reason: "ruff not on PATH" };
      const covered = semantic.ok
        ? semantic.enabled
        : /\bB904\b/.test(ruffConfig.text) ||
          /["']B["']/.test(ruffConfig.text) ||
          /["']ALL["']/.test(ruffConfig.text);
      if (!semantic.ok) {
        console.error(
          `doctor: ruff semantic probe unavailable — literal fallback (${semantic.reason})`,
        );
      }
      if (!covered) {
        checks.push({
          category: "Lint",
          name: "lint-ruff",
          ok: false,
          message:
            'B904 not found in ruff lint config — dropped causality (`raise ... from`) inside handlers is not default-covered; see lint-guidelines.md (fix: extend-select = ["B904"])',
        });
      }
      checks.push({
        category: "Lint",
        name: "lint-ruff-cli",
        ok: ruffOnPath.onPath,
        message: ruffOnPath.note
          ? `ruff ${ruffOnPath.note}`
          : ruffOnPath.onPath
            ? "available"
            : "ruff not installed (optional — run it in CI once the checklist rules are enabled)",
      });
    }
  }

  if (pyLintConfigFile) {
    const pylint = probeOnPath("pylint");
    checks.push({
      category: "Lint",
      name: "lint-pylint-cli",
      ok: pylint.onPath,
      message: pylint.note
        ? `pylint ${pylint.note}`
        : pylint.onPath
          ? "available"
          : "pylint not installed (optional — its swallow trio is on by default once pylint runs)",
    });
  }

  if (!eslintConfig && !ruffConfig && !pyLintConfigFile) {
    checks.push({
      category: "Lint",
      name: "lint-config",
      ok: true,
      message:
        "no ESLint or ruff config found — see lint-guidelines.md if you add one",
    });
  }

  // CodeGraph — optional third-party tooling; failures are warnings, never fatal
  const cg = detectCodeGraphStatus(projectRoot);

  // CLI version probe (only when the CLI is on PATH)
  let cgVersion = "not found";
  if (cg.cliInstalled) {
    try {
      cgVersion = execFileSync("codegraph", ["--version"], {
        encoding: "utf-8",
        }).trim();
    } catch {
      cgVersion = "not found";
    }
  }
  checks.push({
    category: "CodeGraph",
    name: "codegraph-cli",
    ok: cg.cliInstalled,
    message: cgVersion,
  });

  let indexOk: boolean;
  let indexMsg: string;
  if (cg.indexed) {
    indexOk = true;
    indexMsg = "initialized";
  } else if (cg.cliInstalled) {
    indexOk = false;
    indexMsg = "not initialized (run: codegraph init)";
  } else {
    indexOk = true;
    indexMsg = "not used";
  }
  checks.push({
    category: "CodeGraph",
    name: "codegraph-index",
    ok: indexOk,
    message: indexMsg,
  });

  let mcpOk: boolean;
  let mcpMsg: string;
  if (!cg.indexed) {
    mcpOk = true;
    mcpMsg = "n/a";
  } else if (cg.mcpInstalledAdapters.length > 0) {
    mcpOk = true;
    mcpMsg = `installed: ${cg.mcpInstalledAdapters.join(", ")}`;
  } else {
    mcpOk = false;
    mcpMsg = "missing";
  }
  checks.push({
    category: "CodeGraph",
    name: "codegraph-mcp",
    ok: mcpOk,
    message: mcpMsg,
  });

  const allOk = checks.filter((c) => !c.ok && !isOptionalCheck(c.name)).length === 0;

  if (options.json) {
    console.log(
      JSON.stringify({ ok: allOk, checks }, null, 2),
    );
    if (!allOk) process.exit(1);
    return;
  }

  // Text output
  console.log(
    chalk.blue("\n🔍 OpenSpec + Playwright E2E Prerequisites Check\n"),
  );

  let lastCategory = "";
  for (const check of checks) {
    if (check.category !== lastCategory) {
      console.log(chalk.blue(`─── ${check.category} ───`));
      lastCategory = check.category;
    }
    if (check.ok) {
      console.log(chalk.green(`  ✓ ${check.name}: ${check.message}`));
    } else if (isOptionalCheck(check.name)) {
      console.log(chalk.yellow(`  ⚠ ${check.name}: ${check.message}`));
    } else {
      console.log(chalk.red(`  ✗ ${check.name}: ${check.message}`));
    }
  }

  console.log(chalk.blue("\n─── Summary ───"));
  if (allOk) {
    console.log(chalk.green("  ✅ All prerequisites met!\n"));
    // Hint only over authorized editors — global-signal detection must not
    // suggest commands for editors this project never configured (same
    // display/authorization alignment as update's restart hint).
    const detected = detectAdapters(process.cwd()).filter((a) =>
      hasCommandArtifacts(process.cwd(), a),
    );
    const hints = detected.length
      ? detected.map((a) => {
          return `${slashCommandForAdapter(a)} (in ${a.displayName})`;
        })
      : [allEditorCommandHints()];
    console.log(chalk.gray(`  Run: ${hints.join("  or  ")} <change-name>\n`));
  } else {
    console.log(chalk.red("  ❌ Some prerequisites are missing\n"));
    const cliVersionFailed = checks.some(
      (c) => c.name === "cli-version" && !c.ok,
    );
    if (cliVersionFailed) {
      console.log(
        chalk.gray(
          `  Run: npm install -g @fission-ai/openspec@latest\n`,
        ),
      );
    }
    // Init aborts on an unsupported or unreadable CLI, so only offer it when
    // init can actually run (a missing CLI only makes it print instructions).
    if (!cliVersionFailed || (!openspec.ok && openspec.kind === "missing")) {
      console.log(chalk.gray("  Run: openspec-pw init to fix\n"));
    }
    process.exit(1);
  }
}

async function checkUrl(url: string): Promise<{ ok: boolean; status?: number; message: string }> {
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(2000),
    });
    return {
      ok: res.status < 500,
      status: res.status,
      message: `responded ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "not reachable",
    };
  }
}

function countSpecFiles(dir: string): number {
  try {
    return readdirSync(dir, { recursive: true })
      .filter((f) => String(f).endsWith(".spec.md")).length;
  } catch {
    return 0;
  }
}
