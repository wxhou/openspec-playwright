/**
 * Editor-agnostic git pre-push hook installation.
 *
 * The hook delegates to `gate --hook` so tiers, caching and change-scoped
 * skips stay in one place. Existing user hooks are preserved outside a marked
 * block; unsafe paths or malformed markers are refused rather than rewritten.
 */
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { dirname, join, resolve } from "path";
import { execFileSync } from "../shared/exec.js";
import { readTextFileCapped } from "../shared/file-read.js";
import {
  isPathInsideProjectRoot,
  resolvePathRealPath,
} from "../shared/path-guard.js";
import {
  buildHookEntry,
  GIT_HOOK_ENV,
  isHookTier,
  type HookTier,
} from "./hooks.js";

export const GIT_HOOK_BEGIN = "# >>> openspec-pw pre-push >>>";
export const GIT_HOOK_END = "# <<< openspec-pw pre-push <<<";

const HOOK_NAME = "pre-push";
const SHEBANG = "#!/bin/sh";
const APPENDED_MARKER = "# openspec-pw: appended to an existing hook";
const SEPARATOR_MARKER =
  "# openspec-pw: joined onto a file without a trailing newline";

export type GitHookErrorKind =
  | "invalid-tier"
  | "not-git"
  | "unsafe"
  | "malformed"
  | "io";

export interface GitHookFailure {
  error: string;
  kind: GitHookErrorKind;
}

export interface GitHookLocation {
  hooksDir: string;
  hookPath: string;
  commonDir: string;
}

export type GitHookInstallResult =
  | {
      path: string;
      tier: HookTier;
      action: "created" | "updated" | "unchanged";
    }
  | GitHookFailure;

export type GitHookUninstallResult =
  | { path: string; removed: true; deleted: boolean }
  | { path?: string; removed: false; skipped?: string };

function gitOutput(projectRoot: string, args: string[]): string | null {
  try {
    const out = execFileSync("git", ["-C", projectRoot, "rev-parse", ...args], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return typeof out === "string" && out.trim() ? out.trim() : null;
  } catch {
    return null;
  }
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Resolve the active git hooks directory and guard against symlinked or
 * out-of-tree paths (notably a global `core.hooksPath`).
 */
export function resolveGitHookLocation(
  projectRoot: string,
):
  | { ok: true; location: GitHookLocation }
  | ({ ok: false } & GitHookFailure) {
  const commonRaw = gitOutput(projectRoot, ["--git-common-dir"]);
  const hooksRaw = gitOutput(projectRoot, ["--git-path", "hooks"]);
  if (!commonRaw || !hooksRaw) {
    return {
      ok: false,
      kind: "not-git",
      error: `Not a git repository: ${projectRoot}`,
    };
  }

  const commonDir = resolve(projectRoot, commonRaw);
  const hooksDir = resolve(projectRoot, hooksRaw);
  const hookPath = join(hooksDir, HOOK_NAME);

  let hooksStat: ReturnType<typeof lstatSync> | null;
  try {
    hooksStat = lstatOrNull(hooksDir);
  } catch (err) {
    return {
      ok: false,
      kind: "unsafe",
      error: `cannot inspect git hooks directory ${hooksDir}: ${(err as Error).message}`,
    };
  }
  if (hooksStat?.isSymbolicLink()) {
    return {
      ok: false,
      kind: "unsafe",
      error: `git hooks directory ${hooksDir} is a symbolic link — refusing to write`,
    };
  }
  if (hooksStat && !hooksStat.isDirectory()) {
    return {
      ok: false,
      kind: "unsafe",
      error: `git hooks path ${hooksDir} is not a directory — refusing to write`,
    };
  }
  if (
    !isPathInsideProjectRoot(projectRoot, hooksDir) &&
    !isPathInsideProjectRoot(commonDir, hooksDir)
  ) {
    return {
      ok: false,
      kind: "unsafe",
      error: `git hooks directory ${hooksDir} is outside the project and git common directory (core.hooksPath) — refusing to write`,
    };
  }

  let hookStat: ReturnType<typeof lstatSync> | null;
  try {
    hookStat = lstatOrNull(hookPath);
  } catch (err) {
    return {
      ok: false,
      kind: "unsafe",
      error: `cannot inspect git hook ${hookPath}: ${(err as Error).message}`,
    };
  }
  if (hookStat?.isSymbolicLink()) {
    return {
      ok: false,
      kind: "unsafe",
      error: `git hook ${hookPath} is a symbolic link — refusing to write`,
    };
  }
  if (hookStat && !hookStat.isFile()) {
    return {
      ok: false,
      kind: "unsafe",
      error: `git hook ${hookPath} is not a regular file — refusing to write`,
    };
  }
  const realHooks = resolvePathRealPath(hooksDir);
  const realHook = resolvePathRealPath(hookPath);
  if (
    !realHooks ||
    !realHook ||
    dirname(realHook) !== realHooks ||
    resolve(hookPath) !== join(resolve(hooksDir), HOOK_NAME)
  ) {
    return {
      ok: false,
      kind: "unsafe",
      error: `git hook ${hookPath} resolves outside the hooks directory — refusing to write`,
    };
  }

  return { ok: true, location: { hooksDir, hookPath, commonDir } };
}

export function buildGitHookBlock(
  tier: HookTier,
  options: {
    joinedWithoutNewline?: boolean;
    appendedToExisting?: boolean;
  } = {},
): string[] {
  return [
    GIT_HOOK_BEGIN,
    ...(options.appendedToExisting ? [APPENDED_MARKER] : []),
    ...(options.joinedWithoutNewline ? [SEPARATOR_MARKER] : []),
    `${GIT_HOOK_ENV}=1 ${buildHookEntry(tier).command} </dev/null || exit $?`,
    GIT_HOOK_END,
  ];
}

function splitLines(content: string): string[] {
  if (content === "") return [];
  return content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function bareLine(line: string): string {
  if (line.endsWith("\r\n")) return line.slice(0, -2);
  if (line.endsWith("\n")) return line.slice(0, -1);
  return line;
}

interface BlockRange {
  start: number;
  end: number;
}

type BlockState =
  | { state: "none" }
  | { state: "valid"; range: BlockRange }
  | { state: "malformed"; error: string };

function locateBlock(content: string, hookPath: string): BlockState {
  const lines = splitLines(content);
  const begins: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const text = bareLine(lines[i]).trim();
    if (text === GIT_HOOK_BEGIN) begins.push(i);
    else if (text === GIT_HOOK_END) ends.push(i);
  }
  if (begins.length === 0 && ends.length === 0) return { state: "none" };
  if (begins.length !== 1 || ends.length !== 1 || begins[0] > ends[0]) {
    return {
      state: "malformed",
      error: `git hook ${hookPath} has malformed or duplicate openspec-pw markers — refusing to modify it`,
    };
  }
  return { state: "valid", range: { start: begins[0], end: ends[0] } };
}

function appendBlock(content: string, blockLines: string[]): string {
  if (content === "") {
    return `${SHEBANG}\n${blockLines.join("\n")}\n`;
  }
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const separator = content.endsWith("\n") ? "" : newline;
  return `${content}${separator}${blockLines.join(newline)}${newline}`;
}

function replaceBlock(
  content: string,
  range: BlockRange,
  blockLines: string[],
): string {
  const lines = splitLines(content);
  const beginLine = lines[range.start];
  const endLine = lines[range.end];
  const newline = beginLine.endsWith("\r\n")
    ? "\r\n"
    : beginLine.endsWith("\n")
      ? "\n"
      : "\n";
  const replacement = blockLines.map((line) => `${line}${newline}`);
  if (!endLine.endsWith("\n") && range.end === lines.length - 1) {
    replacement[replacement.length - 1] = blockLines[blockLines.length - 1];
  }
  return [
    ...lines.slice(0, range.start),
    ...replacement,
    ...lines.slice(range.end + 1),
  ].join("");
}

function ensureExecutable(path: string): void {
  const mode = statSync(path).mode & 0o777;
  if ((mode & 0o111) === 0) chmodSync(path, mode | 0o111);
}

export function installGitHook(
  projectRoot: string,
  tier: HookTier,
): GitHookInstallResult {
  if (!isHookTier(tier)) {
    return {
      kind: "invalid-tier",
      error: `Unknown git hook tier "${String(tier)}" — use static or full`,
    };
  }
  const resolved = resolveGitHookLocation(projectRoot);
  if (!resolved.ok) return { error: resolved.error, kind: resolved.kind };
  const { hooksDir, hookPath } = resolved.location;

  const read = readTextFileCapped(hookPath);
  if (read.kind === "unreadable") {
    return {
      kind: "io",
      error: `cannot read git hook ${hookPath}: ${
        read.error instanceof Error ? read.error.message : String(read.error)
      }`,
    };
  }
  if (read.kind === "too-large") {
    return {
      kind: "unsafe",
      error: `git hook ${hookPath} is too large to verify ownership — refusing to modify it`,
    };
  }

  const blockLines = buildGitHookBlock(tier);
  if (read.kind === "missing" || read.content === "") {
    try {
      mkdirSync(hooksDir, { recursive: true });
      writeFileSync(hookPath, appendBlock("", blockLines), {
        encoding: "utf-8",
        mode: 0o755,
      });
    } catch (err) {
      return {
        kind: "io",
        error: `failed to write git hook ${hookPath}: ${(err as Error).message}`,
      };
    }
    try {
      chmodSync(hookPath, 0o755);
    } catch (err) {
      return {
        kind: "io",
        error: `created git hook ${hookPath} but failed to make it executable: ${(err as Error).message}`,
      };
    }
    return { path: hookPath, tier, action: "created" };
  }

  const existing = read.content;
  const block = locateBlock(existing, hookPath);
  if (block.state === "malformed") {
    return { kind: "malformed", error: block.error };
  }
  let next: string;
  if (block.state === "none") {
    const joinedWithoutNewline = !existing.endsWith("\n");
    next = appendBlock(
      existing,
      buildGitHookBlock(tier, {
        joinedWithoutNewline,
        appendedToExisting: true,
      }),
    );
  } else {
    const existingLines = splitLines(existing).slice(
      block.range.start,
      block.range.end + 1,
    );
    const markers = new Set(
      existingLines.map((line) => bareLine(line).trim()),
    );
    next = replaceBlock(
      existing,
      block.range,
      buildGitHookBlock(tier, {
        joinedWithoutNewline: markers.has(SEPARATOR_MARKER),
        appendedToExisting: markers.has(APPENDED_MARKER),
      }),
    );
  }
  if (next !== existing) {
    try {
      writeFileSync(hookPath, next, "utf-8");
    } catch (err) {
      return {
        kind: "io",
        error: `failed to write git hook ${hookPath}: ${(err as Error).message}`,
      };
    }
    try {
      ensureExecutable(hookPath);
    } catch (err) {
      return {
        kind: "io",
        error: `wrote git hook ${hookPath} but failed to make it executable: ${(err as Error).message}`,
      };
    }
    return { path: hookPath, tier, action: "updated" };
  }
  try {
    ensureExecutable(hookPath);
  } catch (err) {
    return {
      kind: "io",
      error: `failed to make git hook ${hookPath} executable: ${(err as Error).message}`,
    };
  }
  return { path: hookPath, tier, action: "unchanged" };
}

export function uninstallGitHook(
  projectRoot: string,
): GitHookUninstallResult {
  const resolved = resolveGitHookLocation(projectRoot);
  if (!resolved.ok) {
    if (resolved.kind === "not-git") return { removed: false };
    return { removed: false, skipped: resolved.error };
  }
  const { hookPath } = resolved.location;
  const read = readTextFileCapped(hookPath);
  if (read.kind === "missing") return { path: hookPath, removed: false };
  if (read.kind === "too-large") {
    return {
      path: hookPath,
      removed: false,
      skipped: `git hook ${hookPath} is too large to verify ownership — kept`,
    };
  }
  if (read.kind === "unreadable") {
    return {
      path: hookPath,
      removed: false,
      skipped: `cannot read git hook ${hookPath}: ${
        read.error instanceof Error ? read.error.message : String(read.error)
      }`,
    };
  }

  const block = locateBlock(read.content, hookPath);
  if (block.state === "malformed") {
    return { path: hookPath, removed: false, skipped: block.error };
  }
  if (block.state === "none") return { path: hookPath, removed: false };

  const lines = splitLines(read.content);
  const blockLines = lines.slice(block.range.start, block.range.end + 1);
  const markers = new Set(blockLines.map((line) => bareLine(line).trim()));
  const joinedWithoutNewline = markers.has(SEPARATOR_MARKER);
  const appendedToExisting = markers.has(APPENDED_MARKER);
  const remainingLines = [
    ...lines.slice(0, block.range.start),
    ...lines.slice(block.range.end + 1),
  ];
  const nonblank = remainingLines
    .map((line) => bareLine(line).trim())
    .filter(Boolean);
  const toolOnly =
    !appendedToExisting &&
    (nonblank.length === 0 || (nonblank.length === 1 && nonblank[0] === SHEBANG));

  try {
    if (toolOnly) {
      rmSync(hookPath, { force: true });
      return { path: hookPath, removed: true, deleted: true };
    }
    let remaining = remainingLines.join("");
    if (joinedWithoutNewline && block.range.end === lines.length - 1) {
      if (remaining.endsWith("\r\n")) remaining = remaining.slice(0, -2);
      else if (remaining.endsWith("\n")) remaining = remaining.slice(0, -1);
    }
    writeFileSync(hookPath, remaining, "utf-8");
    return { path: hookPath, removed: true, deleted: false };
  } catch (err) {
    throw new Error(`failed to update git hook ${hookPath}: ${(err as Error).message}`, {
      cause: err,
    });
  }
}
