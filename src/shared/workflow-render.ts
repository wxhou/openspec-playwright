import type { TemplateTarget } from "./app-detect.js";

export interface WorkflowRenderOptions {
  target: TemplateTarget;
  /** Shell command that builds the mini program (e.g. `npm run build:mp-weixin`); null = no step. */
  buildCommand?: string | null;
  /** API target only: use `npm ci` + npm cache when a lockfile exists. */
  apiHasLockfile?: boolean;
  /** Web project with the browserless API companion (`tests/api/`). */
  apiCompanion?: boolean;
}

const BROWSER_LINE =
  /^(\s*)(-\s+)?run: npx playwright install --with-deps(?: chromium| chrome)?\s*$/gm;
// Steps that actually run the mini program. In the auto-pipeline the agent
// edits source in an earlier step, so a build placed right after the browser
// install would leave E2E and the final gate testing stale output.
const E2E_STEP = /^(\s*)- name: (?:Generate E2E tests|Gate)\s*$/;

/**
 * True when the step's command block runs E2E. A gate restricted with
 * `--only` to static checks does not, so building before it would only add
 * minutes to every pull request.
 */
function stepRunsE2E(lines: string[], index: number, indent: number): boolean {
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    const nextStep = line.match(/^(\s*)- name:/);
    if (nextStep && nextStep[1].length === indent) break;
    const only = line.match(/--only\s+([\w,-]+)/);
    if (only && !only[1].split(",").includes("e2e")) return false;
  }
  return true;
}

/**
 * The step's own `if:` condition, or null when it has none. The build step
 * exists to feed that step, so it must run exactly when the step runs — a
 * pipeline told to skip E2E must not fail on a build nobody consumes.
 */
function stepCondition(lines: string[], index: number, indent: number): string | null {
  for (let i = index + 1; i < lines.length; i++) {
    const line = lines[i];
    const nextStep = line.match(/^(\s*)- name:/);
    if (nextStep && nextStep[1].length === indent) break;
    const condition = line.match(/^\s*if:\s*(.+?)\s*$/);
    if (condition) {
      // A block scalar carries its condition on the following lines; copying
      // only the marker would break the YAML, so leave it alone.
      return condition[1] === "|" || condition[1] === ">" ? null : condition[1];
    }
  }
  return null;
}

/** Both suites' artifact directories, added to the upload step. */
function addCompanionArtifactPaths(rendered: string): string {
  if (rendered.includes("tests/playwright/test-results/")) {
    return rendered.replace(
      /^(\s*)tests\/playwright\/test-results\/\s*$/m,
      (line: string, indent: string) => `${line}\n${indent}tests/api/test-results/`,
    );
  }
  return rendered.replace(
    /^(\s*)test-results\/\s*$/m,
    (line: string, indent: string) =>
      `${line}\n${indent}tests/playwright/test-results/\n${indent}tests/api/test-results/`,
  );
}

/**
 * Shell lines for a Playwright step that captures a JSON report without
 * altering a reporter the project already configured. When the config has a
 * JSON reporter, reuse its output file; when it writes to stdout or config
 * loading fails, keep the original command and let summary mark the report
 * unavailable.
 */
export function captureRunLines(reportFile: string, configPath?: string): string[] {
  const testCommand = configPath
    ? `npx playwright test --config ${configPath}`
    : "npx playwright test";
  return [
    `REPORT_FILE="$RUNNER_TEMP/${reportFile}"`,
    `PW_HELP=$(npx --no-install playwright test --help 2>/dev/null || true)`,
    `case "$PW_HELP" in`,
    `  *--add-reporter*)`,
    `    CAPTURE_FILE="\${REPORT_FILE}.capture"`,
    `    CAPTURE_FILE="$CAPTURE_FILE" node - <<'NODE'`,
    `const fs = require("node:fs");`,
    `const path = require("node:path");`,
    `(async () => {`,
    `  let mode = "skip";`,
    `  try {`,
    `    const testPkg = require.resolve("@playwright/test/package.json");`,
    `    const { configLoader } = require(require.resolve("playwright/lib/common", { paths: [path.dirname(testPkg)] }));`,
    `    const config = await configLoader.loadConfig(configLoader.resolveConfigLocation(${configPath ? JSON.stringify(configPath) : ""}));`,
    `    const json = (config.config.reporter || []).find(([name]) => name === "json");`,
    `    if (!json) {`,
    `      mode = "add";`,
    `    } else {`,
    `      const options = json[1] || {};`,
    `      const envFile = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;`,
    `      const output = envFile`,
    `        ? path.resolve(process.cwd(), envFile)`,
    `        : options.outputFile`,
    `          ? path.resolve(config.configDir, options.outputFile)`,
    `          : "";`,
    `      if (output) mode = \`reuse:\${output}\`;`,
    `    }`,
    `  } catch {}`,
    `  fs.writeFileSync(process.env.CAPTURE_FILE, mode);`,
    `})();`,
    `NODE`,
    `    CAPTURE=$(cat "$CAPTURE_FILE" 2>/dev/null || true)`,
    `    case "$CAPTURE" in`,
    `      add) PLAYWRIGHT_JSON_OUTPUT_FILE="$REPORT_FILE" ${testCommand} --add-reporter=json ;;`,
    `      reuse:*)`,
    `        if ${testCommand}; then`,
    `          PW_STATUS=0`,
    `        else`,
    `          PW_STATUS=$?`,
    `        fi`,
    `        cp "\${CAPTURE#reuse:}" "$REPORT_FILE" 2>/dev/null || true`,
    `        exit "$PW_STATUS"`,
    `        ;;`,
    `      *) ${testCommand} ;;`,
    `    esac`,
    `    ;;`,
    `  *) ${testCommand} ;;`,
    `esac`,
  ];
}

/**
 * Web + API companion: the API suite needs no browser binaries, so its step
 * runs before the browser install and carries only the API origin/auth
 * variables. The Web step keeps its own credentials; the doctor step gets no
 * API env, and an unset API origin stays informational there.
 */
function renderCompanionWorkflow(template: string): string {
  if (template.includes("name: OpenSpec Auto Pipeline")) {
    return renderCompanionPipeline(template);
  }
  let rendered = template;
  // `[ \t]*` (not `\s*`): a blank line before the step must not become part of
  // the captured indent, or every inserted line gains an extra newline.
  const installStep = /^([ \t]*)-[ \t]+name:[ \t]*Install Playwright browsers[ \t]*$/m;
  const match = installStep.exec(rendered);
  if (match) {
    const indent = match[1];
    const step = [
      `${indent}- name: Run API E2E tests`,
      `${indent}  run: |`,
      ...captureRunLines(
        "openspec-pw-api-report.json",
        "playwright.api.config.ts",
      ).map((line) => `${indent}    ${line}`),
      `${indent}  env:`,
      `${indent}    E2E_API_BASE_URL: \${{ secrets.E2E_API_BASE_URL }}`,
      `${indent}    E2E_API_SERVER_COMMAND: \${{ vars.E2E_API_SERVER_COMMAND }}`,
      `${indent}    E2E_API_PORT: \${{ vars.E2E_API_PORT }}`,
      `${indent}    E2E_API_TOKEN: \${{ secrets.E2E_API_TOKEN }}`,
      `${indent}    E2E_API_ROLES: \${{ secrets.E2E_API_ROLES }}`,
      `${indent}    E2E_AUTH_API: \${{ vars.E2E_AUTH_API }}`,
      "",
    ].join("\n");
    rendered = rendered.replace(match[0], step + match[0]);
  }
  rendered = addCompanionReportPaths(rendered);
  return addCompanionArtifactPaths(rendered);
}

/**
 * The companion workflow writes two suite-specific JSON reports; add the API
 * report to the summary step alongside the template's Web report.
 */
function addCompanionReportPaths(rendered: string): string {
  return rendered.replace(
    /^([ \t]*)--report "\$RUNNER_TEMP\/openspec-pw-web-report\.json" \\$/m,
    (line: string, indent: string) =>
      `${line}\n${indent}--report "$RUNNER_TEMP/openspec-pw-api-report.json" \\`,
  );
}

const COMPANION_STEP_ENV = [
  "E2E_API_BASE_URL: ${{ secrets.E2E_API_BASE_URL }}",
  "E2E_API_PORT: ${{ vars.E2E_API_PORT }}",
  "E2E_API_TOKEN: ${{ secrets.E2E_API_TOKEN }}",
  "E2E_API_ROLES: ${{ secrets.E2E_API_ROLES }}",
];

/**
 * Auto-pipeline companion: the full Gate step runs both suites, so it gets
 * the API step-level env. `E2E_API_SERVER_COMMAND` sits at the agent job's
 * env (it is a repository variable, and every API-running step needs the same
 * startup mode). The static gate job stays credential-free.
 */
function renderCompanionPipeline(template: string): string {
  let rendered = template.replace(
    /^(\s*)timeout-minutes:\s*60\s*$/m,
    (line: string, indent: string) =>
      `${line}\n${indent}env:\n${indent}  E2E_API_SERVER_COMMAND: \${{ vars.E2E_API_SERVER_COMMAND }}`,
  );

  // Both E2E-bearing steps (Generate E2E tests, Gate) already carry an env
  // block with the Web BASE_URL and E2E_AUTH_API; append the API variables
  // next to them.
  rendered = rendered.replace(
    /^(\s*)BASE_URL:\s*\$\{\{ secrets\.BASE_URL \|\| 'http:\/\/localhost:3000' \}\}\s*$/gm,
    (line: string, indent: string) =>
      [line, ...COMPANION_STEP_ENV.map((entry) => `${indent}${entry}`)].join("\n"),
  );

  return addCompanionArtifactPaths(rendered);
}

/**
 * Render a workflow template for the target. Web returns the input unchanged
 * (byte-identical, so `remove` keeps recognizing existing files); the
 * mini-program target installs Google Chrome and runs the build before the
 * steps that execute E2E. When a template has no such named steps (the simple
 * workflow), the build follows the browser install instead.
 */
export function renderWorkflowTemplate(
  template: string,
  options: WorkflowRenderOptions,
): string {
  if (options.apiCompanion && options.target !== "api") {
    return renderCompanionWorkflow(template);
  }
  if (options.target === "api") {
    return renderApiWorkflow(template, options.apiHasLockfile !== false);
  }
  if (options.target !== "miniprogram") return template;

  const lines = template.split("\n");
  const out: string[] = [];
  let inserted = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const step = line.match(E2E_STEP);
    if (
      step &&
      options.buildCommand &&
      stepRunsE2E(lines, i, step[1].length)
    ) {
      const condition = stepCondition(lines, i, step[1].length);
      out.push(
        condition
          ? `${step[1]}- if: ${condition}\n${step[1]}  run: ${options.buildCommand}`
          : `${step[1]}- run: ${options.buildCommand}`,
      );
      inserted = true;
    }
    out.push(
      line.replace(
        BROWSER_LINE,
        (_match, indent: string, dash: string | undefined) =>
          `${indent}${dash ?? ""}run: npx playwright install --with-deps chrome`,
      ),
    );
  }

  let rendered = out.join("\n");
  if (options.buildCommand && !inserted) {
    // A step written as `- name: ...` + `run:` needs the new step at the dash
    // column, one level left of the run line.
    rendered = rendered.replace(
      BROWSER_LINE,
      (line: string, indent: string, dash: string | undefined) => {
        const stepIndent = dash ? indent : indent.slice(0, Math.max(0, indent.length - 2));
        return `${line}\n${stepIndent}- run: ${options.buildCommand}`;
      },
    );
  }
  return rendered;
}

/**
 * Insertion points for the secret `BASE_URL` inside the doctor step. The step
 * is located by its command, so a template that already has an `env:` block —
 * or extra keys between `run:` and `env:` — gets the variable merged in
 * instead of a second `env:` key. Keyed by the line index to insert after.
 */
function apiDoctorEnvInsertions(lines: string[]): Map<number, string[]> {
  const insertions = new Map<number, string[]>();
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*)run:\s*openspec-pw doctor\b/);
    if (!match) continue;
    const indent = match[1];
    const child = `${indent}  BASE_URL: \${{ secrets.BASE_URL }}`;
    let envIndex = -1;
    let hasBaseUrl = false;
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j];
      if (candidate.trim() === "") continue;
      const candidateIndent = candidate.length - candidate.trimStart().length;
      if (candidateIndent < indent.length) break;
      if (
        candidateIndent > indent.length &&
        /^BASE_URL:/.test(candidate.trimStart())
      ) {
        hasBaseUrl = true;
      }
      if (
        candidateIndent === indent.length &&
        /^env:\s*$/.test(candidate.trimStart())
      ) {
        envIndex = j;
      }
    }
    if (hasBaseUrl) continue;
    if (envIndex >= 0) insertions.set(envIndex, [child]);
    else insertions.set(i, [`${indent}env:`, child]);
  }
  return insertions;
}

/**
 * Job-level env insertion points for `E2E_SERVER_COMMAND`. The variable is a
 * repository variable, not a secret, and every step that reads `BASE_URL`
 * needs the same startup mode, so it sits at the enclosing job's env. The job
 * is located from the step-level `BASE_URL` lines: both bundled workflows keep
 * one `timeout-minutes` per job. Keyed by the line index to insert after.
 */
function apiJobEnvInsertions(lines: string[]): Map<number, string[]> {
  const insertions = new Map<number, string[]>();
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*BASE_URL:\s/.test(lines[i])) continue;
    for (let j = i - 1; j >= 0; j--) {
      if (/^    timeout-minutes:\s/.test(lines[j])) {
        if (!insertions.has(j)) {
          insertions.set(j, [
            "    env:",
            "      E2E_SERVER_COMMAND: ${{ vars.E2E_SERVER_COMMAND }}",
          ]);
        }
        break;
      }
      // A job key at this indent means the search left the step's job without
      // finding a timeout anchor; do not borrow the previous job's entry.
      if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[j])) break;
    }
  }
  return insertions;
}

/**
 * API variant: no browser binaries, `BASE_URL` comes only from the secret (an
 * unset secret must stay empty so Playwright's webServer can start the local
 * server), and the doctor step receives the same `BASE_URL` as the test step
 * so both resolve the same startup mode while the secret stays out of
 * job-level env. A repo without a lockfile installs with `npm install`.
 */
function renderApiWorkflow(template: string, hasLockfile: boolean): string {
  const lines = template.split("\n");
  const out: string[] = [];
  let skippingBrowserRun = false;
  const insertions = apiDoctorEnvInsertions(lines);
  const jobEnvInsertions = apiJobEnvInsertions(lines);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*-\s+name:\s*Install Playwright browsers\s*$/.test(line)) {
      skippingBrowserRun = true;
      continue;
    }
    if (skippingBrowserRun) {
      skippingBrowserRun = false;
      if (/^\s*run:\s*npx playwright install/.test(line)) continue;
    }
    // The auto-pipeline writes the browser install as a bare `- run:` step.
    if (/^\s*-\s+run:\s*npx playwright install\b/.test(line)) continue;

    if (/^\s*#\s+npx playwright install/.test(line)) {
      out.push(line.replace("npx playwright install --with-deps", "no browser install needed for API tests"));
      continue;
    }

    if (!hasLockfile && /^\s*cache:\s*npm\s*$/.test(line)) continue;
    const rendered =
      !hasLockfile && /^\s*(?:-\s+)?run:\s*npm ci\s*$/.test(line)
        ? line.replace("npm ci", "npm install")
        : line;

    // The step-level BASE_URL stays where it is (secret-only, see below).
    out.push(rendered);

    const jobEnv = jobEnvInsertions.get(i);
    if (jobEnv) out.push(...jobEnv);

    const doctorEnv = insertions.get(i);
    if (doctorEnv) out.push(...doctorEnv);

    if (/^\s*BASE_URL:\s/.test(rendered)) {
      const indent = rendered.match(/^\s*/)?.[0] ?? "";
      out.push(`${indent}E2E_API_TOKEN: \${{ secrets.E2E_API_TOKEN }}`);
      out.push(`${indent}E2E_API_ROLES: \${{ secrets.E2E_API_ROLES }}`);
    }
  }

  return out
    .join("\n")
    .split("openspec-pw-web-report.json")
    .join("openspec-pw-api-report.json")
    .split("${{ secrets.BASE_URL || 'http://localhost:3000' }}")
    .join("${{ secrets.BASE_URL }}")
    // The web auth default targets a generic browser login; API targets must
    // opt in explicitly, so an unset var stays empty here.
    .split("${{ vars.E2E_AUTH_API || '/api/auth/login' }}")
    .join("${{ vars.E2E_AUTH_API }}");
}
