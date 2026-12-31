import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// audit() shells `npx openspec list` — stub it so runs stay hermetic.
vi.mock("../../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  execFileSync: vi.fn(() => "[]"),
  spawnSync: vi.fn(),
}));

import { audit } from "../../src/commands/audit.js";
import {
  deltaRequirementTitles,
  extractSpecAnchors,
  extractFixmeLines,
} from "../../src/commands/audit.js";

describe("anchor pure functions", () => {
  it("extracts // spec: anchors (zh titles, multiple per file, true line indices)", () => {
    const content = [
      "// spec: coupon#优惠券七天后过期",
      "test('coupon expires', async ({ page }) => {});",
      "",
      "// spec: user-auth#API login returns token",
      "test('login', async ({ page }) => {});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    expect(anchors).toHaveLength(2);
    expect(anchors[0]).toEqual({
      capability: "coupon",
      requirementTitle: "优惠券七天后过期",
      line: 0,
    });
    expect(anchors[1].capability).toBe("user-auth");
    expect(anchors[1].line).toBe(3);
  });

  it("duplicate anchor texts keep distinct line indices (no first-match collapse)", () => {
    const content = [
      "// spec: coupon#同 requirement",
      "test('a', async ({ page }) => {});",
      "// spec: coupon#同 requirement",
      "test('b', async ({ page }) => {});",
    ].join("\n");
    const anchors = extractSpecAnchors(content);
    expect(anchors.map((a) => a.line)).toEqual([0, 2]);
  });

  it("returns [] for anchor-free content", () => {
    expect(extractSpecAnchors("test('a', () => {});\nconst x = 1;")).toEqual([]);
  });

  it("fixme block detection marks the fixme test's lines", () => {
    const content = [
      "test('healthy', async ({ page }) => {",
      "});",
      "",
      "test.fixme('stale on purpose', async ({ page }) => {",
      "  // spec: coupon#优惠券七天后过期",
      "});",
    ].join("\n");
    const fixme = extractFixmeLines(content);
    // Lines 3..5 are the fixme block (0-based); line 0-1 are healthy.
    expect(fixme.has(3)).toBe(true);
    expect(fixme.has(5)).toBe(true);
    expect(fixme.has(0)).toBe(false);
  });

  it("extracts active delta requirement titles from ADDED/MODIFIED/RENAMED", () => {
    const titles = deltaRequirementTitles(
      [
        "## ADDED Requirements",
        "### Requirement: 新需求",
        "## MODIFIED Requirements",
        "### Requirement: 既有需求",
        "## RENAMED Requirements",
        "- FROM: `### Requirement: 旧名称`",
        "- TO: `### Requirement: 新名称`",
        "## REMOVED Requirements",
        "### Requirement: 已删除需求",
      ].join("\n"),
    );
    expect(titles.has("新需求")).toBe(true);
    expect(titles.has("既有需求")).toBe(true);
    expect(titles.has("新名称")).toBe(true);
    expect(titles.has("已删除需求")).toBe(false);
  });

  it("ignores delta requirement titles inside HTML comments and code blocks", () => {
    const titles = deltaRequirementTitles(
      [
        "## MODIFIED Requirements",
        "<!-- ### Requirement: 注释需求 -->",
        "```md",
        "### Requirement: 示例需求",
        "```",
        "    ### Requirement: 缩进示例需求",
        "### Requirement: 正式需求",
      ].join("\n"),
    );
    expect([...titles]).toEqual(["正式需求"]);
  });
});

describe("audit spec-anchor check (fixture)", () => {
  let root: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;
  let logs: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = join(tmpdir(), `ospw-pw-anchor-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(join(root, "tests", "playwright", "changes", "coupon"), { recursive: true });
    mkdirSync(join(root, "openspec", "specs", "coupon"), { recursive: true });
    mkdirSync(join(root, "openspec", "specs", "user-auth"), { recursive: true });
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    logs = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
    // No app server → sitemap fetch fails fast; the anchor check is fs-only.
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  const writeMainSpec = (cap: string, titles: string[]) => {
    const body = titles.map((t) => `### Requirement: ${t}`).join("\n\n");
    writeFileSync(join(root, "openspec", "specs", cap, "spec.md"), `# ${cap}\n\n## Requirements\n\n${body}\n`);
  };

  const writeTestFile = (name: string, body: string) => {
    writeFileSync(join(root, "tests", "playwright", "changes", name, `${name}.spec.ts`), body);
  };

  const report = () => logs.join("\n");

  it("a. anchored test with requirement still in main spec → zero reports", async () => {
    writeMainSpec("coupon", ["优惠券七天后过期"]);
    writeTestFile("coupon", [
      "// spec: coupon#优惠券七天后过期",
      "test('coupon expires', async ({ page }) => {",
      "  await page.goto('/');",
      "});",
    ].join("\n"));
    await audit();
    expect(report()).not.toContain("Anchored to removed requirement");
    expect(report()).not.toContain("spec anchors");
  });

  it("anchor title must exactly match a main-spec requirement title", async () => {
    writeMainSpec("coupon", ["管理员删除项目"]);
    writeTestFile("coupon", [
      "// spec: coupon#删除项目",
      "test('delete project', async ({ page }) => {",
      "});",
    ].join("\n"));
    await audit();
    expect(report()).toContain("Anchored to removed requirement");
  });

  it("ignores main-spec requirement headings inside HTML comments and code blocks", async () => {
    writeFileSync(
      join(root, "openspec", "specs", "coupon", "spec.md"),
      [
        "# coupon",
        "",
        "## Requirements",
        "",
        "<!--",
        "### Requirement: 注释需求",
        "-->",
        "",
        "```md",
        "### Requirement: 示例需求",
        "```",
        "",
        "    ### Requirement: 缩进需求",
        "",
        "### Requirement: 正式需求",
      ].join("\n"),
    );
    writeTestFile("coupon", [
      "// spec: coupon#正式需求",
      "test('formal', async ({ page }) => {});",
      "// spec: coupon#注释需求",
      "test('commented', async ({ page }) => {});",
      "// spec: coupon#示例需求",
      "test('fenced', async ({ page }) => {});",
      "// spec: coupon#缩进需求",
      "test('indented', async ({ page }) => {});",
    ].join("\n"));
    await audit();
    const r = report();
    expect(r).not.toContain('Requirement "正式需求" is gone');
    expect(r).toContain('Requirement "注释需求" is gone');
    expect(r).toContain('Requirement "示例需求" is gone');
    expect(r).toContain('Requirement "缩进需求" is gone');
  });

  it("b. requirement deleted + archived REMOVED delta → report cites the change", async () => {
    writeMainSpec("coupon", ["别的 requirement"]); // title gone from main
    writeTestFile("coupon", [
      "// spec: coupon#优惠券七天后过期",
      "test('coupon expires', async ({ page }) => {",
      "});",
    ].join("\n"));
    const archived = join(root, "openspec", "changes", "archive", "2026-09-01-remove-coupon");
    mkdirSync(join(archived, "specs", "coupon"), { recursive: true });
    writeFileSync(
      join(archived, "specs", "coupon", "spec.md"),
      "## REMOVED Requirements\n\n### Requirement: 优惠券七天后过期\n",
    );
    await audit();
    expect(report()).toContain("Anchored to removed requirement");
    expect(report()).toContain("remove-coupon");
  });

  it("active delta ADDED requirement is not reported as removed", async () => {
    writeMainSpec("coupon", ["优惠券七天后过期"]);
    const deltaDir = join(
      root,
      "openspec",
      "changes",
      "add-coupon-stacking",
      "specs",
      "coupon",
    );
    mkdirSync(deltaDir, { recursive: true });
    writeFileSync(
      join(deltaDir, "spec.md"),
      [
        "## ADDED Requirements",
        "",
        "### Requirement: 优惠券可叠加使用",
        "#### Scenario: Stack two coupons",
      ].join("\n"),
    );
    writeTestFile("coupon", [
      "// spec: coupon#优惠券可叠加使用",
      "test('stacks two coupons', async ({ page }) => {",
      "  await page.goto('/');",
      "});",
    ].join("\n"));
    const code = await audit({ gate: true });
    expect(code).toBe(0);
    expect(report()).not.toContain("Anchored to removed requirement");
  });

  it("active delta new capability is not reported as retired", async () => {
    writeTestFile("coupon", [
      "// spec: reports#导出报表",
      "test('exports a report', async ({ page }) => {",
      "  await page.goto('/');",
      "});",
    ].join("\n"));
    const deltaDir = join(
      root,
      "openspec",
      "changes",
      "add-reports",
      "specs",
      "reports",
    );
    mkdirSync(deltaDir, { recursive: true });
    writeFileSync(
      join(deltaDir, "spec.md"),
      [
        "## ADDED Requirements",
        "",
        "### Requirement: 导出报表",
      ].join("\n"),
    );
    await audit();
    expect(report()).not.toContain("Anchored to retired capability");
    expect(report()).not.toContain("Anchored to removed requirement");
  });

  it("c. fixme'd test anchored to a deleted requirement → zero reports", async () => {
    writeMainSpec("coupon", []);
    writeTestFile("coupon", [
      "test.fixme('kept on purpose', async ({ page }) => {",
      "  // spec: coupon#优惠券七天后过期",
      "});",
    ].join("\n"));
    await audit();
    expect(report()).not.toContain("Anchored to removed requirement");
  });

  it("d. fully anchor-free change dir → one info line, no issue count", async () => {
    writeMainSpec("coupon", ["优惠券七天后过期"]);
    writeTestFile("coupon", [
      "test('legacy 1', async ({ page }) => {",
      "});",
      "test('legacy 2', async ({ page }) => {",
      "});",
    ].join("\n"));
    await audit();
    const r = report();
    expect(r).toMatch(/ℹ changes\/coupon\/ — 2 test\(s\) without spec anchors/);
    // info lines never join the issue count
    expect(r).not.toContain("Anchored to retired capability");
    expect(existsSync(join(root, "tests", "playwright", "changes", "coupon", "coupon.spec.ts"))).toBe(true);
  });

  it("capability directory missing → separate issue class", async () => {
    rmSync(join(root, "openspec", "specs", "user-auth"), { recursive: true, force: true });
    mkdirSync(join(root, "tests", "playwright", "changes", "user-auth"), { recursive: true });
    writeTestFile("user-auth", [
      "// spec: user-auth#API login returns token",
      "test('login', async ({ page }) => {",
      "});",
    ].join("\n"));
    await audit();
    expect(report()).toContain("Anchored to retired capability");
    expect(report()).not.toContain("Anchored to removed requirement");
  });

  it("anchor misusing an active change name → precise fix hint, not retired-capability", async () => {
    // The generator sometimes writes the change/proposal name as the anchor's
    // first segment. That must read as "fix the anchor", never as "retire the
    // test" — a retired-capability report here would bait live-test deletion.
    const changeName = "add-dark-mode";
    writeTestFile("coupon", [
      `// spec: ${changeName}#优惠券七天后过期`,
      "test('coupon expires', async ({ page }) => {",
      "});",
    ].join("\n"));
    mkdirSync(join(root, "openspec", "changes", changeName), { recursive: true });
    await audit();
    const r = report();
    expect(r).toContain("Anchor uses a change name, not a capability");
    expect(r).toContain(`\`${changeName}\` is a change name`);
    expect(r).not.toContain("Anchored to retired capability");
  });

  it("anchor misusing an archived change name → same fix hint (archive counts too)", async () => {
    const changeName = "2026-09-01-old-change";
    writeTestFile("coupon", [
      `// spec: ${changeName}#优惠券七天后过期`,
      "test('coupon expires', async ({ page }) => {",
      "});",
    ].join("\n"));
    mkdirSync(join(root, "openspec", "changes", "archive", changeName), { recursive: true });
    await audit();
    const r = report();
    expect(r).toContain("Anchor uses a change name, not a capability");
    expect(r).not.toContain("Anchored to retired capability");
  });

  it("fixme'd test with a complete spec-retire → zero reports", async () => {
    writeMainSpec("coupon", ["别的 requirement"]);
    writeTestFile("coupon", [
      "// spec-retire: replaced by OAuth2; owner=@auth-team; remove-by=2026-06-30",
      "// spec: coupon#优惠券七天后过期",
      "test.fixme('expires', async ({ page }) => {});",
    ].join("\n"));
    await audit();
    expect(report()).not.toContain("Anchored to removed requirement");
  });

  it("live test with a complete spec-keep → zero reports", async () => {
    writeMainSpec("coupon", ["别的 requirement"]);
    writeTestFile("coupon", [
      "// spec-keep: public SDK compat; owner=@sdk-team; expires=2026-12-31",
      "// spec: coupon#优惠券七天后过期",
      "test('expires', async ({ page }) => {});",
    ].join("\n"));
    await audit();
    expect(report()).not.toContain("Anchored to removed requirement");
  });

  it("incomplete marker still reports", async () => {
    writeMainSpec("coupon", ["别的 requirement"]);
    writeTestFile("coupon", [
      "// spec-retire: replaced; owner=@auth-team",
      "// spec: coupon#优惠券七天后过期",
      "test.fixme('expires', async ({ page }) => {});",
    ].join("\n"));
    await audit();
    const r = report();
    expect(r).toContain("Anchored to removed requirement");
    expect(r).toContain("Marker is incomplete");
  });

  it("contradictory live + spec-retire still reports", async () => {
    writeMainSpec("coupon", ["别的 requirement"]);
    writeTestFile("coupon", [
      "// spec-retire: replaced; owner=@auth-team; remove-by=2026-06-30",
      "// spec: coupon#优惠券七天后过期",
      "test('expires', async ({ page }) => {});",
    ].join("\n"));
    await audit();
    expect(report()).toContain("Anchored to removed requirement");
  });
});
