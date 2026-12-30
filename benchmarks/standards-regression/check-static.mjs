import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BENCH_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(BENCH_DIR, "../..");

const DOCS = [
  {
    name: "standards",
    baseline: join(BENCH_DIR, "baseline/standards/employee-standards.md"),
    candidate: join(REPO_ROOT, "standards/employee-standards.md"),
  },
  {
    name: "skill",
    baseline: join(BENCH_DIR, "baseline/templates/e2e-command.md"),
    candidate: join(REPO_ROOT, "templates/e2e-command.md"),
  },
];

function metrics(text) {
  const lines = text.split("\n");
  const lineCount = text.endsWith("\n") ? lines.length - 1 : lines.length;
  const bulletCount = (text.match(/^[ \t]*(?:[-*]|\d+\.)[ \t]+/gm) || []).length;
  const headingCount = (text.match(/^#{2,4} /gm) || []).length;
  const redCount = (text.match(/🔴/g) || []).length;
  const yellowCount = (text.match(/🟡/g) || []).length;
  const nonWhitespaceChars = text.replace(/\s/g, "").length;
  return {
    lineCount,
    bulletCount,
    headingCount,
    charCount: text.length,
    nonWhitespaceChars,
    redCount,
    yellowCount,
  };
}

function diff(baseline, candidate) {
  const delta = {};
  for (const key of Object.keys(baseline)) {
    delta[key] = candidate[key] - baseline[key];
  }
  return delta;
}

function main() {
  const args = process.argv.slice(2);
  const strict = args.includes("--strict");
  const outIndex = args.indexOf("--out");
  const outPath = outIndex === -1 ? null : args[outIndex + 1];

  const documents = {};
  const growth = [];
  for (const doc of DOCS) {
    const baseline = metrics(readFileSync(doc.baseline, "utf8"));
    const candidate = metrics(readFileSync(doc.candidate, "utf8"));
    const delta = diff(baseline, candidate);
    const nonIncreasing =
      delta.lineCount <= 0 && delta.bulletCount <= 0 && delta.charCount <= 0;
    documents[doc.name] = { baseline, candidate, delta, nonIncreasing };
    if (!nonIncreasing) {
      growth.push(doc.name);
    }
    console.log(
      `${doc.name}: lines ${baseline.lineCount}->${candidate.lineCount} (${delta.lineCount >= 0 ? "+" : ""}${delta.lineCount}), ` +
        `bullets ${baseline.bulletCount}->${candidate.bulletCount} (${delta.bulletCount >= 0 ? "+" : ""}${delta.bulletCount}), ` +
        `chars ${baseline.charCount}->${candidate.charCount} (${delta.charCount >= 0 ? "+" : ""}${delta.charCount}), ` +
        `headings ${delta.headingCount >= 0 ? "+" : ""}${delta.headingCount}, ` +
        `🔴 ${delta.redCount >= 0 ? "+" : ""}${delta.redCount}, 🟡 ${delta.yellowCount >= 0 ? "+" : ""}${delta.yellowCount} ` +
        `[${nonIncreasing ? "non-increasing" : "GROWN"}]`,
    );
  }

  const result = {
    generatedAt: new Date().toISOString(),
    strict,
    documents,
    growth,
    nonIncreasing: growth.length === 0,
  };
  if (outPath) {
    writeFileSync(resolve(outPath), JSON.stringify(result, null, 2));
  }

  if (growth.length > 0) {
    console.log(
      `Static rule check: REVIEW — ${growth.join(", ")} grew in lines/bullets/chars; confirm clarity or delete rules.`,
    );
    if (strict) process.exitCode = 1;
  } else {
    console.log("Static rule check: PASS — no growth in lines/bullets/chars.");
  }
}

main();
