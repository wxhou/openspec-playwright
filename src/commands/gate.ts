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
import { createHash } from "crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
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

// ─── Types ───────────────────────────────────────────────────────────────

export type CheckName =
  | "validate"
  | "lint"
  | "typecheck"
  | "test"
  | "flake"
  | "e2e"
  | "coverage"
  | "audit";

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

/** An E2E test that failed on the first run but passed at least once on rerun. */
export interface FlakyEntry {
  title: string;
  file: string;
  /** Passing attempts observed during the rerun. */
  passed: number;
  /** Failing attempts observed during the rerun. */
  failed: number;
  /** Trace of a failed rerun attempt, when one was recorded. */
  trace?: string;
}

export interface GateReport {
  verdict: Verdict;
  change: string | null;
  checks: CheckResult[];
  totals: Record<CheckStatus, number>;
  flags: GateFlag[];
  /** Present only when `--repeat` found flaky tests. */
  flaky?: FlakyEntry[];
  /** Directory holding the first/retry Playwright artifacts, when `--repeat` ran. */
  flakeRunDir?: string;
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
export const OPTIONAL_CHECKS: CheckName[] = ["coverage", "audit"];

export const ALL_CHECKS: CheckName[] = [...DEFAULT_CHECKS, ...OPTIONAL_CHECKS];

/**
 * Checks that read a change's artifacts; the rest run on the tree alone.
 * `flake` and `audit` take an optional change name, so they work without one.
 */
const CHECK_NEEDS_CHANGE = new Set<CheckName>([
  "validate",
  "e2e",
  "coverage",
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
  name: Exclude<CheckName, "e2e">,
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

/** Refuse to pull a multi-megabyte report into memory (see §7 resource bounds). */
const MAX_REPORT_BYTES = 32 * 1024 * 1024;

interface PlaywrightAttachment {
  name?: string;
  path?: string;
}

interface PlaywrightTestResult {
  status?: string;
  attachments?: PlaywrightAttachment[];
}

interface PlaywrightTest {
  expectedStatus?: string;
  results?: PlaywrightTestResult[];
}

interface PlaywrightSpec {
  title?: string;
  file?: string;
  tests?: PlaywrightTest[];
}

interface PlaywrightSuite {
  file?: string;
  specs?: PlaywrightSpec[];
  suites?: PlaywrightSuite[];
}

interface PlaywrightReport {
  suites?: PlaywrightSuite[];
  errors?: unknown[];
}

export interface PlaywrightReportSummary {
  flaky: FlakyEntry[];
  realFailures: string[];
  total: number;
  /** Tests Playwright skipped in this run (conditional skips, did-not-run). */
  skipped: number;
  fatalErrors: number;
}

function traceFromResults(results: PlaywrightTestResult[]): string | undefined {
  let trace: string | undefined;
  for (const result of results) {
    if (result.status === "passed" || result.status === "skipped") continue;
    for (const attachment of result.attachments ?? []) {
      if (attachment.name === "trace" && attachment.path) trace = attachment.path;
    }
  }
  return trace;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate the nested report shape before the typed walk runs. A malformed
 * or version-drifted report must surface as "evidence unavailable", not as
 * a TypeError escaping the gate (design: 不崩溃也不放行).
 */
function malformedReportPart(suites: unknown[]): string | null {
  for (const suite of suites) {
    if (!isRecord(suite)) return "a malformed suite entry";
    if (suite.specs !== undefined && !Array.isArray(suite.specs)) {
      return "malformed suite.specs";
    }
    if (suite.suites !== undefined && !Array.isArray(suite.suites)) {
      return "malformed suite.suites";
    }
    for (const spec of (suite.specs ?? []) as unknown[]) {
      if (!isRecord(spec)) return "a malformed spec entry";
      if (spec.tests !== undefined && !Array.isArray(spec.tests)) {
        return "malformed spec.tests";
      }
      for (const test of (spec.tests ?? []) as unknown[]) {
        if (!isRecord(test)) return "a malformed test entry";
        if (test.results !== undefined && !Array.isArray(test.results)) {
          return "malformed test.results";
        }
        for (const result of (test.results ?? []) as unknown[]) {
          if (!isRecord(result)) return "a malformed result entry";
          if (
            result.attachments !== undefined &&
            !Array.isArray(result.attachments)
          ) {
            return "malformed result.attachments";
          }
        }
      }
    }
    const nested = malformedReportPart((suite.suites ?? []) as unknown[]);
    if (nested !== null) return nested;
  }
  return null;
}

/**
 * Classify a rerun report by attempt records. A rerun is a fresh process, so
 * a recovered test is `expected` when it passes on the first attempt; only
 * `status === "flaky"` would miss it. Any `passed` attempt therefore means
 * flaky, and an all-failure attempt list means a real failure.
 */
export function parsePlaywrightReport(
  raw: string,
): PlaywrightReportSummary | { error: string } {
  let report: PlaywrightReport;
  try {
    report = JSON.parse(raw) as PlaywrightReport;
  } catch {
    return { error: "report is not valid JSON" };
  }
  if (!Array.isArray(report.suites)) return { error: "report has no suites" };
  const malformed = malformedReportPart(report.suites);
  if (malformed !== null) return { error: `report has ${malformed}` };

  const flaky: FlakyEntry[] = [];
  const realFailures: string[] = [];
  let total = 0;
  let skippedTests = 0;

  const walk = (suite: PlaywrightSuite): void => {
    for (const spec of suite.specs ?? []) {
      const file = spec.file ?? suite.file ?? "";
      const title = spec.title ?? "";
      for (const test of spec.tests ?? []) {
        const results = test.results ?? [];
        // test.fail()/test.fixme(): a failed attempt is the expected outcome,
        // and an unexpected pass is a failure in its own right.
        const expectsFailure =
          test.expectedStatus !== undefined && test.expectedStatus !== "passed";
        const isFailureStatus = (status: string | undefined) =>
          status === "failed" || status === "timedOut" || status === "interrupted";
        const passed = results.filter((r) => r.status === "passed").length;
        const failed = results.filter((r) => isFailureStatus(r.status)).length;
        const unexpectedPasses = expectsFailure ? passed : 0;
        const ok = expectsFailure ? failed : passed;
        if (passed + failed === 0) {
          // Counted so callers can tell "did not run" from "not covered".
          if (results.some((r) => r.status === "skipped")) skippedTests++;
          continue;
        }
        total++;
        if (ok === 0 || unexpectedPasses > 0) {
          realFailures.push(title || file);
        } else {
          flaky.push({ title, file, passed, failed, trace: traceFromResults(results) });
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);

  return {
    flaky,
    realFailures,
    total,
    skipped: skippedTests,
    fatalErrors: Array.isArray(report.errors) ? report.errors.length : 0,
  };
}

function readLastFailedIds(file: string): string[] | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as { failedTests?: unknown };
    if (!Array.isArray(parsed.failedTests)) return null;
    return parsed.failedTests.filter((id): id is string => typeof id === "string");
  } catch {
    return null;
  }
}

function readReportFile(file: string): string | { error: string } {
  try {
    if (!existsSync(file)) return { error: "report file missing" };
    if (statSync(file).size > MAX_REPORT_BYTES) return { error: "report file too large" };
    return readFileSync(file, "utf-8");
  } catch {
    return { error: "report file unreadable" };
  }
}

function createFlakeRunDir(cwd: string): string {
  const base = isPathIgnored(cwd, "tmp") ? join(cwd, "tmp") : tmpdir();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, `gate-flake-${process.pid}-${Date.now()}-`));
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
): { result: CheckResult; flaky?: FlakyEntry[]; runDir?: string } {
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

  const first = deps.exec(plan.cmd, [...plan.args, "--output", firstDir], {
    cwd: deps.cwd,
    timeoutMs: TIMEOUTS.e2e,
  });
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
    };
  }
  if (first.exitCode === 0) {
    return {
      result: { name: "e2e", status: "pass", exitCode: 0, durationMs: Date.now() - started },
      runDir,
    };
  }

  const unavailable = (why: string): { result: CheckResult; runDir: string } => ({
    result: {
      name: "e2e",
      status: "fail",
      exitCode: first.exitCode,
      durationMs: Date.now() - started,
      reason: `E2E failed; flake evidence unavailable (${why})`,
    },
    runDir,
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
    };
  }

  const raw = readReportFile(reportFile);
  if (typeof raw !== "string") return unavailable(raw.error);
  const summary = parsePlaywrightReport(raw);
  if ("error" in summary) return unavailable(summary.error);
  if (summary.fatalErrors > 0) return unavailable(`${summary.fatalErrors} fatal error(s) in rerun`);
  if (summary.total === 0) return unavailable("rerun executed no tests");
  if (summary.total + summary.skipped < failedIds.length) {
    return unavailable(
      `rerun covered ${summary.total} of ${failedIds.length} failed test(s)`,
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
      runDir,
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
    runDir,
  };
}

/** One `e2e` check result assembled from its applicable suites. */
interface SuiteRunPart {
  label: string;
  result: CheckResult;
  flaky?: FlakyEntry[];
  runDir?: string;
}

function combineE2eParts(
  parts: SuiteRunPart[],
  parentRunDir?: string,
): { result: CheckResult; flaky?: FlakyEntry[]; runDir?: string } {
  if (parts.length === 1) {
    return {
      result: parts[0].result,
      flaky: parts[0].flaky,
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
    runDir: parentRunDir,
  };
}

function runE2eSuites(
  planSet: E2ePlanSet,
  repeatCount: number,
  strictFlake: boolean,
  deps: Required<Pick<GateDeps, "cwd" | "exec">>,
  deadlineAt: number | null = null,
): {
  result: CheckResult;
  flaky?: FlakyEntry[];
  runDir?: string;
  deadlineReached?: boolean;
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
  if (multi && repeatCount > 0) {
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
      };
    }
    if (repeatCount > 0) {
      const suiteRunDir = suiteRunDirs.get(suite.id);
      const repeated = runE2eWithRepeat(
        suite.plan,
        repeatCount,
        strictFlake,
        deps,
        suiteRunDir,
      );
      parts.push({
        label: suite.label,
        result: { ...repeated.result, name: "e2e" },
        flaky: repeated.flaky,
        runDir: repeated.runDir,
      });
      continue;
    }
    const result = runOne("e2e", suite.plan, deps);
    parts.push({
      label: suite.label,
      result: {
        ...result,
        name: "e2e",
        reason:
          multi && result.reason ? `${suite.label}: ${result.reason}` : result.reason,
      },
    });
  }
  return combineE2eParts(parts, parentDir);
}

/** Changed files under `HEAD`, with numstat. Untracked files count as all-added. */
export function collectChangedFiles(
  exec: Executor,
  cwd: string,
): Array<{ path: string; added: number; removed: number }> {
  const out: Array<{ path: string; added: number; removed: number }> = [];
  const diff = exec("git", ["diff", "--numstat", "HEAD"], { cwd, timeoutMs: 30_000 });
  if (diff.exitCode === 0) {
    for (const line of diff.stdout.split("\n")) {
      const [added, removed, path] = line.split("\t");
      if (!path) continue;
      out.push({
        path,
        added: Number.parseInt(added, 10) || 0,
        removed: Number.parseInt(removed, 10) || 0,
      });
    }
  }
  const untracked = exec("git", ["ls-files", "--others", "--exclude-standard"], {
    cwd,
    timeoutMs: 30_000,
  });
  if (untracked.exitCode === 0) {
    for (const path of untracked.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
      out.push({ path, added: 1, removed: 0 });
    }
  }
  return out;
}

/** New `test.fixme(` lines introduced by this change, as `path:line`. */
export function collectNewFixmes(
  exec: Executor,
  cwd: string,
  changed: Array<{ path: string }>,
): string[] {
  const found: string[] = [];
  const diff = exec("git", ["diff", "-U0", "HEAD", "--", "*.ts"], { cwd, timeoutMs: 30_000 });
  let currentPath = "";
  let currentLine = 0;
  if (diff.exitCode === 0) {
    for (const raw of diff.stdout.split("\n")) {
      if (raw.startsWith("+++ b/")) {
        currentPath = raw.slice(6);
        continue;
      }
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      if (hunk) {
        currentLine = Number.parseInt(hunk[1], 10);
        continue;
      }
      if (raw.startsWith("+") && !raw.startsWith("+++")) {
        if (raw.includes("test.fixme(")) found.push(`${currentPath}:${currentLine}`);
        currentLine++;
      }
    }
  }
  // Untracked test files are not in the diff; scan them whole.
  for (const file of changed) {
    if (!/\.spec\.ts$/.test(file.path)) continue;
    if (found.some((f) => f.startsWith(file.path))) continue;
    const full = join(cwd, file.path);
    if (!existsSync(full)) continue;
    readFileSync(full, "utf-8")
      .split("\n")
      .forEach((line, idx) => {
        if (line.includes("test.fixme(")) found.push(`${file.path}:${idx + 1}`);
      });
  }
  return found;
}

function resolveChange(
  exec: Executor,
  cwd: string,
  requested?: string,
): { change: string } | { error: string } {
  if (requested) return { change: requested };
  let res = exec("openspec", ["list", "--json"], { cwd, timeoutMs: 30_000 });
  if (res.failure?.kind === "missing") {
    res = exec("npx", ["openspec", "list", "--json"], { cwd, timeoutMs: 60_000 });
  }
  if (res.failure) return { error: res.failure.message };
  try {
    const parsed = JSON.parse(res.stdout) as {
      root?: unknown;
      changes?: Array<{ name: string }>;
    };
    if (!parsed.root) return { error: "not an OpenSpec project (no openspec/ root)" };
    const names = (parsed.changes ?? []).map((c) => c.name);
    if (names.length === 1) return { change: names[0] };
    if (names.length === 0) return { error: "no active change; pass a change name" };
    return {
      error: `multiple active changes (${names.join(", ")}); pass one explicitly`,
    };
  } catch {
    return { error: "could not parse `openspec list --json` output" };
  }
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
      out(
        `    ${label} (${f.passed} pass / ${f.failed} fail)${f.trace ? `; trace: ${f.trace}` : ""}`,
      );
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

export const HOOK_CACHE_FILE = join(".claude", ".openspec-pw-gate-cache.json");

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

/** Identifies the working tree state the last verdict was computed against. */
export function worktreeFingerprint(exec: Executor, cwd: string): string {
  const parts: string[] = [];
  for (const args of [
    ["rev-parse", "HEAD"],
    ["status", "--porcelain"],
    ["diff", "HEAD"],
  ]) {
    const res = exec("git", args, { cwd, timeoutMs: 20_000 });
    parts.push(String(res.exitCode), res.stdout);
  }
  return createHash("sha1").update(parts.join("\u0000")).digest("hex");
}

interface HookCache {
  fingerprint: string;
  verdict: Verdict;
}

export function readHookCache(cwd: string): HookCache | null {
  const path = join(cwd, HOOK_CACHE_FILE);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as HookCache;
    return typeof parsed?.fingerprint === "string" &&
      typeof parsed?.verdict === "string"
      ? parsed
      : null;
  } catch {
    // A corrupt cache only costs a re-run; never block on it.
    return null;
  }
}

export function writeHookCache(cwd: string, cache: HookCache): void {
  const path = join(cwd, HOOK_CACHE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cache), "utf-8");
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

  if (hookMode) {
    hookFingerprint = worktreeFingerprint(exec, cwd);
    const cached = readHookCache(cwd);
    if (cached && cached.fingerprint === hookFingerprint) {
      if (cached.verdict === "pass") return 0;
      out(`  gate(hook): ${cached.verdict} (cached — working tree unchanged)`);
      return 2;
    }
  }

  const selected = selectChecks(options.only, options.skip, options);
  if ("error" in selected) {
    err(`  gate: ${selected.error}`);
    return 2;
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
  const needsChange = selected.checks.some((name) => CHECK_NEEDS_CHANGE.has(name));
  let change = "";
  if (needsChange) {
    const resolved = resolveChange(exec, cwd, changeName);
    if ("error" in resolved) {
      err(`  gate: ${resolved.error}`);
      return 2;
    }
    change = resolved.change;
  }

  const scripts = readScripts(cwd);
  const companion = hasApiCompanion(cwd);
  const results: CheckResult[] = [];
  let flakyEntries: FlakyEntry[] = [];
  let flakeRunDir: string | undefined;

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
    let result: CheckResult;
    if (name === "e2e") {
      const ran = runE2eSuites(
        planE2eSuites(cwd, change, findPlaywrightConfig(cwd)),
        repeatCount,
        options.strictFlake === true,
        { cwd, exec },
        deadlineAt,
      );
      if (ran.deadlineReached) {
        out("  gate(hook): deadline reached — not blocking the turn");
        return 0;
      }
      result = ran.result;
      flakyEntries = ran.flaky ?? [];
      flakeRunDir = ran.runDir;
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
  // up — otherwise a backend-only project would be permanently red.
  if (selected.checks.includes("e2e")) {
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
          flakeRunDir = undefined;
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

  const report: GateReport = {
    verdict: computeVerdict(results),
    change: change || null,
    checks: results,
    totals: summarize(results),
    flags,
    ...(flakyEntries.length > 0 ? { flaky: flakyEntries } : {}),
    ...(flakeRunDir ? { flakeRunDir } : {}),
  };

  if (asJson) {
    out(JSON.stringify(report, null, 2));
  } else {
    renderHuman(report, out);
  }

  if (hookMode && hookFingerprint) {
    writeHookCache(cwd, { fingerprint: hookFingerprint, verdict: report.verdict });
    // Exit 2 is Claude Code's "do not stop, here is why".
    return report.verdict === "pass" ? 0 : 2;
  }

  return exitCodeForVerdict(report.verdict);
}
