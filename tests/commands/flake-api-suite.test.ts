import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";

vi.mock("../../src/shared/exec.js", () => ({
  execFileSync: vi.fn(),
  spawnSync: vi.fn(),
}));

import { spawnSync } from "../../src/shared/exec.js";
import { flake } from "../../src/commands/flake.js";

const MARKER = "openspec-pw:api-suite";

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebSuite(root: string): void {
  write(root, "playwright.config.ts", "export default {};\n");
  write(
    root,
    "tests/playwright/changes/demo/web.spec.ts",
    "test('waits', async ({ page }) => { await page.waitForLoadState('networkidle'); });\n",
  );
}

function addApiCompanion(root: string): void {
  write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
  write(
    root,
    "tests/api/changes/demo/api.spec.ts",
    "test('waits', async ({ page }) => { await page.waitForLoadState('networkidle'); });\n",
  );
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

function reportOf(lines: string[]) {
  const line = lines.find((entry) => entry.trim().startsWith("{"));
  if (!line) throw new Error("no JSON report printed");
  return JSON.parse(line) as {
    findings: Array<{ pattern: string; file: string }>;
    patternCounts: Record<string, number>;
  };
}

describe("flake across Web and API suites", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-flake-suites-"));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: "", stderr: "" } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  it("includes companion specs and labels each suite", async () => {
    addWebSuite(root);
    addApiCompanion(root);
    const { lines } = capture();

    await flake(undefined, { json: true });

    const report = reportOf(lines);
    expect(report.patternCounts.networkidle).toBe(2);
    expect(report.findings.map((f) => f.file).sort()).toEqual([
      "api: changes/demo/api.spec.ts",
      "web: changes/demo/web.spec.ts",
    ]);
  });

  it("labels timeout increases with their suite", async () => {
    addWebSuite(root);
    addApiCompanion(root);
    vi.mocked(spawnSync).mockReturnValue({
      status: 0,
      stdout: [
        "--- a/tests/api/changes/demo/api.spec.ts",
        "+++ b/tests/api/changes/demo/api.spec.ts",
        "@@ -1,1 +1,1 @@",
        "-  timeout: 5000",
        "+  timeout: 30000",
      ].join("\n"),
      stderr: "",
    } as never);
    const { lines } = capture();

    await flake(undefined, { json: true });

    const report = reportOf(lines);
    const timeout = report.findings.find(
      (f) => f.pattern === "timeout-increase",
    );
    expect(timeout?.file).toBe("api: changes/demo/api.spec.ts");
  });

  it("keeps the Web-only report paths unchanged", async () => {
    addWebSuite(root);
    const { lines } = capture();

    await flake(undefined, { json: true });

    const report = reportOf(lines);
    expect(report.findings.map((f) => f.file)).toEqual(["changes/demo/web.spec.ts"]);
    expect(spawnSync).toHaveBeenCalledWith(
      "git",
      ["diff", "-U0", "HEAD", "--", "tests/playwright"],
      expect.anything(),
    );
  });

  it("scopes a change across both suites", async () => {
    addWebSuite(root);
    addApiCompanion(root);
    write(root, "tests/api/changes/other/other.spec.ts", "test('x', async () => {});\n");
    const { lines } = capture();

    await flake("demo", { json: true });

    const report = reportOf(lines);
    expect(report.patternCounts.networkidle).toBe(2);
  });

  it("reports an invalid companion shape", async () => {
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
    const { errors } = capture();

    await flake(undefined, { json: true });

    expect(process.exitCode).toBe(2);
    expect(errors.join("\n")).toContain("Invalid project shape");
  });
});
