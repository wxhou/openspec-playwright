import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { join } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "url";

vi.mock("../../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const tmpDir = join(tmpdir(), "openspec-pw-api-init-" + Date.now());
const testsDir = join(tmpDir, "tests", "playwright");

describe("API scaffold generation", () => {
  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates a browserless scaffold without UI assets", async () => {
    const {
      generateSeedTest,
      generatePlaywrightConfig,
      generateSharedPages,
      generateTestPlanTemplate,
      generateAppKnowledge,
    } = await import("../../src/commands/init.js");

    await generateSeedTest(tmpDir, "api");
    await generatePlaywrightConfig(tmpDir, "api");
    await generateSharedPages(tmpDir, "api");
    await generateTestPlanTemplate(tmpDir, "api");
    await generateAppKnowledge(tmpDir, "api");

    const config = readFileSync(join(tmpDir, "playwright.config.ts"), "utf-8");
    expect(config).not.toContain("devices");
    expect(config).not.toContain("chromium");
    expect(config).not.toContain("screenshot");
    expect(config).toContain("baseURL");
    expect(config).toContain("scriptName && !process.env.BASE_URL");

    for (const file of ["seed.spec.ts", "api-client.ts", "test-data.ts", "README.md"]) {
      expect(existsSync(join(testsDir, file)), file).toBe(true);
    }
    for (const file of ["auth.setup.ts", "credentials.yaml", "app-knowledge.md"]) {
      expect(existsSync(join(testsDir, file)), file).toBe(false);
    }
    expect(existsSync(join(testsDir, "pages", "BasePage.ts"))).toBe(false);

    const seed = readFileSync(join(testsDir, "seed.spec.ts"), "utf-8");
    expect(seed).not.toContain("page");
    expect(seed).toContain("createApiClient");
    expect(seed).not.toMatch(/password\s*[:=]\s*['"]/i);

    const client = readFileSync(join(testsDir, "api-client.ts"), "utf-8");
    expect(client).toContain("E2E_API_TOKEN");
    expect(client).not.toMatch(/password\s*[:=]\s*['"]/i);
  });

  it("update backfills API assets and preserves user edits", async () => {
    const { syncProjectTemplates } = await import("../../src/commands/update.js");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "api-client.ts"), "export {};\n");

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      syncProjectTemplates(ROOT, tmpDir);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(join(testsDir, "api-client.ts"), "utf-8")).toBe("export {};\n");
    expect(logs.some((l) => l.includes("api-client.ts differs from the bundled template"))).toBe(true);
    expect(existsSync(join(testsDir, "seed.spec.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "test-data.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "credentials.yaml"))).toBe(false);
    expect(existsSync(join(testsDir, "app-knowledge.md"))).toBe(false);
    expect(existsSync(join(testsDir, "pages", "BasePage.ts"))).toBe(false);
  });
});

describe("API scaffold conflicts", () => {
  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("refuses an existing web scaffold", async () => {
    writeFileSync(join(tmpDir, "playwright.config.ts"), "export default {};\n");
    const { assertScaffoldCompatible } = await import("../../src/commands/miniprogram.js");
    expect(() => assertScaffoldCompatible(tmpDir, "api", "frontend", false)).toThrow(
      /Existing web Playwright scaffold/,
    );
  });

  it("accepts its own scaffold and refuses a mini one alongside it", async () => {
    const { assertScaffoldCompatible } = await import("../../src/commands/miniprogram.js");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "api-client.ts"), "export {};\n");
    expect(() => assertScaffoldCompatible(tmpDir, "api", "frontend", false)).not.toThrow();

    writeFileSync(join(testsDir, "wxa-test.ts"), "export {};\n");
    expect(() => assertScaffoldCompatible(tmpDir, "api", "frontend", false)).toThrow(
      /mini-program Playwright scaffold detected alongside/,
    );
  });

  it("rejects conflicting --api flags before writing", () => {
    const result = spawnSync(
      process.execPath,
      [join(ROOT, "bin", "openspec-pw.js"), "init", "--api", "--agents"],
      { cwd: tmpDir, encoding: "utf-8" },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--api cannot be combined");
    expect(existsSync(join(tmpDir, "playwright.config.ts"))).toBe(false);
  });
});
