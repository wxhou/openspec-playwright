import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import { gate, type ExecResult, type Executor } from "../../src/commands/gate.js";
import { planE2eSuites } from "../../src/commands/gate-suites.js";

const MARKER = "openspec-pw:api-suite";

/** Native separators vary by platform; assertions compare POSIX paths. */
const posix = (value: string): string => value.replace(/\\/g, "/");

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebScaffold(root: string): void {
  write(root, "playwright.config.ts", "export default {};\n");
  write(root, "tests/playwright/changes/demo/web.spec.ts", "test('web', async () => {});\n");
}

function addCompanion(root: string): void {
  write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
  write(root, "playwright.api.config.ts", `// ${MARKER}\n`);
  write(root, "tests/api/changes/demo/api.spec.ts", "test('api', async () => {});\n");
}

const OK: ExecResult = { exitCode: 0, stdout: "", stderr: "" };
const FAIL: ExecResult = { exitCode: 1, stdout: "", stderr: "boom: assertion failed" };

function makeExec(
  root: string,
  overrides: Record<string, ExecResult> = {},
): Executor {
  const calls: string[] = [];
  const exec: Executor = (cmd, args) => {
    const key = posix([cmd, ...args].join(" "));
    calls.push(key);
    for (const [prefix, result] of Object.entries(overrides)) {
      if (key.startsWith(prefix)) return result;
    }
    if (key.startsWith("openspec list")) {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ root: { path: root }, changes: [{ name: "demo" }] }),
        stderr: "",
      };
    }
    return OK;
  };
  (exec as unknown as { calls: string[] }).calls = calls;
  return exec;
}

function capture() {
  const lines: string[] = [];
  return { lines, out: (line: string) => lines.push(line) };
}

describe("planE2eSuites", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-gate-suites-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("runs API first when both change directories exist", () => {
    addWebScaffold(root);
    addCompanion(root);
    const plan = planE2eSuites(root, "demo", join(root, "playwright.config.ts"));
    expect(plan.suites.map((suite) => suite.id)).toEqual(["api", "web"]);
    expect(plan.suites[0].plan.args.map(posix)).toEqual([
      "playwright",
      "test",
      "--config",
      "playwright.api.config.ts",
      "tests/api/changes/demo",
    ]);
    expect(plan.suites[1].plan.args.map(posix)).toEqual([
      "playwright",
      "test",
      "tests/playwright/changes/demo",
    ]);
  });

  it("runs only the API suite for an API-only change", () => {
    addWebScaffold(root);
    addCompanion(root);
    rmSync(join(root, "tests/playwright/changes"), { recursive: true, force: true });
    const plan = planE2eSuites(root, "demo", join(root, "playwright.config.ts"));
    expect(plan.suites.map((suite) => suite.id)).toEqual(["api"]);
  });

  it("runs only the Web suite for a Web-only change without requiring the API config", () => {
    addWebScaffold(root);
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
    const plan = planE2eSuites(root, "demo", join(root, "playwright.config.ts"));
    expect(plan.suites.map((suite) => suite.id)).toEqual(["web"]);
  });

  it("skips when neither change directory exists", () => {
    addWebScaffold(root);
    addCompanion(root);
    rmSync(join(root, "tests/playwright/changes"), { recursive: true, force: true });
    rmSync(join(root, "tests/api/changes"), { recursive: true, force: true });
    expect(planE2eSuites(root, "demo", join(root, "playwright.config.ts")).skip).toContain(
      "no test directory",
    );
  });

  it("errors when the API change exists but its config is missing", () => {
    addWebScaffold(root);
    addCompanion(root);
    rmSync(join(root, "playwright.api.config.ts"));
    const plan = planE2eSuites(root, "demo", join(root, "playwright.config.ts"));
    expect(plan.error).toContain("API suite config");
  });

  it("keeps the single-suite Web behavior without a companion", () => {
    addWebScaffold(root);
    const plan = planE2eSuites(root, "demo", join(root, "playwright.config.ts"));
    expect(plan.suites.map((suite) => suite.id)).toEqual(["web"]);
    expect(plan.suites[0].plan.args.map(posix)).toEqual([
      "playwright",
      "test",
      "tests/playwright/changes/demo",
    ]);
  });
});

describe("gate: API companion", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-gate-api-"));
    write(
      root,
      "package.json",
      JSON.stringify({ scripts: { lint: "eslint .", typecheck: "tsc", "test:run": "vitest run" } }),
    );
    write(
      root,
      "openspec/changes/demo/specs/demo/spec.md",
      "# Demo\n\n## ADDED Requirements\n\n### Requirement: x\n\n#### Scenario: one\n- **WHEN** a\n- **THEN** b\n",
    );
    addWebScaffold(root);
    addCompanion(root);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("runs both suites in API-first order", async () => {
    const exec = makeExec(root);
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(0);
    const calls = (exec as unknown as { calls: string[] }).calls;
    expect(calls[0]).toBe(
      "npx playwright test --config playwright.api.config.ts tests/api/changes/demo",
    );
    expect(calls[1]).toBe("npx playwright test tests/playwright/changes/demo");
  });

  it("stops between suites when the hook deadline is reached", async () => {
    let now = 1_000_000;
    const dateSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const base = makeExec(root);
      const calls: string[] = [];
      const exec: Executor = (cmd, args, opts) => {
        calls.push(posix([cmd, ...args].join(" ")));
        const result = base(cmd, args, opts);
        if (cmd === "npx" && args[0] === "playwright") now += 900_000;
        return result;
      };
      const lines = capture();
      const code = await gate(
        "demo",
        { hook: true, only: "e2e" },
        { cwd: root, exec, err: lines.out, hookPayload: {} },
      );
      expect(code).toBe(0);
      expect(lines.lines.join("\n")).toContain("deadline reached");
      expect(
        calls.filter((call) => call.startsWith("npx playwright test")),
      ).toHaveLength(1);
    } finally {
      dateSpy.mockRestore();
    }
  });

  it("blocks the push when the git pre-push hook deadline is reached", async () => {
    let now = 1_000_000;
    const dateSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const base = makeExec(root);
      const calls: string[] = [];
      const exec: Executor = (cmd, args, opts) => {
        calls.push(posix([cmd, ...args].join(" ")));
        const result = base(cmd, args, opts);
        if (cmd === "npx" && args[0] === "playwright") now += 900_000;
        return result;
      };
      const lines = capture();
      const code = await gate(
        "demo",
        { hook: true, only: "e2e" },
        { cwd: root, exec, err: lines.out, hookPayload: {}, gitHook: true },
      );
      expect(code).toBe(2);
      expect(lines.lines.join("\n")).toContain("blocking push");
      expect(
        calls.filter((call) => call.startsWith("npx playwright test")),
      ).toHaveLength(1);
    } finally {
      dateSpy.mockRestore();
    }
  });

  it("blocks the push when a git pre-push hook deadline is reached before a check", async () => {
    let now = 1_000_000;
    const dateSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const base = makeExec(root);
      const calls: string[] = [];
      const exec: Executor = (cmd, args, opts) => {
        calls.push(posix([cmd, ...args].join(" ")));
        const result = base(cmd, args, opts);
        if (cmd === "npm" && args[0] === "run" && args[1] === "lint") {
          now += 400_000;
        }
        return result;
      };
      const lines = capture();
      const code = await gate(
        "demo",
        { hook: true, only: "lint,typecheck", keepGoing: true },
        {
          cwd: root,
          exec,
          err: lines.out,
          hookPayload: {},
          gitHook: true,
        },
      );
      expect(code).toBe(2);
      expect(lines.lines.join("\n")).toContain("blocking push");
      expect(calls.filter((call) => call.startsWith("npm run typecheck"))).toHaveLength(0);
    } finally {
      dateSpy.mockRestore();
    }
  });

  it("fails when the API suite fails and the Web suite passes", async () => {
    const exec = makeExec(root, {
      "npx playwright test --config": FAIL,
    });
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("fail");
    expect(report.checks[0].reason).toContain("API: fail");
    expect(report.checks[0].reason).toContain("Web: pass");
  });

  it("fails when the Web suite fails and the API suite passes", async () => {
    const exec = makeExec(root, {
      "npx playwright test tests/playwright": FAIL,
    });
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].reason).toContain("API: pass");
    expect(report.checks[0].reason).toContain("Web: fail");
  });

  it("runs only the API suite for an API-only change", async () => {
    rmSync(join(root, "tests/playwright/changes"), { recursive: true, force: true });
    const exec = makeExec(root);
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(0);
    const calls = (exec as unknown as { calls: string[] }).calls;
    expect(calls.filter((call) => call.startsWith("npx playwright test"))).toEqual([
      "npx playwright test --config playwright.api.config.ts tests/api/changes/demo",
    ]);
  });

  it("does not require the API config for a Web-only change", async () => {
    rmSync(join(root, "tests/api/changes"), { recursive: true, force: true });
    rmSync(join(root, "playwright.api.config.ts"));
    const exec = makeExec(root);
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(0);
    const calls = (exec as unknown as { calls: string[] }).calls;
    expect(calls.some((call) => call.includes("--config playwright.api.config.ts"))).toBe(
      false,
    );
  });

  it("fails with both missing directories when scenarios exist", async () => {
    rmSync(join(root, "tests/playwright/changes"), { recursive: true, force: true });
    rmSync(join(root, "tests/api/changes"), { recursive: true, force: true });
    const exec = makeExec(root);
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("fail");
    expect(report.checks[0].reason).toContain("tests/playwright/changes/demo");
    expect(report.checks[0].reason).toContain("tests/api/changes/demo");
  });

  it("skips only when neither directory nor a scenario exists", async () => {
    write(
      root,
      "openspec/changes/demo/specs/demo/spec.md",
      "# Demo\n\n## ADDED Requirements\n\n### Requirement: x\n",
    );
    rmSync(join(root, "tests/playwright/changes"), { recursive: true, force: true });
    rmSync(join(root, "tests/api/changes"), { recursive: true, force: true });
    const exec = makeExec(root);
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(0);
    expect(JSON.parse(lines.lines[0]).checks[0].status).toBe("skipped");
  });

  it("errors when the API suite is applicable but its config is missing", async () => {
    rmSync(join(root, "playwright.api.config.ts"));
    const exec = makeExec(root);
    const lines = capture();
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(2);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("error");
    expect(report.checks[0].reason).toContain("API suite config");
  });

  it("flags a changed companion config without failing", async () => {
    const exec = makeExec(root, {
      "git diff --numstat": {
        exitCode: 0,
        stdout: "2\t1\tplaywright.api.config.ts\n",
        stderr: "",
      },
    });
    const lines = capture();
    const code = await gate("demo", { json: true, only: "lint" }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(0);
    expect(JSON.parse(lines.lines[0]).flags).toEqual([
      { path: "playwright.api.config.ts", added: 2, removed: 1 },
    ]);
  });

  it("reports an invalid shape before running any check", async () => {
    rmSync(join(root, "playwright.config.ts"));
    rmSync(join(root, "tests/playwright"), { recursive: true, force: true });
    const exec = makeExec(root);
    const errors: string[] = [];
    const code = await gate("demo", { json: true, only: "e2e" }, {
      cwd: root,
      exec,
      out: () => {},
      err: (line) => errors.push(line),
    });
    expect(code).toBe(2);
    expect((exec as unknown as { calls: string[] }).calls).toHaveLength(0);
    expect(errors.join("\n")).toContain("Invalid project shape");
  });

  it("isolates repeat evidence per suite and keeps a real Web failure red", async () => {
    const exec = makeRepeatExec(root, { webRetryPasses: false });
    const lines = capture();
    const code = await gate("demo", { only: "e2e", repeat: "2", json: true }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("fail");
    expect(report.flakeRunDir).toBeTruthy();
    expect(existsSync(join(report.flakeRunDir, "api", "first"))).toBe(true);
    expect(existsSync(join(report.flakeRunDir, "web", "first"))).toBe(true);
    expect(
      existsSync(join(report.flakeRunDir, "api", "retry", "last-run-input.json")),
    ).toBe(true);
    expect(
      existsSync(join(report.flakeRunDir, "web", "retry", "last-run-input.json")),
    ).toBe(true);
  });

  it("does not let a flaky Web suite hide a real API failure", async () => {
    const exec = makeRepeatExec(root, { webRetryPasses: true, apiRetryPasses: false });
    const lines = capture();
    const code = await gate("demo", { only: "e2e", repeat: "2", json: true }, {
      cwd: root,
      exec,
      out: lines.out,
    });
    expect(code).toBe(1);
    const report = JSON.parse(lines.lines[0]);
    expect(report.checks[0].status).toBe("fail");
    expect(report.checks[0].reason).toContain("API: fail");
    expect(report.checks[0].reason).toContain("Web: pass");
  });
});

function makeRepeatExec(
  root: string,
  options: { webRetryPasses: boolean; apiRetryPasses?: boolean },
): Executor {
  const calls: string[] = [];
  const exec: Executor = (cmd, args, opts) => {
    const key = posix([cmd, ...args].join(" "));
    calls.push(key);
    if (cmd === "openspec" && args[0] === "list") {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ root: { path: root }, changes: [{ name: "demo" }] }),
        stderr: "",
      };
    }
    if (cmd === "npx" && args[0] === "playwright") {
      const isApi = args.includes("playwright.api.config.ts");
      const isRetry = args.includes("--last-failed");
      const reportPath = opts.env?.PLAYWRIGHT_JSON_OUTPUT_FILE;
      if (isRetry) {
        const passes = isApi
          ? (options.apiRetryPasses ?? true)
          : options.webRetryPasses;
        if (reportPath) {
          writeFileSync(
            reportPath,
            JSON.stringify({
              suites: [
                {
                  specs: [
                    {
                      title: isApi ? "api" : "web",
                      file: isApi ? "tests/api/changes/demo/api.spec.ts" : "tests/playwright/changes/demo/web.spec.ts",
                      tests: [
                        {
                          status: "expected",
                          results: [{ status: passes ? "passed" : "failed" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            }),
          );
        }
        return passes ? OK : FAIL;
      }
      const outputIndex = args.indexOf("--output");
      if (outputIndex >= 0) {
        const outDir = args[outputIndex + 1];
        mkdirSync(outDir, { recursive: true });
        writeFileSync(
          join(outDir, ".last-run.json"),
          JSON.stringify({ failedTests: [isApi ? "api" : "web"] }),
        );
      }
      return FAIL;
    }
    return OK;
  };
  (exec as unknown as { calls: string[] }).calls = calls;
  return exec;
}
