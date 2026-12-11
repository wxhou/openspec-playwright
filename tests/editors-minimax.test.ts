import { describe, it, expect, beforeEach, afterEach } from "vitest";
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
import {
  buildCommandMeta,
  detectAdapters,
  enumerateAdapterArtifacts,
  formatMinimaxSkill,
  getMinimaxSkillPath,
  hasMinimax,
  hasMinimaxProjectSignal,
  hasCommandArtifacts,
  installCommand,
  minimaxAdapter,
  removeAdapterCommandArtifacts,
  slashCommandForAdapter,
} from "../src/commands/editors.js";

// Shared temp-dir lifecycle for filesystem-touching tests below.
let tmpRoot: string;
beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "openspec-pw-minimax-"));
});
afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

// ─── MiniMax Code adapter ───────────────────────────────────────────────

describe("minimaxAdapter", () => {
  it("has correct metadata", () => {
    expect(minimaxAdapter.id).toBe("minimax");
    expect(minimaxAdapter.label).toBe("minimax");
    expect(minimaxAdapter.displayName).toBe("MiniMax Code");
    expect(slashCommandForAdapter(minimaxAdapter)).toBe("/opsx-e2e");
  });

  it("command path is .agents/skills/opsx/<id>/SKILL.md", () => {
    expect(getMinimaxSkillPath("e2e")).toBe(
      join(".agents", "skills", "opsx-e2e", "SKILL.md"),
    );
  });

  it("uses AGENTS.md as the project rules file — no wrapper", () => {
    expect(minimaxAdapter.projectRulesPath(tmpRoot)).toBe(
      join(tmpRoot, "AGENTS.md"),
    );
  });

  it("declares the project-root .mcp.json as its MCP config file", () => {
    expect(minimaxAdapter.mcpConfigPath!(tmpRoot)).toBe(
      join(tmpRoot, ".mcp.json"),
    );
  });
});

// ─── Skill artifact ─────────────────────────────────────────────────────

describe("formatMinimaxSkill", () => {
  const meta = buildCommandMeta(
    "Run /opsx:e2e for the change.\nSee /opsx:propose for planning.",
  );

  it("emits name and description frontmatter", () => {
    const out = formatMinimaxSkill(meta);
    expect(out.startsWith("---\n")).toBe(true);
    expect(out).toContain("name: opsx-e2e");
    expect(out).toContain(
      "description: Run Playwright E2E verification for an OpenSpec change",
    );
  });

  it("frontmatter name matches the containing directory name", () => {
    const out = formatMinimaxSkill(meta);
    const name = /^name:\s*(.+)$/m.exec(out)?.[1]?.trim();
    expect(name).toBe("opsx-e2e");
    expect(getMinimaxSkillPath("e2e")).toContain(
      join("opsx-e2e", "SKILL.md"),
    );
  });

  it("emits no argument-hint and no disable-model-invocation field", () => {
    const out = formatMinimaxSkill(meta);
    expect(out).not.toContain("argument-hint");
    expect(out).not.toContain("disable-model-invocation");
  });

  it("rewrites /opsx: references to /opsx-", () => {
    const out = formatMinimaxSkill(meta);
    expect(out).not.toContain("/opsx:");
    expect(out).toContain("/opsx-e2e");
    expect(out).toContain("/opsx-propose");
  });

  it("installs to .agents/skills/opsx-e2e/SKILL.md", () => {
    installCommand(minimaxAdapter, meta, tmpRoot);
    const dest = join(tmpRoot, ".agents", "skills", "opsx-e2e", "SKILL.md");
    expect(existsSync(dest)).toBe(true);
    expect(readFileSync(dest, "utf-8")).toContain("name: opsx-e2e");
    // Shared with Codex: installation succeeds, but confers no
    // write authorization.
    expect(hasCommandArtifacts(tmpRoot, minimaxAdapter)).toBe(false);
  });
});

// ─── Detection ──────────────────────────────────────────────────────────

describe("minimax detection", () => {
  it("detects the project .minimax/ marker dir", () => {
    expect(hasMinimax(tmpRoot, "/nonexistent-home")).toBe(false);
    mkdirSync(join(tmpRoot, ".minimax"));
    expect(hasMinimax(tmpRoot, "/nonexistent-home")).toBe(true);
    expect(minimaxAdapter.detect(tmpRoot, "/nonexistent-home")).toBe(true);
    expect(minimaxAdapter.projectSignal(tmpRoot)).toBe(true);
  });

  it("detects the global CLI install root", () => {
    const home = mkdtempSync(join(tmpdir(), "openspec-pw-home-"));
    try {
      mkdirSync(join(home, ".minimax-code"));
      expect(hasMinimax(tmpRoot, home)).toBe(true);
      expect(minimaxAdapter.detect(tmpRoot, home)).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("the global signal alone never satisfies the project-level signal", () => {
    const home = mkdtempSync(join(tmpdir(), "openspec-pw-home-"));
    try {
      mkdirSync(join(home, ".minimax-code"));
      expect(hasMinimax(tmpRoot, home)).toBe(true);
      expect(hasMinimaxProjectSignal(tmpRoot)).toBe(false);
      expect(minimaxAdapter.projectSignal(tmpRoot)).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("detects the installed skill artifact with no marker dir", () => {
    expect(hasMinimax(tmpRoot, "/nonexistent-home")).toBe(false);
    installCommand(minimaxAdapter, buildCommandMeta("body"), tmpRoot);
    expect(hasMinimax(tmpRoot, "/nonexistent-home")).toBe(true);
    expect(hasMinimaxProjectSignal(tmpRoot)).toBe(true);
  });

  it("detects a skill for any command id, not just today's", () => {
    // A second command lands in its own opsx-<id> skill dir — the detection
    // must not need a second rule for it.
    const dir = join(tmpRoot, ".agents", "skills", "opsx-verify");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: opsx-verify\n---\n");
    expect(hasMinimax(tmpRoot, "/nonexistent-home")).toBe(true);
    expect(hasMinimaxProjectSignal(tmpRoot)).toBe(true);
  });

  it("ignores skills outside the tool's opsx- namespace", () => {
    const dir = join(tmpRoot, ".agents", "skills", "my-own-skill");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: my-own-skill\n---\n");
    expect(hasMinimax(tmpRoot, "/nonexistent-home")).toBe(false);
    expect(hasMinimaxProjectSignal(tmpRoot)).toBe(false);
  });

  it("a project holding only the skill artifact appears in detectAdapters", () => {
    installCommand(minimaxAdapter, buildCommandMeta("body"), tmpRoot);
    const ids = detectAdapters(tmpRoot, "/nonexistent-home").map((a) => a.id);
    expect(ids).toContain("minimax");
  });

  it("never creates a .minimax/ directory itself", () => {
    hasMinimax(tmpRoot, "/nonexistent-home");
    expect(existsSync(join(tmpRoot, ".minimax"))).toBe(false);
  });
});

// ─── MCP (project-root .mcp.json) ───────────────────────────────────────

describe("minimaxAdapter MCP detection", () => {
  const mcpJson = () => join(tmpRoot, ".mcp.json");

  it("isMcpInstalled returns false when .mcp.json is missing", () => {
    expect(minimaxAdapter.isMcpInstalled(tmpRoot, "playwright")).toBe(false);
  });

  it("detects a user-configured entry at the project root", () => {
    writeFileSync(
      mcpJson(),
      JSON.stringify({
        mcpServers: {
          "playwright": {
            type: "stdio",
            command: "npx",
            args: ["playwright"],
          },
        },
      }),
    );
    expect(minimaxAdapter.isMcpInstalled(tmpRoot, "playwright")).toBe(true);
    expect(minimaxAdapter.mcpConfigPath?.(tmpRoot)).toBe(mcpJson());
  });

  it("ignores unrelated user servers", () => {
    writeFileSync(
      mcpJson(),
      JSON.stringify({
        mcpServers: { "user-server": { command: "uvx", args: ["foo"] } },
      }),
    );
    expect(minimaxAdapter.isMcpInstalled(tmpRoot, "playwright")).toBe(false);
  });
});

// ─── Removal stays surgical under the shared .agents/ root ──────────────

describe("minimax artifact removal", () => {
  it("removes only .agents/skills/opsx-e2e/ and keeps sibling skills", () => {
    installCommand(minimaxAdapter, buildCommandMeta("body"), tmpRoot);
    const sibling = join(tmpRoot, ".agents", "skills", "other-skill", "SKILL.md");
    mkdirSync(join(tmpRoot, ".agents", "skills", "other-skill"), {
      recursive: true,
    });
    writeFileSync(sibling, "# other skill\n");

    removeAdapterCommandArtifacts(minimaxAdapter, tmpRoot);

    expect(existsSync(join(tmpRoot, ".agents", "skills", "opsx-e2e"))).toBe(false);
    expect(existsSync(sibling)).toBe(true);
    expect(existsSync(join(tmpRoot, ".agents", "skills"))).toBe(true);
  });

  it("removes the empty .agents/ tree when nothing else lives there", () => {
    installCommand(minimaxAdapter, buildCommandMeta("body"), tmpRoot);
    removeAdapterCommandArtifacts(minimaxAdapter, tmpRoot);
    expect(existsSync(join(tmpRoot, ".agents"))).toBe(false);
  });
});

// ─── User-owned MCP config ─────────────────────────────────────────────

describe("MCP config is user-owned", () => {
  it("leaves a project .mcp.json untouched during artifact enumeration", () => {
    const mcpPath = join(tmpRoot, ".mcp.json");
    const original = JSON.stringify(
      { mcpServers: { "playwright": { type: "stdio", command: "npx" } } },
      null,
      2,
    );
    writeFileSync(mcpPath, original);

    const inv = enumerateAdapterArtifacts(minimaxAdapter, tmpRoot);
    expect(inv.commandPaths).toEqual([]);
    expect(readFileSync(mcpPath, "utf-8")).toBe(original);
    expect(minimaxAdapter.isMcpInstalled(tmpRoot, "playwright")).toBe(true);
  });
});
