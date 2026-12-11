import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { removeInProject } from "../../src/commands/remove.js";
import { installCommand, buildCommandMeta, claudeAdapter } from "../../src/commands/editors.js";

let projectRoot: string;

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), "ospw-pw-remove-mcp-"));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("remove preserves user-owned MCP configuration", () => {
  it("leaves .mcp.json byte-identical while cleaning command artifacts", async () => {
    installCommand(claudeAdapter, buildCommandMeta("body"), projectRoot);
    const mcpPath = join(projectRoot, ".mcp.json");
    const original = JSON.stringify(
      {
        mcpServers: {
          "playwright": {
            command: "npx",
            args: ["playwright", "run-test-mcp-server"],
          },
          "user-server": { command: "uvx", args: ["foo"] },
        },
      },
      null,
      2,
    ) + "\n";
    writeFileSync(mcpPath, original);

    await removeInProject(projectRoot);

    expect(readFileSync(mcpPath, "utf-8")).toBe(original);
  });

  it("is idempotent with only MCP entries present", async () => {
    mkdirSync(join(projectRoot, ".claude"), { recursive: true });
    writeFileSync(
      join(projectRoot, ".mcp.json"),
      JSON.stringify({ mcpServers: { playwright: { command: "npx" } } }),
    );

    await expect(removeInProject(projectRoot)).resolves.toEqual([]);
  });
});
