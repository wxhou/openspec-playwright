// Restore caller's working directory (passed from wrapper via env var).
// This ensures init/git/file operations use the user's directory, not the global package dir.
if (process.env.OPENSPE_PW_CWD) {
  process.chdir(process.env.OPENSPE_PW_CWD);
}

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { Command } from "commander";
import chalk from "chalk";
import { validateLanguageFlag } from "./shared/standards-language.js";
import { validateStandardsFlag } from "./shared/standards-profile.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(
  readFileSync(join(__dirname, "../package.json"), "utf-8"),
);

const program = new Command();

program
  .name("openspec-pw")
  .description("OpenSpec + Playwright E2E verification setup tool")
  .version(pkg.version)
  .option("-v", "output the version number (alias for --version)")
  .enablePositionalOptions();

program.on("option:v", () => {
  console.log(pkg.version);
  process.exit(0);
});

program
  .command("init")
  .description(
    "Initialize OpenSpec + Playwright E2E integration in the current project",
  )
  .option("-c, --change <name>", "default change name", "default")
  .option("--ci", "generate GitHub Actions CI workflow")
  .option(
    "--tools <tools>",
    'Select editors to configure non-interactively: "all", "none", or a comma-separated list (claude,opencode,cline,cursor,pi,omp,codebuddy,minimax,dsh,gemini,qwen,github-copilot,roocode,trae,codex,kimi; oh-my-pi aliases omp, minimax-code aliases minimax)',
  )
  .option(
    "--frontend",
    "force frontend mode (full Playwright scaffold) even when no frontend signal is detected",
  )
  .option(
    "--no-frontend",
    "force minimal mode (tests dir + employee standards only) even when a frontend signal is detected",
  )
  .option(
    "--miniprogram",
    "force the WeChat Mini Program target (bundled runner scaffold) even when no mini-program signal is detected",
  )
  .option(
    "--no-miniprogram",
    "force the web target even when a mini-program signal is detected",
  )
  .option(
    "--api",
    "generate a browserless API-target scaffold (Playwright request fixture) instead of the web scaffold",
  )
  .option(
    "--with-api",
    "generate a fresh Web scaffold plus the additive browserless API companion suite",
  )
  .option(
    "--rule-files",
    "install per-editor rules copies (GEMINI.md, CLAUDE.md wrapper, …); default follows the recorded opt-out",
  )
  .option(
    "--no-rule-files",
    "skip per-editor rules copies and clean existing ones; AGENTS.md standards are still installed",
  )
  .option(
    "--lint-config",
    "generate/adjust ESLint and ruff config for the swallow-error checklist (opt-in)",
  )
  .option(
    "--hook [tier]",
    'install a Claude Code Stop hook that runs the gate (tier: "static" (default) or "full")',
  )
  .option("--no-hook", "remove the openspec-pw Stop hook")
  .option(
    "--git-hook [tier]",
    'install a git pre-push hook that runs the gate (tier: "static" (default) or "full")',
  )
  .option("--no-git-hook", "remove the openspec-pw git pre-push hook")
  .option(
    "--auto-pipeline",
    "generate .github/workflows/openspec-auto.yml (gate on PRs, headless agent on label/dispatch)",
  )
  .option(
    "--lang <lang>",
    'employee standards language: "zh" or "en" (default: keep installed, else system language)',
  )
  .option(
    "--standards <profile>",
    'employee standards profile: "general" or "ml" (default: keep installed, else general)',
  )
  .action(async (opts) => {
    // Raw-argv check, before any import or write: commander's .conflicts()
    // cannot tell --miniprogram from --no-miniprogram (same attribute) and
    // exits 1, while the CLI contract for invalid flag combinations is 2.
    const argv = process.argv.slice(2);
    const bothMini = argv.includes("--miniprogram") && argv.includes("--no-miniprogram");
    const miniNoFrontend = argv.includes("--miniprogram") && argv.includes("--no-frontend");
    const apiConflict =
      argv.includes("--api") &&
      [
        "--miniprogram",
        "--no-miniprogram",
        "--no-frontend",
      ].some((flag) => argv.includes(flag));
    const withApiConflict =
      argv.includes("--with-api") &&
      [
        "--api",
        "--miniprogram",
        "--no-miniprogram",
        "--no-frontend",
      ].some((flag) => argv.includes(flag));
    if (bothMini || miniNoFrontend || apiConflict || withApiConflict) {
      console.error(
        chalk.red(
          withApiConflict
            ? "\n  ✗ Conflicting flags: --with-api cannot be combined with --api, --miniprogram, --no-miniprogram or --no-frontend.\n"
            : apiConflict
              ? "\n  ✗ Conflicting flags: --api cannot be combined with --miniprogram, --no-miniprogram or --no-frontend.\n"
              : "\n  ✗ Conflicting flags: use either --miniprogram or --no-miniprogram, and do not combine --miniprogram with --no-frontend.\n",
        ),
      );
      process.exit(2);
    }
    if (argv.includes("--rule-files") && argv.includes("--no-rule-files")) {
      console.error(
        chalk.red(
          "\n  ✗ Conflicting flags: use either --rule-files or --no-rule-files.\n",
        ),
      );
      process.exit(2);
    }
    const langError = validateLanguageFlag(opts.lang);
    if (langError) {
      console.error(chalk.red(`\n  ✗ ${langError}\n`));
      process.exit(2);
    }
    const standardsError = validateStandardsFlag(opts.standards);
    if (standardsError) {
      console.error(chalk.red(`\n  ✗ ${standardsError}\n`));
      process.exit(2);
    }
    const { init } = await import("./commands/init.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    try {
      await init(opts);
    } catch (err) {
      console.error(chalk.red(`\n  ✗ ${(err as Error).message}\n`));
      process.exit(1);
    }
    await checkForUpdate(pkg.version);
  });

program
  .command("add")
  .description("Add an optional test suite to an existing project")
  .argument("<target>", "suite to add (currently: api)")
  .action(async (target: string) => {
    if (target !== "api") {
      console.error(
        chalk.red(
          `\n  ✗ Unknown suite "${target}". Available suites: api (openspec-pw add api).\n`,
        ),
      );
      process.exit(1);
    }
    const { addApiSuite } = await import("./commands/add-api-suite.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    process.exitCode = await addApiSuite();
    await checkForUpdate(pkg.version);
  });

program
  .command("doctor")
  .description("Check if all prerequisites are installed")
  .option("--json", "Output results as JSON")
  .action(async (opts) => {
    const { doctor } = await import("./commands/doctor.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    await doctor(opts);
    await checkForUpdate(pkg.version);
  });

program
  .command("mini-dev [project-path]")
  .description("Start the mini-program dev server for page exploration")
  .option(
    "-p, --port <port>",
    "Port; omitted starts at 3000 and uses the next free port",
  )
  .option(
    "--host <host>",
    "Listen address (default: localhost); use 0.0.0.0 for all interfaces",
  )
  .option("-b, --baselib <version>", "Base library version")
  .option(
    "--setup <file>",
    "Setup file to run before launch (default: tests/playwright/wxa.setup.*)",
  )
  .option("--no-setup", "Do not run a setup file")
  .option("--no-watch", "Do not watch project files")
  .option("-o, --open", "Open the printed URL in the browser")
  .option("--path <page>", "Initial page, e.g. pages/index/index")
  .option(
    "--forward-console",
    "Also forward console.warn / console.error (browser errors are forwarded by default)",
  )
  .option("--no-forward-console", "Do not forward browser errors")
  .option("--webview-window", "Open web-view pages in a top-level window")
  .action(async (projectPath: string | undefined, opts) => {
    const { miniDev } = await import("./commands/mini-dev.js");
    // A long-running server does not need the update hint; skip checkForUpdate.
    try {
      await miniDev(projectPath, opts);
    } catch (err) {
      console.error(chalk.red(`\n  ✗ ${(err as Error).message}\n`));
      process.exit(1);
    }
  });

program
  .command("install")
  .description(
    "Install or verify Claude Code via the official native installer",
  )
  .option(
    "--claude",
    "Target Claude Code (currently the only supported target)",
  )
  .option(
    "--run",
    "Run the official installer (default: print the command only)",
  )
  .option("--verify", "Verify an existing Claude Code installation")
  .option(
    "--channel <channel>",
    'Install channel: "stable" or "latest" (default: latest)',
  )
  .option(
    "--version <version>",
    "Install a specific Claude Code version (x.y.z)",
  )
  .action(async (opts) => {
    const { install } = await import("./commands/install.js");
    process.exitCode = install(opts);
  });

program
  .command("update")
  .description("Update the CLI tool and commands to the latest version")
  .option("--no-cli", "skip CLI update")
  .option("--no-skill", "skip command update")
  .option(
    "--lang <lang>",
    'employee standards language: "zh" or "en" (default: keep installed, else system language)',
  )
  .option(
    "--standards <profile>",
    'employee standards profile: "general" or "ml" (default: keep installed, else general)',
  )
  .action(async (opts) => {
    const langError = validateLanguageFlag(opts.lang);
    if (langError) {
      console.error(chalk.red(`\n  ✗ ${langError}\n`));
      process.exit(2);
    }
    const standardsError = validateStandardsFlag(opts.standards);
    if (standardsError) {
      console.error(chalk.red(`\n  ✗ ${standardsError}\n`));
      process.exit(2);
    }
    const { update } = await import("./commands/update.js");
    await update(opts);
    // No version check needed after update — user just updated
  });

program
  .command("migrate")
  .description(
    "Migrate old-style change spec files to the new tests/playwright/changes/<name>/ structure",
  )
  .option("-n, --dry-run", "Show what would be migrated without moving files")
  .option("-f, --force", "Overwrite existing files at the new location")
  .action(async (opts) => {
    const { migrate } = await import("./commands/migrate.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    await migrate(opts);
    await checkForUpdate(pkg.version);
  });

program
  .command("remove")
  .description(
    "Remove OpenSpec + Playwright E2E integration (current project, or every project with --all)",
  )
  .option(
    "--all",
    "Discover projects on this machine and show the removal plan (asks before removing on a TTY)",
  )
  .option(
    "--yes",
    "With --all: remove without asking (non-TTY runs only print the plan)",
  )
  .option(
    "--root <dir>",
    "With --all: scan root (repeatable; replaces the default home scan)",
    (value: string, previous: string[] = []) => [...previous, value],
    [] as string[],
  )
  .action(async (opts: { all?: boolean; yes?: boolean; root?: string[] }) => {
    const { removeOptionError, removeSingle, runRemoveAll } =
      await import("./commands/remove.js");
    const usageError = removeOptionError(opts);
    if (usageError) {
      console.error(`  ${usageError}`);
      process.exitCode = 2;
      return;
    }
    const code = opts.all ? await runRemoveAll(opts) : await removeSingle();
    const { checkForUpdate } = await import("./shared/version-check.js");
    await checkForUpdate(pkg.version);
    process.exitCode = code;
  });

program
  .command("audit")
  .description(
    "Audit test files for orphaned specs, missing auth, sitemap and duplicate test issues",
  )
  .option("--gate", "Exit non-zero when any issue is found")
  .action(async (opts) => {
    const { audit } = await import("./commands/audit.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    process.exitCode = await audit(opts);
    await checkForUpdate(pkg.version);
  });

program
  .command("coverage [change-name]")
  .description(
    "Analyze spec–test coverage with deterministic scenario mapping (a @tag unique to one scenario, a normalized title unique across the change, or a duplicate title bound by // spec: capability#requirement; repeated/generic tags and keyword/substring overlaps are advisory only; unbound duplicate titles are reported as duplicate-title)",
  )
  .option("--json", "Output results as JSON")
  .option(
    "--fail-under <pct>",
    "Exit non-zero when coverage is below this percentage or cannot be determined",
  )
  .option(
    "--plan <path>",
    "Check that every delta-spec scenario appears in visible test-plan Markdown (exit 2 when inputs cannot be read, exit 1 when scenarios are missing)",
  )
  .option(
    "--require-mapped",
    "Exit non-zero when any delta-spec scenario is unmapped (requires a change name)",
  )
  .action(async (changeName, opts) => {
    const { coverage } = await import("./commands/coverage.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    process.exitCode = await coverage(changeName, opts);
    await checkForUpdate(pkg.version);
  });

program
  .command("flake [change-name]")
  .description(
    "Detect flake patterns in Playwright test files (static patterns + raised timeouts)",
  )
  .option("--json", "Output results as JSON")
  .option(
    "--gate <severity>",
    "Exit non-zero if findings meet severity (HIGH|MEDIUM|ALL)",
  )
  .action(async (changeName, opts) => {
    const { flake } = await import("./commands/flake.js");
    await flake(changeName, opts);
    // No checkForUpdate — flake --gate HIGH runs in CI on every PR; the
    // 0–10s npm view latency hurts CI for no benefit (CI auto-updates
    // the CLI via npm install, not via interactive hints).
  });

program
  .command("gate [change-name]")
  .description(
    "Run every quality check for a change and exit 0 (pass) / 1 (fail) / 2 (cannot decide)",
  )
  .option("--json", "Output the verdict as JSON")
  .option(
    "--keep-going",
    "Run all checks instead of stopping at the first failure",
  )
  .option(
    "--only <checks>",
    "Comma-separated checks to run (validate,lint,typecheck,test,flake,e2e,coverage,audit,removal)",
  )
  .option("--skip <checks>", "Comma-separated checks to skip")
  .option(
    "--coverage-min <pct>",
    "Coverage threshold; without it the coverage check reports skipped",
  )
  .option(
    "--require-mapped",
    "Require a deterministic test mapping for every scenario (use with the coverage check)",
  )
  .option(
    "--repeat <n>",
    "Rerun failed E2E tests up to N times to tell flaky tests from real failures",
  )
  .option(
    "--strict-flake",
    "Treat flaky E2E tests as failures (requires --repeat)",
  )
  .option(
    "--hook",
    "Stop-hook mode: read the Claude Code payload from stdin, block with exit 2, cache by working-tree fingerprint",
  )
  .option(
    "--ledger <path>",
    "Write a scenario ledger (JSON + Markdown) for the E2E run (requires the e2e check)",
  )
  .option(
    "--require-verified",
    "Fail unless every delta-spec scenario has a passing executed test (requires e2e, no --ledger needed)",
  )
  .action(async (changeName, opts) => {
    const { gate } = await import("./commands/gate.js");
    // No checkForUpdate: the gate runs in CI and in the Stop hook, where a
    // 0–10s npm view latency costs more than the hint is worth.
    process.exitCode = await gate(changeName, opts);
  });

program
  .command("summary")
  .description("Render a compact Markdown summary from gate, Playwright report and ledger JSON")
  .option("--gate <path>", "Read a JSON report produced by `gate --json`")
  .option(
    "--report <path>",
    "Read a Playwright JSON report (repeatable)",
    (value: string, previous: string[] = []) => [...previous, value],
  )
  .option("--ledger <path>", "Read a scenario ledger JSON file")
  .option("--artifacts-url <url>", "Link to CI run artifacts")
  .action(async (opts) => {
    const { summary } = await import("./commands/summary.js");
    process.exitCode = summary(opts);
  });

program
  .command("report [change]")
  .description("Generate a spec-to-test traceability report for a change")
  .option("--json", "Emit JSON instead of Markdown")
  .option("--out <path>", "Write the report to a path inside the project")
  .option("--ledger <path>", "Read test status from an explicit scenario ledger")
  .option("--report <path>", "Read test status from an explicit Playwright report")
  .option("--force", "Overwrite an existing --out file")
  .action(async (change, opts) => {
    const { report } = await import("./commands/report.js");
    process.exitCode = await report(change, opts);
  });

program
  .command("explore")
  .description("Explore app routes with Playwright")
  .option(
    "-f, --file <path>",
    "Path to app-exploration.md (default: ./app-exploration.md)",
  )
  .option("-n, --dry-run", "Show what would be explored without running")
  .action(async (opts) => {
    const { explore } = await import("./commands/explore.js");
    const { checkForUpdate } = await import("./shared/version-check.js");
    await explore(opts);
    await checkForUpdate(pkg.version);
  });

program.parse();
