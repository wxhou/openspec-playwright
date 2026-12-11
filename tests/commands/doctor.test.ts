import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { tmpdir } from "os";
import { join } from "path";
// "fs" is file-wide mocked below — pull the real fns for test fixtures via
// importActual (vitest aliases node:fs onto the same mock).
const realFs = await vi.importActual<typeof import("node:fs")>("node:fs");
const mkdtempSync = realFs.mkdtempSync;
const rmSync = realFs.rmSync;

// Mock shared/exec command wrapper
vi.mock("../../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  execFileSync: vi.fn(),
  spawnSync: vi.fn(),
}));

// Mock the OpenSpec version probe — a healthy 1.x install.
vi.mock("../../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

// Mock fs modules
vi.mock("fs", () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
  readFileSync: vi.fn(),
  lstatSync: vi.fn(),
}));

// Mock the shared CodeGraph detection so doctor's CodeGraph category is
// deterministic without probing the real CLI / index / editor configs.
vi.mock("../../src/shared/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/shared/index.js")>();
  return {
    ...actual,
    detectCodeGraphStatus: vi.fn(),
  };
});

// Mock editor detection so the Playwright MCP check sees a healthy editor
// (otherwise "no editors detected" fails the hard playwright-mcp check).
vi.mock("../../src/commands/editors.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/commands/editors.js")>();
  return {
    ...actual,
    detectAdapters: vi.fn(),
  };
});

// Mock standards drift so the Sync checks pass when running the full doctor()
// (AGENTS.md / CLAUDE.md are treated as in-sync).
vi.mock("../../src/shared/drift.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/shared/drift.js")>();
  return {
    ...actual,
    compareBlock: vi.fn(() => ({ stale: false })),
    bundledStandardsPath: vi.fn(() => "/bundled/employee-standards.md"),
  };
});

import { execFileSync } from "../../src/shared/exec.js";
import { readFileSync, existsSync, readdirSync, lstatSync } from "fs";
import {
  claudeAdapter,
  codebuddyAdapter,
  detectAdapters,
  minimaxAdapter,
} from "../../src/commands/editors.js";
import { detectCodeGraphStatus } from "../../src/shared/index.js";
import { doctor, isOptionalCheck } from "../../src/commands/doctor.js";

// ─── allOk computation (uses the real isOptionalCheck from doctor.ts) ───────

function computeAllOk(
  checks: Array<{ ok: boolean; name: string }>,
): boolean {
  return (
    checks.filter((c) => !c.ok && !isOptionalCheck(c.name)).length === 0
  );
}

// ─── Helpers ───────────────────────────────────────────────────────────────

interface MockCheck {
  category: string;
  ok: boolean;
  message: string;
}

function buildChecks(
  overrides: Record<string, boolean> = {},
): Array<{ category: string; name: string; ok: boolean; message: string }> {
  const defaults: Record<string, MockCheck> = {
    node: { category: "Node.js", ok: true, message: "v22.0.0" },
    engines: { category: "Node.js", ok: true, message: "requires >=20" },
    npm: { category: "npm", ok: true, message: "10.0.0" },
    config: {
      category: "Playwright Config",
      ok: true,
      message: "found playwright.config.ts",
    },
    openspec: { category: "OpenSpec", ok: true, message: "initialized" },
    specs: { category: "OpenSpec", ok: true, message: "3 spec(s) found" },
    cli: { category: "Playwright Browsers", ok: true, message: "v1.50.0" },
    browsers: {
      category: "Playwright Browsers",
      ok: true,
      message: "chromium installed",
    },
    "playwright-framework": {
      category: "Playwright Test",
      ok: true,
      message: "installed",
    },
    "playwright-mcp": {
      category: "Playwright MCP",
      ok: true,
      message: "installed",
    },
    directory: {
      category: "Tests",
      ok: true,
      message: "tests/playwright/ exists",
    },
    "auth-setup": { category: "Tests", ok: true, message: "found" },
    seed: { category: "Seed Test", ok: true, message: "found" },
    "dev-script": {
      category: "App Server",
      ok: true,
      message: "npm run dev",
    },
    "base-url": {
      category: "App Server",
      ok: true,
      message: "http://localhost:3000",
    },
    reachable: { category: "App Server", ok: false, message: "not reachable" },
  };

  return Object.entries(defaults).map(([name, def]) => ({
    category: def.category,
    name,
    ok: overrides[name] !== undefined ? overrides[name] : def.ok,
    message: def.message,
  }));
}

// ─── Tests: allOk computation ──────────────────────────────────────────────

describe("doctor check logic", () => {
  it("all checks pass → ok is true", () => {
    const checks = buildChecks();
    expect(computeAllOk(checks)).toBe(true);
  });

  it("node fails → ok is false", () => {
    const checks = buildChecks({ node: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("npm fails → ok is false", () => {
    const checks = buildChecks({ npm: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("openspec directory missing → ok is false", () => {
    const checks = buildChecks({ openspec: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("openspec specs missing is optional → ok is still true", () => {
    const checks = buildChecks({ openspec: true, specs: false });
    expect(computeAllOk(checks)).toBe(true);
  });

  it("playwright cli missing → ok is false", () => {
    const checks = buildChecks({ cli: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("playwright browsers missing → ok is false", () => {
    const checks = buildChecks({ browsers: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("playwright config missing → ok is false", () => {
    const checks = buildChecks({ config: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("playwright-framework missing → ok is false", () => {
    const checks = buildChecks({ "playwright-framework": false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("browser MCP missing is optional → ok is still true", () => {
    const checks = buildChecks().concat([
      {
        category: "Playwright MCP",
        name: "playwright-mcp-claude",
        ok: false,
        message: "not configured for claude (run openspec-pw update)",
      },
    ]);
    expect(computeAllOk(checks)).toBe(true);
  });

  it("tests directory missing → ok is false", () => {
    const checks = buildChecks({ directory: false });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("auth-setup missing is optional → ok is still true", () => {
    const checks = buildChecks({ "auth-setup": false });
    expect(computeAllOk(checks)).toBe(true);
  });

  it("seed missing is optional → ok is still true", () => {
    const checks = buildChecks({ seed: false });
    expect(computeAllOk(checks)).toBe(true);
  });

  it("node engines mismatch is optional → ok is still true", () => {
    const checks = buildChecks({ engines: false });
    expect(computeAllOk(checks)).toBe(true);
  });

  it("multiple failures → ok is false", () => {
    const checks = buildChecks({
      node: false,
      npm: false,
      openspec: false,
      cli: false,
      browsers: false,
      config: false,
      "playwright-framework": false,
      "playwright-mcp": false,
      directory: false,
      seed: false,
      "auth-setup": false,
      engines: false,
      specs: false,
    });
    expect(computeAllOk(checks)).toBe(false);
  });

  it("has all expected check names", () => {
    const checks = buildChecks();
    const names = checks.map((c) => c.name);
    expect(names).toContain("node");
    expect(names).toContain("engines");
    expect(names).toContain("npm");
    expect(names).toContain("config");
    expect(names).toContain("openspec");
    expect(names).toContain("specs");
    expect(names).toContain("cli");
    expect(names).toContain("browsers");
    expect(names).toContain("playwright-framework");
    expect(names).toContain("playwright-mcp");
    expect(names).toContain("directory");
    expect(names).toContain("auth-setup");
    expect(names).toContain("seed");
    expect(names).toContain("dev-script");
    expect(names).toContain("base-url");
    expect(names).toContain("reachable");
    expect(checks).toHaveLength(16);
  });

  it("every check has ok, message, name, category fields", () => {
    const checks = buildChecks();
    for (const check of checks) {
      expect(check).toHaveProperty("ok");
      expect(check).toHaveProperty("message");
      expect(check).toHaveProperty("name");
      expect(check).toHaveProperty("category");
      expect(typeof check.ok).toBe("boolean");
      expect(typeof check.message).toBe("string");
    }
  });
});

// ─── CodeGraph category ─────────────────────────────────────────────────────
// Runs the real doctor() with detectCodeGraphStatus mocked. CodeGraph is an
// optional third-party tool: its checks are warnings (yellow ⚠) and must never
// flip allOk / the --json exit code.

describe("doctor CodeGraph category", () => {
  const detectMock = vi.mocked(detectCodeGraphStatus);
  const execMock = vi.mocked(execFileSync) as unknown as ReturnType<typeof vi.fn>;
  const existsMock = vi.mocked(existsSync);
  const readdirMock = vi.mocked(readdirSync);
  const readFileMock = vi.mocked(readFileSync);
  const lstatMock = vi.mocked(lstatSync);
  const detectAdaptersMock = vi.mocked(detectAdapters);

  beforeEach(() => {
    vi.clearAllMocks();
    // Default: everything else healthy so only CodeGraph state drives the result.
    detectMock.mockReturnValue({
      cliInstalled: false,
      indexed: false,
      mcpInstalledAdapters: [],
    });
    // Healthy hard prerequisites: node/npm/playwright CLIs, config, openspec,
    // tests dir, and a detected editor so the Playwright MCP check passes.
    execMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      return "";
    });
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      // Normalize separators — join() emits backslashes on Windows.
      const s = String(p).replace(/\\/g, "/");
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readdirMock.mockReturnValue([] as never);
    // .mcp.json → browser MCP attached; AGENTS.md/CLAUDE.md → in-sync
    // (compareBlock is mocked to stale:false, so content just needs markers).
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) {
        return JSON.stringify({
          mcpServers: {
            "playwright": {
              command: "npx",
              args: ["@playwright/mcp@latest"],
            },
          },
        });
      }
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    lstatMock.mockReturnValue({ isSymbolicLink: () => false } as never);
    detectAdaptersMock.mockReturnValue([claudeAdapter]);
  });

  it("emits the CodeGraph category with cli/index/mcp checks in text output", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor();
    } finally {
      spy.mockRestore();
    }
    const text = logs.join("\n");
    expect(text).toContain("─── CodeGraph ───");
    expect(text).toContain("codegraph-cli: not found");
    expect(text).toContain("codegraph-index: not used");
    expect(text).toContain("codegraph-mcp: n/a");
  });

  it("names every project marker in the guidance when no editor is detected", async () => {
    detectAdaptersMock.mockReturnValue([]);
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    // No editor also fails the hard checks, so doctor exits 1 at the end.
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);
    try {
      await doctor();
    } finally {
      spy.mockRestore();
      exitSpy.mockRestore();
    }
    const text = logs.join("\n");
    expect(text).toContain(".minimax");
    expect(text).toContain(".dsh");
    expect(text).toContain(".kimi-code");
  });

  it("reports version, initialized index, and installed adapters when present", async () => {
    detectMock.mockReturnValue({
      cliInstalled: true,
      indexed: true,
      mcpInstalledAdapters: ["claude", "cursor"],
    });
    execMock.mockImplementation((cmd: string) => {
      if (cmd === "codegraph") return "v1.2.3";
      return "v22.0.0";
    });
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor();
    } finally {
      spy.mockRestore();
    }
    const text = logs.join("\n");
    expect(text).toContain("codegraph-cli: v1.2.3");
    expect(text).toContain("codegraph-index: initialized");
    expect(text).toContain("codegraph-mcp: installed: claude, cursor");
  });

  it("warns with remediation when CLI present but no index", async () => {
    detectMock.mockReturnValue({
      cliInstalled: true,
      indexed: false,
      mcpInstalledAdapters: [],
    });
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor();
    } finally {
      spy.mockRestore();
    }
    const text = logs.join("\n");
    expect(text).toContain("codegraph-index: not initialized (run: codegraph init)");
  });

  it("warns when indexed but MCP missing", async () => {
    detectMock.mockReturnValue({
      cliInstalled: true,
      indexed: true,
      mcpInstalledAdapters: [],
    });
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor();
    } finally {
      spy.mockRestore();
    }
    const text = logs.join("\n");
    expect(text).toContain("codegraph-mcp: missing");
  });

  it("--json includes the CodeGraph checks", async () => {
    detectMock.mockReturnValue({
      cliInstalled: true,
      indexed: true,
      mcpInstalledAdapters: ["claude"],
    });
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor({ json: true });
    } finally {
      spy.mockRestore();
    }
    const parsed = JSON.parse(logs.join("\n"));
    const cg = parsed.checks.filter((c: { category: string }) => c.category === "CodeGraph");
    expect(cg.map((c: { name: string }) => c.name)).toEqual([
      "codegraph-cli",
      "codegraph-index",
      "codegraph-mcp",
    ]);
  });

  it("--json exit code stays 0 when CodeGraph is missing (allOk unaffected)", async () => {
    // Indexed but MCP empty → codegraph-mcp is a failing optional check.
    detectMock.mockReturnValue({
      cliInstalled: true,
      indexed: true,
      mcpInstalledAdapters: [],
    });
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit called");
    });
    try {
      await doctor({ json: true });
    } finally {
      spy.mockRestore();
      exitSpy.mockRestore();
    }
    const parsed = JSON.parse(logs.join("\n"));
    expect(parsed.ok).toBe(true);
    expect(exitSpy).not.toHaveBeenCalled();
  });
});

// ─── Tests: new optional checks (browser MCP + playwright-cli) ──────────────

describe("doctor new optional checks (allOk mirror)", () => {
  it("missing browser MCP for an adapter is optional → ok stays true", () => {
    const checks = buildChecks().concat([
      {
        category: "Playwright MCP",
        name: "playwright-mcp-claude",
        ok: false,
        message: "not configured for claude (run openspec-pw update)",
      },
    ]);
    expect(computeAllOk(checks)).toBe(true);
  });

  it("missing playwright-cli is optional → ok stays true", () => {
    const checks = buildChecks().concat([
      {
        category: "Playwright MCP",
        name: "playwright-cli",
        ok: false,
        message: "not installed (optional token-efficient browser CLI for agents)",
      },
    ]);
    expect(computeAllOk(checks)).toBe(true);
  });

  it("required checks failing alongside optional ones still fails", () => {
    const checks = buildChecks({ npm: false }).concat([
      {
        category: "Playwright MCP",
        name: "playwright-mcp-claude",
        ok: false,
        message: "not configured",
      },
    ]);
    expect(computeAllOk(checks)).toBe(false);
  });
});

// ─── Tests: doctor integration for the new checks ───────────────────────────

describe("doctor integration: browser MCP + playwright-cli checks", () => {
  it("reports playwright-mcp-* and playwright-cli without affecting exit code", async () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit called");
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await doctor({ json: true });
    } catch {
      // optional — the assertion below is the real check
    }
    const logged = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
    // Both new check names appear in the JSON output
    expect(logged).toContain("playwright-mcp-");
    expect(logged).toContain("playwright-cli");
    // Missing optional checks must not trip the exit
    expect(logged).toContain('"ok": true');
    exitSpyCleanup();
    logSpy.mockRestore();

    function exitSpyCleanup() {
      exitSpy.mockRestore();
    }
  });
});

// ─── Tests: doctor storage-state integrity check (e2e-mcp-tool-routing) ─────

describe("doctor storage-state check", () => {
  const execMock = vi.mocked(execFileSync) as unknown as ReturnType<typeof vi.fn>;
  const existsMock = vi.mocked(existsSync);
  const readdirMock = vi.mocked(readdirSync);
  const readFileMock = vi.mocked(readFileSync);
  const lstatMock = vi.mocked(lstatSync);
  const detectCodeGraphMock = vi.mocked(detectCodeGraphStatus);
  const detectAdaptersMock = vi.mocked(detectAdapters);
  const TEMPLATE_CONFIG = [
    "import { defineConfig } from '@playwright/test';",
    "const authStatePath = join(projectRoot, 'playwright', '.auth', 'user.json');",
    "const storageState = existsSync(authStatePath) ? authStatePath : undefined;",
    "export default defineConfig({ use: { storageState } });",
  ].join("\n");
  const BARE_CONFIG = "export default defineConfig({ use: { storageState: someVar } });";
  const NO_STORAGE_CONFIG = "export default defineConfig({ use: { baseURL: '/' } });";

  beforeEach(() => {
    vi.clearAllMocks();
    // Healthy hard prerequisites so only storage-state state drives the result.
    detectCodeGraphMock.mockReturnValue({
      cliInstalled: false,
      indexed: false,
      mcpInstalledAdapters: [],
    });
    execMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      return "";
    });
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) {
        return JSON.stringify({
          mcpServers: {
            "playwright": {
              command: "npx",
              args: ["@playwright/mcp@latest"],
            },
          },
        });
      }
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    readdirMock.mockReturnValue([] as never);
    lstatMock.mockReturnValue({ isSymbolicLink: () => false } as never);
    detectAdaptersMock.mockReturnValue([claudeAdapter]);
  });

  async function runDoctorJson() {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor({ json: true });
    } finally {
      spy.mockRestore();
    }
    return JSON.parse(logs.join("\n"));
  }

  function storageStateCheck(parsed: { checks: Array<{ name: string; ok: boolean; message: string }> }) {
    return parsed.checks.find((c) => c.name === "storage-state");
  }

  it("template layout with missing state file → optional warning with fix, ok stays true", async () => {
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("playwright.config.ts")) return TEMPLATE_CONFIG;
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runDoctorJson();
    const check = storageStateCheck(parsed);
    expect(check).toBeDefined();
    expect(check.ok).toBe(false);
    expect(check.message).toContain("missing");
    expect(check.message).toContain("project=setup");
    expect(parsed.ok).toBe(true);
  });

  it("API target exempts browser, MCP, editor and agent checks", async () => {
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("tests/playwright/api-client.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      // posix-normalize so the nested API marker check works on Windows.
      const s = String(p).replace(/\\/g, "/");
      if (s.endsWith("playwright.config.ts")) return NO_STORAGE_CONFIG;
      if (s.endsWith("tests/playwright/api-client.ts")) return "// openspec-pw:target=api\n";
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    detectAdaptersMock.mockReturnValue([]);

    const parsed = await runDoctorJson();

    expect(parsed.ok).toBe(true);
    const browsers = parsed.checks.find(
      (c: { name: string }) => c.name === "browsers",
    );
    expect(browsers.ok).toBe(true);
    expect(browsers.message).toContain("request fixture");
    const mcp = parsed.checks.find(
      (c: { name: string }) => c.name === "playwright-mcp",
    );
    expect(mcp.ok).toBe(true);
    expect(mcp.message).toContain("request fixture");
  });

  it("state file present → ok check reported as found", async () => {
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md") ||
        s.endsWith("playwright/.auth/user.json")
      );
    });
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("playwright.config.ts")) return TEMPLATE_CONFIG;
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runDoctorJson();
    const check = storageStateCheck(parsed);
    expect(check).toBeDefined();
    expect(check.ok).toBe(true);
    expect(check.message).toContain("found");
  });

  it("config without storageState → check not emitted", async () => {
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("playwright.config.ts")) return NO_STORAGE_CONFIG;
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runDoctorJson();
    expect(storageStateCheck(parsed)).toBeUndefined();
  });

  it("no path literal and no auth.setup.ts → check not emitted (no guessing)", async () => {
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("playwright.config.ts")) return BARE_CONFIG;
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runDoctorJson();
    expect(storageStateCheck(parsed)).toBeUndefined();
  });

  it("custom .auth filename → checks the declared literal path, not the default", async () => {
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("playwright.config.ts")) return "export default defineConfig({ use: { storageState: '.auth/admin.json' } });";
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runDoctorJson();
    const check = storageStateCheck(parsed);
    expect(check).toBeDefined();
    expect(check.message).toContain(".auth/admin.json");
  });

  it("config unreadable → skip recorded as an info check, not swallowed", async () => {
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("playwright.config.ts")) throw new Error("EACCES: permission denied");
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runDoctorJson();
    const check = storageStateCheck(parsed);
    expect(check).toBeDefined();
    expect(check.ok).toBe(true);
    expect(check.message).toContain("unreadable");
  });
});

// ─── doctor authorization tiers (scope-editor-writes) ───────────────────────

describe("doctor authorization tiers", () => {
  const execMock = vi.mocked(execFileSync) as unknown as ReturnType<typeof vi.fn>;
  const existsMock = vi.mocked(existsSync);
  const readdirMock = vi.mocked(readdirSync);
  const readFileMock = vi.mocked(readFileSync);
  const lstatMock = vi.mocked(lstatSync);
  const detectAdaptersMock = vi.mocked(detectAdapters);

  let fixtureRoot: string;
  let existingPaths: Set<string>;
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fixtureRoot = mkdtempSync(join(tmpdir(), "ospw-pw-doctor-tier-"));
    existingPaths = new Set();
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(fixtureRoot);
    detectAdaptersMock.mockReturnValue([claudeAdapter]);
    execMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      return "";
    });
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) =>
      existingPaths.has(String(p).replace(/\\/g, "/")),
    );
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) {
        return JSON.stringify({
          mcpServers: {
            "playwright": {
              command: "npx",
              args: ["@playwright/mcp@latest"],
            },
          },
        });
      }
      if (s.endsWith("AGENTS.md") || s.endsWith("CLAUDE.md")) {
        return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
      }
      return "";
    });
    readdirMock.mockReturnValue([] as never);
    lstatMock.mockReturnValue({ isSymbolicLink: () => false } as never);
  });

  afterEach(() => {
    cwdSpy?.mockRestore();
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  async function doctorJsonChecks(): Promise<
    Array<{
      category: string;
      name: string;
      ok: boolean;
      message?: string;
      authorized?: boolean;
    }>
  > {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor({ json: true });
    } catch {
      // optional — assertions below are the real checks
    } finally {
      spy.mockRestore();
    }
    return JSON.parse(logs.join("\n")).checks;
  }

  it("unauthorized editor MCP check is an ok:true info line pointing at init", async () => {
    // claude detected but no command artifacts → not authorized
    const checks = await doctorJsonChecks();
    const mcp = checks.find((c) => c.name === "playwright-mcp-claude");
    expect(mcp?.ok).toBe(true);
    expect(mcp?.authorized).toBe(false);
    expect(mcp?.message).toContain("init --tools claude");
    expect(mcp?.message).not.toContain("run openspec-pw update");
  });

  it("authorized editor with no MCP attached is an ok:true self-install hint", async () => {
    existingPaths.add(join(fixtureRoot, ".claude", "commands", "opsx", "e2e.md").replace(/\\/g, "/"));
    // .mcp.json exists but has no servers → no Playwright MCP attached
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      return "";
    });
    const checks = await doctorJsonChecks();
    const mcp = checks.find((c) => c.name === "playwright-mcp-claude");
    expect(mcp?.ok).toBe(true);
    expect(mcp?.authorized).toBe(true);
    expect(mcp?.message).toContain("no Playwright MCP attached");
    expect(mcp?.message).toContain("@playwright/mcp@latest");
    expect(mcp?.message).toContain(
      "claude mcp add --scope project playwright npx @playwright/mcp@latest",
    );
    expect(mcp?.message).not.toContain("update --mcp");
  });

  it("does not report a user-scope playwright entry as legacy", async () => {
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".claude.json")) {
        return JSON.stringify({
          mcpServers: {
            playwright: { command: "npx", args: ["@playwright/mcp@latest"] },
          },
        });
      }
      return "{}";
    });
    const checks = await doctorJsonChecks();
    expect(checks.some((c) => c.name === "playwright-mcp-legacy-global")).toBe(
      false,
    );
    expect(JSON.stringify(checks)).not.toContain("claude mcp remove playwright");
  });

  it("authorized editor with MCP installed is ok:true + authorized", async () => {
    existingPaths.add(join(fixtureRoot, ".claude", "commands", "opsx", "e2e.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, ".mcp.json").replace(/\\/g, "/"));
    const checks = await doctorJsonChecks();
    const mcp = checks.find((c) => c.name === "playwright-mcp-claude");
    expect(mcp?.ok).toBe(true);
    expect(mcp?.authorized).toBe(true);
  });

  it("accepts the browser-only playwright server as attached", async () => {
    existingPaths.add(join(fixtureRoot, ".claude", "commands", "opsx", "e2e.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, ".mcp.json").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) {
        return JSON.stringify({
          mcpServers: { playwright: { command: "npx", args: ["@playwright/mcp@latest"] } },
        });
      }
      return "";
    });
    const checks = await doctorJsonChecks();
    const mcp = checks.find((c) => c.name === "playwright-mcp-claude");
    expect(mcp?.ok).toBe(true);
    expect(mcp?.message).toContain("Playwright MCP attached");
  });

  it("accepts an entry without `type` as attached (shape drift)", async () => {
    // CodeBuddy's carrier requires `type: "stdio"`; entries written by other
    // tools or by hand may omit it. Doctor reports presence, so the tolerant
    // name check must win.
    detectAdaptersMock.mockReturnValue([codebuddyAdapter]);
    existingPaths.add(
      join(fixtureRoot, ".codebuddy", "commands", "opsx", "e2e.md").replace(/\\/g, "/"),
    );
    existingPaths.add(join(fixtureRoot, ".mcp.json").replace(/\\/g, "/"));
    const checks = await doctorJsonChecks();
    const mcp = checks.find((c) => c.name === "playwright-mcp-codebuddy");
    expect(mcp?.authorized).toBe(true);
    expect(mcp?.message).not.toContain("no Playwright MCP attached");
    expect(mcp?.message).toContain("Playwright MCP attached");
  });

  it("minimal-mode project: no Playwright scaffold → browsers/playwright-framework degrade to ok:true info lines", async () => {
    // Standards block present, no command artifacts, no playwright.config /
    // tests/playwright → the environment checks must not fail doctor.
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    const checks = await doctorJsonChecks();
    const browsers = checks.find((c) => c.name === "browsers");
    const pwTest = checks.find((c) => c.name === "playwright-framework");
    expect(browsers?.ok).toBe(true);
    expect(browsers?.message).toContain("minimal mode");
    expect(pwTest?.ok).toBe(true);
    expect(pwTest?.message).toContain("minimal mode");
    // The Playwright-specific Tests directory check must degrade too — a
    // minimal-mode project has tests/ but no tests/playwright.
    const testsDir = checks.find((c) => c.name === "directory");
    expect(testsDir?.ok).toBe(true);
    expect(testsDir?.message).toContain("minimal mode");
    // Same for the Playwright Config check.
    const config = checks.find((c) => c.name === "config");
    expect(config?.ok).toBe(true);
    expect(config?.message).toContain("minimal mode");
  });
});

// ─── doctor lint probes (lint-guidelines capability) ────────────────────────

describe("doctor lint probes", () => {
  const execLintMock = vi.mocked(execFileSync) as unknown as ReturnType<typeof vi.fn>;
  const existsLintMock = vi.mocked(existsSync);
  const readFileLintMock = vi.mocked(readFileSync);
  const readdirLintMock = vi.mocked(readdirSync);
  const lstatLintMock = vi.mocked(lstatSync);
  const detectCgLintMock = vi.mocked(detectCodeGraphStatus);
  const detectAdaptersLintMock = vi.mocked(detectAdapters);

  beforeEach(() => {
    vi.clearAllMocks();
    detectCgLintMock.mockReturnValue({
      cliInstalled: false,
      indexed: false,
      mcpInstalledAdapters: [],
    });
    execLintMock.mockImplementation((cmd: string) =>
      cmd === "node" || cmd === "npm" || cmd === "npx" ? "v22.0.0" : "",
    );
    existsLintMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readFileLintMock.mockImplementation(() =>
      "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->",
    );
    readdirLintMock.mockReturnValue([] as never);
    lstatLintMock.mockReturnValue({ isSymbolicLink: () => false } as never);
    detectAdaptersLintMock.mockReturnValue([claudeAdapter]);
  });

  async function runLintDoctorJson() {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor({ json: true });
    } finally {
      spy.mockRestore();
    }
    return JSON.parse(logs.join("\n")) as {
      ok: boolean;
      checks: Array<{ category: string; name: string; ok: boolean; message: string }>;
    };
  }

  const lintRows = (parsed: Awaited<ReturnType<typeof runLintDoctorJson>>) =>
    parsed.checks.filter((c) => c.category === "Lint");

  function mockProjectFiles(files: Record<string, string>) {
    existsLintMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      if (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      ) {
        return true;
      }
      return Object.keys(files).some((f) => s.endsWith(f));
    });
    readFileLintMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      const hit = Object.keys(files).find((f) => s.endsWith(f));
      if (hit) return files[hit];
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
  }

  it("eslint config without no-empty → gap row; ok verdict unaffected (optional tier)", async () => {
    mockProjectFiles({ "eslint.config.mjs": "export default [];" });
    const parsed = await runLintDoctorJson();
    const row = lintRows(parsed).find((c) => c.name === "lint-eslint");
    expect(row).toBeDefined();
    expect(row?.ok).toBe(false);
    expect(row?.message).toContain("not found");
    expect(row?.message).toContain("recommended");
    expect(parsed.ok).toBe(true);
  });

  it("eslint config with no-empty → silent", async () => {
    mockProjectFiles({
      "eslint.config.mjs": 'export default [{ rules: { "no-empty": "error" } }];',
    });
    const parsed = await runLintDoctorJson();
    expect(lintRows(parsed).find((c) => c.name === "lint-eslint")).toBeUndefined();
  });

  it("ruff config without B904 / category B / ALL → gap row + ruff cli row", async () => {
    mockProjectFiles({ "ruff.toml": "[lint]\nselect = [\"E4\"]\n" });
    execLintMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      if (cmd === "which" || cmd === "where") {
        throw Object.assign(new Error("not found"), { status: 1 });
      }
      return "";
    });
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    const gap = rows.find((c) => c.name === "lint-ruff");
    expect(gap?.ok).toBe(false);
    expect(gap?.message).toContain("B904");
    const cli = rows.find((c) => c.name === "lint-ruff-cli");
    expect(cli).toBeDefined();
    expect(cli?.ok).toBe(false); // which/where mocked to throw for ruff
    expect(parsed.ok).toBe(true);
  });

  it("ruff covered via rule id, category B, or ALL → silent (three variants)", async () => {
    for (const select of ['select = ["B904"]', "extend-select = ['B']", 'select = ["ALL"]']) {
      vi.clearAllMocks();
      execLintMock.mockImplementation((cmd: string) =>
        cmd === "node" || cmd === "npm" || cmd === "npx" ? "v22.0.0" : "",
      );
      readdirLintMock.mockReturnValue([] as never);
      lstatLintMock.mockReturnValue({ isSymbolicLink: () => false } as never);
      detectAdaptersLintMock.mockReturnValue([claudeAdapter]);
      detectCgLintMock.mockReturnValue({
        cliInstalled: false,
        indexed: false,
        mcpInstalledAdapters: [],
      });
      mockProjectFiles({ "pyproject.toml": `[tool.ruff.lint]\n${select}\n` });
      const parsed = await runLintDoctorJson();
      const rows = lintRows(parsed);
      expect(
        rows.find((c) => c.name === "lint-ruff"),
        `select variant: ${select}`,
      ).toBeUndefined();
      // Sub-table recognized (probe ran) and ruff reported present.
      expect(
        rows.find((c) => c.name === "lint-ruff-cli")?.ok,
        `cli variant: ${select}`,
      ).toBe(true);
    }
  });

  it("no lint config at all → single lint-config info row, ok true", async () => {
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("lint-config");
    expect(rows[0].ok).toBe(true);
    expect(parsed.ok).toBe(true);
  });

  it("Rust build file → optional lint-rust row and neutral no-config advice", async () => {
    mockProjectFiles({ "Cargo.toml": "[package]\nname = 'fixture'\n" });
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    const rust = rows.find((c) => c.name === "lint-rust");
    expect(rust?.ok).toBe(true);
    expect(rust?.message).toContain("unused_must_use");
    const info = rows.find((c) => c.name === "lint-config");
    expect(info?.message).toContain("no ESLint or ruff config found");
    expect(info?.message).not.toContain("JavaScript/TypeScript/Python");
    expect(parsed.ok).toBe(true);
  });

  it("bare pyproject.toml without [tool.ruff] does not count as a ruff config", async () => {
    mockProjectFiles({ "pyproject.toml": "[project]\nname = 'x'\n" });
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    expect(rows.map((c) => c.name)).toEqual(["lint-python", "lint-config"]);
    expect(rows[0].message).toContain("ruff/pylint");
    expect(parsed.ok).toBe(true);
  });

  it("longer rule ids do not count as no-empty coverage", async () => {
    mockProjectFiles({
      "eslint.config.mjs":
        'export default [{ rules: { "@typescript-eslint/no-empty-function": "error", "no-empty-pattern": "off" } }];',
    });
    const parsed = await runLintDoctorJson();
    const row = lintRows(parsed).find((c) => c.name === "lint-eslint");
    expect(row?.ok).toBe(false);
  });

  it("eslint.config.mts is detected (flat-config default filename)", async () => {
    mockProjectFiles({ "eslint.config.mts": "export default [];" });
    const parsed = await runLintDoctorJson();
    const row = lintRows(parsed).find((c) => c.name === "lint-eslint");
    expect(row?.ok).toBe(false);
  });

  it("unreadable eslint config degrades to an info row instead of throwing", async () => {
    existsLintMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      if (s.endsWith("eslint.config.js")) return true;
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readFileLintMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      if (s.endsWith("eslint.config.js")) {
        throw Object.assign(new Error("EACCES: permission denied"), {
          code: "EACCES",
        });
      }
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runLintDoctorJson();
    const row = lintRows(parsed).find((c) => c.name === "lint-eslint");
    expect(row?.ok).toBe(true);
    expect(row?.message).toContain("unreadable");
    expect(parsed.ok).toBe(true);
  });

  it("unreadable ruff config degrades to an info row, not a false 'no config found'", async () => {
    existsLintMock.mockImplementation((p: Parameters<typeof existsSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      if (s.endsWith("ruff.toml")) return true;
      return (
        s.endsWith("playwright.config.ts") ||
        s.endsWith("openspec") ||
        s.endsWith("tests/playwright") ||
        s.endsWith("AGENTS.md") ||
        s.endsWith("CLAUDE.md")
      );
    });
    readFileLintMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p).replace(/\\/g, "/");
      if (s.endsWith("ruff.toml")) {
        throw Object.assign(new Error("EISDIR: illegal operation"), {
          code: "EISDIR",
        });
      }
      return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
    });
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    expect(rows.find((c) => c.name === "lint-ruff")).toBeUndefined();
    const row = rows.find((c) => c.name === "lint-config");
    expect(row?.message).toContain("unreadable");
    expect(parsed.ok).toBe(true);
  });

  it("pyproject [tool.ruff.lint] sub-table is recognized → B904 gap probed", async () => {
    mockProjectFiles({
      "pyproject.toml": '[tool.ruff.lint]\nextend-select = ["E4"]\n',
    });
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    expect(rows.find((c) => c.name === "lint-config")).toBeUndefined();
    expect(rows.find((c) => c.name === "lint-ruff")?.ok).toBe(false);
    expect(rows.find((c) => c.name === "lint-ruff-cli")?.ok).toBe(true);
  });

  it("pyproject [tool.pylint.main] is detected; pylint on PATH → available", async () => {
    mockProjectFiles({
      "pyproject.toml": "[tool.pylint.main]\ndisable = []\n",
    });
    const parsed = await runLintDoctorJson();
    const rows = lintRows(parsed);
    expect(rows.find((c) => c.name === "lint-config")).toBeUndefined();
    const row = rows.find((c) => c.name === "lint-pylint-cli");
    expect(row?.ok).toBe(true);
    expect(row?.message).toContain("available");
  });

  it("pylint PATH absent → not installed row", async () => {
    mockProjectFiles({ "pyproject.toml": "[tool.pylint.main]\n" });
    execLintMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      if (cmd === "which" || cmd === "where") {
        throw Object.assign(new Error("not found"), { status: 1 });
      }
      return "";
    });
    const parsed = await runLintDoctorJson();
    const row = lintRows(parsed).find((c) => c.name === "lint-pylint-cli");
    expect(row?.ok).toBe(false);
    expect(row?.message).toContain("not installed");
  });

  it("unexpected PATH probe failure is surfaced, not reported as not installed", async () => {
    mockProjectFiles({ "ruff.toml": '[lint]\nselect = ["B904"]\n' });
    execLintMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      if (cmd === "which" || cmd === "where") {
        throw Object.assign(new Error("EACCES: spawn failed"), {
          code: "EACCES",
        });
      }
      return "";
    });
    const parsed = await runLintDoctorJson();
    const row = lintRows(parsed).find((c) => c.name === "lint-ruff-cli");
    expect(row?.ok).toBe(false);
    expect(row?.message).toContain("probe failed");
  });
});

// ─── MiniMax Code: generic editor reporting only ──────────────────────────

describe("doctor MiniMax Code reporting", () => {
  const execMock = vi.mocked(execFileSync) as unknown as ReturnType<typeof vi.fn>;
  const existsMock = vi.mocked(existsSync);
  const readdirMock = vi.mocked(readdirSync);
  const readFileMock = vi.mocked(readFileSync);
  const lstatMock = vi.mocked(lstatSync);
  const detectAdaptersMock = vi.mocked(detectAdapters);

  let fixtureRoot: string;
  let existingPaths: Set<string>;
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fixtureRoot = mkdtempSync(join(tmpdir(), "ospw-pw-doctor-minimax-"));
    existingPaths = new Set();
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(fixtureRoot);
    detectAdaptersMock.mockReturnValue([minimaxAdapter]);
    execMock.mockImplementation((cmd: string) => {
      if (cmd === "node" || cmd === "npm" || cmd === "npx") return "v22.0.0";
      return "";
    });
    existsMock.mockImplementation((p: Parameters<typeof existsSync>[0]) =>
      existingPaths.has(String(p).replace(/\\/g, "/")),
    );
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) {
        return JSON.stringify({
          mcpServers: {
            "playwright": {
              command: "npx",
              args: ["@playwright/mcp@latest"],
            },
          },
        });
      }
      if (s.endsWith("AGENTS.md") || s.endsWith("CLAUDE.md")) {
        return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
      }
      return "";
    });
    readdirMock.mockReturnValue([] as never);
    lstatMock.mockReturnValue({ isSymbolicLink: () => false } as never);
  });

  afterEach(() => {
    cwdSpy?.mockRestore();
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  async function runDoctor(): Promise<string[]> {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor({ json: true });
    } catch {
      // optional — assertions below are the real checks
    } finally {
      spy.mockRestore();
    }
    return logs;
  }

  it("adds no MiniMax-specific check category", async () => {
    const logs = await runDoctor();
    const checks = JSON.parse(logs.join("\n")).checks as Array<{
      category: string;
      name: string;
    }>;
    // No dedicated MiniMax Code check category (Cursor is the only editor
    // with one). The generic per-adapter MCP check — "playwright-mcp-minimax",
    // the same shape as "playwright-mcp-claude" — is expected and allowed.
    expect(checks.some((c) => /minimax/i.test(c.category))).toBe(false);
    expect(checks.some((c) => /^minimax/i.test(c.name))).toBe(false);
  });

  it("lists MiniMax Code in the all-ok summary hint", async () => {
    // The hint only renders on the all-ok path — make the one hard check
    // ("openspec: initialized") pass; everything else there is optional.
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    existingPaths.add(
      join(fixtureRoot, ".agents", "skills", "opsx-e2e", "SKILL.md").replace(
        /\\/g,
        "/",
      ),
    );

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      await doctor({});
    } catch {
      // optional — the assertion below is the real check
    } finally {
      spy.mockRestore();
    }

    expect(logs.join("\n")).toMatch(/\/opsx-e2e \(in [^)]*MiniMax Code/);
  });

  it("reports the MiniMax Code MCP check through the generic adapter path", async () => {
    existingPaths.add(
      join(fixtureRoot, ".agents", "skills", "opsx-e2e", "SKILL.md").replace(
        /\\/g,
        "/",
      ),
    );
    const logs = await runDoctor();
    const checks = JSON.parse(logs.join("\n")).checks as Array<{
      name: string;
      ok: boolean;
    }>;
    expect(checks.some((c) => c.name === "playwright-mcp-minimax")).toBe(true);
  });
});
