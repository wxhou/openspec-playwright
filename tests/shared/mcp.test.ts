import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { claudeAdapter, clineAdapter } from "../../src/commands/editors.js";
import {
  isMcpEntryPresent,
  isPlaywrightMcpAttached,
} from "../../src/shared/mcp.js";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "ospw-pw-mcp-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function writeMcpJson(servers: Record<string, unknown>) {
  writeFileSync(
    join(tmp, ".mcp.json"),
    JSON.stringify({ mcpServers: servers }, null, 2),
  );
}

describe("browser-only Playwright MCP detection", () => {
  it("detects an attached playwright entry in .mcp.json", () => {
    writeMcpJson({
      playwright: {
        command: "npx",
        args: ["@playwright/mcp@latest"],
      },
    });
    expect(isPlaywrightMcpAttached(claudeAdapter, tmp)).toBe(true);
  });

  it("reports absent when the entry is missing", () => {
    writeMcpJson({});
    expect(isPlaywrightMcpAttached(claudeAdapter, tmp)).toBe(false);
  });

  it("isMcpEntryPresent still sees an entry whose shape drifted", () => {
    // A legacy entry predating `type: "stdio"` must still be reported.
    writeMcpJson({ playwright: { command: "npx" } });
    expect(isMcpEntryPresent(claudeAdapter, tmp, "playwright")).toBe(true);
  });

  it("reads the given projectRoot, not the cwd", () => {
    const otherRoot = mkdtempSync(join(tmpdir(), "ospw-pw-mcp-other-"));
    try {
      mkdirSync(join(otherRoot, ".cline"), { recursive: true });
      writeFileSync(
        join(otherRoot, ".cline", "mcp.json"),
        JSON.stringify({
          mcpServers: { playwright: { command: "npx" } },
        }),
      );
      expect(isPlaywrightMcpAttached(clineAdapter, otherRoot)).toBe(true);
      expect(isPlaywrightMcpAttached(clineAdapter, tmp)).toBe(false);
    } finally {
      rmSync(otherRoot, { recursive: true, force: true });
    }
  });
});
