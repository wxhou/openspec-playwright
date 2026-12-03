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
  MANAGED_GITIGNORE_PATHS,
  LOCKED_GITIGNORE_PATHS,
  RULE_COPY_GITIGNORE_PATHS,
  skippableManagedPaths,
  readManagedSkips,
  readManagedSkipsSafe,
  GITIGNORE_BLOCK_BEGIN,
  GITIGNORE_BLOCK_END,
  findUncoveredManagedPaths,
  ensureGitignoreEntries,
  removeManagedBlock,
  detectTrackedFiles,
} from "../src/shared/gitignore-managed.js";

let projectRoot: string;

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), "ospw-managed-gitignore-"));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

describe("managed gitignore coverage for the shared .agents skill root", () => {
  it("covers the whole .agents/ tree", () => {
    expect(MANAGED_GITIGNORE_PATHS).toContain(".agents/");
    // Whole-dir ignore supersedes the two per-skill entries: the tool and
    // OpenSpec both write under .agents/skills.
    expect(MANAGED_GITIGNORE_PATHS).not.toContain(".agents/skills/opsx-e2e/");
    expect(MANAGED_GITIGNORE_PATHS).not.toContain(
      ".agents/skills/openspec-e2e/",
    );
    expect(findUncoveredManagedPaths(projectRoot)).toContain(".agents/");
  });

  it("writes the tree into the managed block and reports it covered afterwards", () => {
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(true);
    const block = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(block).toContain("\n.agents/\n");
    expect(findUncoveredManagedPaths(projectRoot)).not.toContain(".agents/");
  });
});

describe("managed gitignore coverage for the DeepSeek Harness root", () => {
  it("covers the whole .dsh/ tree", () => {
    expect(MANAGED_GITIGNORE_PATHS).toContain(".dsh/");
    // Whole-dir ignore supersedes the two per-skill entries, matching .agents/.
    expect(MANAGED_GITIGNORE_PATHS).not.toContain(".dsh/skills/opsx-e2e/");
    expect(MANAGED_GITIGNORE_PATHS).not.toContain(".dsh/skills/openspec-e2e/");
    expect(findUncoveredManagedPaths(projectRoot)).toContain(".dsh/");
  });

  it("writes the tree into the managed block and reports it covered afterwards", () => {
    ensureGitignoreEntries(projectRoot);
    const block = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(block).toContain("\n.dsh/\n");
    expect(findUncoveredManagedPaths(projectRoot)).not.toContain(".dsh/");
  });
});

describe("findUncoveredManagedPaths", () => {
  it("is existence-independent: non-existent paths count as uncovered (review B1)", () => {
    const uncovered = findUncoveredManagedPaths(projectRoot);
    expect(uncovered).toContain("tests/playwright/test-results/"); // not on disk yet
    expect(uncovered).toContain("tests/api/test-results/");
    expect(uncovered).toContain("tests/playwright/credentials.yaml.bak");
    expect(uncovered).toHaveLength(MANAGED_GITIGNORE_PATHS.length);
  });
});

describe("ensureGitignoreEntries", () => {
  it("creates a gitignore containing only the block when none exists (task 3.1)", () => {
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(true);
    expect(result.added).toHaveLength(MANAGED_GITIGNORE_PATHS.length);

    const content = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(content).toContain(GITIGNORE_BLOCK_BEGIN);
    expect(content).toContain("tests/playwright/test-results/");
    expect(content).toContain("tests/api/test-results/");
    expect(content).toContain(GITIGNORE_BLOCK_END);
  });

  it("appends the block after user rules, preserving them byte-for-byte (task 3.1)", () => {
    const user = "# my rules\nnode_modules/\n.env\n";
    writeFileSync(join(projectRoot, ".gitignore"), user);

    ensureGitignoreEntries(projectRoot);

    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after.startsWith(user)).toBe(true);
    expect(after).toContain("# openspec-pw: begin managed block");
    // no stray blank line: block joins directly after the trailing newline
    expect(after.slice(user.length, user.length + 2)).toBe("# ");
  });

  it("does not double the trailing newline (task 3.1 / review O3)", () => {
    const user = "# rules\n"; // already ends with a newline
    writeFileSync(join(projectRoot, ".gitignore"), user);
    ensureGitignoreEntries(projectRoot);
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).not.toContain("# rules\n\n#");
  });

  it("is idempotent when all paths are already covered (task 3.2)", () => {
    ensureGitignoreEntries(projectRoot);
    const before = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(false);
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toBe(before);
  });

  it("wide rules covering the tests trio still let other managed paths in (task 3.4)", () => {
    writeFileSync(join(projectRoot, ".gitignore"), "tests/\n");
    const result = ensureGitignoreEntries(projectRoot);
    // `tests/` covers the trio, the other 15 managed names are still added
    expect(result.added).not.toContain("tests/playwright/test-results/");
    expect(result.added).not.toContain("tests/playwright/credentials.yaml");
    expect(result.added).toContain(".claude/");
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).not.toContain("tests/playwright/credentials.yaml\n");
  });

  it("covers tool-local data, mcp config, and auth credentials (user-decided batch, 2026-09)", () => {
    ensureGitignoreEntries(projectRoot);
    const content = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    for (const p of [".codegraph/", ".playwright-mcp/", ".mcp.json", "playwright/.auth/"]) {
      expect(content).toContain(p);
    }
  });

  it("covers exploration screenshots (user-decided, 2026-10)", () => {
    ensureGitignoreEntries(projectRoot);
    const content = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(content).toContain("tests/playwright/screenshots/");
  });

  it("zero action when user rules cover ALL managed paths (task 3.2)", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      MANAGED_GITIGNORE_PATHS.join("\n") + "\n",
    );
    const before = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(false);
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toBe(before);
  });

  it("repairs a partially-deleted block: adds only missing lines (task 3.3)", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      `${GITIGNORE_BLOCK_BEGIN}\ntests/playwright/test-results/\n${GITIGNORE_BLOCK_END}\n`,
    );
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(true);
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).toContain("tests/playwright/credentials.yaml");
    expect(after).toContain(".claude/");
    // no duplicate block appended
    expect(after.split(GITIGNORE_BLOCK_BEGIN)).toHaveLength(2);
  });

  it("tolerates CRLF .gitignore without duplicating the block (task 3.6 / review S1)", () => {
    const crlf = `${GITIGNORE_BLOCK_BEGIN}\r\ntests/playwright/test-results/\r\n${GITIGNORE_BLOCK_END}\r\n`;
    writeFileSync(join(projectRoot, ".gitignore"), crlf);
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(true); // missing lines are added
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after.split(GITIGNORE_BLOCK_BEGIN)).toHaveLength(2); // still one block
    // no orphan begin/end markers
    expect(after.split(GITIGNORE_BLOCK_END)).toHaveLength(2);
  });

  it("treats orphan markers as no-block and appends a fresh one", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      `${GITIGNORE_BLOCK_BEGIN}\nuser kept line\n`,
    );
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.changed).toBe(true);
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).toContain("user kept line"); // orphan stays
    expect(after.split(GITIGNORE_BLOCK_BEGIN)).toHaveLength(3); // orphan + fresh
  });
});

describe("stale managed entries", () => {
  const block = (...entries: string[]): string =>
    `${GITIGNORE_BLOCK_BEGIN}\n${entries.join("\n")}\n${GITIGNORE_BLOCK_END}\n`;

  it("prunes an entry that a kept directory line already covers", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      block(".agents/", ".agents/skills/opsx-e2e/"),
    );
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.pruned).toEqual([".agents/skills/opsx-e2e/"]);
    // Opt-out removals and stale pruning are reported separately.
    expect(result.removed).not.toContain(".agents/skills/opsx-e2e/");
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).not.toContain(".agents/skills/opsx-e2e/");
    expect(after).toContain("\n.agents/\n");
  });

  it("keeps a broad directory line that only narrow managed paths sit under", () => {
    writeFileSync(join(projectRoot, ".gitignore"), block(".roo/"));
    ensureGitignoreEntries(projectRoot);
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    // `.roo/commands/…` does not cover `.roo/` — coverage is one-way.
    expect(after).toContain("\n.roo/\n");
  });

  it("keeps a stale line whose only cover is opted out", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      block(".agents/skills/opsx-e2e/"),
    );
    const result = ensureGitignoreEntries(projectRoot, {
      skip: [".agents/skills/team-skill/"],
    });
    // `.agents/` cannot enter the block (it would ignore the opted-out path),
    // so the narrow line is the only rule keeping that directory ignored.
    expect(result.pruned).toEqual([]);
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).toContain(".agents/skills/opsx-e2e/");
  });

  it("keeps user lines that no managed path covers", () => {
    writeFileSync(join(projectRoot, ".gitignore"), block("*.log", ".old-tool/"));
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.pruned).toEqual([]);
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).toContain("*.log");
    expect(after).toContain(".old-tool/");
  });

  it("is idempotent after pruning", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      block(".agents/", ".agents/skills/opsx-e2e/"),
    );
    ensureGitignoreEntries(projectRoot);
    const before = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    const second = ensureGitignoreEntries(projectRoot);
    expect(second.changed).toBe(false);
    expect(second.pruned).toEqual([]);
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toBe(before);
  });
});

describe("removeManagedBlock", () => {
  it("removes the block, keeps user lines, deletes empty file (task 3.8)", () => {
    writeFileSync(join(projectRoot, ".gitignore"), "# mine\nnode_modules/\n");
    ensureGitignoreEntries(projectRoot);
    const result = removeManagedBlock(projectRoot);
    expect(result.removed).toBe(true);
    expect(result.fileDeleted).toBe(false);
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toBe(
      "# mine\nnode_modules/\n",
    );
  });

  it("deletes the file when the block was the only content", () => {
    ensureGitignoreEntries(projectRoot);
    const result = removeManagedBlock(projectRoot);
    expect(result.fileDeleted).toBe(true);
    expect(existsSync(join(projectRoot, ".gitignore"))).toBe(false);
  });

  it("is a no-op without a block (idempotent)", () => {
    writeFileSync(join(projectRoot, ".gitignore"), "# mine\n");
    const result = removeManagedBlock(projectRoot);
    expect(result.removed).toBe(false);
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toBe("# mine\n");
  });

  it("removes only the block; blank-line structure outside stays byte-identical (task 3.8 / review F5)", () => {
    const user = "# mine\n\n\n\n\n# tail\n";
    writeFileSync(
      join(projectRoot, ".gitignore"),
      user + GITIGNORE_BLOCK_BEGIN + "\nx\n" + GITIGNORE_BLOCK_END + "\n",
    );
    const result = removeManagedBlock(projectRoot);
    expect(result.removed).toBe(true);
    expect(result.fileDeleted).toBe(false);
    // The user's deliberate blank runs are NOT collapsed — byte-for-byte.
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toBe(user);
  });
});

describe("ensureGitignoreEntries with omitted paths", () => {
  it("never adds an omitted path to a fresh block", () => {
    const result = ensureGitignoreEntries(projectRoot, { omit: ["openspec/"] });
    expect(result.added).not.toContain("openspec/");
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).not.toContain(
      "openspec/",
    );
  });

  it("drops an omitted path from an existing block and does not re-add it", () => {
    ensureGitignoreEntries(projectRoot);
    expect(readFileSync(join(projectRoot, ".gitignore"), "utf-8")).toContain(
      "openspec/",
    );

    const result = ensureGitignoreEntries(projectRoot, { omit: ["openspec/"] });
    expect(result.removed).toEqual(["openspec/"]);
    expect(result.changed).toBe(true);

    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after).not.toContain("openspec/");
    expect(after).toContain(".claude/");
    expect(after.split(GITIGNORE_BLOCK_BEGIN)).toHaveLength(2);
  });

  it("leaves a user rule outside the block untouched", () => {
    const user = "openspec/\n";
    writeFileSync(join(projectRoot, ".gitignore"), user);
    ensureGitignoreEntries(projectRoot, { omit: ["openspec/"] });
    const after = readFileSync(join(projectRoot, ".gitignore"), "utf-8");
    expect(after.startsWith(user)).toBe(true);
  });

  it("reports no removal when the block never had the path", () => {
    const result = ensureGitignoreEntries(projectRoot, { omit: ["openspec/"] });
    expect(result.removed).toEqual([]);
  });
});

describe("detectTrackedFiles (task 3.9)", () => {
  it("returns [] outside a git repo (no .git)", () => {
    expect(detectTrackedFiles(projectRoot)).toEqual([]);
  });

  it("reports tracked managed paths with per-directory aggregation", async () => {
    const { execFileSync } = await import("child_process");
    // Turn the tmp project into a real repo and commit a credential file
    const run = (...args: string[]) =>
      execFileSync("git", ["-C", projectRoot, ...args], { encoding: "utf-8" });
    run("init");
    run("config", "user.email", "t@t");
    run("config", "user.name", "t");
    mkdirSync(join(projectRoot, "tests", "playwright"), { recursive: true });
    writeFileSync(join(projectRoot, "tests", "playwright", "credentials.yaml"), "api: x");
    run("add", "tests/playwright/credentials.yaml");
    run("commit", "-m", "leak", "--no-gpg-sign");

    const tracked = detectTrackedFiles(projectRoot);
    expect(tracked.some((t) => t.startsWith("tests/playwright/credentials.yaml"))).toBe(true);
  });

  it("does not report an omitted path as needing git rm --cached", async () => {
    const { execFileSync } = await import("child_process");
    const run = (...args: string[]) =>
      execFileSync("git", ["-C", projectRoot, ...args], { encoding: "utf-8" });
    run("init");
    run("config", "user.email", "t@t");
    run("config", "user.name", "t");
    mkdirSync(join(projectRoot, "openspec", "specs"), { recursive: true });
    writeFileSync(join(projectRoot, "openspec", "specs", "spec.md"), "# x\n");
    run("add", "openspec/specs/spec.md");
    run("commit", "-m", "specs", "--no-gpg-sign");

    expect(
      detectTrackedFiles(projectRoot).some((t) => t.startsWith("openspec/")),
    ).toBe(true);
    expect(
      detectTrackedFiles(projectRoot, ["openspec/"]).some((t) =>
        t.startsWith("openspec/"),
      ),
    ).toBe(false);
  });
});

describe("readManagedSkipsSafe", () => {
  it("degrades to [] when .gitignore cannot be read", () => {
    // A directory at the path makes readFileSync throw deterministically on
    // every platform (EISDIR), unlike chmod-based read-only tricks.
    mkdirSync(join(projectRoot, ".gitignore"));
    expect(readManagedSkipsSafe(projectRoot)).toEqual([]);
    // The strict variant still surfaces the error to init's advisory branch.
    expect(() => readManagedSkips(projectRoot)).toThrow();
  });
});

describe("init-time opt-outs recorded in the block header", () => {
  const readBlock = () =>
    readFileSync(join(projectRoot, ".gitignore"), "utf-8");

  it("keeps the rule carriers out of the candidate set", () => {
    expect([...LOCKED_GITIGNORE_PATHS]).toEqual([
      "AGENTS.md",
      "CLAUDE.md",
      "CODEBUDDY.md",
      "GEMINI.md",
      "QWEN.md",
      ".github/copilot-instructions.md",
      ".roo/rules/openspec-pw.md",
      ".trae/rules/project_rules.md",
    ]);
    const candidates = skippableManagedPaths();
    for (const locked of LOCKED_GITIGNORE_PATHS) {
      expect(candidates).not.toContain(locked);
    }
    // The exit set is exactly the locked carriers minus the SSOT; a future
    // locked non-rules path must not silently join it.
    expect([...RULE_COPY_GITIGNORE_PATHS]).toEqual(
      LOCKED_GITIGNORE_PATHS.filter((path) => path !== "AGENTS.md"),
    );
    expect(candidates).toContain(".claude/");
    expect(candidates).toContain(".gemini/");
    expect(skippableManagedPaths(["tmp/"])).not.toContain("tmp/");
  });

  it("records the opted-out paths and leaves them out of the block", () => {
    const result = ensureGitignoreEntries(projectRoot, {
      skip: ["tmp/", "tests/playwright/credentials.yaml"],
    });
    expect(result.changed).toBe(true);
    const block = readBlock();
    expect(block).toContain(
      "# openspec-pw: skip=tmp/,tests/playwright/credentials.yaml",
    );
    expect(block).not.toContain("\ntmp/\n");
    expect(block).not.toContain("\ntests/playwright/credentials.yaml\n");
    expect(readManagedSkips(projectRoot)).toEqual([
      "tmp/",
      "tests/playwright/credentials.yaml",
    ]);
  });

  it("is idempotent: a second run with the same opt-outs writes nothing", () => {
    ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] });
    const second = ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] });
    expect(second.changed).toBe(false);
    expect(readBlock().match(/openspec-pw: skip=/g)).toHaveLength(1);
  });

  it("clears the record and re-covers the paths when the opt-out is dropped", () => {
    ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] });
    const result = ensureGitignoreEntries(projectRoot, { skip: [] });
    expect(result.added).toContain("tmp/");
    expect(readBlock()).not.toContain("openspec-pw: skip=");
    expect(readManagedSkips(projectRoot)).toEqual([]);
  });

  it("leaves a recorded opt-out alone when the caller passes no skip at all", () => {
    ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] });
    ensureGitignoreEntries(projectRoot);
    expect(readManagedSkips(projectRoot)).toEqual(["tmp/"]);
    expect(readBlock()).not.toContain("\ntmp/\n");
  });

  it("keeps a CRLF skip line byte-identical instead of rewriting it every run", () => {
    writeFileSync(
      join(projectRoot, ".gitignore"),
      [
        GITIGNORE_BLOCK_BEGIN,
        "# openspec-pw: skip=tmp/",
        GITIGNORE_BLOCK_END,
      ].join("\r\n") + "\r\n",
    );
    expect(
      ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] }).changed,
    ).toBe(true);
    expect(readBlock()).toContain("# openspec-pw: skip=tmp/\r\n");
    expect(
      ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] }).changed,
    ).toBe(false);
  });

  it("does not let a pipeline omit rewrite the recorded choice", () => {
    ensureGitignoreEntries(projectRoot, { skip: ["openspec/", "tmp/"] });
    ensureGitignoreEntries(projectRoot, {
      omit: ["openspec/"],
      skip: readManagedSkips(projectRoot),
    });
    expect(readManagedSkips(projectRoot)).toEqual(["openspec/", "tmp/"]);
    expect(readBlock()).not.toContain("\nopenspec/\n");
  });

  it("does not record a pipeline-only omit", () => {
    ensureGitignoreEntries(projectRoot, { omit: ["openspec/"] });
    expect(readBlock()).not.toContain("openspec-pw: skip=");
    expect(readBlock()).not.toContain("\nopenspec/\n");
  });

  it("update's read → ensure composition keeps a recorded opt-out", () => {
    ensureGitignoreEntries(projectRoot, { skip: ["tmp/"] });
    ensureGitignoreEntries(projectRoot, {
      skip: readManagedSkips(projectRoot),
    });
    expect(readBlock()).not.toContain("\ntmp/\n");
    expect(readManagedSkips(projectRoot)).toEqual(["tmp/"]);
  });
});

describe("a recorded opt-out inside a managed directory", () => {
  const readBlock = () =>
    readFileSync(join(projectRoot, ".gitignore"), "utf-8");

  it("keeps the whole directory out of the block", () => {
    // The opt-out predates the directory-wide entries: ignoring `.agents/`
    // would ignore the file the user chose to commit.
    const result = ensureGitignoreEntries(projectRoot, {
      skip: [".agents/skills/openspec-e2e/"],
    });
    expect(result.added).not.toContain(".agents/");
    expect(readBlock()).not.toContain("\n.agents/\n");
    expect(findUncoveredManagedPaths(projectRoot, [".agents/skills/openspec-e2e/"])).not.toContain(
      ".agents/",
    );
  });

  it("drops an already-written directory line once the opt-out appears", () => {
    ensureGitignoreEntries(projectRoot);
    expect(readBlock()).toContain("\n.agents/\n");
    const result = ensureGitignoreEntries(projectRoot, {
      skip: [".agents/skills/openspec-e2e/"],
    });
    expect(result.removed).toContain(".agents/");
    expect(readBlock()).not.toContain("\n.agents/\n");
  });

  it("does not offer the directory as a keep-ignoring candidate", () => {
    expect(
      skippableManagedPaths([], [".agents/skills/openspec-e2e/"]),
    ).not.toContain(".agents/");
    // An exactly recorded opt-out stays a candidate — the prompt is where
    // the user re-checks it.
    expect(skippableManagedPaths([], ["tmp/"])).toContain("tmp/");
    // A sibling file is not covered by a file opt-out.
    expect(
      skippableManagedPaths(["tests/playwright/credentials.yaml"]),
    ).toContain("tests/playwright/credentials.yaml.bak");
  });
});

describe("managed gitignore coverage for OpenCode JSONC config", () => {
  it("manages opencode.json and opencode.jsonc with the same standing", () => {
    expect(MANAGED_GITIGNORE_PATHS).toContain("opencode.json");
    expect(MANAGED_GITIGNORE_PATHS).toContain("opencode.jsonc");
    expect(MANAGED_GITIGNORE_PATHS.length).toBe(41);
    // Editor territories are ignored whole; Roo/Trae keep single-file entries
    // because their rule copies must stay committable under --no-rule-files.
    expect(MANAGED_GITIGNORE_PATHS).toEqual(
      expect.arrayContaining([
        ".agents/",
        ".dsh/",
        ".gemini/",
        ".qwen/",
        ".kimi-code/",
        ".github/prompts/",
        ".roo/commands/openspec-e2e.md",
        ".trae/commands/openspec-e2e.md",
      ]),
    );
    const result = ensureGitignoreEntries(projectRoot);
    expect(result.added).toEqual(
      expect.arrayContaining(["opencode.json", "opencode.jsonc"]),
    );
  });

  it("keeps opencode.jsonc skippable (not locked)", () => {
    expect(skippableManagedPaths()).toContain("opencode.jsonc");
  });
});
