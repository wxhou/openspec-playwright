/**
 * Removal closure: a change that removes a requirement must also remove (or
 * explicitly retire / keep) the tests anchored to it.
 *
 * Triggered by the active change's `## REMOVED Requirements`, so it bites before
 * archive — the audit anchor check only sees the requirement once it is gone
 * from the main spec.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { dirname, join, relative, sep as pathSep } from "path";
import {
  API_SUITE_ROOT,
  SHARED_FILE_NAMES,
  WEB_SUITE_ROOT,
  hasApiCompanion,
} from "../shared/index.js";
import {
  directiveConflictsWithTest,
  extractSpecAnchors,
  extractTestDirectives,
  findAnchoredTest,
  normalizeEol,
  type TestDirective,
} from "./spec-directives.js";
import type { CheckResult } from "./gate.js";

export interface RemovedRequirement {
  capability: string;
  requirement: string;
  /** Delta spec file, project-relative with `/` separators. */
  specFile: string;
}

export type RemovalFailureReason =
  | "live-unmarked"
  | "skip-without-retire"
  | "fixme-without-retire"
  | "contradictory-marker"
  | "incomplete-marker";

export interface RemovalFinding {
  capability: string;
  requirement: string;
  /** Test file, project-relative with `/` separators. */
  testFile: string;
  /** 1-based line of the test declaration. */
  line: number;
  reason: RemovalFailureReason;
}

export interface RemovalRecord {
  capability: string;
  requirement: string;
  testFile: string;
  line: number;
  owner: string;
  /** `remove-by` for retired tests, `expires` for kept ones. */
  until: string;
  reason: string;
}

export type RemovalResult =
  | {
      status: "pass" | "fail";
      findings: RemovalFinding[];
      retired: RemovalRecord[];
      kept: RemovalRecord[];
    }
  | { status: "skipped"; reason: string }
  | { status: "error"; reason: string };

function collectDeltaSpecs(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectDeltaSpecs(full, out);
    else if (entry === "spec.md") out.push(full);
  }
  return out;
}

function collectSpecFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectSpecFiles(full, out);
    else if (entry.endsWith(".spec.ts")) out.push(full);
  }
  return out;
}

/** OpenSpec drops a trailing `#` run only when whitespace precedes it. */
function normalizeRequirementTitle(raw: string): string {
  return raw.trim().replace(/\s+#+\s*$/, "").trim();
}

function toPosix(p: string): string {
  return p.replaceAll(pathSep, "/");
}

/**
 * Read every delta spec of `change` and collect the requirements under
 * `## REMOVED Requirements`. `hasRemovedSection` drives gate auto-insertion;
 * a malformed or unreadable delta is an error, never a silent pass.
 */
export function parseRemovedRequirements(
  projectRoot: string,
  change: string,
):
  | { hasRemovedSection: boolean; requirements: RemovedRequirement[] }
  | { error: string } {
  const specsRoot = join(projectRoot, "openspec", "changes", change, "specs");
  let hasRemovedSection = false;
  const requirements: RemovedRequirement[] = [];

  for (const file of collectDeltaSpecs(specsRoot)) {
    const capability = toPosix(relative(specsRoot, dirname(file)));
    if (!capability) {
      return {
        error: `delta spec ${toPosix(relative(projectRoot, file))} is not under a capability directory`,
      };
    }
    let content: string;
    try {
      content = readFileSync(file, "utf-8");
    } catch (err) {
      return {
        error: `cannot read delta spec ${toPosix(relative(projectRoot, file))}: ${(err as Error).message}`,
      };
    }
    let inRemoved = false;
    for (const line of normalizeEol(content).split("\n")) {
      if (/^##\s+/.test(line)) {
        inRemoved = line.trim() === "## REMOVED Requirements";
        if (inRemoved) hasRemovedSection = true;
        continue;
      }
      if (!inRemoved) continue;
      const m = /^### Requirement:\s*(.+)$/.exec(line);
      if (!m) continue;
      requirements.push({
        capability,
        requirement: normalizeRequirementTitle(m[1]),
        specFile: toPosix(relative(projectRoot, file)),
      });
    }
  }

  return { hasRemovedSection, requirements };
}

/**
 * Whether the gate should run `removal`: a REMOVED section triggers it, and a
 * malformed delta triggers it too so the parse error surfaces as `error`
 * (exit 2) instead of silently skipping the check.
 */
export function shouldRunRemoval(
  projectRoot: string,
  change: string,
): boolean {
  const parsed = parseRemovedRequirements(projectRoot, change);
  return "error" in parsed || parsed.hasRemovedSection;
}

function failureDetail(reason: RemovalFailureReason): string {
  switch (reason) {
    case "live-unmarked":
      return "still runs as a live test with no marker";
    case "fixme-without-retire":
      return "is disabled with test.fixme() but has no spec-retire marker";
    case "skip-without-retire":
      return "is disabled with test.skip() but has no spec-retire marker";
    case "contradictory-marker":
      return "carries a marker that contradicts its test state";
    case "incomplete-marker":
      return "carries a marker missing owner= or a YYYY-MM-DD date";
  }
}

/** Full failure block; the gate prints it to stderr and keeps line 1 as reason. */
export function formatRemovalFailure(
  change: string,
  result: RemovalResult,
): string {
  if (result.status !== "fail") return "";
  const lines: string[] = [];
  for (const f of result.findings) {
    lines.push(
      `Change "${change}" removed requirement "${f.requirement}" (capability: ${f.capability}),`,
    );
    lines.push(`but ${f.testFile}:${f.line} ${failureDetail(f.reason)}.`);
    lines.push("");
  }
  lines.push("Choose one:");
  lines.push("1. Delete the test and the old implementation in this change.");
  lines.push(
    "2. test.fixme() + // spec-retire: <reason>; owner=<owner>; remove-by=YYYY-MM-DD",
  );
  lines.push(
    "3. // spec-keep: <reason>; owner=<owner>; expires=YYYY-MM-DD",
  );
  return lines.join("\n");
}

/** One-line failure summary for CheckResult.reason (JSON and hook feedback). */
export function removalReasonLine(
  change: string,
  result: RemovalResult,
): string | undefined {
  if (result.status !== "fail") return undefined;
  const first = result.findings[0];
  if (!first) return `removal failed for "${change}"`;
  const more =
    result.findings.length > 1 ? ` (+${result.findings.length - 1} more)` : "";
  return `Change "${change}" removed requirement "${first.requirement}" (${first.capability}); ${first.testFile}:${first.line} ${failureDetail(first.reason)}${more}`;
}

/** One-line pass summary: file:line, owner, expiry and reason per record. */
export function removalSummary(result: RemovalResult): string | undefined {
  if (result.status !== "pass") return undefined;
  const format = (r: RemovalRecord, verb: string, untilWord: string) =>
    `${r.testFile}:${r.line} ${verb} (${r.owner} ${untilWord} ${r.until}: ${r.reason})`;
  const parts = [
    ...result.retired.map((r) => format(r, "retired", "by")),
    ...result.kept.map((r) => format(r, "kept", "until")),
  ];
  return parts.length > 0 ? parts.join("; ") : undefined;
}

/**
 * Map the removal verdict onto a CheckResult. The full failure block goes to
 * stderr (hook feedback) while `reason` keeps one line for the summary and JSON.
 */
export function removalCheckResult(
  change: string,
  result: RemovalResult,
  err: (line: string) => void,
  asJson: boolean,
): CheckResult {
  if (result.status === "skipped" || result.status === "error") {
    return {
      name: "removal",
      status: result.status,
      exitCode: null,
      durationMs: 0,
      reason: result.reason,
    };
  }
  if (result.status === "fail") {
    if (!asJson) err(formatRemovalFailure(change, result));
    return {
      name: "removal",
      status: "fail",
      exitCode: 1,
      durationMs: 0,
      reason: removalReasonLine(change, result) ?? `removal failed for "${change}"`,
    };
  }
  const summary = removalSummary(result);
  return {
    name: "removal",
    status: "pass",
    exitCode: 0,
    durationMs: 0,
    ...(summary ? { reason: summary } : {}),
  };
}

export function runRemovalCheck(input: {
  projectRoot: string;
  change: string;
}): RemovalResult {
  const { projectRoot, change } = input;
  const parsed = parseRemovedRequirements(projectRoot, change);
  if ("error" in parsed) return { status: "error", reason: parsed.error };
  if (!parsed.hasRemovedSection) {
    return {
      status: "skipped",
      reason: "change has no `## REMOVED Requirements`",
    };
  }
  if (parsed.requirements.length === 0) {
    return { status: "pass", findings: [], retired: [], kept: [] };
  }

  const suiteRoots = [join(projectRoot, WEB_SUITE_ROOT)];
  if (hasApiCompanion(projectRoot)) {
    suiteRoots.push(join(projectRoot, API_SUITE_ROOT));
  }
  const specFiles = suiteRoots.flatMap((root) => collectSpecFiles(root));

  const findings: RemovalFinding[] = [];
  const retired: RemovalRecord[] = [];
  const kept: RemovalRecord[] = [];
  const seen = new Set<string>();

  for (const file of specFiles) {
    const fileName = file.split(pathSep).pop() ?? "";
    if (SHARED_FILE_NAMES.has(fileName)) continue;

    let content: string;
    try {
      content = readFileSync(file, "utf-8");
    } catch (err) {
      return {
        status: "error",
        reason: `cannot read test file ${toPosix(relative(projectRoot, file))}: ${(err as Error).message}`,
      };
    }

    const anchors = extractSpecAnchors(content);
    const testFile = toPosix(relative(projectRoot, file));

    const record = (
      req: RemovedRequirement,
      directive: TestDirective,
      line: number,
    ): void => {
      const entry: RemovalRecord = {
        capability: req.capability,
        requirement: req.requirement,
        testFile,
        line,
        owner: directive.owner ?? "",
        until: directive.until ?? "",
        reason: directive.reason,
      };
      (directive.kind === "retire" ? retired : kept).push(entry);
    };

    for (const req of parsed.requirements) {
      for (const anchor of anchors) {
        if (anchor.capability !== req.capability) continue;
        if (anchor.requirementTitle !== req.requirement) continue;
        const test = findAnchoredTest(content, anchor);
        if (!test) continue;
        const line = test.line + 1;
        const key = `${testFile}:${line}:${req.capability}#${req.requirement}`;
        const addFinding = (reason: RemovalFailureReason): void => {
          if (seen.has(key)) return;
          seen.add(key);
          findings.push({
            capability: req.capability,
            requirement: req.requirement,
            testFile,
            line,
            reason,
          });
        };

        const directives = extractTestDirectives(content, anchor, test);
        if (directives.kind === "conflict") {
          addFinding("contradictory-marker");
          continue;
        }
        if (directives.kind === "none") {
          addFinding(
            test.kind === "live"
              ? "live-unmarked"
              : test.kind === "fixme"
                ? "fixme-without-retire"
                : "skip-without-retire",
          );
          continue;
        }

        const directive = directives.directive;
        if (directiveConflictsWithTest(directive, test)) {
          addFinding("contradictory-marker");
        } else if (!directive.complete) {
          addFinding("incomplete-marker");
        } else {
          record(req, directive, line);
        }
      }
    }
  }

  findings.sort(byLocation);
  retired.sort(byLocation);
  kept.sort(byLocation);
  return findings.length > 0
    ? { status: "fail", findings, retired, kept }
    : { status: "pass", findings: [], retired, kept };
}

function byLocation(
  a: { testFile: string; line: number; capability: string },
  b: { testFile: string; line: number; capability: string },
): number {
  return (
    a.testFile.localeCompare(b.testFile) ||
    a.line - b.line ||
    a.capability.localeCompare(b.capability)
  );
}
