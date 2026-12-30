/**
 * Scenario ledger: joins delta-spec scenarios, static test metadata and the
 * Playwright JSON results of one gate run. Rendering and file writing live
 * here so gate.ts only wires the data in.
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "fs";
import { dirname, isAbsolute, join, relative, resolve } from "path";
import {
  capabilityFromSpecPath,
  collectMarkdownFiles,
  collectSpecFiles,
  parseScenarios,
  parseTestCases,
} from "./coverage.js";
import type { FailureCause } from "./gate-attribution.js";
import type { LedgerEvidence } from "./gate-evidence.js";
import type {
  FailureCauseEntry,
  LedgerTestStatus,
  PlaywrightReportSummary,
} from "./gate-report.js";
import {
  mappingRules,
  matchesScenario,
  mapScenarios,
  normalizeTitle,
  stripTags,
  type MappingRules,
  type ScenarioBinding,
} from "./scenario-map.js";
import { API_SUITE_ROOT, WEB_SUITE_ROOT } from "../shared/index.js";

export type LedgerSuite = "web" | "api";

/** One suite's reports: first run always, retry only with `--repeat`. */
export interface LedgerRunInput {
  suite: LedgerSuite;
  first?: PlaywrightReportSummary;
  firstError?: string;
  retry?: PlaywrightReportSummary;
  retryError?: string;
}

export interface BuildLedgerInput {
  cwd: string;
  change: string;
  companion: boolean;
  runs: LedgerRunInput[];
  status: "ok" | "unavailable";
  reason?: string;
}

export interface LedgerTestEntry {
  title: string;
  /** Describe-block path plus leaf title; absent for top-level tests. */
  titlePath?: string;
  file: string;
  suite: LedgerSuite;
  project?: string;
  status: LedgerTestStatus;
  attempts: number;
  durationMs: number;
  /** Set when the executed test has no static counterpart. */
  source?: "report";
  cause?: FailureCause;
  evidence?: string;
  advice?: string;
}

export type LedgerScenarioTestStatus = LedgerTestStatus | "not-run";
export type LedgerScenarioStatus = LedgerScenarioTestStatus | "unmapped" | "mapped-not-run";

export interface LedgerScenarioEntry {
  scenario: string;
  spec: string;
  capability?: string;
  requirement?: string;
  status: LedgerScenarioStatus;
  tests: Array<{
    title: string;
    titlePath?: string;
    file: string;
    suite: LedgerSuite;
    project?: string;
    status: LedgerScenarioTestStatus;
  }>;
}

export interface Ledger {
  change: string;
  status: "ok" | "unavailable";
  reason?: string;
  suites: LedgerSuite[];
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
  scenarios: LedgerScenarioEntry[];
  tests: LedgerTestEntry[];
  evidence?: LedgerEvidence;
  unmappedScenarios: Array<{ scenario: string; reason: string }>;
  unmappedTests: Array<{
    title: string;
    titlePath?: string;
    file: string;
    suite: LedgerSuite;
    status: LedgerTestStatus;
  }>;
}

interface StaticTest {
  name: string;
  titlePath?: string;
  tags: string[];
  bindings?: ScenarioBinding[];
  relFile: string;
  suite: LedgerSuite;
}

interface BuiltTest extends LedgerTestEntry {
  tags: string[];
  bindings?: ScenarioBinding[];
}

interface MappedTest {
  title: string;
  titlePath?: string;
  file: string;
  suite: LedgerSuite;
  project?: string;
  status: LedgerScenarioTestStatus;
  tags: string[];
  bindings?: ScenarioBinding[];
  executed: boolean;
}

function posix(path: string): string {
  return path.split("\\").join("/");
}

/** Project-root-relative POSIX path, or undefined when outside the root. */
function relPosix(cwd: string, path: string): string | undefined {
  const rel = posix(relative(cwd, path));
  return rel.startsWith("..") ? undefined : rel;
}

function normalizeReportFile(file: string): string {
  return posix(file).replace(/^\.\//, "");
}

/** Report path relative to the project root; undefined when outside it. */
function reportFile(
  cwd: string,
  rootDir: string | undefined,
  file: string,
): string | undefined {
  if (isAbsolute(file)) return relPosix(cwd, file);
  if (rootDir) return relPosix(cwd, resolve(rootDir, file));
  const normalized = normalizeReportFile(file);
  return normalized === ".." || normalized.startsWith("../") ? undefined : normalized;
}

function fullTitleKey(title: string, titlePath?: string): string {
  if (!titlePath) return normalizeTitle(stripTags(title));
  const segments = titlePath
    .split("›")
    .map((segment) => normalizeTitle(stripTags(segment)))
    .filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments.join("›") : normalizeTitle(stripTags(title));
}

function reportKey(
  suite: LedgerSuite,
  file: string,
  project: string | undefined,
  title: string,
  titlePath: string | undefined,
): string {
  return `${suite}|${normalizeReportFile(file)}|${project ?? ""}|${fullTitleKey(title, titlePath)}`;
}

function fileMatches(staticRel: string, reportFile: string): boolean {
  const report = normalizeReportFile(reportFile);
  return staticRel === report || staticRel.endsWith(`/${report}`);
}

function collectStaticTests(
  cwd: string,
  change: string,
  companion: boolean,
): StaticTest[] {
  const roots: Array<{ suite: LedgerSuite; dir: string }> = [
    { suite: "web", dir: join(cwd, WEB_SUITE_ROOT, "changes", change) },
  ];
  if (companion) {
    roots.push({ suite: "api", dir: join(cwd, API_SUITE_ROOT, "changes", change) });
  }
  const tests: StaticTest[] = [];
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    for (const file of collectSpecFiles(root.dir).sort()) {
      const relFile = relPosix(cwd, file);
      if (!relFile) continue;
      for (const test of parseTestCases(file)) {
        tests.push({
          name: test.name,
          ...(test.titlePath ? { titlePath: test.titlePath } : {}),
          tags: test.tags,
          ...(test.bindings ? { bindings: test.bindings } : {}),
          relFile,
          suite: root.suite,
        });
      }
    }
  }
  return tests;
}

function collectScenarios(
  cwd: string,
  change: string,
): Array<{
  name: string;
  tags: string[];
  spec: string;
  capability?: string;
  requirement?: string;
}> {
  const specsDir = join(cwd, "openspec", "changes", change, "specs");
  if (!existsSync(specsDir)) return [];
  const out: Array<{
    name: string;
    tags: string[];
    spec: string;
    capability?: string;
    requirement?: string;
  }> = [];
  for (const file of collectMarkdownFiles(specsDir).sort()) {
    const spec = relPosix(cwd, file);
    if (!spec) continue;
    const capability = capabilityFromSpecPath(specsDir, file);
    for (const scenario of parseScenarios(file)) {
      out.push({
        name: scenario.name,
        tags: scenario.tags,
        spec,
        ...(capability ? { capability } : {}),
        ...(scenario.requirement ? { requirement: scenario.requirement } : {}),
      });
    }
  }
  return out;
}

function mergeTests(
  cwd: string,
  runs: LedgerRunInput[],
  statics: StaticTest[],
): BuiltTest[] {
  const byKey = new Map<string, BuiltTest>();
  const staticIndex = new Map<string, StaticTest[]>();
  for (const staticTest of statics) {
    const key = `${staticTest.suite}|${normalizeTitle(stripTags(staticTest.name))}`;
    const bucket = staticIndex.get(key);
    if (bucket) bucket.push(staticTest);
    else staticIndex.set(key, [staticTest]);
  }

  const add = (
    suite: LedgerSuite,
    test: PlaywrightReportSummary["tests"][number],
    file: string,
  ): BuiltTest => {
    // Prefer the exact full title path; fall back to a leaf match only when it
    // is unambiguous within this file.
    const byLeaf = (
      staticIndex.get(`${suite}|${normalizeTitle(stripTags(test.title))}`) ?? []
    ).filter((candidate) => fileMatches(candidate.relFile, file));
    const expectedPath = fullTitleKey(test.title, test.titlePath);
    const exactPath = byLeaf.filter(
      (candidate) => fullTitleKey(candidate.name, candidate.titlePath) === expectedPath,
    );
    const staticMatches = exactPath.length > 0 ? exactPath : byLeaf;
    const staticMatch =
      staticMatches.length === 1 ? staticMatches[0] : undefined;
    const tags = staticMatch ? staticMatch.tags : test.tags;
    return {
      title: test.title,
      ...(test.titlePath ? { titlePath: test.titlePath } : {}),
      file,
      suite,
      ...(test.project ? { project: test.project } : {}),
      status: test.status,
      attempts: test.attempts,
      durationMs: test.durationMs,
      tags,
      ...(staticMatch?.bindings ? { bindings: staticMatch.bindings } : {}),
      ...(staticMatch ? {} : { source: "report" as const }),
    };
  };

  for (const run of runs) {
    for (const test of run.first?.tests ?? []) {
      const file = reportFile(cwd, run.first?.rootDir, test.file);
      if (file === undefined) continue;
      const key = reportKey(
        run.suite,
        file,
        test.project,
        test.title,
        test.titlePath,
      );
      byKey.set(key, add(run.suite, test, file));
    }
  }

  for (const run of runs) {
    if (!run.retry) continue;
    const causes = new Map<string, FailureCauseEntry>();
    const ambiguousCauses = new Set<string>();
    for (const cause of run.retry.failureCauses) {
      const file = reportFile(cwd, run.retry.rootDir, cause.file);
      if (file === undefined) continue;
      const key = `${file}|${cause.project ?? ""}|${fullTitleKey(
        cause.title,
        cause.titlePath,
      )}`;
      // Two indistinguishable entries would stamp both tests with one cause.
      if (ambiguousCauses.has(key)) continue;
      if (causes.has(key)) {
        causes.delete(key);
        ambiguousCauses.add(key);
        continue;
      }
      causes.set(key, cause);
    }
    for (const test of run.retry.tests) {
      const file = reportFile(cwd, run.retry.rootDir, test.file);
      if (file === undefined) continue;
      const key = reportKey(
        run.suite,
        file,
        test.project,
        test.title,
        test.titlePath,
      );
      const prior = byKey.get(key);
      const merged = add(run.suite, test, file);
      if (prior) {
        merged.attempts += prior.attempts;
        merged.durationMs += prior.durationMs;
        // The rerun is a fresh process: a test that passes on its first rerun
        // attempt is reported as `expected`, not `flaky`, so the cross-run
        // failure only visible in the first report must set the state. A
        // rerun that skips the test gives no verdict and must not erase it.
        if (prior.status === "failed" && merged.status === "passed") {
          merged.status = "flaky";
        } else if (prior.status === "failed" && merged.status === "skipped") {
          merged.status = "failed";
        }
      }
      const cause = causes.get(
        `${file}|${test.project ?? ""}|${fullTitleKey(test.title, test.titlePath)}`,
      );
      if (cause) {
        merged.cause = cause.cause;
        merged.evidence = cause.evidence;
        merged.advice = cause.advice;
      }
      byKey.set(key, merged);
    }
  }

  return [...byKey.values()];
}

function aggregateStatus(tests: Array<{ status: LedgerTestStatus }>): LedgerTestStatus {
  if (tests.some((t) => t.status === "failed")) return "failed";
  if (tests.some((t) => t.status === "flaky")) return "flaky";
  if (tests.some((t) => t.status === "expected")) return "expected";
  if (tests.length > 0 && tests.every((t) => t.status === "skipped")) return "skipped";
  return "passed";
}

function mappingCandidates(built: BuiltTest[], statics: StaticTest[]): MappedTest[] {
  const candidates: MappedTest[] = built.map((test) => ({
    ...test,
    executed: true,
  }));
  const builtByKey = new Map<string, BuiltTest[]>();
  for (const test of built) {
    const key = `${test.suite}|${fullTitleKey(test.title, test.titlePath)}`;
    const bucket = builtByKey.get(key);
    if (bucket) bucket.push(test);
    else builtByKey.set(key, [test]);
  }
  const staticSeen = new Map<string, number>();
  for (const staticTest of statics) {
    const staticTitle = fullTitleKey(staticTest.name, staticTest.titlePath);
    const key = `${staticTest.suite}|${staticTest.relFile}|${staticTitle}`;
    const index = staticSeen.get(key) ?? 0;
    staticSeen.set(key, index + 1);
    // Compare the full describe path, so an executed sibling in another
    // describe cannot suppress an unexecuted static test with the same leaf.
    const executed = (
      builtByKey.get(`${staticTest.suite}|${staticTitle}`) ?? []
    ).filter((test) => fileMatches(staticTest.relFile, test.file));
    if (index < executed.length) continue;
    candidates.push({
      title: staticTest.name,
      ...(staticTest.titlePath ? { titlePath: staticTest.titlePath } : {}),
      file: staticTest.relFile,
      suite: staticTest.suite,
      status: "not-run",
      tags: staticTest.tags,
      ...(staticTest.bindings ? { bindings: staticTest.bindings } : {}),
      executed: false,
    });
  }
  return sortTests(candidates);
}

function sortTests<
  T extends { file: string; title: string; titlePath?: string; project?: string },
>(tests: T[]): T[] {
  return tests.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      normalizeTitle(stripTags(a.title)).localeCompare(normalizeTitle(stripTags(b.title))) ||
      (a.titlePath ?? "").localeCompare(b.titlePath ?? "") ||
      (a.project ?? "").localeCompare(b.project ?? ""),
  );
}

function toOutputTest(test: BuiltTest): LedgerTestEntry {
  const entry: LedgerTestEntry & {
    tags?: string[];
    bindings?: ScenarioBinding[];
  } = { ...test };
  delete entry.tags;
  delete entry.bindings;
  return entry;
}

function matchesBuilt(
  scenario: { name: string; tags: string[]; capability?: string; requirement?: string },
  test: MappedTest,
  rules: MappingRules,
): boolean {
  return matchesScenario(
    scenario,
    {
      name: test.title,
      tags: test.tags,
      ...(test.bindings ? { bindings: test.bindings } : {}),
    },
    rules,
  );
}

/** Build the ledger from one gate run; pure with respect to the filesystem read. */
export function buildLedger(input: BuildLedgerInput): Ledger {
  const scenarios = collectScenarios(input.cwd, input.change);
  const statics = collectStaticTests(input.cwd, input.change, input.companion);
  const built = sortTests(mergeTests(input.cwd, input.runs, statics));
  const candidates = mappingCandidates(built, statics);

  const rules = mappingRules(scenarios);
  const mappable = candidates.map((test) => ({
    name: test.title,
    tags: test.tags,
    ...(test.bindings ? { bindings: test.bindings } : {}),
  }));
  const mapped = scenarios.map((scenario) =>
    candidates.filter((test) => matchesBuilt(scenario, test, rules)),
  );

  const scenarioEntries: LedgerScenarioEntry[] = scenarios.map(
    (scenario, index) => {
      const matches = mapped[index];
      const executed = matches.filter(
        (test): test is MappedTest & { status: LedgerTestStatus } =>
          test.status !== "not-run",
      );
      const status: LedgerScenarioStatus =
        matches.length === 0
          ? "unmapped"
          : executed.length === 0
            ? "mapped-not-run"
            : aggregateStatus(executed);
      return {
        scenario: scenario.name,
        spec: scenario.spec,
        ...(scenario.capability ? { capability: scenario.capability } : {}),
        ...(scenario.requirement ? { requirement: scenario.requirement } : {}),
        status,
        tests: matches.map((test) => ({
          title: test.title,
          ...(test.titlePath ? { titlePath: test.titlePath } : {}),
          file: test.file,
          suite: test.suite,
          ...(test.project ? { project: test.project } : {}),
          status: test.status,
        })),
      };
    },
  );

  // Same-named scenarios in different capability specs are distinct rows.
  const unmappedScenarios = scenarios.flatMap((scenario, index) => {
    if (scenarioEntries[index].status !== "unmapped") return [];
    return [
      {
        scenario: scenario.name,
        reason:
          mapScenarios([scenario], mappable, rules).unmapped[0]?.reason ??
          "no-match",
      },
    ];
  });

  const matchedKeys = new Set<string>();
  for (const tests of mapped) {
    for (const test of tests) {
      if (!test.executed) continue;
      matchedKeys.add(
        reportKey(test.suite, test.file, test.project, test.title, test.titlePath),
      );
    }
  }
  const unmappedTests = built
    .filter(
      (test) =>
        !matchedKeys.has(
          reportKey(test.suite, test.file, test.project, test.title, test.titlePath),
        ),
    )
    .map((test) => ({
      title: test.title,
      ...(test.titlePath ? { titlePath: test.titlePath } : {}),
      file: test.file,
      suite: test.suite,
      status: test.status,
    }));

  const counts = {
    passed: built.filter((t) => t.status === "passed").length,
    failed: built.filter((t) => t.status === "failed").length,
    flaky: built.filter((t) => t.status === "flaky").length,
    expected: built.filter((t) => t.status === "expected").length,
    skipped: built.filter((t) => t.status === "skipped").length,
  };

  return {
    change: input.change,
    status: input.status,
    ...(input.reason ? { reason: input.reason } : {}),
    suites: [...new Set(input.runs.map((run) => run.suite))],
    summary: {
      scenarios: scenarios.length,
      mapped: scenarioEntries.filter((entry) => entry.status !== "unmapped").length,
      verified: scenarioEntries.filter((entry) => entry.status === "passed").length,
      tests: built.length,
      ...counts,
    },
    scenarios: scenarioEntries,
    tests: built.map(toOutputTest),
    unmappedScenarios,
    unmappedTests,
  };
}

function escapeCell(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ").replaceAll("|", "\\|");
}

function renderMarkdown(ledger: Ledger): string {
  const lines: string[] = [
    `# Scenario ledger — ${ledger.change}`,
    "",
    `Status: ${ledger.status}${ledger.reason ? ` (${ledger.reason})` : ""}`,
    `Suites: ${ledger.suites.length > 0 ? ledger.suites.join(", ") : "none"}`,
    `Scenarios: ${ledger.summary.scenarios} (${ledger.summary.mapped} mapped, ${ledger.summary.verified} verified) · Tests: ${ledger.summary.tests} (${ledger.summary.passed} passed, ${ledger.summary.failed} failed, ${ledger.summary.flaky} flaky, ${ledger.summary.expected} expected, ${ledger.summary.skipped} skipped)`,
    "",
  ];
  if (ledger.scenarios.length > 0) {
    lines.push("| Scenario | Status | Tests |", "| --- | --- | --- |");
    for (const scenario of ledger.scenarios) {
      const tests = scenario.tests
        .map(
          (test) =>
            `\`${escapeCell(test.file)}\` — ${escapeCell(test.titlePath ?? test.title)}`,
        )
        .join("<br>");
      lines.push(
        `| ${escapeCell(scenario.scenario)} | ${scenario.status} | ${tests || "—"} |`,
      );
    }
    lines.push("");
  }
  lines.push("## Unmapped scenarios", "");
  if (ledger.unmappedScenarios.length === 0) lines.push("—");
  for (const entry of ledger.unmappedScenarios) {
    lines.push(`- ${escapeCell(entry.scenario)} — ${entry.reason}`);
  }
  lines.push("", "## Unmapped tests", "");
  if (ledger.unmappedTests.length === 0) lines.push("—");
  for (const test of ledger.unmappedTests) {
    lines.push(
      `- ${test.suite} \`${escapeCell(test.file)}\` — ${escapeCell(
        test.titlePath ?? test.title,
      )} (${test.status})`,
    );
  }
  lines.push("", "## Evidence", "");
  const evidence = ledger.evidence;
  if (!evidence) {
    lines.push("—");
  } else {
    lines.push(`- Generated: ${escapeCell(evidence.generatedAt)}`);
    lines.push(`- Tool version: ${escapeCell(evidence.toolVersion)}`);
    lines.push(`- Command: \`${escapeCell(evidence.command).replaceAll("`", "'")}\``);
    if (evidence.git) {
      const parts = [
        evidence.git.commit ? `commit ${evidence.git.commit}` : "",
        evidence.git.dirty === undefined
          ? ""
          : `dirty ${evidence.git.dirty ? "yes" : "no"}`,
      ].filter(Boolean);
      lines.push(`- Git: ${parts.join(", ") || "—"}`);
    }
    if (evidence.specs.length === 0) {
      lines.push("- Specs: —");
    } else {
      lines.push("- Specs:");
      for (const spec of evidence.specs) {
        lines.push(
          `  - \`${escapeCell(spec.path)}\` — \`${spec.sha256 ?? "unavailable"}\``,
        );
      }
    }
    lines.push(
      `- Reports: ${evidence.reports.length > 0 ? evidence.reports.map((p) => `\`${escapeCell(p)}\``).join(", ") : "—"}`,
    );
    lines.push(
      `- Artifacts: ${evidence.artifacts.length > 0 ? evidence.artifacts.map((p) => `\`${escapeCell(p)}\``).join(", ") : "—"}`,
    );
    lines.push(`- Gate verdict: ${evidence.gate.verdict}`);
    for (const check of evidence.gate.checks) {
      lines.push(
        `  - ${check.name}: ${check.status}${check.reason ? ` — ${escapeCell(check.reason)}` : ""}`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

/** `<path>.json` unless the path already names a .json file; sibling .md. */
export function ledgerPaths(target: string): { jsonPath: string; mdPath: string } {
  const jsonPath = target.toLowerCase().endsWith(".json") ? target : `${target}.json`;
  return { jsonPath, mdPath: `${jsonPath.slice(0, -5)}.md` };
}

/** Returns an error message when the ledger option cannot be served. */
export function validateLedgerOption(
  ledger: string | undefined,
  hookMode: boolean,
  checks: readonly string[],
): string | null {
  if (ledger === undefined) return null;
  if (hookMode) return "--ledger is not supported with --hook";
  if (!checks.includes("e2e")) return "--ledger requires the e2e check";
  return null;
}

/**
 * An `ok` ledger needs every suite's first report and, where a rerun ran,
 * a usable rerun report. Anything less is `unavailable`: the run's verdict
 * stands, but the ledger must not present partial evidence as complete.
 */
function availability(
  runs: LedgerRunInput[],
  e2e: { status: string; reason?: string } | undefined,
): { status: "ok" | "unavailable"; reason?: string } {
  const problems: string[] = [];
  for (const run of runs) {
    if (!run.first) {
      problems.push(`${run.suite}: first-run report ${run.firstError ?? "missing"}`);
    } else if (run.retryError) {
      problems.push(`${run.suite}: rerun report ${run.retryError}`);
    }
  }
  if (problems.length > 0) {
    return { status: "unavailable", reason: problems.join("; ") };
  }
  if (runs.length === 0) {
    return {
      status: "unavailable",
      reason: e2e
        ? `e2e ${e2e.status}${e2e.reason ? `: ${e2e.reason}` : ""}`
        : "e2e did not run",
    };
  }
  return { status: "ok" };
}

export interface LedgerRunContext {
  cwd: string;
  change: string;
  companion: boolean;
  runs: LedgerRunInput[];
  e2e?: { status: string; reason?: string };
}

export interface LedgerRunRequest extends LedgerRunContext {
  target: string;
  evidence?: LedgerEvidence;
}

/** Build one run's ledger in memory, including `unavailable` classification. */
export function prepareRunLedger(request: LedgerRunContext): Ledger {
  const { status, reason } = availability(request.runs, request.e2e);
  return buildLedger({
    cwd: request.cwd,
    change: request.change,
    companion: request.companion,
    runs: request.runs,
    status,
    ...(reason ? { reason } : {}),
  });
}

/** Build and write one run's ledger pair; the caller maps `error` to exit 2. */
export function writeRunLedger(
  request: LedgerRunRequest,
): { jsonPath: string; mdPath: string } | { error: string } {
  const ledger = prepareRunLedger(request);
  return writeLedger(
    request.cwd,
    request.target,
    request.evidence ? { ...ledger, evidence: request.evidence } : ledger,
  );
}

function replaceFile(tmp: string, target: string): void {
  try {
    renameSync(tmp, target);
  } catch {
    rmSync(target, { force: true });
    renameSync(tmp, target);
  }
}

/**
 * Write both files as a pair. On any failure the outputs from this run are
 * removed so a half-written ledger never looks valid.
 */
export function writeLedger(
  cwd: string,
  target: string,
  ledger: Ledger,
): { jsonPath: string; mdPath: string } | { error: string } {
  const paths = ledgerPaths(resolve(cwd, target));
  const jsonTmp = `${paths.jsonPath}.tmp-${process.pid}`;
  const mdTmp = `${paths.mdPath}.tmp-${process.pid}`;
  let jsonReplaced = false;
  try {
    mkdirSync(dirname(paths.jsonPath), { recursive: true });
    writeFileSync(jsonTmp, `${JSON.stringify(ledger, null, 2)}\n`, "utf-8");
    writeFileSync(mdTmp, renderMarkdown(ledger), "utf-8");
    replaceFile(jsonTmp, paths.jsonPath);
    jsonReplaced = true;
    replaceFile(mdTmp, paths.mdPath);
    return paths;
  } catch (err) {
    // Remove this run's artifacts; a ledger that was already there before the
    // run stays untouched unless its rename had already gone through. Once the
    // JSON was replaced, a stale Markdown must go too so the pair never mixes.
    const leftovers = jsonReplaced
      ? [jsonTmp, mdTmp, paths.jsonPath, paths.mdPath]
      : [jsonTmp, mdTmp];
    for (const path of leftovers) {
      try {
        rmSync(path, { force: true });
      } catch {
        // Leave whatever blocks removal in place.
      }
    }
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
