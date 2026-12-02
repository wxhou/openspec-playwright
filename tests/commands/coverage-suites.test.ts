import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";

vi.mock("../../src/shared/exec.js", () => ({ execFileSync: vi.fn() }));

import { execFileSync } from "../../src/shared/exec.js";
import { coverage } from "../../src/commands/coverage.js";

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
});
