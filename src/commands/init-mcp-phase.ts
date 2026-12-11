import chalk from "chalk";
import type { EditorAdapter } from "./editors.js";
import {
  ensureTestRunnerMcp,
  isTestRunnerMcpInstalled,
  TEST_RUNNER_MCP_SERVER,
  type TemplateTarget,
} from "../shared/index.js";

export interface PlaywrightMcpPhaseInput {
  editors: readonly EditorAdapter[];
  projectRoot: string;
  target: TemplateTarget;
  mode: "frontend" | "minimal";
  /** `--mcp` / `--no-mcp`; undefined is the opt-in default (off). */
  mcp: boolean | undefined;
}

/**
 * Playwright test-runner MCP — opt-in via `--mcp`. The server exposes 90+
 * tools to every editor session, so it is not installed by default; the e2e
 * workflow uses chrome-devtools when configured, then run artifacts plus the
 * CLI. Frontend mode only (minimal-mode projects test with their own stack),
 * never for the API target. Single project-scoped server, matching the
 * official `playwright init-agents` layout: `playwright-test`
 * (npx playwright run-test-mcp-server) is a superset — it exposes both
 * browser_* tools and the test_run/test_debug/test_list workflow tools.
 *
 * Returns the minimal-mode skip reason when the phase was skipped for that
 * reason, otherwise null.
 */
export function installPlaywrightMcpPhase(
  input: PlaywrightMcpPhaseInput,
): string | null {
  const { editors, projectRoot, target, mode, mcp } = input;
  const mcpGate = editors.length > 0 && mcp !== false;
  if (mcpGate && target === "api") {
    console.log(
      chalk.gray(
        "  - API target — skipping Playwright MCP (tests use the request fixture)",
      ),
    );
  } else if (mcpGate && mode === "frontend") {
    if (mcp !== true) {
      // The default run never writes MCP config; report the existing state so
      // the opt-in hint does not claim the server is missing when it is not.
      // Editors with no MCP client (pi/codex/dsh) are excluded: they can never
      // report installed, and `--tools all` would otherwise always warn.
      const missing: EditorAdapter[] = [];
      for (const adapter of editors.filter((a) => a.supportsMcp !== false)) {
        if (isTestRunnerMcpInstalled(adapter, projectRoot)) {
          console.log(
            chalk.green(`  ✓ ${adapter.label}: Test-runner MCP already installed`),
          );
        } else {
          missing.push(adapter);
        }
      }
      if (missing.length > 0) {
        const labels = missing.map((adapter) => adapter.label).join(", ");
        console.log(
          chalk.gray(
            `  - Playwright MCP not installed for ${labels} (opt-in: openspec-pw init --mcp)`,
          ),
        );
      }
    } else {
      console.log(chalk.blue("\n─── Installing Playwright MCP ───"));
      for (const adapter of editors) {
        if (isTestRunnerMcpInstalled(adapter, projectRoot)) {
          console.log(
            chalk.green(`  ✓ ${adapter.label}: Test-runner MCP already installed`),
          );
          continue;
        }
        try {
          ensureTestRunnerMcp(adapter, projectRoot);
        } catch (err) {
          const e = err as { stderr?: string };
          if (e.stderr?.includes("already exists")) {
            console.log(
              chalk.green(`  ✓ ${adapter.label}: Test-runner MCP already installed`),
            );
          } else {
            console.log(
              chalk.yellow(
                `  ⚠ ${adapter.label}: failed to install Test-runner MCP. Run manually.`,
              ),
            );
            console.log(
              chalk.gray(
                `    Add "${TEST_RUNNER_MCP_SERVER}" (npx playwright run-test-mcp-server) to the editor's mcpServers config`,
              ),
            );
            if (adapter.id === "claude") {
              console.log(
                chalk.gray(
                  "    claude mcp add --scope project playwright-test npx playwright run-test-mcp-server",
                ),
              );
              if (e.stderr?.includes("--scope")) {
                console.log(
                  chalk.gray(
                    "    (Your claude CLI rejects --scope — update Claude Code, or install without --scope manually)",
                  ),
                );
              }
            }
            console.log(
              chalk.gray(
                `    (Restart ${adapter.label} to activate the MCP server)`,
              ),
            );
          }
        }
      }
    }
  } else if (mcpGate) {
    // Reaching here guarantees mode !== "frontend".
    return mcp === true
      ? "backend projects test with their own stack; --mcp ignored in minimal mode"
      : "backend projects test with their own stack";
  }
  return null;
}
