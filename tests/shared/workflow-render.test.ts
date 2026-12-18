import { describe, it, expect } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "url";
import {
  captureRunLines,
  renderWorkflowTemplate,
} from "../../src/shared/workflow-render.js";

// A Windows checkout gives templates CRLF endings; the renderer splits on
// `\n`, so normalize before asserting whole-line strings.
const readTemplate = (): string =>
  readFileSync(
    fileURLToPath(new URL("../../templates/github-workflow.yml", import.meta.url)),
    "utf-8",
  ).replace(/\r\n/g, "\n");

const readAutoTemplate = (): string =>
  readFileSync(
    fileURLToPath(new URL("../../templates/auto-pipeline.yml", import.meta.url)),
    "utf-8",
  ).replace(/\r\n/g, "\n");

const TEMPLATE = `      - run: npx playwright install --with-deps chromium
      - run: npx playwright test
`;

describe("renderWorkflowTemplate", () => {
  it("returns the web template byte-identically", () => {
    expect(renderWorkflowTemplate(TEMPLATE, { target: "web" })).toBe(TEMPLATE);
  });

  it("installs Chrome and adds the build step after the browser install", () => {
    const rendered = renderWorkflowTemplate(TEMPLATE, {
      target: "miniprogram",
      buildCommand: "npm run build:mp-weixin",
    });
    expect(rendered).toContain("npx playwright install --with-deps chrome");
    expect(rendered).not.toContain("--with-deps chromium");
    expect(rendered).toContain(
      "      - run: npx playwright install --with-deps chrome\n      - run: npm run build:mp-weixin\n      - run: npx playwright test",
    );
  });

  it("does not insert a build step when no build script exists", () => {
    const rendered = renderWorkflowTemplate(TEMPLATE, {
      target: "miniprogram",
      buildCommand: null,
    });
    expect(rendered).not.toContain("npm run");
  });

  it("adds the build step in every job that installs a browser", () => {
    const twoJobs = `      - run: npx playwright install --with-deps chromium
      - run: npx playwright install --with-deps chromium
`;
    const rendered = renderWorkflowTemplate(twoJobs, {
      target: "miniprogram",
      buildCommand: "npm run build:weapp",
    });
    expect(rendered.match(/npm run build:weapp/g)).toHaveLength(2);
  });

  it("places a new step at the dash column for name+run steps", () => {
    const named = `      - name: Install Playwright browsers
        run: npx playwright install --with-deps
      - name: Run tests
        run: npx playwright test
`;
    const rendered = renderWorkflowTemplate(named, {
      target: "miniprogram",
      buildCommand: "npm run build:mp-weixin",
    });
    expect(rendered).toContain(
      "      - run: npm run build:mp-weixin\n      - name: Run tests",
    );
  });

  it("builds before the steps that run E2E, not before the agent edits source", () => {
    const pipeline = `      - run: npx playwright install --with-deps chromium
      - name: Apply change
        run: claude -p "/opsx:apply"
      - name: Generate E2E tests
        run: claude -p "/opsx:e2e"
      - name: Gate
        run: openspec-pw gate
`;
    const rendered = renderWorkflowTemplate(pipeline, {
      target: "miniprogram",
      buildCommand: "npm run build:mp-weixin",
    });
    expect(rendered).not.toContain(
      "npx playwright install --with-deps chrome\n      - run: npm run build:mp-weixin",
    );
    expect(rendered).toContain(
      "      - run: npm run build:mp-weixin\n      - name: Generate E2E tests",
    );
    expect(rendered).toContain(
      "      - run: npm run build:mp-weixin\n      - name: Gate",
    );
    expect(rendered.indexOf("npm run build:mp-weixin")).toBeGreaterThan(
      rendered.indexOf("- name: Apply change"),
    );
  });

  it("gives the build step the condition of the step it feeds", () => {
    const pipeline = `      - name: Generate E2E tests
        if: \${{ github.event_name != 'workflow_dispatch' || inputs.e2e != false }}
        run: claude -p "/opsx:e2e"
`;
    const rendered = renderWorkflowTemplate(pipeline, {
      target: "miniprogram",
      buildCommand: "npm run build:mp-weixin",
    });
    expect(rendered).toContain(
      "      - if: ${{ github.event_name != 'workflow_dispatch' || inputs.e2e != false }}\n        run: npm run build:mp-weixin\n      - name: Generate E2E tests",
    );
  });

  it("leaves the build step unconditional when the step has no condition", () => {
    const pipeline = `      - name: Generate E2E tests
        run: claude -p "/opsx:e2e"
`;
    const rendered = renderWorkflowTemplate(pipeline, {
      target: "miniprogram",
      buildCommand: "npm run build:mp-weixin",
    });
    expect(rendered).toContain("      - run: npm run build:mp-weixin\n      - name: Generate E2E tests");
  });

  it("API target removes the browser step and passes E2E_API_TOKEN", () => {
    const workflow = `jobs:
  e2e:
    runs-on: ubuntu-latest
    timeout-minutes: 15
      - name: Install Playwright browsers
        run: npx playwright install --with-deps
      - name: Verify setup
        run: openspec-pw doctor --json
      - name: Run E2E tests
        run: npx playwright test
        env:
          E2E_AUTH_API: \${{ vars.E2E_AUTH_API || '/api/auth/login' }}
          BASE_URL: \${{ secrets.BASE_URL || 'http://localhost:3000' }}
`;
    const rendered = renderWorkflowTemplate(workflow, { target: "api" });
    expect(rendered).not.toContain("npx playwright install");
    expect(rendered).not.toContain("Install Playwright browsers");
    expect(rendered).toContain("E2E_API_TOKEN: ${{ secrets.E2E_API_TOKEN }}");
    expect(rendered).toContain("E2E_API_ROLES: ${{ secrets.E2E_API_ROLES }}");
    expect(rendered).toContain("BASE_URL: ${{ secrets.BASE_URL }}");
    expect(rendered).toContain("E2E_AUTH_API: ${{ vars.E2E_AUTH_API }}");
    expect(rendered).not.toContain("/api/auth/login");
    expect(rendered).not.toContain("localhost:3000");
    expect(rendered).toContain(
      "    env:\n      E2E_SERVER_COMMAND: ${{ vars.E2E_SERVER_COMMAND }}",
    );
    // The secret stays on the two steps that read it, not in job-level env.
    expect(rendered).toContain(
      "        run: openspec-pw doctor --json\n        env:\n          BASE_URL: ${{ secrets.BASE_URL }}",
    );
    expect(rendered.match(/BASE_URL:/g)).toHaveLength(2);
    expect(rendered).toContain("openspec-pw doctor --json");
    expect(rendered.match(/npx playwright test/g)).toHaveLength(1);
    expect(rendered.match(/E2E_API_ROLES:/g)).toHaveLength(1);
    const doctorBlock = rendered.slice(
      rendered.indexOf("run: openspec-pw doctor --json"),
      rendered.indexOf("run: npx playwright test"),
    );
    expect(doctorBlock).not.toContain("E2E_API_TOKEN");
    expect(doctorBlock).not.toContain("E2E_API_ROLES");
  });

  it("keeps the Web auth login default", () => {
    const workflow = `      - name: Run E2E tests
        run: npx playwright test
        env:
          E2E_AUTH_API: \${{ vars.E2E_AUTH_API || '/api/auth/login' }}
`;
    const rendered = renderWorkflowTemplate(workflow, { target: "web" });
    expect(rendered).toContain(
      "E2E_AUTH_API: ${{ vars.E2E_AUTH_API || '/api/auth/login' }}",
    );
  });

  it("merges BASE_URL into a doctor step that already has env", () => {
    const workflow = `jobs:
  e2e:
    timeout-minutes: 15
    steps:
      - name: Verify setup
        run: openspec-pw doctor --json
        env:
          FOO: bar
      - name: Run E2E tests
        run: npx playwright test
        env:
          BASE_URL: \${{ secrets.BASE_URL || 'http://localhost:3000' }}
`;
    const rendered = renderWorkflowTemplate(workflow, { target: "api" });
    expect(rendered).toContain(
      "        env:\n          BASE_URL: ${{ secrets.BASE_URL }}\n          FOO: bar",
    );
    // One env for the doctor step, one for the test step — no duplicate key.
    expect(rendered.match(/^        env:$/gm)).toHaveLength(2);
    // The secret never lands in job-level env.
    expect(rendered.match(/^      BASE_URL:/gm)).toBeNull();
  });

  it("merges BASE_URL when other keys sit between run and env", () => {
    const workflow = `jobs:
  e2e:
    timeout-minutes: 15
    steps:
      - name: Verify setup
        run: openspec-pw doctor
        continue-on-error: true
        env:
          FOO: bar
      - name: Run E2E tests
        run: npx playwright test
`;
    const rendered = renderWorkflowTemplate(workflow, { target: "api" });
    expect(rendered).toContain(
      "        env:\n          BASE_URL: ${{ secrets.BASE_URL }}\n          FOO: bar",
    );
    expect(rendered.match(/^        env:$/gm)).toHaveLength(1);
  });
});

describe("bundled auto-pipeline template", () => {
  it("Web target rendering stays byte-identical", () => {
    const template = readAutoTemplate();
    expect(renderWorkflowTemplate(template, { target: "web" })).toBe(template);
  });

  it("API target removes both bare browser installs and places env by role", () => {
    const rendered = renderWorkflowTemplate(readAutoTemplate(), {
      target: "api",
      apiHasLockfile: true,
    });
    expect(rendered).not.toContain("npx playwright install");
    expect(rendered).not.toContain("localhost:3000");
    expect(rendered).not.toContain("/api/auth/login");

    const gateAt = rendered.indexOf("  gate:");
    const agentAt = rendered.indexOf("  agent:");
    const gate = rendered.slice(gateAt, agentAt);
    const agent = rendered.slice(agentAt);
    expect(agent).toContain(
      "\n    env:\n      E2E_SERVER_COMMAND: ${{ vars.E2E_SERVER_COMMAND }}",
    );
    expect(gate).not.toContain("E2E_SERVER_COMMAND");
    expect(gate).not.toContain("E2E_API_TOKEN");
    expect(gate).not.toContain("E2E_API_ROLES");
    expect(gate).not.toContain("BASE_URL");
    expect(gate).not.toContain("E2E_AUTH_API");
    expect(agent.match(/BASE_URL:/g)).toHaveLength(2);
    expect(agent.match(/BASE_URL: \$\{\{ secrets\.BASE_URL \}\}/g)).toHaveLength(2);
    expect(
      agent.match(/E2E_AUTH_API: \$\{\{ vars\.E2E_AUTH_API \}\}/g),
    ).toHaveLength(2);
    expect(agent.match(/E2E_API_TOKEN:/g)).toHaveLength(2);
    expect(
      agent.match(/E2E_API_ROLES: \$\{\{ secrets\.E2E_API_ROLES \}\}/g),
    ).toHaveLength(2);
  });

  it("API target without a lockfile installs with npm and drops the cache", () => {
    const rendered = renderWorkflowTemplate(readAutoTemplate(), {
      target: "api",
      apiHasLockfile: false,
    });
    expect(rendered.match(/^\s*-\s+run: npm install$/gm)).toHaveLength(2);
    expect(rendered).not.toContain("run: npm ci");
    expect(rendered).not.toContain("cache: npm");
  });

  it("API target with a lockfile keeps npm ci and the npm cache", () => {
    const rendered = renderWorkflowTemplate(readAutoTemplate(), {
      target: "api",
      apiHasLockfile: true,
    });
    expect(rendered.match(/run: npm ci/g)).toHaveLength(2);
    expect(rendered.match(/cache: npm/g)).toHaveLength(2);
  });

  it("Web + API companion gives the agent job both suites' env", () => {
    const rendered = renderWorkflowTemplate(readAutoTemplate(), {
      target: "web",
      apiCompanion: true,
    });
    const gateAt = rendered.indexOf("  gate:");
    const agentAt = rendered.indexOf("  agent:");
    const gate = rendered.slice(gateAt, agentAt);
    const agent = rendered.slice(agentAt);

    // The static gate job stays credential-free.
    expect(gate).not.toContain("E2E_API_BASE_URL");
    expect(gate).not.toContain("E2E_API_TOKEN");
    expect(gate).not.toContain("E2E_API_SERVER_COMMAND");

    // The agent job runs the servers both suites need.
    expect(agent).toContain(
      "    env:\n      E2E_API_SERVER_COMMAND: ${{ vars.E2E_API_SERVER_COMMAND }}",
    );
    expect(
      agent.match(/E2E_API_BASE_URL: \$\{\{ secrets\.E2E_API_BASE_URL \}\}/g),
    ).toHaveLength(2);
    expect(agent.match(/E2E_API_PORT: \$\{\{ vars\.E2E_API_PORT \}\}/g)).toHaveLength(2);
    expect(agent.match(/E2E_API_TOKEN:/g)).toHaveLength(2);
    expect(agent.match(/E2E_API_ROLES:/g)).toHaveLength(2);
    expect(agent.match(/E2E_AUTH_API:/g)).toHaveLength(2);

    // Both suites' result directories are uploaded.
    expect(rendered).toContain("tests/api/test-results/");
    expect(rendered).toContain("tests/playwright/test-results/");
  });
});

describe("bundled github workflow template", () => {
  it("API target removes the real browser step and passes E2E_API_TOKEN", () => {
    const template = readTemplate();
    const rendered = renderWorkflowTemplate(template, { target: "api" });
    expect(rendered).not.toContain("npx playwright install");
    expect(rendered).not.toContain("Install Playwright browsers");
    expect(rendered).toContain("E2E_API_TOKEN: ${{ secrets.E2E_API_TOKEN }}");
    expect(rendered).toContain("E2E_API_ROLES: ${{ secrets.E2E_API_ROLES }}");
    expect(rendered).toContain("BASE_URL: ${{ secrets.BASE_URL }}");
    expect(rendered).not.toContain("localhost:3000");
    expect(rendered).toContain("E2E_SERVER_COMMAND: ${{ vars.E2E_SERVER_COMMAND }}");
    // Both startup inputs sit at job level: the doctor step and the test step
    // must resolve the same mode when both are configured.
    expect(rendered).toContain(
      "    env:\n      E2E_SERVER_COMMAND: ${{ vars.E2E_SERVER_COMMAND }}",
    );
    // The doctor step and the test step must see the same BASE_URL, while the
    // secret must not be in job-level env.
    expect(rendered).toContain(
      "        run: openspec-pw doctor --json\n        env:\n          BASE_URL: ${{ secrets.BASE_URL }}",
    );
    expect(rendered.match(/BASE_URL:/g)).toHaveLength(2);
    expect(rendered).toContain("openspec-pw doctor");
    expect(rendered.match(/E2E_API_ROLES:/g)).toHaveLength(1);
    const doctorBlock = rendered.slice(
      rendered.indexOf("run: openspec-pw doctor --json"),
      rendered.indexOf("- name: Run E2E tests"),
    );
    expect(doctorBlock).not.toContain("E2E_API_TOKEN");
    expect(doctorBlock).not.toContain("E2E_API_ROLES");
  });

  it("API target with a lockfile keeps npm ci and the npm cache", () => {
    const template = readTemplate();
    const rendered = renderWorkflowTemplate(template, { target: "api", apiHasLockfile: true });
    expect(rendered).toContain("run: npm ci");
    expect(rendered).toContain("cache: npm");
  });

  it("API target without a lockfile installs with npm and drops the cache", () => {
    const template = readTemplate();
    const rendered = renderWorkflowTemplate(template, { target: "api", apiHasLockfile: false });
    expect(rendered).toContain("run: npm install");
    expect(rendered).not.toContain("run: npm ci");
    expect(rendered).not.toContain("cache: npm");
  });

  it("Web target rendering stays byte-identical", () => {
    const template = readTemplate();
    expect(renderWorkflowTemplate(template, { target: "web" })).toBe(template);
  });

  it("keeps the template Run E2E block identical to the capture helper", () => {
    const lines = readTemplate().split("\n");
    const runAt = lines.findIndex(
      (line) => line.trim() === "run: |",
      lines.findIndex((line) => line.trim() === "- name: Run E2E tests"),
    );
    expect(runAt).toBeGreaterThan(-1);
    const indent = lines[runAt].match(/^\s*/)![0].length + 2;
    const body: string[] = [];
    for (let i = runAt + 1; i < lines.length; i++) {
      if (!lines[i].startsWith(" ".repeat(indent))) break;
      body.push(lines[i].slice(indent));
    }
    expect(body).toEqual(captureRunLines("openspec-pw-web-report.json"));
  });

  it("captures a JSON report and writes a non-blocking job summary", () => {
    const template = readTemplate();
    expect(template).toContain(
      'REPORT_FILE="$RUNNER_TEMP/openspec-pw-web-report.json"',
    );
    expect(template).toContain(
      "PW_HELP=$(npx --no-install playwright test --help 2>/dev/null || true)",
    );
    expect(template).toContain('CAPTURE_FILE="${REPORT_FILE}.capture"');
    expect(template).toContain(
      'PLAYWRIGHT_JSON_OUTPUT_FILE="$REPORT_FILE" npx playwright test --add-reporter=json',
    );
    expect(template).toContain('cp "${CAPTURE#reuse:}" "$REPORT_FILE"');
    expect(template).toContain("if npx playwright test; then");
    expect(template).not.toContain("export PLAYWRIGHT_JSON_OUTPUT_FILE=");
    expect(template).toContain("*) npx playwright test ;;");
    expect(template).toContain("playwright/lib/common");

    const summaryAt = template.indexOf("- name: Summarize test results");
    expect(summaryAt).toBeGreaterThan(template.indexOf("- name: Run E2E tests"));
    const summary = template.slice(summaryAt);
    expect(summary).toContain("if: always()");
    expect(summary).toContain("continue-on-error: true");
    expect(summary).toContain(
      '--report "$RUNNER_TEMP/openspec-pw-web-report.json"',
    );
    expect(summary).toContain(
      '--artifacts-url "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}#artifacts"',
    );
    expect(summary).toContain('>> "$GITHUB_STEP_SUMMARY"');
    expect(summary).not.toContain("secrets.");
    expect(summary).not.toContain("E2E_");
  });

  it("uses a distinct API report path and summary on the API target", () => {
    const rendered = renderWorkflowTemplate(readTemplate(), { target: "api" });
    expect(rendered).toContain(
      'REPORT_FILE="$RUNNER_TEMP/openspec-pw-api-report.json"',
    );
    expect(rendered).not.toContain("openspec-pw-web-report.json");
    expect(rendered).toContain(
      'PLAYWRIGHT_JSON_OUTPUT_FILE="$REPORT_FILE" npx playwright test --add-reporter=json',
    );
    expect(rendered).toContain("*) npx playwright test ;;");
    expect(rendered).toContain(
      '--report "$RUNNER_TEMP/openspec-pw-api-report.json"',
    );
  });

  it("keeps report capture and summary in the mini-program workflow", () => {
    const rendered = renderWorkflowTemplate(readTemplate(), {
      target: "miniprogram",
      buildCommand: "npm run build:mp-weixin",
    });
    expect(rendered).toContain(
      'REPORT_FILE="$RUNNER_TEMP/openspec-pw-web-report.json"',
    );
    expect(rendered).toContain(
      'PLAYWRIGHT_JSON_OUTPUT_FILE="$REPORT_FILE" npx playwright test --add-reporter=json',
    );
    expect(rendered).toContain("- name: Summarize test results");
    expect(rendered.indexOf("npm run build:mp-weixin")).toBeLessThan(
      rendered.indexOf("- name: Run E2E tests"),
    );
  });

  it("inserts the companion API step before the browser install with scoped env", () => {
    const template = readTemplate();
    const rendered = renderWorkflowTemplate(template, {
      target: "web",
      apiCompanion: true,
    });

    const apiAt = rendered.indexOf("- name: Run API E2E tests");
    const browserAt = rendered.indexOf("- name: Install Playwright browsers");
    const webAt = rendered.indexOf("- name: Run E2E tests");
    expect(apiAt).toBeGreaterThan(-1);
    expect(apiAt).toBeLessThan(browserAt);
    expect(browserAt).toBeLessThan(webAt);
    expect(rendered).toContain(
      "npx playwright test --config playwright.api.config.ts",
    );
    expect(rendered).toContain(
      'REPORT_FILE="$RUNNER_TEMP/openspec-pw-api-report.json"',
    );
    expect(rendered).toContain(
      'PLAYWRIGHT_JSON_OUTPUT_FILE="$REPORT_FILE" npx playwright test --config playwright.api.config.ts --add-reporter=json',
    );
    expect(rendered).toContain(
      'configLoader.resolveConfigLocation("playwright.api.config.ts")',
    );

    const apiBlock = rendered.slice(apiAt, browserAt);
    // The step is inserted as one contiguous block (no blank lines inside).
    expect(apiBlock).not.toMatch(/\n[ \t]*\n/);
    expect(apiBlock).toContain("E2E_API_BASE_URL: ${{ secrets.E2E_API_BASE_URL }}");
    expect(apiBlock).toContain(
      "E2E_API_SERVER_COMMAND: ${{ vars.E2E_API_SERVER_COMMAND }}",
    );
    expect(apiBlock).toContain("E2E_API_PORT: ${{ vars.E2E_API_PORT }}");
    expect(apiBlock).toContain("E2E_API_TOKEN: ${{ secrets.E2E_API_TOKEN }}");
    expect(apiBlock).toContain("E2E_API_ROLES: ${{ secrets.E2E_API_ROLES }}");
    expect(apiBlock).toContain("E2E_AUTH_API: ${{ vars.E2E_AUTH_API }}");
    // The API step never receives Web credentials or the Web origin.
    expect(apiBlock).not.toContain("E2E_USERNAME");
    expect(apiBlock).not.toContain("E2E_PASSWORD");
    expect(apiBlock).not.toMatch(/^\s*BASE_URL:/m);
    expect(apiBlock).not.toContain("PLAYWRIGHT_JSON_OUTPUT_FILE:");

    const summary = rendered.slice(
      rendered.indexOf("- name: Summarize test results"),
    );
    expect(summary).toMatch(
      /--report "\$RUNNER_TEMP\/openspec-pw-web-report\.json" \\\n\s+--report "\$RUNNER_TEMP\/openspec-pw-api-report\.json"/,
    );

    // Web credentials stay on the Web step; API env does not leak to it.
    const webBlock = rendered.slice(webAt);
    expect(webBlock).toContain("E2E_USERNAME");
    expect(webBlock).not.toContain("E2E_API_BASE_URL");

    // Doctor stays informational: it gets no API origin variables.
    const doctorBlock = rendered.slice(
      rendered.indexOf("run: openspec-pw doctor"),
      apiAt,
    );
    expect(doctorBlock).not.toContain("E2E_API_BASE_URL");
    expect(doctorBlock).not.toContain("E2E_API_TOKEN");

    // Both suites' result directories are uploaded; the browser install stays
    // for the Web suite only.
    expect(rendered).toContain("tests/api/test-results/");
    expect(rendered).toContain("tests/playwright/test-results/");
    expect(rendered.match(/run: npx playwright install/g)).toHaveLength(1);
  });
});

describe("CI report capture detection", () => {
  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

  function captureScript(text: string): string {
    const lines = text.split("\n");
    const start = lines.findIndex((line) =>
      line.includes("node - <<'NODE'"),
    );
    expect(start).toBeGreaterThan(-1);
    const script: string[] = [];
    for (let i = start + 1; i < lines.length; i++) {
      if (lines[i].trim() === "NODE") {
        return script.map((line) => line.replace(/^ {10}/, "")).join("\n");
      }
      script.push(lines[i]);
    }
    throw new Error("unterminated NODE heredoc");
  }

  function detectMode(config: string): string {
    const dir = mkdtempSync(join(tmpdir(), "openspec-pw-capture-"));
    try {
      symlinkSync(
        join(repoRoot, "node_modules"),
        join(dir, "node_modules"),
        process.platform === "win32" ? "junction" : "dir",
      );
      mkdirSync(join(dir, "tests"), { recursive: true });
      writeFileSync(join(dir, "playwright.config.js"), config);
      const script = captureScript(readTemplate());
      const result = spawnSync(process.execPath, ["-"], {
        cwd: dir,
        input: script,
        encoding: "utf-8",
        env: { ...process.env, CAPTURE_FILE: join(dir, "capture.txt") },
      });
      expect(result.status).toBe(0);
      return readFileSync(join(dir, "capture.txt"), "utf-8");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("adds a JSON reporter when the project has none", () => {
    expect(detectMode("module.exports = { testDir: './tests' };\n")).toBe(
      "add",
    );
  });

  it("reuses an existing JSON reporter output file", () => {
    const mode = detectMode(
      "module.exports = { testDir: './tests', reporter: [['json', { outputFile: 'reports/out.json' }]] };\n",
    );
    expect(mode.startsWith("reuse:")).toBe(true);
    expect(mode.endsWith(join("reports", "out.json"))).toBe(true);
  });

  it("leaves a stdout-only JSON reporter untouched", () => {
    expect(
      detectMode(
        "module.exports = { testDir: './tests', reporter: 'json' };\n",
      ),
    ).toBe("skip");
  });

  it("skips capture when the config cannot be loaded", () => {
    expect(
      detectMode("throw new Error('bad config');\n"),
    ).toBe("skip");
  });
});
