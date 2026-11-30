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
    expect(config).toContain("E2E_SERVER_COMMAND");
    expect(config).toContain("['start', 'serve', 'dev']");
    expect(config).toContain("env: { PORT: String(port) }");
    // Readiness is port-based: an API's `/` may be 404, which a 2xx URL wait
    // would never accept.
    expect(config).toContain("port,");
    expect(config).not.toContain("url: baseURL");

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

  it("generates a minimal package.json when the repo has none", async () => {
    const { generateApiScaffold } = await import("../../src/commands/api-scaffold.js");
    generateApiScaffold(tmpDir);
    const manifest = JSON.parse(readFileSync(join(tmpDir, "package.json"), "utf-8"));
    const rootPkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
    expect(manifest.private).toBe(true);
    expect(manifest.scripts["test:api"]).toBe("playwright test");
    expect(manifest.devDependencies["@playwright/test"]).toBe(
      rootPkg.devDependencies["@playwright/test"],
    );
    expect(manifest.name).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
  });

  it("never rewrites an existing package.json", async () => {
    const { generateApiScaffold } = await import("../../src/commands/api-scaffold.js");
    const original = JSON.stringify({ name: "existing", scripts: { dev: "vite" } });
    writeFileSync(join(tmpDir, "package.json"), original);
    generateApiScaffold(tmpDir);
    expect(readFileSync(join(tmpDir, "package.json"), "utf-8")).toBe(original);
  });

  it("normalizes package names for npm", async () => {
    const { sanitizePackageName } = await import("../../src/commands/api-scaffold.js");
    expect(sanitizePackageName("My API_v2!")).toBe("my-api_v2");
    expect(sanitizePackageName("!!!")).toBe("api-e2e");
  });
});

describe("API next steps", () => {
  const capture = (run: () => void): string => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      run();
    } finally {
      spy.mockRestore();
    }
    return logs.join("\n");
  };

  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("recommends `npx` when an existing manifest has no test:api script", async () => {
    const { printApiNextSteps } = await import("../../src/commands/api-scaffold.js");
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ name: "app", scripts: { dev: "tsx watch src/index.ts" } }),
    );

    const output = capture(() => printApiNextSteps(tmpDir));

    expect(output).toContain("npx playwright test");
    expect(output).not.toContain("npm run test:api");
    expect(output).toContain("PORT");
  });

  it("uses the test:api script when the repo has one", async () => {
    const { printApiNextSteps } = await import("../../src/commands/api-scaffold.js");
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ name: "app", scripts: { "test:api": "playwright test" } }),
    );

    const output = capture(() => printApiNextSteps(tmpDir));

    expect(output).toContain("npm run test:api");
  });
});
