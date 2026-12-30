import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  gate,
  type ExecResult,
  type Executor,
} from "../../src/commands/gate.js";
import {
  worktreeFingerprint,
  writeHookCache,
} from "../../src/commands/gate-hook-cache.js";
import type { Ledger } from "../../src/commands/gate-ledger.js";

let root: string;

function write(rel: string, content: string) {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

const CHANGES = (names: string[]): ExecResult => ({
  exitCode: 0,
  stdout: JSON.stringify({
    root: { path: root },
    changes: names.map((name) => ({ name })),
  }),
  stderr: "",
});

const OK: ExecResult = { exitCode: 0, stdout: "", stderr: "" };

function capture() {
  const lines: string[] = [];
  return { lines, out: (line: string) => lines.push(line) };
}

function report(tests: Array<Record<string, unknown>>, file = "tests/playwright/changes/demo/demo.spec.ts") {
  return JSON.stringify({
    suites: [{ specs: [{ title: "one", file, tests }] }],
    errors: [],
  });
}

function passedTest(duration = 5) {
  return { status: "expected", results: [{ status: "passed", duration }] };
}

function failedTest(duration = 10) {
  return { status: "unexpected", results: [{ status: "failed", duration }] };
}

/**
 * Playwright stand-in: the first run writes its JSON report only when the
 * ledger turned on the extra reporter; the rerun writes its own report.
 */
function ledgerExec(options: {
  first?: ExecResult;
  retry?: ExecResult;
  firstReport?: string;
  retryReport?: string;
  writeFirstReport?: boolean;
  reportFor?: (args: string[]) => string;
} = {}): Executor {
  const calls: string[] = [];
  const exec: Executor = (cmd, args, opts) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === "npx" && args.includes("--last-failed")) {
      const reportPath = opts.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
      if (reportPath) {
        writeFileSync(reportPath, options.retryReport ?? report([passedTest()]));
      }
      return options.retry ?? { exitCode: 0, stdout: "", stderr: "" };
    }
    if (cmd === "npx" && args[0] === "playwright") {
      const at = args.indexOf("--output");
      if (at >= 0) {
        const dir = args[at + 1];
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, ".last-run.json"),
          JSON.stringify({ failedTests: ["t1"] }),
        );
      }
      const reportPath = opts.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
      if (reportPath && options.writeFirstReport !== false) {
        writeFileSync(
          reportPath,
          options.reportFor?.(args) ?? options.firstReport ?? report([passedTest()]),
        );
      }
      return options.first ?? OK;
    }
    if (cmd === "openspec" && args[0] === "list") return CHANGES(["demo"]);
    if (cmd.startsWith("git ")) return OK;
    return OK;
  };
  (exec as unknown as { calls: string[] }).calls = calls;
  return exec;
}

function callsOf(exec: Executor): string[] {
  return (exec as unknown as { calls: string[] }).calls;
}

function readLedger(rel = "out/ledger.json"): Ledger {
  return JSON.parse(readFileSync(join(root, rel), "utf-8")) as Ledger;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-ledger-wiring-"));
  write(
    "package.json",
    JSON.stringify({ scripts: { lint: "eslint .", "test:run": "vitest run" } }),
  );
  write(
    "openspec/changes/demo/specs/demo/spec.md",
    "# Demo\n\n## ADDED Requirements\n\n### Requirement: x\n\n#### Scenario: one\n- **WHEN** a\n- **THEN** b\n",
  );
  write("tests/playwright/changes/demo/demo.spec.ts", "test('one', async () => {});\n");
  write("playwright.config.ts", "export default {};\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("gate --ledger wiring", () => {
  it("rejects --ledger with --hook before running anything", async () => {
    const exec = ledgerExec();
    const code = await gate(
      "demo",
      { hook: true, only: "e2e", ledger: "out/ledger" },
      { cwd: root, exec, err: () => {}, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(callsOf(exec)).toHaveLength(0);
  });

  it("rejects --ledger with --hook even on a hook cache hit", async () => {
    const fingerprint = worktreeFingerprint(ledgerExec(), root);
    writeHookCache(root, {
      fingerprint,
      verdict: "pass",
      changeKey: "change:demo",
    });
    const exec = ledgerExec();
    const code = await gate(
      "demo",
      { hook: true, only: "e2e", ledger: "out/ledger" },
      { cwd: root, exec, err: () => {}, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(callsOf(exec)).toHaveLength(0);
    expect(existsSync(join(root, "out/ledger.json"))).toBe(false);
  });

  it("rejects --ledger when e2e is not selected", async () => {
    const exec = ledgerExec();
    const code = await gate(
      "demo",
      { only: "lint", ledger: "out/ledger" },
      { cwd: root, exec, out: () => {} },
    );
    expect(code).toBe(2);
    expect(callsOf(exec)).toHaveLength(0);
  });

  it("rejects --ledger when no active change can be resolved", async () => {
    const exec: Executor = (cmd, args) => {
      if (cmd === "openspec" && args[0] === "list") return CHANGES(["a", "b"]);
      return OK;
    };
    const errs: string[] = [];
    const code = await gate(
      undefined,
      { only: "e2e", ledger: "out/ledger" },
      { cwd: root, exec, out: () => {}, err: (line) => errs.push(line) },
    );
    expect(code).toBe(2);
    expect(errs.join("\n")).toContain("multiple active changes");
    expect(existsSync(join(root, "out/ledger.json"))).toBe(false);
  });

  it("writes an ok ledger from a single passing run and adds ledgerPath", async () => {
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    expect(callsOf(exec).some((c) => c.includes("--add-reporter=json"))).toBe(true);
    // A ledger-only run keeps its failure artifacts in the configured outputDir.
    const first = callsOf(exec).find((c) => c.startsWith("npx playwright test"));
    expect(first).not.toContain("--output");

    const ledger = readLedger();
    expect(ledger.status).toBe("ok");
    expect(ledger.tests).toEqual([
      {
        title: "one",
        file: "tests/playwright/changes/demo/demo.spec.ts",
        suite: "web",
        status: "passed",
        attempts: 1,
        durationMs: 5,
      },
    ]);
    expect(existsSync(join(root, "out/ledger.md"))).toBe(true);

    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.ledgerPath).toBe(join(root, "out/ledger.json"));
  });

  it("leaves reporters and files untouched when --ledger is absent", async () => {
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    expect(callsOf(exec).some((c) => c.includes("--add-reporter"))).toBe(false);
    expect(existsSync(join(root, "out/ledger.json"))).toBe(false);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output).not.toHaveProperty("ledgerPath");
  });

  it("does not change the verdict or check details", async () => {
    const withLedger = capture();
    const without = capture();
    const ledgerCode = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", json: true },
      { cwd: root, exec: ledgerExec(), out: withLedger.out },
    );
    const plainCode = await gate(
      "demo",
      { only: "e2e", json: true },
      { cwd: root, exec: ledgerExec(), out: without.out },
    );
    expect(ledgerCode).toBe(plainCode);
    const a = JSON.parse(withLedger.lines.join("\n"));
    const b = JSON.parse(without.lines.join("\n"));
    delete a.ledgerPath;
    expect(b).not.toHaveProperty("verification");
    // Wall-clock duration is the only expected difference.
    for (const report of [a, b]) {
      for (const check of report.checks) check.durationMs = 0;
    }
    expect(a).toEqual(b);
  });

  it("keeps the verdict and marks the ledger unavailable when the report is missing", async () => {
    const exec = ledgerExec({ writeFirstReport: false });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const ledger = readLedger();
    expect(ledger.status).toBe("unavailable");
    expect(ledger.reason).toContain("first-run report report file missing");
  });

  it("merges the first run with a flaky rerun", async () => {
    const exec = ledgerExec({
      first: { exitCode: 1, stdout: "", stderr: "boom" },
      firstReport: report([failedTest(100)]),
      // A fresh rerun process reports a first-attempt pass as `expected`.
      retryReport: report([passedTest(200)]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const ledger = readLedger();
    expect(ledger.status).toBe("ok");
    expect(ledger.tests).toHaveLength(1);
    expect(ledger.tests[0]).toMatchObject({
      status: "flaky",
      attempts: 2,
      durationMs: 300,
    });
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.flaky).toHaveLength(1);
  });

  it("records kept report paths for a default single-run ledger", async () => {
    write(".gitignore", "tmp/\n");
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const ledger = readLedger();
    expect(ledger.evidence?.reports).toEqual([
      expect.stringMatching(/^tmp\/gate-flake-.*\/first\/report\.json$/),
    ]);
    expect(ledger.evidence?.artifacts).toEqual([
      expect.stringMatching(/^tmp\/gate-flake-.*$/),
    ]);
    for (const path of [
      ...(ledger.evidence?.reports ?? []),
      ...(ledger.evidence?.artifacts ?? []),
    ]) {
      expect(existsSync(join(root, path))).toBe(true);
    }
  });

  it("records retained report and artifact paths inside the project", async () => {
    write(".gitignore", "tmp/\n");
    const exec = ledgerExec({
      first: { exitCode: 1, stdout: "", stderr: "boom" },
      firstReport: report([failedTest(100)]),
      retryReport: report([passedTest(200)]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const ledger = readLedger();
    expect(ledger.evidence?.reports.length).toBeGreaterThan(0);
    expect(ledger.evidence?.artifacts.length).toBeGreaterThan(0);
    for (const report of ledger.evidence?.reports ?? []) {
      expect(report).toMatch(/^tmp\/gate-flake-/);
      expect(existsSync(join(root, report))).toBe(true);
    }
    for (const artifact of ledger.evidence?.artifacts ?? []) {
      expect(artifact).toMatch(/^tmp\/gate-flake-/);
      expect(existsSync(join(root, artifact))).toBe(true);
    }
  });

  it("keeps both suites' results in a web + api ledger", async () => {
    write("tests/api/api-client.ts", "// openspec-pw:api-suite\n");
    write("playwright.api.config.ts", "// openspec-pw:api-suite\n");
    write("tests/api/changes/demo/api.spec.ts", "test('one', async () => {});\n");
    const exec = ledgerExec({
      reportFor: (args) =>
        args.some((arg) => arg.replace(/\\/g, "/").includes("tests/api"))
          ? report([passedTest(7)], "tests/api/changes/demo/api.spec.ts")
          : report([passedTest(5)]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const ledger = readLedger();
    expect(ledger.suites).toEqual(["api", "web"]);
    expect(ledger.tests).toEqual([
      {
        title: "one",
        file: "tests/api/changes/demo/api.spec.ts",
        suite: "api",
        status: "passed",
        attempts: 1,
        durationMs: 7,
      },
      {
        title: "one",
        file: "tests/playwright/changes/demo/demo.spec.ts",
        suite: "web",
        status: "passed",
        attempts: 1,
        durationMs: 5,
      },
    ]);
    expect(ledger.scenarios[0].tests).toHaveLength(2);
  });

  it("exits 2 when the ledger cannot be written", async () => {
    write("out", "not a directory");
    const exec = ledgerExec();
    const errs: string[] = [];
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", json: true },
      { cwd: root, exec, out: () => {}, err: (line) => errs.push(line) },
    );
    expect(code).toBe(2);
    expect(errs.join("\n")).toContain("ledger write failed");
  });
});

describe("gate --require-verified", () => {
  it("passes when every scenario has a passing executed test without writing a ledger", async () => {
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    expect(existsSync(join(root, "out/ledger.json"))).toBe(false);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.verification).toEqual({
      scenarios: 1,
      verified: 1,
      status: "pass",
    });
    expect(output).not.toHaveProperty("ledgerPath");
  });

  it("fails when a static-only scenario is mapped-not-run and records it in the ledger", async () => {
    write(
      "openspec/changes/demo/specs/demo/spec.md",
      [
        "# Demo",
        "",
        "### Requirement: x",
        "",
        "#### Scenario: one",
        "- **WHEN** a",
        "",
        "#### Scenario: two",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      "tests/playwright/changes/demo/demo.spec.ts",
      "test('one', async () => {});\ntest('two', async () => {});\n",
    );
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", ledger: "out/ledger", requireVerified: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.verdict).toBe("fail");
    expect(output.verification).toEqual({
      scenarios: 2,
      verified: 1,
      status: "fail",
    });
    const e2e = output.checks.find((check: { name: string }) => check.name === "e2e");
    expect(e2e.status).toBe("fail");
    expect(e2e.exitCode).toBe(1);
    expect(e2e.reason).toContain("verified scenarios 1/2");

    const ledger = readLedger();
    expect(ledger.scenarios[1]).toMatchObject({
      scenario: "two",
      status: "mapped-not-run",
      tests: [expect.objectContaining({ status: "not-run" })],
    });
    expect(ledger.evidence?.command).toContain("--require-verified");
    expect(ledger.evidence?.gate.verdict).toBe("fail");
    expect(
      ledger.evidence?.gate.checks.find(
        (check: { name: string; reason?: string }) => check.name === "e2e",
      )?.reason,
    ).toContain("verified scenarios 1/2");
  });

  it("exits 2 and marks e2e error when the first report is unavailable", async () => {
    const exec = ledgerExec({ writeFirstReport: false });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(2);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.verification).toEqual({
      scenarios: 1,
      verified: 0,
      status: "unavailable",
    });
    const e2e = output.checks.find((check: { name: string }) => check.name === "e2e");
    expect(e2e.status).toBe("error");
    expect(e2e.exitCode).toBeNull();
    expect(e2e.reason).toContain("scenario verification unavailable");
  });

  it("exits 2 when an earlier failure stops e2e before verification", async () => {
    write("package.json", JSON.stringify({ scripts: { lint: "eslint ." } }));
    const exec: Executor = (cmd, args, opts) => {
      if (cmd === "openspec" && args[0] === "list") return CHANGES(["demo"]);
      if (cmd === "npm" && args[0] === "run" && args[1] === "lint") {
        return { exitCode: 1, stdout: "", stderr: "lint failed" };
      }
      return ledgerExec()(cmd, args, opts);
    };
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "lint,e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(2);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.verdict).toBe("inconclusive");
    expect(output.verification).toEqual({
      scenarios: 1,
      verified: 0,
      status: "unavailable",
    });
    const e2e = output.checks.find((check: { name: string }) => check.name === "e2e");
    expect(e2e).toMatchObject({
      name: "e2e",
      status: "error",
      exitCode: null,
    });
    expect(e2e.reason).toContain("scenario verification unavailable");
  });

  it("does not change the verdict when the change has zero scenarios", async () => {
    write(
      "openspec/changes/empty/specs/demo/spec.md",
      "# Empty\n\n### Requirement: x\n\nNo scenarios yet.\n",
    );
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "empty",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.verification).toEqual({
      scenarios: 0,
      verified: 0,
      status: "pass",
    });
    expect(output.checks[0].status).toBe("skipped");
  });

  it("rejects a nonexistent change before running e2e", async () => {
    const exec = ledgerExec();
    const errors: string[] = [];
    const code = await gate(
      "nonexistent-change",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: () => {}, err: (line) => errors.push(line) },
    );
    expect(code).toBe(2);
    expect(errors.join("\n")).toContain('change "nonexistent-change" not found');
    expect(callsOf(exec)).toHaveLength(0);
  });

  it("rejects a change without delta specs before running e2e", async () => {
    mkdirSync(join(root, "openspec", "changes", "no-specs"), { recursive: true });
    const exec = ledgerExec();
    const errors: string[] = [];
    const code = await gate(
      "no-specs",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: () => {}, err: (line) => errors.push(line) },
    );
    expect(code).toBe(2);
    expect(errors.join("\n")).toContain("has no delta specs");
    expect(callsOf(exec)).toHaveLength(0);
  });

  it("rejects a change with an empty specs directory before running e2e", async () => {
    mkdirSync(join(root, "openspec", "changes", "empty-specs", "specs"), {
      recursive: true,
    });
    const exec = ledgerExec();
    const errors: string[] = [];
    const code = await gate(
      "empty-specs",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: () => {}, err: (line) => errors.push(line) },
    );
    expect(code).toBe(2);
    expect(errors.join("\n")).toContain("has no delta specs");
    expect(callsOf(exec)).toHaveLength(0);
  });

  it("rejects an auto-resolved change without delta specs before running e2e", async () => {
    rmSync(join(root, "openspec", "changes", "demo", "specs"), {
      recursive: true,
      force: true,
    });
    const exec = ledgerExec();
    const errors: string[] = [];
    const code = await gate(
      undefined,
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: () => {}, err: (line) => errors.push(line) },
    );
    expect(code).toBe(2);
    expect(errors.join("\n")).toContain("has no delta specs");
    expect(callsOf(exec).filter((call) => call.includes("playwright"))).toHaveLength(0);
  });

  it("does not verify same-titled scenarios from another requirement", async () => {
    write(
      "openspec/changes/demo/specs/detail/spec.md",
      [
        "# Detail",
        "",
        "### Requirement: Detail",
        "",
        "#### Scenario: one",
        "- **WHEN** b",
        "- **THEN** c",
        "",
      ].join("\n"),
    );
    write(
      "tests/playwright/changes/demo/demo.spec.ts",
      ["// spec: demo#x", "test('one', async () => {});", ""].join("\n"),
    );
    const exec = ledgerExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", requireVerified: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const output = JSON.parse(lines.lines.join("\n"));
    expect(output.verification).toEqual({
      scenarios: 2,
      verified: 1,
      status: "fail",
    });
    const e2e = output.checks.find(
      (check: { name: string }) => check.name === "e2e",
    );
    expect(e2e.reason).toContain("verified scenarios 1/2");
  });

  it("rejects --hook and missing e2e before running checks", async () => {
    const hookExec = ledgerExec();
    const hookCode = await gate(
      "demo",
      { only: "e2e", hook: true, requireVerified: true },
      { cwd: root, exec: hookExec, err: () => {}, hookPayload: {} },
    );
    expect(hookCode).toBe(2);
    expect(callsOf(hookExec)).toHaveLength(0);

    const lintExec = ledgerExec();
    const lintCode = await gate(
      "demo",
      { only: "lint", requireVerified: true },
      { cwd: root, exec: lintExec, err: () => {} },
    );
    expect(lintCode).toBe(2);
    expect(callsOf(lintExec)).toHaveLength(0);
  });
});
