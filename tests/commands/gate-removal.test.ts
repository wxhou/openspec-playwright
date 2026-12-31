import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import {
  formatRemovalFailure,
  parseRemovedRequirements,
  removalSummary,
  runRemovalCheck,
  shouldRunRemoval,
} from "../../src/commands/gate-removal.js";

let root: string;

beforeEach(() => {
  root = join(
    tmpdir(),
    `ospw-removal-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const write = (rel: string, body: string): void => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
};

const writeDelta = (
  cap: string,
  removed: string[],
  eol = "\n",
): void => {
  write(
    `openspec/changes/demo/specs/${cap}/spec.md`,
    [
      "# Spec Delta",
      "",
      "## REMOVED Requirements",
      "",
      ...removed.map((r) => `### Requirement: ${r}`),
      "",
    ].join(eol),
  );
};

const writeTest = (rel: string, body: string): void => write(rel, body);

describe("parseRemovedRequirements", () => {
  it("ignores HTML-commented REMOVED sections and fenced requirement headings", () => {
    write(
      "openspec/changes/demo/specs/coupon/spec.md",
      [
        "# Spec Delta",
        "<!--",
        "## REMOVED Requirements",
        "### Requirement: 注释需求",
        "-->",
        "",
        "```md",
        "## REMOVED Requirements",
        "### Requirement: 示例需求",
        "```",
      ].join("\n"),
    );
    expect(parseRemovedRequirements(root, "demo")).toEqual({
      hasRemovedSection: false,
      requirements: [],
    });
  });

  it("reads only formal requirements when comments and code blocks also contain headings", () => {
    write(
      "openspec/changes/demo/specs/coupon/spec.md",
      [
        "<!--",
        "## REMOVED Requirements",
        "### Requirement: 注释需求",
        "-->",
        "## REMOVED Requirements",
        "### Requirement: 真正删除",
        "```md",
        "### Requirement: 示例需求",
        "```",
        "    ### Requirement: 缩进需求",
      ].join("\n"),
    );
    expect(parseRemovedRequirements(root, "demo")).toEqual({
      hasRemovedSection: true,
      requirements: [
        {
          capability: "coupon",
          requirement: "真正删除",
          specFile: "openspec/changes/demo/specs/coupon/spec.md",
        },
      ],
    });
  });

  it("reads requirements from one capability", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    const parsed = parseRemovedRequirements(root, "demo");
    expect(parsed).toEqual({
      hasRemovedSection: true,
      requirements: [
        {
          capability: "coupon",
          requirement: "优惠券七天后过期",
          specFile: "openspec/changes/demo/specs/coupon/spec.md",
        },
      ],
    });
  });

  it("reads multiple capabilities and nested paths", () => {
    writeDelta("coupon", ["A"]);
    writeDelta("cli/gate", ["B"]);
    const parsed = parseRemovedRequirements(root, "demo");
    if ("error" in parsed) throw new Error(parsed.error);
    expect(
      parsed.requirements
        .map((r) => `${r.capability}#${r.requirement}`)
        .sort(),
    ).toEqual(["cli/gate#B", "coupon#A"]);
  });

  it("handles CRLF delta specs", () => {
    writeDelta("coupon", ["优惠券七天后过期"], "\r\n");
    const parsed = parseRemovedRequirements(root, "demo");
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.requirements[0].requirement).toBe("优惠券七天后过期");
  });

  it("keeps a C#-style title intact and drops only a spaced trailing # run", () => {
    writeDelta("api", ["C# client", "Trailing ###"]);
    const parsed = parseRemovedRequirements(root, "demo");
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.requirements.map((r) => r.requirement)).toEqual([
      "C# client",
      "Trailing",
    ]);
  });

  it("reports a delta spec outside a capability directory as an error", () => {
    write("openspec/changes/demo/specs/spec.md", "## REMOVED Requirements\n");
    const parsed = parseRemovedRequirements(root, "demo");
    expect("error" in parsed).toBe(true);
  });

  it("reports no REMOVED section when the change dir is absent", () => {
    expect(shouldRunRemoval(root, "demo")).toBe(false);
  });
});

describe("runRemovalCheck", () => {
  it("skips a change without `## REMOVED Requirements`", () => {
    write("openspec/changes/demo/specs/coupon/spec.md", "## ADDED Requirements\n");
    expect(runRemovalCheck({ projectRoot: root, change: "demo" })).toEqual({
      status: "skipped",
      reason: "change has no `## REMOVED Requirements`",
    });
  });

  it("passes when no test is anchored to the removed requirement", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      "test('unrelated', async ({ page }) => {});",
    );
    expect(runRemovalCheck({ projectRoot: root, change: "demo" })).toEqual({
      status: "pass",
      findings: [],
      retired: [],
      kept: [],
    });
  });

  it("fails a live unmarked test and reports file:line", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec: coupon#优惠券七天后过期",
        "test('expires', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings).toEqual([
      {
        capability: "coupon",
        requirement: "优惠券七天后过期",
        testFile: "tests/playwright/changes/demo/coupon.spec.ts",
        line: 2,
        reason: "live-unmarked",
      },
    ]);
    expect(formatRemovalFailure("demo", result)).toContain(
      "tests/playwright/changes/demo/coupon.spec.ts:2",
    );
  });

  it("does not match a requirement by prefix", () => {
    writeDelta("auth", ["Login"]);
    writeTest(
      "tests/playwright/changes/demo/login.spec.ts",
      [
        "// spec: auth#Login times out",
        "test('login', async ({ page }) => {});",
      ].join("\n"),
    );
    expect(runRemovalCheck({ projectRoot: root, change: "demo" }).status).toBe(
      "pass",
    );
  });

  it("passes a fixme test with a complete spec-retire and records it", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec-retire: replaced by OAuth2; owner=@auth-team; remove-by=2026-06-30",
        "// spec: coupon#优惠券七天后过期",
        "test.fixme('expires', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("pass");
    if (result.status !== "pass") return;
    expect(result.retired).toEqual([
      {
        capability: "coupon",
        requirement: "优惠券七天后过期",
        testFile: "tests/playwright/changes/demo/coupon.spec.ts",
        line: 3,
        owner: "@auth-team",
        until: "2026-06-30",
        reason: "replaced by OAuth2",
      },
    ]);
  });

  it("passes a live test with a complete spec-keep and records it", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec-keep: public SDK compatibility; owner=@sdk-team; expires=2026-12-31",
        "// spec: coupon#优惠券七天后过期",
        "test('expires', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("pass");
    if (result.status !== "pass") return;
    expect(result.kept).toHaveLength(1);
    expect(result.kept[0].until).toBe("2026-12-31");
  });

  it("reads a marker after a preceding multi-line test", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "test('setup', async ({ page }) => {",
        "  await page.goto('/');",
        "});",
        "// spec-keep: public SDK compatibility; owner=@sdk-team; expires=2026-12-31",
        "// spec: coupon#优惠券七天后过期",
        "test('expires', async ({ page }) => {",
        "  await page.goto('/coupons');",
        "});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("pass");
    if (result.status !== "pass") return;
    expect(result.kept).toEqual([
      expect.objectContaining({
        requirement: "优惠券七天后过期",
        line: 6,
        owner: "@sdk-team",
      }),
    ]);
  });

  it("reads a marker after a preceding test with a timeout argument", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "test('slow', async ({ page }) => {",
        "  await page.goto('/');",
        "}, 10_000);",
        "// spec-keep: public SDK compatibility; owner=@sdk-team; expires=2026-12-31",
        "// spec: coupon#优惠券七天后过期",
        "test('expires', async ({ page }) => {",
        "  await page.goto('/coupons');",
        "});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("pass");
    if (result.status !== "pass") return;
    expect(result.kept).toEqual([
      expect.objectContaining({ requirement: "优惠券七天后过期", line: 6 }),
    ]);
  });

  it("reads a marker after a one-line test with a trailing comment", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "test('setup', async ({ page }) => {}); // legacy",
        "// spec-keep: public SDK compatibility; owner=@sdk-team; expires=2026-12-31",
        "// spec: coupon#优惠券七天后过期",
        "test('expires', async ({ page }) => {",
        "  await page.goto('/coupons');",
        "});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("pass");
    if (result.status !== "pass") return;
    expect(result.kept).toEqual([
      expect.objectContaining({ requirement: "优惠券七天后过期", line: 4 }),
    ]);
  });

  it("fails a test.skip without spec-retire", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec: coupon#优惠券七天后过期",
        "test.skip('expires', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings[0].reason).toBe("skip-without-retire");
  });

  it("fails contradictory markers in both directions", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/a.spec.ts",
      [
        "// spec-retire: r; owner=@a; remove-by=2026-06-30",
        "// spec: coupon#优惠券七天后过期",
        "test('live', async ({ page }) => {});",
      ].join("\n"),
    );
    writeTest(
      "tests/playwright/changes/demo/b.spec.ts",
      [
        "// spec-keep: k; owner=@a; expires=2026-12-31",
        "// spec: coupon#优惠券七天后过期",
        "test.fixme('disabled', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings.map((f) => f.reason)).toEqual([
      "contradictory-marker",
      "contradictory-marker",
    ]);
  });

  it("fails an incomplete marker", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec-retire: r; owner=@a",
        "// spec: coupon#优惠券七天后过期",
        "test.fixme('expires', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings[0].reason).toBe("incomplete-marker");
  });

  it("ignores anchors in shared files", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/seed.spec.ts",
      [
        "// spec: coupon#优惠券七天后过期",
        "test('seed', async ({ page }) => {});",
      ].join("\n"),
    );
    expect(runRemovalCheck({ projectRoot: root, change: "demo" }).status).toBe(
      "pass",
    );
  });

  it("scans the API suite when a companion is present", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    write("tests/api/api-client.ts", "// openspec-pw:api-suite\n");
    writeTest(
      "tests/api/changes/demo/coupon.spec.ts",
      [
        "// spec: coupon#优惠券七天后过期",
        "test('api expires', async () => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings[0].testFile).toBe(
      "tests/api/changes/demo/coupon.spec.ts",
    );
  });

  it("reports each removed requirement separately for one test", () => {
    writeDelta("coupon", ["A", "B"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec: coupon#A",
        "// spec: coupon#B",
        "test('both', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings.map((f) => f.requirement).sort()).toEqual(["A", "B"]);
  });

  it("does not inherit a marker from the previous test", () => {
    writeDelta("coupon", ["A", "B"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec-keep: k; owner=@a; expires=2026-12-31",
        "// spec: coupon#A",
        "test('a', async ({ page }) => {});",
        "// spec: coupon#B",
        "test('b', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      requirement: "B",
      line: 5,
      reason: "live-unmarked",
    });
    expect(result.kept.map((r) => r.requirement)).toEqual(["A"]);
  });

  it("summarizes the kept reason and expiry", () => {
    writeDelta("coupon", ["优惠券七天后过期"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec-keep: public SDK compatibility; owner=@sdk-team; expires=2026-12-31",
        "// spec: coupon#优惠券七天后过期",
        "test('expires', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    const summary = removalSummary(result);
    expect(summary).toContain("@sdk-team");
    expect(summary).toContain("2026-12-31");
    expect(summary).toContain("public SDK compatibility");
  });

  it("finds a removed requirement in a stacked anchor group", () => {
    writeDelta("coupon", ["B"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec: coupon#A",
        "// spec: coupon#B",
        "// spec: coupon#C",
        "test('covers three requirements', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings).toEqual([
      expect.objectContaining({ requirement: "B", line: 4, reason: "live-unmarked" }),
    ]);
  });

  it("does not duplicate a finding for a repeated anchor", () => {
    writeDelta("coupon", ["A"]);
    writeTest(
      "tests/playwright/changes/demo/coupon.spec.ts",
      [
        "// spec: coupon#A",
        "// spec: coupon#A",
        "test('both', async ({ page }) => {});",
      ].join("\n"),
    );
    const result = runRemovalCheck({ projectRoot: root, change: "demo" });
    expect(result.status).toBe("fail");
    if (result.status !== "fail") return;
    expect(result.findings).toHaveLength(1);
  });
});
