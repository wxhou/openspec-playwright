#!/usr/bin/env node
/**
 * Enforce the per-file line cap (1500) for source, docs, and templates.
 * Shared by CI and the test suite so the local gate and CI cannot drift.
 */
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_LINES = 1500;

const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".css", ".md", ".html"]);
// Vendored/cached output plus local scratch projects (tmp/) that CI never has.
const IGNORED_DIRS = new Set(["node_modules", ".opencode", "dist", "coverage", ".git", "tmp"]);
// Append-only release log: grows by design.
const IGNORED_FILES = new Set(["CHANGELOG.md"]);

function countLines(file) {
  const text = readFileSync(file, "utf-8");
  let lines = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lines++;
  }
  return lines;
}

function walk(dir, found) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walk(join(dir, entry.name), found);
      continue;
    }
    if (!entry.isFile()) continue;
    if (IGNORED_FILES.has(entry.name)) continue;
    if (!EXTENSIONS.has(extname(entry.name))) continue;
    found.push(join(dir, entry.name));
  }
}

/** Return `{ file, lines }` for every scanned file above the cap. */
export function findViolations(root) {
  const files = [];
  walk(root, files);
  const violations = [];
  for (const file of files) {
    const lines = countLines(file);
    if (lines > MAX_LINES) violations.push({ file: relative(root, file), lines });
  }
  return violations.sort((a, b) => a.file.localeCompare(b.file));
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const violations = findViolations(process.cwd());
  if (violations.length > 0) {
    console.error(`❌ Files exceeding ${MAX_LINES} lines:`);
    for (const { file, lines } of violations) console.error(`  ${file}: ${lines} lines`);
    process.exit(1);
  }
  console.log(`✅ All files within ${MAX_LINES}-line limit`);
}
