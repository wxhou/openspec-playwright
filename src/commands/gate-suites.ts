/**
 * Per-suite E2E planning for the gate. Kept out of gate.ts (1500-line cap):
 * the planner is pure path/command resolution; running and reporting stay in
 * gate.ts.
 */
import { existsSync } from "fs";
import { join, relative } from "path";
import {
  API_SUITE_CONFIG,
  API_SUITE_ROOT,
  WEB_SUITE_ROOT,
  hasApiCompanion,
} from "../shared/index.js";

export interface E2eSuitePlan {
  cmd: string;
  args: string[];
}

export interface E2eSuiteExecution {
  id: "web" | "api";
  label: string;
  plan: E2eSuitePlan;
}

export interface E2ePlanSet {
  suites: E2eSuiteExecution[];
  skip?: string;
  error?: string;
}

function playwrightTestPlan(
  projectRoot: string,
  config: string | null,
  testDir: string,
): E2eSuitePlan {
  const args = ["playwright", "test"];
  if (config) args.push("--config", relative(projectRoot, config));
  args.push(relative(projectRoot, testDir));
  return { cmd: "npx", args };
}

/**
 * One `e2e` check, per-suite applicability. A companion runs the API suite
 * only when `tests/api/changes/<change>/` exists and the Web suite only when
 * `tests/playwright/changes/<change>/` exists, API first when both apply.
 * A change with neither directory is skipped here; the gate's false-green
 * guard turns that into a failure when the delta spec still has scenarios.
 */
export function planE2eSuites(
  projectRoot: string,
  change: string,
  webConfig: string | null,
): E2ePlanSet {
  const webDir = join(projectRoot, WEB_SUITE_ROOT, "changes", change);
  const webApplicable = existsSync(webDir);

  if (!hasApiCompanion(projectRoot)) {
    if (!webConfig) {
      return { suites: [], skip: "no playwright config at project root" };
    }
    if (!webApplicable) {
      return { suites: [], skip: "no test directory for this change" };
    }
    return {
      suites: [
        {
          id: "web",
          label: "Web",
          plan: playwrightTestPlan(projectRoot, null, webDir),
        },
      ],
    };
  }

  const apiConfig = join(projectRoot, API_SUITE_CONFIG);
  const apiDir = join(projectRoot, API_SUITE_ROOT, "changes", change);
  const suites: E2eSuiteExecution[] = [];

  if (existsSync(apiDir)) {
    if (!existsSync(apiConfig)) {
      return {
        suites: [],
        error: `API suite config ${API_SUITE_CONFIG} is missing (run: openspec-pw update)`,
      };
    }
    suites.push({
      id: "api",
      label: "API",
      plan: playwrightTestPlan(projectRoot, apiConfig, apiDir),
    });
  }
  if (webApplicable) {
    if (!webConfig) {
      return { suites: [], error: "Web suite config playwright.config.* is missing" };
    }
    suites.push({
      id: "web",
      label: "Web",
      plan: playwrightTestPlan(projectRoot, null, webDir),
    });
  }
  if (suites.length === 0) {
    return { suites: [], skip: "no test directory for this change" };
  }
  return { suites };
}
