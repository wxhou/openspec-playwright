import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  buildMcpRuntime,
  readOpenCodeInstructions,
  writeOpenCodeInstructions,
} from "../src/commands/editors/mcp-carriers.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ospw-carrier-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("mcp-servers-file carrier", () => {
  const runtime = () =>
    buildMcpRuntime({
      kind: "mcp-servers-file",
      path: (r) => join(r, ".editor", "mcp.json"),
    });

  it("detects an entry in the declared config file", () => {
    const mcp = runtime();
    expect(mcp.supportsMcp).toBe(true);
    expect(mcp.mcpConfigPath!(root)).toBe(join(root, ".editor", "mcp.json"));
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(false);

    mkdirSync(join(root, ".editor"), { recursive: true });
    writeFileSync(
      join(root, ".editor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          "playwright": { command: "npx", args: ["playwright", "run-test-mcp-server"] },
        },
      }),
    );
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(true);
  });

  it("ignores a config file that is not valid JSON", () => {
    mkdirSync(join(root, ".editor"), { recursive: true });
    writeFileSync(join(root, ".editor", "mcp.json"), "{ not json");
    expect(runtime().isMcpInstalled(root, "playwright")).toBe(false);
  });
});

describe("mcp-servers-file carrier with serverType", () => {
  const runtime = () =>
    buildMcpRuntime({
      kind: "mcp-servers-file",
      path: (r) => join(r, ".mcp.json"),
      serverType: "stdio",
    });

  it("requires the declared type but still reports typeless entries as present", () => {
    writeFileSync(
      join(root, ".mcp.json"),
      JSON.stringify({ mcpServers: { "playwright": { command: "npx" } } }),
    );
    const mcp = runtime();
    // A typeless entry (older Claude CLI) is not counted as installed…
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(false);
    // …but presence detection still sees it.
    expect(mcp.isMcpEntryPresent(root, "playwright")).toBe(true);
  });
});

describe("claude-cli carrier", () => {
  it("reads the shared config file without invoking the CLI", () => {
    const mcp = buildMcpRuntime({
      kind: "claude-cli",
      configPath: (r) => join(r, ".mcp.json"),
    });
    expect(mcp.supportsMcp).toBe(true);
    expect(mcp.mcpConfigPath!(root)).toBe(join(root, ".mcp.json"));
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(false);

    writeFileSync(
      join(root, ".mcp.json"),
      JSON.stringify({ mcpServers: { "playwright": { command: "npx" } } }),
    );
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(true);
  });
});

describe("opencode-json carrier", () => {
  it("detects mcp.<server> in opencode.json(c)", () => {
    const mcp = buildMcpRuntime({ kind: "opencode-json" });
    expect(mcp.supportsMcp).toBe(true);
    // Path is exposed for boundary checks; no other adapter shares this file.
    expect(mcp.mcpConfigPath!(root)).toBe(join(root, "opencode.jsonc"));

    writeFileSync(
      join(root, "opencode.jsonc"),
      JSON.stringify({ mcp: { "playwright": { type: "local", command: ["npx"] } } }),
    );
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(true);
  });

  it("reads and writes the instructions array", () => {
    expect(readOpenCodeInstructions(root)).toBeUndefined();
    writeOpenCodeInstructions(root, ["AGENTS.md"]);
    expect(readOpenCodeInstructions(root)).toEqual(["AGENTS.md"]);
  });

  it("does not write through a symlinked opencode config", () => {
    if (process.platform === "win32") return;
    const outside = mkdtempSync(join(tmpdir(), "ospw-carrier-outside-"));
    try {
      const external = join(outside, "opencode.json");
      writeFileSync(external, JSON.stringify({ mcp: {} }));
      symlinkSync(external, join(root, "opencode.json"));

      expect(() => writeOpenCodeInstructions(root, ["AGENTS.md"])).toThrow(
        /outside the project/,
      );
      expect(JSON.parse(readFileSync(external, "utf-8"))).toEqual({ mcp: {} });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("none carrier", () => {
  it("reports no MCP support and no entries", () => {
    const mcp = buildMcpRuntime({ kind: "none" });
    expect(mcp.supportsMcp).toBe(false);
    expect(mcp.mcpConfigPath).toBeUndefined();
    expect(mcp.isMcpInstalled(root, "playwright")).toBe(false);
    expect(mcp.isMcpEntryPresent(root, "playwright")).toBe(false);
  });
});
