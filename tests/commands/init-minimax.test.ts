import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

// The OpenSpec CLI version comes from the machine — pin it so the suite does
// not depend on which CLI is installed.
vi.mock("../../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

// init shells `npx openspec --version`, `node --version`, `npm --version`
// during prerequisites — stub the command wrapper so hermetic runs don't depend on PATH.
vi.mock("../../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  hasCommand: vi.fn(() => true),
  execFileSync: vi.fn((file: string, args: string[]) => {
    if (file === "npx" && args[0] === "openspec") return "1.11.0";
    if (file === "node") return "v22.0.0";
    if (file === "npm") return "10.0.0";
    throw new Error(`unexpected execFileSync: ${file}`);
  }),
  spawnSync: vi.fn(),
}));

import { init } from "../../src/commands/init.js";

const SKILL_REL = join(".agents", "skills", "opsx-e2e", "SKILL.md");

describe("init --tools minimax", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-minimax-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cwdSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("installs the skill and AGENTS.md block, writing no MCP config", async () => {
    await init({ tools: "minimax", frontend: true }, { isTTY: false });

    // The skill is the only command artifact MiniMax Code needs.
    const skill = join(tmpRoot, SKILL_REL);
    expect(existsSync(skill)).toBe(true);
    const content = readFileSync(skill, "utf-8");
    expect(content).toContain("name: opsx-e2e");
    expect(content).not.toContain("/opsx:");

    // AGENTS.md stays the single source of truth — no wrapper file.
    expect(existsSync(join(tmpRoot, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, "MINIMAX.md"))).toBe(false);

    // MCP config is user-owned: init writes nothing.
    expect(existsSync(join(tmpRoot, ".mcp.json"))).toBe(false);
  });

  it("preserves a user-configured .mcp.json", async () => {
    const mcpPath = join(tmpRoot, ".mcp.json");
    const original = JSON.stringify({
      mcpServers: { "playwright": { command: "npx", args: ["p"] } },
    });
    writeFileSync(mcpPath, original);

    await init({ tools: "minimax", frontend: true }, { isTTY: false });

    expect(existsSync(join(tmpRoot, SKILL_REL))).toBe(true);
    expect(readFileSync(mcpPath, "utf-8")).toBe(original);
  });

  it("is idempotent — a second run leaves the artifacts unchanged", async () => {
    await init({ tools: "minimax", frontend: true }, { isTTY: false });
    const skill = join(tmpRoot, SKILL_REL);
    const before = readFileSync(skill, "utf-8");

    await init({ tools: "minimax", frontend: true }, { isTTY: false });

    expect(readFileSync(skill, "utf-8")).toBe(before);
    expect(existsSync(join(tmpRoot, ".mcp.json"))).toBe(false);
  });
});
