/**
 * `openspec-pw add api`: additive companion installation. Never edits the Web
 * config or its tests; a second run backfills missing files and keeps every
 * existing file's content.
 */
import chalk from "chalk";
import { hasApiCompanion } from "../shared/app-detect.js";
import {
  apiSuiteInstallRefusal,
  printApiSuiteNextSteps,
  printWorkflowMigrationHint,
  writeApiSuiteScaffold,
} from "./api-suite-scaffold.js";

export async function addApiSuite(): Promise<number> {
  const projectRoot = process.cwd();
  const refusal = apiSuiteInstallRefusal(projectRoot);
  if (refusal) {
    console.error(chalk.red(`\n  ✗ ${refusal}\n`));
    return 1;
  }

  const repairing = hasApiCompanion(projectRoot);
  console.log(
    chalk.blue(
      `\n─── ${repairing ? "Repairing" : "Installing"} API companion ───`,
    ),
  );
  const result = writeApiSuiteScaffold(projectRoot);
  console.log(
    chalk.green(
      `\n  ✓ API companion ${repairing ? "repaired" : "installed"} — ${result.written.length} written, ${result.kept.length} kept\n`,
    ),
  );
  printApiSuiteNextSteps();
  printWorkflowMigrationHint(projectRoot);
  return 0;
}
