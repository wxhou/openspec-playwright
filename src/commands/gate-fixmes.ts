/**
 * Diff helpers for the gate's false-green guards: which files changed, and
 * which new `test.fixme(` lines they introduce.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import type { Executor } from "./gate.js";
import {
  extractSpecAnchors,
  extractTestDirectives,
} from "./spec-directives.js";

/** Changed files under `HEAD`, with numstat. Untracked files count as all-added. */
export function collectChangedFiles(
  exec: Executor,
  cwd: string,
): Array<{ path: string; added: number; removed: number }> {
  const out: Array<{ path: string; added: number; removed: number }> = [];
  const diff = exec("git", ["diff", "--numstat", "HEAD"], { cwd, timeoutMs: 30_000 });
  if (diff.exitCode === 0) {
    for (const line of diff.stdout.split("\n")) {
      const [added, removed, path] = line.split("\t");
      if (!path) continue;
      out.push({
        path,
        added: Number.parseInt(added, 10) || 0,
        removed: Number.parseInt(removed, 10) || 0,
      });
    }
  }
  const untracked = exec("git", ["ls-files", "--others", "--exclude-standard"], {
    cwd,
    timeoutMs: 30_000,
  });
  if (untracked.exitCode === 0) {
    for (const path of untracked.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
      out.push({ path, added: 1, removed: 0 });
    }
  }
  return out;
}

/**
 * A new fixme is an explicit retirement only when a complete `spec-retire`
 * marker is attached under the same adjacency rule the removal check uses —
 * anchored above the declaration and never borrowed from the previous test.
 */
function hasValidRetire(content: string, fixmeLine: number): boolean {
  const idx = fixmeLine - 1;
  const anchor = extractSpecAnchors(content).find(
    (a) => a.line === idx - 1 || a.line === idx - 2,
  );
  const directives = extractTestDirectives(
    content,
    anchor ?? { capability: "", requirementTitle: "", line: idx },
    { line: idx, kind: "fixme" },
  );
  return (
    directives.kind === "single" &&
    directives.directive.kind === "retire" &&
    directives.directive.complete
  );
}

/** Keep the entry when the file or its marker cannot be read: fail safe. */
function fixmeIsRetired(cwd: string, entry: string): boolean {
  const at = entry.lastIndexOf(":");
  if (at < 0) return false;
  const rel = entry.slice(0, at);
  const line = Number.parseInt(entry.slice(at + 1), 10);
  if (!Number.isInteger(line)) return false;
  const full = join(cwd, rel);
  if (!existsSync(full)) return false;
  try {
    return hasValidRetire(readFileSync(full, "utf-8"), line);
  } catch {
    return false;
  }
}

/** New `test.fixme(` lines introduced by this change, as `path:line`. */
export function collectNewFixmes(
  exec: Executor,
  cwd: string,
  changed: Array<{ path: string }>,
): string[] {
  const found: string[] = [];
  const diff = exec("git", ["diff", "-U0", "HEAD", "--", "*.ts"], { cwd, timeoutMs: 30_000 });
  let currentPath = "";
  let currentLine = 0;
  if (diff.exitCode === 0) {
    for (const raw of diff.stdout.split("\n")) {
      if (raw.startsWith("+++ b/")) {
        currentPath = raw.slice(6);
        continue;
      }
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      if (hunk) {
        currentLine = Number.parseInt(hunk[1], 10);
        continue;
      }
      if (raw.startsWith("+") && !raw.startsWith("+++")) {
        if (raw.includes("test.fixme(")) found.push(`${currentPath}:${currentLine}`);
        currentLine++;
      }
    }
  }
  // Untracked test files are not in the diff; scan them whole.
  for (const file of changed) {
    if (!/\.spec\.ts$/.test(file.path)) continue;
    if (found.some((f) => f.startsWith(file.path))) continue;
    const full = join(cwd, file.path);
    if (!existsSync(full)) continue;
    readFileSync(full, "utf-8")
      .split("\n")
      .forEach((line, idx) => {
        if (line.includes("test.fixme(")) found.push(`${file.path}:${idx + 1}`);
      });
  }
  return found.filter((entry) => !fixmeIsRetired(cwd, entry));
}
