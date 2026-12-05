import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { runnerDir, verifyRunner } from "./miniprogram-runner.js";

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
    if (!existsSync(runnerDir(testsDir))) {
      return check(
        false,
        "tests/playwright/runner/ not found (re-run: openspec-pw init --miniprogram)",
      );
    }
    const problems = verifyRunner(testsDir);
    if (problems.length === 0) return check(true, "installed");
    const shown = problems.slice(0, 3).join(", ");
    const more = problems.length > 3 ? `, +${problems.length - 3} more` : "";
    return check(
      false,
      `${problems.length} file(s) differ from the bundled runner: ${shown}${more} (re-run: openspec-pw update)`,
    );
  } catch (error) {
    // A broken install (missing build output) must fail the check, not crash doctor.
    return check(false, (error as Error).message);
  }
}

/**
 * The runner's two wrongly-reinstalled dependencies. Express 5 rejects the
 * route patterns in `DevServer`, and chokidar 4 dropped APIs the watcher uses,
 * so a plain `npm i` breaks the suite without any error until a test runs.
 */
const RUNTIME_MAJORS = [
  { dep: "express", major: 4, why: "Express 5 rejects the runner's route patterns" },
  { dep: "chokidar", major: 3, why: "chokidar 4 dropped APIs the watcher uses" },
] as const;

export function miniProgramRuntimeChecks(projectRoot: string): RunnerDoctorCheck[] {
  const projectRequire = createRequire(join(projectRoot, "package.json"));
  return RUNTIME_MAJORS.map(({ dep, major, why }) => {
    const name = `${dep}-version`;
    let version: string | null = null;
    try {
      const pkgPath = projectRequire.resolve(`${dep}/package.json`);
      version = (JSON.parse(readFileSync(pkgPath, "utf-8")) as { version?: string }).version ?? null;
    } catch {
      // not installed
    }
    if (!version) {
      return {
        category: "Mini Program",
        name,
        ok: false,
        message: `not installed (npm i -D ${dep}@^${major})`,
      };
    }
    if (Number(version.split(".")[0]) === major) {
      return { category: "Mini Program", name, ok: true, message: version };
    }
    return {
      category: "Mini Program",
      name,
      ok: false,
      message: `${version} — requires ^${major} (${why}; npm i -D ${dep}@^${major})`,
    };
  });
}
