import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// The OpenSpec CLI version comes from the machine — pin it so the suite does
// not depend on which CLI is installed.
vi.mock("../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

vi.mock("../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  execFileSync: vi.fn(),
  hasCommand: vi.fn(() => true),
  spawnSync: vi.fn(),
}));
import { execFileSync } from "../src/shared/exec.js";
import { init } from "../src/commands/init.js";

const mockedExecFileSync = vi.mocked(execFileSync);

// ─── init never writes MCP configuration ───────────────────────────────

describe("init MCP ownership", () => {
  let root: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ospw-pw-init-mcp-"));
    mkdirSync(join(root, "openspec"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ scripts: { dev: "vite" } }),
    );
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    mockedExecFileSync.mockReset();
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  const claudeMcpCalls = () =>
    mockedExecFileSync.mock.calls.filter(
      (call) => call[0] === "claude" && call[1]?.[0] === "mcp",
    );

  it("never installs an MCP server and creates no .mcp.json", async () => {
    const logs: string[] = [];
    const logSpy = vi
      .spyOn(console, "log")
      .mockImplementation((...args: unknown[]) => logs.push(args.join(" ")));
    try {
      await init({ tools: "claude" });
      expect(claudeMcpCalls()).toHaveLength(0);
      expect(existsSync(join(root, ".mcp.json"))).toBe(false);
      expect(logs.some((l) => l.includes("Playwright MCP"))).toBe(false);
      expect(logs.some((l) => l.includes("opt-in"))).toBe(false);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("leaves existing user MCP entries byte-identical", async () => {
    const mcpPath = join(root, ".mcp.json");
    const original = JSON.stringify(
      {
        mcpServers: {
          "playwright": {
            command: "npx",
            args: ["@playwright/mcp@latest"],
          },
          "user-server": { command: "uvx", args: ["foo"] },
        },
      },
      null,
      2,
    ) + "\n";
    writeFileSync(mcpPath, original);

    await init({ tools: "claude" });

    expect(readFileSync(mcpPath, "utf-8")).toBe(original);
    expect(claudeMcpCalls()).toHaveLength(0);
  });

  it("keeps the API target free of MCP output", async () => {
    const logs: string[] = [];
    const logSpy = vi
      .spyOn(console, "log")
      .mockImplementation((...args: unknown[]) => logs.push(args.join(" ")));
    try {
      await init({ tools: "claude", api: true });
      const output = logs.join("\n");
      expect(output).not.toContain("skipping Playwright MCP");
      expect(output).not.toContain("opt-in");
      expect(existsSync(join(root, ".mcp.json"))).toBe(false);
    } finally {
      logSpy.mockRestore();
    }
  });
});
