import { existsSync, readFileSync, readdirSync } from "fs";
import { join, isAbsolute, relative, sep } from "path";
import chalk from "chalk";
import {
  API_SUITE_ROOT,
  TIMEOUT,
  WEB_SUITE_ROOT,
  diagnoseProjectShape,
} from "../shared/index.js";
import { execFileSync } from "../shared/exec.js";
import {
  extractTags,
  mapScenarios,
  normalizeTitle,
  stripTags,
  type ScenarioBinding,
  type UnmappedScenario,
} from "./scenario-map.js";
import { extractTestBindings } from "./spec-directives.js";

// ─── Types ────────────────────────────────────────────────────────────

interface CoverageChange {
  name: string;
  testCount: number;
  specScenarioCount: number;
  matchedScenarioCount: number;
  coveragePct: number;
  uncoveredScenarios: string[];
  /** Deterministic misses with reasons. */
  unmapped: UnmappedScenario[];
  /** Keyword/substring near-misses; advisory only, never counted as covered. */
  advisory: UnmappedScenario[];
  coveredRoutes: string[];
  uncoveredRoutes: string[];
  /** Present when more than one suite root was scanned. */
  layers?: CoverageLayer[];
}

interface CoverageLayer {
  layer: "web" | "api";
  testCount: number;
  matchedScenarioCount: number;
  coveragePct: number;
}

interface CoverageReport {
  changes: CoverageChange[];
  overallTestCount: number;
  overallScenarioCount: number;
  overallMatchedCount: number;
  overallCoveragePct: number;
  orphanedTests: string[];
  recommendations: string[];
}

interface Scenario {
  name: string;
  tags: string[];
  routes: string[];
  file: string;
  requirement?: string;
  capability?: string;
}

interface TestCase {
  name: string;
  titlePath?: string;
  tags: string[];
  bindings?: ScenarioBinding[];
  routes: string[];
  file: string;
}

// ─── Main Entry Point ─────────────────────────────────────────────────

export async function coverage(
  changeName?: string,
  opts?: { json?: boolean; failUnder?: string; plan?: string; requireMapped?: boolean },
): Promise<number> {
  const projectRoot = process.cwd();

  if (opts?.requireMapped) {
    const reject = (message: string): number => {
      if (opts.json) console.log(JSON.stringify({ error: message }));
      else console.error(`  coverage: ${message}\n`);
      return 2;
    };
    if (opts.plan !== undefined) {
      return reject("--require-mapped cannot be combined with --plan");
    }
    if (!changeName) {
      return reject("--require-mapped requires a change name");
    }
    return strictCoverage(changeName, projectRoot, opts);
  }

  // `--plan` swaps the analysis entirely: it checks a test plan against the
  // delta spec's scenarios and needs neither tests/playwright nor a test run.
  if (opts?.plan !== undefined) {
    return planGate(changeName, opts.plan, projectRoot, opts.json);
  }

  const shapeReport = diagnoseProjectShape(projectRoot);
  if (shapeReport.invalid) {
    console.error(chalk.red(`\n  ✗ ${shapeReport.invalid.message}\n`));
    return 2;
  }
  const { shape } = shapeReport;
  const noInput = (message: string): number => {
    if (opts?.failUnder !== undefined) {
      if (opts.json) console.log(JSON.stringify({ error: message }));
      else console.error(chalk.red(`\n  ✗ ${message}\n`));
      return 2;
    }
    console.log(chalk.yellow(`  ${message}\n`));
    return 0;
  };

  const changesDir = join(projectRoot, "openspec", "changes");
  const roots: Array<{ layer: "web" | "api"; dir: string }> = [];
  const webRoot = join(projectRoot, WEB_SUITE_ROOT);
  if (existsSync(webRoot)) roots.push({ layer: "web", dir: webRoot });
  if (shape.apiCompanion) {
    const apiRoot = join(projectRoot, API_SUITE_ROOT);
    if (existsSync(apiRoot)) roots.push({ layer: "api", dir: apiRoot });
  }

  if (roots.length === 0) {
    return noInput(
      "tests/playwright/ (or the API companion) not found. Run `openspec-pw init` first.",
    );
  }

  if (!opts?.json) console.log(chalk.blue("\n📊 OpenSpec Playwright: Coverage Analysis\n"));

  // 1. Get all OpenSpec change names
  const changeNames = await getChangeNames(projectRoot);

  if (changeNames.length === 0) {
    return noInput("No OpenSpec changes found. Run `openspec init` first.");
  }

  // Filter to single change if requested
  const targetChanges = changeName
    ? changeNames.filter((n) => n === changeName)
    : changeNames;

  if (changeName && targetChanges.length === 0) {
    return noInput(`Change "${changeName}" not found.`);
  }

  // 2. Collect test files from every suite root
  const testFiles = roots.flatMap((root) =>
    collectTestFiles(root.dir).map((file) => ({ file, root })),
  );

  // 3. Analyze each change
  const changes: CoverageChange[] = [];
  const orphanedTests: string[] = [];
  const allRecommendations: string[] = [];

  for (const name of targetChanges) {
    const change =
      roots.length > 1
        ? analyzeChangeAcrossSuites(name, roots, changesDir)
        : analyzeChange(name, projectRoot, roots[0].dir, changesDir, []);
    changes.push(change);

    if (change.coveragePct === 0 && change.specScenarioCount > 0) {
      allRecommendations.push(`Add tests for "${name}" (${change.specScenarioCount} scenarios uncovered)`);
    }
  }

  // 4. Detect orphaned tests (test file with no matching change)
  for (const { file, root } of testFiles) {
    const rel = relative(root.dir, file).split(sep).join("/");
    const match = rel.match(/^changes\/([^/]+)\//);
    if (match && !changeNames.includes(match[1])) {
      orphanedTests.push(roots.length > 1 ? `${root.layer}: ${rel}` : rel);
    }
  }

  if (orphanedTests.length > 0) {
    allRecommendations.push(`${orphanedTests.length} orphaned test(s) — no matching OpenSpec change`);
  }

  // 5. Compute overall stats
  const overall = computeOverall(changes, orphanedTests, allRecommendations);

  // 6. Render
  if (opts?.json) {
    console.log(JSON.stringify(overall, null, 2));
  } else {
    renderReport(overall);
  }

  // 7. Optional threshold. Without --fail-under the command stays report-only.
  return coverageExitCode(overall.overallCoveragePct, opts?.failUnder);
}

/** Threshold decision for `--fail-under`. No flag means "never fail". */
export function coverageExitCode(overallPct: number, failUnder?: string): number {
  if (failUnder === undefined) return 0;
  const min = Number.parseFloat(failUnder);
  if (Number.isNaN(min)) return 1;
  return overallPct < min ? 1 : 0;
}

// ─── Strict mapping (`coverage --require-mapped`) ─────────────────────

/**
 * Per-scenario deterministic check. It deliberately does not reuse the report
 * path's "no suites" / "no changes" early returns: those turn a broken
 * environment into a green gate.
 */
function strictCoverage(
  changeName: string,
  projectRoot: string,
  opts: { json?: boolean; failUnder?: string },
): number {
  const fail = (message: string): number => {
    if (opts.json) console.log(JSON.stringify({ change: changeName, error: message }));
    else console.error(`  ${message}`);
    return 2;
  };

  const shapeReport = diagnoseProjectShape(projectRoot);
  if (shapeReport.invalid) return fail(shapeReport.invalid.message);
  const { shape } = shapeReport;

  const changeDir = join(projectRoot, "openspec", "changes", changeName);
  if (!existsSync(changeDir)) return fail(`change "${changeName}" not found`);

  const specsDir = join(changeDir, "specs");
  if (!existsSync(specsDir)) {
    return fail(
      `change "${changeName}" has no delta specs — write them first or drop --require-mapped`,
    );
  }

  let specFiles: string[];
  let scenarios: Scenario[];
  try {
    specFiles = collectMarkdownFiles(specsDir);
    scenarios = specFiles.length > 0 ? readSpecScenarios(specsDir) : [];
  } catch (error) {
    return fail(`failed to read delta specs for "${changeName}": ${errorMessage(error)}`);
  }
  if (specFiles.length === 0) {
    return fail(`change "${changeName}" has no delta specs — write them first or drop --require-mapped`);
  }

  const roots: Array<{ layer: "web" | "api"; dir: string }> = [];
  const webRoot = join(projectRoot, WEB_SUITE_ROOT);
  if (existsSync(webRoot)) roots.push({ layer: "web", dir: webRoot });
  if (shape.apiCompanion) {
    const apiRoot = join(projectRoot, API_SUITE_ROOT);
    if (existsSync(apiRoot)) roots.push({ layer: "api", dir: apiRoot });
  }

  const tests = roots.flatMap((root) =>
    collectSpecFiles(join(root.dir, "changes", changeName)).flatMap((file) =>
      parseTestCases(file),
    ),
  );

  if (scenarios.length === 0) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            change: changeName,
            scenarioCount: 0,
            mappedCount: 0,
            unmapped: [],
            advisory: [],
            coveragePct: 0,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`  ${changeName}: no scenarios to check.\n`);
    }
    return 0;
  }

  const mapping = mapScenarios(scenarios, tests);
  // The threshold must measure the same number the strict report shows;
  // matching it to the fuzzy percentage would fail fully mapped changes.
  const pct = Math.round((mapping.mapped.length / scenarios.length) * 100);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          change: changeName,
          scenarioCount: scenarios.length,
          mappedCount: mapping.mapped.length,
          unmapped: mapping.unmapped,
          advisory: mapping.advisory,
          coveragePct: pct,
        },
        null,
        2,
      ),
    );
  } else {
    renderStrictReport(changeName, scenarios.length, mapping, roots.length > 0);
  }

  if (mapping.unmapped.length > 0) return 1;
  return coverageExitCode(pct, opts.failUnder);
}

function renderStrictReport(
  changeName: string,
  total: number,
  mapping: ReturnType<typeof mapScenarios>,
  hasSuite: boolean,
): void {
  console.log(chalk.blue("\n📊 OpenSpec Playwright: Scenario Mapping\n"));
  console.log(`  ${changeName}: scenario-mapped ${mapping.mapped.length}/${total}`);
  if (mapping.unmapped.length === 0) {
    console.log(chalk.green("  ✓ Every scenario has a deterministic mapping"));
  } else {
    console.log(chalk.red(`\n  Unmapped (${mapping.unmapped.length}):`));
    for (const entry of mapping.unmapped) {
      console.log(chalk.red(`    ✗ ${entry.scenario} — ${entry.reason}`));
    }
    console.log("  Add a tag unique to this scenario, make the title unique and exact, or bind duplicate titles with `// spec: capability#requirement`.");
    if (!hasSuite) {
      console.log("  No suite root contains tests for this change yet.");
    }
  }
  if (mapping.advisory.length > 0) {
    console.log(chalk.yellow(`\n  Advisory matches (${mapping.advisory.length}) — not counted as covered:`));
    for (const entry of mapping.advisory) {
      console.log(chalk.gray(`    ~ ${entry.scenario} — ${entry.reason}`));
    }
  }
  console.log();
}

// ─── Plan coverage (the deterministic gate behind `e2e --auto`) ────────

/** Markdown lines after removing HTML comments and fenced code blocks. */
function visibleMarkdownLines(text: string): string[] {
  const lines: string[] = [];
  let current = "";
  let i = 0;
  let inComment = false;
  let inlineCode = 0;
  let fence: { char: string; length: number } | null = null;

  const flush = () => {
    if (current.trim()) lines.push(current);
    current = "";
    inlineCode = 0;
  };

  while (i < text.length) {
    if (fence) {
      const lineEnd = text.indexOf("\n", i);
      const end = lineEnd === -1 ? text.length : lineEnd;
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(text.slice(i, end));
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        fence = null;
      }
      i = lineEnd === -1 ? text.length : lineEnd + 1;
      continue;
    }
    const atLineStart = i === 0 || text[i - 1] === "\n";
    if (atLineStart) {
      const lineEnd = text.indexOf("\n", i);
      const end = lineEnd === -1 ? text.length : lineEnd;
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text.slice(i, end));
      if (open && (open[1][0] === "~" || !open[2].includes("`"))) {
        flush();
        fence = { char: open[1][0], length: open[1].length };
        i = lineEnd === -1 ? text.length : lineEnd + 1;
        continue;
      }
    }
    if (inComment) {
      const close = text.indexOf("-->", i);
      if (close === -1) {
        i = text.length;
        break;
      }
      inComment = false;
      i = close + 3;
      continue;
    }
    if (text[i] === "`") {
      let end = i;
      while (end < text.length && text[end] === "`") end++;
      const ticks = end - i;
      if (inlineCode === 0) inlineCode = ticks;
      else if (inlineCode === ticks) inlineCode = 0;
      current += text.slice(i, end);
      i = end;
      continue;
    }
    if (inlineCode === 0 && text.startsWith("<!--", i)) {
      inComment = true;
      i += 4;
      continue;
    }
    if (text[i] === "\n") flush();
    else current += text[i];
    i++;
  }
  flush();
  return lines;
}

export function planCoverage(
  scenarios: string[],
  planText: string,
): { covered: string[]; missing: string[] } {
  const lines = visibleMarkdownLines(planText)
    .map((line) => normalizeTitle(line))
    .filter((line) => line.length > 0);
  const covered: string[] = [];
  const missing: string[] = [];
  for (const scenario of scenarios) {
    const title = normalizeTitle(scenario);
    if (title.length > 0 && lines.some((line) => line.includes(title))) {
      covered.push(scenario);
    } else {
      missing.push(scenario);
    }
  }
  return { covered, missing };
}

interface ScenarioTitleRead {
  titles: string[];
  error?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readScenarioTitles(specsDir: string): ScenarioTitleRead {
  const titles: string[] = [];
  let files: string[];
  try {
    files = collectMarkdownFiles(specsDir);
  } catch (error) {
    return { titles: [], error: errorMessage(error) };
  }
  if (files.length === 0) {
    return { titles: [], error: "no delta specs found" };
  }
  for (const file of files.sort()) {
    let content: string;
    try {
      content = readFileSync(file, "utf-8");
    } catch (error) {
      return { titles: [], error: `${file}: ${errorMessage(error)}` };
    }
    for (const line of content.split("\n")) {
      const match = /^####\s+Scenario:\s*(.+?)\s*$/.exec(line);
      if (match) titles.push(match[1]);
    }
  }
  return { titles };
}

/** Every `#### Scenario: <title>` across a change's delta spec files. */
export function extractScenarioTitles(specsDir: string): string[] {
  return readScenarioTitles(specsDir).titles;
}

/**
 * `coverage --plan <file>`: the autonomous e2e mode replaces the human plan
 * approval with this. Missing inputs cannot decide (2); only an explicit
 * zero-scenario delta spec passes without a plan.
 */
function planGate(
  changeName: string | undefined,
  planPath: string,
  projectRoot: string,
  json?: boolean,
): number {
  const fail = (payload: Record<string, unknown>, message: string): number => {
    if (json) console.log(JSON.stringify(payload));
    else console.error(`  ${message}`);
    return 2;
  };
  if (!changeName) {
    return fail(
      { error: "coverage --plan requires a change name" },
      "coverage --plan requires a change name",
    );
  }
  const changeDir = join(projectRoot, "openspec", "changes", changeName);
  if (!existsSync(changeDir)) {
    return fail(
      { change: changeName, error: `change "${changeName}" not found` },
      `change "${changeName}" not found`,
    );
  }
  const specsDir = join(changeDir, "specs");
  if (!existsSync(specsDir)) {
    return fail(
      { change: changeName, error: `change "${changeName}" has no delta specs` },
      `change "${changeName}" has no delta specs`,
    );
  }
  const { titles: scenarios, error: specError } = readScenarioTitles(specsDir);
  if (specError) {
    return fail(
      {
        change: changeName,
        error: `failed to read delta specs for "${changeName}": ${specError}`,
      },
      `failed to read delta specs for "${changeName}": ${specError}`,
    );
  }
  const resolved = isAbsolute(planPath) ? planPath : join(projectRoot, planPath);
  if (!existsSync(resolved)) {
    return fail(
      {
        change: changeName,
        plan: planPath,
        error: `test plan not found: ${planPath}`,
      },
      `test plan not found: ${planPath}`,
    );
  }
  let planText: string;
  try {
    planText = readFileSync(resolved, "utf-8");
  } catch (error) {
    return fail(
      {
        change: changeName,
        plan: planPath,
        error: `cannot read test plan ${planPath}: ${errorMessage(error)}`,
      },
      `cannot read test plan ${planPath}: ${errorMessage(error)}`,
    );
  }

  if (scenarios.length === 0) {
    if (json) console.log(JSON.stringify({ change: changeName, scenarios: 0, missing: [] }));
    else console.log(chalk.yellow(`  No scenarios in "${changeName}" — nothing to check.\n`));
    return 0;
  }

  const { covered, missing } = planCoverage(scenarios, planText);
  if (json) {
    console.log(JSON.stringify({ change: changeName, total: scenarios.length, covered: covered.length, missing }));
  } else {
    console.log(chalk.blue("\n📋 OpenSpec Playwright: Plan Coverage\n"));
    console.log(`  ${covered.length}/${scenarios.length} scenarios planned in ${planPath}`);
    if (missing.length > 0) {
      console.log(chalk.red(`\n  Missing (${missing.length}):`));
      for (const m of missing) console.log(chalk.red(`    ✗ ${m}`));
    } else {
      console.log(chalk.green("  ✓ Every scenario has a planned case"));
    }
    console.log();
  }
  return missing.length > 0 ? 1 : 0;
}

// ─── Analysis Functions ───────────────────────────────────────────────

export function analyzeChange(
  name: string,
  _projectRoot: string,
  testsDir: string,
  changesDir: string,
  _allTestFiles: string[],
): CoverageChange {
  // Spec dir: openspec/changes/<name>/specs/
  const specDir = join(changesDir, name, "specs");
  // Test dir: tests/playwright/changes/<name>/
  const changeTestDir = join(testsDir, "changes", name);

  // Parse spec scenarios
  const scenarios = readSpecScenarios(specDir);

  // Parse test cases
  const tests: TestCase[] = [];
  if (existsSync(changeTestDir)) {
    const files = collectSpecFiles(changeTestDir);
    for (const tf of files) {
      tests.push(...parseTestCases(tf));
    }
  }

  // Route extraction
  const specRoutes = extractRoutes(scenarios.map((s) => s.routes).flat());
  const testRoutes = extractRoutes(tests.map((t) => t.routes).flat());

  // L2 — Route match: spec routes covered by test routes
  const coveredRoutes = specRoutes.filter((r) =>
    testRoutes.some((tr) => tr === r || tr.startsWith(r)),
  );
  const uncoveredRoutes = specRoutes.filter(
    (r) => !coveredRoutes.includes(r),
  );

  const mapping = mapScenarios(scenarios, tests);
  const matchedCount = mapping.mapped.length;

  const totalScenarios = scenarios.length || 1; // avoid div-by-zero
  const pct = Math.round((matchedCount / totalScenarios) * 100);

  return {
    name,
    testCount: tests.length,
    specScenarioCount: scenarios.length,
    matchedScenarioCount: matchedCount,
    coveragePct: pct,
    uncoveredScenarios: mapping.unmapped.map((entry) => entry.scenario),
    unmapped: mapping.unmapped,
    advisory: mapping.advisory,
    coveredRoutes,
    uncoveredRoutes,
  };
}

/**
 * Scan every suite root for one change. Scenarios are counted once and match
 * against the union of both suites; `layers` reports what each suite
 * contributed, so a Web-only API change does not inflate the Web count.
 */
export function analyzeChangeAcrossSuites(
  name: string,
  roots: Array<{ layer: "web" | "api"; dir: string }>,
  changesDir: string,
): CoverageChange {
  const specDir = join(changesDir, name, "specs");
  const scenarios = readSpecScenarios(specDir);

  const allTests: TestCase[] = [];
  const layers: CoverageLayer[] = [];
  for (const root of roots) {
    const changeTestDir = join(root.dir, "changes", name);
    const tests: TestCase[] = [];
    if (existsSync(changeTestDir)) {
      for (const tf of collectSpecFiles(changeTestDir)) {
        tests.push(...parseTestCases(tf));
      }
    }
    allTests.push(...tests);
    const layerMatch = mapScenarios(scenarios, tests);
    layers.push({
      layer: root.layer,
      testCount: tests.length,
      matchedScenarioCount: layerMatch.mapped.length,
      coveragePct:
        scenarios.length > 0
          ? Math.round((layerMatch.mapped.length / scenarios.length) * 100)
          : 0,
    });
  }

  const specRoutes = extractRoutes(scenarios.map((s) => s.routes).flat());
  const testRoutes = extractRoutes(allTests.map((t) => t.routes).flat());
  const coveredRoutes = specRoutes.filter((r) =>
    testRoutes.some((tr) => tr === r || tr.startsWith(r)),
  );
  const uncoveredRoutes = specRoutes.filter((r) => !coveredRoutes.includes(r));

  const mapping = mapScenarios(scenarios, allTests);
  const matchedCount = mapping.mapped.length;
  const totalScenarios = scenarios.length || 1;

  return {
    name,
    testCount: allTests.length,
    specScenarioCount: scenarios.length,
    matchedScenarioCount: matchedCount,
    coveragePct: Math.round((matchedCount / totalScenarios) * 100),
    uncoveredScenarios: mapping.unmapped.map((entry) => entry.scenario),
    unmapped: mapping.unmapped,
    advisory: mapping.advisory,
    coveredRoutes,
    uncoveredRoutes,
    layers,
  };
}

export function computeOverall(
  changes: CoverageChange[],
  orphanedTests: string[],
  recommendations: string[],
): CoverageReport {
  const totalScenarios = changes.reduce((s, c) => s + c.specScenarioCount, 0);
  const totalMatched = changes.reduce((s, c) => s + c.matchedScenarioCount, 0);
  const totalTests = changes.reduce((s, c) => s + c.testCount, 0);

  return {
    changes,
    overallTestCount: totalTests,
    overallScenarioCount: totalScenarios,
    overallMatchedCount: totalMatched,
    overallCoveragePct: totalScenarios > 0
      ? Math.round((totalMatched / totalScenarios) * 100)
      : 0,
    orphanedTests,
    recommendations,
  };
}

// ─── Parsing Helpers ──────────────────────────────────────────────────

export function capabilityFromSpecPath(specsDir: string, filePath: string): string {
  const rel = relative(specsDir, filePath).split(sep).join("/");
  return rel === "spec.md" ? "" : rel.replace(/\/spec\.md$/, "");
}

function readSpecScenarios(specsDir: string): Scenario[] {
  if (!existsSync(specsDir)) return [];
  const scenarios: Scenario[] = [];
  for (const file of collectMarkdownFiles(specsDir)) {
    const capability = capabilityFromSpecPath(specsDir, file);
    for (const scenario of parseScenarios(file)) {
      scenarios.push({ ...scenario, ...(capability ? { capability } : {}) });
    }
  }
  return scenarios;
}

export function parseScenarios(filePath: string): Scenario[] {
  const content = readFileSync(filePath, "utf-8");
  const scenarios: Scenario[] = [];
  const lines = content.split("\n");
  let currentRequirement = "";

  let currentScenario: Partial<Scenario> | null = null;
  let descriptionLines: string[] = [];

  for (const line of lines) {
    const requirementMatch = /^###\s+Requirement:\s*(.+?)\s*$/.exec(line);
    if (requirementMatch) currentRequirement = requirementMatch[1].trim();
    const scenarioMatch = line.match(/^#### Scenario:\s*(.+)/);
    if (scenarioMatch) {
      if (currentScenario) {
        scenarios.push(buildScenario(currentScenario, descriptionLines));
      }
      // Capture inline tags, then strip from name. A heading that is only a tag
      // keeps the raw text, so the scenario stays visible instead of vanishing.
      const rawName = scenarioMatch[1].trim();
      currentScenario = {
        name: stripTags(rawName) || rawName,
        tags: extractTags(rawName),
        requirement: currentRequirement,
        routes: [],
      };
      descriptionLines = [];
      continue;
    }

    // A requirement heading ends this scenario; without it, tags in the next
    // requirement's prose would leak into the previous scenario.
    if (currentScenario && /^#{1,3}\s/.test(line)) {
      scenarios.push(buildScenario(currentScenario, descriptionLines));
      currentScenario = null;
      descriptionLines = [];
      continue;
    }

    if (currentScenario) {
      descriptionLines.push(line);
    }
  }

  if (currentScenario) {
    scenarios.push(buildScenario(currentScenario, descriptionLines));
  }

  return scenarios;
}

/** Tags in fenced or inline code examples are documentation, not contract. */
function stripFencedText(text: string): string {
  let inFence = false;
  const kept = text.split("\n").filter((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return false;
    }
    return !inFence;
  });
  return kept.join("\n").replace(/`[^`\n]*`/g, " ");
}

function buildScenario(sc: Partial<Scenario>, descLines: string[]): Scenario {
  const fullText = descLines.join(" ");
  const proseText = stripFencedText(descLines.join("\n"));

  // Merge inline tags (already parsed) with description tags
  const tags = [...new Set([...(sc.tags ?? []), ...extractTags(proseText)])];

  // Extract routes
  const routes = extractRoutesFromText(fullText);

  return {
    name: sc.name ?? "",
    ...(sc.requirement ? { requirement: sc.requirement } : {}),
    tags,
    routes,
    file: "",
  };
}

const REGEX_PREFIX_CHARS = new Set("([{,;:=!&|?+-*%~^<>");
const REGEX_PREFIX_WORDS = new Set([
  "return",
  "case",
  "throw",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "yield",
  "await",
]);

function regexStartsAt(source: string, index: number): boolean {
  let i = index - 1;
  while (i >= 0 && /\s/.test(source[i])) i--;
  if (i < 0) return true;
  if (REGEX_PREFIX_CHARS.has(source[i])) return true;
  if (!/[A-Za-z_$]/.test(source[i])) return false;
  let start = i;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(source[start])) start--;
  return REGEX_PREFIX_WORDS.has(source.slice(start + 1, i + 1));
}

/** Returns the index just past a regex literal, or -1 when the slash is division. */
function skipRegex(source: string, index: number): number {
  if (!regexStartsAt(source, index)) return -1;
  let inClass = false;
  for (let i = index + 1; i < source.length; i++) {
    const char = source[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === "\n") return -1;
    if (inClass) {
      if (char === "]") inClass = false;
      continue;
    }
    if (char === "[") inClass = true;
    else if (char === "/") return i + 1;
  }
  return -1;
}

/** Replace comment text with spaces while preserving offsets and line breaks. */
function stripComments(source: string): string {
  const out = source.split("");
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (char === "/" && next === "/") {
      out[i] = out[i + 1] = " ";
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        out[i] = " ";
        i++;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      out[i] = out[i + 1] = " ";
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < source.length) {
        out[i] = out[i + 1] = " ";
        i += 2;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") i++;
        else if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (char === "/") {
      const end = skipRegex(source, i);
      if (end > 0) {
        i = end;
        continue;
      }
    }
    i++;
  }
  return out.join("");
}

/** Replace string/template/regex contents with spaces, preserving offsets and newlines. */
function maskLiterals(source: string): string {
  const out = source.split("");
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") {
          if (source[i] !== "\n") out[i] = " ";
          i++;
          if (i < source.length && source[i] !== "\n") out[i] = " ";
          i++;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        if (source[i] !== "\n") out[i] = " ";
        i++;
      }
      continue;
    }
    if (char === "/") {
      const end = skipRegex(source, i);
      if (end > 0) {
        for (let j = i + 1; j < end - 1; j++) {
          if (source[j] !== "\n") out[j] = " ";
        }
        i = end;
        continue;
      }
    }
    i++;
  }
  return out.join("");
}

function readQuoted(source: string, start: number): string | null {
  const quote = source[start];
  if (quote !== "'" && quote !== '"' && quote !== "`") return null;
  let value = "";
  for (let i = start + 1; i < source.length; i++) {
    const char = source[i];
    if (char === "\\") {
      value += source[++i] ?? "";
    } else if (char === quote) {
      return value;
    } else {
      value += char;
    }
  }
  return null;
}

/** Split a call's arguments at top-level commas, including nested calls/objects. */
function callArguments(source: string, openParen: number): string[] {
  let depth = 0;
  let start = openParen + 1;
  const parts: string[] = [];
  for (let i = openParen; i < source.length; i++) {
    const char = source[i];
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") i++;
        else if (source[i] === quote) break;
        i++;
      }
      continue;
    }
    if (char === "/") {
      const end = skipRegex(source, i);
      if (end > 0) {
        i = end - 1;
        continue;
      }
    }
    if ((char === "(" || char === "{" || char === "[") && i !== openParen) depth++;
    else if (char === ")" || char === "}" || char === "]") {
      if (char === ")" && depth === 0) {
        parts.push(source.slice(start, i));
        return parts;
      }
      depth--;
    } else if (char === "," && depth === 0) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  return [];
}

/** Test titles may interpolate or concatenate; keep the literal prefix so the case is not lost. */
function titleStringArgument(argument: string | undefined): string | null {
  const value = argument?.trim();
  if (!value) return null;
  const quote = value[0];
  if (quote !== "'" && quote !== '"' && quote !== "`") return null;
  return readQuoted(value, 0);
}

/** A whole argument that is one static string, optionally with an `as`/`satisfies` suffix. */
function staticStringArgument(argument: string | undefined): string | null {
  const value = argument?.trim();
  if (!value) return null;
  const quote = value[0];
  if (quote !== "'" && quote !== '"' && quote !== "`") return null;
  let close = -1;
  for (let i = 1; i < value.length; i++) {
    if (value[i] === "\\") i++;
    else if (value[i] === quote) {
      close = i;
      break;
    }
  }
  if (close < 0) return null;
  const suffix = value.slice(close + 1).trim();
  // Concatenation and other trailing expressions are not static paths.
  if (suffix && !/^(?:as|satisfies)\s+[A-Za-z_$][\s\S]*$/.test(suffix)) {
    return null;
  }
  if (quote === "`" && /(?<!\\)\$\{/.test(value.slice(1, close))) return null;
  return readQuoted(value, 0);
}

/** Index just past the bracket that closes the one at openIndex. */
function matchingClose(source: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    const char = source[i];
    if (char === "'" || char === '"' || char === "`") {
      const quote = char;
      i++;
      while (i < source.length) {
        if (source[i] === "\\") i++;
        else if (source[i] === quote) break;
        i++;
      }
      continue;
    }
    if (char === "/") {
      const end = skipRegex(source, i);
      if (end > 0) {
        i = end - 1;
        continue;
      }
    }
    if (char === "(" || char === "{" || char === "[") depth++;
    else if (char === ")" || char === "}" || char === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return source.length;
}

function collectTags(name: string, options: string | undefined): string[] {
  const tags = new Set<string>();
  const add = (text: string) => {
    for (const tag of extractTags(text)) tags.add(tag);
  };
  add(name);
  const trimmed = options?.trim() ?? "";
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const property = trimmed.match(/\btag\s*:\s*(\[[^\]]*\]|(['"`])(?:\\.|(?!\2)[\s\S])*\2)/);
    if (property) add(property[1]);
  }
  return [...tags];
}

/** Blank characters in the given ranges; newlines survive so line offsets stay valid. */
function blankRanges(source: string, ranges: Array<[number, number]>): string {
  if (!ranges.length) return source;
  const out = source.split("");
  for (const [start, end] of ranges) {
    for (let i = start; i < end && i < out.length; i++) {
      if (out[i] !== "\n") out[i] = " ";
    }
  }
  return out.join("");
}

/** Ranges covering `test.describe.skip`/`.fixme` calls, including same-line bodies. */
function skippedDescribeRanges(masked: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const pattern = /test\.describe\.(?:skip|fixme)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    const open = masked.indexOf("(", match.index);
    if (open < 0) break;
    const end = matchingClose(masked, open);
    ranges.push([match.index, end]);
    pattern.lastIndex = end;
  }
  return ranges;
}

interface DescribeBlock {
  start: number;
  end: number;
  title: string;
}

function describeBlocks(content: string, masked: string): DescribeBlock[] {
  const blocks: DescribeBlock[] = [];
  const pattern = /(?:^|[^\w$.])test\.describe(?:\.(?:only|serial|parallel))*\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    const open = masked.indexOf("(", match.index);
    if (open < 0) break;
    const title = titleStringArgument(callArguments(content, open)[0]) ?? "";
    const callEnd = matchingClose(masked, open);
    if (!title) continue;
    let close = callEnd - 1;
    while (close > open && masked[close] !== "}") close--;
    if (masked[close] !== "}") continue;
    const stack: number[] = [];
    let braceOpen: number | undefined;
    for (let i = open; i <= close; i++) {
      if (masked[i] === "{") stack.push(i);
      else if (masked[i] === "}") {
        const start = stack.pop();
        if (i === close) braceOpen = start;
      }
    }
    if (braceOpen !== undefined) {
      blocks.push({ start: braceOpen, end: close + 1, title });
    }
  }
  return blocks;
}

function describePathAt(blocks: DescribeBlock[], offset: number, name: string): string | undefined {
  const titles = blocks
    .filter((block) => block.start <= offset && offset < block.end)
    .sort((a, b) => a.start - b.start)
    .map((block) => block.title);
  if (titles.length === 0) return undefined;
  return [...titles, name].join(" › ");
}

export function parseTestCases(filePath: string): TestCase[] {
  const raw = readFileSync(filePath, "utf-8");
  const stripped = stripComments(raw);
  const bindingsByLine = extractTestBindings(raw);
  // Both views share offsets: the code view locates statements, the literal
  // view parses arguments. Ghost text inside strings/regexes is blanked in
  // masked, and whole skipped blocks are blanked in both.
  const maskedSource = maskLiterals(stripped);
  const skipped = skippedDescribeRanges(maskedSource);
  const content = blankRanges(stripped, skipped);
  const masked = blankRanges(maskedSource, skipped);
  const describes = describeBlocks(content, masked);
  const contentLines = content.split("\n");
  const maskedLines = masked.split("\n");
  const tests: TestCase[] = [];
  let current: TestCase | null = null;
  let currentIndent = 0;
  let offset = 0;

  for (let lineIndex = 0; lineIndex < maskedLines.length; lineIndex++) {
    const line = maskedLines[lineIndex];
    const contentLine = contentLines[lineIndex] ?? "";
    const lineOffset = offset;
    offset += line.length + 1;
    const trimmed = line.trim();
    if (!trimmed) continue;

    const indent = line.length - line.trimStart().length;
    const at = line.search(/(?:^|[^\w$.])test(?:\.(?:only|fail|concurrent))*\s*\(/);
    if (at >= 0) {
      const open = content.indexOf("(", lineOffset + at);
      const args = callArguments(content, open);
      const name = titleStringArgument(args[0]) ?? "";
      if (name) {
        const titlePath = describePathAt(describes, lineOffset + at, name);
        const bindings = bindingsByLine.get(lineIndex);
        current = {
          name,
          ...(titlePath ? { titlePath } : {}),
          tags: collectTags(name, args[1]),
          ...(bindings ? { bindings } : {}),
          routes: [
            ...extractRoutesFromText(name),
            ...extractRequestRoutesFromText(args.join("\n")),
          ],
          file: filePath,
        };
        currentIndent = indent;
        tests.push(current);
        continue;
      }
    }

    if (/^test\.(?:skip|fixme)\s*\(/.test(trimmed)) {
      current = null;
      continue;
    }
    if (current !== null && indent <= currentIndent) {
      current = null;
    }
    if (current) {
      for (const route of extractRequestRoutesFromText(contentLine, line)) {
        if (!current.routes.includes(route)) current.routes.push(route);
      }
    }
  }

  return tests;
}

// Only known HTTP clients expose route-taking get/post helpers; other objects
// (caches, redis, maps) share the method names but their first argument is not
// a route. Bare `fetch` and any `.fetch` are unambiguous.
const HTTP_CLIENT_RECEIVERS = new Set([
  "request",
  "api",
  "apiClient",
  "client",
  "http",
  "axios",
  "agent",
  "supertest",
  "this",
]);

const REQUEST_CALL =
  /([A-Za-z_$][\w$]*)\s*\.\s*(fetch|get|post|put|patch|delete|head|options)(?=\s*[(<])|(?<![\w$.])(request|agent|supertest)\s*\([^()]*\)\s*\.\s*(get|post|put|patch|delete|head|options)(?=\s*[(<])|(?<![\w$.])fetch(?=\s*[(<])/g;

function extractRequestRoutesFromText(
  text: string,
  masked: string = maskLiterals(text),
): string[] {
  const routes: string[] = [];
  REQUEST_CALL.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = REQUEST_CALL.exec(masked)) !== null) {
    // Dotted chains match the last segment (`page.request.get` → `request`);
    // supertest-style calls (`request(app).get`) match the factory name.
    const receiver = match[1] ?? match[3];
    const method = match[2] ?? match[4] ?? "fetch";
    if (receiver && method !== "fetch" && !HTTP_CLIENT_RECEIVERS.has(receiver)) {
      continue;
    }
    let i = REQUEST_CALL.lastIndex;
    while (i < masked.length && /\s/.test(masked[i])) i++;
    if (masked[i] === "<") {
      // Balanced generic args: request.get<ApiResponse<Item>>(...)
      let depth = 0;
      for (; i < masked.length; i++) {
        if (masked[i] === "<") depth++;
        else if (masked[i] === ">") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
      }
      while (i < masked.length && /\s/.test(masked[i])) i++;
    }
    if (masked[i] !== "(") continue;
    const route = staticStringArgument(callArguments(text, i)[0]);
    if (route?.startsWith("/")) routes.push(route);
  }
  return routes;
}

function extractRoutesFromText(text: string): string[] {
  const routes: string[] = [];
  // Match goto('/path') or page.goto('/path')
  const gotoPattern = /(?:page\s*\.\s*)?goto\s*\(\s*['"`](\/[^'"`]*)['"`]/g;
  let m;
  while ((m = gotoPattern.exec(text)) !== null) {
    routes.push(m[1]);
  }
  // Also match bare paths like /login, /dashboard used in comments/specs. The
  // lookbehind keeps mid-word tails (`api/health` → `/health`) and URLs out,
  // while still matching after whitespace, backticks, or other punctuation.
  const pathPattern = /(?<![\w/])(\/[a-z][a-z0-9_\-/]*)/gi;
  while ((m = pathPattern.exec(text)) !== null) {
    const p = m[1];
    if (!p.includes("//") && !p.includes(".")) {
      routes.push(p);
    }
  }
  return [...new Set(routes)];
}

function extractRoutes(routeList: string[]): string[] {
  return [...new Set(routeList)];
}

// ─── File Collection ──────────────────────────────────────────────────

function collectTestFiles(dir: string, collected: string[] = []): string[] {
  return collectSpecFiles(dir, collected);
}

export function collectSpecFiles(dir: string, collected: string[] = []): string[] {
  if (!existsSync(dir)) return collected;
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        !entry.name.startsWith(".") &&
        entry.name !== "node_modules" &&
        entry.name !== "__snapshots__"
      ) {
        collectSpecFiles(fullPath, collected);
      }
    } else if (entry.name.endsWith(".spec.ts")) {
      collected.push(fullPath);
    }
  }
  return collected;
}

export function collectMarkdownFiles(dir: string, collected: string[] = []): string[] {
  if (!existsSync(dir)) return collected;
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && entry.name !== "node_modules") {
        collectMarkdownFiles(fullPath, collected);
      }
    } else if (entry.name.endsWith(".md") && entry.name !== "test-plan.md") {
      collected.push(fullPath);
    }
  }
  return collected;
}

async function getChangeNames(projectRoot: string): Promise<string[]> {
  try {
    const result = execFileSync("npx", ["openspec", "list", "--json"], {
      cwd: projectRoot,
      encoding: "utf-8",
      timeout: TIMEOUT.OPENSPEC_LIST,
    });
    const data = JSON.parse(result);
    if (Array.isArray(data)) return data.map((c: { name: string }) => c.name);
    if (data.changes && Array.isArray(data.changes)) return data.changes.map((c: { name: string }) => c.name);
    return Object.keys(data);
  } catch {
    return [];
  }
}

// ─── Report Rendering ─────────────────────────────────────────────────

function renderReport(report: CoverageReport) {
  const { changes, overallCoveragePct, orphanedTests, recommendations } = report;

  if (changes.length === 0) {
    console.log(chalk.yellow("  No changes to analyze.\n"));
    return;
  }

  // Summary table (manually aligned for terminal)
  const header = `${chalk.bold("Change".padEnd(24))} ${chalk.bold("Tests")}  ${chalk.bold("Spec")}   ${chalk.bold("Cov")}`;
  const sep = "─".repeat(24) + " ───── ───── ─────";

  console.log(`  ${header}`);
  console.log(`  ${chalk.gray(sep)}`);

  for (const c of changes) {
    const name = c.name.padEnd(24);
    const tests = String(c.testCount).padStart(3);
    const specs = String(c.specScenarioCount).padStart(4);
    const pct = formatPct(c.coveragePct);
    console.log(`  ${name} ${tests}  ${specs}  ${pct}`);
  }

  console.log();

  // Per-suite contribution when both Web and API roots were scanned
  const layered = changes.filter((c) => c.layers && c.layers.length > 0);
  if (layered.length > 0) {
    console.log(chalk.bold("  Suite coverage:"));
    for (const c of layered) {
      for (const layer of c.layers ?? []) {
        console.log(
          chalk.gray(
            `    ${c.name} · ${layer.layer}: ${layer.testCount} test(s), ` +
              `${layer.matchedScenarioCount}/${c.specScenarioCount} scenarios (${layer.coveragePct}%)`,
          ),
        );
      }
    }
    console.log();
  }

  // Overall
  const overallColor = overallCoveragePct >= 80 ? chalk.green : overallCoveragePct >= 50 ? chalk.yellow : chalk.red;
  console.log(`  Overall coverage: ${overallColor(`${overallCoveragePct}%`)} (${report.overallMatchedCount}/${report.overallScenarioCount} scenarios)`);
  console.log(`  Total test cases: ${chalk.cyan(String(report.overallTestCount))}`);
  console.log();

  // Uncovered scenarios
  const uncovered = changes.flatMap((c) =>
    c.unmapped.map((entry) => ({ change: c.name, ...entry })),
  );
  if (uncovered.length > 0) {
    console.log(chalk.yellow(`  📋 Uncovered scenarios (${uncovered.length}):`));
    for (const u of uncovered) {
      console.log(chalk.gray(`    ${u.change} → ${u.scenario} — ${u.reason}`));
    }
    console.log();
  }

  const advisory = changes.flatMap((c) =>
    c.advisory.map((entry) => ({ change: c.name, ...entry })),
  );
  if (advisory.length > 0) {
    console.log(chalk.yellow(`  🔎 Advisory matches (${advisory.length}) — not counted as covered:`));
    for (const a of advisory) {
      console.log(chalk.gray(`    ${a.change} → ${a.scenario} — ${a.reason}`));
    }
    console.log();
  }

  // Uncovered routes
  const uncoveredRoutes = changes.flatMap((c) =>
    c.uncoveredRoutes.map((r) => ({ change: c.name, route: r })),
  );
  if (uncoveredRoutes.length > 0) {
    console.log(chalk.yellow(`  🛣️  Uncovered routes (${uncoveredRoutes.length}):`));
    for (const u of uncoveredRoutes) {
      console.log(chalk.gray(`    ${u.change} → ${u.route}`));
    }
    console.log();
  }

  // Orphaned tests
  if (orphanedTests.length > 0) {
    console.log(chalk.red(`  ⚠ Orphaned tests (${orphanedTests.length}):`));
    for (const ot of orphanedTests) {
      console.log(chalk.gray(`    ${ot}`));
    }
    console.log();
  }

  // Recommendations
  if (recommendations.length > 0) {
    console.log(chalk.blue("  💡 Recommendations:"));
    for (const r of recommendations) {
      console.log(chalk.gray(`    • ${r}`));
    }
    console.log();
  }

  // Footer
  if (uncovered.length === 0 && orphanedTests.length === 0) {
    console.log(chalk.green("  ✅ Full coverage — all scenarios matched.\n"));
  }
}

function formatPct(pct: number): string {
  const s = `${pct}%`.padStart(4);
  if (pct >= 80) return chalk.green(s);
  if (pct >= 50) return chalk.yellow(s);
  return chalk.red(s);
}
