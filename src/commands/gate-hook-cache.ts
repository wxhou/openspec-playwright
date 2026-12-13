/**
 * Stop-hook cache: reuses the last verdict only when the working tree and the
 * resolved change scope are both unchanged.
 */
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import type { Executor, Verdict } from "./gate.js";

export const HOOK_CACHE_FILE = join(".claude", ".openspec-pw-gate-cache.json");

/** Identifies the working tree state the last verdict was computed against. */
export function worktreeFingerprint(exec: Executor, cwd: string): string {
  const parts: string[] = [];
  for (const args of [
    ["rev-parse", "HEAD"],
    ["status", "--porcelain"],
    ["diff", "HEAD"],
  ]) {
    const res = exec("git", args, { cwd, timeoutMs: 20_000 });
    parts.push(String(res.exitCode), res.stdout);
  }
  return createHash("sha1").update(parts.join("\u0000")).digest("hex");
}

export interface HookCache {
  fingerprint: string;
  verdict: Verdict;
  /** Change scope the verdict was computed for; see `hookChangeKey`. */
  changeKey: string;
}

export function readHookCache(cwd: string): HookCache | null {
  const path = join(cwd, HOOK_CACHE_FILE);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as HookCache;
    return typeof parsed?.fingerprint === "string" &&
      typeof parsed?.verdict === "string" &&
      typeof parsed?.changeKey === "string"
      ? parsed
      : null;
  } catch {
    // A corrupt cache only costs a re-run; never block on it.
    return null;
  }
}

export function writeHookCache(cwd: string, cache: HookCache): void {
  const path = join(cwd, HOOK_CACHE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cache), "utf-8");
}
