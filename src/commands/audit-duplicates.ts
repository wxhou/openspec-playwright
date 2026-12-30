export interface SpecDuplicateSource {
  relPath: string;
  content: string;
}

export interface SpecDuplicateIssue {
  fileName: string;
  issue: string;
  detail: string;
}

export interface SpecDuplicateReport {
  /** Blocking findings: full test title collision within one file. */
  issues: SpecDuplicateIssue[];
  /** Advisory findings for manual context confirmation; never gate. */
  hints: SpecDuplicateIssue[];
}

interface Token {
  kind: "ident" | "string" | "template" | "number" | "punct" | "regex";
  value: string;
  line: number;
}

interface CallRecord {
  kind: "describe" | "test";
  title: string;
  start: number;
  end: number;
  titleIndex: number;
  modifiers: string[];
  dynamic: boolean;
}

interface ParsedTest {
  relPath: string;
  line: number;
  title: string;
  fullTitle: string;
  exactIdentity: string;
  normalizedIdentity: string;
  bodyKey: string;
}

interface LocatedLine {
  text: string;
  key: string;
  line: number;
}

interface BlockOccurrence {
  relPath: string;
  line: number;
}

const TEST_MODIFIERS = new Set([
  "only",
  "skip",
  "fixme",
  "fail",
  "slow",
  "concurrent",
]);

const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;
const REGEX_PREFIX_KEYWORDS = new Set([
  "return",
  "typeof",
  "void",
  "delete",
  "throw",
  "case",
  "in",
  "of",
  "instanceof",
  "new",
  "yield",
  "await",
  "else",
  "do",
]);

function canStartRegex(tokens: Token[]): boolean {
  const previous = tokens[tokens.length - 1];
  if (!previous) return true;
  if (previous.kind === "ident") {
    return REGEX_PREFIX_KEYWORDS.has(previous.value);
  }
  if (
    previous.kind === "number" ||
    previous.kind === "string" ||
    previous.kind === "template" ||
    previous.kind === "regex"
  ) {
    return false;
  }
  return !(
    previous.value === ")" ||
    previous.value === "]" ||
    previous.value === "}"
  );
}

function scopeOf(relPath: string): string {
  const slash = relPath.lastIndexOf("/");
  return slash === -1 ? "" : relPath.slice(0, slash);
}

function countNewlines(text: string, start: number, end: number): number {
  let count = 0;
  for (let i = start; i < end; i += 1) {
    if (text[i] === "\n") count += 1;
  }
  return count;
}

function tokenize(content: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  while (i < content.length) {
    const ch = content[i];
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && content[i + 1] === "/") {
      while (i < content.length && content[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && content[i + 1] === "*") {
      const start = i;
      i += 2;
      while (
        i < content.length &&
        !(content[i] === "*" && content[i + 1] === "/")
      ) {
        i += 1;
      }
      i += 2;
      line += countNewlines(content, start, Math.min(i, content.length));
      continue;
    }
    if (ch === "/" && canStartRegex(tokens)) {
      const start = i;
      i += 1;
      let value = "";
      let inClass = false;
      while (i < content.length) {
        const current = content[i];
        if (current === "\\" && i + 1 < content.length) {
          value += current + content[i + 1];
          i += 2;
          continue;
        }
        if (current === "[") inClass = true;
        else if (current === "]") inClass = false;
        else if (current === "/" && !inClass) {
          i += 1;
          break;
        } else if (current === "\n") {
          break;
        }
        value += current;
        i += 1;
      }
      while (i < content.length && /[a-z]/i.test(content[i])) {
        value += content[i];
        i += 1;
      }
      tokens.push({ kind: "regex", value, line });
      line += countNewlines(content, start, i);
      continue;
    }
    const start = i;
    if (ch === "'" || ch === '"' || ch === "`") {
      let value = "";
      i += 1;
      while (i < content.length) {
        if (content[i] === "\\" && i + 1 < content.length) {
          const next = content[i + 1];
          value += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
          continue;
        }
        if (content[i] === ch) {
          i += 1;
          break;
        }
        value += content[i];
        i += 1;
      }
      tokens.push({ kind: ch === "`" ? "template" : "string", value, line });
      line += countNewlines(content, start, i);
      continue;
    }
    if (IDENT_START.test(ch)) {
      let value = ch;
      i += 1;
      while (i < content.length && IDENT_PART.test(content[i])) {
        value += content[i];
        i += 1;
      }
      tokens.push({ kind: "ident", value, line });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let value = ch;
      i += 1;
      while (i < content.length && /[0-9._]/.test(content[i])) {
        value += content[i];
        i += 1;
      }
      tokens.push({ kind: "number", value, line });
      continue;
    }
    if (content.startsWith("=>", i)) {
      tokens.push({ kind: "punct", value: "=>", line });
      i += 2;
      continue;
    }
    tokens.push({ kind: "punct", value: ch, line });
    i += 1;
  }
  return tokens;
}

function findMatching(
  tokens: Token[],
  openIndex: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i += 1) {
    if (tokens[i].kind !== "punct") continue;
    if (tokens[i].value === open) depth += 1;
    else if (tokens[i].value === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function normalizeTitle(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function parseCalls(tokens: Token[]): CallRecord[] {
  const calls: CallRecord[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.kind !== "ident") continue;
    if (i > 0 && tokens[i - 1].value === ".") continue;
    if (token.value !== "test" && token.value !== "describe") continue;

    let j = i + 1;
    const modifiers: string[] = [];
    while (tokens[j]?.value === "." && tokens[j + 1]?.kind === "ident") {
      modifiers.push(tokens[j + 1].value);
      j += 2;
    }
    if (tokens[j]?.value !== "(") continue;

    let kind: "describe" | "test";
    if (token.value === "describe" || modifiers.includes("describe")) {
      kind = "describe";
    } else {
      if (modifiers.some((modifier) => !TEST_MODIFIERS.has(modifier))) continue;
      kind = "test";
    }

    const titleToken = tokens[j + 1];
    if (
      !titleToken ||
      (titleToken.kind !== "string" && titleToken.kind !== "template")
    ) {
      continue;
    }
    const dynamic =
      titleToken.kind === "template" && titleToken.value.includes("${");
    if (dynamic && kind === "test") continue;
    const title = titleToken.value;
    if (!title.trim()) continue;

    const end = findMatching(tokens, j, "(", ")");
    if (end === -1) continue;
    calls.push({
      kind,
      title,
      start: i,
      end,
      titleIndex: j + 1,
      modifiers,
      dynamic,
    });
  }
  return calls;
}

function bodyKeyOf(tokens: Token[], call: CallRecord): string {
  let depth = 0;
  let arrow = -1;
  for (let i = call.titleIndex + 1; i < call.end; i += 1) {
    const token = tokens[i];
    if (token.kind !== "punct") continue;
    if (token.value === "(" || token.value === "[" || token.value === "{") {
      depth += 1;
    } else if (
      token.value === ")" ||
      token.value === "]" ||
      token.value === "}"
    ) {
      depth -= 1;
    } else if (token.value === "=>" && depth === 0) {
      arrow = i;
      break;
    }
  }
  const start = arrow === -1 ? call.titleIndex + 2 : arrow + 1;
  return tokens
    .slice(start, call.end)
    .filter((token) => !(token.kind === "punct" && token.value === ";"))
    .map((token) => `${token.kind}:${token.value}`)
    .join("\u0001");
}

function parseTests(source: SpecDuplicateSource): ParsedTest[] {
  const tokens = tokenize(source.content);
  const calls = parseCalls(tokens);
  const describes = calls.filter((call) => call.kind === "describe");
  const tests: ParsedTest[] = [];

  for (const call of calls) {
    if (call.kind !== "test") continue;
    if (call.modifiers.includes("skip") || call.modifiers.includes("fixme")) {
      continue;
    }
    const enclosing = describes
      .filter(
        (describe) =>
          describe.start < call.start && call.end < describe.end,
      )
      .sort((a, b) => a.start - b.start);
    const titlePath = [...enclosing.map((item) => item.title), call.title];
    const exactPath = [
      ...enclosing.map((describe) =>
        describe.dynamic
          ? `[dynamic@${describe.start}:${describe.title}]`
          : describe.title,
      ),
      call.title,
    ];
    const normalizedPath = exactPath.map(normalizeTitle);
    tests.push({
      relPath: source.relPath,
      line: tokens[call.start].line,
      title: call.title,
      fullTitle: titlePath.join(" > "),
      exactIdentity: exactPath.join("\u0000"),
      normalizedIdentity: normalizedPath.join("\u0000"),
      bodyKey: bodyKeyOf(tokens, call),
    });
  }
  return tests;
}

function meaningfulLines(content: string): LocatedLine[] {
  const result: LocatedLine[] = [];
  const rawLines = content.split("\n");
  for (let i = 0; i < rawLines.length; i += 1) {
    const text = rawLines[i].trim().replace(/\s+/g, " ");
    if (
      !text ||
      text.startsWith("//") ||
      text.startsWith("import ") ||
      /^[});\],]+$/.test(text) ||
      text.length < 8
    ) {
      continue;
    }
    result.push({ text, key: text.replace(/["'`]/g, '"'), line: i + 1 });
  }
  return result;
}

function locations(items: Array<{ relPath: string; line?: number }>): string {
  const shown = items.slice(0, 5).map((item) =>
    item.line === undefined ? item.relPath : `${item.relPath}:${item.line}`,
  );
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} (+${rest} more)` : shown.join(", ");
}

function duplicateCodeHints(
  sources: SpecDuplicateSource[],
): SpecDuplicateIssue[] {
  const groups = new Map<string, SpecDuplicateSource[]>();
  for (const source of sources) {
    const scope = scopeOf(source.relPath);
    if (!groups.has(scope)) groups.set(scope, []);
    groups.get(scope)?.push(source);
  }

  const hints: SpecDuplicateIssue[] = [];
  for (const scope of [...groups.keys()].sort()) {
    const files = groups.get(scope) ?? [];
    const blocks = new Map<
      string,
      { lines: [string, string]; hits: BlockOccurrence[] }
    >();
    for (const file of files) {
      const lines = meaningfulLines(file.content);
      for (let i = 0; i + 1 < lines.length; i += 1) {
        const key = `${lines[i].key}\n${lines[i + 1].key}`;
        if (!blocks.has(key)) {
          blocks.set(key, {
            lines: [lines[i].text, lines[i + 1].text],
            hits: [],
          });
        }
        blocks.get(key)?.hits.push({ relPath: file.relPath, line: lines[i].line });
      }
    }
    const repeated = [...blocks.values()]
      .filter((entry) => entry.hits.length > 1)
      .sort((a, b) => {
        const first = a.hits[0];
        const second = b.hits[0];
        return (
          first.relPath.localeCompare(second.relPath) ||
          first.line - second.line
        );
      });
    for (const entry of repeated) {
      hints.push({
        fileName: entry.hits[0].relPath,
        issue: "Duplicate test code (hint)",
        detail: `Repeated 2-line block (${entry.hits.length}x, advisory): \`${entry.lines[0]}\` / \`${entry.lines[1]}\` at ${locations(entry.hits)}`,
      });
    }
  }
  return hints;
}

/**
 * Report duplicate tests across the given suite root. Only an exact full title
 * collision inside one file blocks, matching Playwright's case-sensitive full
 * title. Normalized titles, cross-file titles, identical bodies and repeated
 * code are hints because runtime context (test.use storageState, per-file
 * fixtures, role fixtures) can make the same code test different behavior.
 */
export function findSpecDuplicates(
  sources: SpecDuplicateSource[],
): SpecDuplicateReport {
  const tests = sources.flatMap((source) => parseTests(source));
  const issues: SpecDuplicateIssue[] = [];
  const hints: SpecDuplicateIssue[] = [];

  const byFileTitle = new Map<string, number[]>();
  tests.forEach((test, index) => {
    const key = `${test.relPath}\u0000${test.exactIdentity}`;
    const list = byFileTitle.get(key) ?? [];
    list.push(index);
    byFileTitle.set(key, list);
  });
  for (const indexes of byFileTitle.values()) {
    if (indexes.length < 2) continue;
    const first = tests[indexes[0]];
    issues.push({
      fileName: first.relPath,
      issue: "Duplicate test title",
      detail: `Test "${first.fullTitle}" conflicts ${indexes.length}x within the same file at ${locations(indexes.map((index) => tests[index]))}`,
    });
  }

  const byTitle = new Map<string, number[]>();
  tests.forEach((test, index) => {
    const list = byTitle.get(test.normalizedIdentity) ?? [];
    list.push(index);
    byTitle.set(test.normalizedIdentity, list);
  });
  for (const indexes of byTitle.values()) {
    if (indexes.length < 2) continue;
    const files = new Set(indexes.map((index) => tests[index].relPath));
    if (files.size < 2) continue;
    const first = tests[indexes[0]];
    hints.push({
      fileName: first.relPath,
      issue: "Cross-file duplicate test title (hint)",
      detail: `Test "${first.fullTitle}" appears in multiple files at ${locations(indexes.map((index) => tests[index]))}; confirm runtime context (roles, fixtures, storageState) before treating them as duplicates`,
    });
  }

  const byBody = new Map<string, number[]>();
  tests.forEach((test, index) => {
    if (!test.bodyKey) return;
    const list = byBody.get(test.bodyKey) ?? [];
    list.push(index);
    byBody.set(test.bodyKey, list);
  });
  for (const indexes of byBody.values()) {
    if (indexes.length < 2) continue;
    const identities = new Set(
      indexes.map((index) => tests[index].normalizedIdentity),
    );
    if (identities.size < 2) continue;
    const first = tests[indexes[0]];
    hints.push({
      fileName: first.relPath,
      issue: "Duplicate test body (hint)",
      detail: `Test "${first.fullTitle}" shares the same normalized body ${indexes.length}x at ${locations(indexes.map((index) => tests[index]))}; confirm runtime context before removing`,
    });
  }

  return { issues, hints: [...hints, ...duplicateCodeHints(sources)] };
}
