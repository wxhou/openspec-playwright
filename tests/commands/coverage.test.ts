import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync } from "fs";

vi.mock("../../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  execFileSync: vi.fn(),
  spawnSync: vi.fn(),
}));

vi.mock("fs", () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  readdirSync: vi.fn(),
}));

import { readFileSync, readdirSync } from "fs";

// ─── Helpers ──────────────────────────────────────────────────────────

async function importCoverage() {
  return import("../../src/commands/coverage.js");
}

function dirent(name: string, isDir: boolean) {
  return { name, isDirectory: () => isDir } as unknown as ReturnType<typeof readdirSync>[number];
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── parseScenarios ──────────────────────────────────────────────────

describe("parseScenarios", () => {
  it("extracts scenario names from markdown content", async () => {
    const { parseScenarios } = await importCoverage();
    const md = [
      "## Some section",
      "",
      "#### Scenario: User can log in",
      "Given the user is on the login page",
      "When they enter valid credentials",
      "Then they should be redirected to /dashboard",
      "",
      "#### Scenario: User can log out @auth",
      "Given the user is logged in",
      "When they click logout",
      "Then they should be redirected to /login",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(md);

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios).toHaveLength(2);
    expect(scenarios[0].name).toBe("User can log in");
    expect(scenarios[1].name).toBe("User can log out");
  });

  it("extracts @tags from scenario description", async () => {
    const { parseScenarios } = await importCoverage();
    const md = "#### Scenario: Authenticated access @auth @secure\nShould verify login first\n";
    vi.mocked(readFileSync).mockReturnValue(md);

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios[0].tags).toContain("@auth");
    expect(scenarios[0].tags).toContain("@secure");
  });

  it("returns empty array for spec without scenarios", async () => {
    const { parseScenarios } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue("# Just a title\n\nSome description\n");

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios).toHaveLength(0);
  });

  it("extracts complete routes after whitespace or backticks", async () => {
    const { parseScenarios } = await importCoverage();
    const md = [
      "#### Scenario: API health",
      "When a client requests `/api/health`",
      "",
      "#### Scenario: Deep API path",
      "Then it calls /api/v1/users/42",
      "",
      "#### Scenario: Login page",
      "Then it navigates to /login",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(md);

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios[0].routes).toContain("/api/health");
    expect(scenarios[1].routes).toContain("/api/v1/users/42");
    expect(scenarios[2].routes).toContain("/login");
  });

  it("keeps hyphenated and CJK tags intact", async () => {
    const { parseScenarios } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "#### Scenario: Login fails @auth-fail\nThen show an error\n\n" +
        "#### Scenario: 中文场景 @登录失败\nThen 提示错误\n",
    );

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios[0].tags).toEqual(["@auth-fail"]);
    expect(scenarios[1].tags).toEqual(["@登录失败"]);
  });

  it("does not leak tags from the next requirement into the previous scenario", async () => {
    const { parseScenarios } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "#### Scenario: First scenario",
        "Then it works",
        "",
        "### Requirement: Following requirement",
        "This prose mentions @leak but belongs to no scenario.",
        "",
        "#### Scenario: Second scenario",
        "Then it also works",
      ].join("\n"),
    );

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios[0].tags).toEqual([]);
    expect(scenarios[1].tags).toEqual([]);
  });

  it("keeps a scenario whose title is only a tag", async () => {
    const { parseScenarios } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "#### Scenario: @auth-fail\nThen show an error\n",
    );

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios).toHaveLength(1);
    expect(scenarios[0].tags).toEqual(["@auth-fail"]);
    expect(scenarios[0].name).toBe("@auth-fail");
  });

  it("ignores requirement and scenario headings inside HTML comments and code blocks", async () => {
    const { parseScenarios } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "<!--",
        "### Requirement: 注释需求",
        "#### Scenario: 注释场景",
        "-->",
        "```md",
        "### Requirement: 示例需求",
        "#### Scenario: 示例场景",
        "```",
        "    ### Requirement: 缩进需求",
        "    #### Scenario: 缩进场景",
        "### Requirement: 正式需求",
        "#### Scenario: 正式场景",
      ].join("\n"),
    );
    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios).toHaveLength(1);
    expect(scenarios[0].name).toBe("正式场景");
    expect(scenarios[0].requirement).toBe("正式需求");
  });

  it("ignores tags that only appear in fenced or inline code", async () => {
    const { parseScenarios } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "#### Scenario: Login fails",
        '```ts',
        "test('x', { tag: '@auth-fail' });",
        '```',
        "Then call `@api-orders`",
      ].join("\n"),
    );

    const scenarios = parseScenarios("/fake/spec.md");
    expect(scenarios[0].tags).toEqual([]);
  });
});

// ─── parseTestCases ──────────────────────────────────────────────────

describe("parseTestCases", () => {
  it("extracts test names from spec file content", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("should log in successfully", async ({ page }) => {',
      '  await page.goto("/login");',
      "});",
      "",
      'test("should log out @auth", async ({ page }) => {',
      '  await page.goto("/logout");',
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/test.spec.ts");
    expect(tests).toHaveLength(2);
    expect(tests[0].name).toBe("should log in successfully");
    expect(tests[1].name).toBe("should log out @auth");
  });

  it("handles single-quoted test names", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue("test('should work', async ({ page }) => {});\n");

    const tests = parseTestCases("/fake/test.spec.ts");
    expect(tests[0].name).toBe("should work");
  });

  it("extracts request routes from the test body", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("lists the users", async ({ request }) => {',
      '  const api = createApiClient(request);',
      "  const response = await api.get('/api/users');",
      "  expect(response.status()).toBe(200);",
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toContain("/api/users");
  });

  it("does not credit a skipped test's requests to the previous test", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("runs", async ({ request }) => {',
      "  await request.get('/api/runs');",
      "});",
      "",
      'test.skip("later", async ({ request }) => {',
      "  await request.get('/api/skipped');",
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].routes).toEqual(["/api/runs"]);
  });

  it("does not attribute module-level requests to the last test", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("runs", async ({ request }) => {',
      "  await request.get('/api/runs');",
      "});",
      "",
      "const api = createApiClient(request);",
      "await api.get('/api/health');",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/runs"]);
  });

  it("does not inherit test.describe-level tags", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test.describe('admin area', { tag: '@admin' }, () => {",
        "  test('opens the dashboard', async ({ page }) => {",
        "    await page.goto('/dashboard');",
        "  });",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/admin.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].tags).toEqual([]);
  });

  it("ignores commented-out requests", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("runs", async ({ request }) => {',
      "  // await request.get('/api/commented');",
      "  await request.get('/api/real');",
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/real"]);
  });

  it("ignores requests in trailing and block comments", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("runs", async ({ request }) => {',
      "  await request.get('/api/real'); // await request.get('/api/legacy')",
      "  /* await request.post('/api/commented'); */",
      "  await request.get('/api/kept');",
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toContain("/api/real");
    expect(tests[0].routes).toContain("/api/kept");
    expect(tests[0].routes).not.toContain("/api/legacy");
    expect(tests[0].routes).not.toContain("/api/commented");
  });

  it("does not credit tests inside skipped describe blocks", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      "test.describe.skip('disabled group', () => {",
      '  test("never runs", async ({ request }) => {',
      "    await request.get('/api/skipped');",
      "  });",
      "});",
      "test.describe.fixme('another group', () => {",
      '  test("also disabled", async ({ request }) => {',
      "    await request.get('/api/fixme');",
      "  });",
      "});",
      'test("runs", async ({ request }) => {',
      "  await request.get('/api/runs');",
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["runs"]);
    expect(tests[0].routes).toEqual(["/api/runs"]);
  });

  it("parses a one-line test title without swallowing the request call", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test('one-liner', async ({ request }) => { await request.get('/api/x'); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].name).toBe("one-liner");
    expect(tests[0].routes).toEqual(["/api/x"]);
    expect(tests[0].routes).not.toContain("/x");
  });

  it("parses tagged test titles and tags", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test('name', { tag: '@admin' }, async ({ request }) => { await request.get('/api/admin'); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].name).toBe("name");
    expect(tests[0].tags).toEqual(["@admin"]);
    expect(tests[0].routes).toEqual(["/api/admin"]);
  });

  it("recognizes request paths on the next line", async () => {
    const { parseTestCases } = await importCoverage();
    const content = [
      'test("orders", async ({ request }) => {',
      "  await request.post(",
      "    '/api/orders',",
      "    { data: { name: 'order' } },",
      "  );",
      "});",
    ].join("\n");
    vi.mocked(readFileSync).mockReturnValue(content);

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/orders"]);
  });

  it("parses indented tests inside describe blocks", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test.describe('suite', () => {",
        "  test('nested', async ({ request }) => {",
        "    await request.get('/api/nested');",
        "  });",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].name).toBe("nested");
    expect(tests[0].routes).toEqual(["/api/nested"]);
  });

  it("parses titles containing apostrophes", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test(\"user's login\", async ({ request }) => { await request.get('/api/quoted'); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].name).toBe("user's login");
    expect(tests[0].routes).toEqual(["/api/quoted"]);
  });

  it("does not treat email addresses in request bodies as tags", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test('tagged', { tag: '@admin' }, async ({ request }) => { await request.get('/api/users', { data: { email: 'user@example.com' } }); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].tags).toEqual(["@admin"]);
    expect(tests[0].routes).toEqual(["/api/users"]);
  });

  it("recognizes test.only as a test", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test.only('focused', async ({ request }) => {\n  await request.get('/api/one');\n});\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].name).toBe("focused");
    expect(tests[0].routes).toEqual(["/api/one"]);
  });

  it("reads tags from the title and the options object, never the body", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('logs in @auth', async ({ request }) => { await request.get('/api/a'); });",
        "test('arrays', { tag: ['@fast', '@login'] }, async ({ request }) => { await request.get('/api/b'); });",
        "test('annotation first', { annotation: { type: 'issue' }, tag: '@smoke' }, async ({ request }) => { await request.get('/api/c'); });",
        "test('two args', async ({ request }) => { await request.get('/api/users?email=user@example.com'); });",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.tags)).toEqual([
      ["@auth"],
      ["@fast", "@login"],
      ["@smoke"],
      [],
    ]);
  });

  it("keeps routes when later arguments contain nested calls", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('unique body', async ({ request }) => {",
        "  await request.post('/api/users', { data: { name: data.unique('user') } });",
        "});",
        "test('call body', async ({ request }) => {",
        "  await request.post('/api/orders', { data: makeBody() });",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.routes)).toEqual([["/api/users"], ["/api/orders"]]);
  });

  it("ignores quote characters inside regex literals", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('regex', async ({ request }) => {",
        "  expect(value).toMatch(/'/);",
        "  await request.get('/api/real');",
        "});",
        "test('after', async ({ request }) => {",
        "  await request.get('/api/after');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["regex", "after"]);
    expect(tests[0].routes).toEqual(["/api/real"]);
    expect(tests[1].routes).toEqual(["/api/after"]);
  });

  it("ignores unbalanced parentheses inside regex literals", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('first', async ({ request }) => {",
        "  expect(value).toMatch(/\\(/);",
        "  await request.get('/api/first');",
        "});",
        "test('second', async ({ request }) => {",
        "  await request.get('/api/second');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["first", "second"]);
    expect(tests[0].routes).toEqual(["/api/first"]);
  });

  it("keeps commented-out requests masked after a regex literal", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('regex comment', async ({ request }) => {",
        "  expect(value).toMatch(/'/); // await request.get('/api/legacy')",
        "  await request.get('/api/real');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/real"]);
  });

  it("keeps skipped-describe scope through unindented template text", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test.describe.skip('disabled', () => {",
        "  test('first', async () => {",
        "    const text = `",
        "column zero",
        "`;",
        "  });",
        "  test('second', async ({ request }) => {",
        "    await request.get('/api/skipped');",
        "  });",
        "});",
        "test('live', async ({ request }) => {",
        "  await request.get('/api/live');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["live"]);
    expect(tests[0].routes).toEqual(["/api/live"]);
  });

  it("counts test.fail and test.concurrent as tests", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test.fail('expected failure', async ({ request }) => { await request.get('/api/fail'); });",
        "test.concurrent('parallel', async ({ request }) => { await request.get('/api/parallel'); });",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["expected failure", "parallel"]);
    expect(tests.map((test) => test.routes)).toEqual([["/api/fail"], ["/api/parallel"]]);
  });

  it("recognizes bare fetch calls without matching other identifiers", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('health', async () => {",
        "  const res = await fetch('/api/health');",
        "  const other = await myfetch('/api/not-a-request');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/health"]);
  });

  it("recognizes static paths with as and satisfies suffixes", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('suffixes', async ({ request }) => {",
        "  await request.get('/api/as' as const);",
        "  await request.get('/api/satisfies' satisfies string);",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/as", "/api/satisfies"]);
  });

  it("parses nested generic method calls", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test('generic', async ({ request }) => { await request.get<ApiResponse<Item>>('/api/items'); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/items"]);
  });

  it("ignores get calls on unrecognized receivers", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('receivers', async () => {",
        "  redis.get('/api/cached');",
        "  routeCache.get('/api/routes');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual([]);
  });

  it("counts chained HTTP-client receivers", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('chained', async ({ page, request }) => {",
        "  await page.request.get('/api/page');",
        "  await request(app).get('/api/supertest');",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual(["/api/page", "/api/supertest"]);
  });

  it("keeps parameterized test titles and their routes", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test(`GET /users/${id}`, async ({ request }) => { await request.get('/api/users/1'); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests).toHaveLength(1);
    expect(tests[0].routes).toContain("/api/users/1");
  });

  it("rejects template paths with interpolation", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test('interpolated', async ({ request }) => { await request.get(`/api/users/${id}`); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual([]);
  });

  it("does not truncate concatenated paths", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      "test('concat', async ({ request }) => { await request.get('/api/' + '/users'); });\n",
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests[0].routes).toEqual([]);
  });

  it("handles a skipped describe on the same line as other statements", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "setup(); test.describe.skip('group', () => { test('a', async ({ request }) => { await request.get('/api/skipped'); }); }); test('live', async ({ request }) => { await request.get('/api/live'); });",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["live"]);
    expect(tests[0].routes).toEqual(["/api/live"]);
  });

  it("does not create ghost tests from template text", async () => {
    const { parseTestCases } = await importCoverage();
    vi.mocked(readFileSync).mockReturnValue(
      [
        "test('real', async () => {",
        "  const s = `",
        "test('ghost'); request.get('/api/fake')",
        "`;",
        "});",
      ].join("\n"),
    );

    const tests = parseTestCases("/fake/api.spec.ts");
    expect(tests.map((test) => test.name)).toEqual(["real"]);
    expect(tests[0].routes).toEqual([]);
  });
});

// ─── extractKeywords ─────────────────────────────────────────────────

describe("extractKeywords", () => {
  it("extracts meaningful words from scenario name", async () => {
    const { extractKeywords } = await import("../../src/commands/scenario-map.js");
    const words = extractKeywords("User can log in with credentials");
    // 'user' is a stop word — excluded
    expect(words).toContain("log");
    expect(words).toContain("credentials");
    // Stop words filtered
    expect(words).not.toContain("the");
    expect(words).not.toContain("with");
    expect(words).not.toContain("can");
  });
});

// ─── collectSpecFiles ────────────────────────────────────────────────

describe("collectSpecFiles", () => {
  it("collects .spec.ts files recursively", async () => {
    const { collectSpecFiles } = await importCoverage();
    vi.mocked(existsSync).mockReturnValue(true);
    vi.mocked(readdirSync)
      .mockReturnValueOnce([
        dirent("auth", true),
        dirent("profile.spec.ts", false),
        dirent("readme.md", false),
      ])
      .mockReturnValueOnce([
        dirent("login.spec.ts", false),
      ]);

    const result = collectSpecFiles("/fake/tests");
    expect(result).toHaveLength(2);
    expect(result[0]).toContain("login.spec.ts");
    expect(result[1]).toContain("profile.spec.ts");
  });

  it("skips node_modules and __snapshots__", async () => {
    const { collectSpecFiles } = await importCoverage();
    vi.mocked(existsSync).mockReturnValue(true);
    vi.mocked(readdirSync).mockReturnValue([
      dirent("node_modules", true),
      dirent("__snapshots__", true),
      dirent("test.spec.ts", false),
    ]);
    const result = collectSpecFiles("/fake/tests");
    expect(result).toHaveLength(1);
    expect(result[0]).toContain("test.spec.ts");
  });
});

// ─── analyzeChange (integration-style) ───────────────────────────────

describe("analyzeChange", () => {
  it("returns 0% coverage when no test files exist", async () => {
    const { analyzeChange } = await importCoverage();
    vi.mocked(existsSync).mockImplementation((p) => {
      // Normalize separators — join() emits backslashes on Windows.
      const path = String(p).replace(/\\/g, "/");
      if (path.includes("openspec/changes/my-change/specs")) return true;
      if (path.includes("tests/playwright/changes")) return false;
      if (path === "/project/tests/playwright") return true;
      return false;
    });
    vi.mocked(readdirSync).mockImplementation((dir) => {
      if (String(dir).includes("specs")) {
        return [dirent("auth.md", false)];
      }
      return [];
    });
    vi.mocked(readFileSync).mockImplementation((path) => {
      if (String(path).includes("auth.md")) {
        return "#### Scenario: Login works\nShould log in\n";
      }
      return "";
    });

    const result = analyzeChange("my-change", "/project", "/project/tests/playwright", "/project/openspec/changes", []);
    expect(result.name).toBe("my-change");
    expect(result.specScenarioCount).toBe(1);
    expect(result.testCount).toBe(0);
    expect(result.coveragePct).toBe(0);
  });

  it("does not mark routes from comments or skipped describes as covered", async () => {
    const { analyzeChange } = await importCoverage();
    vi.mocked(existsSync).mockImplementation((p) => {
      const path = String(p).replace(/\\/g, "/");
      if (path.includes("openspec/changes/route-change/specs")) return true;
      if (path.includes("tests/playwright/changes/route-change")) return true;
      return false;
    });
    vi.mocked(readdirSync).mockImplementation((dir) => {
      const path = String(dir).replace(/\\/g, "/");
      if (path.includes("/specs")) return [dirent("routes.md", false)];
      if (path.includes("changes/route-change")) return [dirent("api.spec.ts", false)];
      return [];
    });
    vi.mocked(readFileSync).mockImplementation((path) => {
      const normalized = String(path).replace(/\\/g, "/");
      if (normalized.includes("routes.md")) {
        return "#### Scenario: legacy route\nGET /api/legacy works\n";
      }
      if (normalized.includes("api.spec.ts")) {
        return [
          "test('active', async ({ request }) => {",
          "  // await request.get('/api/legacy');",
          "  await request.get('/api/active');",
          "});",
          "test.describe.skip('disabled', () => {",
          "  test('skipped', async ({ request }) => { await request.get('/api/legacy'); });",
          "});",
        ].join("\n");
      }
      return "";
    });

    const result = analyzeChange(
      "route-change",
      "/project",
      "/project/tests/playwright",
      "/project/openspec/changes",
      [],
    );
    expect(result.testCount).toBe(1);
    expect(result.coveredRoutes).not.toContain("/api/legacy");
    expect(result.uncoveredRoutes.some((route) => route.endsWith("/legacy"))).toBe(true);
    expect(result.coveragePct).toBe(0);
  });

  it("marks a full spec route covered when the test calls the same path", async () => {
    const { analyzeChange } = await importCoverage();
    vi.mocked(existsSync).mockImplementation((p) => {
      const path = String(p).replace(/\\/g, "/");
      if (path.includes("openspec/changes/route-ok/specs")) return true;
      if (path.includes("tests/playwright/changes/route-ok")) return true;
      return false;
    });
    vi.mocked(readdirSync).mockImplementation((dir) => {
      const path = String(dir).replace(/\\/g, "/");
      if (path.includes("/specs")) return [dirent("routes.md", false)];
      if (path.includes("changes/route-ok")) return [dirent("api.spec.ts", false)];
      return [];
    });
    vi.mocked(readFileSync).mockImplementation((path) => {
      const normalized = String(path).replace(/\\/g, "/");
      if (normalized.includes("routes.md")) {
        return "#### Scenario: health route\nWhen a client requests `/api/health`\n";
      }
      if (normalized.includes("api.spec.ts")) {
        return "test('health route', async ({ request }) => { await request.get('/api/health'); });\n";
      }
      return "";
    });

    const result = analyzeChange(
      "route-ok",
      "/project",
      "/project/tests/playwright",
      "/project/openspec/changes",
      [],
    );
    expect(result.coveredRoutes).toContain("/api/health");
    expect(result.uncoveredRoutes).toEqual([]);
    expect(result.coveragePct).toBe(100);
  });
});

// ─── computeOverall ──────────────────────────────────────────────────

describe("computeOverall", () => {
  it("aggregates multiple changes correctly", async () => {
    const { computeOverall } = await importCoverage();
    const changes = [
      { name: "change-a", testCount: 3, specScenarioCount: 4, matchedScenarioCount: 3, coveragePct: 75, uncoveredScenarios: [], unmapped: [], advisory: [], coveredRoutes: [], uncoveredRoutes: [] },
      { name: "change-b", testCount: 5, specScenarioCount: 6, matchedScenarioCount: 6, coveragePct: 100, uncoveredScenarios: [], unmapped: [], advisory: [], coveredRoutes: [], uncoveredRoutes: [] },
    ];
    const report = computeOverall(changes, [], []);
    expect(report.overallTestCount).toBe(8);
    expect(report.overallScenarioCount).toBe(10);
    expect(report.overallMatchedCount).toBe(9);
    expect(report.overallCoveragePct).toBe(90);
  });
});
