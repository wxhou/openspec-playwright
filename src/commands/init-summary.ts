/**
 * Init summary: mode/target line, next steps and editor restart hints. Kept
 * out of init.ts so the command file stays under the 1500-line cap.
 */
import chalk from "chalk";
import type { EditorAdapter } from "./editors.js";
import { slashCommandForAdapter } from "./editors.js";
import type { TemplateTarget } from "../shared/index.js";
import {
  codegraphHintLines,
  detectCodeGraphStatus,
  explainFrontendSignal,
} from "../shared/index.js";
import { printMiniProgramNextSteps } from "./miniprogram.js";
import { printApiNextSteps } from "./api-scaffold.js";
import { printApiSuiteNextSteps } from "./api-suite-scaffold.js";

export interface InitSummaryArgs {
  projectRoot: string;
  mode: "frontend" | "minimal";
  target: TemplateTarget;
  editors: readonly EditorAdapter[];
  frontendSignal: boolean | null;
  readmeGenerated: boolean;
  /** True when the interactive target menu decided the target/mode. */
  selectionMade?: boolean;
  /** Fresh Web + API companion (`--with-api` or the web-api menu choice). */
  withApi?: boolean;
  options: { frontend?: boolean; standards?: string };
}

export function printInitSummary(args: InitSummaryArgs): void {
  const {
    projectRoot,
    mode,
    target,
    editors,
    frontendSignal,
    readmeGenerated,
    selectionMade,
    withApi,
    options,
  } = args;

  // 9. Summary — mode + basis line first (init-minimal-mode: 判定依据透明化;
  // users should be able to spot a misjudgment and correct with --frontend).
  console.log(chalk.blue("\n─── Summary ───"));
  console.log(chalk.green("  ✓ Setup complete!\n"));

  if (mode === "frontend") {
    // A menu choice is the reason; re-detecting would report the signal that
    // the user just overrode (e.g. mini signal behind an explicit Web pick).
    const basis = selectionMade ? "selected" : explainFrontendSignal(projectRoot);
    const targetLabel =
      target === "miniprogram"
        ? " · target: miniprogram"
        : target === "api"
          ? " · target: api"
          : "";
    console.log(
      chalk.green(
        `  Mode: frontend${
          basis ? (selectionMade ? ` (${basis})` : ` (signal: ${basis})`) : ""
        }${targetLabel}`,
      ),
    );
    console.log(chalk.bold("Next steps:"));
    if (target === "miniprogram") {
      printMiniProgramNextSteps(projectRoot);
    } else if (target === "api") {
      printApiNextSteps(projectRoot);
    } else {
      console.log(
        chalk.gray(
          "  1. Install Playwright browsers: npx playwright install chromium",
        ),
      );
      console.log(
        chalk.gray(
          "  2. With your dev server running, smoke-test the scaffold: npx playwright test tests/playwright/seed.spec.ts",
        ),
      );
      console.log(
        chalk.gray(
          "  3. Customize tests/playwright/credentials.yaml with your test user",
        ),
      );
      console.log(
        chalk.gray(
          "  4. Set credentials: export E2E_USERNAME=xxx E2E_PASSWORD=yyy",
        ),
      );
      console.log(
        chalk.gray("  5. Run auth setup: npx playwright test --project=setup"),
      );
      console.log(
        chalk.gray(
          "  6. Page objects: extend tests/playwright/pages/BasePage.ts for shared selectors",
        ),
      );
      if (withApi) {
        console.log(chalk.bold("API companion next steps:"));
        printApiSuiteNextSteps();
      }
    }
  } else {
    // The minimal-mode reason reflects reality: a signal miss, an explicit
    // --no-frontend override, or a menu choice that overrode the signal.
    const reason =
      options.frontend === false
        ? "--no-frontend"
        : selectionMade
          ? "selected"
          : "no frontend signal";
    // Standards install only with an editor target; the summary must not claim
    // them on a --tools none run.
    const minimalInstalled = [
      "tests/README.md",
      ...(editors.length > 0 ? ["employee standards"] : []),
    ];
    console.log(
      chalk.gray(
        `  Mode: minimal (${reason}) — ${minimalInstalled.join(" + ")} installed`,
      ),
    );
    if (options.standards !== undefined && editors.length === 0) {
      console.log(
        chalk.gray(
          "  - No editor selected, so --standards was not applied (use --tools <editor>)",
        ),
      );
    }
    console.log(chalk.bold("Next steps:"));
    // Link the contract doc only when this run generated it — a pre-existing
    // tests/README.md is the user's, not ours.
    console.log(
      chalk.gray(
        readmeGenerated
          ? "  1. Acceptance tests live in tests/ — see tests/README.md for the contract"
          : "  1. Acceptance tests live in tests/ — the contract lives in the employee standards",
      ),
    );
    if (frontendSignal !== true) {
      console.log(
        chalk.gray(
          "  2. If this is a pure API project: run openspec-pw init --api for a zero-browser request scaffold",
        ),
      );
      console.log(
        chalk.gray(
          "  3. If the frontend lives in a subdirectory: run openspec-pw init in that app directory",
        ),
      );
    } else {
      console.log(
        chalk.gray(
          "  2. Added a frontend? Re-run openspec-pw init (or with --frontend) to install the Playwright scaffold",
        ),
      );
    }
  }
  // Optional: CodeGraph hints — suggest `codegraph init` when the CLI is
  // installed but the project is not indexed, or `codegraph sync` to refresh
  // an existing index. Hints only, never setup.
  const cg = detectCodeGraphStatus(projectRoot);
  const hints = codegraphHintLines(cg);
  if (hints.length > 0) {
    console.log(
      chalk.gray(
        `  ${
          mode === "frontend"
            ? target === "api"
              ? 4
              : target === "miniprogram"
                ? 6
                : 7
            : frontendSignal !== true
              ? 4
              : 3
        }. ${hints[0]}`,
      ),
    );
    for (const line of hints.slice(1)) {
      console.log(chalk.gray(`     ${line}`));
    }
  }
  if (mode === "frontend" && editors.length > 0) {
    for (const adapter of editors) {
      const slashCmd = slashCommandForAdapter(adapter);
      console.log(
        chalk.gray(`  • In ${adapter.label}, run: ${slashCmd} <change-name>`),
      );
    }
    console.log(chalk.gray("  • Or: openspec-pw doctor to verify setup\n"));

    console.log(
      chalk.bold(
        `\n  Restart ${editors.map((a) => a.displayName).join(" + ")} to use the updated commands.`,
      ),
    );
  }

  if (mode === "frontend") {
    console.log(chalk.bold("How it works:"));
    console.log(
      chalk.gray("  Your editor's E2E command reads your OpenSpec specs"),
    );
    console.log(
      chalk.gray("  and run Playwright E2E tests through a three-agent pipeline:"),
    );
    console.log(chalk.gray("  Planner → Generator → Healer\n"));
  }
}
