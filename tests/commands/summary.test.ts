import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  SUMMARY_LIST_LIMIT,
  summary,
  type SummaryOptions,
} from "../../src/commands/summary.js";
import { MAX_REPORT_BYTES } from "../../src/commands/gate-report.js";

let root: string;

function write(name: string, content: string): string {
  const path = join(root, name);
  writeFileSync(path, content);
  return path;
}

function run(options: SummaryOptions) {
  let out = "";
  const errors: string[] = [];
  const code = summary(options, {
    out: (text) => {
      out += text;
    },
    err: (line) => errors.push(line),
  });
  return { code, out, errors };
}

function playwrightReport(specs: Array<{ title: string; file?: string; tests: unknown[] }>) {
  return JSON.stringify({
    suites: [
      {
        specs: specs.map((spec) => ({
          title: spec.title,
          ...(spec.file ? { file: spec.file } : {}),
          tests: spec.tests,
        })),
      },
    ],
  });
}

function gateReport(overrides: Record<string, unknown> = {}) {
  return {
    verdict: "fail",
    change: "demo",
    checks: [
      { name: "lint", status: "fail", exitCode: 1, durationMs: 12, reason: "lint failed" },
      { name: "coverage", status: "skipped", exitCode: null, durationMs: 0, reason: "no threshold" },
      { name: "audit", status: "pass", exitCode: 0, durationMs: 5 },
    ],
    totals: { pass: 1, fail: 1, skipped: 1, error: 0 },
    flags: [
      { path: "eslint.config.mjs", added: 2, removed: 0, reason: "config churn" },
    ],
    flaky: [
      { title: "flaky test", file: "tests/flaky.spec.ts", passed: 1, failed: 1 },
    ],
    failureCauses: [
      {
        title: "failing test",
        file: "tests/failing.spec.ts",
        cause: "app-error",
        evidence: "HTTP 500",
        advice: "fix the app",
        recovered: false,
      },
    ],
    ledgerPath: "out/ledger.json",
    ...overrides,
  };
}

function ledgerReport(overrides: Record<string, unknown> = {}) {
  return {
    change: "demo",
    status: "ok",
    suites: ["web"],
    summary: {
      scenarios: 3,
      mapped: 2,
      verified: 1,
      tests: 4,
      passed: 3,
      failed: 1,
      flaky: 0,
      expected: 0,
      skipped: 0,
    },
    scenarios: [
      { scenario: "login works", spec: "specs/web/spec.md", status: "failed", tests: [] },
      { scenario: "logout works", spec: "specs/web/spec.md", status: "unmapped", tests: [] },
      { scenario: "profile works", spec: "specs/web/spec.md", status: "passed", tests: [] },
    ],
    tests: [],
    unmappedScenarios: [{ scenario: "logout works", reason: "no-match" }],
    unmappedTests: [],
    ...overrides,
  };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "summary-test-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("summary command", () => {
  it("rejects invocation without any input option", () => {
    const { code, out, errors } = run({});
    expect(code).toBe(2);
    expect(out).toBe("");
    expect(errors.join("\n")).toContain("--gate");
  });

  it("renders gate, report and artifacts sections", () => {
    const gate = write("gate.json", JSON.stringify(gateReport()));
    const report = write(
      "report.json",
      playwrightReport([
        {
          title: "failing test",
          file: "tests/failing.spec.ts",
          tests: [{ results: [{ status: "failed" }] }],
        },
        {
          title: "flaky test",
          file: "tests/flaky.spec.ts",
          tests: [{ results: [{ status: "failed" }, { status: "passed" }] }],
        },
        {
          title: "passed test",
          file: "tests/passed.spec.ts",
          tests: [{ status: "expected", results: [{ status: "passed" }] }],
        },
        {
          title: "skipped test",
          file: "tests/skipped.spec.ts",
          tests: [{ results: [{ status: "skipped" }] }],
        },
      ]),
    );

    const { code, out } = run({
      gate,
      report: [report],
      artifactsUrl: "https://example.test/run/1",
    });

    expect(code).toBe(0);
    expect(out).toContain("## OpenSpec Playwright summary");
    expect(out).toContain("**Verdict:** FAIL");
    expect(out).toContain("`demo`");
    expect(out).toContain("| lint | fail | lint failed |");
    expect(out).toContain("| coverage | skipped | no threshold |");
    expect(out).toContain("| audit | pass |");
    expect(out).toContain("`eslint.config.mjs` — config churn");
    expect(out).toContain("failing test");
    expect(out).toContain("app-error");
    expect(out).toContain("`out/ledger.json`");
    expect(out).toContain("### E2E report");
    expect(out).toContain("**Total:** 3");
    expect(out).toContain("**Failed:** 1");
    expect(out).toContain("**Flaky:** 1");
    expect(out).toContain("**Skipped:** 1");
    expect(out).toContain("Failed tests (1)");
    expect(out).toContain("tests/failing.spec.ts");
    expect(out).toContain("[Workflow run](https://example.test/run/1)");
  });

  it("renders gate verification status and counts when present", () => {
    const gate = write(
      "gate.json",
      JSON.stringify(
        gateReport({
          verification: { scenarios: 3, verified: 2, status: "fail" },
        }),
      ),
    );
    const { code, out } = run({ gate });
    expect(code).toBe(0);
    expect(out).toContain("- **Verification:** fail (2/3 scenarios verified)");
  });

  it("accepts unavailable verification even when every scenario is verified", () => {
    const gate = write(
      "gate.json",
      JSON.stringify(
        gateReport({
          verification: { scenarios: 3, verified: 3, status: "unavailable" },
        }),
      ),
    );
    const { code, out } = run({ gate });
    expect(code).toBe(0);
    expect(out).toContain("- **Verification:** unavailable (3/3 scenarios verified)");
  });

  it("marks malformed gate verification unavailable", () => {
    const cases = [
      { scenarios: 3, verified: -1, status: "fail" },
      { scenarios: 1, verified: 3, status: "fail" },
      { scenarios: 3.5, verified: 2, status: "fail" },
      { scenarios: 3, verified: 1.5, status: "fail" },
      { scenarios: 3, verified: 2, status: "pass" },
      { scenarios: 3, verified: 3, status: "fail" },
    ];
    cases.forEach((verification, index) => {
      const gate = write(
        `gate-${index}.json`,
        JSON.stringify(gateReport({ verification })),
      );
      const { code, out } = run({ gate });
      expect(code).toBe(0);
      expect(out).toContain("unavailable: invalid verification");
    });
  });

  it("renders repeatable reports as separate sections", () => {
    const report = playwrightReport([
      { title: "one", file: "a.spec.ts", tests: [{ status: "expected", results: [{ status: "passed" }] }] },
    ]);
    const first = write("first.json", report);
    const second = write("second.json", report);
    const { code, out } = run({ report: [first, second] });
    expect(code).toBe(0);
    expect(out.match(/### E2E report/g)).toHaveLength(2);
    expect(out).not.toContain("### Gate");
    expect(out).not.toContain("### Scenario ledger");
  });

  it("renders ledger statistics and affected scenarios", () => {
    const ledger = write("ledger.json", JSON.stringify(ledgerReport()));
    const { code, out } = run({ ledger });
    expect(code).toBe(0);
    expect(out).toContain("### Scenario ledger");
    expect(out).toContain("**Change:** `demo`");
    expect(out).toContain("**Status:** ok");
    expect(out).toContain("**Scenarios:** 3 total, 2 mapped, 1 verified");
    expect(out).toContain("**Tests:** 4 total (3 passed, 1 failed, 0 flaky, 0 expected, 0 skipped)");
    expect(out).toContain("**Unverified scenarios (2):**");
    expect(out).toContain("login works — failed");
    expect(out).toContain("logout works — unmapped — no-match");
    expect(out).not.toContain("profile works");
  });

  it("lists mapped-not-run scenarios as unverified", () => {
    const ledger = write(
      "ledger.json",
      JSON.stringify(
        ledgerReport({
          summary: {
            scenarios: 4,
            mapped: 3,
            verified: 1,
            tests: 4,
            passed: 3,
            failed: 1,
            flaky: 0,
            expected: 0,
            skipped: 0,
          },
          scenarios: [
            { scenario: "login works", spec: "specs/web/spec.md", status: "failed", tests: [] },
            { scenario: "logout works", spec: "specs/web/spec.md", status: "unmapped", tests: [] },
            { scenario: "profile works", spec: "specs/web/spec.md", status: "passed", tests: [] },
            { scenario: "pending flow", spec: "specs/web/spec.md", status: "mapped-not-run", tests: [] },
          ],
        }),
      ),
    );
    const { code, out } = run({ ledger });
    expect(code).toBe(0);
    expect(out).toContain("**Scenarios:** 4 total, 3 mapped, 1 verified");
    expect(out).toContain("**Unverified scenarios (3):**");
    expect(out).toContain("pending flow — mapped-not-run");
    expect(out).not.toContain("profile works —");
  });

  it("escapes unmapped scenario reasons in the affected list", () => {
    const ledger = write(
      "ledger.json",
      JSON.stringify(
        ledgerReport({
          unmappedScenarios: [
            {
              scenario: "logout works",
              reason: "no-match | <script>alert(1)</script>\nnext line",
            },
          ],
        }),
      ),
    );
    const { code, out } = run({ ledger });
    expect(code).toBe(0);
    expect(out).toContain(
      "logout works — unmapped — no-match \\| &lt;script&gt;alert(1)&lt;/script&gt; next line",
    );
    expect(out).not.toContain("<script>");
  });

  it("marks missing report unavailable while keeping valid gate output", () => {
    const gate = write("gate.json", JSON.stringify(gateReport({ verdict: "pass" })));
    const { code, out } = run({ gate, report: [join(root, "missing.json")] });
    expect(code).toBe(0);
    expect(out).toContain("**Verdict:** PASS");
    expect(out).toContain("unavailable: file missing");
  });

  it("marks malformed gate unavailable while keeping report output", () => {
    const gate = write("gate.json", "{ not json");
    const report = write(
      "report.json",
      playwrightReport([
        { title: "one", tests: [{ status: "expected", results: [{ status: "passed" }] }] },
      ]),
    );
    const { code, out } = run({ gate, report: [report] });
    expect(code).toBe(0);
    expect(out).toContain("### Gate");
    expect(out).toContain("unavailable: not valid JSON");
    expect(out).toContain("**Total:** 1");
  });

  it("rejects malformed gate shape as unavailable", () => {
    const gate = write(
      "gate.json",
      JSON.stringify(gateReport({ checks: [{ name: "lint", status: "unknown" }] })),
    );
    const { code, out } = run({ gate });
    expect(code).toBe(0);
    expect(out).toContain("unavailable: invalid check entry");
  });

  it("bounds long failure lists", () => {
    const specs = Array.from({ length: SUMMARY_LIST_LIMIT + 3 }, (_, index) => ({
      title: `failure ${index + 1}`,
      file: "tests/failing.spec.ts",
      tests: [{ results: [{ status: "failed" }] }],
    }));
    const report = write("report.json", playwrightReport(specs));
    const { code, out } = run({ report: [report] });
    expect(code).toBe(0);
    expect(out).toContain(`**Failed tests (${SUMMARY_LIST_LIMIT + 3}):**`);
    expect(out).toContain(`… and 3 more`);
    expect(out).not.toContain(`failure ${SUMMARY_LIST_LIMIT + 1}`);
  });

  it("treats oversized inputs as unavailable", () => {
    const gate = join(root, "large.json");
    writeFileSync(gate, "");
    truncateSync(gate, MAX_REPORT_BYTES + 1);
    const { code, out } = run({ gate });
    expect(code).toBe(0);
    expect(out).toContain("unavailable: file exceeds");
    expect(out).not.toContain("**Verdict:**");
  });

  it("handles a deeply nested report without overflowing the stack", () => {
    const depth = 20000;
    const leaf =
      '{"specs":[{"title":"deep test","tests":[{"results":[{"status":"failed"}]}]}]}';
    const raw =
      '{"suites":[' +
      '{"suites":['.repeat(depth) +
      leaf +
      "]}".repeat(depth) +
      "]}";
    const report = write("deep.json", raw);
    const { code, out } = run({ report: [report] });
    expect(code).toBe(0);
    expect(out).toContain("**Total:** 1");
    expect(out).toContain("deep test");
  });

  it("escapes report text and rejects unsafe artifact URLs", () => {
    const gate = write(
      "gate.json",
      JSON.stringify(
        gateReport({
          checks: [
            {
              name: "lint",
              status: "fail",
              exitCode: 1,
              durationMs: 1,
              reason: "a | b <script>alert(1)</script>",
            },
          ],
        }),
      ),
    );
    const report = write(
      "report.json",
      playwrightReport([
        {
          title: "<img src=x onerror=alert(1)> [link](javascript:alert(1))",
          file: "tests/<b>x</b>.spec.ts",
          tests: [{ results: [{ status: "failed" }] }],
        },
      ]),
    );
    const { code, out } = run({
      gate,
      report: [report],
      artifactsUrl: "javascript:alert(1)",
    });
    expect(code).toBe(0);
    expect(out).toContain("a \\| b &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img src=x");
    expect(out).toContain("unavailable: invalid or unsupported URL");
    expect(out).not.toContain("[Workflow run](javascript:");
  });

  it("rejects duplicate and oversized gate check lists", () => {
    const duplicate = write(
      "duplicate.json",
      JSON.stringify(
        gateReport({
          checks: [
            { name: "lint", status: "pass", exitCode: 0, durationMs: 1 },
            { name: "lint", status: "pass", exitCode: 0, durationMs: 1 },
          ],
        }),
      ),
    );
    const duplicateRun = run({ gate: duplicate });
    expect(duplicateRun.code).toBe(0);
    expect(duplicateRun.out).toContain("unavailable: duplicate check entry");

    const tooMany = write(
      "too-many.json",
      JSON.stringify(
        gateReport({
          checks: Array.from({ length: 20 }, () => ({
            name: "lint",
            status: "pass",
            exitCode: 0,
            durationMs: 1,
          })),
        }),
      ),
    );
    const tooManyRun = run({ gate: tooMany });
    expect(tooManyRun.code).toBe(0);
    expect(tooManyRun.out).toContain("unavailable: too many check entries");
  });

  it("renders an unavailable scenario ledger with its reason", () => {
    const ledger = write(
      "ledger.json",
      JSON.stringify(
        ledgerReport({
          status: "unavailable",
          reason: "no change active",
          scenarios: [],
          unmappedScenarios: [],
        }),
      ),
    );
    const { code, out } = run({ ledger });
    expect(code).toBe(0);
    expect(out).toContain("### Scenario ledger");
    expect(out).toContain("**Status:** unavailable — no change active");
  });
});
