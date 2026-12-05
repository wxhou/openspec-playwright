import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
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
  const root = mkdtempSync(join(base, "pw-scenario-mapped-"));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function writeSpec(root: string, change: string, titles: string[]): void {
  const body = titles
    .map((title) => `#### Scenario: ${title}\n- **WHEN** x\n- **THEN** y`)
    .join("\n\n");
  write(root, `openspec/changes/${change}/specs/cli/spec.md`, `# Spec Delta\n\n${body}\n`);
}

function writeWebScaffold(root: string): void {
  write(root, "playwright.config.ts", "export default { testDir: 'tests/playwright' };\n");
  write(root, "tests/playwright/seed.spec.ts", "export {};\n");
}

function setup(root: string) {
  vi.spyOn(process, "cwd").mockReturnValue(root);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  return { stdout: () => log.mock.calls.map((call) => call.join(" ")).join("\n") };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("scenario mapping integration", () => {
  it("turns red on one missing scenario and green once it is covered", async () => {
    const root = makeProject();
    const io = setup(root);
    writeWebScaffold(root);
    writeSpec(root, "login", ["Login fails @auth-fail", "Login succeeds @auth-success"]);
    write(
      root,
      "tests/playwright/changes/login/login.spec.ts",
      "import { test } from '@playwright/test';\ntest('shows an error', { tag: '@auth-fail' }, async () => {});\n",
    );

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(1);
    expect(io.stdout()).toContain("scenario-mapped 1/2");

    write(
      root,
      "tests/playwright/changes/login/login.spec.ts",
      [
        "import { test } from '@playwright/test';",
        "test('shows an error', { tag: '@auth-fail' }, async () => {});",
        "test('lands on the dashboard', { tag: '@auth-success' }, async () => {});",
      ].join("\n"),
    );

    await expect(coverage("login", { requireMapped: true })).resolves.toBe(0);
  });

  it("counts a mapping that lives only in the API suite", async () => {
    const root = makeProject();
    setup(root);
    writeWebScaffold(root);
    write(root, "playwright.api.config.ts", "export default { testDir: 'tests/api' };\n");
    write(root, "tests/api/api-client.ts", "// openspec-pw:api-suite\nexport {};\n");
    writeSpec(root, "orders", ["Creates an order @api-orders"]);
    write(
      root,
      "tests/api/changes/orders/orders.spec.ts",
      "import { test } from '@playwright/test';\ntest('creates it', { tag: '@api-orders' }, async () => {});\n",
    );

    await expect(coverage("orders", { requireMapped: true })).resolves.toBe(0);
  });
});
