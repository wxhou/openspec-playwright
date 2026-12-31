/**
 * Shared `// spec:` anchor and `spec-retire` / `spec-keep` directive parsing.
 *
 * The audit anchor check and the removal gate both read these from test files.
 * One parser here keeps their adjacency rules from drifting apart.
 */

// Anchor format: `// spec: <capability>#<requirement-title-verbatim>`. The
// title is the exact `### Requirement:` text from the delta spec — no slug
// conversion, so matching against a main spec is exact title equality.

export interface SpecAnchor {
  capability: string;
  requirementTitle: string;
  /** 0-based line index of the anchor comment (directly usable for adjacency). */
  line: number;
}

export type TestKind = "live" | "fixme" | "skip";

export interface AnchoredTest {
  /** 0-based line index of the test declaration. */
  line: number;
  kind: TestKind;
}

export type TestDirectiveKind = "retire" | "keep";

export interface TestDirective {
  kind: TestDirectiveKind;
  reason: string;
  owner?: string;
  /** `remove-by` for retire, `expires` for keep. */
  until?: string;
  /** 0-based line index of the directive comment. */
  line: number;
  /** Both `owner=` and a well-formed `YYYY-MM-DD` date are present. */
  complete: boolean;
}

/** Directives attached to one anchored test, or the conflict between them. */
export type DirectiveSet =
  | { kind: "none" }
  | { kind: "single"; directive: TestDirective }
  | { kind: "conflict"; directives: TestDirective[] };

const ANCHOR_RE = /^\/\/\s*spec:\s*([^#\n]+)#(.+)$/;
const DIRECTIVE_RE = /\/\/\s*spec-(retire|keep):\s*(.*)$/;
const TEST_DECL_RE = /^\s*(?:await\s+)?test(?:\.(fixme|skip|only|fail|concurrent))?\s*\(/;
const OWNER_RE = /(?:^|[;,])\s*owner=([^;,\s]+)/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** CRLF and lone CR both become `\n`; line counts are unchanged. */
export function normalizeEol(content: string): string {
  return content.replace(/\r\n?/g, "\n");
}

/** Extract every `// spec: <cap>#<title>` line from a spec file's content. */
export function extractSpecAnchors(rawContent: string): SpecAnchor[] {
  const anchors: SpecAnchor[] = [];
  normalizeEol(rawContent)
    .split("\n")
    .forEach((line, idx) => {
      const m = ANCHOR_RE.exec(line.trim());
      if (m) {
        anchors.push({
          capability: m[1].trim(),
          requirementTitle: m[2].trim(),
          line: idx,
        });
      }
    });
  return anchors;
}

/**
 * Indices of content lines that belong to a `test.fixme(...)` block. A fixme
 * test is a declared "known-stale, kept on purpose" — the audit anchor check
 * skips it (reporting it would be noise and push users toward deleting the
 * anchor to silence the report). Line-level regex, same style as the flake
 * scanner.
 */
export function extractFixmeLines(rawContent: string): Set<number> {
  const lines = normalizeEol(rawContent).split("\n");
  const fixme = new Set<number>();
  lines.forEach((line, idx) => {
    if (/test\.fixme\s*\(/.test(line)) {
      for (let k = idx; k <= blockEnd(lines, idx); k++) fixme.add(k);
    }
  });
  return fixme;
}

const CALL_END_RE = /\)\s*;?\s*(?:\/\/.*)?$/;

/** True when the declaration's body and call both close on the same line. */
function isOneLineDeclaration(line: string): boolean {
  if (!CALL_END_RE.test(line)) return false;
  const code = line
    .replace(/(['"`])(?:\\.|(?!\1)[\s\S])*?\1/g, "")
    .replace(/\/\/.*$/, "");
  const opens = code.match(/\{/g)?.length ?? 0;
  const closes = code.match(/\}/g)?.length ?? 0;
  return opens === closes;
}

function previousMeaningfulLine(lines: string[], from: number): string {
  for (let i = from - 1; i >= 0; i--) {
    if (lines[i].trim() !== "") return lines[i];
  }
  return "";
}

/** Whether line `j` closes a block declared at `indent`. */
function closesBlock(lines: string[], j: number, indent: number): boolean {
  const line = lines[j];
  const lead = line.match(/^\s*/)?.[0].length ?? 0;
  if (lead > indent) return false;
  const trimmed = line.trim();
  if (trimmed.startsWith("}")) return CALL_END_RE.test(line);
  // Multi-line call shape: `test.skip(` … `      }` then `    );`.
  return (
    trimmed.startsWith(")") &&
    CALL_END_RE.test(line) &&
    previousMeaningfulLine(lines, j).trimEnd().endsWith("}")
  );
}

/**
 * Last line of a test block starting at `start`. A one-line declaration ends
 * on its own line; otherwise the first closing `}`/`)` at (or above) the
 * declaration's indentation closes it — `});`, `})`, Playwright's
 * `}, 10_000);` and a multi-line call's `);` — while a nested `test.step`
 * close indented deeper must not swallow the body.
 */
function blockEnd(lines: string[], start: number): number {
  if (isOneLineDeclaration(lines[start])) return start;
  const indent = lines[start].match(/^\s*/)?.[0].length ?? 0;
  for (let j = start + 1; j < lines.length; j++) {
    if (closesBlock(lines, j, indent)) return j;
  }
  return lines.length - 1;
}

/** End line of the nearest test declared before `before`, or -1. */
function previousTestEnd(lines: string[], before: number): number {
  for (let i = before - 1; i >= 0; i--) {
    if (TEST_DECL_RE.test(lines[i])) return blockEnd(lines, i);
  }
  return -1;
}

function testKindOf(modifier: string | undefined): TestKind {
  if (modifier === "fixme") return "fixme";
  if (modifier === "skip") return "skip";
  return "live";
}

/**
 * The test a `// spec:` anchor belongs to: a declaration below it, possibly
 * under other stacked anchors (one test can prove several requirements), or
 * the enclosing block when the anchor was written inside the body. `null`
 * means the anchor points at no test — a commented-out or absent test does
 * not block.
 */
export function findAnchoredTest(
  rawContent: string,
  anchor: SpecAnchor,
): AnchoredTest | null {
  const lines = normalizeEol(rawContent).split("\n");
  // An anchor inside a test body belongs to that test, even when the body
  // later calls test.skip()/test.fixme() as annotations — those calls match
  // the declaration shape but are not tests of their own.
  let enclosing: AnchoredTest | null = null;
  let enclosingEnd = -1;
  for (let i = anchor.line; i >= 0; i--) {
    const m = TEST_DECL_RE.exec(lines[i]);
    if (!m) continue;
    const end = blockEnd(lines, i);
    if (end >= anchor.line) {
      enclosing = { line: i, kind: testKindOf(m[1]) };
      enclosingEnd = end;
      break;
    }
  }
  for (let idx = anchor.line + 1; idx < lines.length; idx++) {
    const inBody = idx <= enclosingEnd;
    const m = TEST_DECL_RE.exec(lines[idx]);
    if (m) {
      if (!inBody) return { line: idx, kind: testKindOf(m[1]) };
      continue;
    }
    const trimmed = lines[idx].trim();
    if (trimmed !== "" && !ANCHOR_RE.test(trimmed) && !DIRECTIVE_RE.test(trimmed)) {
      break;
    }
  }
  return enclosing;
}

export interface TestSpecBinding {
  capability: string;
  requirement: string;
}

/** `// spec:` anchors grouped by the 0-based line of the test they bind. */
export function extractTestBindings(
  rawContent: string,
): Map<number, TestSpecBinding[]> {
  const byLine = new Map<number, TestSpecBinding[]>();
  for (const anchor of extractSpecAnchors(rawContent)) {
    const test = findAnchoredTest(rawContent, anchor);
    if (!test) continue;
    const list = byLine.get(test.line) ?? [];
    const binding = {
      capability: anchor.capability,
      requirement: anchor.requirementTitle,
    };
    if (
      !list.some(
        (entry) =>
          entry.capability === binding.capability &&
          entry.requirement === binding.requirement,
      )
    ) {
      list.push(binding);
    }
    byLine.set(test.line, list);
  }
  return byLine;
}

/** Parse one directive comment line, or `null` when the line is not one. */
export function parseDirectiveLine(
  line: string,
  lineIdx: number,
): TestDirective | null {
  const m = DIRECTIVE_RE.exec(line);
  if (!m) return null;
  const kind = m[1] as TestDirectiveKind;
  const payload = m[2].trim();
  const reason = (payload.split(/[;,]/)[0] ?? "").trim();
  const owner = OWNER_RE.exec(payload)?.[1];
  const untilKey = kind === "retire" ? "remove-by" : "expires";
  const until = new RegExp(`(?:^|[;,])\\s*${untilKey}=([^;,\\s]+)`).exec(
    payload,
  )?.[1];
  const complete = Boolean(owner) && Boolean(until && DATE_RE.test(until));
  return {
    kind,
    reason,
    ...(owner ? { owner } : {}),
    ...(until ? { until } : {}),
    line: lineIdx,
    complete,
  };
}

/**
 * Directives attached to an anchored test: within 3 lines above the anchor or
 * the declaration, or on either line. Two kinds in one window is a conflict;
 * same-kind duplicates resolve to the one nearest the declaration.
 */
export function extractTestDirectives(
  rawContent: string,
  anchor: SpecAnchor,
  test: AnchoredTest,
): DirectiveSet {
  const lines = normalizeEol(rawContent).split("\n");
  const first = Math.min(anchor.line, test.line);
  // Never inherit a marker from the previous test: its block may end only a
  // line or two above when tests are packed together.
  const start = Math.max(0, first - 3, previousTestEnd(lines, first) + 1);
  const end = Math.max(anchor.line, test.line);
  const found: TestDirective[] = [];
  for (let i = start; i <= end && i < lines.length; i++) {
    const directive = parseDirectiveLine(lines[i], i);
    if (directive) found.push(directive);
  }
  if (found.length === 0) return { kind: "none" };
  const kinds = new Set(found.map((d) => d.kind));
  if (kinds.size > 1) return { kind: "conflict", directives: found };
  const nearest = found.reduce((best, d) =>
    Math.abs(d.line - test.line) < Math.abs(best.line - test.line) ? d : best,
  );
  return { kind: "single", directive: nearest };
}

/** A retire marker on a live test, or a keep marker on a disabled one. */
export function directiveConflictsWithTest(
  directive: TestDirective,
  test: AnchoredTest,
): boolean {
  if (test.kind === "live") return directive.kind === "retire";
  return directive.kind === "keep";
}

/**
 * True when the anchored test is explicitly handled: disabled with a complete
 * `spec-retire`, or live with a complete `spec-keep`. The audit anchor check
 * uses this to stop reporting an intentionally retired requirement.
 */
export function anchorIsExplicitlyHandled(
  content: string,
  anchor: SpecAnchor,
): boolean {
  const test = findAnchoredTest(content, anchor);
  if (!test) return false;
  const directives = extractTestDirectives(content, anchor, test);
  if (directives.kind !== "single") return false;
  return (
    directives.directive.complete &&
    !directiveConflictsWithTest(directives.directive, test)
  );
}

/**
 * Why an anchor is still unhandled despite carrying a marker: incomplete
 * fields or contradictory markers. `null` when there is no such problem.
 */
export function directiveProblem(
  content: string,
  anchor: SpecAnchor,
): string | null {
  const test = findAnchoredTest(content, anchor);
  if (!test) return null;
  const directives = extractTestDirectives(content, anchor, test);
  if (directives.kind === "conflict") {
    return "Markers contradict each other (spec-retire and spec-keep).";
  }
  if (directives.kind !== "single") return null;
  const directive = directives.directive;
  if (!directive.complete) {
    const field = directive.kind === "retire" ? "remove-by" : "expires";
    return `Marker is incomplete: ${field}= or owner= is missing.`;
  }
  if (directiveConflictsWithTest(directive, test)) {
    return `Marker contradicts the test state: ${directive.kind} on a ${test.kind} test.`;
  }
  return null;
}
