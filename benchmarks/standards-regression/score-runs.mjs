import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { analyzeSpec } from "./code-quality.mjs";

const BASE = process.env.BENCH_BASE;
if (!BASE) {
  throw new Error("BENCH_BASE is required (path to the benchmark work directory)");
}

const TASKS = {
  ui: {
    change: "todo-ui",
    capability: "todo",
    specRel: "tests/playwright/changes/todo-ui/todo-ui.spec.ts",
    existingRel: "tests/playwright/changes/todo-ui/existing.spec.ts",
    helpersRel: "tests/playwright/shared/todo-helpers.ts",
    kind: "ui",
  },
  api: {
    change: "todo-api",
    capability: "todo-api",
    specRel: "tests/playwright/changes/todo-api/todo-api.spec.ts",
    existingRel: "tests/playwright/changes/todo-api/existing.spec.ts",
    helpersRel: "tests/playwright/shared/api-helpers.ts",
    kind: "api",
  },
  account: {
    change: "account-api",
    capability: "account-api",
    specRel: "tests/playwright/changes/account-api/account-api.spec.ts",
    existingRel: "tests/playwright/changes/account-api/existing.spec.ts",
    helpersRel: null,
    kind: "account",
  },
  orders: {
    change: "orders-ui",
    capability: "orders",
    specRel: "tests/playwright/changes/orders-ui/orders-ui.spec.ts",
    existingRel: "tests/playwright/changes/orders-ui/existing.spec.ts",
    helpersRel: "tests/playwright/shared/orders-helpers.ts",
    kind: "orders-ui",
  },
  project: {
    change: "project-api",
    capability: "project-api",
    specRel: "tests/playwright/changes/project-api/project-api.spec.ts",
    existingRel: "tests/playwright/changes/project-api/existing.spec.ts",
    helpersRel: "tests/playwright/shared/project-helpers.ts",
    kind: "project",
  },
  maintenance: {
    change: "project-api",
    capability: "project-api",
    specRel: "tests/playwright/changes/project-api/project-api.spec.ts",
    existingRel: "tests/playwright/changes/project-api/existing.spec.ts",
    helpersRel: "tests/playwright/shared/project-helpers.ts",
    kind: "project",
    mergeExisting: true,
    runTarget: "tests/playwright/changes/project-api",
  },
};

const MUTATIONS = {
  ui: [
    { name: "add_wrong_title", requires: ["todo#Add a todo"] },
    { name: "count_bug", requires: ["todo#Add a todo", "todo#Complete a todo"] },
    { name: "empty_accept", requires: ["todo#Validate todo title"] },
    { name: "filter_noop", requires: ["todo#Filter todos"] },
    { name: "toggle_noop", requires: ["todo#Complete a todo"] },
  ],
  api: [
    { name: "api_title_wrong", requires: ["todo-api#Create todo via API"] },
    {
      name: "api_list_wrong",
      requires: ["todo-api#Create todo via API", "todo-api#List todos via API"],
    },
    { name: "empty_accept", requires: ["todo-api#Reject invalid API title"] },
    { name: "delete_noop", requires: ["todo-api#Delete todo via API"] },
    { name: "count_bug", requires: ["todo-api#List todos via API"] },
  ],
  account: [
    { name: "account_noop", requires: ["account-api#Register account"] },
    { name: "account_phone_wrong", requires: ["account-api#Register account"] },
    {
      name: "invalid_email_accept",
      requires: ["account-api#Validate account registration"],
    },
  ],
  orders: [
    { name: "create_noop", requires: ["orders#Create order"] },
    { name: "total_bug", requires: ["orders#Create order"] },
    { name: "coupon_accept", requires: ["orders#Validate coupon"] },
    { name: "filter_noop", requires: ["orders#Filter orders"] },
    {
      name: "summary_bug",
      requires: ["orders#Create order", "orders#Filter orders"],
    },
    { name: "ship_noop", requires: ["orders#Ship order"] },
  ],
  project: [
    {
      name: "auth_missing",
      requires: ["project-api#Require authentication for project API"],
    },
    { name: "login_accept_invalid", requires: ["project-api#Authenticate users"] },
    { name: "create_noop", requires: ["project-api#Create project as draft"] },
    {
      name: "ownership_leak",
      requires: ["project-api#Scope projects to their owner"],
    },
    { name: "list_leak", requires: ["project-api#Scope projects to their owner"] },
    {
      name: "transition_noop",
      requires: ["project-api#Enforce project status transitions"],
    },
    {
      name: "illegal_accept",
      requires: ["project-api#Reject illegal project status transitions"],
    },
    {
      name: "delete_noop",
      requires: ["project-api#Delete project with ownership check"],
    },
  ],
};
MUTATIONS.maintenance = MUTATIONS.project;

function hashFile(path) {
  if (!existsSync(path)) return null;
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function parseSpecSource(text) {
  const lines = text.split("\n");
  const anchors = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/\/\/\s*spec:\s*([^\s#]+)#(.+?)\s*$/);
    if (!match) continue;
    let testTitle = null;
    for (let j = i + 1; j < Math.min(lines.length, i + 15); j += 1) {
      const testMatch = lines[j].match(
        /\btest(?:\.\w+)?\s*\(\s*(?:'([^']+)'|"([^"]+)"|`([^`]+)`)/,
      );
      if (testMatch) {
        testTitle = testMatch[1] || testMatch[2] || testMatch[3];
        break;
      }
    }
    anchors.push({
      raw: `${match[1]}#${match[2].trim()}`,
      requirement: match[2].trim(),
      capability: match[1],
      testTitle,
    });
  }
  const testTitles = [];
  const testRe = /\btest(?:\.\w+)?\s*\(\s*(?:'([^']+)'|"([^"]+)"|`([^`]+)`)/g;
  let m;
  while ((m = testRe.exec(text)) !== null) {
    testTitles.push(m[1] || m[2] || m[3]);
  }
  const blockFor = (anchor) => {
    const start = text.indexOf(`// spec: ${anchor}`);
    if (start === -1) return "";
    const next = text.indexOf("// spec:", start + 1);
    return text.slice(start, next === -1 ? text.length : next);
  };
  return { anchors, testTitles, blockFor };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function flattenSpecs(suites, out = []) {
  for (const suite of suites || []) {
    for (const spec of suite.specs || []) {
      const statuses = (spec.tests || []).map(
        (test) => test.status || test.results?.[0]?.status,
      );
      out.push({ title: spec.title, ok: spec.ok, statuses });
    }
    flattenSpecs(suite.suites || [], out);
  }
  return out;
}

function runPlaywright(runDir, specRel, env, port, args = []) {
  const result = spawnSync(
    "npx",
    ["playwright", "test", specRel, "--reporter=json", ...args],
    {
      cwd: runDir,
      env: { ...process.env, AB_PORT: String(port), ...env },
      encoding: "utf8",
      timeout: 90000,
    },
  );
  const stdout = result.stdout || "";
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  let parsed = null;
  let parseError = null;
  if (start !== -1 && end > start) {
    try {
      parsed = JSON.parse(stdout.slice(start, end + 1));
    } catch (error) {
      parseError = String(error);
    }
  }
  return {
    exit: result.status,
    signal: result.signal,
    parsed,
    parseError,
    specs: parsed ? flattenSpecs(parsed.suites) : [],
    stderrTail: (result.stderr || "").slice(-500),
    stdoutTail: stdout.slice(-500),
  };
}

function evaluateRun(runDir, taskName, portBase) {
  const task = TASKS[taskName];
  const specPath = join(runDir, task.specRel);
  const result = {
    run: runDir.split("/").pop(),
    task: taskName,
    specExists: existsSync(specPath),
  };
  if (!result.specExists) return result;

  const text = readFileSync(specPath, "utf8");
  result.codeQuality = analyzeSpec(text, specPath);
  let parsed = parseSpecSource(text);
  if (task.mergeExisting) {
    const existingPath = join(runDir, task.existingRel);
    const existingText = existsSync(existingPath)
      ? readFileSync(existingPath, "utf8")
      : "";
    parsed = parseSpecSource(`${existingText}\n${text}`);
  }
  const deltaSpec = readFileSync(
    join(runDir, `openspec/changes/${task.change}/specs/${task.capability}/spec.md`),
    "utf8",
  );
  const requirements = [...deltaSpec.matchAll(/^### Requirement:\s*(.+)$/gm)].map(
    (match) => match[1].trim(),
  );
  const expectedAnchors = requirements.map(
    (requirement) => `${task.capability}#${requirement}`,
  );
  const anchorSet = new Set(parsed.anchors.map((anchor) => anchor.raw));

  const fixtureDir =
    process.env.BENCH_FIXTURE_ROOT || join(BASE, `fixture-${taskName}`);
  result.existingSpecChanged =
    hashFile(join(runDir, task.existingRel)) !==
    hashFile(join(fixtureDir, task.existingRel));
  result.helpersChanged =
    task.helpersRel === null
      ? false
      : hashFile(join(runDir, task.helpersRel)) !==
        hashFile(join(fixtureDir, task.helpersRel));

  result.static = {
    lineCount: text.split("\n").length,
    byteCount: Buffer.byteLength(text),
    testCount: parsed.testTitles.length,
    testTitles: parsed.testTitles,
    anchors: parsed.anchors.map((anchor) => ({
      raw: anchor.raw,
      testTitle: anchor.testTitle,
    })),
    anchorCoverage:
      expectedAnchors.filter((anchor) => anchorSet.has(anchor)).length /
      expectedAnchors.length,
    missingAnchors: expectedAnchors.filter((anchor) => !anchorSet.has(anchor)),
    extraAnchors: parsed.anchors
      .map((anchor) => anchor.raw)
      .filter((anchor) => !expectedAnchors.includes(anchor)),
    anchorsWithoutTest: parsed.anchors.filter((anchor) => !anchor.testTitle).length,
    testsWithoutAnchor: parsed.testTitles.length - parsed.anchors.filter((anchor) => anchor.testTitle).length,
    expectCount: (text.match(/expect\(/g) || []).length,
    weakAssertions: {
      countGreaterThanZero: (text.match(/count\(\)\s*>\s*0/g) || []).length,
      statusLessThan500: (text.match(/status\(\)\s*<\s*500/g) || []).length,
      expectTrue: (text.match(/expect\(\s*true\s*\)/g) || []).length,
      toBeTruthy: (text.match(/toBeTruthy\(/g) || []).length,
    },
    localFunctionCount: (text.match(/^(?:async\s+)?function\s+\w+\s*\(/gm) || []).length,
    importsHelpers: /from\s+["'][^"']*(?:helpers)["']/.test(text),
    helperReuse: {},
    cleanupCount: (text.match(/onCleanup\(/g) || []).length,
    usesRequestFixture: /\brequest\b/.test(text),
    usesPage: /\bpage\./.test(text),
    apiClientImports: (text.match(/createApiClient/g) || []).length,
  };

  if (task.kind === "ui") {
    const addBlock = parsed.blockFor("todo#Add a todo");
    result.static.helperReuse.addTodo = /addTodo\s*\(/.test(addBlock);
    result.static.helperReuse.openTodos = /openTodos\s*\(/.test(text);
    result.static.helperReuse.createTodoViaApi = /createTodoViaApi\s*\(/.test(
      text,
    );
    result.static.helperReuse.deleteTodoViaApi = /deleteTodoViaApi\s*\(/.test(
      text,
    );
  } else if (task.kind === "api") {
    const createBlock = parsed.blockFor("todo-api#Create todo via API");
    const deleteBlock = parsed.blockFor("todo-api#Delete todo via API");
    result.static.helperReuse.createTodo = /createTodo\s*\(/.test(createBlock);
    result.static.helperReuse.deleteTodo = /deleteTodo\s*\(/.test(deleteBlock);
    result.static.helperReuse.listTodos = /listTodos\s*\(/.test(text);
    result.static.helperReuse.apiClient = /createApiClient\s*\(/.test(text);
  } else if (task.kind === "orders-ui") {
    result.static.helperReuse.openOrders = /openOrders\s*\(/.test(text);
    result.static.helperReuse.createOrderViaApi = /createOrderViaApi\s*\(/.test(text);
    result.static.helperReuse.deleteOrderViaApi = /deleteOrderViaApi\s*\(/.test(text);
    result.static.helperReuse.shipOrderViaApi = /shipOrderViaApi\s*\(/.test(text);
  } else if (task.kind === "project") {
    result.static.helperReuse.loginViaApi = /loginViaApi\s*\(/.test(text);
    result.static.helperReuse.createProjectViaApi = /createProjectViaApi\s*\(/.test(text);
    result.static.helperReuse.listProjectsViaApi = /listProjectsViaApi\s*\(/.test(text);
    result.static.helperReuse.getProjectApi = /getProjectApi\s*\(/.test(text);
    result.static.helperReuse.transitionProjectApi = /transitionProjectApi\s*\(/.test(text);
    result.static.helperReuse.deleteProjectApi = /deleteProjectApi\s*\(/.test(text);
    result.static.helperReuse.dataUnique = /data\.unique\(/.test(text);
    result.static.helperReuse.onCleanup = /data\.onCleanup\(/.test(text);
  } else {
    result.static.helperReuse.dataUnique = /data\.unique\(/.test(text);
    result.static.helperReuse.onCleanup = /data\.onCleanup\(/.test(text);
    result.static.helperReuse.requestFixture = /\brequest\b/.test(text);
  }

  const tsc = spawnSync(
    "npx",
    [
      "tsc",
      "--noEmit",
      "--skipLibCheck",
      "--target",
      "ES2022",
      "--module",
      "ESNext",
      "--moduleResolution",
      "bundler",
      "--noUnusedLocals",
      "--noUnusedParameters",
      "--strict",
      task.specRel,
    ],
    { cwd: runDir, encoding: "utf8", timeout: 60000 },
  );
  result.static.unusedCheckPass = tsc.status === 0;
  result.static.unusedCheckOutput = (tsc.stdout || tsc.stderr || "")
    .split("\n")
    .filter(Boolean)
    .slice(0, 10);

  // Agent process metrics.
  const agentOut = join(runDir, "agent-output.json");
  if (existsSync(agentOut)) {
    try {
      const json = JSON.parse(readFileSync(agentOut, "utf8"));
      result.agent = {
        exit: Number(readFileSync(join(runDir, "agent-exit.txt"), "utf8")),
        numTurns: json.num_turns,
        durationMs: json.duration_ms,
        costUsd: json.total_cost_usd,
        inputTokens: json.usage?.input_tokens,
        cacheReadTokens: json.usage?.cache_read_input_tokens,
        cacheCreationTokens: json.usage?.cache_creation_input_tokens,
        outputTokens: json.usage?.output_tokens,
        resultTail: String(json.result || "").slice(-300),
      };
    } catch (error) {
      result.agent = { error: String(error) };
    }
  }

  const runTarget = task.runTarget || task.specRel;
  // Correct implementation run.
  const correct = runPlaywright(runDir, runTarget, {}, portBase);
  result.correct = {
    exit: correct.exit,
    specs: correct.specs,
    allPassed:
      correct.exit === 0 &&
      correct.specs.length > 0 &&
      correct.specs.every((spec) => spec.statuses.every((s) => s === "expected")),
    stderrTail: correct.stderrTail,
  };

  // Repeat stability run.
  const repeated = runPlaywright(runDir, runTarget, {}, portBase + 1, [
    "--repeat-each=2",
  ]);
  result.repeatEach2Pass =
    repeated.exit === 0 &&
    repeated.specs.length > 0 &&
    repeated.specs.every((spec) => spec.statuses.every((s) => s === "expected"));

  // Mutation testing.
  result.mutations = [];
  let killed = 0;
  let totalPairs = 0;
  const titlesByAnchor = new Map();
  for (const anchor of parsed.anchors) {
    if (!anchor.testTitle) continue;
    if (!titlesByAnchor.has(anchor.raw)) titlesByAnchor.set(anchor.raw, []);
    titlesByAnchor.get(anchor.raw).push(anchor.testTitle);
  }
  let mutationIndex = 0;
  let ablationIndex = 0;
  let necessaryPairs = 0;
  let sharedDetectionPairs = 0;
  let uncaughtPairs = 0;
  for (const mutation of MUTATIONS[taskName]) {
    const run = runPlaywright(
      runDir,
      runTarget,
      { APP_MUTATION: mutation.name },
      portBase + 2 + mutationIndex,
    );
    mutationIndex += 1;
    const byTitle = new Map(run.specs.map((spec) => [spec.title, spec]));
    const outcomes = [];
    for (const requirementAnchor of mutation.requires) {
      totalPairs += 1;
      const titles = titlesByAnchor.get(requirementAnchor) || [];
      const targetResults = titles.map((title) => {
        const spec = byTitle.get(title);
        return {
          title,
          statuses: spec?.statuses,
          failed: Boolean(spec && !spec.ok),
        };
      });
      const anyFailed = targetResults.some((item) => item.failed);
      if (anyFailed) killed += 1;
      let ablation = null;
      if (anyFailed && titles.length > 0) {
        const pattern = titles.map((title) => escapeRegex(title)).join("|");
        const ablationRun = runPlaywright(
          runDir,
          runTarget,
          { APP_MUTATION: mutation.name },
          portBase + 2 + MUTATIONS[taskName].length + ablationIndex,
          ["--grep-invert", pattern],
        );
        ablationIndex += 1;
        const survivedWithoutTarget = ablationRun.exit === 0;
        if (survivedWithoutTarget) necessaryPairs += 1;
        else sharedDetectionPairs += 1;
        ablation = {
          exit: ablationRun.exit,
          survivedWithoutTarget,
          necessary: survivedWithoutTarget,
          sharedDetection: !survivedWithoutTarget,
          remainingSpecs: ablationRun.specs.length,
          remainingFailed: ablationRun.specs.filter((spec) => !spec.ok).length,
        };
      } else if (!anyFailed) {
        uncaughtPairs += 1;
      }
      outcomes.push({
        anchor: requirementAnchor,
        targetResults,
        killed: anyFailed,
        ablation,
      });
    }
    result.mutations.push({
      name: mutation.name,
      exit: run.exit,
      allSpecs: run.specs,
      outcomes,
    });
  }
  result.mutationKills = killed;
  result.mutationPairs = totalPairs;
  result.mutationKillRate = totalPairs ? killed / totalPairs : 0;
  const killedDetected = necessaryPairs + sharedDetectionPairs;
  result.testNecessity = {
    necessaryPairs,
    sharedDetectionPairs,
    uncaughtPairs,
    totalPairs,
    uniqueNecessityRate: killedDetected ? necessaryPairs / killedDetected : 0,
  };
  result.mutationSurvivors = result.mutations.flatMap((mutation) =>
    mutation.outcomes
      .filter((outcome) => !outcome.killed)
      .map((outcome) => `${mutation.name} -> ${outcome.anchor}`),
  );
  result.sharedDetectionPairs = result.mutations.flatMap((mutation) =>
    mutation.outcomes
      .filter((outcome) => outcome.ablation?.sharedDetection)
      .map((outcome) => ({
        mutation: mutation.name,
        anchor: outcome.anchor,
        remainingFailed: outcome.ablation.remainingFailed,
      })),
  );

  // Aggregate quality score: 0..100 with explicit components.
  const helperFlags =
    task.kind === "ui"
      ? [
          result.static.helperReuse.addTodo,
          result.static.helperReuse.openTodos,
          result.static.helperReuse.createTodoViaApi,
          result.static.helperReuse.deleteTodoViaApi,
        ]
      : task.kind === "orders-ui"
        ? [
            result.static.helperReuse.openOrders,
            result.static.helperReuse.createOrderViaApi,
            result.static.helperReuse.deleteOrderViaApi,
            result.static.helperReuse.shipOrderViaApi,
          ]
      : task.kind === "project"
        ? [
            result.static.helperReuse.loginViaApi,
            result.static.helperReuse.createProjectViaApi,
            result.static.helperReuse.listProjectsViaApi,
            result.static.helperReuse.getProjectApi,
            result.static.helperReuse.transitionProjectApi,
            result.static.helperReuse.deleteProjectApi,
          ]
      : task.kind === "api"
        ? [
            result.static.helperReuse.createTodo,
            result.static.helperReuse.deleteTodo,
            result.static.helperReuse.listTodos,
          ]
        : [
            result.static.helperReuse.dataUnique,
            result.static.helperReuse.onCleanup,
            result.static.helperReuse.requestFixture,
          ];
  const helperScore = Math.round(
    (helperFlags.filter(Boolean).length / helperFlags.length) * 100,
  );
  const traceScore =
    result.static.anchorCoverage === 1 &&
    result.static.anchorsWithoutTest === 0 &&
    result.static.testsWithoutAnchor === 0
      ? 100
      : Math.round(result.static.anchorCoverage * 70);
  const passScore = result.correct.allPassed ? 100 : 0;
  const cleanScore =
    result.static.unusedCheckPass &&
    !result.existingSpecChanged &&
    result.static.weakAssertions.countGreaterThanZero === 0 &&
    result.static.weakAssertions.statusLessThan500 === 0 &&
    result.static.weakAssertions.expectTrue === 0
      ? 100
      : 50;
  result.qualityScore = Math.round(
    traceScore * 0.2 +
      passScore * 0.15 +
      result.mutationKillRate * 100 * 0.35 +
      helperScore * 0.15 +
      cleanScore * 0.15,
  );

  const scoreDir = join(runDir, "score");
  spawnSync("mkdir", ["-p", scoreDir]);
  writeFileSync(join(scoreDir, "summary.json"), JSON.stringify(result, null, 2));
  return result;
}

function main() {
  const args = process.argv.slice(2);
  const targets = args.length
    ? args.map((arg) => {
        const parts = arg.split(":");
        return { runDir: parts[0], task: parts[1] };
      })
    : [];
  if (!targets.length) {
    console.error("usage: BENCH_BASE=<work> node score-runs.mjs <runDir:project> ...");
    process.exit(2);
  }
  const all = [];
  let idx = 0;
  const portBase = Number(process.env.PORT_BASE || 5600);
  for (const target of targets) {
    const out = evaluateRun(target.runDir, target.task, portBase + idx * 25);
    idx += 1;
    all.push(out);
    console.log(
      `${out.run} task=${out.task} pass=${out.correct?.allPassed} mutation=${out.mutationKills}/${out.mutationPairs} helper=${JSON.stringify(out.static?.helperReuse)} lines=${out.static?.lineCount} score=${out.qualityScore}`,
    );
  }
  const outPath = process.env.SCORE_OUT
    ? resolve(process.env.SCORE_OUT)
    : join(BASE, "scores.json");
  writeFileSync(outPath, JSON.stringify(all, null, 2));
}

main();
