/**
 * Composite quality gate.
 *
 * One command, one verdict, one exit code. The check list is defined here and
 * nowhere else — the Claude Code Stop hook, the CI workflow and the docs all
 * call this command rather than keeping their own copies.
 *
 * Exit codes: 0 pass, 1 gate failure, 2 cannot decide (missing tool, timeout,
 * ambiguous change). Callers use that split to choose between "fix the code"
 * and "fix the environment".
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";
import { parseTimeoutIncreases } from "./flake.js";
import {
  coverageArgs,
  rejectHookRequireMapped,
  shouldRunCoverage,
} from "./gate-coverage.js";
import {
  parsePlaywrightReport,
  readReportFile,
  type FailureCauseEntry,
  type FlakyEntry,
  type PlaywrightReportSummary,
} from "./gate-report.js";
import {
  validateLedgerOption,
  writeRunLedger,
  type LedgerRunInput,
  type LedgerSuite,
} from "./gate-ledger.js";
import {
  readHookCache,
  worktreeFingerprint,
  writeHookCache,
} from "./gate-hook-cache.js";
import { isPathIgnored } from "../shared/ignore-check.js";
import { spawnSync } from "../shared/exec.js";
import {
  API_SUITE_CONFIG,
  API_SUITE_ROOT,
  WEB_SUITE_ROOT,
  diagnoseProjectShape,
  hasApiCompanion,
} from "../shared/index.js";
import { planE2eSuites, type E2ePlanSet } from "./gate-suites.js";
import { collectChangedFiles, collectNewFixmes } from "./gate-fixmes.js";
import {
  removalCheckResult,
  runRemovalCheck,
  shouldRunRemoval,
} from "./gate-removal.js";

export { collectChangedFiles, collectNewFixmes };

// ─── Types ───────────────────────────────────────────────────────────────

export type CheckName =
  | "validate"
  | "lint"
  | "typecheck"
  | "test"
  | "flake"
  | "e2e"
  | "coverage"
  | "audit"
  | "removal";

export type CheckStatus = "pass" | "fail" | "skipped" | "error";
export type Verdict = "pass" | "fail" | "inconclusive";

export interface CheckResult {
  name: CheckName;
  status: CheckStatus;
  exitCode: number | null;
  durationMs: number;
  reason?: string;
}

/** A file that loosens a check's own rules (lint config, tsconfig, ...). */
export interface GateFlag {
  path: string;
  added: number;
  removed: number;
  /** Why the file was flagged, when the reason is not just config churn. */
  reason?: string;
}

export interface GateReport {
  verdict: Verdict;
  change: string | null;
  checks: CheckResult[];
  totals: Record<CheckStatus, number>;
  flags: GateFlag[];
  /** Present only when `--repeat` found flaky tests. */
  flaky?: FlakyEntry[];
  /** Suspected causes from the rerun; additive and optional. */
  failureCauses?: FailureCauseEntry[];
  /** Directory holding the first/retry Playwright artifacts, when `--repeat` ran. */
  flakeRunDir?: string;
  /** Written ledger JSON path, only when `--ledger` succeeded. */
  ledgerPath?: string;
}

export interface GateOptions {
  json?: boolean;
  keepGoing?: boolean;
  only?: string;
  skip?: string;
  coverageMin?: string;
  requireMapped?: boolean;
  /** Positive integer as a string; enables the E2E rerun phase. */
  repeat?: string;
  /** Fail the gate when flaky tests are found. Requires `repeat`. */
  strictFlake?: boolean;
  /** Write a scenario ledger (JSON + Markdown) for the E2E run. */
  ledger?: string;
  /**
   * Stop-hook mode: read the Claude Code payload from stdin, block with exit
   * 2 instead of 1, cache by working-tree fingerprint and never trap the turn.
   */
  hook?: boolean;
}

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Set when the process could not start or was killed by the timeout. */
  failure?: { kind: "missing" | "timeout"; message: string };
}

export type Executor = (
  cmd: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
) => ExecResult;

export interface GateDeps {
  cwd?: string;
  exec?: Executor;
  out?: (line: string) => void;
  err?: (line: string) => void;
  /** Overrides stdin in tests — reading fd 0 would block the runner. */
  hookPayload?: HookPayload;
}

// ─── Check registry ──────────────────────────────────────────────────────

/** Execution order is cheap-first and stable; docs quote it verbatim. */
export const DEFAULT_CHECKS: CheckName[] = [
  "validate",
  "lint",
  "typecheck",
  "test",
  "flake",
  "e2e",
];

/**
 * Valid names that are not run by default: their thresholds are project
 * specific, so they join the gate only when asked for explicitly.
 */
export const OPTIONAL_CHECKS: CheckName[] = ["coverage", "audit", "removal"];

export const ALL_CHECKS: CheckName[] = [...DEFAULT_CHECKS, ...OPTIONAL_CHECKS];

/**
 * Checks that read a change's artifacts; the rest run on the tree alone.
 * `flake` and `audit` take an optional change name, so they work without one.
 */
const CHECK_NEEDS_CHANGE = new Set<CheckName>([
  "validate",
  "e2e",
  "coverage",
  "removal",
]);

const TIMEOUTS: Record<CheckName, number> = {
  validate: 60_000,
  lint: 120_000,
  typecheck: 180_000,
  test: 300_000,
  flake: 60_000,
  e2e: 600_000,
  coverage: 60_000,
  audit: 120_000,
  removal: 30_000,
};

/** Config files whose loosening turns a check green without improving code. */
const CHECK_CONFIG_PATTERNS = [
  /(^|\/)eslint\.config\.[cm]?[jt]s$/,
  /(^|\/)\.eslintrc(\.[a-z]+)?$/,
  /(^|\/)\.eslintignore$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /(^|\/)playwright\.config\.[cm]?[jt]s$/,
  /(^|\/)playwright\.api\.config\.[cm]?[jt]s$/,
  /(^|\/)vitest\.config\.[cm]?[jt]s$/,
];

// ─── Pure helpers (unit-tested) ──────────────────────────────────────────

export function isCheckName(value: string): value is CheckName {
  return (ALL_CHECKS as string[]).includes(value);
}

/**
 * Resolve the selected check list. Unknown names are a caller error, not a
 * gate failure — they exit 2 so the operator fixes the invocation.
 */
export function selectChecks(
  only?: string,
  skip?: string,
  opts?: { requireMapped?: boolean },
): { checks: CheckName[] } | { error: string } {
  const parse = (raw: string) =>
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  let base = [...DEFAULT_CHECKS];
  if (only !== undefined) {
    const names = parse(only);
    if (names.length === 0) {
      return { error: "--only requires at least one check name" };
    }
    const unknown = names.filter((n) => !isCheckName(n));
    if (unknown.length > 0) {
      return {
        error: `unknown check name(s): ${unknown.join(", ")}. Valid: ${ALL_CHECKS.join(", ")}`,
      };
    }
    base = names as CheckName[];
  }

  if (skip !== undefined) {
    const names = parse(skip);
    const unknown = names.filter((n) => !isCheckName(n));
    if (unknown.length > 0) {
      return {
        error: `unknown check name(s): ${unknown.join(", ")}. Valid: ${ALL_CHECKS.join(", ")}`,
      };
    }
    base = base.filter((n) => !(names as CheckName[]).includes(n));
  }

  if (base.length === 0) {
    return { error: "no checks left to run after --only/--skip" };
  }
  if (opts?.requireMapped && !base.includes("coverage")) {
    return {
      error: "--require-mapped requires the coverage check (use --only coverage, or keep coverage in the set)",
    };
  }
  return { checks: base };
}

/** Any `error` makes the whole run undecidable, even if everything else passed. */
export function computeVerdict(checks: CheckResult[]): Verdict {
  if (checks.some((c) => c.status === "error")) return "inconclusive";
  if (checks.some((c) => c.status === "fail")) return "fail";
  return "pass";
}

export function exitCodeForVerdict(verdict: Verdict): 0 | 1 | 2 {
  if (verdict === "pass") return 0;
  if (verdict === "fail") return 1;
  return 2;
}

export function summarize(checks: CheckResult[]): Record<CheckStatus, number> {
  const totals: Record<CheckStatus, number> = {
    pass: 0,
    fail: 0,
    skipped: 0,
    error: 0,
  };
  for (const c of checks) totals[c.status]++;
  return totals;
}

export function isCheckConfigFile(path: string): boolean {
  return CHECK_CONFIG_PATTERNS.some((re) => re.test(path));
}

/** First non-empty stderr line — enough to locate the problem, short enough for a summary. */
export function firstReasonLine(stderr: string): string {
  const line = stderr
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  return line ?? "";
}

// ─── Command resolution ──────────────────────────────────────────────────

function readScripts(projectRoot: string): Record<string, string> {
  const pkgPath = join(projectRoot, "package.json");
  if (!existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
      scripts?: Record<string, string>;
    };
    return pkg.scripts ?? {};
  } catch {
    return {};
  }
}

/** The CLI entry this package ships, used for self-invoked checks. */
function ownCliEntry(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "index.js");
}

function collectSpecFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectSpecFiles(full, out);
    else if (entry.endsWith(".spec.ts")) out.push(full);
  }
  return out;
}

function collectDeltaSpecFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectDeltaSpecFiles(full, out);
    else if (entry === "spec.md") out.push(full);
  }
  return out;
}

/** The project's Playwright config, or null when E2E is not set up here. */
export function findPlaywrightConfig(projectRoot: string): string | null {
  for (const name of ["playwright.config.ts", "playwright.config.js", "playwright.config.mts", "playwright.config.cjs"]) {
    if (existsSync(join(projectRoot, name))) return join(projectRoot, name);
  }
  return null;
}

export function countScenarios(changeDir: string): number {
  const specsDir = join(changeDir, "specs");
  let count = 0;
  for (const file of collectDeltaSpecFiles(specsDir)) {
    const content = readFileSync(file, "utf-8");
    count += (content.match(/^#### Scenario:/gm) ?? []).length;
  }
  return count;
}

// ─── Executor ────────────────────────────────────────────────────────────

export const defaultExecutor: Executor = (cmd, args, opts) => {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd,
    timeout: opts.timeoutMs,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    // spawnSync replaces the whole environment when `env` is given.
    ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
  });
  if (res.error) {
    const err = res.error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      return {
        exitCode: null,
        stdout: "",
        stderr: "",
        failure: { kind: "missing", message: `command not found: ${cmd}` },
      };
    }
    return {
      exitCode: null,
      stdout: "",
      stderr: "",
      failure: {
        kind: "timeout",
        message: `timed out after ${Math.round(opts.timeoutMs / 1000)}s`,
      },
    };
  }
  return {
    exitCode: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
};

// ─── Gate ────────────────────────────────────────────────────────────────

interface Plan {
  cmd: string;
  args: string[];
  /**
   * Additional commands that must also pass for this check to pass. The
   * validate check uses it to cover the main specs the delta touches; those
   * are validated without --strict so legacy length warnings stay advisory.
   */
  followups?: Array<{ cmd: string; args: string[] }>;
  /** Reason recorded when the check cannot run here. */
  skip?: string;
}

/** Capabilities this change touches that already have a main spec. */
export function touchedMainSpecs(cwd: string, change: string): string[] {
  const deltaSpecs = join(cwd, "openspec", "changes", change, "specs");
  const caps: string[] = [];
  for (const file of collectDeltaSpecFiles(deltaSpecs)) {
    const cap = relative(deltaSpecs, dirname(file)).replaceAll("\\", "/");
    if (existsSync(join(cwd, "openspec", "specs", cap, "spec.md"))) caps.push(cap);
  }
  return caps;
}

function planFor(
  name: Exclude<CheckName, "e2e" | "removal">,
  ctx: {
    projectRoot: string;
    change: string;
    scripts: Record<string, string>;
    coverageMin?: string;
    requireMapped?: boolean;
  },
): Plan {
  const { projectRoot, change, scripts, coverageMin, requireMapped } = ctx;
  const node = process.execPath;
  const cli = ownCliEntry();

  switch (name) {
    case "validate":
      return {
        cmd: "openspec",
        args: ["validate", change, "--strict"],
        followups: touchedMainSpecs(projectRoot, change).map((cap) => ({
          cmd: "openspec",
          args: ["validate", cap, "--type", "spec"],
        })),
      };
    case "lint": {
      if (!scripts.lint) return { cmd: "", args: [], skip: "no `lint` script in package.json" };
      return { cmd: "npm", args: ["run", "lint"] };
    }
    case "typecheck": {
      if (!scripts.typecheck)
        return { cmd: "", args: [], skip: "no `typecheck` script in package.json" };
      return { cmd: "npm", args: ["run", "typecheck"] };
    }
    case "test": {
      const script = scripts["test:run"] ? "test:run" : scripts.test ? "test" : null;
      if (!script) return { cmd: "", args: [], skip: "no `test` or `test:run` script in package.json" };
      return { cmd: "npm", args: ["run", script] };
    }
    case "flake":
      return {
        cmd: node,
        args: [cli, "flake", ...(change ? [change] : []), "--gate", "HIGH"],
      };
    case "coverage": {
      if (!shouldRunCoverage(coverageMin, requireMapped))
        return { cmd: "", args: [], skip: "no --coverage-min threshold given" };
      return {
        cmd: node,
        args: [cli, ...coverageArgs(change, coverageMin, requireMapped)],
      };
    }
    case "audit":
      return { cmd: node, args: [cli, "audit", "--gate"] };
  }
}


function runOne(
  name: CheckName,
  plan: Plan,
  deps: Required<Pick<GateDeps, "cwd" | "exec">>,
): CheckResult {
  const started = Date.now();
  if (plan.skip) {
    return { name, status: "skipped", exitCode: null, durationMs: 0, reason: plan.skip };
  }
  const res = deps.exec(plan.cmd, plan.args, {
    cwd: deps.cwd,
    timeoutMs: TIMEOUTS[name],
  });
  const durationMs = Date.now() - started;
  if (res.failure) {
    return { name, status: "error", exitCode: null, durationMs, reason: res.failure.message };
  }
  if (res.exitCode === 0) {
    for (const step of plan.followups ?? []) {
      const next = deps.exec(step.cmd, step.args, {
        cwd: deps.cwd,
        timeoutMs: TIMEOUTS[name],
      });
      if (next.failure) {
        return {
          name,
          status: "error",
          exitCode: null,
          durationMs: Date.now() - started,
          reason: next.failure.message,
        };
      }
      if (next.exitCode !== 0) {
        return {
          name,
          status: "fail",
          exitCode: next.exitCode,
          durationMs: Date.now() - started,
          reason:
            firstReasonLine(next.stderr) ||
            `${step.args.slice(1).join(" ")} exited with ${next.exitCode}`,
        };
      }
    }
    return { name, status: "pass", exitCode: 0, durationMs };
  }
  const reason = firstReasonLine(res.stderr) || `exit code ${res.exitCode}`;
  return { name, status: "fail", exitCode: res.exitCode, durationMs, reason };
}

// ─── E2E rerun (runtime flake evidence) ──────────────────────────────────

function readLastFailedIds(file: string): string[] | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as { failedTests?: unknown };
    if (!Array.isArray(parsed.failedTests)) return null;
    return parsed.failedTests.filter((id): id is string => typeof id === "string");
  } catch {
    return null;
  }
}

function createFlakeRunDir(cwd: string): string {
  const base = isPathIgnored(cwd, "tmp") ? join(cwd, "tmp") : tmpdir();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, `gate-flake-${process.pid}-${Date.now()}-`));
}

interface E2eRunResult {
  result: CheckResult;
  flaky?: FlakyEntry[];
  failureCauses?: FailureCauseEntry[];
  runDir?: string;
  firstReport?: PlaywrightReportSummary;
  firstReportError?: string;
  retryReport?: PlaywrightReportSummary;
  retryReportError?: string;
}

function readLedgerReport(file: string): {
  report?: PlaywrightReportSummary;
  error?: string;
} {
  const raw = readReportFile(file);
  if (typeof raw !== "string") return { error: raw.error };
  const summary = parsePlaywrightReport(raw);
  if ("error" in summary) return { error: summary.error };
  return { report: summary };
}

/**
 * Run E2E once; on failure, rerun only the failed tests to separate flaky
 * tests from real failures. Always returns the first-run verdict when the
 * rerun cannot produce usable evidence, so a red never turns into a pass.
 */
function runE2eWithRepeat(
  plan: Plan,
  repeatCount: number,
  strictFlake: boolean,
  deps: Required<Pick<GateDeps, "cwd" | "exec">>,
  runDirOverride?: string,
  ledger = false,
): E2eRunResult {
  const started = Date.now();
  if (plan.skip) {
    return {
      result: { name: "e2e", status: "skipped", exitCode: null, durationMs: 0, reason: plan.skip },
    };
  }

  // The run directory is only the evidence store: a failure here is an
  // environment error, not a verdict on the code under test.
  let runDir: string;
  let firstDir: string;
  let retryDir: string;
  try {
    runDir = runDirOverride ?? createFlakeRunDir(deps.cwd);
    firstDir = join(runDir, "first");
    retryDir = join(runDir, "retry");
    mkdirSync(firstDir, { recursive: true });
    mkdirSync(retryDir, { recursive: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      result: {
        name: "e2e",
        status: "error",
        exitCode: null,
        durationMs: Date.now() - started,
        reason: `cannot create flake run directory: ${message}`,
      },
    };
  }

  const firstReportFile = join(firstDir, "report.json");
  const firstArgs = [...plan.args];
  if (repeatCount > 0) firstArgs.push("--output", firstDir); // ledger-only keeps artifacts
  if (ledger) firstArgs.push("--add-reporter=json");
  const first = deps.exec(plan.cmd, firstArgs, {
    cwd: deps.cwd,
    timeoutMs: TIMEOUTS.e2e,
    ...(ledger ? { env: { PLAYWRIGHT_JSON_OUTPUT_FILE: firstReportFile } } : {}),
  });
  const firstLedger = ledger ? readLedgerReport(firstReportFile) : {};
  const firstFields = {
    firstReport: firstLedger.report,
    firstReportError: firstLedger.error,
  };
  if (first.failure) {
    return {
      result: {
        name: "e2e",
        status: "error",
        exitCode: null,
        durationMs: Date.now() - started,
        reason: first.failure.message,
      },
      runDir,
      ...firstFields,
    };
  }
  if (first.exitCode === 0) {
    return {
      result: { name: "e2e", status: "pass", exitCode: 0, durationMs: Date.now() - started },
      runDir,
      ...firstFields,
    };
  }
  if (repeatCount === 0) {
    return {
      result: {
        name: "e2e",
        status: "fail",
        exitCode: first.exitCode,
        durationMs: Date.now() - started,
        reason: firstReasonLine(first.stderr) || `exit code ${first.exitCode}`,
      },
      runDir,
      ...firstFields,
    };
  }

  const unavailable = (
    why: string,
    retryReport?: PlaywrightReportSummary,
  ): E2eRunResult => ({
    result: {
      name: "e2e",
      status: "fail",
      exitCode: first.exitCode,
      durationMs: Date.now() - started,
      reason: `E2E failed; flake evidence unavailable (${why})`,
    },
    runDir,
    ...firstFields,
    ...(retryReport ? { retryReport } : {}),
    retryReportError: why,
  });

  const lastRunFile = join(firstDir, ".last-run.json");
  const failedIds = readLastFailedIds(lastRunFile);
  if (!failedIds || failedIds.length === 0) return unavailable("no failed-test list");

  const retryInput = join(retryDir, "last-run-input.json");
  try {
    copyFileSync(lastRunFile, retryInput);
  } catch (err) {
    // First run already failed; losing the retry input only costs the
    // flake classification, so keep the red and say why it is unavailable.
    const message = err instanceof Error ? err.message : String(err);
    return unavailable(`cannot prepare retry input: ${message}`);
  }
  const reportFile = join(retryDir, "report.json");
  const retryArgs = [
    ...plan.args,
    "--last-failed",
    "--last-failed-file",
    retryInput,
    "--retries",
    String(repeatCount),
    "--reporter=json",
    "--trace=on",
    "--output",
    retryDir,
  ];
  const retry = deps.exec(plan.cmd, retryArgs, {
    cwd: deps.cwd,
    timeoutMs: TIMEOUTS.e2e,
    env: { PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile },
  });
  if (retry.failure) {
    return {
      result: {
        name: "e2e",
        status: "error",
        exitCode: null,
        durationMs: Date.now() - started,
        reason: retry.failure.message,
      },
      runDir,
      ...firstFields,
      retryReportError: `rerun did not run: ${retry.failure.message}`,
    };
  }

  const raw = readReportFile(reportFile);
  if (typeof raw !== "string") return unavailable(raw.error);
  const summary = parsePlaywrightReport(raw);
  if ("error" in summary) return unavailable(summary.error);
  if (summary.fatalErrors > 0) {
    return unavailable(`${summary.fatalErrors} fatal error(s) in rerun`, summary);
  }
  if (summary.total === 0) {
    return unavailable("rerun executed no tests", summary);
  }
  if (summary.total < failedIds.length) {
    return unavailable(
      `rerun covered ${summary.total} of ${failedIds.length} failed test(s)`,
      summary,
    );
  }

  const flaky = summary.flaky.length > 0 ? summary.flaky : undefined;
  if (summary.realFailures.length > 0) {
    return {
      result: {
        name: "e2e",
        status: "fail",
        exitCode: retry.exitCode ?? 1,
        durationMs: Date.now() - started,
        reason: `${summary.realFailures.length} real failure(s) after rerun, ${summary.flaky.length} flaky`,
      },
      flaky,
      failureCauses:
        summary.failureCauses.length > 0 ? summary.failureCauses : undefined,
      runDir,
      ...firstFields,
      retryReport: summary,
    };
  }

  return {
    result: {
      name: "e2e",
      status: strictFlake ? "fail" : "pass",
      exitCode: strictFlake ? 1 : 0,
      durationMs: Date.now() - started,
      reason: `${summary.flaky.length} flaky test(s)${strictFlake ? " (--strict-flake)" : ""}`,
    },
    flaky,
    failureCauses:
      summary.failureCauses.length > 0 ? summary.failureCauses : undefined,
    runDir,
    ...firstFields,
    retryReport: summary,
  };
}

/** One `e2e` check result assembled from its applicable suites. */
interface SuiteRunPart {
  label: string;
  suite: LedgerSuite;
  result: CheckResult;
  flaky?: FlakyEntry[];
  failureCauses?: FailureCauseEntry[];
  runDir?: string;
  firstReport?: PlaywrightReportSummary;
  firstReportError?: string;
  retryReport?: PlaywrightReportSummary;
  retryReportError?: string;
}

function combineE2eParts(
  parts: SuiteRunPart[],
  parentRunDir?: string,
): { result: CheckResult; flaky?: FlakyEntry[]; failureCauses?: FailureCauseEntry[]; runDir?: string } {
  if (parts.length === 1) {
    return {
      result: parts[0].result,
      flaky: parts[0].flaky,
      failureCauses: parts[0].failureCauses,
      runDir: parts[0].runDir ?? parentRunDir,
    };
  }
  const failed = parts.filter((part) => part.result.status === "fail");
  const errored = parts.filter((part) => part.result.status === "error");
  const status: CheckStatus =
    failed.length > 0 ? "fail" : errored.length > 0 ? "error" : "pass";
  const detail = parts
    .map(
      (part) =>
        `${part.label}: ${part.result.status}${
          part.result.reason ? ` (${part.result.reason})` : ""
        }`,
    )
    .join("; ");
  const flaky = parts.flatMap((part) => part.flaky ?? []);
  const failureCauses = parts.flatMap((part) => part.failureCauses ?? []);
  return {
    result: {
      name: "e2e",
      status,
      exitCode:
        status === "fail"
          ? failed[0].result.exitCode ?? 1
          : status === "error"
            ? null
            : 0,
      durationMs: parts.reduce((sum, part) => sum + part.result.durationMs, 0),
      reason: status === "pass" ? `${parts.length} suites passed` : detail,
    },
    flaky: flaky.length > 0 ? flaky : undefined,
    failureCauses: failureCauses.length > 0 ? failureCauses : undefined,
    runDir: parentRunDir,
  };
}

function toLedgerRuns(parts: SuiteRunPart[]): LedgerRunInput[] {
  return parts.map((part) => ({
    suite: part.suite,
    first: part.firstReport,
    firstError: part.firstReportError,
    retry: part.retryReport,
    retryError: part.retryReportError,
  }));
}

function runE2eSuites(
  planSet: E2ePlanSet,
  repeatCount: number,
  strictFlake: boolean,
  deps: Required<Pick<GateDeps, "cwd" | "exec">>,
  deadlineAt: number | null = null,
  ledger = false,
): {
  result: CheckResult;
  flaky?: FlakyEntry[];
  failureCauses?: FailureCauseEntry[];
  runDir?: string;
  deadlineReached?: boolean;
  runs?: LedgerRunInput[];
} {
  if (planSet.error) {
    return {
      result: {
        name: "e2e",
        status: "error",
        exitCode: null,
        durationMs: 0,
        reason: planSet.error,
      },
    };
  }
  if (planSet.suites.length === 0) {
    return {
      result: {
        name: "e2e",
        status: "skipped",
        exitCode: null,
        durationMs: 0,
        reason: planSet.skip ?? "no test suite for this change",
      },
    };
  }

  const multi = planSet.suites.length > 1;
  let parentDir: string | undefined;
  const suiteRunDirs = new Map<string, string>();
  if (multi && (repeatCount > 0 || ledger)) {
    try {
      parentDir = createFlakeRunDir(deps.cwd);
      for (const suite of planSet.suites) {
        const suiteRunDir = join(parentDir, suite.id);
        mkdirSync(suiteRunDir, { recursive: true });
        suiteRunDirs.set(suite.id, suiteRunDir);
      }
    } catch (err) {
      return {
        result: {
          name: "e2e",
          status: "error",
          exitCode: null,
          durationMs: 0,
          reason: `cannot create flake run directory: ${
            err instanceof Error ? err.message : String(err)
          }`,
        },
      };
    }
  }

  const parts: SuiteRunPart[] = [];
  for (const suite of planSet.suites) {
    if (deadlineAt !== null && Date.now() > deadlineAt) {
      return {
        deadlineReached: true,
        result: {
          name: "e2e",
          status: "skipped",
          exitCode: null,
          durationMs: 0,
          reason: "hook deadline reached",
        },
        runDir: parentDir,
        runs: toLedgerRuns(parts),
      };
    }
    if (repeatCount > 0 || ledger) {
      const suiteRunDir = suiteRunDirs.get(suite.id);
      const repeated = runE2eWithRepeat(
        suite.plan,
        repeatCount,
        strictFlake,
        deps,
        suiteRunDir,
        ledger,
      );
      // A ledger-only run has no repeat artifacts to keep; the report is in memory.
      if (ledger && repeatCount === 0 && repeated.runDir) {
        rmSync(repeated.runDir, { recursive: true, force: true });
      }
      parts.push({
        label: suite.label,
        suite: suite.id,
        result: { ...repeated.result, name: "e2e" },
        flaky: repeated.flaky,
        failureCauses: repeated.failureCauses,
        runDir: repeatCount === 0 ? undefined : repeated.runDir,
        firstReport: repeated.firstReport,
        firstReportError: repeated.firstReportError,
        retryReport: repeated.retryReport,
        retryReportError: repeated.retryReportError,
      });
      continue;
    }
    const result = runOne("e2e", suite.plan, deps);
    parts.push({
      label: suite.label,
      suite: suite.id,
      result: {
        ...result,
        name: "e2e",
        reason:
          multi && result.reason ? `${suite.label}: ${result.reason}` : result.reason,
      },
    });
  }
  const combined = combineE2eParts(parts, parentDir);
  return { ...combined, runs: toLedgerRuns(parts) };
}

// `none`/`multiple` mean "no unique target right now" — the Stop hook can skip
// change-scoped checks. `environment` means the resolver itself is broken.
type ChangeResolution =
  | { change: string }
  | { error: string; kind: "none" | "multiple" | "environment" };

function resolveChange(
  exec: Executor,
  cwd: string,
  requested?: string,
): ChangeResolution {
  if (requested) return { change: requested };
  let res = exec("openspec", ["list", "--json"], { cwd, timeoutMs: 30_000 });
  if (res.failure?.kind === "missing") {
    res = exec("npx", ["openspec", "list", "--json"], { cwd, timeoutMs: 60_000 });
  }
  if (res.failure) return { error: res.failure.message, kind: "environment" };
  try {
    const parsed = JSON.parse(res.stdout) as {
      root?: unknown;
      changes?: Array<{ name: string }>;
    };
    if (!parsed.root) {
      return { error: "not an OpenSpec project (no openspec/ root)", kind: "environment" };
    }
    const names = (parsed.changes ?? []).map((c) => c.name);
    if (names.length === 1) return { change: names[0] };
    if (names.length === 0) {
      return { error: "no active change; pass a change name", kind: "none" };
    }
    return {
      error: `multiple active changes (${names.join(", ")}); pass one explicitly`,
      kind: "multiple",
    };
  } catch {
    return {
      error: "could not parse `openspec list --json` output",
      kind: "environment",
    };
  }
}

// `openspec/` is usually gitignored, so creating or deleting a change does not
// move the git fingerprint. Mixing the change scope into the cache entry stops
// a pass computed while change-scoped checks were skipped (or for another
// change) from being replayed for a change the gate never assessed.
function hookChangeKey(
  exec: Executor,
  cwd: string,
  requested: string | undefined,
  needsChange: boolean,
  ledgerChange: string | null,
): string | null {
  if (ledgerChange !== null) return `change:${ledgerChange}`;
  if (!needsChange) return "no-change-scope";
  const resolved = resolveChange(exec, cwd, requested);
  if ("error" in resolved) {
    return resolved.kind === "environment" ? null : `unresolved:${resolved.error}`;
  }
  return `change:${resolved.change}`;
}

// Same key the read side computes, derived from what this run already resolved.
function resolvedChangeKey(
  change: string,
  changeSkipReason: string | null,
  needsChange: boolean,
  ledgerChange: string | null,
): string {
  if (ledgerChange !== null) return `change:${ledgerChange}`;
  if (!needsChange) return "no-change-scope";
  if (changeSkipReason !== null) return `unresolved:${changeSkipReason}`;
  return `change:${change}`;
}

function renderHuman(report: GateReport, out: (line: string) => void): void {
  out("");
  out(`  OpenSpec Playwright gate — ${report.change ?? "(no change)"}`);
  out("");
  for (const c of report.checks) {
    const glyph =
      c.status === "pass"
        ? "✓"
        : c.status === "fail"
          ? "✗"
          : c.status === "skipped"
            ? "–"
            : "!";
    const ms = c.durationMs > 0 ? ` (${(c.durationMs / 1000).toFixed(1)}s)` : "";
    out(`  ${glyph} ${c.name.padEnd(9)} ${c.status}${ms}${c.reason ? ` — ${c.reason}` : ""}`);
  }
  out("");
  if (report.flaky && report.flaky.length > 0) {
    out("  Flaky E2E tests (failed on the first run, passed on rerun):");
    for (const f of report.flaky) {
      const label = f.title && f.title !== f.file ? `${f.title} — ${f.file}` : f.file;
      // Expected failures keep their existing flaky classification but are
      // not recoveries, so they carry neither a cause nor this label.
      const recovered = f.failed === 0 || f.cause !== undefined;
      const recovery = recovered ? "; recovered on rerun; cause unproven" : "";
      out(
        `    ${label} (${f.passed} pass / ${f.failed} fail${recovery})${f.trace ? `; trace: ${f.trace}` : ""}`,
      );
    }
    out("");
  }
  if (report.failureCauses && report.failureCauses.length > 0) {
    out("  Failure attribution (suspected):");
    for (const f of report.failureCauses) {
      const label = f.title && f.title !== f.file ? `${f.title} — ${f.file}` : f.file;
      out(`    ${label} — ${f.cause} — ${f.evidence}`);
      out(`      advice: ${f.advice}`);
    }
    out("");
  }
  if (report.flakeRunDir) {
    out(`  Flake evidence: ${report.flakeRunDir}`);
    out("");
  }
  if (report.flags.length > 0) {
    out("  Review these before trusting a green gate:");
    for (const f of report.flags) {
      out(`    ${f.path}${f.reason ? `  — ${f.reason}` : `  +${f.added}/-${f.removed}`}`);
    }
    out("");
  }
  const t = report.totals;
  out(
    `  ${t.pass} passed, ${t.fail} failed, ${t.skipped} skipped, ${t.error} undecidable`,
  );
  out(`  Verdict: ${report.verdict.toUpperCase()}`);
  out("");
}

// ─── Stop-hook mode ──────────────────────────────────────────────────────

export interface HookPayload {
  /** True when this stop is already the result of a previous block. */
  stop_hook_active?: boolean;
}

/** Claude Code writes the event payload to stdin; absent stdin means none. */
export function readHookPayload(): HookPayload {
  if (process.stdin.isTTY) return {};
  try {
    const raw = readFileSync(0, "utf-8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as HookPayload)
      : {};
  } catch {
    // No payload (or not JSON) is normal for a hand-run `gate --hook`.
    return {};
  }
}

// ─── Entry point ─────────────────────────────────────────────────────────

/**
 * Run the gate and return the process exit code. Pure wiring lives in the
 * helpers above so the behaviour can be unit-tested without spawning.
 */
export async function gate(
  changeName?: string,
  options: GateOptions = {},
  deps: GateDeps = {},
): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const exec: Executor = deps.exec ?? defaultExecutor;
  const hookMode = options.hook === true;
  const err = deps.err ?? ((line: string) => console.error(line));
  // In hook mode nothing may reach stdout, and every message goes to stderr so
  // Claude Code feeds it back to the model on exit 2.
  const out = hookMode
    ? err
    : (deps.out ?? ((line: string) => console.log(line)));
  const asJson = !hookMode && options.json === true;

  // Read-only commands report an invalid shape instead of scanning it as some
  // other target. Exit 2 = cannot decide, matching the gate's environment
  // split (fix the project, not the code). The Stop-hook escape below runs
  // first: an unfixable shape must not block every stop attempt.
  let hookFingerprint: string | null = null;

  if (hookMode) {
    if (rejectHookRequireMapped(hookMode, options.requireMapped, err)) return 2;
  }

  // Runs before the Stop-hook escapes so `--hook --ledger` exits 2, not cached.
  const selected = selectChecks(options.only, options.skip, options);
  if ("error" in selected) {
    err(`  gate: ${selected.error}`);
    return 2;
  }

  const ledgerTarget = options.ledger;
  const ledgerOptionError = validateLedgerOption(ledgerTarget, hookMode, selected.checks);
  if (ledgerOptionError) {
    err(`  gate: ${ledgerOptionError}`);
    return 2;
  }
  let ledgerChange: string | null = null;
  if (ledgerTarget !== undefined) {
    const resolved = resolveChange(exec, cwd, changeName);
    if ("error" in resolved) {
      err(`  gate: ${resolved.error}`);
      return 2;
    }
    ledgerChange = resolved.change;
  }

  if (hookMode) {
    const payload = deps.hookPayload ?? readHookPayload();
    if (payload.stop_hook_active) {
      out("  gate(hook): already blocked once this turn — letting it stop");
      return 0;
    }
  }

  const shape = diagnoseProjectShape(cwd);
  if (shape.invalid) {
    err(`  gate: ${shape.invalid.message}`);
    return 2;
  }

  const needsChange = selected.checks.some((name) => CHECK_NEEDS_CHANGE.has(name));

  if (hookMode) {
    hookFingerprint = worktreeFingerprint(exec, cwd);
    const cached = readHookCache(cwd);
    if (cached && cached.fingerprint === hookFingerprint) {
      const key = hookChangeKey(exec, cwd, changeName, needsChange, ledgerChange);
      if (key !== null && key === cached.changeKey) {
        if (cached.verdict === "pass") return 0;
        out(`  gate(hook): ${cached.verdict} (cached — working tree unchanged)`);
        return 2;
      }
    }
  }

  const repeatRaw = options.repeat;
  const repeatCount = repeatRaw === undefined ? 0 : Number(repeatRaw);
  if (
    repeatRaw !== undefined &&
    (!Number.isInteger(repeatCount) || repeatCount <= 0)
  ) {
    err("  gate: --repeat requires a positive integer");
    return 2;
  }
  if (options.strictFlake === true && repeatRaw === undefined) {
    err("  gate: --strict-flake requires --repeat <n>");
    return 2;
  }
  if (hookMode && repeatCount > 0) {
    // The hook's 890s deadline cannot cover a first E2E run plus a rerun
    // (2 × 600s), and the Stop hook never passes --repeat by design.
    err("  gate: --repeat is not supported with --hook");
    return 2;
  }

  // Only some checks read a change. Resolving one unconditionally made a
  // `--only lint,typecheck,test` run fail with "multiple active changes" the
  // moment a repo had two changes open at once.
  let change = ledgerChange ?? "";
  let changeSkipReason: string | null = null;
  if (needsChange && ledgerChange === null) {
    const resolved = resolveChange(exec, cwd, changeName);
    if ("error" in resolved) {
      if (hookMode && resolved.kind !== "environment") {
        changeSkipReason = resolved.error;
      } else {
        err(`  gate: ${resolved.error}`);
        return 2;
      }
    } else {
      change = resolved.change;
    }
  }

  // A change that removes requirements gets the removal closure unless the
  // caller chose the check list explicitly. `--skip removal` must win too:
  // insertion after selection would otherwise re-add a skipped check.
  const skipList = (options.skip ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    options.only === undefined &&
    !skipList.includes("removal") &&
    change.length > 0 &&
    shouldRunRemoval(cwd, change)
  ) {
    const validateIdx = selected.checks.indexOf("validate");
    selected.checks.splice(validateIdx >= 0 ? validateIdx + 1 : 0, 0, "removal");
  }

  const scripts = readScripts(cwd);
  const companion = hasApiCompanion(cwd);
  const results: CheckResult[] = [];
  let flakyEntries: FlakyEntry[] = [];
  let failureCauseEntries: FailureCauseEntry[] = [];
  let flakeRunDir: string | undefined;
  let ledgerRuns: LedgerRunInput[] | undefined;

  // The hook's own timeout is a safety valve: a gate that never returns would
  // make the turn impossible to end, which is worse than skipping a check.
  const deadlineAt = hookMode
    ? Date.now() + (selected.checks.includes("e2e") ? 890_000 : 295_000)
    : null;

  for (const name of selected.checks) {
    if (deadlineAt !== null && Date.now() > deadlineAt) {
      out("  gate(hook): deadline reached — not blocking the turn");
      return 0;
    }
    if (changeSkipReason !== null && CHECK_NEEDS_CHANGE.has(name)) {
      const skipped: CheckResult = {
        name,
        status: "skipped",
        exitCode: null,
        durationMs: 0,
        reason: `change unresolved: ${changeSkipReason}`,
      };
      results.push(skipped);
      if (!asJson) out(`  gate: ${name} → skipped`);
      continue;
    }
    let result: CheckResult;
    if (name === "e2e") {
      const ran = runE2eSuites(
        planE2eSuites(cwd, change, findPlaywrightConfig(cwd)),
        repeatCount,
        options.strictFlake === true,
        { cwd, exec },
        deadlineAt,
        ledgerTarget !== undefined,
      );
      if (ran.deadlineReached) {
        out("  gate(hook): deadline reached — not blocking the turn");
        return 0;
      }
      result = ran.result;
      flakyEntries = ran.flaky ?? [];
      failureCauseEntries = ran.failureCauses ?? [];
      // Ledger-only runs must not add a flake artifact path the report never had.
      flakeRunDir = repeatCount > 0 ? ran.runDir : undefined;
      ledgerRuns = ran.runs;
    } else if (name === "removal") {
      result = removalCheckResult(change, runRemovalCheck({ projectRoot: cwd, change }), err, asJson);
    } else {
      const plan = planFor(name, {
        projectRoot: cwd,
        change,
        scripts,
        coverageMin: options.coverageMin,
        requireMapped: options.requireMapped,
      });
      result = runOne(name, plan, { cwd, exec });
    }
    results.push(result);

    if (!asJson) out(`  gate: ${name} → ${result.status}`);

    if (result.status === "fail" && !options.keepGoing) break;
    if (result.status === "error" && !options.keepGoing) break;
  }

  // False-green guards. Both are deterministic; neither consults a model.
  // The "scenarios but no tests" rule only applies where E2E is actually set
  // up — otherwise a backend-only project would be permanently red. With no
  // resolved change there is no delta spec to compare against; the e2e result
  // stays skipped with its "change unresolved" reason.
  if (selected.checks.includes("e2e") && change.length > 0) {
    const changeDir = join(cwd, "openspec", "changes", change);
    const scenarios = existsSync(changeDir) ? countScenarios(changeDir) : 0;
    const suiteDirs = companion
      ? [
          join(cwd, WEB_SUITE_ROOT, "changes", change),
          join(cwd, API_SUITE_ROOT, "changes", change),
        ]
      : [join(cwd, WEB_SUITE_ROOT, "changes", change)];
    const specFiles = suiteDirs.flatMap((dir) => collectSpecFiles(dir));
    const e2eIndex = results.findIndex((r) => r.name === "e2e");
    const hasE2eConfig =
      Boolean(findPlaywrightConfig(cwd)) ||
      (companion && existsSync(join(cwd, API_SUITE_CONFIG)));
    if (e2eIndex >= 0 && hasE2eConfig) {
      const current = results[e2eIndex];
      if (current.status !== "error") {
        if (
          scenarios > 0 &&
          (specFiles.length === 0 || current.status === "skipped")
        ) {
          const dirs = suiteDirs
            .map((dir) => relative(cwd, dir).split("\\").join("/"))
            .join(" or ");
          results[e2eIndex] = {
            ...current,
            status: "fail",
            reason:
              specFiles.length === 0
                ? `delta spec has ${scenarios} scenario(s) but no test files in ${dirs}`
                : `delta spec has ${scenarios} scenario(s) but no E2E suite ran`,
          };
        } else if (scenarios === 0 && specFiles.length === 0) {
          results[e2eIndex] = {
            ...current,
            status: "skipped",
            reason: "change has no scenarios",
          };
          // The check never ran for this change — flake evidence from an earlier
          // run would describe a check the report now says was skipped.
          flakyEntries = [];
          failureCauseEntries = [];
          flakeRunDir = undefined;
          ledgerRuns = undefined;
        }
      }
    }
  }

  const changed = collectChangedFiles(exec, cwd);
  const fixmes = collectNewFixmes(exec, cwd, changed);
  if (fixmes.length > 0) {
    const e2eIndex = results.findIndex((r) => r.name === "e2e");
    if (e2eIndex >= 0) {
      results[e2eIndex] = {
        ...results[e2eIndex],
        status: "fail",
        reason: `${fixmes.length} new test.fixme(): ${fixmes.join(", ")}`,
      };
    }
  }

  // A raised test timeout is the same kind of signal as a loosened config: the
  // check turns green without the code getting better.
  const timeoutPaths = companion
    ? [WEB_SUITE_ROOT.split("\\").join("/"), API_SUITE_ROOT.split("\\").join("/")]
    : [WEB_SUITE_ROOT.split("\\").join("/")];
  const timeoutDiff = exec(
    "git",
    ["diff", "-U0", "HEAD", "--", ...timeoutPaths],
    {
      cwd,
      timeoutMs: 30_000,
    },
  );
  const timeoutFlags: GateFlag[] =
    timeoutDiff.exitCode === 0
      ? parseTimeoutIncreases(timeoutDiff.stdout).map((t) => ({
          path: t.file,
          added: 0,
          removed: 0,
          reason: `timeout ${t.from} → ${t.to} at line ${t.line}`,
        }))
      : [];

  const flags: GateFlag[] = [
    ...changed
      .filter((f) => isCheckConfigFile(f.path))
      .map((f) => ({ path: f.path, added: f.added, removed: f.removed })),
    ...timeoutFlags,
  ];

  // Written after verdict adjustments so it describes the same run; never feeds back.
  let ledgerPath: string | undefined;
  if (ledgerTarget !== undefined) {
    const e2e = results.find((result) => result.name === "e2e");
    const written = writeRunLedger({
      cwd,
      change,
      companion,
      target: ledgerTarget,
      runs: ledgerRuns ?? [],
      ...(e2e ? { e2e: { status: e2e.status, reason: e2e.reason } } : {}),
    });
    if ("error" in written) {
      err(`  gate: ledger write failed: ${written.error}`);
      return 2;
    }
    ledgerPath = written.jsonPath;
  }

  const report: GateReport = {
    verdict: computeVerdict(results),
    change: change || null,
    checks: results,
    totals: summarize(results),
    flags,
    ...(flakyEntries.length > 0 ? { flaky: flakyEntries } : {}),
    ...(failureCauseEntries.length > 0
      ? { failureCauses: failureCauseEntries }
      : {}),
    ...(flakeRunDir ? { flakeRunDir } : {}),
    ...(ledgerPath ? { ledgerPath } : {}),
  };

  if (asJson) {
    out(JSON.stringify(report, null, 2));
  } else {
    renderHuman(report, out);
  }

  if (hookMode && hookFingerprint) {
    writeHookCache(cwd, {
      fingerprint: hookFingerprint,
      verdict: report.verdict,
      changeKey: resolvedChangeKey(change, changeSkipReason, needsChange, ledgerChange),
    });
    // Exit 2 is Claude Code's "do not stop, here is why".
    return report.verdict === "pass" ? 0 : 2;
  }

  return exitCodeForVerdict(report.verdict);
}
