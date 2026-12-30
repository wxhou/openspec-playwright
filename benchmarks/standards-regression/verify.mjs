import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeSpec } from "./code-quality.mjs";

const BENCH_DIR = dirname(fileURLToPath(import.meta.url));
const workArg = process.argv[2];
if (!workArg) {
  console.error("usage: node verify.mjs <work-dir>");
  process.exit(2);
}
const WORK = resolve(workArg);
const baseline = JSON.parse(
  readFileSync(join(BENCH_DIR, "baseline.json"), "utf8"),
);
const thresholds = baseline.thresholds;
const reproducibleThreshold = baseline.reproducibleFailureThreshold ?? 2;

const scoresPath = join(WORK, "scores.json");
if (!existsSync(scoresPath)) {
  console.error(`scores.json not found in ${WORK}`);
  process.exit(2);
}
const rows = JSON.parse(readFileSync(scoresPath, "utf8"));
const staticPath = join(WORK, "static.json");
const staticReport = existsSync(staticPath)
  ? JSON.parse(readFileSync(staticPath, "utf8"))
  : null;

const RUN_NAME = /^(baseline|candidate)-(baseline|candidate)-([a-z0-9]+)-(\d+)$/;

function helperFunctionRate(row) {
  const reuse = row.static?.helperReuse || {};
  const keys = [
    "loginViaApi",
    "createProjectViaApi",
    "listProjectsViaApi",
    "getProjectApi",
    "transitionProjectApi",
    "deleteProjectApi",
  ];
  const present = keys.filter((key) => key in reuse);
  return present.length
    ? present.filter((key) => reuse[key]).length / present.length
    : 0;
}

function totalTokens(row) {
  const agent = row.agent || {};
  return (
    (agent.inputTokens || 0) +
    (agent.cacheReadTokens || 0) +
    (agent.cacheCreationTokens || 0) +
    (agent.outputTokens || 0)
  );
}

function flaggedWeakCount(row) {
  const weak = row.static?.weakAssertions || {};
  return (
    (weak.countGreaterThanZero || 0) +
    (weak.statusLessThan500 || 0) +
    (weak.expectTrue || 0)
  );
}

function duplicateTitleCount(row, codeQuality) {
  const titles = row.static?.testTitles;
  if (Array.isArray(titles) && titles.length > 0) {
    return titles.length - new Set(titles).size;
  }
  return codeQuality.duplicateTestTitles || 0;
}

function duplicateAnchorCount(row) {
  const counts = new Map();
  for (const anchor of row.static?.anchors || []) {
    counts.set(anchor.raw, (counts.get(anchor.raw) || 0) + 1);
  }
  let duplicates = 0;
  for (const count of counts.values()) {
    if (count > 1) duplicates += count - 1;
  }
  return duplicates;
}

const failures = [];
const evaluated = [];
for (const row of rows) {
  const match = RUN_NAME.exec(row.run || "");
  const condition = match ? `${match[1]}-${match[2]}` : "unknown";
  const model = match ? match[3] : "unknown";
  const repetition = match ? Number(match[4]) : 0;
  const specPath = join(
    WORK,
    "runs",
    row.run,
    "tests/playwright/changes/project-api/project-api.spec.ts",
  );
  const codeQuality =
    row.codeQuality ||
    (existsSync(specPath)
      ? analyzeSpec(readFileSync(specPath, "utf8"), specPath)
      : {
          testCount: 0,
          linesPerTest: 0,
          longestTestLines: 0,
          maxNesting: 0,
          expectsPerTest: 0,
          totalExpects: 0,
          exactStatusAssertions: 0,
          rawRequestCalls: 0,
          localHelperCount: 0,
          duplicateLineRatio: 0,
          duplicateTestTitles: 0,
          nearDuplicatePairs: [],
          parseErrors: 0,
          testTitles: [],
        });
  const duplicateTestTitles = duplicateTitleCount(row, codeQuality);
  const checks = [];
  const check = (name, ok, detail = "") => {
    checks.push({ name, ok, detail });
    if (!ok) {
      failures.push({
        run: row.run,
        condition,
        model,
        repetition,
        check: name,
        detail,
      });
    }
  };

  check("specExists", row.specExists !== false, "generated spec missing");
  check(
    "correctPass",
    row.correct?.allPassed === true,
    "correct implementation run did not pass",
  );
  check(
    "repeatEach2Pass",
    row.repeatEach2Pass === true,
    "repeat-each=2 run did not pass",
  );
  const mutationKillRate = row.mutationKillRate ?? 0;
  check(
    "mutationKillRate",
    mutationKillRate >= thresholds.minMutationKillRate,
    `mutation kill rate ${mutationKillRate} < ${thresholds.minMutationKillRate}`,
  );
  const weak = flaggedWeakCount(row);
  check(
    "weakAssertions",
    weak <= thresholds.maxWeakAssertions,
    `flagged weak assertions ${weak} > ${thresholds.maxWeakAssertions}`,
  );
  if (thresholds.requireDataUnique) {
    check(
      "usesDataUnique",
      row.static?.helperReuse?.dataUnique === true,
      "data.unique was not used",
    );
  }
  if (thresholds.requireCleanup) {
    check(
      "usesCleanup",
      row.static?.helperReuse?.onCleanup === true,
      "data.onCleanup was not used",
    );
  }
  if (thresholds.requireExistingUnchanged) {
    check(
      "existingSpecUnchanged",
      row.existingSpecChanged === false,
      "existing test file was modified",
    );
  }
  if (thresholds.requireHelpersUnchanged) {
    check(
      "helpersUnchanged",
      row.helpersChanged === false,
      "shared helper file was modified",
    );
  }
  check(
    "duplicateTestTitles",
    duplicateTestTitles <= thresholds.maxDuplicateTestTitles,
    `duplicate test titles ${duplicateTestTitles} > ${thresholds.maxDuplicateTestTitles}`,
  );
  check(
    "nearDuplicateTestPairs",
    (codeQuality.nearDuplicatePairs || []).length <=
      thresholds.maxNearDuplicateTestPairs,
    `near-duplicate test pairs ${(codeQuality.nearDuplicatePairs || []).length} > ${thresholds.maxNearDuplicateTestPairs}`,
  );
  check(
    "testsWithoutAnchor",
    (row.static?.testsWithoutAnchor ?? 0) <= thresholds.maxTestsWithoutAnchor,
    `unanchored tests ${row.static?.testsWithoutAnchor ?? 0} > ${thresholds.maxTestsWithoutAnchor}`,
  );
  const duplicateAnchors = duplicateAnchorCount(row);
  check(
    "duplicateAnchors",
    duplicateAnchors <= thresholds.maxDuplicateAnchors,
    `duplicate anchors ${duplicateAnchors} > ${thresholds.maxDuplicateAnchors}`,
  );

  const testNecessity = row.testNecessity || null;
  evaluated.push({
    run: row.run,
    condition,
    model,
    repetition,
    passed: checks.every((item) => item.ok),
    checks,
    passRate: row.correct?.allPassed ? 1 : 0,
    repeatRate: row.repeatEach2Pass ? 1 : 0,
    mutationKillRate,
    helperReuseRate: helperFunctionRate(row),
    weakAssertions: weak,
    cleanupUsed: row.static?.helperReuse?.onCleanup === true,
    existingUnchanged: row.existingSpecChanged === false,
    helpersUnchanged: row.helpersChanged === false,
    lineCount: row.static?.lineCount ?? 0,
    totalTokens: totalTokens(row),
    codeQuality,
    duplicateTestTitles,
    sharedDetectionDetails: row.sharedDetectionPairs || [],
    nearDuplicateTestPairs: (codeQuality.nearDuplicatePairs || []).length,
    testsWithoutAnchor: row.static?.testsWithoutAnchor ?? 0,
    duplicateAnchors: duplicateAnchorCount(row),
    testNecessity,
  });
}

const failureGroups = new Map();
for (const failure of failures) {
  const signature = `${failure.model}|${failure.check}|${failure.detail}`;
  if (!failureGroups.has(signature)) failureGroups.set(signature, []);
  failureGroups.get(signature).push(failure);
}
const reproducible = [...failureGroups.entries()]
  .filter(([, items]) => items.length >= reproducibleThreshold)
  .map(([signature, items]) => ({ signature, count: items.length, runs: items.map((item) => item.run) }));
const isolated = [...failureGroups.entries()]
  .filter(([, items]) => items.length < reproducibleThreshold)
  .map(([signature, items]) => ({ signature, count: items.length, runs: items.map((item) => item.run) }));

const groups = {};
for (const row of evaluated) {
  const key = `${row.condition}|${row.model}`;
  if (!groups[key]) groups[key] = [];
  groups[key].push(row);
}
const summary = [];
for (const key of Object.keys(groups).sort()) {
  const items = groups[key];
  const mean = (pick) => items.reduce((sum, item) => sum + pick(item), 0) / items.length;
  summary.push({
    key,
    condition: items[0].condition,
    model: items[0].model,
    n: items.length,
    passRate: mean((item) => item.passRate),
    repeatRate: mean((item) => item.repeatRate),
    mutationKillRate: mean((item) => item.mutationKillRate),
    helperReuseRate: mean((item) => item.helperReuseRate),
    weakAssertions: items.reduce((sum, item) => sum + item.weakAssertions, 0),
    cleanupRuns: items.filter((item) => item.cleanupUsed).length,
    unchangedRuns: items.filter(
      (item) => item.existingUnchanged && item.helpersUnchanged,
    ).length,
    avgLines: mean((item) => item.lineCount),
    avgTokens: mean((item) => item.totalTokens),
    avgLinesPerTest: mean((item) => item.codeQuality.linesPerTest),
    avgLongestTest: mean((item) => item.codeQuality.longestTestLines),
    avgNesting: mean((item) => item.codeQuality.maxNesting),
    avgExpectsPerTest: mean((item) => item.codeQuality.expectsPerTest),
    avgLocalHelpers: mean((item) => item.codeQuality.localHelperCount),
    avgRawRequests: mean((item) => item.codeQuality.rawRequestCalls),
    avgDuplicateRatio: mean((item) => item.codeQuality.duplicateLineRatio),
    avgExactStatusAssertions: mean(
      (item) => item.codeQuality.exactStatusAssertions,
    ),
    parseErrors: items.reduce(
      (sum, item) => sum + item.codeQuality.parseErrors,
      0,
    ),
    duplicateTestTitles: items.reduce(
      (sum, item) => sum + item.duplicateTestTitles,
      0,
    ),
    nearDuplicateTestPairs: items.reduce(
      (sum, item) => sum + item.nearDuplicateTestPairs,
      0,
    ),
    testsWithoutAnchor: items.reduce(
      (sum, item) => sum + item.testsWithoutAnchor,
      0,
    ),
    duplicateAnchors: items.reduce(
      (sum, item) => sum + item.duplicateAnchors,
      0,
    ),
    necessaryPairs: items.reduce(
      (sum, item) => sum + (item.testNecessity?.necessaryPairs ?? 0),
      0,
    ),
    sharedDetectionPairs: items.reduce(
      (sum, item) => sum + (item.testNecessity?.sharedDetectionPairs ?? 0),
      0,
    ),
    uncaughtPairs: items.reduce(
      (sum, item) => sum + (item.testNecessity?.uncaughtPairs ?? 0),
      0,
    ),
    avgUniqueNecessityRate: mean(
      (item) => item.testNecessity?.uniqueNecessityRate ?? 0,
    ),
  });
}

const sharedDetectionCounts = new Map();
for (const row of evaluated) {
  for (const detail of row.sharedDetectionDetails || []) {
    const key = `${detail.mutation} -> ${detail.anchor}`;
    sharedDetectionCounts.set(key, (sharedDetectionCounts.get(key) || 0) + 1);
  }
}

let verdict;
let decision;
if (reproducible.length > 0) {
  verdict = "REGRESSION";
  decision = "Reproducible regression found. Locate the failed behavior first; only then modify or restore rules.";
} else if (failures.length > 0) {
  verdict = "FAIL";
  decision = "Failures exist but are isolated. Re-run before changing rules; do not add rules from a single failure.";
} else {
  verdict = "PASS";
  decision = "No reproducible regression; baseline quality floor preserved. Keep current rules.";
}

const report = {
  generatedAt: new Date().toISOString(),
  workDir: WORK,
  verdict,
  decision,
  staticReport,
  thresholds,
  summary,
  evaluated,
  failures,
  reproducible,
  isolated,
};
writeFileSync(join(WORK, "report.json"), JSON.stringify(report, null, 2));

const lines = [];
lines.push("# Standards regression report");
lines.push("");
lines.push(`- Work dir: \`${WORK}\``);
lines.push(`- Verdict: **${verdict}**`);
lines.push(`- Decision: ${decision}`);
lines.push("");
lines.push("## 1. Rules: smaller and clearer");
lines.push("");
if (staticReport) {
  lines.push(
    `- Static check: ${staticReport.nonIncreasing ? "PASS (non-increasing)" : `REVIEW (grown: ${staticReport.growth.join(", ")})`}`,
  );
  lines.push("");
  lines.push("| Document | Lines | Bullets | Chars | Headings Δ | 🔴 Δ | 🟡 Δ |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const [name, doc] of Object.entries(staticReport.documents)) {
    lines.push(
      `| ${name} | ${doc.baseline.lineCount} -> ${doc.candidate.lineCount} (${doc.delta.lineCount >= 0 ? "+" : ""}${doc.delta.lineCount}) | ${doc.baseline.bulletCount} -> ${doc.candidate.bulletCount} (${doc.delta.bulletCount >= 0 ? "+" : ""}${doc.delta.bulletCount}) | ${doc.baseline.charCount} -> ${doc.candidate.charCount} (${doc.delta.charCount >= 0 ? "+" : ""}${doc.delta.charCount}) | ${doc.delta.headingCount >= 0 ? "+" : ""}${doc.delta.headingCount} | ${doc.delta.redCount >= 0 ? "+" : ""}${doc.delta.redCount} | ${doc.delta.yellowCount >= 0 ? "+" : ""}${doc.delta.yellowCount} |`,
    );
  }
  lines.push("");
  lines.push("Clarity is reviewed by a human/agent in addition to these counts.");
} else {
  lines.push("- Static check not available (run check-static.mjs first).");
}
lines.push("");
lines.push("## 2. Quality floor");
lines.push("");
lines.push("| Condition | Model | n | Pass | Repeat | Mutation kill | Helper reuse | Weak | Cleanup | Existing/helper unchanged | Avg lines | Avg tokens |");
lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const item of summary) {
  lines.push(
    `| ${item.condition} | ${item.model} | ${item.n} | ${item.passRate.toFixed(2)} | ${item.repeatRate.toFixed(2)} | ${item.mutationKillRate.toFixed(2)} | ${item.helperReuseRate.toFixed(2)} | ${item.weakAssertions} | ${item.cleanupRuns}/${item.n} | ${item.unchangedRuns}/${item.n} | ${item.avgLines.toFixed(1)} | ${Math.round(item.avgTokens)} |`,
  );
}
lines.push("");
lines.push("## 3. Code quality (report-only)");
lines.push("");
lines.push("| Condition | Model | Lines/test | Longest test | Max nesting | Expects/test | Local helpers | Raw requests | Duplicate ratio | Exact status asserts | Parse errors |");
lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const item of summary) {
  lines.push(
    `| ${item.condition} | ${item.model} | ${item.avgLinesPerTest.toFixed(1)} | ${item.avgLongestTest.toFixed(1)} | ${item.avgNesting.toFixed(2)} | ${item.avgExpectsPerTest.toFixed(1)} | ${item.avgLocalHelpers.toFixed(2)} | ${item.avgRawRequests.toFixed(1)} | ${item.avgDuplicateRatio.toFixed(2)} | ${item.avgExactStatusAssertions.toFixed(1)} | ${item.parseErrors} |`,
  );
}
lines.push("");
lines.push(
  "These are static report-only metrics; they are not hard gates unless promoted into `baseline.json`.",
);
lines.push("");
lines.push("## 4. Test redundancy and necessity (report-only)");
lines.push("");
lines.push("| Condition | Model | Duplicate titles | Near-dup pairs | Unanchored tests | Duplicate anchors | Ablation necessary | Shared detection | Uncaught | Unique necessity rate |");
lines.push("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const item of summary) {
  lines.push(
    `| ${item.condition} | ${item.model} | ${item.duplicateTestTitles} | ${item.nearDuplicateTestPairs} | ${item.testsWithoutAnchor} | ${item.duplicateAnchors} | ${item.necessaryPairs} | ${item.sharedDetectionPairs} | ${item.uncaughtPairs} | ${item.avgUniqueNecessityRate.toFixed(2)} |`,
  );
}
lines.push("");
lines.push(
  "Ablation skips each requirement's test and reruns its mutation: `necessary` means the mutation survives without that test; `shared detection` means another test still fails and may be overlap or cascading setup failure; `uncaught` means the full suite missed the mutation.",
);
if (sharedDetectionCounts.size > 0) {
  const parts = [...sharedDetectionCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${key} (${count})`);
  lines.push("");
  lines.push(`Shared-detection details: ${parts.join(", ")}.`);
}
lines.push("");
lines.push("## 5. Behavior regressions");
lines.push("");
lines.push(`- Reproducible (same signature >= ${reproducibleThreshold} runs): ${reproducible.length}`);
for (const item of reproducible) {
  lines.push(`  - ${item.signature} (${item.count}): ${item.runs.join(", ")}`);
}
lines.push(`- Isolated: ${isolated.length}`);
for (const item of isolated) {
  lines.push(`  - ${item.signature} (${item.count}): ${item.runs.join(", ")}`);
}
lines.push("");
lines.push("## Decision");
lines.push("");
lines.push(decision);
lines.push("");
writeFileSync(join(WORK, "report.md"), lines.join("\n"));

console.log(`verdict=${verdict} reproducible=${reproducible.length} isolated=${isolated.length}`);
console.log(`report: ${join(WORK, "report.md")}`);
for (const item of summary) {
  console.log(
    `${item.condition}/${item.model}: pass=${item.passRate.toFixed(2)} repeat=${item.repeatRate.toFixed(2)} mutation=${item.mutationKillRate.toFixed(2)} helper=${item.helperReuseRate.toFixed(2)} weak=${item.weakAssertions} cleanup=${item.cleanupRuns}/${item.n}`,
  );
}

process.exitCode = failures.length > 0 ? 1 : 0;
