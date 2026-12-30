import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  ALL_CHECKS,
  DEFAULT_CHECKS,
  computeVerdict,
  countScenarios,
  defaultExecutor,
  exitCodeForVerdict,
  findPlaywrightConfig,
  gate,
  isCheckConfigFile,
  selectChecks,
  type ExecResult,
  type Executor,
} from "../src/commands/gate.js";

// ─── Pure helpers ────────────────────────────────────────────────────────

describe("check selection", () => {
  it("defaults to the documented order", () => {
    expect(DEFAULT_CHECKS).toEqual([
      "validate",
      "lint",
      "typecheck",
      "test",
      "flake",
      "e2e",
    ]);
    expect(ALL_CHECKS).toContain("coverage");
    expect(ALL_CHECKS).toContain("audit");
    expect(DEFAULT_CHECKS).not.toContain("coverage");
  });

  it("honours --only", () => {
    const r = selectChecks("lint,typecheck");
    expect("checks" in r && r.checks).toEqual(["lint", "typecheck"]);
  });

  it("honours --skip", () => {
    const r = selectChecks(undefined, "e2e,flake");
    expect("checks" in r && r.checks).toEqual([
      "validate",
      "lint",
      "typecheck",
      "test",
    ]);
  });

  it("rejects unknown names with the valid list", () => {
    const r = selectChecks("lint,typo");
    expect("error" in r && r.error).toContain("typo");
    expect("error" in r && r.error).toContain("validate");
  });

  it("rejects an empty result set", () => {
    const r = selectChecks(undefined, "validate,lint,typecheck,test,flake,e2e");
    expect("error" in r).toBe(true);
  });

  it("rejects an empty --only", () => {
    expect("error" in selectChecks("  ")).toBe(true);
  });
});

describe("verdict and exit codes", () => {
  const res = (status: "pass" | "fail" | "skipped" | "error") => ({
    name: "lint" as const,
    status,
    exitCode: status === "pass" ? 0 : 1,
    durationMs: 1,
  });

  it("maps pass → 0, fail → 1, undecidable → 2", () => {
    expect(exitCodeForVerdict(computeVerdict([res("pass")]))).toBe(0);
    expect(exitCodeForVerdict(computeVerdict([res("fail")]))).toBe(1);
    expect(exitCodeForVerdict(computeVerdict([res("error")]))).toBe(2);
  });

  it("skipped never fails and never counts as passing", () => {
    expect(computeVerdict([res("pass"), res("skipped")])).toBe("pass");
  });

  it("one undecidable check beats everything else", () => {
    expect(computeVerdict([res("pass"), res("fail"), res("error")])).toBe(
      "inconclusive",
    );
  });
});

describe("check config detection", () => {
  it("matches the files that loosen a check", () => {
    expect(isCheckConfigFile("eslint.config.js")).toBe(true);
    expect(isCheckConfigFile("packages/app/.eslintrc.json")).toBe(true);
    expect(isCheckConfigFile("tsconfig.build.json")).toBe(true);
    expect(isCheckConfigFile("tests/playwright/playwright.config.ts")).toBe(true);
    expect(isCheckConfigFile("vitest.config.mts")).toBe(true);
  });

  it("does not match ordinary source or unrelated json", () => {
    expect(isCheckConfigFile("src/commands/gate.ts")).toBe(false);
    expect(isCheckConfigFile("package.json")).toBe(false);
    expect(isCheckConfigFile("docs/tsconfig-guide.md")).toBe(false);
  });
});

// ─── Gate end-to-end with an injected executor ───────────────────────────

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
const FAIL: ExecResult = { exitCode: 1, stdout: "", stderr: "boom: assertion failed" };
const MISSING: ExecResult = {
  exitCode: null,
  stdout: "",
  stderr: "",
  failure: { kind: "missing", message: "command not found: openspec" },
};

function makeExec(overrides: Record<string, ExecResult> = {}): Executor {
  const calls: string[] = [];
  const exec: Executor = (cmd, args) => {
    const key = [cmd, ...args].join(" ");
    calls.push(key);
    for (const [prefix, result] of Object.entries(overrides)) {
      if (key.startsWith(prefix)) return result;
    }
    if (key.startsWith("openspec list")) return CHANGES(["demo"]);
    if (key.startsWith("git diff --numstat")) return OK;
    if (key.startsWith("git ls-files")) return OK;
    if (key.startsWith("git diff -U0")) return OK;
    return OK;
  };
  (exec as unknown as { calls: string[] }).calls = calls;
  return exec;
}

function capture() {
  const lines: string[] = [];
  return { lines, out: (l: string) => lines.push(l) };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-test-"));
  write(
    "package.json",
    JSON.stringify({ scripts: { lint: "eslint .", typecheck: "tsc", "test:run": "vitest run" } }),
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

describe("gate", () => {
  it("passes when every check is green", async () => {
    const exec = makeExec();
    const code = await gate("demo", { json: true }, { cwd: root, exec, out: () => {} });
    expect(code).toBe(0);
  });

  it("stops at the first failure by default", async () => {
    const exec = makeExec({ "npm run lint": FAIL });
    const code = await gate(
      "demo",
      { json: true },
      { cwd: root, exec, out: () => {} },
    );
    expect(code).toBe(1);
    const calls = (exec as unknown as { calls: string[] }).calls;
    expect(calls.some((c) => c.startsWith("npm run typecheck"))).toBe(false);
  });

  it("keeps going and reports every failure with --keep-going", async () => {
    const exec = makeExec({ "npm run lint": FAIL, "npm run test:run": FAIL });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, keepGoing: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks.filter((c: { status: string }) => c.status === "fail")).toHaveLength(2);
  });

  it("returns 2 when a tool is missing", async () => {
    const exec = makeExec({ "openspec validate": MISSING });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(2);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.verdict).toBe("inconclusive");
    expect(report.checks[0].status).toBe("error");
  });

  it("returns 2 when a check times out", async () => {
    const exec = makeExec({
      "openspec validate": {
        exitCode: null,
        stdout: "",
        stderr: "",
        failure: { kind: "timeout", message: "timed out after 60s" },
      },
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "validate" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(2);
    expect(JSON.parse(lines.lines[0]).checks[0].reason).toContain("timed out");
  });

  it("also validates the main spec of a capability the delta touches", async () => {
    write("openspec/specs/demo/spec.md", "# Demo Specification\n");
    const exec = makeExec({ "openspec validate demo --type spec": FAIL });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "validate" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("fail");
  });

  it("returns 2 when several changes are active and none is named", async () => {
    const exec: Executor = (cmd, args) => {
      const key = [cmd, ...args].join(" ");
      if (key.startsWith("openspec list")) return CHANGES(["a", "b"]);
      return OK;
    };
    const errors = capture();
    const code = await gate(undefined, {}, { cwd: root, exec, err: errors.out });
    expect(code).toBe(2);
    expect(errors.lines.join("\n")).toContain("multiple active changes");
  });

  it("runs checks that need no change even when several changes are active", async () => {
    // A PR job runs `--only lint,typecheck,test,flake`; none of those reads a
    // change, so an open second change must not turn the job red.
    const exec: Executor = (cmd, args) => {
      const key = [cmd, ...args].join(" ");
      if (key.startsWith("openspec list")) return CHANGES(["a", "b"]);
      return OK;
    };
    const errors = capture();
    const code = await gate(
      undefined,
      { only: "lint,typecheck" },
      { cwd: root, exec, err: errors.out },
    );
    expect(code).toBe(0);
    expect(errors.lines.join("\n")).not.toContain("multiple active changes");
  });

  it("runs flake and audit without naming a change", async () => {
    // Both take an optional change name; the PR job selects them without one.
    const exec = makeExec({ "openspec list": CHANGES(["a", "b"]) });
    const errors = capture();
    const code = await gate(
      undefined,
      { only: "flake,audit" },
      { cwd: root, exec, err: errors.out },
    );
    expect(code).toBe(0);
    expect(errors.lines.join("\n")).not.toContain("multiple active changes");
    const calls = (exec as unknown as { calls: string[] }).calls;
    expect(calls.some((c) => /flake --gate HIGH$/.test(c))).toBe(true);
    expect(calls.some((c) => c.endsWith("audit --gate"))).toBe(true);
  });

  it("emits a single JSON object with the documented shape", async () => {
    const exec = makeExec();
    const lines = capture();
    await gate("demo", { json: true }, { cwd: root, exec, out: lines.out });
    expect(lines.lines).toHaveLength(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report).toMatchObject({
      verdict: "pass",
      change: "demo",
      totals: { pass: expect.any(Number), fail: 0, skipped: expect.any(Number), error: 0 },
    });
    expect(Array.isArray(report.checks)).toBe(true);
    expect(Array.isArray(report.flags)).toBe(true);
    for (const check of report.checks) {
      expect(check).toHaveProperty("name");
      expect(check).toHaveProperty("status");
      expect(check).toHaveProperty("exitCode");
      expect(check).toHaveProperty("durationMs");
    }
  });

  it("runs coverage and audit only when asked for", async () => {
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "coverage,audit" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks.map((c: { name: string }) => c.name)).toEqual([
      "coverage",
      "audit",
    ]);
    // Without --coverage-min there is no threshold to judge against.
    expect(report.checks[0].status).toBe("skipped");
    expect(report.checks[1].status).toBe("pass");
  });

  it("passes a coverage threshold through when given one", async () => {
    const exec = makeExec();
    const lines = capture();
    await gate(
      "demo",
      { json: true, only: "coverage", coverageMin: "80" },
      { cwd: root, exec, out: lines.out },
    );
    const calls = (exec as unknown as { calls: string[] }).calls;
    expect(calls.some((c) => c.includes("coverage demo --fail-under 80"))).toBe(true);
  });

  it("skips lint when package.json has no such script, and says why", async () => {
    write("package.json", JSON.stringify({ scripts: { "test:run": "vitest run" } }));
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "lint" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("skipped");
    expect(report.checks[0].reason).toContain("no `lint` script");
  });
});

describe("false-green guards", () => {
  it("fails e2e when the delta spec has scenarios but no tests", async () => {
    rmSync(join(root, "tests/playwright/changes/demo"), { recursive: true, force: true });
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "e2e" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("fail");
    expect(report.checks[0].reason).toContain("no test files");
  });

  it("skips e2e when the change has no scenarios at all", async () => {
    write(
      "openspec/changes/demo/specs/demo/spec.md",
      "# Demo\n\n## ADDED Requirements\n\n### Requirement: x\n",
    );
    rmSync(join(root, "tests/playwright/changes/demo"), { recursive: true, force: true });
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "e2e" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("skipped");
    expect(report.checks[0].reason).toContain("no scenarios");
  });

  it("recognizes playwright.config.mjs", () => {
    rmSync(join(root, "playwright.config.ts"), { force: true });
    const config = join(root, "playwright.config.mjs");
    writeFileSync(config, "export default {};\n");
    expect(findPlaywrightConfig(root)).toBe(config);
  });

  it("does not fail when the project has no Playwright config at all", async () => {
    rmSync(join(root, "playwright.config.ts"), { force: true });
    rmSync(join(root, "tests/playwright/changes/demo"), { recursive: true, force: true });
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "e2e" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("skipped");
    expect(report.checks[0].reason).toContain("no playwright config");
  });

  it("fails when the diff adds a test.fixme", async () => {
    const exec = makeExec({
      "git diff -U0": {
        exitCode: 0,
        stdout: [
          "diff --git a/tests/playwright/changes/demo/demo.spec.ts b/tests/playwright/changes/demo/demo.spec.ts",
          "--- a/tests/playwright/changes/demo/demo.spec.ts",
          "+++ b/tests/playwright/changes/demo/demo.spec.ts",
          "@@ -10,0 +11,2 @@",
          "+test.fixme('broken', async () => {});",
          "+",
        ].join("\n"),
        stderr: "",
      },
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "e2e" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].reason).toContain("demo.spec.ts:11");
  });

  it("flags a loosened check config without failing the gate", async () => {
    const exec = makeExec({
      "git diff --numstat": {
        exitCode: 0,
        stdout: "2\t0\teslint.config.js\n5\t1\tsrc/gate.ts\n",
        stderr: "",
      },
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "lint" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.flags).toEqual([{ path: "eslint.config.js", added: 2, removed: 0 }]);
  });

  it("flags a raised test timeout without failing the gate", async () => {
    const exec = makeExec({
      "git diff -U0": {
        exitCode: 0,
        stdout: [
          "--- a/tests/playwright/changes/demo/a.spec.ts",
          "+++ b/tests/playwright/changes/demo/a.spec.ts",
          "@@ -7,1 +7,1 @@",
          "-  await page.waitForSelector('#x', { timeout: 5000 });",
          "+  await page.waitForSelector('#x', { timeout: 30000 });",
        ].join("\n"),
        stderr: "",
      },
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "lint" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.flags).toEqual([
      {
        path: "tests/playwright/changes/demo/a.spec.ts",
        added: 0,
        removed: 0,
        reason: "timeout 5000 → 30000 at line 7",
      },
    ]);
  });
});

describe("stop-hook mode", () => {
  const lintCalls = (exec: Executor) =>
    (exec as unknown as { calls: string[] }).calls.filter((c) =>
      c.startsWith("npm run lint"),
    ).length;

  it("never blocks twice in a row (stop_hook_active)", async () => {
    const exec = makeExec({ "npm run lint": FAIL });
    const lines = capture();
    const code = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: lines.out, hookPayload: { stop_hook_active: true } },
    );
    expect(code).toBe(0);
    expect(lintCalls(exec)).toBe(0);
    expect(lines.lines.join("\n")).toContain("already blocked");
  });

  it("reports an invalid shape once, then honors stop_hook_active", async () => {
    rmSync(join(root, "playwright.config.ts"));
    rmSync(join(root, "tests/playwright"), { recursive: true, force: true });
    write("tests/api/api-client.ts", "// openspec-pw:api-suite\n");
    write("playwright.api.config.ts", "// openspec-pw:api-suite\n");

    const exec = makeExec();
    const first = capture();
    const blocked = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: first.out, hookPayload: {} },
    );
    expect(blocked).toBe(2);
    expect(first.lines.join("\n")).toContain("Invalid project shape");

    const second = capture();
    const released = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: second.out, hookPayload: { stop_hook_active: true } },
    );
    expect(released).toBe(0);
    expect(second.lines.join("\n")).toContain("already blocked");
  });

  it("blocks with exit 2 when the gate is red", async () => {
    const exec = makeExec({ "npm run lint": FAIL });
    const lines = capture();
    const code = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(lines.lines.join("\n")).toContain("fail");
  });

  it("rejects --repeat in hook mode before running any check", async () => {
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { hook: true, only: "lint", repeat: "2" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(lintCalls(exec)).toBe(0);
    expect(lines.lines.join("\n")).toContain(
      "--repeat is not supported with --hook",
    );
  });

  it("writes a cache entry and reuses it when the tree is unchanged", async () => {
    const exec = makeExec();
    const lines = capture();
    const first = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(first).toBe(0);
    expect(existsSync(join(root, ".claude", ".openspec-pw-gate-cache.json"))).toBe(true);

    const before = lintCalls(exec);
    const second = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(second).toBe(0);
    expect(lintCalls(exec)).toBe(before);
  });

  it("reuses a cached failure without re-running", async () => {
    const exec = makeExec({ "npm run lint": FAIL });
    const lines = capture();
    await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    const before = lintCalls(exec);
    const second = await gate(
      "demo",
      { hook: true, only: "lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(second).toBe(2);
    expect(lintCalls(exec)).toBe(before);
  });
});

describe("stop-hook change scope", () => {
  const callsOf = (exec: Executor): string[] =>
    (exec as unknown as { calls: string[] }).calls;

  it("skips change-scoped checks when no change is active", async () => {
    const exec = makeExec({ "openspec list": CHANGES([]) });
    const lines = capture();
    const code = await gate(
      undefined,
      { hook: true, only: "validate,removal,lint,typecheck,test" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(0);
    const text = lines.lines.join("\n");
    expect(text).toContain("validate → skipped");
    expect(text).toContain("removal → skipped");
    expect(text).toContain("change unresolved: no active change");
    expect(text).toContain("lint → pass");
    expect(callsOf(exec).some((c) => c.startsWith("openspec validate"))).toBe(false);
    expect(callsOf(exec).some((c) => c.startsWith("npm run lint"))).toBe(true);
  });

  it("skips change-scoped checks with two active changes and lists candidates", async () => {
    const exec = makeExec({ "openspec list": CHANGES(["a", "b"]) });
    const lines = capture();
    const code = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(0);
    const text = lines.lines.join("\n");
    expect(text).toContain("validate → skipped");
    expect(text).toContain("multiple active changes (a, b)");
    expect(text).toContain("lint → pass");
  });

  it("still exits 2 without a change in non-hook mode", async () => {
    const exec = makeExec({ "openspec list": CHANGES([]) });
    const errors = capture();
    const code = await gate(
      undefined,
      { only: "validate" },
      { cwd: root, exec, err: errors.out },
    );
    expect(code).toBe(2);
    expect(errors.lines.join("\n")).toContain("no active change");
  });

  it("still exits 2 in hook mode when openspec is unavailable", async () => {
    const exec = makeExec({
      "openspec list": MISSING,
      "npx openspec": MISSING,
    });
    const lines = capture();
    const code = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(lines.lines.join("\n")).toContain("command not found");
  });

  it("still exits 2 in hook mode when openspec output is unparsable", async () => {
    const exec = makeExec({
      "openspec list": { exitCode: 0, stdout: "not json", stderr: "" },
    });
    const lines = capture();
    const code = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(lines.lines.join("\n")).toContain("could not parse");
  });

  it("skips e2e when no change is active instead of blocking", async () => {
    // No suite specs, so the "no scenarios" guard would erase the skip reason.
    rmSync(join(root, "tests/playwright/changes/demo"), { recursive: true, force: true });
    const exec = makeExec({ "openspec list": CHANGES([]) });
    const lines = capture();
    const code = await gate(
      undefined,
      { hook: true, only: "validate,e2e" },
      { cwd: root, exec, err: lines.out, hookPayload: {} },
    );
    expect(code).toBe(0);
    const text = lines.lines.join("\n");
    expect(text).toContain("e2e → skipped");
    expect(text).toContain("change unresolved: no active change");
    expect(text).not.toContain("change has no scenarios");
  });

  it("does not replay a no-change pass after a change appears", async () => {
    const first = makeExec({ "openspec list": CHANGES([]) });
    const firstLines = capture();
    const initial = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec: first, err: firstLines.out, hookPayload: {} },
    );
    expect(initial).toBe(0);

    // The git fingerprint is unchanged; only the change list differs.
    const second = makeExec({
      "openspec list": CHANGES(["demo"]),
      "npm run lint": FAIL,
    });
    const secondLines = capture();
    const code = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec: second, err: secondLines.out, hookPayload: {} },
    );
    expect(code).toBe(2);
    expect(secondLines.lines.join("\n")).toContain("lint → fail");
  });

  it("still reuses a no-change pass while no change exists", async () => {
    const first = makeExec({ "openspec list": CHANGES([]) });
    const initial = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec: first, err: capture().out, hookPayload: {} },
    );
    expect(initial).toBe(0);

    const second = makeExec({
      "openspec list": CHANGES([]),
      "npm run lint": FAIL,
    });
    const code = await gate(
      undefined,
      { hook: true, only: "validate,lint" },
      { cwd: root, exec: second, err: capture().out, hookPayload: {} },
    );
    expect(code).toBe(0);
  });
});

describe("runtime flake evidence", () => {
  beforeEach(() => {
    write(".gitignore", "tmp/\n");
  });

  function callsOf(exec: Executor): string[] {
    return (exec as unknown as { calls: string[] }).calls;
  }

  function reportWith(
    results: Array<{
      status: string;
      attachments?: Array<{ name: string; path: string }>;
      error?: { message?: string; value?: string };
    }>,
    errors: unknown[] = [],
  ) {
    return {
      suites: [
        {
          specs: [
            {
              title: "one",
              file: "tests/playwright/changes/demo/demo.spec.ts",
              tests: [{ status: "expected", results }],
            },
          ],
        },
      ],
      errors,
    };
  }

  function flakeExec(options: {
    report?: unknown;
    rawReport?: string;
    first?: ExecResult;
    retry?: ExecResult;
    writeLastRun?: boolean;
    failedIds?: string[];
  } = {}): Executor {
    const calls: string[] = [];
    const exec: Executor = (cmd, args, opts) => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "npx" && args.includes("--last-failed")) {
        const reportPath = opts.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
        if (reportPath) {
          const body =
            options.rawReport ??
            JSON.stringify(options.report ?? reportWith([{ status: "failed" }]));
          writeFileSync(reportPath, body);
        }
        return options.retry ?? { exitCode: 1, stdout: "", stderr: "still failing" };
      }
      if (cmd === "npx" && args[0] === "playwright") {
        const at = args.indexOf("--output");
        if (at >= 0) {
          const dir = args[at + 1];
          mkdirSync(dir, { recursive: true });
          if (options.writeLastRun !== false) {
            writeFileSync(
              join(dir, ".last-run.json"),
              JSON.stringify({ failedTests: options.failedIds ?? ["t1"] }),
            );
          }
        }
        return options.first ?? { exitCode: 1, stdout: "", stderr: "boom" };
      }
      if (cmd === "openspec" && args[0] === "list") return CHANGES(["demo"]);
      return OK;
    };
    (exec as unknown as { calls: string[] }).calls = calls;
    return exec;
  }

  it("merges env instead of replacing the process environment", () => {
    const res = defaultExecutor(
      process.execPath,
      [
        "-e",
        "process.stdout.write((process.env.PW_TEST_ENV ?? '') + String(!!process.env.PATH))",
      ],
      { cwd: root, timeoutMs: 10_000, env: { PW_TEST_ENV: "ok" } },
    );
    expect(res.failure).toBeUndefined();
    expect(res.stdout).toBe("oktrue");
  });

  it("rejects invalid repeat counts and strict-flake without repeat", async () => {
    for (const options of [
      { repeat: "0" },
      { repeat: "-1" },
      { repeat: "abc" },
      { strictFlake: true },
    ]) {
      const exec = flakeExec();
      const code = await gate(
        "demo",
        { only: "e2e", ...options },
        { cwd: root, exec, out: () => {} },
      );
      expect(code).toBe(2);
      expect(callsOf(exec)).toHaveLength(0);
    }
  });

  it("does not rerun when the first run passes", async () => {
    const exec = flakeExec({ first: OK });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    expect(callsOf(exec).some((c) => c.includes("--last-failed"))).toBe(false);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.flaky).toBeUndefined();
    expect(report.flakeRunDir.startsWith(join(root, "tmp"))).toBe(true);
  });

  it("reports a first-attempt pass on rerun as flaky and exits 0", async () => {
    const exec = flakeExec({ report: reportWith([{ status: "passed" }]) });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks.find((c: { name: string }) => c.name === "e2e").status).toBe("pass");
    expect(report.flaky).toEqual([
      {
        title: "one",
        file: "tests/playwright/changes/demo/demo.spec.ts",
        passed: 1,
        failed: 0,
      },
    ]);
    const calls = callsOf(exec);
    const firstCall = calls.find((c) => c.startsWith("npx playwright test"));
    expect(firstCall).toContain("--output");
    expect(firstCall?.endsWith("first")).toBe(true);
    const retryCall = calls.find((c) => c.includes("--last-failed"));
    expect(retryCall).toContain("--last-failed-file");
    expect(retryCall).toContain("--retries 2");
    expect(retryCall).toContain("--reporter=json");
    expect(retryCall).toContain("--trace=on");
    expect(existsSync(join(report.flakeRunDir, "retry", "last-run-input.json"))).toBe(true);
  });

  it("lists flaky tests in the human verdict", async () => {
    const exec = flakeExec({ report: reportWith([{ status: "passed" }]) });
    const lines = capture();
    await gate("demo", { only: "e2e", repeat: "2" }, { cwd: root, exec, out: lines.out });
    const text = lines.lines.join("\n");
    expect(text).toContain("Flaky E2E tests");
    expect(text).toContain("1 pass / 0 fail");
  });

  it("gives each run its own artifact directory", async () => {
    const dirs: string[] = [];
    for (let i = 0; i < 2; i++) {
      const exec = flakeExec({ first: OK });
      const lines = capture();
      await gate(
        "demo",
        { only: "e2e", repeat: "2", json: true },
        { cwd: root, exec, out: lines.out },
      );
      dirs.push(JSON.parse(lines.lines.join("\n")).flakeRunDir);
    }
    expect(dirs[0]).not.toBe(dirs[1]);
  });

  it("keeps the failed attempt's trace on a retry-recovered test", async () => {
    const exec = flakeExec({
      report: reportWith([
        {
          status: "failed",
          attachments: [{ name: "trace", path: "/tmp/trace.zip" }],
        },
        { status: "passed" },
      ]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.flaky[0]).toMatchObject({ passed: 1, failed: 1, trace: "/tmp/trace.zip" });
  });

  it("turns flaky into a failure with --strict-flake", async () => {
    const exec = flakeExec({ report: reportWith([{ status: "passed" }]) });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", strictFlake: true, json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks.find((c: { name: string }) => c.name === "e2e").status).toBe("fail");
  });

  it("keeps real failures failing and lists no flaky tests", async () => {
    const exec = flakeExec({
      report: reportWith([{ status: "failed" }, { status: "failed" }]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.flaky).toBeUndefined();
    expect(report.checks.find((c: { name: string }) => c.name === "e2e").status).toBe("fail");
  });

  it("does not rerun without a failed-test list and keeps the red", async () => {
    const exec = flakeExec({ writeLastRun: false });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    expect(callsOf(exec).some((c) => c.includes("--last-failed"))).toBe(false);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks[0].reason).toContain("evidence unavailable");
    expect(report.failureCauses).toBeUndefined();
  });

  it("treats a rerun that covers fewer tests than the failed list as evidence unavailable", async () => {
    const exec = flakeExec({
      failedIds: ["t1", "t2"],
      report: reportWith([{ status: "passed" }]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks[0].reason).toContain("evidence unavailable");
  });

  it("returns 2 when the rerun times out", async () => {
    const exec = flakeExec({
      retry: {
        exitCode: null,
        stdout: "",
        stderr: "",
        failure: { kind: "timeout", message: "timed out after 600s" },
      },
    });
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: () => {} },
    );
    expect(code).toBe(2);
  });

  it("treats an unparsable report or fatal errors as evidence unavailable", async () => {
    for (const exec of [
      flakeExec({ rawReport: "" }),
      flakeExec({ rawReport: "{not json" }),
      flakeExec({ report: reportWith([{ status: "passed" }], [{}]) }),
      flakeExec({ report: { suites: [{ specs: [] }] } }),
    ]) {
      const lines = capture();
      const code = await gate(
        "demo",
        { only: "e2e", repeat: "2", json: true },
        { cwd: root, exec, out: lines.out },
      );
      expect(code).toBe(1);
      const report = JSON.parse(lines.lines.join("\n"));
      expect(report.checks[0].reason).toContain("evidence unavailable");
    }
  });

  it("stays red when a rerun skips a first-run failure", async () => {
    const exec = flakeExec({
      report: {
        suites: [
          {
            specs: [
              {
                title: "passed",
                file: "a.spec.ts",
                tests: [
                  { status: "expected", results: [{ status: "passed" }] },
                ],
              },
              {
                title: "skipped",
                file: "a.spec.ts",
                tests: [
                  { status: "skipped", results: [{ status: "skipped" }] },
                ],
              },
            ],
          },
        ],
      },
      failedIds: ["t1", "t2"],
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks[0].reason).toContain("covered 1 of 2");
  });

  it("leaves the plain E2E command untouched without --repeat", async () => {
    const exec = makeExec();
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    // Windows builds the path with backslashes — compare separator-normalized.
    expect(callsOf(exec).map((c) => c.replace(/\\/g, "/"))).toContain(
      "npx playwright test tests/playwright/changes/demo",
    );
    expect(callsOf(exec).some((c) => c.includes("--output"))).toBe(false);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.flakeRunDir).toBeUndefined();
    expect(report.failureCauses).toBeUndefined();
  });

  it("falls back to the OS temp dir when tmp/ is not ignored", async () => {
    rmSync(join(root, ".gitignore"));
    const exec = flakeExec({ first: OK });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.flakeRunDir.startsWith(tmpdir())).toBe(true);
    rmSync(report.flakeRunDir, { recursive: true, force: true });
  });

  it("emits suspected causes in JSON without changing the verdict", async () => {
    const exec = flakeExec({
      report: reportWith([
        {
          status: "failed",
          error: { message: "TimeoutError: locator.click: Timeout 30000ms exceeded" },
        },
        { status: "passed" },
      ]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks[0].status).toBe("pass");
    expect(report.flaky[0]).toMatchObject({ cause: "timing" });
    expect(report.failureCauses[0]).toMatchObject({
      cause: "timing",
      recovered: true,
    });
  });

  it("attributes a real failure and keeps the red", async () => {
    const exec = flakeExec({
      report: reportWith([
        {
          status: "failed",
          error: {
            message:
              "Error: strict mode violation: locator('button') resolved to 2 elements",
          },
        },
      ]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.flaky).toBeUndefined();
    expect(report.failureCauses[0]).toMatchObject({
      cause: "test-code",
      recovered: false,
    });
  });

  it("shows the attribution section in the human verdict", async () => {
    const exec = flakeExec({
      report: reportWith([
        {
          status: "failed",
          error: { message: "TimeoutError: locator.click: Timeout 30000ms exceeded" },
        },
        { status: "passed" },
      ]),
    });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const text = lines.lines.join("\n");
    expect(text).toContain("Failure attribution (suspected)");
    expect(text).toContain("timing");
    expect(text).toContain("advice: use a web-first assertion");
    expect(text).toContain("recovered on rerun; cause unproven");
  });

  it("labels an error-free recovery without an attribution section", async () => {
    const exec = flakeExec({ report: reportWith([{ status: "passed" }]) });
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2" },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(0);
    const text = lines.lines.join("\n");
    expect(text).toContain("recovered on rerun; cause unproven");
    expect(text).not.toContain("Failure attribution (suspected)");
  });

  it("merges attribution from both suites", async () => {
    write("tests/api/api-client.ts", "// openspec-pw:api-suite\n");
    write("playwright.api.config.ts", "export default {};\n");
    write("tests/api/changes/demo/api.spec.ts", "test('one', async () => {});\n");
    const apiReport = {
      suites: [
        {
          specs: [
            {
              title: "api one",
              file: "tests/api/changes/demo/api.spec.ts",
              tests: [
                {
                  expectedStatus: "passed",
                  results: [
                    {
                      status: "failed",
                      error: { message: "TimeoutError: Timeout 1000ms exceeded" },
                    },
                    { status: "passed" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const webReport = {
      suites: [
        {
          specs: [
            {
              title: "web one",
              file: "tests/playwright/changes/demo/demo.spec.ts",
              tests: [
                {
                  results: [
                    {
                      status: "failed",
                      error: {
                        message:
                          "Error: strict mode violation: locator('button') resolved to 2 elements",
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const exec: Executor = (cmd, args, opts) => {
      if (cmd === "npx" && args.includes("--last-failed")) {
        const isApi = args.includes("playwright.api.config.ts");
        const reportPath = opts.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
        if (reportPath) {
          writeFileSync(reportPath, JSON.stringify(isApi ? apiReport : webReport));
        }
        return isApi
          ? { exitCode: 0, stdout: "", stderr: "" }
          : { exitCode: 1, stdout: "", stderr: "still failing" };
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
        return { exitCode: 1, stdout: "", stderr: "boom" };
      }
      if (cmd === "openspec" && args[0] === "list") return CHANGES(["demo"]);
      return OK;
    };
    const lines = capture();
    const code = await gate(
      "demo",
      { only: "e2e", repeat: "2", json: true },
      { cwd: root, exec, out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines.join("\n"));
    expect(report.checks[0].status).toBe("fail");
    expect(report.failureCauses).toEqual([
      expect.objectContaining({ cause: "timing", recovered: true }),
      expect.objectContaining({ cause: "test-code", recovered: false }),
    ]);
  });
});

describe("countScenarios", () => {
  it("counts scenarios across delta spec files", () => {
    write(
      "openspec/changes/demo/specs/other/spec.md",
      "### Requirement: y\n\n#### Scenario: two\n- **WHEN** c\n- **THEN** d\n",
    );
    expect(countScenarios(join(root, "openspec/changes/demo"))).toBe(2);
  });
});

describe("removal check", () => {
  const removedFixture = () => {
    write(
      "openspec/changes/demo/specs/demo/spec.md",
      "## REMOVED Requirements\n\n### Requirement: x\n",
    );
    write(
      "tests/playwright/changes/demo/demo.spec.ts",
      ["// spec: demo#x", "test('one', async () => {});"].join("\n"),
    );
  };

  it("is a legal --only name and fails a live unmarked test", async () => {
    removedFixture();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "removal" },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(1);
    expect(lines.lines).toHaveLength(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks).toEqual([
      expect.objectContaining({
        name: "removal",
        status: "fail",
        exitCode: 1,
        reason: expect.stringContaining("demo.spec.ts:2"),
      }),
    ]);
    expect(DEFAULT_CHECKS).not.toContain("removal");
    expect(ALL_CHECKS).toContain("removal");
  });

  it("skips with --only removal when the change has no REMOVED section", async () => {
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "removal" },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(0);
    expect(JSON.parse(lines.lines[0]).checks[0]).toMatchObject({
      name: "removal",
      status: "skipped",
    });
  });

  it("does not insert removal when the delta has no REMOVED section", async () => {
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(0);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks.map((c: { name: string }) => c.name)).toEqual(
      DEFAULT_CHECKS,
    );
  });

  it("inserts removal after validate when the delta removes a requirement", async () => {
    removedFixture();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks.map((c: { name: string }) => c.name)).toEqual([
      "validate",
      "removal",
    ]);
  });

  it("does not insert removal with an explicit --only", async () => {
    removedFixture();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "lint" },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(0);
    expect(
      JSON.parse(lines.lines[0]).checks.map((c: { name: string }) => c.name),
    ).toEqual(["lint"]);
  });

  it("does not re-add a skipped removal", async () => {
    removedFixture();
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, skip: "removal" },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(0);
    const names = JSON.parse(lines.lines[0]).checks.map(
      (c: { name: string }) => c.name,
    );
    expect(names).not.toContain("removal");
  });

  it("returns 2 when the delta spec is malformed", async () => {
    write("openspec/changes/demo/specs/spec.md", "## REMOVED Requirements\n");
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true, only: "removal" },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(2);
    expect(JSON.parse(lines.lines[0]).checks[0]).toMatchObject({
      name: "removal",
      status: "error",
    });
  });

  it("inserts removal and surfaces the parse error on the default path", async () => {
    write("openspec/changes/demo/specs/spec.md", "## REMOVED Requirements\n");
    const lines = capture();
    const code = await gate(
      "demo",
      { json: true },
      { cwd: root, exec: makeExec(), out: lines.out },
    );
    expect(code).toBe(2);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks.map((c: { name: string }) => c.name)).toEqual([
      "validate",
      "removal",
    ]);
    expect(report.checks[1]).toMatchObject({
      name: "removal",
      status: "error",
    });
  });

  it("prints the full failure block to stderr in human mode", async () => {
    removedFixture();
    const out = capture();
    const errs: string[] = [];
    const code = await gate(
      "demo",
      { only: "removal" },
      {
        cwd: root,
        exec: makeExec(),
        out: out.out,
        err: (line) => errs.push(line),
      },
    );
    expect(code).toBe(1);
    expect(errs.join("\n")).toContain("Choose one:");
    expect(errs.join("\n")).toContain("spec-retire");
    expect(out.lines.join("\n")).not.toContain("Choose one:");
    expect(out.lines.join("\n")).toContain("removal");
  });
});
