import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { spawn } from "node:child_process";
import { dirname, join } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "url";

vi.mock("../../src/shared/openspec-version.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/shared/openspec-version.js")>();
  return { ...actual, openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })) };
});

vi.mock("../../src/shared/exec.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/shared/exec.js")>();
  return {
    ...actual,
    execFileSync: vi.fn((_cmd: string, args: string[] = []) => {
      if (args.includes("list")) {
        return JSON.stringify({ changes: [{ name: "demo" }] });
      }
      return "";
    }),
  };
});

import { addApiSuite } from "../../src/commands/add-api-suite.js";
import { coverage } from "../../src/commands/coverage.js";
import { gate, type ExecResult, type Executor } from "../../src/commands/gate.js";
import { init } from "../../src/commands/init.js";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PLAYWRIGHT_CLI = join(REPO_ROOT, "node_modules", "playwright", "cli.js");

function dayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebScaffold(root: string): void {
  write(root, "playwright.config.ts", "export default { testDir: 'tests/playwright' };\n");
  write(root, "tests/playwright/seed.spec.ts", "export {};\n");
}

function capture() {
  const lines: string[] = [];
  return { lines, out: (line: unknown) => lines.push(String(line)) };
}

/** Async spawn: the in-process HTTP server must keep serving while Playwright runs. */
function runPlaywright(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<{ status: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, "test", ...args], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs);
    child.stdout?.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      output += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ status: null, output: `${output}${error.message}` });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, output });
    });
  });
}

describe("API companion: real Playwright run", () => {
  let root: string;
  let server: Server | null = null;

  beforeEach(() => {
    const base = join(REPO_ROOT, "tmp", dayStamp());
    mkdirSync(base, { recursive: true });
    root = mkdtempSync(join(base, "pw-api-companion-"));
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = null;
    }
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });

  it("runs the companion suite against a local API on a distinct port", async () => {
    addWebScaffold(root);
    const webConfig = readFileSync(join(root, "playwright.config.ts"), "utf-8");
    const webSeed = readFileSync(
      join(root, "tests", "playwright", "seed.spec.ts"),
      "utf-8",
    );

    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    try {
      expect(await addApiSuite()).toBe(0);
    } finally {
      cwdSpy.mockRestore();
    }

    server = createServer((req, res) => {
      if (req.url === "/api/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) =>
      server?.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (server.address() as AddressInfo).port;

    write(
      root,
      "tests/api/changes/smoke/smoke.spec.ts",
      [
        "import { test, expect } from '@playwright/test';",
        "import { createApiClient } from '../../api-client';",
        "",
        "test('health check', async ({ request }) => {",
        "  const api = createApiClient(request);",
        "  const response = await api.get('/api/health');",
        "  expect(response.status()).toBe(200);",
        "});",
        "",
      ].join("\n"),
    );

    const result = await runPlaywright(
      [
        "--config",
        "playwright.api.config.ts",
        "--retries=0",
        "tests/api/changes/smoke",
      ],
      {
        cwd: root,
        timeoutMs: 90_000,
        env: {
          ...process.env,
          CI: "1",
          E2E_API_BASE_URL: `http://127.0.0.1:${port}`,
          E2E_API_PORT: String(port),
        },
      },
    );
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("1 passed");

    // Paths resolve against the config file, not the caller's cwd. The
    // manifest added after generation pins CJS explicitly.
    write(
      root,
      "package.json",
      JSON.stringify({ name: "companion-app", private: true, type: "commonjs" }),
    );
    const fromElsewhere = await runPlaywright(
      ["--config", "../playwright.api.config.ts", "--retries=0"],
      {
        cwd: join(root, "tests"),
        timeoutMs: 90_000,
        env: {
          ...process.env,
          CI: "1",
          E2E_API_BASE_URL: `http://127.0.0.1:${port}`,
          E2E_API_PORT: String(port),
        },
      },
    );
    expect(fromElsewhere.status, fromElsewhere.output).toBe(0);
    expect(fromElsewhere.output).toContain("smoke.spec.ts");

    // The Web scaffold is untouched byte for byte.
    expect(readFileSync(join(root, "playwright.config.ts"), "utf-8")).toBe(webConfig);
    expect(
      readFileSync(join(root, "tests", "playwright", "seed.spec.ts"), "utf-8"),
    ).toBe(webSeed);
  }, 120_000);
});

describe("API companion: fresh init, gate and coverage", () => {
  let root: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-api-integration-"));
    mkdirSync(join(root, "openspec"), { recursive: true });
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    vi.restoreAllMocks();
    process.exitCode = undefined;
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  });

  it("runs both suites API-first and reports both coverage roots", async () => {
    await init(
      { tools: "none", withApi: true },
      { homeDir: join(root, "home"), isTTY: false, stdinIsTTY: false },
    );
    expect(existsSync(join(root, "tests", "api", "api-client.ts"))).toBe(true);
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(true);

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
        "#### Scenario: User can log in",
        "- **WHEN** a",
        "- **THEN** b",
        "",
        "#### Scenario: Lists users",
        "- **WHEN** a",
        "- **THEN** b",
        "",
      ].join("\n"),
    );
    write(
      root,
      "tests/playwright/changes/demo/web.spec.ts",
      "test('User can log in', async ({ page }) => { await page.goto('/login'); });\n",
    );
    write(
      root,
      "tests/api/changes/demo/api.spec.ts",
      "test('Lists users', async ({ request }) => { await request.get('/api/users'); });\n",
    );

    const calls: string[] = [];
    const exec: Executor = (cmd, args) => {
      calls.push([cmd, ...args].join(" ").replace(/\\/g, "/"));
      const result: ExecResult =
        cmd === "openspec" && args[0] === "list"
          ? {
              exitCode: 0,
              stdout: JSON.stringify({
                root: { path: root },
                changes: [{ name: "demo" }],
              }),
              stderr: "",
            }
          : { exitCode: 0, stdout: "", stderr: "" };
      return result;
    };

    const gateOut = capture();
    const gateCode = await gate("demo", { only: "e2e", json: true }, {
      cwd: root,
      exec,
      out: gateOut.out,
    });
    expect(gateCode).toBe(0);
    const playwrightCalls = calls.filter((call) =>
      call.startsWith("npx playwright test"),
    );
    expect(playwrightCalls).toHaveLength(2);
    expect(playwrightCalls[0]).toContain("--config playwright.api.config.ts");
    expect(playwrightCalls[1]).toBe("npx playwright test tests/playwright/changes/demo");

    const coverageOut = capture();
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      coverageOut.out(line);
    });
    const coverageCode = await coverage(undefined, { json: true });
    expect(coverageCode).toBe(0);

    const reportLine = coverageOut.lines.find((line) => line.trim().startsWith("{"));
    expect(reportLine).toBeTruthy();
    const report = JSON.parse(reportLine as string);
    const change = report.changes.find((c: { name: string }) => c.name === "demo");
    expect(change.layers.map((layer: { layer: string }) => layer.layer)).toEqual([
      "web",
      "api",
    ]);
    expect(change.testCount).toBe(2);
    expect(change.matchedScenarioCount).toBe(2);
  }, 60_000);

  it("regenerates the API CI variant for an existing companion without --with-api", async () => {
    const initDeps = {
      homeDir: join(root, "home"),
      isTTY: false,
      stdinIsTTY: false,
    };
    await init(
      { tools: "none", withApi: true, ci: true, autoPipeline: true },
      initDeps,
    );
    const standard = join(root, ".github", "workflows", "openspec-pw.yml");
    const pipeline = join(root, ".github", "workflows", "openspec-auto.yml");
    expect(readFileSync(standard, "utf-8")).toContain("Run API E2E tests");
    expect(readFileSync(pipeline, "utf-8")).toContain("E2E_API_SERVER_COMMAND");

    rmSync(standard);
    rmSync(pipeline);

    await init(
      { tools: "none", frontend: true, ci: true, autoPipeline: true },
      initDeps,
    );
    expect(readFileSync(standard, "utf-8")).toContain("Run API E2E tests");
    expect(readFileSync(pipeline, "utf-8")).toContain("E2E_API_SERVER_COMMAND");
  }, 60_000);
});
