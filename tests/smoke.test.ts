import { describe, it, expect } from "vitest";
import { execSync } from "child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

const ROOT = join(__dirname, "..");
const distDir = join(ROOT, "dist");

// Skip all tests in this file if dist/ hasn't been built yet
const distExists = existsSync(distDir);

// ─── Dist smoke tests ─────────────────────────────────────────────────────────
// These tests verify the compiled output exists and is valid.
// If `npm run build` produces broken output, these tests will fail.
//
// Prerequisites: run `npm run build` first (or use `npm run test:smoke` which does both)
// Run with: npm run test:smoke

// ─── Build output exists ─────────────────────────────────────────────────────

(distExists ? describe : describe.skip)("dist output exists", () => {
  const srcDir = join(ROOT, "src");

  it("dist directory is generated", () => {
    expect(existsSync(distDir)).toBe(true);
  });

  it("compiles all source files to dist", () => {
    const srcFiles = countFiles(join(srcDir, "commands"), ".ts");
    const distFiles = countFiles(distDir, ".js");
    expect(distFiles).toBeGreaterThanOrEqual(srcFiles);
  });

  it("produces .js files alongside .d.ts declaration files", () => {
    const jsFiles = readdirSync(distDir, { recursive: true }).filter((f) =>
      String(f).endsWith(".js"),
    );
    const dtsFiles = readdirSync(distDir, { recursive: true }).filter((f) =>
      String(f).endsWith(".d.ts"),
    );
    // At minimum, commands/ should produce both
    expect(jsFiles.length).toBeGreaterThan(0);
    expect(dtsFiles.length).toBeGreaterThan(0);
  });

  it("bin/openspec-pw.js wrapper exists", () => {
    expect(existsSync(join(ROOT, "bin", "openspec-pw.js"))).toBe(true);
  });
  it("no stray shell wrapper remains", () => {
    expect(existsSync(join(ROOT, "bin", "openspec-pw"))).toBe(false);
  });
});

// ─── Dist modules are importable ─────────────────────────────────────────────

(distExists ? describe : describe.skip)("dist modules are valid", () => {
  it("compiled commands export expected functions", async () => {
    const { init } = await import("../dist/commands/init.js");
    const { doctor } = await import("../dist/commands/doctor.js");
    const { coverage } = await import("../dist/commands/coverage.js");
    const { flake } = await import("../dist/commands/flake.js");
    const { removeInProject } = await import("../dist/commands/remove.js");
    const { update } = await import("../dist/commands/update.js");
    const {
      hasClaudeCode,
      claudeAdapter,
      opencodeAdapter,
      clineAdapter,
      cursorAdapter,
      installCommand,
      buildCommandMeta,
      escapeYamlValue,
    } = await import("../dist/commands/editors.js");

    expect(typeof init).toBe("function");
    expect(typeof doctor).toBe("function");
    expect(typeof coverage).toBe("function");
    expect(typeof flake).toBe("function");
    expect(typeof removeInProject).toBe("function");
    expect(typeof update).toBe("function");
    expect(typeof hasClaudeCode).toBe("function");
    expect(typeof claudeAdapter).toBe("object");
    expect(typeof opencodeAdapter).toBe("object");
    expect(typeof clineAdapter).toBe("object");
    expect(typeof cursorAdapter).toBe("object");
    expect(typeof installCommand).toBe("function");
    expect(typeof buildCommandMeta).toBe("function");
    expect(typeof escapeYamlValue).toBe("function");
  });

  it("installCommand writes the command file for each adapter", async () => {
    const {
      claudeAdapter,
      opencodeAdapter,
      clineAdapter,
      cursorAdapter,
      installCommand,
      buildCommandMeta,
    } = await import("../dist/commands/editors.js");
    const tmpDir = mkdtempSync(join(tmpdir(), "openspec-pw-smoke-"));
    try {
      installCommand(claudeAdapter, buildCommandMeta("hello"), tmpDir);
      installCommand(opencodeAdapter, buildCommandMeta("hello"), tmpDir);
      installCommand(clineAdapter, buildCommandMeta("hello"), tmpDir);
      installCommand(
        cursorAdapter,
        buildCommandMeta("hello /opsx:e2e"),
        tmpDir,
      );
      expect(
        existsSync(join(tmpDir, ".claude", "commands", "opsx", "e2e.md")),
      ).toBe(true);
      expect(
        existsSync(join(tmpDir, ".opencode", "commands", "opsx-e2e.md")),
      ).toBe(true);
      expect(
        existsSync(join(tmpDir, ".cline", "skills", "opsx-e2e", "SKILL.md")),
      ).toBe(true);
      expect(
        existsSync(join(tmpDir, ".cursor", "commands", "opsx-e2e.md")),
      ).toBe(true);
      expect(
        existsSync(join(tmpDir, ".cursor", "skills", "opsx-e2e", "SKILL.md")),
      ).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("hasClaudeCode detects Claude Code in project", async () => {
    const { hasClaudeCode, hasCline, hasCursor } =
      await import("../dist/commands/editors.js");
    expect(typeof hasClaudeCode(".")).toBe("boolean");
    expect(typeof hasCline(".")).toBe("boolean");
    expect(typeof hasCursor(".")).toBe("boolean");
  });
});

// ─── CLI runs correctly ──────────────────────────────────────────────────────

(distExists ? describe : describe.skip)("CLI runs correctly", () => {
  const cliEntry = join(ROOT, "dist", "index.js");

  function runCli(
    args: string,
    cwd: string = ROOT,
  ): {
    stdout: string;
    stderr: string;
    status: number;
  } {
    try {
      const stdout = execSync(`node "${cliEntry}" ${args}`, {
        cwd,
        encoding: "utf-8",
      });
      return { stdout, stderr: "", status: 0 };
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; status?: number };
      return {
        stdout: e.stdout ?? "",
        stderr: e.stderr ?? "",
        status: e.status ?? 1,
      };
    }
  }

  it("-v, -V, and --version print version from package.json", async () => {
    const { version } = await import("../package.json", {
      assert: { type: "json" },
    });
    for (const flag of ["-v", "-V", "--version"]) {
      const { stdout, status } = runCli(flag);
      expect(status).toBe(0);
      expect(stdout.trim()).toBe(version);
    }
  });

  it("--help exits with 0 and lists all commands", () => {
    const { stdout } = runCli("--help");
    expect(stdout).toContain("init");
    expect(stdout).toContain("doctor");
    expect(stdout).toContain("install");
    expect(stdout).toContain("coverage");
    expect(stdout).toContain("flake");
    expect(stdout).toContain("update");
    expect(stdout).toContain("remove");
    expect(stdout).not.toContain("uninstall");
  });

  it("remove rejects --yes/--root without --all with exit code 2", () => {
    const { stderr, status } = runCli("remove --yes");
    expect(status).toBe(2);
    expect(stderr).toContain("require --all");
  });

  it("remove --help documents the batch options", () => {
    const { stdout } = runCli("remove --help");
    expect(stdout).toContain("--all");
    expect(stdout).toContain("--yes");
    expect(stdout).toContain("--root");
  });

  it("uninstall no longer exists", () => {
    const { stderr, status } = runCli("uninstall");
    expect(status).not.toBe(0);
    expect(stderr).toContain("unknown command");
  });

  it("coverage and gate --help document --require-mapped", () => {
    for (const command of ["coverage", "gate"]) {
      const { stdout } = runCli(`${command} --help`);
      expect(stdout).toContain("--require-mapped");
    }
  });

  it("gate --help documents --ledger and --require-verified", () => {
    const { stdout } = runCli("gate --help");
    expect(stdout).toContain("--ledger <path>");
    expect(stdout).toContain("--require-verified");
  });

  it("init --help works", () => {
    const { stdout } = runCli("init --help");
    expect(stdout).not.toContain("--no-mcp");
    expect(stdout).not.toMatch(/--mcp\b/);
    expect(stdout).toContain("--ci");
    expect(stdout).toContain("--miniprogram");
    expect(stdout).toContain("bundled runner");
    expect(stdout).not.toContain("deprecated");
    expect(stdout).toContain("--no-miniprogram");
    expect(stdout).toContain("--rule-files");
    expect(stdout).toContain("--no-rule-files");
  });

  it("init rejects conflicting mini-program flags with exit code 2", () => {
    for (const args of [
      "init --miniprogram --no-miniprogram",
      "init --miniprogram --no-frontend",
    ]) {
      const { stderr, status } = runCli(args);
      expect(status).toBe(2);
      expect(stderr).toContain("Conflicting flags");
    }
  });

  it("init rejects conflicting rule-file flags with exit code 2", () => {
    const { stderr, status } = runCli("init --rule-files --no-rule-files");
    expect(status).toBe(2);
    expect(stderr).toContain("Conflicting flags");
  });

  it("init and update --help document --lang", () => {
    for (const cmd of ["init", "update"]) {
      const { stdout } = runCli(`${cmd} --help`);
      expect(stdout).toContain("--lang");
    }
  });

  it("init and update --help omit removed MCP flags", () => {
    for (const cmd of ["init", "update"]) {
      const { stdout } = runCli(`${cmd} --help`);
      expect(stdout).not.toContain("--no-mcp");
      expect(stdout).not.toMatch(/--mcp\b/);
      expect(stdout).not.toContain("deprecated");
    }
  });

  it("init and update reject --mcp and --no-mcp as unknown options without writing", () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-pw-mcp-flag-"));
    try {
      for (const args of [
        "init --mcp --tools none",
        "init --no-mcp --tools none",
        "update --mcp",
        "update --no-mcp",
      ]) {
        const { stderr, status } = runCli(args, dir);
        expect(status).toBe(1);
        expect(stderr).toMatch(/unknown option '--(no-)?mcp'/);
        expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("explore rejects --parallel as an unknown option", () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-pw-parallel-flag-"));
    try {
      const { stderr, status } = runCli("explore --parallel 2", dir);
      expect(status).toBe(1);
      expect(stderr).toContain("unknown option '--parallel'");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("init rejects --agents as an unknown option without writing", () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-pw-agents-flag-"));
    try {
      const { stderr, status } = runCli("init --agents --tools claude", dir);
      expect(status).toBe(1);
      expect(stderr).toContain("unknown option '--agents'");
      expect(existsSync(join(dir, ".claude", "agents"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("init and update reject an invalid --lang with exit code 2", () => {
    for (const cmd of ["init", "update"]) {
      const { stderr, status } = runCli(`${cmd} --lang fr`);
      expect(status).toBe(2);
      expect(stderr).toContain('Invalid --lang "fr"');
    }
  });

  it("init and update --help document --standards", () => {
    for (const cmd of ["init", "update"]) {
      const { stdout } = runCli(`${cmd} --help`);
      expect(stdout).toContain("--standards");
    }
  });

  it("init and update reject an invalid --standards with exit code 2", () => {
    for (const cmd of ["init", "update"]) {
      const { stderr, status } = runCli(`${cmd} --standards fr`);
      expect(status).toBe(2);
      expect(stderr).toContain('Invalid --standards "fr"');
    }
  });

  it("init --standards validates before writing any file", () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-pw-standards-reject-"));
    try {
      let status = 0;
      try {
        execSync(
          `node ${join(ROOT, "dist", "index.js")} init --standards bogus`,
          { cwd: dir, encoding: "utf-8", stdio: "pipe" },
        );
      } catch (err) {
        status = (err as { status?: number }).status ?? 1;
      }
      expect(status).toBe(2);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("init --lang validates before writing any file", () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-pw-lang-reject-"));
    try {
      let status = 0;
      try {
        execSync(`node ${join(ROOT, "dist", "index.js")} init --lang fr`, {
          cwd: dir,
          encoding: "utf-8",
          stdio: "pipe",
        });
      } catch (err) {
        status = (err as { status?: number }).status ?? 1;
      }
      expect(status).toBe(2);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("coverage --help shows --json flag and optional change-name", () => {
    const { stdout } = runCli("coverage --help");
    expect(stdout).toContain("--json");
    expect(stdout).toContain("[change-name]");
  });

  it("install --help documents the official-channel options", () => {
    const { stdout } = runCli("install --help");
    expect(stdout).toContain("--claude");
    expect(stdout).toContain("--run");
    expect(stdout).toContain("--verify");
    expect(stdout).toContain("--channel");
    expect(stdout).toContain("--version");
    expect(stdout).not.toContain("--mirror");
    expect(stdout).not.toContain("--registry");
    expect(stdout).not.toContain("--proxy");
  });

  it("install --claude --version prints the version plan", () => {
    const { stdout, status } = runCli("install --claude --version 2.1.89");
    expect(status).toBe(0);
    expect(stdout).toContain("2.1.89");
    expect(stdout).toContain("claude.ai/install");
    expect(stdout).toContain("supported-countries");
  });

  it("install without --claude exits 2", () => {
    const { stderr, status } = runCli("install");
    expect(status).toBe(2);
    expect(stderr).toContain("Choose a target: --claude");
  });

  it("unknown command exits non-zero", () => {
    const { status } = runCli("nonexistent-cmd-xyz");
    expect(status).not.toBe(0);
  });
});

// ─── Packaged artifact correctness ──────────────────────────────────────────
// Verify the published npm package contains all critical files.
// This closes the loop: source → dist → published package.

const CRITICAL_PACKAGE_FILES = [
  "bin/openspec-pw.js",
  "dist/index.js",
  "dist/shared/exec.js",
  "dist/commands/init.js",
  "dist/commands/coverage.js",
  "dist/commands/doctor.js",
  "dist/commands/update.js",
  "dist/commands/editors.js",
  "standards/employee-standards.md",
  "standards/employee-standards.en.md",
  "standards/employee-standards.ml.md",
  "standards/employee-standards.ml.en.md",
  "templates/seed.spec.ts",
  "templates/auth.setup.ts",
  "templates/credentials.yaml",
  "templates/test-data.ts",
  "templates/playwright.config.ts",
  "templates/e2e-command.md",
  "templates/pages/BasePage.ts",
  "templates/github-workflow.yml",
  "templates/miniprogram/playwright.config.ts",
  "templates/miniprogram/wxa-test.ts",
  "templates/miniprogram/wxa.setup.ts",
  "templates/miniprogram/pages/BasePage.ts",
  "templates/miniprogram/seed.spec.ts",
  "templates/miniprogram/tests-readme.md",
  "templates/miniprogram/app-exploration.md",
  "templates/miniprogram/app-knowledge.md",
  "templates/miniprogram/test-plan.md",
  "templates/api/playwright.config.ts",
  "templates/api/seed.spec.ts",
  "templates/api/api-client.ts",
  "templates/api/tests-readme.md",
];

(distExists ? describe : describe.skip)("npm package contents", () => {
  let tarballPath: string;
  // Cross-platform pack destination — hardcoded "/tmp/" breaks on Windows
  // (resolves to <cwd-drive>:\tmp\ which does not exist).
  const packDir = mkdtempSync(join(tmpdir(), "ospw-smoke-pack-"));

  function withStagedPackage<T>(
    root: string,
    run: (stage: string) => T,
    options: {
      copy?: (src: string, dest: string) => void;
      onCreated?: (stage: string) => void;
    } = {},
  ): T {
    const stage = mkdtempSync(join(tmpdir(), "ospw-smoke-stage-"));
    options.onCreated?.(stage);
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8"));
      // npm 10 runs prepare even with --ignore-scripts; staging without it keeps
      // pack from deleting dist while other test files spawn the CLI.
      delete pkg.scripts.prepare;
      writeFileSync(join(stage, "package.json"), JSON.stringify(pkg, null, 2));
      const copy =
        options.copy ??
        ((src: string, dest: string) => cpSync(src, dest, { recursive: true }));
      for (const entry of pkg.files as string[]) {
        copy(join(root, entry), join(stage, entry));
      }
      return run(stage);
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }

  function packTarball(): string {
    withStagedPackage(ROOT, (stage) => {
      execSync(`npm pack --pack-destination "${packDir}"`, { cwd: stage });
    });
    const files = readdirSync(packDir).filter(
      (f) => f.startsWith("openspec-playwright-") && f.endsWith(".tgz"),
    );
    expect(files.length).toBeGreaterThan(0);
    return join(packDir, files[0]);
  }

  it("removes the staging copy when copying fails", () => {
    const created: string[] = [];
    expect(() =>
      withStagedPackage(ROOT, () => {}, {
        copy: () => {
          throw new Error("copy failed");
        },
        onCreated: (stage) => created.push(stage),
      }),
    ).toThrow("copy failed");
    expect(created).toHaveLength(1);
    expect(existsSync(created[0])).toBe(false);
  });

  it("npm pack produces a tarball", () => {
    tarballPath = packTarball();
  });

  function listPackageFiles(): string[] {
    if (!tarballPath) tarballPath = packTarball();
    const listOutput = execSync(`tar tf "${tarballPath}"`, {
      encoding: "utf-8",
    });
    // bsdtar on Windows emits CRLF line endings — strip them.
    return listOutput
      .split(/\r?\n/)
      .map((f) => f.replace(/^package\//, "").trim())
      .filter(Boolean);
  }

  it("tarball contains all critical files", () => {
    const pkgFiles = listPackageFiles();
    for (const file of CRITICAL_PACKAGE_FILES) {
      expect(pkgFiles).toContain(file);
    }
  });

  it("tarball ships no OpenSpec-generated .claude files", () => {
    // The v1 CLI's generated commands and skills are not ours to ship — the
    // runtime reads templates/ and standards/ only.
    expect(listPackageFiles().filter((f) => f.startsWith(".claude/"))).toEqual(
      [],
    );
  });

  it("package.json excludes .claude from the published files", () => {
    // The tarball check alone cannot fail on a fresh checkout — npm's files
    // allowlist only ships .claude/ when the directory exists locally.
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
    expect(pkg.files).not.toContain(".claude");
  });

  it("bin script exists and has correct shebang", () => {
    const binPath = join(ROOT, "bin", "openspec-pw.js");
    const content = readFileSync(binPath, "utf-8");
    expect(content).toMatch(/^#!\/usr\/bin\/env node/);
  });
});

// ─── Helper ───────────────────────────────────────────────────────────────────

function countFiles(dir: string, ext: string): number {
  let count = 0;
  for (const entry of readdirSync(dir, { recursive: true })) {
    if (String(entry).endsWith(ext)) count++;
  }
  return count;
}
