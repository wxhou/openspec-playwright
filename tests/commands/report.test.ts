import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { buildReport, renderMarkdown, report } from "../../src/commands/report.js";

const cliSource = readFileSync(join(__dirname, "..", "..", "src", "index.ts"), "utf-8");

const dirs: string[] = [];

function fixture(options: { companion?: boolean; crlf?: boolean } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "ospw-report-"));
  dirs.push(cwd);
  const specsDir = join(cwd, "openspec", "changes", "demo", "specs");
  const webRoot = join(cwd, "tests", "playwright");
  const testRoot = join(webRoot, "changes", "demo");
  mkdirSync(specsDir, { recursive: true });
  mkdirSync(testRoot, { recursive: true });
  const eol = options.crlf ? "\r\n" : "\n";
  writeFileSync(
    join(specsDir, "spec.md"),
    [
      "## ADDED Requirements",
      "",
      "### Requirement: Login",
      "",
      "#### Scenario: Login fails",
      "",
      "- **WHEN** bad password",
      "- **THEN** error shown",
      "",
      "#### Scenario: Rate limited",
      "",
      "- **WHEN** too many attempts",
      "- **THEN** 429",
      "",
    ].join(eol),
    "utf-8",
  );
  writeFileSync(
    join(testRoot, "demo.spec.ts"),
    [
      "import { test, expect } from '@playwright/test';",
      "test('Login fails', async ({ page }) => { expect(page).toBeTruthy(); });",
      "test('Rate limited near miss', async ({ request }) => { expect(request).toBeTruthy(); });",
      "",
    ].join(eol),
    "utf-8",
  );
  const testRoots: Array<{ suite: "web" | "api"; dir: string }> = [
    { suite: "web", dir: webRoot },
  ];
  if (options.companion) {
    const apiRoot = join(cwd, "tests", "api");
    mkdirSync(join(apiRoot, "changes", "demo"), { recursive: true });
    writeFileSync(
      join(apiRoot, "changes", "demo", "demo.spec.ts"),
      [
        "import { test } from '@playwright/test';",
        "test('Rate limited', async ({ request }) => { await request.get('/rate'); });",
        "",
      ].join("\n"),
      "utf-8",
    );
    testRoots.push({ suite: "api" as const, dir: apiRoot });
  }
  return { cwd, specsDir, testRoot, testRoots };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("report data", () => {
  it("maps exact scenario titles and marks keyword near-misses unmapped", () => {
    const { cwd, specsDir, testRoots } = fixture();
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd });
    expect(data.rows).toHaveLength(2);
    expect(data.rows[0]).toMatchObject({
      requirement: "Login",
      scenario: "Login fails",
      mapping: "mapped",
      reason: "none",
    });
    expect(data.rows[1]).toMatchObject({
      scenario: "Rate limited",
      mapping: "unmapped",
      reason: "keyword-only",
    });
    expect(data.rows[0].lastStatus).toBe("unavailable");
    expect(data.rows[0].evidence).toBe("unavailable");
  });

  it("keeps same-title scenarios distinct when tags differ", () => {
    const { cwd, specsDir, testRoots } = fixture();
    writeFileSync(
      join(specsDir, "extra.md"),
      [
        "### Requirement: Signup",
        "",
        "#### Scenario: Login fails @signup",
        "- **WHEN** signup fails",
        "",
      ].join("\n"),
      "utf-8",
    );
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd });
    const rows = data.rows;
    const tagged = rows.find((row) => row.requirement === "Signup");
    expect(rows).toHaveLength(3);
    expect(tagged).toMatchObject({
      requirement: "Signup",
      scenario: "Login fails",
      mapping: "mapped",
      reason: "none",
    });
  });

  it("uses canonical test parsing for comments and scoped describe tags", () => {
    const { cwd, specsDir, testRoot, testRoots } = fixture();
    writeFileSync(
      join(testRoot, "notes.spec.ts"),
      [
        "test.describe('group', { tag: '@group' }, () => {",
        "  // test('Login fails', async () => {});",
        "  test('Rate limited', { tag: '@rate' }, async ({ request }) => { await request.get('/rate'); });",
        "});",
        "",
      ].join("\n"),
      "utf-8",
    );
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd });
    expect(data.rows[1].mapping).toBe("mapped");
    expect(data.rows[1].reason).toBe("none");
    expect(data.rows[1].test).toMatch(/^Rate limited /);
    expect(testRoot).toBeTruthy();
  });

  it("scans the API companion suite when project shape has one", () => {
    const { cwd, specsDir, testRoots } = fixture({ companion: true });
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd });
    expect(data.rows[1]).toMatchObject({ mapping: "mapped", reason: "none" });
    expect(data.rows[1].test).toContain("tests/api/changes/demo/demo.spec.ts");
  });

  it("uses status only from an explicitly supplied ledger", () => {
    const { cwd, specsDir, testRoots } = fixture();
    const ledger = join(cwd, "ledger.json");
    writeFileSync(
      ledger,
      JSON.stringify({
        tests: [
          {
            title: "Login fails",
            titlePath: "Login fails",
            file: "tests/playwright/changes/demo/demo.spec.ts",
            suite: "web",
            status: "failed",
            attempts: 1,
            durationMs: 0,
            evidence: "artifacts/error.md",
          },
        ],
      }),
      "utf-8",
    );
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd, ledger });
    expect(data.rows[0].lastStatus).toBe("failed");
    expect(data.rows[0].evidence).toBe("artifacts/error.md");
    expect(data.rows[1].lastStatus).toBe("unavailable");
  });

  it("accepts not-run scenario test evidence from a ledger", () => {
    const { cwd, specsDir, testRoots } = fixture();
    const ledger = join(cwd, "ledger.json");
    writeFileSync(
      ledger,
      JSON.stringify({
        scenarios: [
          {
            scenario: "Login fails",
            spec: "specs/web/spec.md",
            status: "mapped-not-run",
            tests: [
              {
                title: "Login fails",
                file: "tests/playwright/changes/demo/demo.spec.ts",
                suite: "web",
                status: "not-run",
              },
            ],
          },
        ],
      }),
      "utf-8",
    );
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd, ledger });
    expect(data.rows[0].lastStatus).toBe("not-run");
    expect(data.rows[0].evidence).toBe("ledger.json");
    expect(data.rows[1].lastStatus).toBe("unavailable");
  });

  it("reads describe-path evidence without colliding on the leaf title", () => {
    const { cwd, specsDir, testRoot, testRoots } = fixture();
    writeFileSync(
      join(testRoot, "group.spec.ts"),
      [
        "test.describe('group', () => {",
        "  test('Login fails', async ({ page }) => { expect(page).toBeTruthy(); });",
        "});",
        "",
      ].join("\n"),
      "utf-8",
    );
    const ledger = join(cwd, "ledger.json");
    writeFileSync(
      ledger,
      JSON.stringify({
        tests: [
          {
            title: "Login fails",
            titlePath: "group › Login fails",
            file: "tests/playwright/changes/demo/group.spec.ts",
            suite: "web",
            status: "flaky",
            attempts: 2,
            durationMs: 0,
          },
        ],
      }),
      "utf-8",
    );
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd, ledger });
    expect(data.rows[0].lastStatus).toBe("flaky");
    expect(data.rows[0].evidence).toBe("ledger.json");
  });

  it("reads nested Playwright specs and canonical statuses", () => {
    const { cwd, specsDir, testRoots } = fixture();
    const playwrightReport = join(cwd, "playwright-report.json");
    writeFileSync(
      playwrightReport,
      JSON.stringify({
        config: { rootDir: cwd },
        suites: [
          {
            title: "changes/demo/demo.spec.ts",
            file: "changes/demo/demo.spec.ts",
            specs: [
              {
                title: "Login fails",
                file: "changes/demo/demo.spec.ts",
                tests: [
                  {
                    expectedStatus: "passed",
                    status: "flaky",
                    results: [{ status: "failed" }, { status: "passed" }],
                  },
                ],
              },
            ],
          },
        ],
      }),
      "utf-8",
    );
    const data = buildReport({
      change: "demo",
      specsDir,
      testRoots,
      cwd,
      report: playwrightReport,
    });
    expect(data.rows[0].lastStatus).toBe("flaky");
    expect(data.rows[0].evidence).toBe("playwright-report.json");
  });

  it("reports expected and skipped statuses from an explicit report", () => {
    const { cwd, specsDir, testRoots } = fixture();
    const playwrightReport = join(cwd, "expected.json");
    writeFileSync(
      playwrightReport,
      JSON.stringify({
        config: { rootDir: cwd },
        suites: [
          {
            title: "changes/demo/demo.spec.ts",
            file: "changes/demo/demo.spec.ts",
            specs: [
              {
                title: "Login fails",
                file: "changes/demo/demo.spec.ts",
                tests: [
                  {
                    expectedStatus: "failed",
                    status: "expected",
                    results: [{ status: "failed" }],
                  },
                ],
              },
              {
                title: "Rate limited",
                file: "changes/demo/demo.spec.ts",
                tests: [{ status: "skipped", results: [{ status: "skipped" }] }],
              },
            ],
          },
        ],
      }),
      "utf-8",
    );
    const data = buildReport({
      change: "demo",
      specsDir,
      testRoots,
      cwd,
      report: playwrightReport,
    });
    expect(data.rows[0].lastStatus).toBe("expected");
    expect(data.rows[1].lastStatus).toBe("unavailable");
  });

  it("rejects a missing or malformed explicit evidence file", async () => {
    const { cwd, specsDir, testRoots } = fixture();
    const malformed = join(cwd, "bad.json");
    writeFileSync(malformed, "not json", "utf-8");
    expect(() =>
      buildReport({ change: "demo", specsDir, testRoots, cwd, ledger: join(cwd, "missing.json") }),
    ).toThrow(/--ledger/);
    expect(() =>
      buildReport({ change: "demo", specsDir, testRoots, cwd, report: malformed }),
    ).toThrow(/--report/);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const originalCwd = process.cwd();
    process.chdir(cwd);
    try {
      expect(await report("demo", { ledger: join(cwd, "missing.json") })).toBe(2);
      expect(spy).toHaveBeenCalledWith(expect.stringContaining("--ledger"));
    } finally {
      process.chdir(originalCwd);
    }
  });

  it("renders the same fields in a readable matrix", () => {
    const { cwd, specsDir, testRoots } = fixture();
    const data = buildReport({ change: "demo", specsDir, testRoots, cwd });
    const markdown = renderMarkdown(data);
    expect(markdown).toContain("| Requirement | Scenario | Test | Mapping | Reason | Last status | Evidence |");
    expect(markdown).toContain("| Login | Login fails | Login fails");
    expect(markdown).toContain("| Login | Rate limited | unavailable | unmapped | keyword-only | unavailable | unavailable |");
    expect(JSON.parse(JSON.stringify(data)).rows[0]).toEqual(data.rows[0]);
  });

  it("escapes CR and LF in Markdown cells", () => {
    fixture({ crlf: true });
    const markdown = renderMarkdown({
      change: "demo",
      rows: [
        {
          requirement: "A|B",
          scenario: "one\r\ntwo",
          test: "three\nfour",
          mapping: "mapped",
          reason: "none",
          lastStatus: "passed",
          evidence: "report.json",
        },
      ],
    });
    expect(markdown).toContain("| A\\|B | one two | three four | mapped | none | passed | report.json |");
  });

  it("registers the report command with evidence and output flags", () => {
    expect(cliSource).toContain('.command("report [change]")');
    expect(cliSource).toContain('.option("--json"');
    expect(cliSource).toContain('.option("--out <path>"');
    expect(cliSource).toContain('.option("--ledger <path>"');
    expect(cliSource).toContain('.option("--report <path>"');
    expect(cliSource).toContain('.option("--force"');
  });

  it("returns 2 when no change name is available", async () => {
    const { cwd } = fixture();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const originalCwd = process.cwd();
    process.chdir(join(cwd, "tests"));
    try {
      expect(await report("")).toBe(2);
      expect(spy).toHaveBeenCalledWith("  report: no OpenSpec changes found");
    } finally {
      process.chdir(originalCwd);
    }
  });

  it("lists changes and uses the selected one when no argument is given", async () => {
    const { cwd } = fixture();
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const originalCwd = process.cwd();
    process.chdir(cwd);
    try {
      expect(
        await report(undefined, { json: true }, { changePrompt: async () => "demo" }),
      ).toBe(0);
      expect(spy).toHaveBeenCalledWith(expect.stringContaining('"change": "demo"'));
    } finally {
      process.chdir(originalCwd);
    }
  });

  it("writes output inside the project and requires --force to overwrite", async () => {
    const { cwd } = fixture();
    const originalCwd = process.cwd();
    process.chdir(cwd);
    try {
      const out = join(cwd, "report.md");
      expect(await report("demo", { out: "report.md" })).toBe(0);
      expect(existsSync(out)).toBe(true);
      expect(await report("demo", { out: "report.md" })).toBe(2);
      expect(await report("demo", { out: "report.md", force: true })).toBe(0);
      expect(readFileSync(out, "utf-8")).toContain("# Traceability report — demo");
      expect(await report("demo", { out: join(tmpdir(), "outside.md") })).toBe(2);
    } finally {
      process.chdir(originalCwd);
    }
  });
});
