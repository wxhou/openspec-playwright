/**
 * Deterministic scenario-to-test mapping for `coverage --require-mapped`.
 *
 * Tags use a wider character set than `\w`: hyphenated and CJK tags must stay
 * distinct instead of collapsing to a shared prefix.
 */
const TAG_PATTERN = /@[\p{L}\p{N}_-]+/gu;

/** Collapse case, whitespace and punctuation so titles compare structurally. */
export function normalizeTitle(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Unique, lower-cased tags in document order. */
export function extractTags(text: string): string[] {
  return [...new Set((text.match(TAG_PATTERN) ?? []).map((tag) => tag.toLowerCase()))];
}

/** Remove tags and normalize the whitespace they leave behind. */
export function stripTags(text: string): string {
  return text.replace(TAG_PATTERN, "").replace(/\s{2,}/g, " ").trim();
}

export interface MappableScenario {
  name: string;
  tags: string[];
}

export interface MappableTest {
  name: string;
  tags: string[];
}

export type UnmappedReason = "no-tests" | "no-match" | "keyword-only" | "substring-only";

export interface UnmappedScenario {
  scenario: string;
  reason: UnmappedReason;
}

export interface MappingResult {
  mapped: string[];
  unmapped: UnmappedScenario[];
  /** Fuzzy near-misses, reported but never counted as mapped. */
  advisory: UnmappedScenario[];
}

/** Whether one test satisfies the deterministic mapping contract. */
export function matchesScenario(
  scenario: MappableScenario,
  test: MappableTest,
): boolean {
  if (scenario.tags.some((tag) => test.tags.includes(tag))) return true;
  const title = normalizeTitle(scenario.name);
  return title.length > 0 && normalizeTitle(stripTags(test.name)) === title;
}

/**
 * A scenario is mapped only by an explicit contract: a shared tag, or an
 * identical normalized title. Keyword overlap and substring containment are
 * advisory because they pair e.g. "login succeeds" with "login fails".
 */
export function mapScenarios(
  scenarios: MappableScenario[],
  tests: MappableTest[],
): MappingResult {
  const testTags = new Set(tests.flatMap((test) => test.tags));
  // A test title may end with its tags (`Login fails @smoke`); strip them so an
  // identical scenario title still matches by name.
  const normalizedTests = tests
    .map((test) => normalizeTitle(stripTags(test.name)))
    .filter((name) => name.length > 0);

  const mapped: string[] = [];
  const unmapped: UnmappedScenario[] = [];
  const advisory: UnmappedScenario[] = [];

  for (const scenario of scenarios) {
    const tagMatched = scenario.tags.some((tag) => testTags.has(tag));
    const title = normalizeTitle(scenario.name);
    const titleMatched = title.length > 0 && normalizedTests.includes(title);
    if (tagMatched || titleMatched) {
      mapped.push(scenario.name);
      continue;
    }

    const reason = classifyMiss(scenario.name, title, tests, normalizedTests);
    const entry = { scenario: scenario.name, reason };
    unmapped.push(entry);
    if (reason === "keyword-only" || reason === "substring-only") advisory.push(entry);
  }

  return { mapped, unmapped, advisory };
}

function classifyMiss(
  scenarioName: string,
  normalizedTitle: string,
  tests: MappableTest[],
  normalizedTests: string[],
): UnmappedReason {
  if (tests.length === 0) return "no-tests";
  const keywords = extractKeywords(scenarioName);
  const keywordOnly = keywords.some((keyword) =>
    tests.some((test) => test.name.toLowerCase().includes(keyword)),
  );
  if (keywordOnly) return "keyword-only";
  if (
    normalizedTitle.length > 0 &&
    normalizedTests.some(
      (name) => name.includes(normalizedTitle) || normalizedTitle.includes(name),
    )
  ) {
    return "substring-only";
  }
  return "no-match";
}

export function extractKeywords(name: string): string[] {
  // Extract meaningful words (≥3 chars, not common stop words)
  const stopWords = new Set([
    "the", "and", "for", "with", "from", "that", "this", "when",
    "then", "user", "page", "test", "should", "can", "not",
  ]);
  return name
    .toLowerCase()
    .split(/[\s\-_/]+/)
    .filter((word) => word.length >= 3 && !stopWords.has(word));
}
