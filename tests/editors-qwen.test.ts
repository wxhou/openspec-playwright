import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  buildCommandMeta,
  formatQwenCommand,
  getQwenCommandPath,
  hasQwen,
  qwenAdapter,
} from "../src/commands/editors.js";

const META = buildCommandMeta("Run /opsx:e2e for the change.\n");

let root: string;
let home: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ospw-qwen-"));
  home = mkdtempSync(join(tmpdir(), "ospw-qwen-home-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("Qwen Code adapter", () => {
  it("writes a markdown command with a description frontmatter", () => {
    expect(getQwenCommandPath("e2e").replace(/\\/g, "/")).toBe(
      ".qwen/commands/opsx-e2e.md",
    );
    const output = formatQwenCommand(META);
    expect(output.startsWith("---\n")).toBe(true);
    expect(output).toContain(
      "description: Run Playwright E2E verification for an OpenSpec change",
    );
    expect(output).toContain("Run /opsx-e2e for the change.");
  });

  it("detects the project marker and the global home directory separately", () => {
    expect(hasQwen(root, home)).toBe(false);
    mkdirSync(join(home, ".qwen"), { recursive: true });
    expect(hasQwen(root, home)).toBe(true);
    expect(qwenAdapter.projectSignal(root)).toBe(false);
    mkdirSync(join(root, ".qwen"), { recursive: true });
    expect(qwenAdapter.projectSignal(root)).toBe(true);
  });

  it("detects MCP in .qwen/settings.json", () => {
    mkdirSync(join(root, ".qwen"), { recursive: true });
    writeFileSync(
      join(root, ".qwen", "settings.json"),
      JSON.stringify({ mcpServers: { "playwright": { command: "npx", args: ["pw"] } } }),
    );
    expect(qwenAdapter.isMcpInstalled(root, "playwright")).toBe(true);
    expect(qwenAdapter.isMcpInstalled(root, "other-server")).toBe(false);
  });

  it("uses QWEN.md in full-standards mode", () => {
    expect(qwenAdapter.projectRulesPath(root)).toBe(join(root, "QWEN.md"));
    expect(qwenAdapter.declaration?.rules?.mode).toBe("full");
  });
});
