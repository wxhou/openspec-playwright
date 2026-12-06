import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  unlinkSync,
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
  /** Set when the project copy came from a newer CLI; nothing was touched. */
  downgradeFrom?: string;
}

interface ParsedVersion {
  core: [number, number, number];
  /** Semver prerelease identifiers; null for a release version. */
  pre: string[] | null;
}

/** `x.y.z` with an optional `-prerelease` suffix. */
function parseVersion(version: string): ParsedVersion | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version);
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split(".") : null,
  };
}

function comparePrerelease(a: string[], b: string[]): number {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff > 0 ? 1 : -1;
      continue;
    }
    // Numeric identifiers sort below alphanumeric ones (semver).
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/**
 * Compare two CLI versions. A prerelease sorts below its release; unparseable
 * versions return NaN so callers refuse to overwrite rather than guess.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return Number.NaN;
  for (let i = 0; i < 3; i++) {
    const diff = pa.core[i] - pb.core[i];
    if (diff !== 0) return diff;
  }
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return comparePrerelease(pa.pre, pb.pre);
}

/** Copy through a sibling temp file so a crash cannot leave a truncated file. */
function copyFileAtomic(src: string, dest: string): void {
  const tmp = `${dest}.${process.pid}.tmp`;
  try {
    copyFileSync(src, tmp);
    renameSync(tmp, dest);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // temp file never created
    }
    throw error;
  }
}

function writeFileAtomic(dest: string, contents: string): void {
  const tmp = `${dest}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, contents);
    renameSync(tmp, dest);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // temp file never created
    }
    throw error;
  }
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

export function readInstalledManifest(runnerDir: string): RunnerManifest | null {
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

  // An older CLI must not silently downgrade a copy written by a newer one.
  // An unorderable version counts as newer: leaving the copy alone is safe.
  if (previous && !(compareVersions(bundled.toolVersion, previous.toolVersion) >= 0)) {
    return { ...result, downgradeFrom: previous.toolVersion };
  }
  const verified = new Set<string>();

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
      copyFileAtomic(join(RUNNER_DIST, rel), target);
      result.written.push(rel);
      verified.add(rel);
      continue;
    }
    const current = sha256(target);
    if (current === hash) {
      verified.add(rel);
      continue;
    }
    if (previous && previous.files[rel] === current) {
      copyFileAtomic(join(RUNNER_DIST, rel), target);
      result.refreshed.push(rel);
      verified.add(rel);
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

  // A copy with no usable manifest has unknown provenance. Claim only files
  // that verifiably match the bundle; otherwise the new manifest would let a
  // later update mistake old content for a copy this CLI wrote.
  const files = previous
    ? bundled.files
    : Object.fromEntries(Object.entries(bundled.files).filter(([rel]) => verified.has(rel)));
  mkdirSync(dest, { recursive: true });
  writeFileAtomic(
    join(dest, MANIFEST_NAME),
    `${JSON.stringify({ toolVersion: bundled.toolVersion, files }, null, 2)}\n`,
  );
  return result;
}

export interface RunnerProblem {
  rel: string;
  /** missing: file gone; outdated: untouched copy from an older CLI; modified: user edit. */
  kind: "missing" | "outdated" | "modified";
}

/**
 * Files in the installed copy that no longer match the bundled manifest. The
 * project's own manifest distinguishes an untouched older copy (update fixes
 * it) from a local edit (update deliberately keeps it).
 */
export function verifyRunner(testsDir: string): RunnerProblem[] {
  const bundled = readBundledManifest();
  const dest = runnerDir(testsDir);
  const installed = readInstalledManifest(dest);
  const problems: RunnerProblem[] = [];
  for (const [rel, hash] of Object.entries(bundled.files)) {
    const target = join(dest, rel);
    if (!existsSync(target) || !statSync(target).isFile()) {
      problems.push({ rel, kind: "missing" });
      continue;
    }
    const current = sha256(target);
    if (current === hash) continue;
    problems.push({
      rel,
      kind: installed?.files[rel] === current ? "outdated" : "modified",
    });
  }
  // Files dropped from the bundled manifest: an untouched copy is stale.
  for (const [rel, hash] of Object.entries(installed?.files ?? {})) {
    if (rel in bundled.files) continue;
    const target = join(dest, rel);
    if (!existsSync(target)) continue;
    problems.push({
      rel,
      kind: sha256(target) === hash ? "outdated" : "modified",
    });
  }
  return problems;
}

const LEGACY_RUNNER_IMPORT = "@open-wxa/wxa-runner";

/**
 * Generated files that still import the retired registry packages. Migration
 * is manual (the user may have edited them), so callers report the list.
 */
export interface LegacyRunnerImport {
  /** Project-relative path of the file that still imports a retired package. */
  file: string;
  /** Runner directory relative to that file, e.g. `./runner` or `../runner`. */
  runnerSpecifier: string;
}

export function legacyRunnerImports(
  testsDir: string,
  projectRoot: string,
): LegacyRunnerImport[] {
  const candidates = [
    join(projectRoot, "playwright.config.ts"),
    join(testsDir, "wxa-test.ts"),
    join(testsDir, "wxa.setup.ts"),
    join(testsDir, "pages", "BasePage.ts"),
  ];
  const found: LegacyRunnerImport[] = [];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      if (!readFileSync(file, "utf-8").includes(LEGACY_RUNNER_IMPORT)) continue;
      const specifier = relative(dirname(file), runnerDir(testsDir))
        .split(sep)
        .join("/");
      found.push({
        file: relative(projectRoot, file).split(sep).join("/"),
        runnerSpecifier: specifier.startsWith(".") ? specifier : `./${specifier}`,
      });
    } catch {
      // unreadable → not evidence
    }
  }
  return found;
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
