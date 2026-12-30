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

export interface ScenarioBinding {
  capability: string;
  requirement: string;
}

export interface MappableScenario {
  name: string;
  tags: string[];
  capability?: string;
  requirement?: string;
}

export interface MappableTest {
  name: string;
  tags: string[];
  bindings?: ScenarioBinding[];
}

export type UnmappedReason =
  | "no-tests"
  | "no-match"
  | "keyword-only"
  | "substring-only"
  | "duplicate-title";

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

export interface MappingRules {
  uniqueTags: ReadonlySet<string>;
  uniqueTitles: ReadonlySet<string>;
  uniqueIdentities: ReadonlySet<string>;
}

export function normalizeCapability(value: string): string {
  return value
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\.\//, "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
}

/** Tags that occur on exactly one scenario in the change. */
export function uniqueScenarioTags(
  scenarios: MappableScenario[],
): Set<string> {
  const counts = new Map<string, number>();
  for (const scenario of scenarios) {
    for (const tag of new Set(scenario.tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const unique = new Set<string>();
  for (const [tag, count] of counts) {
    if (count === 1) unique.add(tag);
  }
  return unique;
}

/** Normalized scenario titles that occur on exactly one scenario. */
export function uniqueScenarioTitles(
  scenarios: MappableScenario[],
): Set<string> {
  const counts = new Map<string, number>();
  for (const scenario of scenarios) {
    const title = normalizeTitle(scenario.name);
    if (title.length > 0) counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  const unique = new Set<string>();
  for (const [title, count] of counts) {
    if (count === 1) unique.add(title);
  }
  return unique;
}

export function scenarioIdentityKey(scenario: MappableScenario): string | null {
  const capability = normalizeCapability(scenario.capability ?? "");
  const requirement = normalizeTitle(stripTags(scenario.requirement ?? ""));
  const title = normalizeTitle(scenario.name);
  if (!capability || !requirement || !title) return null;
  return `${capability}\u0000${requirement}\u0000${title}`;
}

export function mappingRules(scenarios: MappableScenario[]): MappingRules {
  const counts = new Map<string, number>();
  for (const scenario of scenarios) {
    const key = scenarioIdentityKey(scenario);
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const uniqueIdentities = new Set<string>();
  for (const [key, count] of counts) {
    if (count === 1) uniqueIdentities.add(key);
  }
  return {
    uniqueTags: uniqueScenarioTags(scenarios),
    uniqueTitles: uniqueScenarioTitles(scenarios),
    uniqueIdentities,
  };
}

function testBindsScenario(
  scenario: MappableScenario,
  test: MappableTest,
  rules: MappingRules,
): boolean {
  const key = scenarioIdentityKey(scenario);
  if (key === null || !rules.uniqueIdentities.has(key)) return false;
  const capability = normalizeCapability(scenario.capability ?? "");
  const requirement = normalizeTitle(stripTags(scenario.requirement ?? ""));
  return (test.bindings ?? []).some(
    (binding) =>
      normalizeCapability(binding.capability) === capability &&
      normalizeTitle(stripTags(binding.requirement)) === requirement,
  );
}

/** Whether one test satisfies the deterministic mapping contract. */
export function matchesScenario(
  scenario: MappableScenario,
  test: MappableTest,
  rules: MappingRules = mappingRules([scenario]),
): boolean {
  if (
    scenario.tags.some(
      (tag) => test.tags.includes(tag) && rules.uniqueTags.has(tag),
    )
  ) {
    return true;
  }
  const title = normalizeTitle(scenario.name);
  if (
    title.length === 0 ||
    normalizeTitle(stripTags(test.name)) !== title
  ) {
    return false;
  }
  return rules.uniqueTitles.has(title) || testBindsScenario(scenario, test, rules);
}

/**
 * A scenario is mapped only by an explicit contract: a tag unique to that
 * scenario, an exact normalized title unique to that scenario, or an exact
 * title bound through a `// spec: capability#requirement` anchor. Keyword
 * overlap and substring containment are advisory because they pair e.g.
 * "login succeeds" with "login fails".
 */
export function mapScenarios(
  scenarios: MappableScenario[],
  tests: MappableTest[],
  rules: MappingRules = mappingRules(scenarios),
): MappingResult {
  // A test title may end with its tags (`Login fails @smoke`); strip them so an
  // identical scenario title still matches by name.
  const normalizedTests = tests
    .map((test) => normalizeTitle(stripTags(test.name)))
    .filter((name) => name.length > 0);

  const mapped: string[] = [];
  const unmapped: UnmappedScenario[] = [];
  const advisory: UnmappedScenario[] = [];

  for (const scenario of scenarios) {
    if (tests.some((test) => matchesScenario(scenario, test, rules))) {
      mapped.push(scenario.name);
      continue;
    }

    const title = normalizeTitle(scenario.name);
    const duplicateTitle =
      title.length > 0 &&
      normalizedTests.includes(title) &&
      !rules.uniqueTitles.has(title);
    const reason = duplicateTitle
      ? "duplicate-title"
      : classifyMiss(scenario.name, title, tests, normalizedTests);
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
