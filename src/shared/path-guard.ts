import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";

/**
 * Resolve `target` through symlinks, appending any missing path tail to its
 * nearest existing ancestor. Returns null for a dangling symlink or an
 * uninspectable path.
 */
export function resolvePathRealPath(target: string): string | null {
  let probe = resolve(target);
  const tail: string[] = [];
  while (true) {
    try {
      lstatSync(probe);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return null;
      const parent = dirname(probe);
      if (parent === probe) return null;
      tail.push(basename(probe));
      probe = parent;
      continue;
    }
    try {
      const real = realpathSync(probe);
      return tail.length > 0 ? resolve(real, ...tail.reverse()) : real;
    } catch {
      return null;
    }
  }
}

/**
 * True when `target` resolves inside `root` after symlinks. Missing tails are
 * resolved through their nearest existing ancestor, so a write to a file that
 * does not exist yet is allowed only when its directory is inside the root.
 * A dangling symlink on the path fails the check: writing through it would
 * create or rewrite the link's target outside the project. Guards removals
 * against symlinked parents (e.g. a shared `.claude/` checkout) deleting or
 * rewriting files outside the project.
 */
export function isPathInsideProjectRoot(root: string, target: string): boolean {
  try {
    const realRoot = realpathSync(root);
    const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep;
    const realTarget = resolvePathRealPath(target);
    return (
      realTarget !== null &&
      (realTarget === realRoot || realTarget.startsWith(prefix))
    );
  } catch {
    return false;
  }
}
