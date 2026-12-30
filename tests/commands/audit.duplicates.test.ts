import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

vi.mock("../../src/shared/exec.js", () => ({
  execFileAsync: vi.fn(),
  execFileSync: vi.fn(() => "[]"),
  spawnSync: vi.fn(),
}));

import { audit } from "../../src/commands/audit.js";
import { findSpecDuplicates } from "../../src/commands/audit-duplicates.js";

describe("findSpecDuplicates", () => {
  it("reports repeated 2-line blocks as non-blocking hints", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/project-api/project-api.spec.ts",
        content: [
          "import { test } from '@playwright/test';",
          "// spec: project-api#First",
          "test('rejects unauthenticated', async ({ request }) => {",
          "  const baseURL = test.info().project.use.baseURL;",
          "  const response = await request.get(baseURL);",
          "  expect(response.status()).toBe(401);",
          "});",
          "// spec: project-api#Second",
          "test('rejects insufficient role', async ({ request }) => {",
          "  const baseURL = test.info().project.use.baseURL;",
          "  const response = await request.get(baseURL);",
          "  expect(response.status()).toBe(403);",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues).toEqual([]);
    expect(report.hints).toHaveLength(1);
    expect(report.hints[0].issue).toBe("Duplicate test code (hint)");
    expect(report.hints[0].detail).toContain("2x");
    expect(report.hints[0].detail).toContain(
      "changes/project-api/project-api.spec.ts:4",
    );
    expect(report.hints[0].detail).toContain(
      "changes/project-api/project-api.spec.ts:10",
    );
  });

  it("accepts distinct describes, commented-out tests and shared requirement anchors", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "// test('ignored comment', async () => {});",
          "describe('member', () => {",
          "  // spec: project-api#Require authentication",
          "  test('rejects unauthenticated', async ({ request }) => {",
          "    const response = await request.get('/api/projects');",
          "    expect(response.status()).toBe(401);",
          "  });",
          "});",
          "describe('admin', () => {",
          "  // spec: project-api#Require authentication",
          "  test('rejects insufficient role', async ({ request }) => {",
          "    const response = await request.delete('/api/projects/1');",
          "    expect(response.status()).toBe(403);",
          "  });",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues).toEqual([]);
  });

  it("blocks same-file full title collisions", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "// spec: project-api#First",
          "test('Same title', async ({ request }) => {",
          "  const response = await request.get('/first');",
          "  expect(response.status()).toBe(200);",
          "});",
          "// spec: project-api#Second",
          "test('Same title', async ({ request }) => {",
          "  const response = await request.get('/second');",
          "  expect(response.status()).toBe(201);",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues.map((issue) => issue.issue)).toEqual([
      "Duplicate test title",
    ]);
    expect(report.issues[0].detail).toContain("within the same file");
  });

  it("uses exact case-sensitive full titles for the hard gate", () => {
    const inFile = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "test('GET /Users', async ({ request }) => {",
          "  const response = await request.get('/Users');",
          "  expect(response.status()).toBe(200);",
          "});",
          "test('GET /users', async ({ request }) => {",
          "  const response = await request.get('/users');",
          "  expect(response.status()).toBe(200);",
          "});",
        ].join("\n"),
      },
    ]);
    expect(inFile.issues).toEqual([]);

    const crossFile = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content:
          "test('GET /Users', async ({ request }) => { const r = await request.get('/Users'); expect(r.status()).toBe(200); });",
      },
      {
        relPath: "changes/b/b.spec.ts",
        content:
          "test('GET /users', async ({ request }) => { const r = await request.get('/users'); expect(r.status()).toBe(200); });",
      },
    ]);
    expect(crossFile.issues).toEqual([]);
    expect(
      crossFile.hints.some(
        (hint) => hint.issue === "Cross-file duplicate test title (hint)",
      ),
    ).toBe(true);
  });

  it("ignores quotes inside regex literals while parsing tests", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "test('parses apostrophe', async ({ request }) => {",
          "  const response = await request.get('/api/items');",
          "  expect(await response.text()).toMatch(/it's/);",
          "});",
          "test('Same title', async ({ request }) => {",
          "  const response = await request.get('/api/first');",
          "  expect(response.status()).toBe(200);",
          "});",
          "test('Same title', async ({ request }) => {",
          "  const response = await request.get('/api/second');",
          "  expect(response.status()).toBe(201);",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues.map((issue) => issue.issue)).toEqual([
      "Duplicate test title",
    ]);
  });

  it("keeps dynamic describes distinct in the title path", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "const role = 'member';",
          "describe(`role ${role}`, () => {",
          "  test('lists projects', async ({ request }) => {",
          "    const response = await request.get('/api/projects');",
          "    expect(response.status()).toBe(200);",
          "  });",
          "});",
          "describe(`role ${role}`, () => {",
          "  test('lists projects', async ({ request }) => {",
          "    const response = await request.get('/api/projects');",
          "    expect(response.status()).toBe(200);",
          "  });",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues).toEqual([]);

    const duplicateInside = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "describe(`role ${role}`, () => {",
          "  test('lists projects', async ({ request }) => {",
          "    const response = await request.get('/api/projects');",
          "    expect(response.status()).toBe(200);",
          "  });",
          "  test('lists projects', async ({ request }) => {",
          "    const response = await request.get('/api/projects');",
          "    expect(response.status()).toBe(201);",
          "  });",
          "});",
        ].join("\n"),
      },
    ]);
    expect(duplicateInside.issues.map((issue) => issue.issue)).toEqual([
      "Duplicate test title",
    ]);
  });

  it("treats cross-file same title and different assertions as hints", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "// spec: project-api#First",
          "test('Lists projects', async ({ request }) => {",
          "  const response = await request.get('/api/projects');",
          "  expect(response.status()).toBe(401);",
          "});",
        ].join("\n"),
      },
      {
        relPath: "changes/b/b.spec.ts",
        content: [
          "// spec: project-api#Second",
          "test('Lists projects', async ({ request }) => {",
          "  const response = await request.get('/api/projects');",
          "  expect(response.status()).toBe(403);",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues).toEqual([]);
    expect(
      report.hints.some(
        (hint) => hint.issue === "Cross-file duplicate test title (hint)",
      ),
    ).toBe(true);
    expect(
      report.hints.some((hint) => hint.issue === "Duplicate test body (hint)"),
    ).toBe(false);
  });

  it("treats identical bodies with different titles as hints", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/a/a.spec.ts",
        content: [
          "// spec: project-api#First",
          "test('Lists projects as member', async ({ request }) => {",
          "  const response = await request.get('/api/projects');",
          "  expect(response.status()).toBe(200);",
          "});",
        ].join("\n"),
      },
      {
        relPath: "changes/b/b.spec.ts",
        content: [
          "// spec: project-api#Second",
          "test('Lists projects as admin', async ({ request }) => {",
          "  const response = await request.get('/api/projects');",
          "  expect(response.status()).toBe(200);",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues).toEqual([]);
    expect(
      report.hints.some((hint) => hint.issue === "Duplicate test body (hint)"),
    ).toBe(true);
  });

  it("keeps role, storageState and fixture context duplicates advisory", () => {
    const report = findSpecDuplicates([
      {
        relPath: "changes/member/member.spec.ts",
        content: [
          'import { test } from "../../fixtures-member";',
          'test.use({ storageState: ".auth/member.json" });',
          "test('Lists visible projects', async ({ memberApi }) => {",
          "  const response = await memberApi.get('/api/projects');",
          "  expect(response.status()).toBe(200);",
          "});",
        ].join("\n"),
      },
      {
        relPath: "changes/admin/admin.spec.ts",
        content: [
          'import { test } from "../../fixtures-admin";',
          'test.use({ storageState: ".auth/admin.json" });',
          "test('Lists visible projects', async ({ adminApi }) => {",
          "  const response = await adminApi.get('/api/projects');",
          "  expect(response.status()).toBe(200);",
          "});",
        ].join("\n"),
      },
    ]);

    expect(report.issues).toEqual([]);
    expect(
      report.hints.some(
        (hint) => hint.issue === "Cross-file duplicate test title (hint)",
      ),
    ).toBe(true);
  });
});

describe("audit duplicate check (fixture)", () => {
  let root: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;
  let logs: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = join(
      tmpdir(),
      `ospw-pw-duplicates-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    mkdirSync(join(root, "tests", "playwright", "changes", "project-api"), {
      recursive: true,
    });
    mkdirSync(join(root, "openspec", "specs", "project-api"), {
      recursive: true,
    });
    writeFileSync(
      join(root, "openspec", "specs", "project-api", "spec.md"),
      [
        "# project-api",
        "## Requirements",
        "### Requirement: First requirement",
        "### Requirement: Second requirement",
      ].join("\n"),
    );
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    logs = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  const report = () => logs.join("\n");
  const specPath = () =>
    join(
      root,
      "tests",
      "playwright",
      "changes",
      "project-api",
      "project-api.spec.ts",
    );

  it("reports same-file duplicate full test title and fails with --gate", async () => {
    writeFileSync(
      specPath(),
      [
        "// spec: project-api#First requirement",
        "test('Same title', async ({ request }) => {",
        "  const response = await request.get('/api/first');",
        "  expect(response.status()).toBe(200);",
        "});",
        "// spec: project-api#First requirement",
        "test('Same title', async ({ request }) => {",
        "  const response = await request.get('/api/second');",
        "  expect(response.status()).toBe(201);",
        "});",
      ].join("\n"),
    );

    const code = await audit({ gate: true });

    expect(code).toBe(1);
    expect(report()).toContain("Duplicate test title");
    expect(report()).toContain("collides within one file");
  });

  it("reports repeated setup only as a non-blocking hint", async () => {
    writeFileSync(
      specPath(),
      [
        "// spec: project-api#First requirement",
        "test('Rejects request without credentials', async ({ request }) => {",
        "  const baseURL = test.info().project.use.baseURL;",
        "  const response = await request.get(baseURL);",
        "  expect(response.status()).toBe(401);",
        "});",
        "// spec: project-api#Second requirement",
        "test('Rejects insufficient role', async ({ request }) => {",
        "  const baseURL = test.info().project.use.baseURL;",
        "  const response = await request.get(baseURL);",
        "  expect(response.status()).toBe(403);",
        "});",
      ].join("\n"),
    );

    const code = await audit({ gate: true });

    expect(code).toBe(0);
    expect(report()).toContain("Duplicate test code (hint)");
    expect(report()).not.toContain("Duplicate test title");
    expect(report()).not.toContain("Duplicate test behavior");
  });

  it("passes when tests are distinct and anchored", async () => {
    writeFileSync(
      specPath(),
      [
        "// spec: project-api#First requirement",
        "test('First', async ({ request }) => {",
        "  const first = await request.get('/api/first');",
        "  expect(first.status()).toBe(200);",
        "});",
        "// spec: project-api#Second requirement",
        "test('Second', async ({ request }) => {",
        "  const second = await request.get('/api/second');",
        "  expect(second.status()).toBe(404);",
        "});",
      ].join("\n"),
    );

    const code = await audit({ gate: true });

    expect(code).toBe(0);
    expect(report()).not.toContain("Duplicate test title");
    expect(report()).not.toContain("Duplicate test behavior");
  });
});
