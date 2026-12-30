import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { coverage } from "../../src/commands/coverage.js";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function dayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

const roots: string[] = [];

function makeProject(): string {
  const base = join(REPO_ROOT, "tmp", dayStamp());
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "pw-mapped-"));
  roots.push(root);
  return root;
}

function writeScenarios(root: string, change: string, titles: string[]): void {
  const dir = join(root, "openspec", "changes", change, "specs", "cli");
  mkdirSync(dir, { recursive: true });
  const body = titles
    .map((title) => `#### Scenario: ${title}\n- **WHEN** x\n- **THEN** y`)
    .join("\n\n");
  writeFileSync(join(dir, "spec.md"), `# Spec Delta\n\n${body}\n`);
}

function writeTest(root: string, change: string, name: string, tag?: string): void {
  const dir = join(root, "tests", "playwright", "changes", change);
  mkdirSync(dir, { recursive: true });
  const options = tag ? `, { tag: '${tag}' }` : "";
  writeFileSync(
    join(dir, "flow.spec.ts"),
    `import { test } from '@playwright/test';\ntest('${name}'${options}, async () => {});\n`,
  );
}

function writeCapabilityScenario(
  root: string,
  change: string,
  capability: string,
  requirement: string,
  scenario: string,
): void {
  const dir = join(root, "openspec", "changes", change, "specs", capability);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "spec.md"),
    `# ${requirement}\n\n### Requirement: ${requirement}\n\n#### Scenario: ${scenario}\n- **WHEN** a\n- **THEN** b\n`,
  );
}

function setup(root: string) {
  vi.spyOn(process, "cwd").mockReturnValue(root);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  return {
    stdout: () => log.mock.calls.map((call) => call.join(" ")).join("\n"),
    stderr: () => error.mock.calls.flat().join(" "),
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("coverage --require-mapped", () => {
  it("passes when every scenario has a shared tag", async () => {
    const root = makeProject();
    setup(root);
    writeScenarios(root, "login", ["Login fails @auth-fail"]);
    writeTest(root, "login", "shows an error", "@auth-fail");

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(0);
  });

  it("does not treat a tag shared by two scenarios as deterministic mapping", async () => {
    const root = makeProject();
    const io = setup(root);
    writeScenarios(root, "login", ["First smoke @smoke", "Second smoke @smoke"]);
    writeTest(root, "login", "shared marker", "@smoke");

    await expect(coverage("login", { requireMapped: true, json: true })).resolves.toBe(1);
    const parsed = JSON.parse(io.stdout()) as {
      scenarioCount: number;
      mappedCount: number;
    };
    expect(parsed.scenarioCount).toBe(2);
    expect(parsed.mappedCount).toBe(0);
  });

  it("does not map same-titled scenarios across capabilities without a binding", async () => {
    const root = makeProject();
    const io = setup(root);
    writeCapabilityScenario(root, "tickets", "board", "Board", "Reopen a closed ticket");
    writeCapabilityScenario(root, "tickets", "detail", "Detail", "Reopen a closed ticket");
    const dir = join(root, "tests", "playwright", "changes", "tickets");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "flow.spec.ts"),
      "test('Reopen a closed ticket', async () => {});\n",
    );

    await expect(
      coverage("tickets", { requireMapped: true, json: true }),
    ).resolves.toBe(1);
    const parsed = JSON.parse(io.stdout()) as {
      scenarioCount: number;
      mappedCount: number;
      unmapped: Array<{ scenario: string; reason: string }>;
    };
    expect(parsed.scenarioCount).toBe(2);
    expect(parsed.mappedCount).toBe(0);
    expect(parsed.unmapped.every((entry) => entry.reason === "duplicate-title")).toBe(true);
  });

  it("binds duplicate scenario titles through a spec anchor", async () => {
    const root = makeProject();
    const io = setup(root);
    writeCapabilityScenario(root, "tickets", "board", "Board", "Reopen a closed ticket");
    writeCapabilityScenario(root, "tickets", "detail", "Detail", "Reopen a closed ticket");
    const dir = join(root, "tests", "playwright", "changes", "tickets");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "flow.spec.ts"),
      [
        "// spec: board#Board",
        "test('Reopen a closed ticket', async () => {});",
        "",
      ].join("\n"),
    );

    await expect(
      coverage("tickets", { requireMapped: true, json: true }),
    ).resolves.toBe(1);
    const parsed = JSON.parse(io.stdout()) as {
      scenarioCount: number;
      mappedCount: number;
      unmapped: Array<{ scenario: string; reason: string }>;
    };
    expect(parsed.scenarioCount).toBe(2);
    expect(parsed.mappedCount).toBe(1);
    expect(parsed.unmapped).toEqual([
      { scenario: "Reopen a closed ticket", reason: "duplicate-title" },
    ]);
  });

  it("fails and lists the unmapped scenario", async () => {
    const root = makeProject();
    const io = setup(root);
    writeScenarios(root, "login", [
      "Login fails @auth-fail",
      "Login succeeds @auth-success",
    ]);
    writeTest(root, "login", "shows an error", "@auth-fail");

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(1);
    expect(io.stdout()).toContain("scenario-mapped 1/2");
    expect(io.stdout()).toContain("Login succeeds");
  });

  it("fails on keyword-only matches and prints advisory", async () => {
    const root = makeProject();
    const io = setup(root);
    writeScenarios(root, "login", ["Login success redirects home"]);
    writeTest(root, "login", "Login failure shows error");

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(1);
    expect(io.stdout()).toContain("keyword-only");
    expect(io.stdout()).toContain("Advisory matches");
  });

  it("treats a missing suite root as all-unmapped, not a pass", async () => {
    const root = makeProject();
    const io = setup(root);
    writeScenarios(root, "login", ["Login fails @auth-fail"]);

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(1);
    expect(io.stdout()).toContain("no-tests");
  });

  it("returns 2 when the change does not exist", async () => {
    const root = makeProject();
    const io = setup(root);

    await expect(coverage("typo", { requireMapped: true })).resolves.toBe(2);
    expect(io.stderr()).toContain("not found");
  });

  it("returns 2 when the change has no delta specs", async () => {
    const root = makeProject();
    const io = setup(root);
    mkdirSync(join(root, "openspec", "changes", "login"), { recursive: true });

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(2);
    expect(io.stderr()).toContain("no delta specs");
  });

  it("returns 2 when the change has an empty specs directory", async () => {
    const root = makeProject();
    const io = setup(root);
    mkdirSync(join(root, "openspec", "changes", "login", "specs"), {
      recursive: true,
    });

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(2);
    expect(io.stderr()).toContain("no delta specs");
  });

  it("returns 0 for a delta spec with no scenarios", async () => {
    const root = makeProject();
    setup(root);
    const dir = join(root, "openspec", "changes", "docs", "specs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "spec.md"), "# Spec Delta\n\nNo scenarios here.\n");

    await expect(coverage("docs", { requireMapped: true })).resolves.toBe(0);
  });

  it("keeps the JSON shape complete for a delta spec with no scenarios", async () => {
    const root = makeProject();
    const io = setup(root);
    const dir = join(root, "openspec", "changes", "docs", "specs");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "spec.md"), "# Spec Delta\n\nNo scenarios here.\n");

    await expect(coverage("docs", { requireMapped: true, json: true })).resolves.toBe(0);
    expect(JSON.parse(io.stdout())).toEqual({
      change: "docs",
      scenarioCount: 0,
      mappedCount: 0,
      unmapped: [],
      advisory: [],
      coveragePct: 0,
    });
  });

  it("returns 2 without a change name or with --plan", async () => {
    const root = makeProject();
    setup(root);

    await expect(coverage(undefined, { requireMapped: true })).resolves.toBe(2);
    await expect(
      coverage("login", { requireMapped: true, plan: "tests.md" }),
    ).resolves.toBe(2);
  });

  it("returns a JSON error object without a change name", async () => {
    const root = makeProject();
    const io = setup(root);

    await expect(coverage(undefined, { requireMapped: true, json: true })).resolves.toBe(2);
    const parsed = JSON.parse(io.stdout()) as { error: string };
    expect(parsed.error).toContain("requires a change name");
  });

  it("keeps --fail-under as an AND condition", async () => {
    const root = makeProject();
    setup(root);
    writeScenarios(root, "login", ["Login fails @auth-fail"]);
    writeTest(root, "login", "shows an error", "@auth-fail");

    await expect(
      coverage("login", { requireMapped: true, failUnder: "101" }),
    ).resolves.toBe(1);
    await expect(
      coverage("login", { requireMapped: true, failUnder: "0" }),
    ).resolves.toBe(0);
  });

  it("returns 1 for unmapped scenarios even with --fail-under 0", async () => {
    const root = makeProject();
    setup(root);
    writeScenarios(root, "login", ["Login fails @auth-fail"]);
    writeTest(root, "login", "shows an error");

    await expect(
      coverage("login", { requireMapped: true, failUnder: "0" }),
    ).resolves.toBe(1);
  });

  it("measures --fail-under against the strict mapping", async () => {
    const root = makeProject();
    setup(root);
    writeScenarios(root, "login", ["A-B"]);
    writeTest(root, "login", "ab");

    await expect(
      coverage("login", { requireMapped: true, failUnder: "100" }),
    ).resolves.toBe(0);
  });

  it("emits a single JSON object and no progress header", async () => {
    const root = makeProject();
    const io = setup(root);
    writeScenarios(root, "login", ["Login fails @auth-fail"]);
    writeTest(root, "login", "shows an error", "@auth-fail");

    await expect(coverage("login", { requireMapped: true, json: true })).resolves.toBe(0);
    const output = io.stdout();
    expect(output.trimStart().startsWith("{")).toBe(true);
    const parsed = JSON.parse(output) as { scenarioCount: number; mappedCount: number };
    expect(parsed.scenarioCount).toBe(1);
    expect(parsed.mappedCount).toBe(1);
  });

  it("reports a missing change as a JSON error object", async () => {
    const root = makeProject();
    const io = setup(root);

    await expect(coverage("typo", { requireMapped: true, json: true })).resolves.toBe(2);
    const parsed = JSON.parse(io.stdout()) as { error: string };
    expect(parsed.error).toContain("not found");
  });
});
