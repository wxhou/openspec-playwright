/**
 * Playwright JSON-report parsing for `gate --repeat`.
 *
 * Kept out of gate.ts (1500-line cap). The parser owns the report shape, the
 * flaky/real-failure classification and the failure-attribution hand-off.
 */
import { classifyFailure, type FailureCause } from "./gate-attribution.js";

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

interface PlaywrightError {
  message?: string;
  stack?: string;
  value?: string;
}

interface PlaywrightTestResult {
  status?: string;
  attachments?: PlaywrightAttachment[];
  error?: PlaywrightError;
  /** Version-tolerant: newer Playwright versions may add an errors[] array. */
  errors?: unknown;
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
  /** Suspected causes for attributable flaky tests and real failures. */
  failureCauses: FailureCauseEntry[];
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
          if (result.error !== undefined && !isRecord(result.error)) {
            return "malformed result.error";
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
  const failureCauses: FailureCauseEntry[] = [];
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
          const attribution =
            unexpectedPasses > 0
              ? classifyFailure(undefined, "unexpected pass")
              : classifyFailure(errorTextFromResults(results), "no readable error");
          failureCauses.push({
            title,
            file,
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
              cause: attribution.cause,
              evidence: attribution.evidence,
              advice: attribution.advice,
              recovered: true,
            });
          }
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);

  return {
    flaky,
    realFailures,
    failureCauses,
    total,
    skipped: skippedTests,
    fatalErrors: Array.isArray(report.errors) ? report.errors.length : 0,
  };
}
