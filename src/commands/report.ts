import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "path";
import {
  capabilityFromSpecPath,
  collectMarkdownFiles,
  collectSpecFiles,
  parseScenarios,
  parseTestCases,
} from "./coverage.js";
import {
  parsePlaywrightReport,
  readReportFile,
  type LedgerTestStatus,
} from "./gate-report.js";
import type { LedgerSuite } from "./gate-ledger.js";
import {
  mapScenarios,
  mappingRules,
  matchesScenario,
  normalizeTitle,
  stripTags,
  type ScenarioBinding,
  type UnmappedReason,
} from "./scenario-map.js";
import {
  API_SUITE_ROOT,
  WEB_SUITE_ROOT,
  diagnoseProjectShape,
} from "../shared/index.js";

export interface ReportDeps {
  changePrompt?: (changes: string[]) => Promise<string | undefined>;
}

export interface ReportOptions {
  json?: boolean;
  out?: string;
  ledger?: string;
  report?: string;
  force?: boolean;
}

type EvidenceStatus = LedgerTestStatus | "not-run";

export type ReportEvidenceStatus =
  | EvidenceStatus
  | "unavailable"
  | "ambiguous"
  | "mismatch"
  | "stale";

export interface ReportRow {
  requirement: string;
  capability?: string;
  scenario: string;
  test: string;
  mapping: "mapped" | "unmapped";
  reason: UnmappedReason | "none";
  lastStatus: ReportEvidenceStatus;
  evidence: string;
}

export interface ReportData {
  change: string;
  rows: ReportRow[];
}

export interface ReportTestRoot {
  suite: LedgerSuite;
  dir: string;
}

export interface BuildReportOptions {
  change: string;
  cwd: string;
  specsDir?: string;
  testRoots?: ReportTestRoot[];
  ledger?: string;
  report?: string;
}

interface ScenarioEntry {
  requirement: string;
  capability?: string;
  name: string;
  tags: string[];
}

interface StaticTest {
  name: string;
  titlePath?: string;
  tags: string[];
  bindings?: ScenarioBinding[];
  file: string;
  suite: LedgerSuite;
}

interface EvidenceEntry {
  title: string;
  titlePath?: string;
  file: string;
  suite: LedgerSuite;
  project?: string;
  status: EvidenceStatus;
  evidence: string;
  stale?: boolean;
}

class ReportInputError extends Error {}

async function defaultChangePrompt(changes: string[]): Promise<string | undefined> {
  const { select } = await import("@inquirer/prompts");
  return select<string>({
    message: "Select a change to report",
    choices: changes.map((change) => ({ name: change, value: change })),
  });
}

function listChanges(cwd: string): string[] {
  const dir = join(cwd, "openspec", "changes");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

const UNAVAILABLE = "unavailable" as const;
const STATUSES = new Set<LedgerTestStatus>([
  "passed",
  "failed",
  "flaky",
  "expected",
  "skipped",
]);

function posix(path: string): string {
  return path.split(sep).join("/").split("\\").join("/");
}

function relativePosix(cwd: string, path: string): string {
  const value = isAbsolute(path) ? relative(cwd, path) : path;
  return posix(value).replace(/^\.\//, "");
}

function resolveInput(cwd: string, file: string): string {
  return isAbsolute(file) ? resolve(file) : resolve(cwd, file);
}

function readEvidenceRaw(
  cwd: string,
  option: "--ledger" | "--report",
  file: string,
): { path: string; raw: string } {
  const path = resolveInput(cwd, file);
  const raw = readReportFile(path);
  if (typeof raw !== "string") {
    throw new ReportInputError(`${option} ${file}: ${raw.error}`);
  }
  return { path, raw };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ledgerSuite(value: unknown, file: string): LedgerSuite {
  if (value === "web" || value === "api") return value;
  return posix(file).includes("tests/api/") ? "api" : "web";
}

function ledgerStatus(
  value: unknown,
  file: string,
  allowNotRun = false,
): EvidenceStatus {
  if (typeof value === "string" && STATUSES.has(value as LedgerTestStatus)) {
    return value as LedgerTestStatus;
  }
  if (allowNotRun && value === "not-run") return "not-run";
  throw new ReportInputError(`--ledger ${file}: unsupported status ${String(value)}`);
}

function collectLedgerEvidence(
  value: unknown,
  path: string,
  cwd: string,
  label: string,
  stale = false,
): EvidenceEntry[] {
  const entries: EvidenceEntry[] = [];
  const add = (raw: unknown, allowNotRun: boolean): void => {
    if (!isRecord(raw)) {
      throw new ReportInputError(`--ledger ${label}: malformed test entry`);
    }
    const title = typeof raw.title === "string" ? raw.title : "";
    const titlePath = typeof raw.titlePath === "string" ? raw.titlePath : undefined;
    if (!title && !titlePath) {
      throw new ReportInputError(`--ledger ${label}: test entry has no title`);
    }
    const file = typeof raw.file === "string" ? raw.file : "";
    const evidence =
      typeof raw.evidence === "string" && raw.evidence.trim()
        ? relativePosix(cwd, resolveInput(cwd, raw.evidence))
        : relativePosix(cwd, path);
    entries.push({
      title,
      ...(titlePath ? { titlePath } : {}),
      file,
      suite: ledgerSuite(raw.suite, file),
      ...(typeof raw.project === "string" ? { project: raw.project } : {}),
      status: ledgerStatus(raw.status, label, allowNotRun),
      evidence,
      ...(stale ? { stale: true } : {}),
    });
  };

  if (!isRecord(value)) {
    throw new ReportInputError(`--ledger ${label}: not a ledger object`);
  }
  const tests = value.tests;
  const scenarios = value.scenarios;
  if (!Array.isArray(tests) && !Array.isArray(scenarios)) {
    throw new ReportInputError(`--ledger ${label}: no tests or scenarios`);
  }
  if (Array.isArray(tests)) {
    for (const test of tests) add(test, false);
  }
  if (Array.isArray(scenarios)) {
    for (const scenario of scenarios) {
      if (!isRecord(scenario)) {
        throw new ReportInputError(`--ledger ${label}: malformed scenario entry`);
      }
      const scenarioTests = scenario.tests;
      if (!Array.isArray(scenarioTests)) continue;
      for (const test of scenarioTests) add(test, true);
    }
  }
  return entries;
}

function collectReportEvidence(
  raw: string,
  path: string,
  cwd: string,
  label: string,
): EvidenceEntry[] {
  const summary = parsePlaywrightReport(raw);
  if ("error" in summary) {
    throw new ReportInputError(`--report ${label}: ${summary.error}`);
  }
  const rootDir = summary.rootDir
    ? resolveInput(cwd, summary.rootDir)
    : undefined;
  return summary.tests.map((test) => {
    const file = test.file
      ? relativePosix(cwd, resolveInput(rootDir ?? cwd, test.file))
      : "";
    return {
      title: test.title,
      ...(test.titlePath ? { titlePath: test.titlePath } : {}),
      file,
      suite: ledgerSuite(undefined, file),
      ...(test.project ? { project: test.project } : {}),
      status: test.status,
      evidence: relativePosix(cwd, path),
    };
  });
}

function collectSpecSnapshotFiles(root: string): string[] {
  const files: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) files.push(full);
    }
  }
  return files;
}

function ledgerEvidenceStale(
  value: unknown,
  cwd: string,
  specsDir: string,
): boolean {
  if (!isRecord(value) || !("evidence" in value) || value.evidence === undefined) {
    return false;
  }
  const evidence = value.evidence;
  if (!isRecord(evidence) || !Array.isArray(evidence.specs)) return true;
  let current: string[];
  try {
    current = collectSpecSnapshotFiles(specsDir).map((file) => resolve(file));
  } catch {
    return true;
  }
  const currentSet = new Set(current);
  const seen = new Set<string>();
  for (const spec of evidence.specs) {
    if (
      !isRecord(spec) ||
      typeof spec.path !== "string" ||
      typeof spec.sha256 !== "string"
    ) {
      return true;
    }
    const file = resolveInput(cwd, spec.path);
    if (!currentSet.has(file) || seen.has(file)) return true;
    seen.add(file);
    try {
      const actual = createHash("sha256").update(readFileSync(file)).digest("hex");
      if (actual !== spec.sha256) return true;
    } catch {
      return true;
    }
  }
  return seen.size !== current.length;
}

function collectEvidence(
  options: BuildReportOptions,
  specsDir: string,
): EvidenceEntry[] {
  const entries: EvidenceEntry[] = [];
  if (options.ledger) {
    const label = options.ledger;
    const { path, raw } = readEvidenceRaw(options.cwd, "--ledger", label);
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ReportInputError(`--ledger ${label}: not valid JSON`);
    }
    const stale = ledgerEvidenceStale(value, options.cwd, specsDir);
    entries.push(...collectLedgerEvidence(value, path, options.cwd, label, stale));
  }
  if (options.report) {
    const label = options.report;
    const { path, raw } = readEvidenceRaw(options.cwd, "--report", label);
    entries.push(...collectReportEvidence(raw, path, options.cwd, label));
  }
  return entries;
}

function collectScenarios(specsDir: string): ScenarioEntry[] {
  const scenarios: ScenarioEntry[] = [];
  for (const file of collectMarkdownFiles(specsDir).sort()) {
    const capability = capabilityFromSpecPath(specsDir, file);
    for (const scenario of parseScenarios(file)) {
      scenarios.push({
        requirement: scenario.requirement ?? "",
        ...(capability ? { capability } : {}),
        name: scenario.name,
        tags: scenario.tags,
      });
    }
  }
  return scenarios;
}

function projectTestRoots(cwd: string): ReportTestRoot[] {
  const shape = diagnoseProjectShape(cwd);
  if (shape.invalid) throw new ReportInputError(shape.invalid.message);
  const roots: ReportTestRoot[] = [
    { suite: "web", dir: join(cwd, WEB_SUITE_ROOT) },
  ];
  if (shape.shape.apiCompanion) {
    roots.push({ suite: "api", dir: join(cwd, API_SUITE_ROOT) });
  }
  return roots;
}

function collectTests(
  cwd: string,
  change: string,
  roots: ReportTestRoot[],
): StaticTest[] {
  const tests: StaticTest[] = [];
  for (const root of roots) {
    const dir = join(root.dir, "changes", change);
    if (!existsSync(dir)) continue;
    for (const file of collectSpecFiles(dir).sort()) {
      for (const test of parseTestCases(file)) {
        tests.push({
          name: test.name,
          ...(test.titlePath ? { titlePath: test.titlePath } : {}),
          tags: test.tags,
          ...(test.bindings ? { bindings: test.bindings } : {}),
          file: relativePosix(cwd, test.file),
          suite: root.suite,
        });
      }
    }
  }
  return tests;
}

function fileMatches(staticFile: string, evidenceFile: string): boolean {
  const expected = posix(staticFile).replace(/^\.\//, "");
  const actual = posix(evidenceFile).replace(/^\.\//, "");
  return (
    expected === actual ||
    expected.endsWith(`/${actual}`) ||
    actual.endsWith(`/${expected}`)
  );
}

type EvidenceResolution =
  | { kind: "match"; status: EvidenceStatus; evidence: string }
  | { kind: "ambiguous"; status: "ambiguous"; evidence: string }
  | { kind: "mismatch"; status: "mismatch"; evidence: string }
  | { kind: "stale"; status: "stale"; evidence: string }
  | { kind: "none"; status: "unavailable"; evidence: "unavailable" };

const NO_EVIDENCE: EvidenceResolution = {
  kind: "none",
  status: UNAVAILABLE,
  evidence: UNAVAILABLE,
};

function fullTitle(title: string, titlePath?: string): string {
  if (!titlePath) return normalizeTitle(stripTags(title));
  return titlePath
    .split("›")
    .map((segment) => normalizeTitle(stripTags(segment)))
    .filter((segment) => segment.length > 0)
    .join("›");
}

function leafTitle(title: string, titlePath?: string): string {
  const parts = (titlePath ?? "").split("›");
  const leaf = title.trim() ? title : parts[parts.length - 1] ?? "";
  return normalizeTitle(stripTags(leaf));
}

function evidenceForTest(
  test: StaticTest,
  entries: EvidenceEntry[],
): EvidenceResolution {
  const expectedFull = fullTitle(test.name, test.titlePath);
  if (!expectedFull) return NO_EVIDENCE;
  const sameSuite = entries.filter((entry) => entry.suite === test.suite);
  const sameFile = sameSuite.filter((entry) => fileMatches(test.file, entry.file));
  const exact = sameFile.filter(
    (entry) => fullTitle(entry.title, entry.titlePath) === expectedFull,
  );
  if (exact.length > 0) {
    const current = exact.filter((entry) => !entry.stale);
    if (current.length === 1) {
      return { kind: "match", status: current[0].status, evidence: current[0].evidence };
    }
    if (current.length > 1) {
      return { kind: "ambiguous", status: "ambiguous", evidence: current[0].evidence };
    }
    return { kind: "stale", status: "stale", evidence: exact[0].evidence };
  }

  const expectedLeaf = leafTitle(test.name);
  if (expectedLeaf) {
    const mismatches = sameFile.filter(
      (entry) => leafTitle(entry.title, entry.titlePath) === expectedLeaf,
    );
    const mismatch = mismatches.find((entry) => !entry.stale) ?? mismatches[0];
    if (mismatch) {
      return { kind: "mismatch", status: "mismatch", evidence: mismatch.evidence };
    }
  }

  const moved =
    sameSuite.find(
      (entry) =>
        !entry.stale && fullTitle(entry.title, entry.titlePath) === expectedFull,
    ) ??
    sameSuite.find((entry) => fullTitle(entry.title, entry.titlePath) === expectedFull);
  if (moved) {
    return { kind: "stale", status: "stale", evidence: moved.evidence };
  }
  return NO_EVIDENCE;
}

export function buildReport(options: BuildReportOptions): ReportData {
  const specsDir =
    options.specsDir ??
    join(options.cwd, "openspec", "changes", options.change, "specs");
  if (!existsSync(specsDir)) {
    throw new ReportInputError(`change "${options.change}" not found`);
  }
  const roots = options.testRoots ?? projectTestRoots(options.cwd);
  const scenarios = collectScenarios(specsDir);
  const rules = mappingRules(scenarios);
  const evidence = collectEvidence(options, specsDir);
  const tests = collectTests(options.cwd, options.change, roots);

  const rows = scenarios.map((scenario) => {
    const mapping = mapScenarios([scenario], tests, rules);
    const mapped = mapping.unmapped.length === 0;
    const reason = mapping.unmapped[0]?.reason;
    const matches = tests.filter((test) =>
      matchesScenario(scenario, test, rules),
    );
    const resolved = matches.map((candidate) => ({
      candidate,
      resolution: evidenceForTest(candidate, evidence),
    }));
    const selected =
      resolved.find(({ resolution }) => resolution.kind === "match") ??
      resolved.find(({ resolution }) => resolution.kind !== "none");
    const outcome = selected?.resolution ?? NO_EVIDENCE;
    const test = selected?.candidate ?? matches[0];
    return {
      requirement: scenario.requirement,
      ...(scenario.capability ? { capability: scenario.capability } : {}),
      scenario: scenario.name,
      test: test ? `${test.name} (${test.file})` : UNAVAILABLE,
      mapping: mapped ? ("mapped" as const) : ("unmapped" as const),
      reason: reason ?? ("none" as const),
      lastStatus: outcome.status,
      evidence: outcome.evidence,
    };
  });

  return { change: options.change, rows };
}

export async function report(
  change: string | undefined,
  options: ReportOptions = {},
  deps: ReportDeps = {},
): Promise<number> {
  const cwd = process.cwd();
  if (!change) {
    const changes = listChanges(cwd);
    if (changes.length === 0) {
      console.error("  report: no OpenSpec changes found");
      return 2;
    }
    try {
      change = await (deps.changePrompt ?? defaultChangePrompt)(changes);
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "ExitPromptError") return 0;
      throw error;
    }
    if (!change) return 0;
  }

  let rendered: string;
  try {
    const data = buildReport({
      change,
      cwd,
      ledger: options.ledger,
      report: options.report,
    });
    rendered = options.json
      ? `${JSON.stringify(data, null, 2)}\n`
      : renderMarkdown(data);
  } catch (error) {
    if (error instanceof ReportInputError) {
      console.error(`  report: ${error.message}`);
      return 2;
    }
    throw error;
  }

  if (!options.out) {
    process.stdout.write(rendered);
    return 0;
  }
  const target = isAbsolute(options.out)
    ? resolve(options.out)
    : resolve(cwd, options.out);
  const rel = relative(cwd, target);
  if (rel.startsWith("..") || rel.startsWith(`${sep}..`)) {
    console.error("  report: --out must resolve inside the project");
    return 2;
  }
  if (existsSync(target) && !options.force) {
    console.error("  report: output file exists; use --force to overwrite");
    return 2;
  }
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, rendered, "utf-8");
  renameSync(tmp, target);
  console.log(`  report written to ${rel.split(sep).join("/")}`);
  return 0;
}

export function renderMarkdown(data: ReportData): string {
  const lines = [
    `# Traceability report — ${data.change}`,
    "",
    "| Requirement | Scenario | Test | Mapping | Reason | Last status | Evidence |",
    "|-------------|----------|------|---------|--------|-------------|----------|",
  ];
  for (const row of data.rows) {
    lines.push(
      `| ${escapeCell(row.requirement)} | ${escapeCell(row.scenario)} | ${escapeCell(row.test)} | ${row.mapping} | ${row.reason} | ${row.lastStatus} | ${escapeCell(row.evidence)} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function escapeCell(value: string): string {
  return value.replace(/\r\n|\r|\n/g, " ").replace(/\|/g, "\\|");
}
