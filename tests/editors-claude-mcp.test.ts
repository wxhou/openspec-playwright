import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { claudeAdapter } from "../src/commands/editors.js";

// ─── Claude adapter MCP (project scope, read-only) ─────────────────────

describe("claudeAdapter MCP project scope", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ospw-pw-claude-mcp-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe("isMcpInstalled", () => {
    it("reads the project-root .mcp.json", () => {
      writeFileSync(
        join(root, ".mcp.json"),
        JSON.stringify({
          mcpServers: { playwright: { command: "npx" } },
        }),
      );
      expect(claudeAdapter.isMcpInstalled(root, "playwright")).toBe(true);
    });

    it("returns false when .mcp.json is missing", () => {
      expect(claudeAdapter.isMcpInstalled(root, "playwright")).toBe(false);
    });

    it("returns false when .mcp.json has other servers only", () => {
      writeFileSync(
        join(root, ".mcp.json"),
        JSON.stringify({ mcpServers: { other: { command: "x" } } }),
      );
      expect(claudeAdapter.isMcpInstalled(root, "playwright")).toBe(false);
    });

    it("returns false (not throw) on unparseable .mcp.json", () => {
      writeFileSync(join(root, ".mcp.json"), "{ not json");
      expect(claudeAdapter.isMcpInstalled(root, "playwright")).toBe(false);
    });
  });
});
