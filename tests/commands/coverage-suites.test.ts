import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";

vi.mock("../../src/shared/exec.js", () => ({ execFileSync: vi.fn() }));

import { execFileSync } from "../../src/shared/exec.js";
import { coverage } from "../../src/commands/coverage.js";
import { buildReport } from "../../src/commands/report.js";
import { buildLedger } from "../../src/commands/gate-ledger.js";
import type { PlaywrightReportSummary } from "../../src/commands/gate-report.js";

const MARKER = "openspec-pw:api-suite";

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addSpec(root: string, scenarios: string[]): void {
  write(
    root,
    "openspec/changes/demo/specs/demo/spec.md",
    [
      "# Demo",
      "",
      "## ADDED Requirements",
      "",
      "### Requirement: demo",
      "",
      ...scenarios.flatMap((name) => [`#### Scenario: ${name}`, "- **WHEN** a", "- **THEN** b", ""]),
    ].join("\n"),
  );
}

function addWebSuite(root: string): void {
  write(root, "playwright.config.ts", "export default {};\n");
  write(
    root,
    "tests/playwright/changes/demo/web.spec.ts",
    "test('User can log in', async ({ page }) => { await page.goto('/login'); });\n",
  );
}

function addApiCompanion(root: string): void {
  write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
  write(
    root,
    "tests/api/changes/demo/api.spec.ts",
    "test('Lists users', async ({ request }) => { await request.get('/api/users'); });\n",
  );
}

function mockChangeList(root: string): void {
  vi.mocked(execFileSync).mockReturnValue(
    JSON.stringify({ root: { path: root }, changes: [{ name: "demo" }] }) as never,
  );
}

interface SuiteReport {
  overallTestCount: number;
  overallScenarioCount: number;
  overallMatchedCount: number;
  overallCoveragePct: number;
  changes: Array<{
    matchedScenarioCount: number;
    coveragePct: number;
    uncoveredScenarios: string[];
    unmapped: Array<{ scenario: string; reason: string }>;
    advisory: Array<{ scenario: string; reason: string }>;
    layers?: Array<{
      layer: string;
      testCount: number;
      matchedScenarioCount: number;
      coveragePct: number;
    }>;
  }>;
}

function parseJsonReport(lines: string[]): SuiteReport {
  const line = lines.find((entry) => entry.trim().startsWith("{"));
  if (!line) throw new Error("no JSON report printed");
  return JSON.parse(line) as SuiteReport;
}

function capture() {
  const lines: string[] = [];
  const errors: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    errors.push(String(line));
  });
  return { lines, errors };
}

describe("coverage across Web and API suites", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-coverage-suites-"));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    mockChangeList(root);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it("counts each layer and matches scenarios against the union", async () => {
    addSpec(root, ["User can log in", "Lists users"]);
    addWebSuite(root);
    addApiCompanion(root);
    const { lines } = capture();

    const code = await coverage(undefined, { json: true });
    expect(code).toBe(0);

    const report = parseJsonReport(lines);
    expect(report.overallTestCount).toBe(2);
    expect(report.overallScenarioCount).toBe(2);
    expect(report.overallMatchedCount).toBe(2);
    expect(report.overallCoveragePct).toBe(100);
    expect(report.changes[0].layers).toEqual([
      { layer: "web", testCount: 1, matchedScenarioCount: 1, coveragePct: 50 },
      { layer: "api", testCount: 1, matchedScenarioCount: 1, coveragePct: 50 },
    ]);
  });

  it("does not double count a scenario matched by both suites", async () => {
    addSpec(root, ["Lists users"]);
    addWebSuite(root);
    addApiCompanion(root);
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      "test('Lists users', async ({ page }) => { await page.goto('/users'); });\n",
    );
    const { lines } = capture();

    const code = await coverage(undefined, { json: true });
    expect(code).toBe(0);

    const report = parseJsonReport(lines);
    expect(report.overallMatchedCount).toBe(1);
    expect(report.overallScenarioCount).toBe(1);
    expect(report.overallCoveragePct).toBe(100);
    expect(report.changes[0].layers).toEqual([
      { layer: "web", testCount: 1, matchedScenarioCount: 1, coveragePct: 100 },
      { layer: "api", testCount: 1, matchedScenarioCount: 1, coveragePct: 100 },
    ]);
  });

  it("applies --fail-under to the combined scenario coverage", async () => {
    addSpec(root, ["User can log in", "Lists users", "Deletes a user"]);
    addWebSuite(root);
    addApiCompanion(root);
    capture();

    expect(await coverage(undefined, { json: true, failUnder: "60" })).toBe(0);
    expect(await coverage(undefined, { json: true, failUnder: "80" })).toBe(1);
  });

  it("reports an invalid shape instead of scanning roots", async () => {
    addApiCompanion(root);
    const { errors } = capture();

    const code = await coverage(undefined, { json: true });
    expect(code).toBe(2);
    expect(errors.join("\n")).toContain("Invalid project shape");
  });

  it("keeps coverage --plan independent of suite roots and shape", async () => {
    addSpec(root, ["User can log in"]);
    write(root, "plan.md", "1. User can log in\n");
    capture();

    expect(await coverage("demo", { plan: "plan.md" })).toBe(0);

    write(root, "plan.md", "1. Something else\n");
    expect(await coverage("demo", { plan: "plan.md" })).toBe(1);
  });

  it("returns 2 when coverage --plan names a missing change", async () => {
    write(root, "plan.md", "1. User can log in\n");
    const { lines } = capture();

    expect(await coverage("missing", { plan: "plan.md", json: true })).toBe(2);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as { change: string; error: string };
    expect(parsed).toMatchObject({ change: "missing" });
    expect(parsed.error).toContain("not found");
  });

  it("returns 2 and reports stderr when coverage --plan names a missing change", async () => {
    write(root, "plan.md", "1. User can log in\n");
    const { errors } = capture();

    expect(await coverage("missing", { plan: "plan.md" })).toBe(2);
    expect(errors.join("\n")).toContain("not found");
  });

  it("returns 2 when coverage --plan names a missing plan file", async () => {
    addSpec(root, ["User can log in"]);
    const { lines } = capture();

    expect(await coverage("demo", { plan: "missing.md", json: true })).toBe(2);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as { change: string; plan: string; error: string };
    expect(parsed).toMatchObject({ change: "demo", plan: "missing.md" });
    expect(parsed.error).toContain("not found");
  });

  it("returns 2 when coverage --plan cannot read the plan file", async () => {
    addSpec(root, ["User can log in"]);
    mkdirSync(join(root, "plan-dir"), { recursive: true });
    const { lines } = capture();

    expect(await coverage("demo", { plan: "plan-dir", json: true })).toBe(2);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).error).toContain("cannot read test plan");
  });

  it("returns 2 when coverage --plan has no delta specs", async () => {
    mkdirSync(join(root, "openspec", "changes", "demo"), { recursive: true });
    write(root, "plan.md", "1. User can log in\n");
    const { lines } = capture();

    expect(await coverage("demo", { plan: "plan.md", json: true })).toBe(2);
    expect(JSON.parse(lines[0]).error).toContain("no delta specs");
  });

  it("returns 2 when coverage --plan has an empty specs directory", async () => {
    mkdirSync(join(root, "openspec", "changes", "demo", "specs"), {
      recursive: true,
    });
    write(root, "plan.md", "1. User can log in\n");
    const { lines } = capture();

    expect(await coverage("demo", { plan: "plan.md", json: true })).toBe(2);
    expect(JSON.parse(lines[0]).error).toContain("no delta specs");
  });

  it("returns 2 when coverage --plan cannot read delta specs", async () => {
    mkdirSync(join(root, "openspec", "changes", "demo"), { recursive: true });
    writeFileSync(join(root, "openspec", "changes", "demo", "specs"), "not a directory");
    write(root, "plan.md", "1. User can log in\n");
    const { lines } = capture();

    expect(await coverage("demo", { plan: "plan.md", json: true })).toBe(2);
    expect(JSON.parse(lines[0]).error).toContain("failed to read delta specs");
  });

  it("returns 0 for coverage --plan only when the delta spec has no scenarios", async () => {
    write(root, "openspec/changes/demo/specs/docs/spec.md", "# Spec Delta\n\nNo scenarios.\n");
    write(root, "plan.md", "1. Anything\n");
    const { lines } = capture();

    expect(await coverage("demo", { plan: "plan.md", json: true })).toBe(0);
    expect(JSON.parse(lines[0])).toEqual({ change: "demo", scenarios: 0, missing: [] });
  });

  it("does not count a repeated scenario tag as coverage", async () => {
    addSpec(root, ["First smoke @smoke", "Second smoke @smoke"]);
    write(root, "playwright.config.ts", "export default {};\n");
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      "test('shared marker', { tag: '@smoke' }, async () => {});\n",
    );
    const { lines } = capture();

    expect(await coverage("demo", { json: true })).toBe(0);
    const change = parseJsonReport(lines).changes[0];
    expect(change.matchedScenarioCount).toBe(0);
    expect(change.coveragePct).toBe(0);
    expect(change.unmapped).toHaveLength(2);
  });

  it("counts only deterministic matches and reports advisory near-misses", async () => {
    addSpec(root, ["User can log in", "Login success redirects home", "A-B"]);
    write(root, "playwright.config.ts", "export default {};\n");
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      [
        "test('User can log in', async () => {});",
        "test('Login failure shows error', async () => {});",
        "test('A-B-C', async () => {});",
      ].join("\n"),
    );
    const { lines } = capture();

    expect(await coverage("demo", { json: true })).toBe(0);
    const change = parseJsonReport(lines).changes[0];
    expect(change.matchedScenarioCount).toBe(1);
    expect(change.coveragePct).toBe(33);
    expect(change.uncoveredScenarios).toEqual([
      "Login success redirects home",
      "A-B",
    ]);
    expect(change.unmapped).toEqual([
      { scenario: "Login success redirects home", reason: "keyword-only" },
      { scenario: "A-B", reason: "substring-only" },
    ]);
    expect(change.advisory).toEqual(change.unmapped);
  });

  it("counts shared tags and normalized titles as covered", async () => {
    addSpec(root, ["Login fails @auth-fail", "User can log in"]);
    write(root, "playwright.config.ts", "export default {};\n");
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      [
        "test('shows an error', { tag: '@auth-fail' }, async () => {});",
        "test('user can log in', async () => {});",
      ].join("\n"),
    );
    const { lines } = capture();

    expect(await coverage("demo", { json: true })).toBe(0);
    const change = parseJsonReport(lines).changes[0];
    expect(change.matchedScenarioCount).toBe(2);
    expect(change.coveragePct).toBe(100);
    expect(change.unmapped).toEqual([]);
    expect(change.advisory).toEqual([]);
  });

  it("strips trailing tags when comparing normalized titles", async () => {
    addSpec(root, ["User can log in"]);
    write(root, "playwright.config.ts", "export default {};\n");
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      "test('User can log in @smoke', async () => {});\n",
    );
    const { lines } = capture();

    expect(await coverage("demo", { json: true })).toBe(0);
    const change = parseJsonReport(lines).changes[0];
    expect(change.matchedScenarioCount).toBe(1);
    expect(change.coveragePct).toBe(100);
  });

  it("uses deterministic mapping for per-layer counts", async () => {
    addSpec(root, ["Lists users"]);
    addWebSuite(root);
    addApiCompanion(root);
    const { lines } = capture();

    expect(await coverage(undefined, { json: true })).toBe(0);
    const report = parseJsonReport(lines);
    expect(report.overallMatchedCount).toBe(1);
    expect(report.overallCoveragePct).toBe(100);
    expect(report.changes[0].layers).toEqual([
      { layer: "web", testCount: 1, matchedScenarioCount: 0, coveragePct: 0 },
      { layer: "api", testCount: 1, matchedScenarioCount: 1, coveragePct: 100 },
    ]);
  });

  it("maps a dual-suite scenario by a shared tag", async () => {
    addSpec(root, ["Login fails @auth-fail"]);
    addWebSuite(root);
    addApiCompanion(root);
    write(
      root,
      "tests/api/changes/demo/api.spec.ts",
      "test('shows an error', { tag: '@auth-fail' }, async () => {});\n",
    );
    const { lines } = capture();

    expect(await coverage(undefined, { json: true })).toBe(0);
    const report = parseJsonReport(lines);
    expect(report.changes[0].layers).toEqual([
      { layer: "web", testCount: 1, matchedScenarioCount: 0, coveragePct: 0 },
      { layer: "api", testCount: 1, matchedScenarioCount: 1, coveragePct: 100 },
    ]);
  });

  it("keeps Web-only coverage deterministic without layer data", async () => {
    addSpec(root, ["User can log in", "Deletes a user"]);
    addWebSuite(root);
    const { lines } = capture();

    expect(await coverage(undefined, { json: true })).toBe(0);
    const report = parseJsonReport(lines);
    expect(report.overallMatchedCount).toBe(1);
    expect(report.overallCoveragePct).toBe(50);
    expect(report.changes[0].layers).toBeUndefined();
    expect(report.changes[0].unmapped).toEqual([
      { scenario: "Deletes a user", reason: "no-match" },
    ]);
  });

  it("applies --fail-under to deterministic coverage", async () => {
    addSpec(root, ["Login success redirects home"]);
    write(root, "playwright.config.ts", "export default {};\n");
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      "test('Login failure shows error', async () => {});\n",
    );
    capture();

    expect(await coverage("demo", { json: true })).toBe(0);
    expect(await coverage("demo", { json: true, failUnder: "1" })).toBe(1);
  });

  it("returns 2 when --fail-under has no suite root", async () => {
    const { lines } = capture();

    expect(await coverage("demo", { json: true, failUnder: "80" })).toBe(2);
    const line = lines.find((entry) => entry.trim().startsWith("{"));
    expect(JSON.parse(line as string)).toEqual({
      error: "tests/playwright/ (or the API companion) not found. Run `openspec-pw init` first.",
    });
  });

  it("returns 2 when --fail-under names an unknown change", async () => {
    addWebSuite(root);
    const { lines } = capture();

    expect(await coverage("typo", { json: true, failUnder: "80" })).toBe(2);
    const line = lines.find((entry) => entry.trim().startsWith("{"));
    expect(JSON.parse(line as string)).toEqual({
      error: 'Change "typo" not found.',
    });
  });

  it("prints unmapped reasons and advisory matches", async () => {
    addSpec(root, ["Login success redirects home"]);
    write(root, "playwright.config.ts", "export default {};\n");
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      "test('Login failure shows error', async () => {});\n",
    );
    const { lines } = capture();

    expect(await coverage("demo")).toBe(0);
    const output = lines.join("\n");
    expect(output).toContain("Login success redirects home — keyword-only");
    expect(output).toContain("Advisory matches");
  });

  it("keeps coverage, report, and ledger mapping consistent", async () => {
    const parsedNames = [
      "User can log in",
      "Login fails",
      "Login success redirects home",
      "A-B",
    ];
    addSpec(root, [
      "User can log in",
      "Login fails @auth-fail",
      "Login success redirects home",
      "A-B",
    ]);
    write(root, "playwright.config.ts", "export default {};\n");
    const testFile = "tests/playwright/changes/demo/web.spec.ts";
    write(
      root,
      testFile,
      [
        "test('User can log in', async () => {});",
        "test('shows an error', { tag: '@auth-fail' }, async () => {});",
        "test('Login failure shows error', async () => {});",
        "test('A-B-C', async () => {});",
      ].join("\n"),
    );
    const { lines } = capture();

    expect(await coverage("demo", { json: true })).toBe(0);
    const coverageChange = parseJsonReport(lines).changes[0];

    const report = buildReport({
      change: "demo",
      cwd: root,
      specsDir: join(root, "openspec", "changes", "demo", "specs"),
      testRoots: [{ suite: "web", dir: join(root, "tests", "playwright") }],
    });
    const reportMapped = report.rows
      .filter((row) => row.mapping === "mapped")
      .map((row) => row.scenario);
    const reportUnmapped = report.rows
      .filter((row) => row.mapping === "unmapped")
      .map((row) => row.scenario);

    const summary: PlaywrightReportSummary = {
      flaky: [],
      realFailures: [],
      failureCauses: [],
      tests: [
        { title: "User can log in", file: testFile, status: "passed", attempts: 1, durationMs: 1, tags: [] },
        { title: "shows an error", file: testFile, status: "passed", attempts: 1, durationMs: 1, tags: [] },
        { title: "Login failure shows error", file: testFile, status: "passed", attempts: 1, durationMs: 1, tags: [] },
        { title: "A-B-C", file: testFile, status: "passed", attempts: 1, durationMs: 1, tags: [] },
      ],
      total: 4,
      skipped: 0,
      fatalErrors: 0,
    };
    const ledger = buildLedger({
      cwd: root,
      change: "demo",
      companion: false,
      runs: [{ suite: "web", first: summary }],
      status: "ok",
    });
    const ledgerMapped = ledger.scenarios
      .filter((entry) => entry.status !== "unmapped")
      .map((entry) => entry.scenario);
    const ledgerUnmapped = ledger.scenarios
      .filter((entry) => entry.status === "unmapped")
      .map((entry) => entry.scenario);

    const coverageUnmapped = coverageChange.unmapped.map((entry) => entry.scenario);
    const coverageMapped = parsedNames.filter((name) => !coverageUnmapped.includes(name));
    expect(coverageChange.matchedScenarioCount).toBe(coverageMapped.length);
    expect(reportMapped).toEqual(coverageMapped);
    expect(reportUnmapped).toEqual(coverageUnmapped);
    expect(ledgerMapped).toEqual(coverageMapped);
    expect(ledgerUnmapped).toEqual(coverageUnmapped);
    expect(reportUnmapped).toContain("Login success redirects home");
    expect(reportUnmapped).toContain("A-B");
  });
});
