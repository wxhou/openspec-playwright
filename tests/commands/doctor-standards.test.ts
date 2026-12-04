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

// Mock standards drift so the Sync checks pass when running the full doctor().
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
import { claudeAdapter, detectAdapters } from "../../src/commands/editors.js";
import { detectCodeGraphStatus } from "../../src/shared/index.js";
import { doctor } from "../../src/commands/doctor.js";

describe("doctor standards reporting", () => {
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
    fixtureRoot = mkdtempSync(join(tmpdir(), "ospw-pw-doctor-standards-"));
    existingPaths = new Set();
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(fixtureRoot);
    vi.mocked(detectCodeGraphStatus).mockReturnValue({
      cliInstalled: false,
      indexed: false,
      mcpInstalledAdapters: [],
    });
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
            "playwright-test": {
              command: "npx",
              args: ["playwright", "run-test-mcp-server"],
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

  it("wiped-marker AGENTS.md with pw artifacts is ok:false and points at init (not update)", async () => {
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, ".claude", "commands", "opsx", "e2e.md").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("AGENTS.md")) return "user rules without markers";
      return "";
    });
    const checks = await doctorJsonChecks();
    const agents = checks.find((c) => c.name === "standards-agents");
    // Territorial check flipped (marker-namespace): an authorized project whose
    // AGENTS.md lost the block is a failure — repairable by init (loop closes).
    expect(agents?.ok).toBe(false);
    expect(agents?.message).toContain("restore via");
    expect(agents?.message).not.toContain("run openspec-pw update");
  });

  it("surviving legacy OPENSPEC block stays ok:true with a migration info line", async () => {
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, ".claude", "commands", "opsx", "e2e.md").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("AGENTS.md")) {
        return "preamble\n<!-- OPENSPEC:START -->\nofficial legacy guidance\n<!-- OPENSPEC:END -->";
      }
      return "";
    });
    const checks = await doctorJsonChecks();
    const agents = checks.find((c) => c.name === "standards-agents");
    expect(agents?.ok).toBe(true);
    expect(agents?.message).toContain("migrate markers");
  });

  it("missing AGENTS.md with no command artifacts → not initialized, ok:true", async () => {
    // no AGENTS.md, no commands, no openspec dir → the aggregate standards check
    const checks = await doctorJsonChecks();
    const std = checks.find((c) => c.name === "standards");
    expect(std?.ok).toBe(true);
    expect(std?.message).toContain("not initialized");
  });

  it("missing AGENTS.md with openspec but no editor → points at --tools", async () => {
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    const checks = await doctorJsonChecks();
    const agents = checks.find((c) => c.name === "standards-agents");
    expect(agents?.ok).toBe(true);
    expect(agents?.authorized).toBe(false);
    expect(agents?.message).toContain("openspec-pw init --tools <id>");
  });

  it("AGENTS.md with markers but stale content is ok:false and fixable by update", async () => {
    const drift = await import("../../src/shared/drift.js");
    vi.mocked(drift.compareBlock).mockReturnValueOnce({ stale: true });
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("AGENTS.md")) {
        return "preamble\n<!-- OPENSPEC-PW:START -->\noutdated content\n<!-- OPENSPEC-PW:END -->";
      }
      return "";
    });
    const checks = await doctorJsonChecks();
    const agents = checks.find((c) => c.name === "standards-agents");
    expect(agents?.ok).toBe(false);
    expect(agents?.message).toContain("run openspec-pw update");
  });

  it("checks an English standards block against the English SSOT", async () => {
    vi.mocked(detectCodeGraphStatus).mockReturnValue({
      cliInstalled: false,
      indexed: false,
      mcpInstalledAdapters: [],
    });
    const drift = await import("../../src/shared/drift.js");
    const bundled = vi.mocked(drift.bundledStandardsPath);
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("AGENTS.md")) {
        return "preamble\n<!-- OPENSPEC-PW:START -->\nThis codebase is yours\n<!-- OPENSPEC-PW:END -->";
      }
      return "";
    });

    const checks = await doctorJsonChecks();

    expect(checks.find((c) => c.name === "standards-agents")?.ok).toBe(true);
    expect(bundled).toHaveBeenCalledWith("en", "general");
  });

  it("minimal-mode project: wrapper survives but AGENTS.md block removed → ok:false pointing at init", async () => {
    // CLAUDE.md wrapper carries our marker (proves territory); AGENTS.md is
    // wiped and no command artifacts exist — the minimal-mode extension
    // (init-minimal-mode) must still report the missing block.
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "CLAUDE.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith("AGENTS.md")) return "# project agents — no markers";
      if (s.endsWith("CLAUDE.md")) {
        return "preamble\n<!-- OPENSPEC-PW:START -->\nwrapper\n<!-- OPENSPEC-PW:END -->";
      }
      return "";
    });
    const checks = await doctorJsonChecks();
    const agents = checks.find((c) => c.name === "standards-agents");
    expect(agents?.ok).toBe(false);
    expect(agents?.message).toContain("restore via \"openspec-pw init\"");
  });

  it("minimal-mode project: wrapper drift is checked (wrapper marker present, no command artifacts)", async () => {
    const drift = await import("../../src/shared/drift.js");
    // compareBlock is consumed first by the standards-agents check, then by
    // the wrapper check — only the wrapper call must read as stale.
    vi.mocked(drift.compareBlock)
      .mockReturnValueOnce({ stale: false })
      .mockReturnValueOnce({ stale: true });
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "CLAUDE.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    const checks = await doctorJsonChecks();
    const wrapper = checks.find((c) => c.name === "standards-claude");
    expect(wrapper?.ok).toBe(false);
    expect(wrapper?.message).toContain("run openspec-pw update");
  });

  it("recorded rule-copy opt-out keeps a missing wrapper from failing", async () => {
    existingPaths.add(
      join(fixtureRoot, ".claude", "commands", "opsx", "e2e.md").replace(/\\/g, "/"),
    );
    existingPaths.add(join(fixtureRoot, ".gitignore").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith(".mcp.json")) return "{}";
      if (s.endsWith(".gitignore")) {
        return (
          "# openspec-pw: begin managed block\n" +
          "# openspec-pw: skip=CLAUDE.md\n" +
          "# openspec-pw: end managed block\n"
        );
      }
      return "";
    });
    const checks = await doctorJsonChecks();
    const wrapper = checks.find((c) => c.name === "standards-claude");
    expect(wrapper?.ok).toBe(true);
    expect(wrapper?.message).toContain("--no-rule-files");
  });

  it("minimal-mode codebuddy project: wrapper drift is checked (standards-codebuddy)", async () => {
    const drift = await import("../../src/shared/drift.js");
    // compareBlock is consumed first by the standards-agents check, then by
    // the wrapper check — only the wrapper call must read as stale. (claude's
    // wrapper gate fails — no CLAUDE.md, no claude artifacts — so the first
    // wrapper compareBlock call is codebuddy's.)
    vi.mocked(drift.compareBlock)
      .mockReturnValueOnce({ stale: false })
      .mockReturnValueOnce({ stale: true });
    existingPaths.add(join(fixtureRoot, "AGENTS.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "CODEBUDDY.md").replace(/\\/g, "/"));
    existingPaths.add(join(fixtureRoot, "openspec").replace(/\\/g, "/"));
    readFileMock.mockImplementation((p: Parameters<typeof readFileSync>[0]) => {
      const s = String(p);
      if (s.endsWith("CODEBUDDY.md") || s.endsWith("AGENTS.md")) {
        return "<!-- OPENSPEC-PW:START -->\ncontent\n<!-- OPENSPEC-PW:END -->";
      }
      return "{}";
    });
    const checks = await doctorJsonChecks();
    const wrapper = checks.find((c) => c.name === "standards-codebuddy");
    expect(wrapper?.ok).toBe(false);
    expect(wrapper?.message).toContain("run openspec-pw update");
  });
});
