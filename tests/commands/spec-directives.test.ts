import { describe, it, expect } from "vitest";
import {
  directiveConflictsWithTest,
  extractFixmeLines,
  extractSpecAnchors,
  extractTestDirectives,
  findAnchoredTest,
  normalizeEol,
  parseDirectiveLine,
} from "../../src/commands/spec-directives.js";

const directive = (line: string, idx = 0) => {
  const parsed = parseDirectiveLine(line, idx);
  if (!parsed) throw new Error(`not a directive: ${line}`);
  return parsed;
};

describe("spec anchors", () => {
  it("extracts anchors from CRLF content with true line indices", () => {
    const content = [
      "// spec: coupon#优惠券七天后过期\r",
      "test('a', async () => {});\r",
      "",
      "// spec: user-auth#API login returns token\r",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    expect(anchors).toEqual([
      { capability: "coupon", requirementTitle: "优惠券七天后过期", line: 0 },
      { capability: "user-auth", requirementTitle: "API login returns token", line: 3 },
    ]);
  });

  it("normalizes lone CR as well as CRLF", () => {
    expect(normalizeEol("a\r\nb\rc")).toBe("a\nb\nc");
  });
});

describe("directive parsing", () => {
  it("accepts `;` separators", () => {
    const d = directive(
      "// spec-retire: replaced by OAuth2; owner=@auth-team; remove-by=2026-06-30",
    );
    expect(d).toMatchObject({
      kind: "retire",
      reason: "replaced by OAuth2",
      owner: "@auth-team",
      until: "2026-06-30",
      complete: true,
    });
  });

  it("accepts `,` separators", () => {
    const d = directive(
      "// spec-keep: public SDK compat, owner=@sdk-team, expires=2026-12-31",
    );
    expect(d).toMatchObject({
      kind: "keep",
      reason: "public SDK compat",
      owner: "@sdk-team",
      until: "2026-12-31",
      complete: true,
    });
  });

  it("marks a marker incomplete when owner or date is missing", () => {
    expect(directive("// spec-retire: x; owner=@a").complete).toBe(false);
    expect(directive("// spec-retire: x; remove-by=2026-06-30").complete).toBe(false);
    expect(
      directive("// spec-retire: x; owner=@a; remove-by=06/30/2026").complete,
    ).toBe(false);
  });
});

describe("anchored test lookup", () => {
  it("finds a declaration one or two lines below the anchor", () => {
    const content = [
      "// spec: cap#title",
      "",
      "test('x', async () => {});",
      "// spec: cap#other",
      "test.skip('y', async () => {});",
    ].join("\n");
    const [first, second] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, first)).toEqual({ line: 2, kind: "live" });
    expect(findAnchoredTest(content, second)).toEqual({ line: 4, kind: "skip" });
  });

  it("recognizes test.fail and test.concurrent declarations", () => {
    const content = [
      "// spec: cap#expected",
      "test.fail('fails by design', async () => {});",
      "// spec: cap#parallel",
      "test.concurrent('runs in parallel', async () => {});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchors[0])).toEqual({ line: 1, kind: "live" });
    expect(findAnchoredTest(content, anchors[1])).toEqual({ line: 3, kind: "live" });
  });

  it("resolves every anchor in a stacked group to the same test", () => {
    const content = [
      "test.describe('group', () => {",
      "  // spec: cap#one",
      "  // spec: cap#two",
      "  // spec: cap#three",
      "  test('x', async () => {});",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    expect(anchors).toHaveLength(3);
    for (const anchor of anchors) {
      expect(findAnchoredTest(content, anchor)).toEqual({ line: 4, kind: "live" });
    }
  });

  it("does not skip over a commented-out test to the next one", () => {
    const content = [
      "// spec: cap#title",
      "// test('commented out', async () => {});",
      "test('live', async () => {});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toBeNull();
  });

  it("resolves an anchor inside a body above an in-body test.skip call", () => {
    const content = [
      "test('real', async () => {",
      "  // spec: cap#title",
      "  test.skip(true, 'not in this browser');",
      "});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toEqual({ line: 0, kind: "live" });
  });

  it("finds the close of a semi-less multi-line test", () => {
    const content = [
      "test('one', async () => {",
      "  await page.goto('/')",
      "})",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#two",
      "test('two', async () => {",
      "})",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[0], test).kind).toBe("single");
  });

  it("finds the close and marker after a test with a timeout argument", () => {
    const content = [
      "test('slow', async () => {",
      "  await page.goto('/');",
      "}, 10_000);",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#slow",
      "test('kept', async () => {",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[0], test).kind).toBe("single");
  });

  it("treats a one-line test with a timeout argument as self-contained", () => {
    const content = [
      "test('one', async () => {}, 10_000);",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#two",
      "test('two', async () => {",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[0], test).kind).toBe("single");
  });

  it("finds the close of a multi-line test.skip call", () => {
    const content = [
      "test.skip(",
      "  'multi',",
      "  async () => {",
      "  }",
      ");",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#next",
      "test('next', async () => {",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[0], test).kind).toBe("single");
  });

  it("finds an anchor inside a multi-line test.skip body", () => {
    const content = [
      "test.skip(",
      "  'multi',",
      "  async () => {",
      "    // spec: cap#title",
      "  }",
      ");",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toEqual({ line: 0, kind: "skip" });
  });

  it("finds the enclosing fixme when the anchor sits inside the body", () => {
    const content = [
      "test.fixme('stale', async () => {",
      "  // spec: cap#title",
      "});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toEqual({ line: 0, kind: "fixme" });
  });

  it("finds a body anchor after a nested test.step block", () => {
    const content = [
      "test('outer', async () => {",
      "  await test.step('step', async () => {",
      "  });",
      "  // spec: cap#title",
      "});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toEqual({ line: 0, kind: "live" });
  });

  it("returns null for a commented-out test", () => {
    const content = [
      "// spec: cap#title",
      "// test('commented out', async () => {});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toBeNull();
  });

  it("still marks fixme block lines for the audit exemption", () => {
    const content = [
      "test('healthy', async () => {",
      "});",
      "",
      "test.fixme('stale', async () => {",
      "  // spec: coupon#优惠券七天后过期",
      "});",
    ].join("\n");
    const fixme = extractFixmeLines(content);
    expect(fixme.has(3)).toBe(true);
    expect(fixme.has(5)).toBe(true);
    expect(fixme.has(0)).toBe(false);
  });

  it("stops a fixme block at its own close when another test follows", () => {
    const content = [
      "test.fixme('stale', async () => {",
      "  // spec: cap#title",
      "});",
      "test('healthy', async () => {",
      "  await page.goto('/');",
      "});",
    ].join("\n");
    const fixme = extractFixmeLines(content);
    expect(fixme.has(0)).toBe(true);
    expect(fixme.has(2)).toBe(true);
    expect(fixme.has(3)).toBe(false);
    expect(fixme.has(5)).toBe(false);
  });

  it("does not attribute an orphan anchor to an earlier multi-line test", () => {
    const content = [
      "test('one', async () => {",
      "});",
      "// spec: cap#orphan",
      "const x = 1;",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    expect(findAnchoredTest(content, anchor)).toBeNull();
  });
});

describe("directive attachment", () => {
  const anchorAndTest = (directiveLines: string[], gap = 0) => {
    const content = [
      ...directiveLines,
      "// spec: cap#title",
      ...Array.from({ length: gap }, () => ""),
      "test('x', async () => {});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchor);
    if (!test) throw new Error("no anchored test");
    return extractTestDirectives(content, anchor, test);
  };

  it("attaches a directive written above the anchor", () => {
    const set = anchorAndTest([
      "// spec-keep: public SDK compat; owner=@a; expires=2026-12-31",
    ]);
    expect(set.kind).toBe("single");
    if (set.kind === "single") expect(set.directive.kind).toBe("keep");
  });

  it("attaches a directive written between anchor and test", () => {
    const content = [
      "// spec: cap#title",
      "// spec-retire: migrating; owner=@a; remove-by=2026-06-30",
      "test.fixme('x', async () => {});",
    ].join("\n");
    const [anchor] = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchor);
    if (!test) throw new Error("no anchored test");
    const set = extractTestDirectives(content, anchor, test);
    expect(set.kind).toBe("single");
    if (set.kind === "single") expect(set.directive.kind).toBe("retire");
  });

  it("ignores a directive outside the 3-line window", () => {
    const set = anchorAndTest(
      [
        "// spec-retire: too far; owner=@a; remove-by=2026-06-30",
        "",
        "",
        "",
        "",
      ],
    );
    expect(set).toEqual({ kind: "none" });
  });

  it("reports a conflict when both marker kinds share the window", () => {
    const set = anchorAndTest([
      "// spec-retire: r; owner=@a; remove-by=2026-06-30",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
    ]);
    expect(set.kind).toBe("conflict");
  });

  it("does not inherit a directive from the previous test", () => {
    const content = [
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#one",
      "test('one', async () => {});",
      "// spec: cap#two",
      "test('two', async () => {});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[1]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[1], test)).toEqual({
      kind: "none",
    });
  });

  it("finds a directive that follows a preceding multi-line test", () => {
    const content = [
      "test('one', async () => {",
      "  await page.goto('/');",
      "});",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#two",
      "test('two', async () => {",
      "  await page.goto('/two');",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    const set = extractTestDirectives(content, anchors[0], test);
    expect(set.kind).toBe("single");
    if (set.kind === "single") expect(set.directive.kind).toBe("keep");
  });

  it("finds a directive after a one-line test with a trailing comment", () => {
    const content = [
      "test('one', async () => {}); // legacy",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#two",
      "test('two', async () => {",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[0], test).kind).toBe("single");
  });

  it("finds a directive after a semi-less one-line test", () => {
    const content = [
      "test('one', async () => {})",
      "// spec-keep: k; owner=@a; expires=2026-12-31",
      "// spec: cap#two",
      "test('two', async () => {",
      "});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    const test = findAnchoredTest(content, anchors[0]);
    if (!test) throw new Error("no anchored test");
    expect(extractTestDirectives(content, anchors[0], test).kind).toBe("single");
  });
});

describe("marker vs test state", () => {
  const retire = directive("// spec-retire: r; owner=@a; remove-by=2026-06-30");
  const keep = directive("// spec-keep: k; owner=@a; expires=2026-12-31");

  it("flags a live test carrying spec-retire", () => {
    expect(directiveConflictsWithTest(retire, { line: 2, kind: "live" })).toBe(true);
    expect(directiveConflictsWithTest(keep, { line: 2, kind: "live" })).toBe(false);
  });

  it("flags a fixme or skip carrying spec-keep", () => {
    expect(directiveConflictsWithTest(keep, { line: 2, kind: "fixme" })).toBe(true);
    expect(directiveConflictsWithTest(keep, { line: 2, kind: "skip" })).toBe(true);
    expect(directiveConflictsWithTest(retire, { line: 2, kind: "skip" })).toBe(false);
  });
});
