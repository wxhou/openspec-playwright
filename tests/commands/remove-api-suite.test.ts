import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";

vi.mock("../../src/shared/index.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/shared/index.js")>();
  return {
    ...actual,
    detectCodeGraphStatus: vi.fn(() => ({
      cliInstalled: false,
      indexed: false,
      mcpInstalledAdapters: [],
    })),
  };
});

vi.mock("../../src/commands/editors.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/commands/editors.js")>();
  return { ...actual, detectAdapters: vi.fn(() => []) };
});

vi.mock("../../src/shared/openspec-version.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/shared/openspec-version.js")>();
  return { ...actual, openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })) };
});

import { describePlan, removeInProject } from "../../src/commands/remove.js";

const REPO_ROOT = process.cwd();
const MARKER = "openspec-pw:api-suite";
const COMPANION_README = readFileSync(
  join(REPO_ROOT, "templates", "api", "companion-readme.md"),
  "utf-8",
);

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebScaffold(root: string): void {
  write(root, "playwright.config.ts", "export default { testDir: 'tests/playwright' };\n");
  write(root, "tests/playwright/seed.spec.ts", "import { test } from '@playwright/test';\n");
}

function addCompanion(root: string): void {
  write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
  write(root, "playwright.api.config.ts", `// ${MARKER}\n`);
  write(root, "tests/api/seed.spec.ts", "// user API test\n");
}

describe("remove: API companion", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-remove-api-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("removes only a pristine companion README and keeps the suite", async () => {
    addWebScaffold(root);
    addCompanion(root);
    write(root, "tests/api/README.md", COMPANION_README);
    const webConfig = readFileSync(join(root, "playwright.config.ts"), "utf-8");

    const modified = await removeInProject(root);

    expect(modified).toContain("tests/api/README.md");
    expect(existsSync(join(root, "tests/api/README.md"))).toBe(false);
    expect(existsSync(join(root, "tests/api/api-client.ts"))).toBe(true);
    expect(existsSync(join(root, "tests/api/seed.spec.ts"))).toBe(true);
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(true);
    expect(readFileSync(join(root, "playwright.config.ts"), "utf-8")).toBe(webConfig);
  });

  it("keeps a modified companion README with a reason", async () => {
    addWebScaffold(root);
    addCompanion(root);
    write(root, "tests/api/README.md", "# my API notes\n");
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      await removeInProject(root);
    } finally {
      spy.mockRestore();
    }
    expect(readFileSync(join(root, "tests/api/README.md"), "utf-8")).toBe(
      "# my API notes\n",
    );
    expect(logs.join("\n")).toContain(
      "tests/api/README.md differs from the bundled template",
    );
  });

  it("describes the companion removal plan", () => {
    addWebScaffold(root);
    addCompanion(root);
    write(root, "tests/api/README.md", COMPANION_README);
    const plan = describePlan(root).join(", ");
    expect(plan).toContain("tests/api/README.md");
    expect(plan).toContain("kept: API companion tests/, playwright.api.config.ts");
  });

  it("refuses an orphaned companion before deleting anything", async () => {
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
    write(root, "tests/api/seed.spec.ts", "// user\n");
    await expect(removeInProject(root)).rejects.toThrow(/Invalid project shape/);
    expect(existsSync(join(root, "tests/api/api-client.ts"))).toBe(true);
    expect(existsSync(join(root, "tests/api/seed.spec.ts"))).toBe(true);
  });

  it("keeps Web-only removal behavior", async () => {
    addWebScaffold(root);
    await removeInProject(root);
    expect(existsSync(join(root, "playwright.config.ts"))).toBe(true);
    expect(existsSync(join(root, "tests/playwright/seed.spec.ts"))).toBe(true);
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });
});
