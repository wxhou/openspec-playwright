import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import {
  AUTO_PIPELINE_REL,
  BRANCH_PROTECTION_HINT,
  generateAutoPipeline,
} from "../src/commands/pipeline.js";

// The OpenSpec CLI version comes from the machine — pin it so the suite does
// not depend on which CLI is installed.
vi.mock("../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

const rawTemplate = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "auto-pipeline.yml"),
  "utf-8",
);
// Git checks templates out with CRLF on Windows; normalize before matching
// strings that end at a line break.
const template = rawTemplate.replace(/\r\n/g, "\n");

describe("pipeline template", () => {
  it("triggers on pull_request and workflow_dispatch, never on push", () => {
    expect(template).toMatch(/^ {2}pull_request:/m);
    expect(template).toMatch(/^ {2}workflow_dispatch:/m);
    expect(template).not.toMatch(/^ {2}push:/m);
  });

  it("never uses pull_request_target", () => {
    expect(template).not.toContain("pull_request_target");
  });

  it("keeps the gate job off the label event and the agent job off plain PRs", () => {
    expect(template).toContain("github.event_name == 'pull_request' && github.event.action != 'labeled'");
    expect(template).toContain("github.event.label.name == 'openspec:auto'");
    // Fork PRs must never reach the agent job: repo hooks run before trust.
    expect(template).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
  });

  it("pins the Claude Code version and checks it before running the agent", () => {
    expect(template).toContain("CLAUDE_CODE_VERSION:");
    expect(template).toContain('claude --version | grep -q "$CLAUDE_CODE_VERSION"');
    // Both workflow surfaces are probed; neither is assumed.
    expect(template).toContain(".claude/commands/opsx/apply.md");
    expect(template).toContain(".agents/skills/openspec-apply-change/SKILL.md");
  });

  it("never passes bare mode to the CLI", () => {
    // The template mentions --bare in a comment explaining why it is avoided.
    const commands = template
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(commands).not.toMatch(/--bare\b/);
  });

  it("uses permission-rule syntax for allowlists, not the colon form", () => {
    expect(template).toContain("Bash(npx *)");
    expect(template).not.toContain("Bash(npx:*)");
    expect(template).toContain("--tools");
    expect(template).toContain("--permission-prompts none");
  });

  it("bounds cost and time", () => {
    expect(template).toContain("--max-budget-usd");
    expect(template).toContain("--max-turns");
    expect(template).toMatch(/timeout-minutes:/);
    expect(template).toContain("CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS");
  });

  it("carries the self-verification loop and the independent gate run", () => {
    // Prompt tells the agent to keep going until the gate is green...
    expect(template).toContain("revise until it exits 0");
    // ...and the job runs the gate again on its own authority.
    expect(template).toMatch(/- name: Gate[\s\S]{0,200}openspec-pw gate/);
  });

  it("judges apply by task counts, not by the CLI exit code", () => {
    expect(template).toContain("completedTasks");
    expect(template).toContain("totalTasks");
  });

  it("covers the e2e stage with the deterministic plan gate", () => {
    expect(template).toContain("--auto");
    expect(template).toContain("--plan");
  });

  it("points the plan gate at the path the e2e skill writes", () => {
    expect(template).toContain(
      'openspec-pw coverage "$CHANGE" --plan "openspec/changes/$CHANGE/specs/playwright/test-plan.md"',
    );
    const skill = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "e2e-command.md"),
      "utf-8",
    );
    expect(skill).toContain("openspec/changes/<name>/specs/playwright/test-plan.md");
  });

  it("forwards auth inputs to the e2e stage", () => {
    expect(template).toContain("E2E_USERNAME: ${{ secrets.E2E_USERNAME }}");
    expect(template).toContain(
      "E2E_AUTH_REQUIRED: ${{ vars.E2E_AUTH_REQUIRED || 'false' }}",
    );
    expect(template).toContain("E2E_AUTH_CHECK_PATH: ${{ vars.E2E_AUTH_CHECK_PATH }}");
    expect(template).toMatch(/- name: Gate[\s\S]{0,700}E2E_AUTH_REQUIRED/);
  });

  it("runs E2E on label events and installs the e2e command", () => {
    // A missing `inputs` context on pull_request label events compares equal
    // to false; without the event guard the E2E stage is skipped.
    expect(template).toContain(
      "github.event_name != 'workflow_dispatch' || inputs.e2e != false",
    );
    // `.claude/` is gitignored; a fresh runner must regenerate the command.
    expect(template).toContain("openspec-pw init --tools claude --no-hook");
    expect(template).not.toContain("--no-mcp");
    expect(template).toContain(".agents/skills/openspec-e2e/SKILL.md");
    expect(template).toContain(".claude/skills/openspec-e2e");
  });

  it("runs verify after the gate, advisory only, and records it in the PR", () => {
    const gate = template.lastIndexOf("- name: Gate\n");
    const verify = template.indexOf("- name: Verify (advisory)");
    const pr = template.indexOf("- name: Open or update the PR");
    expect(gate).toBeGreaterThan(-1);
    expect(verify).toBeGreaterThan(gate);
    expect(pr).toBeGreaterThan(verify);
    expect(template).toContain("continue-on-error: true");
    expect(template).toContain('"$VERIFY $CHANGE"');
    expect(template).toContain("--body-file pr-body.md");
    // The PR body carries per-check gate results, flags, per-stage costs and the report.
    expect(template).toMatch(/\.checks\[\]/);
    expect(template).toMatch(/\.flags\[\]\?/);
    expect(template).toMatch(/Costs: apply/);
    expect(template).toContain("### Verify (advisory)");
  });

  it("writes the scenario ledger only when e2e and --add-reporter are available", () => {
    const start = template.lastIndexOf("- name: Gate\n");
    const rest = template.slice(start);
    const end = rest.indexOf("\n      - name: ", "- name: Gate\n".length);
    const gate = end === -1 ? rest : rest.slice(0, end);

    expect(gate).toMatch(
      /if \[ "\$E2E" = "false" \]; then\n\s+ARGS\+=\(--skip e2e\)\n\s+else/,
    );
    expect(gate).toContain(
      "PW_HELP=$(npx --no-install playwright test --help 2>/dev/null || true)",
    );
    expect(gate).toMatch(
      /--add-reporter\*\) ARGS\+=\(--ledger "\$RUNNER_TEMP\/ledger" --require-verified\)/,
    );
    expect(gate).toContain(
      "::warning::Playwright with --add-reporter unavailable",
    );
    // The skip and ledger flags live in mutually exclusive branches: the only
    // --ledger occurrence sits on the --add-reporter branch.
    expect(gate.match(/--ledger/g)).toHaveLength(1);
    expect(gate.match(/--require-verified/g)).toHaveLength(1);
    const ledgerLine = gate
      .split("\n")
      .find((line) => line.includes("--ledger"));
    expect(ledgerLine).toContain("*--add-reporter*");
    expect(ledgerLine).toContain("--require-verified");
    const skipLine = gate
      .split("\n")
      .find((line) => line.includes("--skip e2e"));
    expect(skipLine).not.toContain("--ledger");
    expect(skipLine).not.toContain("--require-verified");

    const prGate = template.slice(
      template.indexOf("- name: Gate\n"),
      template.indexOf("\n  agent:"),
    );
    expect(prGate).toContain(
      "openspec-pw gate --only lint,typecheck,test,flake --keep-going",
    );
    expect(prGate).not.toContain("--ledger");
  });

  it("uploads the ledger as a separate artifact, leaving existing reports alone", () => {
    const start = template.indexOf("- name: Upload scenario ledger");
    expect(start).toBeGreaterThan(-1);
    // The ledger belongs to the agent job, which is the only job that runs E2E.
    const agentStart = template.indexOf("\n  agent:");
    expect(start).toBeGreaterThan(agentStart);
    expect(template.slice(0, agentStart)).not.toContain(
      "Upload scenario ledger",
    );
    const upload = template.slice(start);
    expect(upload).toContain("if: always()");
    expect(upload).toContain("name: openspec-ledger-${{ github.run_id }}");
    expect(upload).toContain("${{ runner.temp }}/ledger.json");
    expect(upload).toContain("${{ runner.temp }}/ledger.md");
    expect(upload).toContain("if-no-files-found: ignore");
    expect(upload).toMatch(/retention-days:\s*14/);

    // Mixing runner-temp paths into the existing upload would move its root.
    const reports = template.slice(
      template.indexOf("- name: Upload reports"),
      start,
    );
    expect(reports).not.toContain("runner.temp");
    expect(reports).toMatch(/retention-days:\s*14/);
  });

  it("appends the ledger to the PR body only when its status is ok", () => {
    const pr = template.slice(template.indexOf("- name: Open or update the PR"));
    expect(pr).toContain(
      'if [ -f "$LEDGER_JSON" ] && [ "$(jq -r \'.status // "unavailable"\' "$LEDGER_JSON" 2>/dev/null)" = "ok" ]; then',
    );
    expect(pr).toContain('head -n 200 "$RUNNER_TEMP/ledger.md"');
    expect(pr).toContain('wc -l < "$RUNNER_TEMP/ledger.md"');
    expect(pr).toContain(
      "_Truncated to the first 200 lines; the full ledger is in the job artifacts._",
    );

    // The ledger body is printed only inside the ok guard, after the flags.
    const section = pr.indexOf('head -n 200 "$RUNNER_TEMP/ledger.md"');
    expect(section).toBeGreaterThan(pr.indexOf('= "ok"'));
    expect(section).toBeGreaterThan(
      pr.indexOf("Flags (review before trusting the gate)"),
    );
    expect(section).toBeLessThan(pr.indexOf("Costs: apply"));
    // ledger.md already opens with its own heading; do not add a second one.
    expect(pr).not.toContain("### Scenario ledger");
  });

  it("regenerates the workflow surface and resolves it before the agent runs", () => {
    // `.claude/` sits in init's managed gitignore block, so a check that expects
    // a committed command file could never pass.
    expect(template).toContain("openspec init --tools claude");
    // A clean runner has no global workflow list; without this, custom installs 0.
    expect(template).toContain(
      `openspec config set workflows '["apply","verify"]'`,
    );
    expect(template).toContain("--scope project");
    expect(template).toContain("--profile custom");
    expect(template).not.toContain("--profile core");
    // Detection runs after both init steps.
    const init = template.indexOf("openspec-pw init --tools claude");
    const detect = template.indexOf("MAJOR=$(openspec --version");
    expect(init).toBeGreaterThan(-1);
    expect(detect).toBeGreaterThan(init);
    // The resolved names cross step boundaries through $GITHUB_ENV.
    expect(template).toContain('echo "APPLY=$APPLY" >> "$GITHUB_ENV"');
    expect(template).toContain('echo "VERIFY=$VERIFY" >> "$GITHUB_ENV"');
    expect(template).toContain('echo "E2E=$E2E" >> "$GITHUB_ENV"');
    // Every stage consumes the resolved names, not a hardcoded one.
    expect(template).toContain('claude -p "$APPLY $CHANGE');
    expect(template).toContain('claude -p "$E2E $CHANGE');
    expect(template).toContain('claude -p "$VERIFY $CHANGE"');
  });

  it("does not commit OpenSpec's generated skills in the auto PR", () => {
    const prBlock = template.slice(
      template.indexOf("- name: Open or update the PR"),
    );
    expect(prBlock).toContain("git add -A");
    expect(prBlock).toContain("git reset -q -- .agents/skills/openspec-*");
  });

  it("installs a supported OpenSpec major", () => {
    expect(template).not.toContain("@fission-ai/openspec@1");
    expect(template).toContain("@fission-ai/openspec@latest");
    const workflow = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "github-workflow.yml"),
      "utf-8",
    );
    expect(workflow).not.toContain("@fission-ai/openspec@1");
    expect(workflow).toContain("@fission-ai/openspec@latest");
  });

  it("gives the advisory verify step shell access without edit tools", () => {
    // Prefix rules like `Bash(npm *)` reject compound commands, and under
    // `--permission-prompts none` a rejected call is simply denied.
    const verifyBlock = template.slice(template.indexOf("- name: Verify (advisory)"));
    expect(verifyBlock).toContain('--tools "Bash,Read"');
    expect(verifyBlock).toContain('--allowedTools "Read" "Bash"');
    expect(verifyBlock).not.toContain("--tools \"Bash,Read,Edit,Write\"");
  });

  it("gates the cheap checks before the browser-driven stage", () => {
    // lint/typecheck/test are seconds and free; E2E needs a server and a
    // browser. A half-finished apply must not reach the expensive stage.
    const apply = template.indexOf("- name: Apply change");
    const staticGate = template.indexOf("- name: Gate (static)");
    const e2e = template.indexOf("- name: Generate E2E tests");
    // `- name: Gate` also exists in the PR job, which comes first in the file.
    const fullGate = template.lastIndexOf("- name: Gate\n");
    const verify = template.indexOf("- name: Verify (advisory)");
    expect(apply).toBeGreaterThan(-1);
    expect(staticGate).toBeGreaterThan(apply);
    expect(e2e).toBeGreaterThan(staticGate);
    expect(fullGate).toBeGreaterThan(e2e);
    expect(verify).toBeGreaterThan(fullGate);
  });

  it("keeps the apply self-check off e2e until the tests exist", () => {
    // The "scenarios but no tests" guard fails a full gate before the E2E
    // stage has run, so asking the agent for a full gate is a loop that can
    // never terminate — and an unsatisfiable check invites a stub test.
    const applyBlock = template.slice(
      template.indexOf("- name: Apply change"),
      template.indexOf("- name: Check task completion"),
    );
    expect(applyBlock).toContain("openspec-pw gate $CHANGE --skip e2e");
    expect(applyBlock).toContain("do not write them yourself");
  });

  it("does not let tee swallow a red gate", () => {
    const gateBlock = template.slice(template.lastIndexOf("- name: Gate\n"));
    expect(gateBlock).toContain("set -o pipefail");
  });

  it("writes a PR gate summary on failure without changing checks or permissions", () => {
    const prJob = template.slice(
      template.indexOf("  gate:"),
      template.indexOf("\n  agent:"),
    );
    expect(prJob).toContain(
      "openspec-pw gate --only lint,typecheck,test,flake --keep-going --json | tee gate.json",
    );
    expect(prJob).toContain("set -o pipefail");
    const summaryAt = prJob.indexOf("- name: Write job summary");
    expect(summaryAt).toBeGreaterThan(prJob.indexOf("- name: Gate\n"));
    const summary = prJob.slice(summaryAt);
    expect(summary).toContain("if: always()");
    expect(summary).toContain("continue-on-error: true");
    expect(summary).toContain("--gate gate.json");
    expect(summary).toContain('>> "$GITHUB_STEP_SUMMARY"');
    expect(summary).toContain("actions/runs/${{ github.run_id }}#artifacts");
    expect(summary).not.toContain("secrets.");
    expect(summary).not.toContain("--ledger");

    const permissions = template
      .slice(template.indexOf("permissions:"), template.indexOf("concurrency:"))
      .trim()
      .split("\n")
      .map((line) => line.trim());
    expect(permissions).toEqual([
      "permissions:",
      "contents: write",
      "pull-requests: write",
    ]);
    expect(template).not.toContain("gh pr comment");
  });

  it("writes the agent summary after Gate and includes an existing ledger", () => {
    const gateAt = template.lastIndexOf("- name: Gate\n");
    const summaryAt = template.indexOf("- name: Write job summary", gateAt);
    expect(summaryAt).toBeGreaterThan(gateAt);
    const nextStep = template.indexOf("\n      - name: ", summaryAt + 1);
    const summary = template.slice(summaryAt, nextStep === -1 ? undefined : nextStep);
    expect(summary).toContain("if: always()");
    expect(summary).toContain("continue-on-error: true");
    expect(summary).toContain("ARGS=(--gate gate.json");
    expect(summary).toContain('if [ -f "$RUNNER_TEMP/ledger.json" ]; then');
    expect(summary).toContain('ARGS+=(--ledger "$RUNNER_TEMP/ledger.json")');
    expect(summary).toContain(
      'openspec-pw summary "${ARGS[@]}" >> "$GITHUB_STEP_SUMMARY"',
    );
    expect(summary).not.toContain("secrets.");
  });

  it("skips the e2e check when E2E generation is switched off", () => {
    const gateBlock = template.slice(template.lastIndexOf("- name: Gate\n"));
    expect(gateBlock).toContain('"$E2E" = "false"');
    expect(gateBlock).toContain("--skip e2e");
  });

  it("references credentials only through secrets", () => {
    for (const line of template.split("\n")) {
      if (/(API_KEY|TOKEN)\s*:/.test(line) && !line.includes("secrets.")) {
        // Env keys are fine; assignments of literal values are not.
        expect(line, `literal credential on: ${line}`).toMatch(
          /ANTHROPIC_API_KEY: \$\{\{ secrets\.ANTHROPIC_API_KEY \}\}|GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}|-z "\$ANTHROPIC_API_KEY"/,
        );
      }
    }
    expect(template).not.toMatch(/sk-ant-[A-Za-z0-9]/);
  });
});

describe("BRANCH_PROTECTION_HINT", () => {
  it("names the required status check and says the tool cannot set it", () => {
    expect(BRANCH_PROTECTION_HINT).toContain("required status check");
    expect(BRANCH_PROTECTION_HINT).toContain("cannot be changed from here");
  });
});

describe("generateAutoPipeline", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pipeline-test-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("creates the workflow on first run", () => {
    const result = generateAutoPipeline(root);
    expect("status" in result && result.status).toBe("created");
    expect(existsSync(join(root, AUTO_PIPELINE_REL))).toBe(true);
    expect(readFileSync(join(root, AUTO_PIPELINE_REL), "utf-8")).toBe(rawTemplate);
  });

  it("renders the API variant without a lockfile", () => {
    const result = generateAutoPipeline(root, "api");
    expect("status" in result && result.status).toBe("created");
    const workflow = readFileSync(join(root, AUTO_PIPELINE_REL), "utf-8");
    expect(workflow).not.toContain("npx playwright install");
    expect(workflow.match(/^\s*-\s+run: npm install$/gm)).toHaveLength(2);
    expect(workflow).not.toContain("run: npm ci");
    expect(workflow).not.toContain("cache: npm");
    expect(workflow).toContain("E2E_SERVER_COMMAND: ${{ vars.E2E_SERVER_COMMAND }}");
    expect(workflow.match(/E2E_API_TOKEN:/g)).toHaveLength(2);
    expect(workflow.match(/E2E_API_ROLES:/g)).toHaveLength(2);
  });

  it("renders the API variant with a lockfile", () => {
    writeFileSync(join(root, "package-lock.json"), "{}\n");
    const result = generateAutoPipeline(root, "api");
    expect("status" in result && result.status).toBe("created");
    const workflow = readFileSync(join(root, AUTO_PIPELINE_REL), "utf-8");
    expect(workflow.match(/^\s*-\s+run: npm ci$/gm)).toHaveLength(2);
    expect(workflow.match(/cache: npm/g)).toHaveLength(2);
  });

  it("renders the Web + API companion variant with both suites' env", () => {
    const result = generateAutoPipeline(root, "web", true);
    expect("status" in result && result.status).toBe("created");
    const workflow = readFileSync(join(root, AUTO_PIPELINE_REL), "utf-8");

    expect(workflow).toContain(
      "E2E_API_SERVER_COMMAND: ${{ vars.E2E_API_SERVER_COMMAND }}",
    );
    expect(workflow.match(/E2E_API_BASE_URL:/g)).toHaveLength(2);
    expect(workflow).toContain("tests/api/test-results/");
    expect(workflow).toContain("tests/playwright/test-results/");

    const gate = workflow.slice(
      workflow.indexOf("  gate:"),
      workflow.indexOf("  agent:"),
    );
    expect(gate).not.toContain("E2E_API_BASE_URL");
    expect(gate).not.toContain("E2E_API_TOKEN");
    expect(gate).not.toContain("E2E_API_SERVER_COMMAND");
  });

  it("never overwrites an edited workflow", () => {
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    const path = join(root, AUTO_PIPELINE_REL);
    writeFileSync(path, "# my own workflow\n");

    const result = generateAutoPipeline(root);
    expect("status" in result && result.status).toBe("exists");
    expect(readFileSync(path, "utf-8")).toBe("# my own workflow\n");
  });
});

describe("init --auto-pipeline", () => {
  let root: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const logs: string[] = [];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pipeline-init-"));
    mkdirSync(join(root, "openspec"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ scripts: { dev: "vite" } }),
    );
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    logs.length = 0;
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cwdSpy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps the OpenSpec artifacts committable", async () => {
    // CI checks out the repository: with `openspec/` ignored there is no
    // change to apply, validate or test.
    const { init } = await import("../src/commands/init.js");
    await init({ tools: "none", autoPipeline: true });

    expect(existsSync(join(root, AUTO_PIPELINE_REL))).toBe(true);
    const gitignore = readFileSync(join(root, ".gitignore"), "utf-8");
    expect(gitignore).toContain("# openspec-pw: begin managed block");
    expect(gitignore).not.toContain("openspec/");
  });

  it("a plain re-init keeps openspec/ committable once the workflow exists", async () => {
    const { init } = await import("../src/commands/init.js");
    await init({ tools: "none", autoPipeline: true });
    // No --auto-pipeline this time — the workflow on disk is the only signal.
    await init({ tools: "none" });

    const gitignore = readFileSync(join(root, ".gitignore"), "utf-8");
    expect(gitignore).not.toContain("\nopenspec/\n");
  });

  it("warns when a rule outside the managed block still ignores openspec/", async () => {
    writeFileSync(join(root, ".gitignore"), "openspec/\n");
    const { init } = await import("../src/commands/init.js");
    await init({ tools: "none", autoPipeline: true });

    expect(
      logs.some((l) => l.includes("is ignored outside the managed block")),
    ).toBe(true);
  });
});
