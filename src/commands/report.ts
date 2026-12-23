import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "path";
import {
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
  matchesScenario,
  normalizeTitle,
  stripTags,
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

export interface ReportRow {
  requirement: string;
  scenario: string;
  test: string;
  mapping: "mapped" | "unmapped";
  reason: UnmappedReason | "none";
  lastStatus: EvidenceStatus | "unavailable";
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
  name: string;
  tags: string[];
}

interface StaticTest {
  name: string;
  tags: string[];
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

function collectEvidence(options: BuildReportOptions): EvidenceEntry[] {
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
    entries.push(...collectLedgerEvidence(value, path, options.cwd, label));
  }
  if (options.report) {
    const label = options.report;
    const { path, raw } = readEvidenceRaw(options.cwd, "--report", label);
    entries.push(...collectReportEvidence(raw, path, options.cwd, label));
  }
  return entries;
}

function scenarioRequirements(filePath: string): string[] {
  const requirements: string[] = [];
  const lines = readFileSync(filePath, "utf-8").split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const heading = /^###\s+Requirement:\s*(.+?)\s*$/.exec(lines[index]);
    if (heading) {
      const requirement = heading[1].trim();
      for (
        let scan = index + 1;
        scan < lines.length && !/^###\s+/.test(lines[scan]);
        scan++
      ) {
        if (/^####\s+Scenario:\s*/.test(lines[scan])) requirements.push(requirement);
      }
    }
  }
  return requirements;
}

function collectScenarios(specsDir: string): ScenarioEntry[] {
  const scenarios: ScenarioEntry[] = [];
  for (const file of collectMarkdownFiles(specsDir).sort()) {
    const requirements = scenarioRequirements(file);
    const parsed = parseScenarios(file);
    parsed.forEach((scenario, index) => {
      scenarios.push({
        requirement: requirements[index] ?? "",
        name: scenario.name,
        tags: scenario.tags,
      });
    });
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
          tags: test.tags,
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

function titleMatches(test: StaticTest, evidence: EvidenceEntry): boolean {
  const expected = normalizeTitle(stripTags(test.name));
  if (!expected) return false;
  const full = normalizeTitle(stripTags(evidence.titlePath ?? evidence.title));
  const leaf = normalizeTitle(stripTags(evidence.title));
  return full === expected || leaf === expected || full.endsWith(expected);
}

function evidenceForTest(
  test: StaticTest,
  entries: EvidenceEntry[],
): EvidenceEntry | undefined {
  const sameSuite = entries.filter((entry) => entry.suite === test.suite);
  const sameFile = sameSuite.filter((entry) =>
    fileMatches(test.file, entry.file),
  );
  const byFile = sameFile.find((entry) => titleMatches(test, entry));
  if (byFile) return byFile;
  return sameSuite.find((entry) => titleMatches(test, entry));
}

export function buildReport(options: BuildReportOptions): ReportData {
  const specsDir =
    options.specsDir ??
    join(options.cwd, "openspec", "changes", options.change, "specs");
  if (!existsSync(specsDir)) {
    throw new ReportInputError(`change "${options.change}" not found`);
  }
  const roots = options.testRoots ?? projectTestRoots(options.cwd);
  const evidence = collectEvidence(options);
  const scenarios = collectScenarios(specsDir);
  const tests = collectTests(options.cwd, options.change, roots);

  const rows = scenarios.map((scenario) => {
    const mapping = mapScenarios([scenario], tests);
    const mapped = mapping.unmapped.length === 0;
    const reason = mapping.unmapped[0]?.reason;
    const matches = tests.filter((test) => matchesScenario(scenario, test));
    const test = matches[0];
    const found = matches
      .map((candidate) => ({
        candidate,
        entry: evidenceForTest(candidate, evidence),
      }))
      .find((match) => match.entry);
    return {
      requirement: scenario.requirement,
      scenario: scenario.name,
      test: test ? `${test.name} (${test.file})` : UNAVAILABLE,
      mapping: mapped ? ("mapped" as const) : ("unmapped" as const),
      reason: reason ?? ("none" as const),
      lastStatus: found?.entry?.status ?? UNAVAILABLE,
      evidence: found?.entry?.evidence ?? UNAVAILABLE,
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
