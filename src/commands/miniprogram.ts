import { existsSync, readFileSync, writeFileSync } from "fs";
import { readFile } from "fs/promises";
import { join } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";
import {
  configHasWxaProject,
  hasApiArtifacts,
  hasMiniProgramArtifacts,
  resolveBuildCommand,
  resolvePageManifest,
  resolveProjectTarget,
  resolveWxaProject,
  type TemplateTarget,
} from "../shared/index.js";
import { legacyRunnerImports, syncRunner } from "./miniprogram-runner.js";

const TEMPLATE_DIR = fileURLToPath(new URL("../../templates", import.meta.url));

/**
 * Files that make a project a Web scaffold. The mini-program target must not
 * run against them: init skips existing files, so it would add `wxa-test.ts`
 * (the e2e target marker) while leaving the Web config and BasePage in place.
 */
export function webScaffoldConflicts(projectRoot: string): string[] {
  const conflicts: string[] = [];
  // A config counts as the mini scaffold only when it configures the runner
  // (`wxaProject:`); a web config that merely mentions the word must not
  // slip past this check.
  for (const ext of ["ts", "js", "mjs", "mts"]) {
    const rel = `playwright.config.${ext}`;
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) continue;
    try {
      if (!configHasWxaProject(readFileSync(abs, "utf-8"))) conflicts.push(rel);
    } catch {
      conflicts.push(rel);
    }
  }
  // Any listed marker means the file already belongs to the mini scaffold.
  const checks: Array<[string, string[]]> = [
    [
      join("tests", "playwright", "seed.spec.ts"),
      ["./wxa-test", "@open-wxa/wxa-runner-playwright", "./runner/playwright"],
    ],
    [join("tests", "playwright", "pages", "BasePage.ts"), ["miniProgram"]],
  ];
  for (const [rel, markers] of checks) {
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) continue;
    try {
      const content = readFileSync(abs, "utf-8");
      if (!markers.some((marker) => content.includes(marker))) conflicts.push(rel);
    } catch {
      conflicts.push(rel);
    }
  }
  return conflicts;
}

/**
 * Refuse a half migration before init writes anything. Only frontend mode
 * writes a Playwright scaffold, so a minimal-mode refresh is never blocked.
 */
export function assertScaffoldCompatible(
  projectRoot: string,
  target: TemplateTarget,
  mode: "frontend" | "minimal",
  explicitWeb: boolean,
): void {
  if (mode !== "frontend") return;
  if (target === "api") {
    // The API marker is the API's own scaffold and must not count as a Web
    // conflict. Only a second target scaffold alongside it is a real conflict.
    if (hasApiArtifacts(projectRoot)) {
      if (hasMiniProgramArtifacts(projectRoot)) {
        throw new Error(
          "Existing mini-program Playwright scaffold detected alongside the API scaffold. " +
            "A project cannot carry both targets. Move or delete the mini-program scaffold " +
            "(keep your tests), then re-run `openspec-pw init --api`.",
        );
      }
      return;
    }
    if (hasMiniProgramArtifacts(projectRoot)) {
      throw new Error(
        "Existing mini-program Playwright scaffold detected (tests/playwright/wxa-test.ts or wxaProject). " +
          "Re-running init cannot convert it in place. Move or delete the mini-program scaffold " +
          "(keep your tests), then run `openspec-pw init --api` again.",
      );
    }
    const conflicts = webScaffoldConflicts(projectRoot);
    if (conflicts.length > 0) {
      throw new Error(
        `Existing web Playwright scaffold detected (${conflicts.join(", ")}). ` +
          "Re-running init cannot convert it in place. Move or delete these files " +
          "(keep your tests), then run `openspec-pw init --api` again.",
      );
    }
    return;
  }
  if (target === "miniprogram") {
    const conflicts = webScaffoldConflicts(projectRoot);
    if (conflicts.length > 0) {
      throw new Error(
        `Existing web Playwright scaffold detected (${conflicts.join(", ")}). ` +
          "Re-running init cannot convert it in place. Move or delete these files " +
          "(keep your tests), then run `openspec-pw init --miniprogram` again.",
      );
    }
    return;
  }
  if (explicitWeb && resolveProjectTarget(projectRoot) === "miniprogram") {
    throw new Error(
      "Existing mini-program Playwright scaffold detected (tests/playwright/wxa-test.ts or wxaProject). " +
        "`--no-miniprogram` cannot convert it in place. Move or delete the mini-program scaffold " +
        "(keep your tests), then re-run `openspec-pw init`.",
    );
  }
  if (explicitWeb && resolveProjectTarget(projectRoot) === "api") {
    throw new Error(
      "Existing API Playwright scaffold detected (tests/playwright/api-client.ts). " +
        "`--no-miniprogram` cannot convert it in place. Move or delete the API scaffold " +
        "(keep your tests), then re-run `openspec-pw init`.",
    );
  }
}

export function printMiniConfigHint() {
  console.log(
    chalk.gray(
      "    Compare with templates/miniprogram/playwright.config.ts, or delete it and re-run `openspec-pw init`",
    ),
  );
}

export async function generateMiniProgramScaffold(projectRoot: string, testsDir: string) {
  const manifest = resolvePageManifest(projectRoot);
  const seedPath = join(testsDir, "seed.spec.ts");
  if (existsSync(seedPath)) {
    console.log(chalk.gray("  - seed.spec.ts already exists, skipping"));
  } else {
    const template = await readFile(
      join(TEMPLATE_DIR, "miniprogram", "seed.spec.ts"),
      "utf-8",
    );
    const homePage = manifest.homePage ?? "";
    // A missing manifest must not turn into a guessed path: skip with the
    // real reason instead of failing with "No tests found".
    const skipLine = manifest.homePage
      ? ""
      : `test.skip(true, ${JSON.stringify(manifest.reason ?? "page manifest unavailable")});`;
    const content = template
      .replace("__HOME_PAGE__", homePage)
      .replace("// __SKIP_LINE__", skipLine);
    writeFileSync(seedPath, content);
    console.log(chalk.green("  ✓ Generated: tests/playwright/seed.spec.ts"));
    if (!manifest.homePage) {
      console.log(
        chalk.yellow(
          `  ⚠ Page manifest unavailable — seed is skipped: ${manifest.reason}`,
        ),
      );
    }
  }

  for (const [srcName, destName, label] of [
    ["wxa-test.ts", "wxa-test.ts", "tests/playwright/wxa-test.ts"],
    ["wxa.setup.ts", "wxa.setup.ts", "tests/playwright/wxa.setup.ts"],
    ["tests-readme.md", "README.md", "tests/playwright/README.md"],
  ] as const) {
    const dest = join(testsDir, destName);
    if (existsSync(dest)) {
      console.log(chalk.gray(`  - ${label} already exists, skipping`));
      continue;
    }
    writeFileSync(dest, readFileSync(join(TEMPLATE_DIR, "miniprogram", srcName)));
    console.log(chalk.green(`  ✓ Generated: ${label}`));
  }

  syncAndPrintRunner(testsDir, projectRoot, "init");

  console.log(
    chalk.gray(
      "  (Auth and login state live in wxa.setup.ts; no auth.setup.ts or credentials.yaml for this target)",
    ),
  );
  console.log(
    chalk.gray(
      "  (Browser runs use base library 3.7.0 — passing here is not proof of real-device behavior)",
    ),
  );
}

/**
 * Copy the bundled runner and report what changed. `init` and `update` share
 * the ownership rules; only the wording differs.
 */
export function syncAndPrintRunner(
  testsDir: string,
  projectRoot: string,
  mode: "init" | "update",
) {
  const synced = syncRunner(testsDir, projectRoot);
  const touched = synced.written.length + synced.refreshed.length;
  if (mode === "init") {
    console.log(
      touched > 0
        ? chalk.green(`  ✓ Generated: tests/playwright/runner (${touched} files)`)
        : chalk.gray("  - tests/playwright/runner already up to date, skipping"),
    );
    if (synced.removed.length > 0) {
      console.log(chalk.gray(`  - Removed ${synced.removed.length} stale runner file(s)`));
    }
  } else {
    if (touched > 0) {
      console.log(chalk.green(`  ✓ tests/playwright/runner: ${touched} file(s) synced`));
    }
    if (synced.removed.length > 0) {
      console.log(
        chalk.gray(`  - tests/playwright/runner: ${synced.removed.length} stale file(s) removed`),
      );
    }
  }
  if (synced.kept.length > 0) {
    console.log(
      chalk.yellow(
        `  ⚠ tests/playwright/runner: ${synced.kept.length} modified file(s) kept: ${synced.kept.join(", ")}`,
      ),
    );
  }
  if (synced.downgradeFrom) {
    console.log(
      chalk.yellow(
        `  ⚠ tests/playwright/runner was written by openspec-playwright ${synced.downgradeFrom} — left untouched; upgrade this CLI to refresh it`,
      ),
    );
  }
  const legacy = legacyRunnerImports(testsDir, projectRoot);
  if (legacy.length > 0) {
    console.log(
      chalk.yellow(
        legacy
          .map(
            ({ file, runnerSpecifier }) =>
              `  ⚠ ${file} still imports @open-wxa/wxa-runner-*; import test/expect from ${runnerSpecifier}/playwright.cjs and defineSetup from ${runnerSpecifier}/setup.cjs`,
          )
          .join("\n"),
      ),
    );
  }
  return synced;
}

/** Explains what the generated CI does about building, for the mini target. */
export function printMiniWorkflowHint(projectRoot: string, buildCommand: string | null) {
  if (buildCommand) {
    console.log(
      chalk.gray(
        `  Mini-program target: workflow installs Google Chrome and runs \`${buildCommand}\` before tests.`,
      ),
    );
    return;
  }
  const output = resolveWxaProject(projectRoot);
  console.log(
    chalk.gray(
      output.exists
        ? "  Mini-program target: workflow installs Google Chrome; no build script found, and the resolved output already exists — no build step needed."
        : "  Mini-program target: workflow installs Google Chrome; no build script found — add the build step manually before tests.",
    ),
  );
}

/** Writes the mini variant of `playwright.config.ts` with its resolved project path. */
export function generateMiniPlaywrightConfig(
  projectRoot: string,
  configSrc: string,
  configDest: string,
) {
  const wxa = resolveWxaProject(projectRoot);
  const content = readFileSync(configSrc, "utf-8").replace(
    "__WXA_PROJECT__",
    wxa.projectPath,
  );
  writeFileSync(configDest, content);
  console.log(chalk.green("  ✓ Generated: playwright.config.ts"));
  console.log(chalk.gray(`  wxaProject: ${wxa.projectPath} (${wxa.source})`));
  if (!wxa.exists) {
    const build = resolveBuildCommand(projectRoot);
    console.log(
      chalk.yellow(
        `  ⚠ Mini-program output not found — build first${build ? `: ${build}` : ""}`,
      ),
    );
  }
  console.log(
    chalk.gray(
      "  (Each worker starts its own wxa-runner server; no webServer block is needed)",
    ),
  );
}

export function printMiniProgramNextSteps(projectRoot: string) {
  console.log(
    chalk.gray(
      "  1. Install deps: npm i -D @playwright/test@^1.65 chokidar@^3 express@^4 esbuild less sass ws",
    ),
  );
  console.log(
    chalk.gray(
      "     Without WeChat DevTools (CI/Linux), also install: npm i -D @open-wxa/wxa-baselib miniprogram-compiler",
    ),
  );
  console.log(
    chalk.gray(
      "     tests/playwright/runner/ is already in the project — the runner itself needs no install",
    ),
  );
  console.log(
    chalk.gray("  2. Install Google Chrome: npx playwright install chrome"),
  );
  const build = resolveBuildCommand(projectRoot);
  const output = resolveWxaProject(projectRoot);
  console.log(
    chalk.gray(
      build
        ? `  3. Build the mini program: ${build}`
        : output.exists
          ? "  3. No build step needed — the mini program runs from its resolved output"
          : "  3. Build the mini program output (mp-weixin) before running tests",
    ),
  );
  console.log(
    chalk.gray(
      "  4. Preset login state or mocks in tests/playwright/wxa.setup.ts",
    ),
  );
  console.log(
    chalk.gray(
      "  5. Page objects: extend tests/playwright/pages/BasePage.ts for shared selectors",
    ),
  );
}
