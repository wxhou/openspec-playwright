import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { join } from "path";
import {
  GIT_HOOK_BEGIN,
  GIT_HOOK_END,
  installGitHook,
  resolveGitHookLocation,
  uninstallGitHook,
} from "../../src/commands/git-hooks.js";
import type { HookTier } from "../../src/commands/hooks.js";
import type { InitOptions } from "../../src/commands/init.js";

vi.mock("../../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function execFileSync(
  file: string,
  args: string[],
  options: {
    cwd: string;
    encoding: "utf-8";
    stdio: ["ignore", "pipe", "pipe"];
  },
): string {
  const result = spawnSync(file, args, options);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `Command failed: ${file} ${args.join(" ")}\n${result.stderr ?? ""}`,
    );
  }
  return result.stdout ?? "";
}

function initGitRepo(root: string): void {
  git(root, ["init", "-q"]);
}

function hookPath(root: string): string {
  return join(root, ".git", "hooks", "pre-push");
}

describe("git pre-push hook module", () => {
  let root: string;
  let outside: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "git-hooks-test-"));
    outside = mkdtempSync(join(tmpdir(), "git-hooks-outside-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("installs the static tier by default with an executable hook", () => {
    initGitRepo(root);
    const result = installGitHook(root, "static");
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.action).toBe("created");
    expect(result.path).toBe(hookPath(root));
    const content = readFileSync(result.path, "utf-8");
    expect(content.startsWith("#!/bin/sh\n")).toBe(true);
    expect(content).toContain(GIT_HOOK_BEGIN);
    expect(content).toContain(GIT_HOOK_END);
    expect(content).toContain(
      "OPENSPEC_PW_GIT_HOOK=1 openspec-pw gate --hook --only validate,lint,typecheck,test,removal </dev/null || exit $?",
    );
    // Windows has no executable mode bit exposed via stat.
    if (process.platform !== "win32") {
      expect(statSync(result.path).mode & 0o111).not.toBe(0);
    }
  });

  it("installs the full tier with flake and e2e", () => {
    initGitRepo(root);
    const result = installGitHook(root, "full");
    expect("error" in result).toBe(false);
    const content = readFileSync(hookPath(root), "utf-8");
    expect(content).toContain(
      "OPENSPEC_PW_GIT_HOOK=1 openspec-pw gate --hook --only validate,lint,typecheck,test,removal,flake,e2e </dev/null || exit $?",
    );
  });

  it("keeps existing user hook content and appends the managed block", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    chmodSync(hookPath(root), 0o755);

    const result = installGitHook(root, "static");
    expect("error" in result).toBe(false);
    const content = readFileSync(hookPath(root), "utf-8");
    expect(content.startsWith(original)).toBe(true);
    expect(content).toContain(GIT_HOOK_BEGIN);
    expect(content.match(new RegExp(GIT_HOOK_BEGIN, "g"))).toHaveLength(1);
  });

  it("is idempotent on repeated install", () => {
    initGitRepo(root);
    installGitHook(root, "static");
    const first = readFileSync(hookPath(root), "utf-8");
    const second = installGitHook(root, "static");
    expect("error" in second).toBe(false);
    if (!("error" in second)) expect(second.action).toBe("unchanged");
    expect(readFileSync(hookPath(root), "utf-8")).toBe(first);
    expect(first.match(new RegExp(GIT_HOOK_BEGIN, "g"))).toHaveLength(1);
  });

  it("updates the tier in place and preserves user content", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    installGitHook(root, "static");

    const upgraded = installGitHook(root, "full");
    expect("error" in upgraded).toBe(false);
    if (!("error" in upgraded)) expect(upgraded.action).toBe("updated");
    const content = readFileSync(hookPath(root), "utf-8");
    expect(content.startsWith(original)).toBe(true);
    expect(content).toContain("removal,flake,e2e");
    expect(content).not.toContain("test,removal </dev/null");
    expect(content.match(new RegExp(GIT_HOOK_BEGIN, "g"))).toHaveLength(1);
    expect(content.match(new RegExp(GIT_HOOK_END, "g"))).toHaveLength(1);
  });

  it("skips an unknown tier without changing the hook", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    const result = installGitHook(root, "fast" as HookTier);
    expect("error" in result).toBe(true);
    if ("error" in result) {
      expect(result.kind).toBe("invalid-tier");
      expect(result.error).toContain("fast");
    }
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
  });

  it.each([
    ["unclosed begin marker", `#!/bin/sh\n${GIT_HOOK_BEGIN}\necho hi\n`],
    [
      "duplicate begin marker",
      `#!/bin/sh\n${GIT_HOOK_BEGIN}\n${GIT_HOOK_BEGIN}\n${GIT_HOOK_END}\n`,
    ],
    ["reversed markers", `#!/bin/sh\n${GIT_HOOK_END}\n${GIT_HOOK_BEGIN}\n`],
  ])("refuses malformed markers: %s", (_label, original) => {
    initGitRepo(root);
    writeFileSync(hookPath(root), original);
    const installed = installGitHook(root, "static");
    expect("error" in installed).toBe(true);
    if ("error" in installed) expect(installed.kind).toBe("malformed");
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(false);
    if (!removed.removed) expect(removed.skipped).toMatch(/malformed/);
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
  });

  it("refuses a symlinked hook target without changing its target", () => {
    if (process.platform === "win32") return;
    initGitRepo(root);
    const target = join(outside, "pre-push");
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(target, original);
    symlinkSync(target, hookPath(root));

    const installed = installGitHook(root, "static");
    expect("error" in installed).toBe(true);
    if ("error" in installed) {
      expect(installed.kind).toBe("unsafe");
      expect(installed.error).toMatch(/symbolic link/);
    }
    expect(readFileSync(target, "utf-8")).toBe(original);

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(false);
    if (!removed.removed) expect(removed.skipped).toMatch(/symbolic link/);
    expect(readFileSync(target, "utf-8")).toBe(original);
  });

  it("refuses a symlinked hooks directory", () => {
    if (process.platform === "win32") return;
    initGitRepo(root);
    const hooksDir = join(root, ".git", "hooks");
    rmSync(hooksDir, { recursive: true, force: true });
    symlinkSync(outside, hooksDir, "dir");

    const installed = installGitHook(root, "static");
    expect("error" in installed).toBe(true);
    if ("error" in installed) {
      expect(installed.kind).toBe("unsafe");
      expect(installed.error).toMatch(/symbolic link/);
    }
    expect(existsSync(join(outside, "pre-push"))).toBe(false);

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(false);
    if (!removed.removed) expect(removed.skipped).toMatch(/symbolic link/);
  });

  it("refuses a global core.hooksPath outside the project and common dir", () => {
    initGitRepo(root);
    const sharedHook = join(outside, "pre-push");
    const original = "#!/bin/sh\necho shared\n";
    writeFileSync(sharedHook, original);
    git(root, ["config", "core.hooksPath", outside]);

    const installed = installGitHook(root, "static");
    expect("error" in installed).toBe(true);
    if ("error" in installed) {
      expect(installed.kind).toBe("unsafe");
      expect(installed.error).toMatch(/outside|core\.hooksPath/);
    }
    expect(readFileSync(sharedHook, "utf-8")).toBe(original);

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(false);
    if (!removed.removed) expect(removed.skipped).toMatch(/outside|core\.hooksPath/);
    expect(readFileSync(sharedHook, "utf-8")).toBe(original);
  });

  it("supports a project-local relative core.hooksPath", () => {
    initGitRepo(root);
    git(root, ["config", "core.hooksPath", ".githooks"]);

    const installed = installGitHook(root, "static");
    expect("error" in installed).toBe(false);
    if ("error" in installed) return;
    expect(installed.path).toBe(join(root, ".githooks", "pre-push"));
    expect(existsSync(installed.path)).toBe(true);
    expect(existsSync(hookPath(root))).toBe(false);
  });

  it("uses the shared git common dir from a linked worktree", () => {
    const main = join(root, "main");
    const worktree = join(root, "worktree");
    mkdirSync(main);
    initGitRepo(main);
    git(main, ["config", "user.name", "Test User"]);
    git(main, ["config", "user.email", "test@example.com"]);
    writeFileSync(join(main, "file.txt"), "hello\n");
    git(main, ["add", "file.txt"]);
    git(main, ["commit", "-q", "-m", "init"]);
    git(main, ["worktree", "add", "-q", "-b", "worktree-branch", worktree]);

    const installed = installGitHook(worktree, "static");
    expect("error" in installed).toBe(false);
    if ("error" in installed) return;
    const canonical = (path: string) =>
      process.platform === "win32"
        ? realpathSync.native(path).toLowerCase()
        : realpathSync(path);
    expect(canonical(installed.path)).toBe(
      canonical(join(main, ".git", "hooks", "pre-push")),
    );
    expect(existsSync(installed.path)).toBe(true);
  });

  it("reports non-git directories without creating files", () => {
    const resolved = resolveGitHookLocation(root);
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.kind).toBe("not-git");
    const installed = installGitHook(root, "static");
    expect("error" in installed).toBe(true);
    if ("error" in installed) expect(installed.kind).toBe("not-git");
    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(false);
    if (!removed.removed) expect(removed.skipped).toBeUndefined();
    expect(readdirSync(root)).toEqual([]);
  });

  it("removes the managed block and preserves user hook content", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    installGitHook(root, "static");

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(true);
    if (!removed.removed) return;
    expect(removed.deleted).toBe(false);
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
  });

  it("round-trips a hook without a trailing newline byte-for-byte", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check";
    writeFileSync(hookPath(root), original);
    installGitHook(root, "static");
    installGitHook(root, "full");

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(true);
    if (!removed.removed) return;
    expect(removed.deleted).toBe(false);
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
  });

  it("preserves a shebang-only existing hook across install, update, and uninstall", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\n";
    writeFileSync(hookPath(root), original);
    installGitHook(root, "static");
    installGitHook(root, "full");

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(true);
    if (!removed.removed) return;
    expect(removed.deleted).toBe(false);
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
  });

  it("preserves content appended after the managed block and its newline", () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    installGitHook(root, "static");
    const append = "echo after-check\n";
    writeFileSync(hookPath(root), readFileSync(hookPath(root), "utf-8") + append);

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(true);
    if (!removed.removed) return;
    expect(removed.deleted).toBe(false);
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original + append);
  });

  it("deletes a tool-only hook file on uninstall", () => {
    initGitRepo(root);
    installGitHook(root, "static");
    expect(existsSync(hookPath(root))).toBe(true);

    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(true);
    if (!removed.removed) return;
    expect(removed.deleted).toBe(true);
    expect(existsSync(hookPath(root))).toBe(false);
  });

  it("is a no-op when the git repo has no pre-push hook", () => {
    initGitRepo(root);
    const removed = uninstallGitHook(root);
    expect(removed.removed).toBe(false);
    if (!removed.removed) expect(removed.skipped).toBeUndefined();
    expect(existsSync(hookPath(root))).toBe(false);
  });
});

describe("init --git-hook integration", () => {
  let root: string;
  let logs: string[];

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "git-hooks-init-"));
    mkdirSync(join(root, "openspec"), { recursive: true });
    mkdirSync(join(root, "home"), { recursive: true });
    logs = [];
    vi.spyOn(process, "cwd").mockReturnValue(root);
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  const deps = () => ({
    isTTY: false,
    stdinIsTTY: false,
    homeDir: join(root, "home"),
  });

  async function runInit(options: InitOptions) {
    const { init } = await import("../../src/commands/init.js");
    await init(options, deps());
  }

  it("does not install a git hook unless requested", async () => {
    initGitRepo(root);
    await runInit({ tools: "none" });
    expect(existsSync(hookPath(root))).toBe(false);
  });

  it("installs the default static tier and supports full tier updates", async () => {
    initGitRepo(root);
    await runInit({ tools: "none", gitHook: true });
    expect(logs.join("\n")).toContain("Git pre-push hook (static)");
    expect(readFileSync(hookPath(root), "utf-8")).toContain(
      "OPENSPEC_PW_GIT_HOOK=1 openspec-pw gate --hook --only validate,lint,typecheck,test,removal </dev/null || exit $?",
    );

    await runInit({ tools: "none", gitHook: "full" });
    expect(readFileSync(hookPath(root), "utf-8")).toContain("removal,flake,e2e");
  });

  it("installs independently of the Claude Stop hook and removes only the git hook", async () => {
    initGitRepo(root);
    await runInit({ tools: "none", hook: true });
    const settings = join(root, ".claude", "settings.json");
    const stopBefore = readFileSync(settings, "utf-8");

    await runInit({ tools: "none", gitHook: true });
    expect(existsSync(hookPath(root))).toBe(true);
    expect(readFileSync(settings, "utf-8")).toBe(stopBefore);

    await runInit({ tools: "none", gitHook: false });
    expect(existsSync(hookPath(root))).toBe(false);
    expect(readFileSync(settings, "utf-8")).toBe(stopBefore);
    expect(logs.join("\n")).toContain("Removed git pre-push hook");
  });

  it("removes the block while keeping a user hook and reports it", async () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    await runInit({ tools: "none", gitHook: true });

    await runInit({ tools: "none", gitHook: false });
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
    expect(logs.join("\n")).toContain("Removed openspec-pw block");
  });

  it("reports an unknown tier and skips without touching the hook", async () => {
    initGitRepo(root);
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(hookPath(root), original);
    await runInit({ tools: "none", gitHook: "fast" });
    expect(logs.join("\n")).toContain("Unknown git hook tier");
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
    expect(process.exitCode).toBeUndefined();
  });

  it("fails without writing anything outside a git repository", async () => {
    const before = readdirSync(root);
    await expect(runInit({ tools: "none", gitHook: true })).rejects.toThrow(
      /Not a git repository/,
    );
    expect(readdirSync(root)).toEqual(before);
  });

  it("treats --no-git-hook as a no-op outside a git repository", async () => {
    await runInit({ tools: "none", gitHook: false });
    expect(existsSync(join(root, ".git"))).toBe(false);
    expect(process.exitCode).toBeUndefined();
  });

  it("keeps a malformed hook unchanged and exits non-zero", async () => {
    initGitRepo(root);
    const original = `#!/bin/sh\n${GIT_HOOK_BEGIN}\n`;
    writeFileSync(hookPath(root), original);
    await runInit({ tools: "none", gitHook: true });
    expect(logs.join("\n")).toContain("Git hook not installed");
    expect(readFileSync(hookPath(root), "utf-8")).toBe(original);
    expect(process.exitCode).toBe(1);
  });
});

describe("pre-push hook execution", () => {
  let root: string;
  let remote: string;
  let outside: string;
  let bin: string;

  beforeEach(() => {
    if (process.platform === "win32") return;
    root = mkdtempSync(join(tmpdir(), "git-hooks-exec-"));
    remote = mkdtempSync(join(tmpdir(), "git-hooks-remote-"));
    outside = mkdtempSync(join(tmpdir(), "git-hooks-bin-"));
    bin = join(outside, "bin");
    mkdirSync(bin);
    initGitRepo(root);
    git(root, ["config", "user.name", "Test User"]);
    git(root, ["config", "user.email", "test@example.com"]);
    writeFileSync(join(root, "file.txt"), "hello\n");
    git(root, ["add", "file.txt"]);
    git(root, ["commit", "-q", "-m", "init"]);
    execFileSync("git", ["init", "--bare", "-q"], {
      cwd: remote,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    git(root, ["remote", "add", "origin", remote]);
  });

  afterEach(() => {
    if (process.platform === "win32") return;
    rmSync(root, { recursive: true, force: true });
    rmSync(remote, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  function installFakeGate(exitCode: number) {
    const argsLog = join(outside, "args.log");
    const stdinLog = join(outside, "stdin.log");
    const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
    const script = join(bin, "openspec-pw");
    writeFileSync(
      script,
      `#!/bin/sh
printf '%s\n' "$@" > ${quote(argsLog)}
cat > ${quote(stdinLog)}
exit ${exitCode}
`,
    );
    chmodSync(script, 0o755);
    return { argsLog, stdinLog };
  }

  function hookEnv() {
    return {
      ...process.env,
      PATH: `${bin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
    };
  }

  function push() {
    return spawnSync("git", ["push", "origin", "HEAD:refs/heads/main"], {
      cwd: root,
      env: hookEnv(),
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  it.each([1, 2])(
    "blocks push when the gate exits %i",
    (exitCode) => {
      if (process.platform === "win32") return;
      installGitHook(root, "static");
      const { argsLog, stdinLog } = installFakeGate(exitCode);

      const result = push();

      expect(result.status).not.toBe(0);
      const remoteHead = spawnSync(
        "git",
        ["--git-dir", remote, "show-ref", "--verify", "--quiet", "refs/heads/main"],
      );
      expect(remoteHead.status).not.toBe(0);
      expect(readFileSync(argsLog, "utf-8").trim().split("\n")).toEqual([
        "gate",
        "--hook",
        "--only",
        "validate,lint,typecheck,test,removal",
      ]);
      expect(readFileSync(stdinLog, "utf-8")).toBe("");
    },
  );

  it("exits with the gate status without feeding ref lines to gate", () => {
    if (process.platform === "win32") return;
    installGitHook(root, "static");
    const { stdinLog } = installFakeGate(2);

    const result = spawnSync(hookPath(root), [], {
      cwd: root,
      env: hookEnv(),
      input: "refs/heads/main 0000000 refs/heads/main 1111111\n",
      encoding: "utf-8",
    });

    expect(result.status).toBe(2);
    expect(readFileSync(stdinLog, "utf-8")).toBe("");
  });

  it("allows push when the gate passes without feeding ref lines to gate", () => {
    if (process.platform === "win32") return;
    installGitHook(root, "static");
    const { argsLog, stdinLog } = installFakeGate(0);

    const result = push();

    expect(result.status).toBe(0);
    const remoteHead = spawnSync(
      "git",
      ["--git-dir", remote, "show-ref", "--verify", "--quiet", "refs/heads/main"],
    );
    expect(remoteHead.status).toBe(0);
    expect(readFileSync(stdinLog, "utf-8")).toBe("");
    expect(readFileSync(argsLog, "utf-8")).toContain("gate");
  });
});
