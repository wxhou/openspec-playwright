/**
 * Per-editor artifact removal primitives.
 *
 * Shared by two callers with different output styles:
 *   - `init` (deselect = remove): enumerates the openspec-pw products of
 *     deselected editors, prints one confirmation list, then removes.
 *   - `remove` (full cleanup): calls the same small delete functions
 *     inside its existing section-major loop (all commands → legacy →
 *     rules), so its log order stays unchanged.
 *
 * The enumerate side is strictly read-only — it never prints and never
 * writes — so it doubles as the dry-run source for init's confirm list.
 * The delete side is composed of small single-purpose functions instead of
 * one monolithic `removeAdapterArtifacts` because a monolith would reorder
 * remove's section-major output.
 */
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, rmdirSync } from "fs";
import { dirname, join, basename } from "path";
import { isPathInsideProjectRoot } from "../../shared/path-guard.js";
import chalk from "chalk";
import { buildCommandMeta, type EditorAdapter } from "./types.js";
import { listCommandArtifactPaths } from "./registry.js";
import {
  claudeWrapperStandardsContent,
  fullRulesFile,
  hasCleanableMarkers,
  removeMarkersFromFile,
  wrapperRulesFile,
} from "./project-rules.js";

// ─── Dry enumeration (read-only, never prints) ───────────────────────────

export interface AdapterArtifactInventory {
  /** Existing openspec-pw command/skill artifact paths (project-relative). */
  commandPaths: string[];
  /**
   * Command/skill artifact paths KEPT because a still-selected editor
   * declares the same path (Codex and MiniMax share `.agents/skills`).
   */
  retainedCommandPaths: string[];
  /** True when the adapter's wrapper file (CLAUDE.md / CODEBUDDY.md) holds an openspec-pw wrapper block. */
  hasWrapper: boolean;
  /** True when the adapter's full-standards rules file holds an openspec-pw block. */
  hasFullRules: boolean;
}

/**
 * Command/skill artifact paths still declared by the editors that remain
 * selected. Shared paths (Codex + MiniMax both write
 * `.agents/skills/opsx-<id>/SKILL.md`) must survive deselecting one of them.
 */
export function retainedCommandArtifactPaths(
  selected: readonly EditorAdapter[],
): Set<string> {
  const paths = new Set<string>();
  const meta = buildCommandMeta("");
  for (const adapter of selected) {
    for (const rel of listCommandArtifactPaths(adapter, meta)) {
      paths.add(rel);
    }
  }
  return paths;
}

/** Does the given rules file carry an openspec-pw marker block we could remove? */
function rulesFileHasMarkersForRemoval(
  dest: string | null,
  projectRoot: string,
): boolean {
  if (!dest) return false;
  if (!isPathInsideProjectRoot(projectRoot, dest)) return false;
  if (!existsSync(dest)) return false;
  // A symlinked rules file is never cleaned through — enumeration follows the
  // same guard the removal does.
  if (lstatSync(dest).isSymbolicLink()) return false;
  const content = readFileSync(dest, "utf-8");
  return hasCleanableMarkers(content);
}

/**
 * Enumerate the openspec-pw artifacts one editor owns in this project —
 * command/skill files (incl. extraArtifacts), the claude-only legacy skill
 * dir and wrapper. Read-only and silent: this is the source for init's
 * confirmation list, so it must not write, delete, or print. MCP entries are
 * user-owned and are never part of the removal inventory.
 */
export function enumerateAdapterArtifacts(
  adapter: EditorAdapter,
  projectRoot: string,
  retainedCommandPaths?: ReadonlySet<string>,
): AdapterArtifactInventory {
  const meta = buildCommandMeta("");
  const existingCommandPaths = listCommandArtifactPaths(adapter, meta).filter(
    (rel) => {
      const abs = join(projectRoot, rel);
      return existsSync(abs) && isPathInsideProjectRoot(projectRoot, abs);
    },
  );
  const retainedCommands = retainedCommandPaths
    ? existingCommandPaths.filter((rel) => retainedCommandPaths.has(rel))
    : [];
  const commandPaths = existingCommandPaths.filter(
    (rel) => !retainedCommands.includes(rel),
  );
  const hasWrapper = rulesFileHasMarkersForRemoval(
    wrapperRulesFile(adapter, projectRoot),
    projectRoot,
  );
  const hasFullRules = rulesFileHasMarkersForRemoval(
    fullRulesFile(adapter, projectRoot),
    projectRoot,
  );
  return {
    commandPaths,
    retainedCommandPaths: retainedCommands,
    hasWrapper,
    hasFullRules,
  };
}

/**
 * True when this editor has nothing init could remove. Retained entries are
 * deliberately excluded: an adapter whose only artifacts are shared with a
 * still-selected editor must not trigger a removal confirmation that would
 * delete nothing.
 */
export function isInventoryEmpty(inv: AdapterArtifactInventory): boolean {
  return (
    inv.commandPaths.length === 0 &&
    !inv.hasWrapper &&
    !inv.hasFullRules
  );
}

// ─── Delete functions (small, single-purpose) ────────────────────────────

/** Delete one editor's openspec-pw command/skill files. Returns the removed project-relative paths. */
export function removeAdapterCommandArtifacts(
  adapter: EditorAdapter,
  projectRoot: string,
  onRemoved?: (relPath: string) => void,
  retainedPaths?: ReadonlySet<string>,
  retainedReason = "a selected editor shares this artifact",
): string[] {
  const meta = buildCommandMeta("");
  const removed: string[] = [];
  for (const relPath of listCommandArtifactPaths(adapter, meta)) {
    if (retainedPaths?.has(relPath)) {
      console.log(
        chalk.gray(`  - ${adapter.label}: ${relPath} kept (${retainedReason})`),
      );
      continue;
    }
    const absPath = join(projectRoot, relPath);
    if (!existsSync(absPath)) continue;
    if (!isPathInsideProjectRoot(projectRoot, absPath)) {
      console.log(
        chalk.gray(
          `  - ${adapter.label}: ${relPath} resolves outside the project — skipping`,
        ),
      );
      continue;
    }
    rmSync(absPath);
    cleanupEmptyDirs(dirname(absPath), projectRoot);
    console.log(chalk.green(`  ✓ ${adapter.label}: ${relPath}`));
    removed.push(relPath);
    onRemoved?.(relPath);
  }
  return removed;
}

/**
 * Remove the openspec-pw wrapper block from the adapter's wrapper file
 * (CLAUDE.md for claude, CODEBUDDY.md for codebuddy — adapter-owned
 * territory). Skips symlinked wrappers entirely — writing through the
 * symlink would strip the shared block out of AGENTS.md.
 */
export function removeWrapper(adapter: EditorAdapter, projectRoot: string): string | null {
  const wrapper = wrapperRulesFile(adapter, projectRoot);
  if (!wrapper) return null;
  const dest = wrapper;
  if (!isPathInsideProjectRoot(projectRoot, dest)) return null;
  if (!existsSync(dest)) return null;
  if (lstatSync(dest).isSymbolicLink()) {
    console.log(
      chalk.gray(
        `  - ${basename(wrapper)} is a symlink — skipping wrapper cleanup (would write through to AGENTS.md)`,
      ),
    );
    return null;
  }
  return removeMarkersFromFile(
    dest,
    basename(wrapper),
    claudeWrapperStandardsContent(),
    projectRoot,
  )
    ? basename(wrapper)
    : null;
}

/**
 * Delete empty directories up to (not including) `stopAt`. Shared by the
 * section loop and the per-editor removals.
 */
export function cleanupEmptyDirs(dir: string, stopAt: string): void {
  while (dir !== stopAt && dir.length > stopAt.length) {
    // A symlinked parent resolves outside the project — stop instead of
    // removing directories the project does not own.
    if (!isPathInsideProjectRoot(stopAt, dir)) break;
    try {
      const entries = readdirSync(dir);
      if (entries.length === 0) {
        rmdirSync(dir);
        dir = dirname(dir);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}