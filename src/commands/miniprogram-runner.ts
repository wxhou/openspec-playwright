import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isPathInsideProjectRoot } from "../shared/path-guard.js";

/** Built runner shipped inside this package (`dist/miniprogram-runner`). */
const RUNNER_DIST = fileURLToPath(new URL("../../dist/miniprogram-runner", import.meta.url));
const MANIFEST_NAME = "COPY-MANIFEST";
/** Directory copied into the generated project, relative to tests/playwright. */
export const RUNNER_DIR = "runner";

export interface RunnerManifest {
  toolVersion: string;
  files: Record<string, string>;
}

export interface RunnerSyncResult {
  written: string[];
  refreshed: string[];
  kept: string[];
  removed: string[];
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Manifest paths must stay inside the copied directory; anything else is ignored. */
function isSafeRelative(rel: string): boolean {
  if (!rel || isAbsolute(rel) || rel.includes("\\")) return false;
  const normalized = normalize(rel);
  if (normalized === "." || normalized.startsWith("..") || isAbsolute(normalized)) return false;
  return !normalized.split(sep).includes("..");
}

function parseManifest(raw: string): RunnerManifest | null {
  try {
    const parsed = JSON.parse(raw) as Partial<RunnerManifest>;
    if (typeof parsed.toolVersion !== "string" || !parsed.files || typeof parsed.files !== "object") {
      return null;
    }
    const files: Record<string, string> = {};
    for (const [rel, hash] of Object.entries(parsed.files)) {
      if (typeof hash !== "string" || !isSafeRelative(rel)) return null;
      files[rel] = hash;
    }
    return { toolVersion: parsed.toolVersion, files };
  } catch {
    return null;
  }
}

/** Manifest bundled with this CLI. Throws when the build output is absent. */
export function readBundledManifest(): RunnerManifest {
  const path = join(RUNNER_DIST, MANIFEST_NAME);
  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch {
    throw new Error(
      `内置小程序 runner 缺失（${path}）——请重新安装 openspec-playwright，或在本仓库执行 npm run build`,
    );
  }
  const manifest = parseManifest(raw);
  if (!manifest) throw new Error(`内置 runner 清单无法解析：${path}`);
  return manifest;
}

function readInstalledManifest(runnerDir: string): RunnerManifest | null {
  try {
    return parseManifest(readFileSync(join(runnerDir, MANIFEST_NAME), "utf-8"));
  } catch {
    return null;
  }
}

/** Absolute path of the runner copy inside a project's tests/playwright directory. */
export function runnerDir(testsDir: string): string {
  return join(testsDir, RUNNER_DIR);
}

/**
 * Copy the bundled runner into `testsDir/runner`, refreshing files we wrote
 * earlier and leaving files the user changed alone.
 *
 * A file counts as ours when its hash matches the manifest already in the
 * project; that is what makes an upgrade possible without overwriting edits.
 */
export function syncRunner(testsDir: string, projectRoot: string): RunnerSyncResult {
  const bundled = readBundledManifest();
  const dest = runnerDir(testsDir);
  if (!isPathInsideProjectRoot(projectRoot, dest)) {
    throw new Error(`runner 目标目录不在项目内：${dest}`);
  }
  const previous = readInstalledManifest(dest);
  const result: RunnerSyncResult = { written: [], refreshed: [], kept: [], removed: [] };

  for (const [rel, hash] of Object.entries(bundled.files)) {
    if (!isSafeRelative(rel)) continue;
    const target = join(dest, rel);
    // A symlinked subdirectory could route this write outside the project.
    if (!isPathInsideProjectRoot(projectRoot, target)) {
      result.kept.push(rel);
      continue;
    }
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(RUNNER_DIST, rel), target);
      result.written.push(rel);
      continue;
    }
    const current = sha256(target);
    if (current === hash) continue;
    if (previous && previous.files[rel] === current) {
      cpSync(join(RUNNER_DIST, rel), target);
      result.refreshed.push(rel);
      continue;
    }
    result.kept.push(rel);
  }

  for (const [rel, hash] of Object.entries(previous?.files ?? {})) {
    if (rel in bundled.files || !isSafeRelative(rel)) continue;
    const target = join(dest, rel);
    if (!isPathInsideProjectRoot(projectRoot, target)) {
      result.kept.push(rel);
      continue;
    }
    if (!existsSync(target)) continue;
    if (sha256(target) === hash) {
      rmSync(target, { force: true });
      result.removed.push(rel);
    } else {
      result.kept.push(rel);
    }
  }

  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, MANIFEST_NAME), `${JSON.stringify(bundled, null, 2)}\n`);
  return result;
}

/** Files in the installed copy that no longer match the bundled manifest. */
export function verifyRunner(testsDir: string): string[] {
  const bundled = readBundledManifest();
  const dest = runnerDir(testsDir);
  const problems: string[] = [];
  for (const [rel, hash] of Object.entries(bundled.files)) {
    const target = join(dest, rel);
    if (!existsSync(target) || !statSync(target).isFile()) {
      problems.push(`${rel} (missing)`);
      continue;
    }
    if (sha256(target) !== hash) problems.push(`${rel} (modified)`);
  }
  return problems;
}

/**
 * Split the installed runner into files this tool owns (hash matches the
 * installed manifest) and files the user changed. Paths are relative to the
 * project root. Only a copy that still carries our manifest is considered.
 */
export function planRunnerRemoval(
  testsDir: string,
  projectRoot: string,
): { remove: string[]; keep: string[] } {
  const dest = runnerDir(testsDir);
  const plan = { remove: [] as string[], keep: [] as string[] };
  const installed = readInstalledManifest(dest);
  if (!installed || !isPathInsideProjectRoot(projectRoot, dest)) return plan;
  for (const [rel, hash] of Object.entries(installed.files)) {
    if (!isSafeRelative(rel)) continue;
    const target = join(dest, rel);
    if (!isPathInsideProjectRoot(projectRoot, target)) continue;
    if (!existsSync(target) || !statSync(target).isFile()) continue;
    (sha256(target) === hash ? plan.remove : plan.keep).push(relative(projectRoot, target));
  }
  return plan;
}

export interface RunnerRemoval {
  removed: string[];
  kept: string[];
  directoryRemoved: boolean;
}

/**
 * Delete runner files that still match the installed manifest. The manifest
 * itself goes only when nothing is left to keep, so a kept file keeps its
 * provenance for a later `update`.
 */
export function removeRunner(testsDir: string, projectRoot: string): RunnerRemoval {
  const plan = planRunnerRemoval(testsDir, projectRoot);
  for (const rel of plan.remove) rmSync(join(projectRoot, rel), { force: true });
  const dest = runnerDir(testsDir);
  let directoryRemoved = false;
  if (plan.keep.length === 0 && plan.remove.length > 0) {
    rmSync(join(dest, MANIFEST_NAME), { force: true });
    pruneEmptyDirs(dest);
    directoryRemoved = !existsSync(dest);
  }
  return { removed: plan.remove, kept: plan.keep, directoryRemoved };
}

function pruneEmptyDirs(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) pruneEmptyDirs(join(dir, entry.name));
  }
  try {
    rmdirSync(dir); // fails while the directory still holds files
  } catch {
    // user content stays
  }
}
