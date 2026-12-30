import { MAX_REPORT_BYTES, parsePlaywrightReport } from "./gate-report.js";
import type { FailureCauseEntry, FlakyEntry } from "./gate-report.js";
import { ALL_CHECKS } from "./gate.js";
import type { CheckResult, GateFlag, GateReport } from "./gate.js";
import { readTextFileCapped } from "../shared/file-read.js";

export const SUMMARY_LIST_LIMIT = 20;
const CELL_LIMIT = 160;

export interface SummaryOptions {
  gate?: string;
  report?: string[];
  ledger?: string;
  artifactsUrl?: string;
}

export interface SummaryDeps {
  out?: (text: string) => void;
  err?: (line: string) => void;
}

type ReadSource = { content: string } | { error: string };

interface GateSummaryInput {
  verdict: GateReport["verdict"];
  change: string | null;
  checks: CheckResult[];
  flags: GateFlag[];
  flaky?: FlakyEntry[];
  failureCauses?: FailureCauseEntry[];
  ledgerPath?: string;
  verification?: {
    scenarios: number;
    verified: number;
    status: "pass" | "fail" | "unavailable";
  };
}

type ScenarioStatus =
  | "passed"
  | "failed"
  | "flaky"
  | "expected"
  | "skipped"
  | "unmapped"
  | "mapped-not-run";

interface LedgerSummaryInput {
  change: string;
  status: "ok" | "unavailable";
  reason?: string;
  summary: {
    scenarios: number;
    mapped: number;
    verified: number;
    tests: number;
    passed: number;
    failed: number;
    flaky: number;
    expected: number;
    skipped: number;
  };
  scenarios: Array<{ scenario: string; spec: string; status: ScenarioStatus }>;
  unmappedScenarios: Array<{ scenario: string; reason: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readSource(path: string): ReadSource {
  const result = readTextFileCapped(path, MAX_REPORT_BYTES);
  if (result.kind === "ok") return { content: result.content };
  if (result.kind === "missing") return { error: "file missing" };
  if (result.kind === "too-large") {
    return { error: `file exceeds ${MAX_REPORT_BYTES} bytes` };
  }
  return {
    error: result.error instanceof Error ? result.error.message : "file unreadable",
  };
}

const CHECK_NAMES = new Set<string>(ALL_CHECKS);
const CHECK_STATUSES = new Set(["pass", "fail", "skipped", "error"]);
const VERDICTS = new Set(["pass", "fail", "inconclusive"]);
const VERIFICATION_STATUSES = new Set(["pass", "fail", "unavailable"]);
const SCENARIO_STATUSES = new Set([
  "passed",
  "failed",
  "flaky",
  "expected",
  "skipped",
  "unmapped",
  "mapped-not-run",
]);

function isFailureCause(value: unknown): value is FailureCauseEntry {
  return (
    isRecord(value) &&
    isString(value.title) &&
    isString(value.file) &&
    isString(value.cause) &&
    isString(value.evidence) &&
    isString(value.advice) &&
    typeof value.recovered === "boolean" &&
    (value.titlePath === undefined || isString(value.titlePath)) &&
    (value.project === undefined || isString(value.project))
  );
}

function isFlakyEntry(value: unknown): value is FlakyEntry {
  return (
    isRecord(value) &&
    isString(value.title) &&
    isString(value.file) &&
    isNumber(value.passed) &&
    isNumber(value.failed) &&
    (value.trace === undefined || isString(value.trace)) &&
    (value.cause === undefined || isString(value.cause)) &&
    (value.evidence === undefined || isString(value.evidence))
  );
}

function parseGate(raw: string): GateSummaryInput | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "not valid JSON" };
  }
  if (!isRecord(parsed)) return { error: "not a JSON object" };
  if (typeof parsed.verdict !== "string" || !VERDICTS.has(parsed.verdict)) {
    return { error: "missing or invalid verdict" };
  }
  if (!(parsed.change === null || isString(parsed.change))) {
    return { error: "missing or invalid change" };
  }
  if (!Array.isArray(parsed.checks)) return { error: "checks is not an array" };
  if (parsed.checks.length > ALL_CHECKS.length) {
    return { error: "too many check entries" };
  }
  const seenChecks = new Set<string>();
  for (const check of parsed.checks) {
    if (
      !isRecord(check) ||
      !isString(check.name) ||
      !CHECK_NAMES.has(check.name) ||
      !isString(check.status) ||
      !CHECK_STATUSES.has(check.status) ||
      !(check.exitCode === null || isNumber(check.exitCode)) ||
      !isNumber(check.durationMs) ||
      (check.reason !== undefined && !isString(check.reason))
    ) {
      return { error: "invalid check entry" };
    }
    if (seenChecks.has(check.name)) return { error: "duplicate check entry" };
    seenChecks.add(check.name);
  }
  if (!Array.isArray(parsed.flags)) return { error: "flags is not an array" };
  for (const flag of parsed.flags) {
    if (
      !isRecord(flag) ||
      !isString(flag.path) ||
      !isNumber(flag.added) ||
      !isNumber(flag.removed) ||
      (flag.reason !== undefined && !isString(flag.reason))
    ) {
      return { error: "invalid flag entry" };
    }
  }
  if (parsed.flaky !== undefined && (!Array.isArray(parsed.flaky) || !parsed.flaky.every(isFlakyEntry))) {
    return { error: "invalid flaky entry" };
  }
  if (
    parsed.failureCauses !== undefined &&
    (!Array.isArray(parsed.failureCauses) || !parsed.failureCauses.every(isFailureCause))
  ) {
    return { error: "invalid failureCauses entry" };
  }
  if (parsed.ledgerPath !== undefined && !isString(parsed.ledgerPath)) {
    return { error: "invalid ledgerPath" };
  }
  if (parsed.verification !== undefined) {
    const verification = parsed.verification;
    if (
      !isRecord(verification) ||
      !isNumber(verification.scenarios) ||
      !Number.isInteger(verification.scenarios) ||
      verification.scenarios < 0 ||
      !isNumber(verification.verified) ||
      !Number.isInteger(verification.verified) ||
      verification.verified < 0 ||
      verification.verified > verification.scenarios ||
      !isString(verification.status) ||
      !VERIFICATION_STATUSES.has(verification.status) ||
      (verification.status === "pass" && verification.verified !== verification.scenarios) ||
      (verification.status === "fail" && verification.verified === verification.scenarios)
    ) {
      return { error: "invalid verification" };
    }
  }

  return {
    verdict: parsed.verdict as GateReport["verdict"],
    change: parsed.change,
    checks: parsed.checks as CheckResult[],
    flags: parsed.flags as GateFlag[],
    ...(parsed.flaky !== undefined ? { flaky: parsed.flaky as FlakyEntry[] } : {}),
    ...(parsed.failureCauses !== undefined
      ? { failureCauses: parsed.failureCauses as FailureCauseEntry[] }
      : {}),
    ...(parsed.ledgerPath !== undefined ? { ledgerPath: parsed.ledgerPath } : {}),
    ...(parsed.verification !== undefined
      ? { verification: parsed.verification as GateSummaryInput["verification"] }
      : {}),
  };
}

function parseLedger(raw: string): LedgerSummaryInput | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "not valid JSON" };
  }
  if (!isRecord(parsed)) return { error: "not a JSON object" };
  if (!isString(parsed.change)) return { error: "missing or invalid change" };
  if (parsed.status !== "ok" && parsed.status !== "unavailable") {
    return { error: "missing or invalid status" };
  }
  if (parsed.reason !== undefined && !isString(parsed.reason)) {
    return { error: "invalid reason" };
  }
  const summary = parsed.summary;
  if (!isRecord(summary)) return { error: "missing summary" };
  const numeric = [
    "scenarios",
    "mapped",
    "verified",
    "tests",
    "passed",
    "failed",
    "flaky",
    "expected",
    "skipped",
  ] as const;
  for (const key of numeric) {
    if (!isNumber(summary[key]) || summary[key] < 0) return { error: `invalid summary.${key}` };
  }
  if (!Array.isArray(parsed.scenarios)) return { error: "scenarios is not an array" };
  for (const scenario of parsed.scenarios) {
    if (
      !isRecord(scenario) ||
      !isString(scenario.scenario) ||
      !isString(scenario.spec) ||
      !isString(scenario.status) ||
      !SCENARIO_STATUSES.has(scenario.status)
    ) {
      return { error: "invalid scenario entry" };
    }
  }
  if (!Array.isArray(parsed.unmappedScenarios)) return { error: "unmappedScenarios is not an array" };
  for (const entry of parsed.unmappedScenarios) {
    if (!isRecord(entry) || !isString(entry.scenario) || !isString(entry.reason)) {
      return { error: "invalid unmappedScenarios entry" };
    }
  }

  return {
    change: parsed.change,
    status: parsed.status,
    ...(parsed.reason !== undefined ? { reason: parsed.reason } : {}),
    summary: summary as unknown as LedgerSummaryInput["summary"],
    scenarios: parsed.scenarios as LedgerSummaryInput["scenarios"],
    unmappedScenarios: parsed.unmappedScenarios as LedgerSummaryInput["unmappedScenarios"],
  };
}

function truncate(value: string): string {
  const clean = value.replace(/\r\n|\r|\n/g, " ").trim();
  return clean.length > CELL_LIMIT ? `${clean.slice(0, CELL_LIMIT - 1)}…` : clean;
}

function escapeCell(value: string): string {
  return escapeText(value);
}

function escapeText(value: string): string {
  return truncate(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]|~#])/g, "\\$1");
}

function code(value: string): string {
  return `\`${truncate(value).replace(/`/g, "'")}\``;
}

function sanitizeUrl(value: string): string | null {
  const trimmed = value.trim().replace(/[\r\n]/g, "");
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  } catch {
    return null;
  }
}

function appendBounded<T>(
  lines: string[],
  items: T[],
  render: (item: T) => string,
): void {
  for (const item of items.slice(0, SUMMARY_LIST_LIMIT)) lines.push(render(item));
  if (items.length > SUMMARY_LIST_LIMIT) {
    lines.push(`- … and ${items.length - SUMMARY_LIST_LIMIT} more`);
  }
}

function renderGate(gate: GateSummaryInput): string[] {
  const lines = [
    "### Gate",
    "",
    `- **Verdict:** ${gate.verdict.toUpperCase()}`,
    `- **Change:** ${gate.change ? code(gate.change) : "(none)"}`,
  ];
  if (gate.ledgerPath) lines.push(`- **Ledger:** ${code(gate.ledgerPath)}`);
  if (gate.verification) {
    lines.push(
      `- **Verification:** ${gate.verification.status} (${gate.verification.verified}/${gate.verification.scenarios} scenarios verified)`,
    );
  }
  lines.push(
    "",
    "| Check | Status | Reason |",
    "|-------|--------|--------|",
  );
  for (const check of gate.checks) {
    lines.push(
      `| ${escapeCell(check.name)} | ${escapeCell(check.status)} | ${escapeCell(check.reason ?? "—")} |`,
    );
  }
  if (gate.flags.length > 0) {
    lines.push("", `**Flags (${gate.flags.length}):**`);
    appendBounded(lines, gate.flags, (flag) => {
      const detail = flag.reason
        ? flag.reason
        : `+${flag.added}/-${flag.removed}`;
      return `- ${code(flag.path)} — ${escapeText(detail)}`;
    });
  }
  if (gate.flaky && gate.flaky.length > 0) {
    lines.push("", `**Flaky tests (${gate.flaky.length}):**`);
    appendBounded(lines, gate.flaky, (entry) => {
      const cause = entry.cause ? ` — ${escapeText(entry.cause)}` : "";
      return `- ${escapeText(entry.title)} (${code(entry.file)}) — passed ${entry.passed}, failed ${entry.failed}${cause}`;
    });
  }
  if (gate.failureCauses && gate.failureCauses.length > 0) {
    lines.push("", `**Failure attribution (${gate.failureCauses.length}):**`);
    appendBounded(lines, gate.failureCauses, (entry) => {
      const status = entry.recovered ? "recovered" : "failed";
      return `- ${escapeText(entry.title)} (${code(entry.file)}) — ${escapeText(entry.cause)} — ${escapeText(entry.evidence)} (${status})`;
    });
  }
  return lines;
}

function renderPlaywrightReport(path: string, result: ReadSource): string[] {
  const title = `### E2E report — ${escapeText(path)}`;
  if ("error" in result) return [title, "", `unavailable: ${escapeText(result.error)}`];

  let parsed: ReturnType<typeof parsePlaywrightReport>;
  try {
    parsed = parsePlaywrightReport(result.content);
  } catch (err) {
    const message = err instanceof Error ? err.message : "report unreadable";
    return [title, "", `unavailable: ${escapeText(message)}`];
  }
  if ("error" in parsed) return [title, "", `unavailable: ${escapeText(parsed.error)}`];

  // `parsePlaywrightReport` classifies rerun attempts, where every pass after a
  // failure-free rerun is recorded as flaky; a full CI report has authoritative
  // per-test status in `tests`, so use that for the summary counts and lists.
  const failedTests = parsed.tests.filter((test) => test.status === "failed");
  const flakyTests = parsed.tests.filter((test) => test.status === "flaky");
  const expectedTests = parsed.tests.filter((test) => test.status === "expected");

  const lines = [
    title,
    "",
    `- **Total:** ${parsed.total} · **Failed:** ${failedTests.length} · **Flaky:** ${flakyTests.length} · **Skipped:** ${parsed.skipped}`,
  ];
  if (parsed.fatalErrors > 0) lines.push(`- **Fatal errors:** ${parsed.fatalErrors}`);

  if (failedTests.length > 0) {
    lines.push("", `**Failed tests (${failedTests.length}):**`);
    appendBounded(lines, failedTests, (test) => {
      return `- ${escapeText(test.title)} (${code(test.file)})`;
    });
  }
  if (flakyTests.length > 0) {
    lines.push("", `**Flaky tests (${flakyTests.length}):**`);
    appendBounded(lines, flakyTests, (test) => {
      return `- ${escapeText(test.title)} (${code(test.file)})`;
    });
  }
  if (parsed.failureCauses.length > 0) {
    lines.push("", `**Failure attribution (${parsed.failureCauses.length}):**`);
    appendBounded(lines, parsed.failureCauses, (entry) => {
      const status = entry.recovered ? "recovered" : "failed";
      return `- ${escapeText(entry.title)} (${code(entry.file)}) — ${escapeText(entry.cause)} — ${escapeText(entry.evidence)} (${status})`;
    });
  }
  if (expectedTests.length > 0) {
    lines.push("", `**Expected failures:** ${expectedTests.length}`);
  }
  return lines;
}

function renderLedger(result: ReadSource): string[] {
  const title = "### Scenario ledger";
  if ("error" in result) return [title, "", `unavailable: ${escapeText(result.error)}`];

  const parsed = parseLedger(result.content);
  if ("error" in parsed) return [title, "", `unavailable: ${escapeText(parsed.error)}`];

  const status = parsed.reason
    ? `${parsed.status} — ${escapeText(parsed.reason)}`
    : parsed.status;
  const lines = [
    title,
    "",
    `- **Change:** ${code(parsed.change)}`,
    `- **Status:** ${status}`,
    `- **Scenarios:** ${parsed.summary.scenarios} total, ${parsed.summary.mapped} mapped, ${parsed.summary.verified} verified`,
    `- **Tests:** ${parsed.summary.tests} total (${parsed.summary.passed} passed, ${parsed.summary.failed} failed, ${parsed.summary.flaky} flaky, ${parsed.summary.expected} expected, ${parsed.summary.skipped} skipped)`,
  ];

  const reasons = new Map(
    parsed.unmappedScenarios.map((entry) => [entry.scenario, entry.reason]),
  );
  const unverified = parsed.scenarios.filter(
    (scenario) => scenario.status !== "passed",
  );
  const affected = unverified.map((scenario) => {
    const reason = reasons.get(scenario.scenario);
    const suffix =
      scenario.status === "unmapped" && reason ? ` — ${escapeText(reason)}` : "";
    return `- ${escapeText(scenario.scenario)} — ${scenario.status}${suffix} (${code(scenario.spec)})`;
  });
  if (affected.length > 0) {
    lines.push("", `**Unverified scenarios (${unverified.length}):**`);
    for (const line of affected.slice(0, SUMMARY_LIST_LIMIT)) lines.push(line);
    if (unverified.length > SUMMARY_LIST_LIMIT) {
      lines.push(`- … and ${unverified.length - SUMMARY_LIST_LIMIT} more`);
    }
  } else if (parsed.unmappedScenarios.length > 0) {
    lines.push("", `**Unmapped scenarios (${parsed.unmappedScenarios.length}):**`);
    appendBounded(lines, parsed.unmappedScenarios, (entry) => {
      return `- ${escapeText(entry.scenario)} — ${escapeText(entry.reason)}`;
    });
  }
  return lines;
}

export function summary(options: SummaryOptions = {}, deps: SummaryDeps = {}): number {
  const out = deps.out ?? ((text: string) => process.stdout.write(text));
  const err = deps.err ?? ((line: string) => console.error(line));
  const reports = options.report ?? [];
  if (!options.gate && !options.ledger && reports.length === 0) {
    err("  summary: provide at least one of --gate, --report, or --ledger");
    return 2;
  }

  const sections: string[][] = [];
  if (options.gate) {
    const source = readSource(options.gate);
    if ("error" in source) {
      sections.push(["### Gate", "", `unavailable: ${escapeText(source.error)}`]);
    } else {
      const parsed = parseGate(source.content);
      if ("error" in parsed) {
        sections.push(["### Gate", "", `unavailable: ${escapeText(parsed.error)}`]);
      } else {
        sections.push(renderGate(parsed));
      }
    }
  }
  for (const report of reports) {
    sections.push(renderPlaywrightReport(report, readSource(report)));
  }
  if (options.ledger) {
    sections.push(renderLedger(readSource(options.ledger)));
  }

  const lines = ["## OpenSpec Playwright summary"];
  for (const section of sections) {
    lines.push("", ...section);
  }
  if (options.artifactsUrl) {
    const url = sanitizeUrl(options.artifactsUrl);
    lines.push(
      "",
      url
        ? `**Artifacts:** [Workflow run](${url})`
        : "**Artifacts:** unavailable: invalid or unsupported URL",
    );
  }
  out(`${lines.join("\n")}\n`);
  return 0;
}
