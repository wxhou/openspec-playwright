import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  compareVersions,
  readBundledManifest,
  readInstalledManifest,
  runnerDir,
  verifyRunner,
} from "./miniprogram-runner.js";

export interface RunnerDoctorCheck {
  category: string;
  name: string;
  ok: boolean;
  message: string;
}

/** Does `tests/playwright/runner/` still match the manifest bundled with this CLI? */
export function miniProgramRunnerCheck(projectRoot: string): RunnerDoctorCheck {
  const testsDir = join(projectRoot, "tests", "playwright");
  const check = (ok: boolean, message: string): RunnerDoctorCheck => ({
    category: "Mini Program",
    name: "wxa-runner",
    ok,
    message,
  });
  try {
    const dest = runnerDir(testsDir);
    if (!existsSync(dest)) {
      return check(
        false,
        "tests/playwright/runner/ not found (re-run: openspec-pw init --miniprogram)",
      );
    }
    const installed = readInstalledManifest(dest);
    // `update` refuses to touch a copy written by a newer CLI, so it cannot be
    // the remedy there. An unorderable version is also left alone.
    const newer =
      installed &&
      !(compareVersions(readBundledManifest().toolVersion, installed.toolVersion) >= 0)
        ? installed.toolVersion
        : null;
    const updateHint = newer
      ? `written by openspec-playwright ${newer}; upgrade this CLI to refresh it`
      : "re-run: openspec-pw update";
    const problems = verifyRunner(testsDir);
    const groups = { missing: [] as string[], outdated: [] as string[], modified: [] as string[] };
    for (const problem of problems) groups[problem.kind].push(problem.rel);
    const show = (rels: string[]) =>
      `${rels.slice(0, 3).join(", ")}${rels.length > 3 ? `, +${rels.length - 3} more` : ""}`;
    const parts: string[] = [];
    if (!installed) {
      // Without the manifest `update` and `remove` cannot tell tool files from
      // user files, so this must not stay a green check.
      parts.push(`COPY-MANIFEST missing or unreadable (${updateHint})`);
    }
    if (groups.missing.length > 0) {
      parts.push(`${groups.missing.length} missing: ${show(groups.missing)} (${updateHint})`);
    }
    if (groups.outdated.length > 0) {
      parts.push(`${groups.outdated.length} outdated: ${show(groups.outdated)} (${updateHint})`);
    }
    if (groups.modified.length > 0) {
      parts.push(
        `${groups.modified.length} modified: ${show(groups.modified)} (restore it with git checkout, or delete it and re-run openspec-pw init --miniprogram)`,
      );
    }
    if (parts.length === 0) return check(true, "installed");
    return check(false, parts.join("; "));
  } catch (error) {
    // A broken install (missing build output) must fail the check, not crash doctor.
    return check(false, (error as Error).message);
  }
}

/**
 * Dependencies the runner requires at load time. Express 5 rejects the route
 * patterns in `DevServer`, chokidar 4 dropped APIs the watcher uses, and a
 * missing `ws` or `esbuild` fails the first test with `Cannot find module`.
 * `less` / `sass` are loaded on demand only by style compilation.
 */
interface RuntimeDep {
  dep: string;
  /** Breaking major to pin; omitted when only presence matters (esbuild is 0.x). */
  major?: number;
  why?: string;
}

const RUNTIME_DEPS: RuntimeDep[] = [
  { dep: "express", major: 4, why: "Express 5 rejects the runner's route patterns" },
  { dep: "chokidar", major: 3, why: "chokidar 4 dropped APIs the watcher uses" },
  { dep: "ws", major: 8, why: "the dev server uses the ws 8 API" },
  { dep: "esbuild", why: "the compiler requires esbuild at load time" },
];

export function miniProgramRuntimeChecks(projectRoot: string): RunnerDoctorCheck[] {
  // Resolve from the runner entry, not the project root: a nested node_modules
  // next to tests/playwright would otherwise be invisible to this check.
  const entry = join(runnerDir(join(projectRoot, "tests", "playwright")), "playwright.cjs");
  const projectRequire = createRequire(entry);
  return RUNTIME_DEPS.map(({ dep, major, why }) => {
    const name = `${dep}-version`;
    const install = major ? `npm i -D ${dep}@^${major}` : `npm i -D ${dep}`;
    let version: string | null = null;
    try {
      const pkgPath = projectRequire.resolve(`${dep}/package.json`);
      version = (JSON.parse(readFileSync(pkgPath, "utf-8")) as { version?: string }).version ?? null;
    } catch {
      // not installed
    }
    if (!version) {
      return { category: "Mini Program", name, ok: false, message: `not installed (${install})` };
    }
    if (major === undefined || Number(version.split(".")[0]) === major) {
      return { category: "Mini Program", name, ok: true, message: version };
    }
    return {
      category: "Mini Program",
      name,
      ok: false,
      message: `${version} — requires ^${major} (${why}; ${install})`,
    };
  });
}
