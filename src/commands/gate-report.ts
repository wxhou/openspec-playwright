/**
 * Playwright JSON-report parsing for `gate --repeat`.
 *
 * Kept out of gate.ts (1500-line cap). The parser owns the report shape, the
 * flaky/real-failure classification and the failure-attribution hand-off.
 */
import { existsSync, readFileSync, statSync } from "fs";
import { classifyFailure, type FailureCause } from "./gate-attribution.js";
import { extractTags } from "./scenario-map.js";

/** Refuse to pull a multi-megabyte report into memory (see §7 resource bounds). */
export const MAX_REPORT_BYTES = 32 * 1024 * 1024;

export function readReportFile(file: string): string | { error: string } {
  try {
    if (!existsSync(file)) return { error: "report file missing" };
    if (statSync(file).size > MAX_REPORT_BYTES) return { error: "report file too large" };
    return readFileSync(file, "utf-8");
  } catch {
    return { error: "report file unreadable" };
  }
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
  /** Suspected cause; absent for expected failures and error-free recoveries. */
  cause?: FailureCause;
  evidence?: string;
}

/** One suspected-cause entry for `failureCauses[]`. */
export interface FailureCauseEntry {
  title: string;
  file: string;
  /** Full describe path, so same-titled tests do not share one cause. */
  titlePath?: string;
  /** Playwright project name, when the report carries one. */
  project?: string;
  cause: FailureCause;
  evidence: string;
  advice: string;
  /** True when the test recovered on rerun; false for a real failure. */
  recovered: boolean;
}

interface PlaywrightAttachment {
  name?: string;
  path?: string;
}

export type LedgerTestStatus = "passed" | "failed" | "flaky" | "expected" | "skipped";

/** One executed test as the scenario ledger sees it. */
export interface LedgerTest {
  title: string;
  /** Describe-block path plus leaf title; absent for top-level tests. */
  titlePath?: string;
  /** Path as reported by Playwright (relative to the report's rootDir). */
  file: string;
  project?: string;
  status: LedgerTestStatus;
  attempts: number;
  durationMs: number;
  /** Tags from the report plus any tags written in the title, with `@`. */
  tags: string[];
}

interface PlaywrightError {
  message?: string;
  stack?: string;
  value?: string;
}

interface PlaywrightTestResult {
  status?: string;
  duration?: number;
  attachments?: PlaywrightAttachment[];
  error?: PlaywrightError;
  /** Version-tolerant: newer Playwright versions may add an errors[] array. */
  errors?: unknown;
}

interface PlaywrightTest {
  expectedStatus?: string;
  status?: string;
  projectName?: string;
  results?: PlaywrightTestResult[];
}

interface PlaywrightSpec {
  title?: string;
  file?: string;
  tags?: string[];
  tests?: PlaywrightTest[];
}

interface PlaywrightSuite {
  title?: string;
  file?: string;
  specs?: PlaywrightSpec[];
  suites?: PlaywrightSuite[];
}

interface PlaywrightReport {
  suites?: PlaywrightSuite[];
  errors?: unknown[];
  config?: unknown;
}

export interface PlaywrightReportSummary {
  flaky: FlakyEntry[];
  realFailures: string[];
  /** Suspected causes for attributable flaky tests and real failures. */
  failureCauses: FailureCauseEntry[];
  /** Every executed test, for the scenario ledger. */
  tests: LedgerTest[];
  /** Playwright's config.rootDir, the base for report-relative test files. */
  rootDir?: string;
  total: number;
  /** Tests Playwright skipped in this run (conditional skips, did-not-run). */
  skipped: number;
  fatalErrors: number;
}

/** Playwright reports spec tags with the `@`; tolerate both shapes. */
function reportTag(tag: string): string {
  const lower = tag.toLowerCase();
  return lower.startsWith("@") ? lower : `@${lower}`;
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

function textFromError(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  for (const key of ["message", "value", "stack"] as const) {
    const value = error[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

/**
 * First readable error from the failed attempts: message -> value -> stack,
 * checking `error` then `errors[]`. Playwright omits `message` for non-Error
 * throws, so `value` and `errors[]` cover report-shape drift across versions.
 */
function errorTextFromResults(results: PlaywrightTestResult[]): string | undefined {
  for (const result of results) {
    if (result.status === "passed" || result.status === "skipped") continue;
    const direct = textFromError(result.error);
    if (direct) return direct;
    if (Array.isArray(result.errors)) {
      for (const error of result.errors) {
        const text = textFromError(error);
        if (text) return text;
      }
    }
  }
  return undefined;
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
  const pending: unknown[] = [];
  for (let i = suites.length - 1; i >= 0; i--) pending.push(suites[i]);
  while (pending.length > 0) {
    const suite = pending.pop();
    if (!isRecord(suite)) return "a malformed suite entry";
    for (const key of ["title", "file"] as const) {
      if (suite[key] !== undefined && typeof suite[key] !== "string") {
        return `malformed suite.${key}`;
      }
    }
    if (suite.specs !== undefined && !Array.isArray(suite.specs)) {
      return "malformed suite.specs";
    }
    if (suite.suites !== undefined && !Array.isArray(suite.suites)) {
      return "malformed suite.suites";
    }
    for (const spec of (suite.specs ?? []) as unknown[]) {
      if (!isRecord(spec)) return "a malformed spec entry";
      for (const key of ["title", "file"] as const) {
        if (spec[key] !== undefined && typeof spec[key] !== "string") {
          return `malformed spec.${key}`;
        }
      }
      if (
        spec.tags !== undefined &&
        (!Array.isArray(spec.tags) || spec.tags.some((tag) => typeof tag !== "string"))
      ) {
        return "malformed spec.tags";
      }
      if (spec.tests !== undefined && !Array.isArray(spec.tests)) {
        return "malformed spec.tests";
      }
      for (const test of (spec.tests ?? []) as unknown[]) {
        if (!isRecord(test)) return "a malformed test entry";
        if (
          test.projectName !== undefined &&
          typeof test.projectName !== "string"
        ) {
          return "malformed test.projectName";
        }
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
          if (result.error !== undefined && !isRecord(result.error)) {
            return "malformed result.error";
          }
        }
      }
    }
    const nested = (suite.suites ?? []) as unknown[];
    for (let i = nested.length - 1; i >= 0; i--) pending.push(nested[i]);
  }
  return null;
}

const FAILURE_STATUSES = new Set(["failed", "timedOut", "interrupted"]);

interface PathNode {
  title: string;
  parent: PathNode | null;
}

/**
 * Materialize the describe path on demand. Storing a linked node per suite
 * keeps traversal linear in depth instead of copying the whole path array for
 * every nested suite.
 */
function joinTitlePath(
  suitePath: PathNode | null,
  title: string,
): string | undefined {
  const parts: string[] = [];
  if (title) parts.push(title);
  for (let node = suitePath; node !== null; node = node.parent) {
    if (node.title) parts.push(node.title);
  }
  if (parts.length <= 1) return undefined;
  return parts.reverse().join(" › ");
}

/** Map Playwright's per-test outcome to the ledger's state model. */
function ledgerStatus(
  test: PlaywrightTest,
  results: PlaywrightTestResult[],
): LedgerTestStatus {
  const expected = test.expectedStatus;
  switch (test.status) {
    case "skipped":
      return "skipped";
    case "flaky":
      return "flaky";
    case "expected":
      return expected !== undefined && expected !== "passed" ? "expected" : "passed";
    case "unexpected":
      return "failed";
  }
  const passed = results.filter((r) => r.status === "passed").length;
  const failed = results.filter(
    (r) => r.status !== undefined && FAILURE_STATUSES.has(r.status),
  ).length;
  if (passed > 0 && failed > 0) return "flaky";
  if (failed > 0) {
    return expected !== undefined && expected !== "passed" ? "expected" : "failed";
  }
  if (passed > 0) return "passed";
  if (results.length > 0 && results.every((r) => r.status === "skipped")) {
    return "skipped";
  }
  return "failed";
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
  const failureCauses: FailureCauseEntry[] = [];
  const ledgerTests: LedgerTest[] = [];
  let total = 0;
  let skippedTests = 0;

  const pending: Array<{ suite: PlaywrightSuite; path: PathNode | null }> = [];
  for (let i = report.suites.length - 1; i >= 0; i--) {
    pending.push({ suite: report.suites[i], path: null });
  }
  while (pending.length > 0) {
    const { suite, path } = pending.pop()!;
    // The top-level suite is named after the spec file; it is not a describe.
    const suiteTitle = suite.title ?? "";
    const isFileSuite =
      (suite.file !== undefined && suiteTitle === suite.file) ||
      (path === null && /\.(spec|test)\.[cm]?[jt]sx?$/.test(suiteTitle));
    const suitePath =
      isFileSuite || suiteTitle === ""
        ? path
        : { title: suiteTitle, parent: path };
    for (const spec of suite.specs ?? []) {
      const file = spec.file ?? suite.file ?? "";
      const title = spec.title ?? "";
      for (const test of spec.tests ?? []) {
        const results = test.results ?? [];
        const titlePath = joinTitlePath(suitePath, title);
        if (results.length > 0) {
          const tags = [
            ...(spec.tags ?? []).map(reportTag),
            ...extractTags(title),
          ];
          ledgerTests.push({
            title,
            ...(titlePath !== undefined ? { titlePath } : {}),
            file,
            ...(test.projectName ? { project: test.projectName } : {}),
            status: ledgerStatus(test, results),
            attempts: results.length,
            durationMs: results.reduce((sum, r) => sum + (r.duration ?? 0), 0),
            tags: [...new Set(tags)],
          });
        }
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
          const attribution =
            unexpectedPasses > 0
              ? classifyFailure(undefined, "unexpected pass")
              : classifyFailure(errorTextFromResults(results), "no readable error");
          failureCauses.push({
            title,
            file,
            ...(titlePath !== undefined ? { titlePath } : {}),
            ...(test.projectName ? { project: test.projectName } : {}),
            cause: attribution.cause,
            evidence: attribution.evidence,
            advice: attribution.advice,
            recovered: false,
          });
        } else if (expectsFailure) {
          // An expected failure on rerun is not a recovery; leave it out of
          // the attribution list and out of the recovered label.
          flaky.push({ title, file, passed, failed, trace: traceFromResults(results) });
        } else {
          // A normal flaky. Without a failed attempt the report carries no
          // error; it is still a recovery, just not attributable.
          const attribution =
            failed > 0
              ? classifyFailure(
                  errorTextFromResults(results),
                  "recovered on rerun; no readable error",
                )
              : undefined;
          flaky.push({
            title,
            file,
            passed,
            failed,
            trace: traceFromResults(results),
            ...(attribution
              ? { cause: attribution.cause, evidence: attribution.evidence }
              : {}),
          });
          if (attribution) {
            failureCauses.push({
              title,
              file,
              ...(titlePath !== undefined ? { titlePath } : {}),
              ...(test.projectName ? { project: test.projectName } : {}),
              cause: attribution.cause,
              evidence: attribution.evidence,
              advice: attribution.advice,
              recovered: true,
            });
          }
        }
      }
    }
    const children = suite.suites ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      pending.push({ suite: children[i], path: suitePath });
    }
  }

  const config = isRecord(report.config) ? report.config : undefined;
  const rootDir =
    typeof config?.rootDir === "string" ? config.rootDir : undefined;

  return {
    flaky,
    realFailures,
    failureCauses,
    tests: ledgerTests,
    ...(rootDir ? { rootDir } : {}),
    total,
    skipped: skippedTests,
    fatalErrors: Array.isArray(report.errors) ? report.errors.length : 0,
  };
}
