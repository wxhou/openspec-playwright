import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock-heavy harness for syncEmployeeStandards + update()'s early return.
// The sibling update.test.ts uses REAL os.tmpdir() fixtures — vi.mock is
// hoisted file-wide, so these cases live in their own file.
//
// update.ts imports fs from plain "fs" and the command wrapper from
// "../shared/exec.js" — both factories must list every named import the
// module graph pulls from them.
vi.mock("fs", () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  rmSync: vi.fn(),
  readdirSync: vi.fn(),
  statSync: vi.fn(),
  lstatSync: vi.fn(),
}));
vi.mock("../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  execFileSync: vi.fn(),
  spawnSync: vi.fn(),
}));
vi.mock("node:module", () => ({
  createRequire: vi.fn(() => ({ resolve: vi.fn() })),
}));
// installOpenSpecBlock / installClaudeWrapper are the side effects under
// assertion; everything else from editors.js stays real.
vi.mock("../src/commands/editors.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/commands/editors.js")>();
  return {
    ...actual,
    installOpenSpecBlock: vi.fn(),
    installClaudeWrapper: vi.fn(),
    installProjectRules: vi.fn(),
  };
});

import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  lstatSync,
} from "fs";
import { execFileAsync } from "../src/shared/exec.js";
import { join } from "path";
import { update, syncEmployeeStandards } from "../src/commands/update.js";
import {
  installOpenSpecBlock,
  installClaudeWrapper,
} from "../src/commands/editors.js";
import { OPENSPEC_START, OPENSPEC_END } from "../src/shared/drift.js";

const existsSyncMock = vi.mocked(existsSync);
const readFileSyncMock = vi.mocked(readFileSync);
const readdirSyncMock = vi.mocked(readdirSync);
const lstatSyncMock = vi.mocked(lstatSync);
const execFileMock = vi.mocked(execFileAsync);
const installOpenSpecBlockMock = vi.mocked(installOpenSpecBlock);
const installClaudeWrapperMock = vi.mocked(installClaudeWrapper);

const STANDARDS = "employee-grade standards body v1";
const ML_STANDARDS =
  "employee-grade standards body ml\n\n## 1. 评测完整性\n\nML-only rules";
const EN_STANDARDS = ["0", "1", "2", "3", "4", "5", "6", "7"]
  .map((n) => `## ${n}. Section ${n}`)
  .join("\n\n");

describe("update() early return", () => {
  const root = "/tmp/fake-update-project";
  let cwdSpy: ReturnType<typeof vi.spyOn>;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    existsSyncMock.mockReturnValue(false);
    // Editor detection walks directories; the mocked fs has none.
    readdirSyncMock.mockReturnValue([]);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
  });

  function logText(): string {
    return logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
  }

  it("exits with a hint when no command artifact and no openspec dir exist", async () => {
    await update({});

    expect(logText()).toContain("not initialized");
    expect(logText()).toContain("openspec-pw init");
    // No CLI update attempted after the early return
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("prints only the init hint when openspec/ exists but openspec-pw was never initialized", async () => {
    existsSyncMock.mockImplementation((p: unknown) => String(p).endsWith("openspec"));
    await update({ cli: false, skill: false, mcp: false });

    expect(logText()).toContain("not initialized");
    // No project writes: neither templates nor the checklist path ran.
    expect(logText()).not.toContain("Commands & templates");
    expect(logText()).not.toContain("Generated:");
    expect(logText()).not.toContain("Update complete!");
  });

  it("still updates when a rules block proves a past init", async () => {
    existsSyncMock.mockImplementation((p: unknown) => {
      const s = String(p);
      return s.endsWith("openspec") || s.endsWith("AGENTS.md");
    });
    readFileSyncMock.mockImplementation((p: unknown) => {
      if (String(p).endsWith("AGENTS.md")) {
        return "<!-- OPENSPEC-PW:START -->\n# Standards\n<!-- OPENSPEC-PW:END -->\n";
      }
      return "checklist template body";
    });
    await update({ cli: false, skill: false, mcp: false });

    expect(logText()).not.toContain("not initialized");
    // Positive proof the gate let the run through.
    expect(logText()).toContain("Generated:");
  });
});

describe("syncEmployeeStandards", () => {
  const tmpDir = "/tmp/fake-update-tmp";
  const root = "/tmp/fake-update-project";
  const standardsSrc = join(tmpDir, "standards", "employee-standards.md");
  const agentsPath = join(root, "AGENTS.md");
  const claudePath = join(root, "CLAUDE.md");

  let logSpy: ReturnType<typeof vi.spyOn>;
  let existingPaths: Set<string>;
  let contentsByPath: Map<string, string>;
  let symlinks: Map<string, boolean>;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    // The exec mock makes the OS probe unavailable; pin LANG so the env
    // fallback is deterministic and these cases stay machine-independent.
    for (const key of ["LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"]) {
      delete process.env[key];
    }
    process.env.LANG = "zh_CN.UTF-8";

    existingPaths = new Set([standardsSrc]);
    contentsByPath = new Map([[standardsSrc, STANDARDS]]);
    symlinks = new Map();

    existsSyncMock.mockImplementation((p) => existingPaths.has(String(p)));
    readFileSyncMock.mockImplementation(
      ((p: string) => contentsByPath.get(String(p)) ?? "") as unknown as typeof readFileSync,
    );
    lstatSyncMock.mockImplementation(
      ((p: string) => ({
        isSymbolicLink: () => symlinks.get(String(p)) ?? false,
      })) as unknown as typeof lstatSync,
    );
  });

  afterEach(() => {
    logSpy.mockRestore();
    process.env = { ...savedEnv };
  });

  function logText(): string {
    return logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
  }

  function agentsInSync(): void {
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `preamble\n${OPENSPEC_START}\n${STANDARDS}\n${OPENSPEC_END}\n`,
    );
  }

  it("returns silently when the bundled standards template is missing", () => {
    existingPaths.clear();

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toBe("");
    expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
  });

  it("rewrites a stale §6 block with the slimmed text via the replace branch", () => {
    // Pre-release verification for standards-section6-slim: a project whose
    // marker block still holds the OLD §6 wording gets the NEW slimmed §6
    // (cannot use a fixture + `update` here — fetchLatestBundle pulls the
    // latest PUBLISHED package from npm, not local dist).
    const NEW_STANDARDS =
      "employee-grade standards body v2\n\n## 6. 测试与验证策略\n\n分层反馈：单测随手跑（秒级）；验收测试提交前实跑即可（分钟级）";
    const OLD_BLOCK =
      "employee-grade standards body v1\n\n## 6. 测试与验证策略\n\n分层反馈预期：单测改完随手跑（秒级量级）；验收测试提交前实跑";
    existingPaths.add(agentsPath);
    contentsByPath.set(standardsSrc, NEW_STANDARDS);
    contentsByPath.set(
      agentsPath,
      `preamble\n${OPENSPEC_START}\n${OLD_BLOCK}\n${OPENSPEC_END}\n`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(installOpenSpecBlockMock).toHaveBeenCalledTimes(1);
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      expect.stringContaining("分层反馈：单测随手跑"),
      expect.anything(),
    );
    const written = String(installOpenSpecBlockMock.mock.calls[0][1]);
    expect(written).not.toContain("分层反馈预期");
  });

  it("warns loudly when AGENTS.md has no marker at all and pw artifacts exist (accident shape)", () => {
    existingPaths.add(agentsPath);
    contentsByPath.set(agentsPath, "user-authored rules without markers\n");

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain("⚠ AGENTS.md has no OPENSPEC-PW block");
    expect(logText()).toContain("openspec update` legacy cleanup");
    expect(logText()).toContain('Restore: run "openspec-pw init"');
    expect(logText()).toContain("openspec-pw remove");
    expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
    expect(installClaudeWrapperMock).not.toHaveBeenCalled();
  });

  it("keeps the gray hint for projects without pw artifacts (pure official project)", () => {
    existingPaths.add(agentsPath);
    contentsByPath.set(agentsPath, "user-authored rules without markers\n");

    syncEmployeeStandards(tmpDir, root, false, false);

    expect(logText()).toContain("has no OPENSPEC block");
    expect(logText()).not.toContain("⚠ AGENTS.md has no OPENSPEC-PW block");
    expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
  });

  it("a surviving legacy block (signature mismatch) stays a gray info line, not migrated", () => {
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `preamble\n<!-- OPENSPEC:START -->\nofficial legacy guidance\n<!-- OPENSPEC:END -->\n`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain("has no OPENSPEC block");
    expect(logText()).not.toContain("⚠ AGENTS.md has no OPENSPEC-PW block");
    expect(readFileSyncMock).not.toHaveBeenCalledWith("migrated"); // no write attempted
  });

  it("migrates a surviving legacy block first, then drift-refreshes it (no warning)", () => {
    // writeFileSync mock must feed contentsByPath so the post-migration drift
    // check reads the migrated file — this asserts the migrate→drift chain.
    vi.mocked(writeFileSync).mockImplementation((p, c) => {
      contentsByPath.set(String(p), String(c));
      existingPaths.add(String(p));
    });
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `preamble\n<!-- OPENSPEC:START -->\n# AI Coding Assistant Employee-Grade Standards\n\noutdated v0.3.76 body\n<!-- OPENSPEC:END -->\n`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain("migrated markers to OPENSPEC-PW");
    expect(logText()).not.toContain("⚠ AGENTS.md has no OPENSPEC-PW block");
    // Migration ran before any marker judgment; the stale migrated block is
    // then refreshed by the regular drift path.
    expect(installOpenSpecBlockMock).toHaveBeenCalledTimes(1);
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(root, STANDARDS, expect.anything());
  });

  it("migrates a legacy CLAUDE.md wrapper before the bare-import check could misjudge it", () => {
    // Ordering is load-bearing: a legacy wrapper contains a bare @AGENTS.md
    // line; if the bare-import check ran before migration, it would
    // false-match and skip the wrapper — the migration must go first.
    vi.mocked(writeFileSync).mockImplementation((p, c) => {
      contentsByPath.set(String(p), String(c));
      existingPaths.add(String(p));
    });
    agentsInSync();
    existingPaths.add(claudePath);
    contentsByPath.set(
      claudePath,
      `# proj\n\n<!-- OPENSPEC:START -->\n\n## CodeGraph 优先\n\n旧版 wrapper\n\n@AGENTS.md\n\n<!-- OPENSPEC:END -->\n`,
    );

    syncEmployeeStandards(tmpDir, root, true, true);

    expect(logText()).toContain("CLAUDE.md: migrated markers to OPENSPEC-PW");
    // The bare-import branch must not short-circuit before migration — it
    // would leave the legacy wrapper unrefreshed. Migration runs first, then
    // the regular drift path refreshes the wrapper to the current template.
    expect(installClaudeWrapperMock).toHaveBeenCalledTimes(1);
  });

  it("a legacy FULL-standards CLAUDE.md (April-2026 shape) migrates and is replaced, not appended next to", () => {
    vi.mocked(writeFileSync).mockImplementation((p, c) => {
      contentsByPath.set(String(p), String(c));
      existingPaths.add(String(p));
    });
    agentsInSync();
    existingPaths.add(claudePath);
    contentsByPath.set(
      claudePath,
      `# proj\n\n<!-- OPENSPEC:START -->\n\n# AI Coding Assistant Employee-Grade Standards\n\nfull standards body\n\n<!-- OPENSPEC:END -->\n`,
    );

    syncEmployeeStandards(tmpDir, root, true, true);

    // Migrated (signature = full-standards heading), then the regular drift
    // path REPLACES the block with the wrapper — no append, no bare-import
    // misjudgment, no permanent duplicate.
    expect(logText()).toContain("CLAUDE.md: migrated markers to OPENSPEC-PW");
    expect(installClaudeWrapperMock).toHaveBeenCalledTimes(1);
  });

  it("skips AGENTS.md write-back when the file is missing — regardless of detected editors", () => {
    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain("AGENTS.md not found");
    expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
    expect(installClaudeWrapperMock).not.toHaveBeenCalled();
  });

  it("points at the editor selection when no editor is configured", () => {
    syncEmployeeStandards(tmpDir, root, false, false);

    expect(logText()).toContain("openspec-pw init --tools <id>");
    expect(logText()).not.toContain('run "openspec-pw init" to install employee standards');
  });

  it("keeps the plain init hint when an editor is configured", () => {
    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain('run "openspec-pw init" to install employee standards');
    expect(logText()).not.toContain("--tools <id>");
  });

  it("rewrites the AGENTS.md block when the tool-owned block is stale", () => {
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\noutdated standards body\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain("OPENSPEC block differs");
    expect(installOpenSpecBlockMock).toHaveBeenCalledTimes(1);
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      STANDARDS,
      expect.anything(),
    );
  });

  it("short-circuits when AGENTS.md is already in sync", () => {
    agentsInSync();

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(logText()).toContain("already in sync");
    expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
  });

  it("treats a symlinked CLAUDE.md as drift-tracked via AGENTS.md", () => {
    agentsInSync();
    existingPaths.add(claudePath);
    symlinks.set(claudePath, true);

    syncEmployeeStandards(tmpDir, root, true, true);

    expect(logText()).toContain("drift tracked via AGENTS.md");
    expect(logText()).toContain("already in sync");
    expect(installClaudeWrapperMock).not.toHaveBeenCalled();
  });

  it("leaves a bare @AGENTS.md import in CLAUDE.md untouched without rewriting", () => {
    agentsInSync();
    existingPaths.add(claudePath);
    contentsByPath.set(claudePath, "my project notes\n@AGENTS.md\nmore notes\n");

    syncEmployeeStandards(tmpDir, root, true, true);

    expect(installClaudeWrapperMock).not.toHaveBeenCalled();
  });

  it("gates the CLAUDE.md wrapper on claude command-artifact authorization", () => {
    agentsInSync();
    // CLAUDE.md missing + claude NOT authorized → wrapper is not created
    syncEmployeeStandards(tmpDir, root, false, true);
    expect(installClaudeWrapperMock).not.toHaveBeenCalled();

    // claude authorized + wrapper missing → installed
    syncEmployeeStandards(tmpDir, root, true, true);
    expect(installClaudeWrapperMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the installed Chinese standards when no --lang is passed", () => {
    const enSrc = join(tmpDir, "standards", "employee-standards.en.md");
    existingPaths.add(enSrc);
    contentsByPath.set(enSrc, EN_STANDARDS);
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\n中文正文\n这份代码库是你的\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      STANDARDS,
      expect.anything(),
    );
  });

  it("switches an installed Chinese block to English when --lang en is passed", () => {
    const enSrc = join(tmpDir, "standards", "employee-standards.en.md");
    existingPaths.add(enSrc);
    contentsByPath.set(enSrc, EN_STANDARDS);
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\n中文正文\n这份代码库是你的\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true, false, "en");

    expect(logText()).toContain("switched to English");
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      EN_STANDARDS,
      expect.anything(),
    );
  });

  it("applies --lang to a block without a language anchor instead of claiming no effect", () => {
    const enSrc = join(tmpDir, "standards", "employee-standards.en.md");
    existingPaths.add(enSrc);
    contentsByPath.set(enSrc, EN_STANDARDS);
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\ncustom body without anchors\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true, false, "en");

    expect(logText()).not.toContain("--lang has no effect");
    expect(logText()).toContain("switched to English");
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      EN_STANDARDS,
      expect.anything(),
    );
  });

  it("reports --lang as ineffective when no standards block is installed", () => {
    const enSrc = join(tmpDir, "standards", "employee-standards.en.md");
    existingPaths.add(enSrc);
    contentsByPath.set(enSrc, EN_STANDARDS);

    syncEmployeeStandards(tmpDir, root, false, true, false, "en");

    expect(logText()).toContain("--lang has no effect");
    expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
  });

  it("switches an installed general block to ML when --standards ml is passed", () => {
    const mlSrc = join(tmpDir, "standards", "employee-standards.ml.md");
    existingPaths.add(mlSrc);
    contentsByPath.set(mlSrc, ML_STANDARDS);
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\n中文正文\n这份代码库是你的\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true, false, undefined, "ml");

    expect(logText()).toContain("switched to ML");
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      ML_STANDARDS,
      expect.anything(),
    );
  });

  it("keeps an installed ML block on a flagless update", () => {
    const mlSrc = join(tmpDir, "standards", "employee-standards.ml.md");
    existingPaths.add(mlSrc);
    contentsByPath.set(mlSrc, ML_STANDARDS);
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\n## 1. 评测完整性\n旧版正文\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      ML_STANDARDS,
      expect.anything(),
    );
  });

  it("switches an installed ML block back to general when asked", () => {
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\n## 1. 评测完整性\n旧版正文\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true, false, undefined, "general");

    expect(logText()).toContain("switched to general");
    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      STANDARDS,
      expect.anything(),
    );
  });

  it("reads the legacy root layout when the fetched bundle predates standards/", () => {
    const legacySrc = join(tmpDir, "employee-standards.md");
    existingPaths.clear();
    existingPaths.add(legacySrc);
    contentsByPath.set(legacySrc, STANDARDS);
    existingPaths.add(agentsPath);
    contentsByPath.set(
      agentsPath,
      `${OPENSPEC_START}\n这份代码库是你的\n${OPENSPEC_END}`,
    );

    syncEmployeeStandards(tmpDir, root, false, true);

    expect(installOpenSpecBlockMock).toHaveBeenCalledWith(
      root,
      STANDARDS,
      expect.anything(),
    );
  });

  it("fails visibly when the requested language file is missing", () => {
    const previousExitCode = process.exitCode;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      syncEmployeeStandards(tmpDir, root, false, true, false, "en");

      const errorText = errorSpy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(errorText).toContain("employee-standards.en.md");
      expect(process.exitCode).toBe(1);
      expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
    } finally {
      process.exitCode = previousExitCode;
      errorSpy.mockRestore();
    }
  });

  it("fails visibly when the English SSOT is missing a required section", () => {
    const previousExitCode = process.exitCode;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const enSrc = join(tmpDir, "standards", "employee-standards.en.md");
      existingPaths.add(enSrc);
      contentsByPath.set(
        enSrc,
        EN_STANDARDS.replace("## 5. Section 5\n\n", ""),
      );

      syncEmployeeStandards(tmpDir, root, false, true, false, "en");

      const errorText = errorSpy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(errorText).toContain("missing §5");
      expect(process.exitCode).toBe(1);
      expect(installOpenSpecBlockMock).not.toHaveBeenCalled();
    } finally {
      process.exitCode = previousExitCode;
      errorSpy.mockRestore();
    }
  });
});