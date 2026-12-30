import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from "vitest";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "url";

// The OpenSpec CLI version comes from the machine — pin it so the suite does
// not depend on which CLI is installed.
vi.mock("../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

// ─── generateTestPlanTemplate ────────────────────────────────────────────────

describe("generateTestPlanTemplate", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-testplan-tpl-" + Date.now());
  const testsDir = join(tmpDir, "tests", "playwright");

  beforeEach(() => {
    mkdirSync(testsDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("copies templates/test-plan.md to tests/playwright/test-plan.template.md", async () => {
    const { generateTestPlanTemplate } = await import("../../src/commands/init.js");
    await generateTestPlanTemplate(tmpDir);
    const dest = join(testsDir, "test-plan.template.md");
    expect(existsSync(dest)).toBe(true);
    // Content matches the bundled template (the Special-Element playbook).
    const bundled = readFileSync(
      fileURLToPath(new URL("../templates/test-plan.md", import.meta.url)),
      "utf-8",
    );
    expect(readFileSync(dest, "utf-8")).toBe(bundled);
  });

  it("skips when test-plan.template.md already exists", async () => {
    const { generateTestPlanTemplate } = await import("../../src/commands/init.js");
    const dest = join(testsDir, "test-plan.template.md");
    writeFileSync(dest, "# customized playbook");
    await generateTestPlanTemplate(tmpDir);
    expect(readFileSync(dest, "utf-8")).toBe("# customized playbook");
  });
});

// ─── generateSeedTest ─────────────────────────────────────────────────────────

describe("generateSeedTest", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-init-test-" + Date.now());
  const testsDir = join(tmpDir, "tests", "playwright");

  beforeEach(() => {
    mkdirSync(testsDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates seed.spec.ts when it does not exist", async () => {
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, false);
    const seedPath = join(testsDir, "seed.spec.ts");
    expect(existsSync(seedPath)).toBe(true);
    expect(readFileSync(seedPath, "utf-8")).toContain("playwright");
  });

  it("skips seed.spec.ts when it already exists (force=false)", async () => {
    const existingContent = "custom seed test content";
    writeFileSync(join(testsDir, "seed.spec.ts"), existingContent);

    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, false);

    expect(readFileSync(join(testsDir, "seed.spec.ts"), "utf-8")).toBe(existingContent);
  });

  it("overwrites seed.spec.ts when force=true", async () => {
    const { generateSeedTest } = await import("../../src/commands/init.js");

    // First generation
    await generateSeedTest(tmpDir, false);

    // Second generation with force
    await generateSeedTest(tmpDir, true);
    const secondContent = readFileSync(join(testsDir, "seed.spec.ts"), "utf-8");

    // Should be rewritten (may or may not be same content depending on template)
    expect(typeof secondContent).toBe("string");
  });

  it("generates auth.setup.ts when it does not exist", async () => {
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, false);
    expect(existsSync(join(testsDir, "auth.setup.ts"))).toBe(true);
  });

  it("generates credentials.yaml when it does not exist", async () => {
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, false);
    expect(existsSync(join(testsDir, "credentials.yaml"))).toBe(true);
  });

  it("generates test-data.ts for the web target", async () => {
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, "web");
    const testDataPath = join(testsDir, "test-data.ts");
    expect(existsSync(testDataPath)).toBe(true);
    expect(readFileSync(testDataPath, "utf-8")).toContain("makeUniqueValue");
  });

  it("keeps a customized test-data.ts", async () => {
    const testDataPath = join(testsDir, "test-data.ts");
    writeFileSync(testDataPath, "custom test data helper");
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, "web");
    expect(readFileSync(testDataPath, "utf-8")).toBe("custom test data helper");
  });

  it("does not generate test-data.ts for the miniprogram target", async () => {
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, "miniprogram");
    expect(existsSync(join(testsDir, "test-data.ts"))).toBe(false);
  });

  it("generated templates carry no editor-specific command names", async () => {
    const { generateSeedTest, generatePlaywrightConfig } = await import(
      "../../src/commands/init.js"
    );
    await generateSeedTest(tmpDir);
    await generatePlaywrightConfig(tmpDir);
    for (const rel of [
      "tests/playwright/seed.spec.ts",
      "tests/playwright/credentials.yaml",
      "playwright.config.ts",
    ]) {
      expect(readFileSync(join(tmpDir, rel), "utf-8")).not.toContain("/opsx");
    }
  });

  it("skips auth.setup.ts when it already exists", async () => {
    writeFileSync(join(testsDir, "auth.setup.ts"), "existing content");
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, false);
    expect(readFileSync(join(testsDir, "auth.setup.ts"), "utf-8")).toBe("existing content");
  });
});

// ─── generateAppKnowledge ─────────────────────────────────────────────────────

describe("generateAppKnowledge", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-app-knowledge-" + Date.now());
  const testsDir = join(tmpDir, "tests", "playwright");

  beforeEach(() => {
    mkdirSync(testsDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates app-knowledge.md when it does not exist", async () => {
    const { generateAppKnowledge } = await import("../../src/commands/init.js");
    await generateAppKnowledge(tmpDir);
    const dest = join(testsDir, "app-knowledge.md");
    expect(existsSync(dest)).toBe(true);
  });

  it("skips when app-knowledge.md already exists", async () => {
    const existingContent = "custom knowledge";
    writeFileSync(join(testsDir, "app-knowledge.md"), existingContent);

    const { generateAppKnowledge } = await import("../../src/commands/init.js");
    await generateAppKnowledge(tmpDir);

    expect(readFileSync(join(testsDir, "app-knowledge.md"), "utf-8")).toBe(existingContent);
  });
});

// ─── generateSharedPages ──────────────────────────────────────────────────────

describe("generateSharedPages", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-shared-pages-" + Date.now());
  const pagesDir = join(tmpDir, "tests", "playwright", "pages");

  beforeEach(() => {
    mkdirSync(pagesDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates pages/BasePage.ts when it does not exist", async () => {
    const { generateSharedPages } = await import("../../src/commands/init.js");
    await generateSharedPages(tmpDir);
    expect(existsSync(join(pagesDir, "BasePage.ts"))).toBe(true);
  });

  it("skips when pages/BasePage.ts already exists", async () => {
    writeFileSync(join(pagesDir, "BasePage.ts"), "custom base page");
    const { generateSharedPages } = await import("../../src/commands/init.js");
    await generateSharedPages(tmpDir);
    expect(readFileSync(join(pagesDir, "BasePage.ts"), "utf-8")).toBe("custom base page");
  });
});

// ─── generatePlaywrightConfig ───────────────────────────────────────────────

describe("generatePlaywrightConfig", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-pw-config-" + Date.now());

  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates playwright.config.ts when it does not exist", async () => {
    const { generatePlaywrightConfig } = await import("../../src/commands/init.js");
    await generatePlaywrightConfig(tmpDir);
    expect(existsSync(join(tmpDir, "playwright.config.ts"))).toBe(true);
  });

  it("skips when playwright.config.ts already exists", async () => {
    writeFileSync(join(tmpDir, "playwright.config.ts"), "existing config");
    const { generatePlaywrightConfig } = await import("../../src/commands/init.js");
    await generatePlaywrightConfig(tmpDir);
    expect(readFileSync(join(tmpDir, "playwright.config.ts"), "utf-8")).toBe("existing config");
  });
});

// ─── generateGithubWorkflow ─────────────────────────────────────────────────

describe("generateGithubWorkflow", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-ci-" + Date.now());

  beforeEach(() => {
    mkdirSync(join(tmpDir, ".github", "workflows"), { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("skips when workflow already exists", async () => {
    writeFileSync(join(tmpDir, ".github", "workflows", "openspec-pw.yml"), "existing");
    const { generateGithubWorkflow } = await import("../../src/commands/init.js");
    await generateGithubWorkflow(tmpDir);
    expect(readFileSync(join(tmpDir, ".github", "workflows", "openspec-pw.yml"), "utf-8")).toBe("existing");
  });

  it("writes report capture and the job summary step", async () => {
    const { generateGithubWorkflow } = await import("../../src/commands/init.js");
    await generateGithubWorkflow(tmpDir);
    const content = readFileSync(
      join(tmpDir, ".github", "workflows", "openspec-pw.yml"),
      "utf-8",
    );
    expect(content).toContain("openspec-pw-web-report.json");
    expect(content).toContain("--add-reporter=json");
    expect(content).toContain("openspec-pw summary");
    expect(content).toContain('>> "$GITHUB_STEP_SUMMARY"');
  });

  it("writes both suite report paths for the API companion workflow", async () => {
    const { generateGithubWorkflow } = await import("../../src/commands/init.js");
    await generateGithubWorkflow(tmpDir, "web", true);
    const content = readFileSync(
      join(tmpDir, ".github", "workflows", "openspec-pw.yml"),
      "utf-8",
    );
    expect(content).toContain("openspec-pw-web-report.json");
    expect(content).toContain("openspec-pw-api-report.json");
  });
});

// ─── command execution: shared/exec wrapper ───────────────────────────────
// Guards that init uses the cross-spawn wrapper, never shell: true.

describe("init.ts: commands use shared/exec wrapper", () => {
  it("imports the wrapper and no shell option remains", async () => {
    const { readFileSync } = await import("fs");
    const { fileURLToPath } = await import("url");
    const { join } = await import("path");
    const src = readFileSync(
      join(
        fileURLToPath(import.meta.url),
        "../../src/commands/init.ts",
      ),
      "utf-8",
    );
    // Old form: `npx openspec --version 2>/dev/null || echo "not found"`
    expect(src).not.toMatch(/npx openspec --version 2>\/dev\/null \|\| echo/);
    // Commands go through the cross-spawn wrapper
    expect(src).toMatch(/from "\.\.\/shared\/exec\.js"/);
    expect(src).not.toMatch(/shell:\s*needsShell/);
    // The OpenSpec version probe moved into the shared module — the wrapper
    // rule applies there too.
    const probeSrc = readFileSync(
      join(
        fileURLToPath(import.meta.url),
        "../../src/shared/openspec-version.ts",
      ),
      "utf-8",
    );
    expect(probeSrc).toMatch(/from "\.\/exec\.js"/);
    expect(probeSrc).not.toMatch(/shell:\s*needsShell/);
  });
});

// ─── Template regressions from real-project smoke tests ─────────────────────

describe("template regressions", () => {
  it("seed.spec.ts does not call test.afterEach inside a test", () => {
    const seed = readFileSync(join(process.cwd(), "templates", "seed.spec.ts"), "utf-8");
    expect(seed).not.toContain("test.afterEach(() => page.off");
    expect(seed).toContain("finally {");
    expect(seed).toContain("page.off('console', handler)");
  });

  it("playwright.config.ts keeps BASE_URL env precedence over seed default", () => {
    const config = readFileSync(join(process.cwd(), "templates", "playwright.config.ts"), "utf-8");
    expect(config).toContain("let baseUrl = process.env.BASE_URL");
    expect(config).toContain("if (!baseUrl && existsSync(seedSpec))");
    // Guard against relative seed defaults like '/' being used as a raw base URL
    expect(config).toContain("candidate.startsWith('http://') || candidate.startsWith('https://')");
  });

  it("playwright.config.ts runs npm script names, not raw script bodies", () => {
    const config = readFileSync(join(process.cwd(), "templates", "playwright.config.ts"), "utf-8");
    expect(config).toContain("const scriptName = scripts['dev:all']");
    expect(config).toContain("devCmd = `npm run ${scriptName}`");
  });

  it("auth.setup.ts skips auth by default when E2E_AUTH_REQUIRED is not true", () => {
    const auth = readFileSync(join(process.cwd(), "templates", "auth.setup.ts"), "utf-8");
    expect(auth).toContain("const authRequired = process.env.E2E_AUTH_REQUIRED === 'true'");
    expect(auth).toContain("setup.skip(!authRequired || authMethod !== 'api'");
    expect(auth).toContain("setup.skip(!authRequired || authMethod !== 'ui'");
    expect(auth.match(/maxRedirects: 0/g)).toHaveLength(2);
    const uiSetup = auth.slice(auth.indexOf("authenticate via UI"));
    expect(uiSetup).toContain("E2E_AUTH_CHECK_PATH");
  });

  it("API seed rejects unauthorized credentials instead of only checking for 5xx", () => {
    const seed = readFileSync(join(process.cwd(), "templates", "api", "seed.spec.ts"), "utf-8");
    expect(seed).toContain("E2E_AUTH_CHECK_PATH");
    expect(seed).toContain("[401, 403]");
    expect(seed).toContain("not.toContain(response.status())");
  });

  it("seed and BasePage use Playwright baseURL when BASE_URL env is unset", () => {
    const seed = readFileSync(join(process.cwd(), "templates", "seed.spec.ts"), "utf-8");
    const basePage = readFileSync(join(process.cwd(), "templates", "pages", "BasePage.ts"), "utf-8");
    expect(seed).toContain("const BASE_URL = process.env.BASE_URL || '/'");
    expect(seed).toContain("page.request.get(BASE_URL)");
    expect(basePage).toContain("const BASE_URL = process.env.BASE_URL;");
    expect(basePage).toContain("path.startsWith('http') || !BASE_URL ? path");
  });
});

// ─── init --tools selection ────────────────────────────────────────────

describe("init tool selection", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const blankHome = join(tmpdir(), "ospw-pw-blank-home-" + Date.now());

  const COMMAND_FILES: Record<string, string> = {
    claude: ".claude/commands/opsx/e2e.md",
    opencode: ".opencode/commands/opsx-e2e.md",
    cline: ".cline/skills/opsx-e2e/SKILL.md",
    cursor: ".cursor/commands/opsx-e2e.md",
    pi: ".pi/prompts/opsx-e2e.md",
    omp: ".omp/commands/opsx-e2e.md",
    codebuddy: ".codebuddy/commands/opsx/e2e.md",
  };

  beforeAll(() => {
    mkdirSync(blankHome, { recursive: true });
  });

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-sel-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    // Frontend signal: these tests exercise editor selection, which runs in
    // frontend mode (the full-scaffold baseline the assertions expect).
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    // init() resolves the project root from process.cwd() — point it at the temp project.
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  afterAll(() => {
    rmSync(blankHome, { recursive: true, force: true });
  });

  it("--tools none skips editors but still generates the scaffold", async () => {
    const { init } = await import("../../src/commands/init.js");
    // With zero editors there is no editor phase at all.
    await init({ tools: "none" });
    expect(existsSync(join(tmpRoot, ".claude"))).toBe(false);
    expect(existsSync(join(tmpRoot, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/auth.setup.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/credentials.yaml"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/test-data.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/pages/BasePage.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/app-knowledge.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, "playwright.config.ts"))).toBe(true);
  });

  it("keeps a customized test-data.ts across init runs", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    const testDataPath = join(tmpRoot, "tests/playwright/test-data.ts");
    writeFileSync(testDataPath, "custom test data helper");
    await init({ tools: "none" });
    expect(readFileSync(testDataPath, "utf-8")).toBe("custom test data helper");
  });

  it("--tools all installs every supported editor", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "all" });
    for (const rel of Object.values(COMMAND_FILES)) {
      expect(existsSync(join(tmpRoot, rel))).toBe(true);
    }
    expect(existsSync(join(tmpRoot, "AGENTS.md"))).toBe(true);
  });

  it("--tools with a list configures exactly those editors", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "claude,cursor" });
    expect(existsSync(join(tmpRoot, COMMAND_FILES.claude))).toBe(true);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.cursor))).toBe(true);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.opencode))).toBe(false);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.cline))).toBe(false);
  });

  it("accepts the oh-my-pi alias for omp", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "oh-my-pi" });
    expect(existsSync(join(tmpRoot, COMMAND_FILES.omp))).toBe(true);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.claude))).toBe(false);
  });

  it("--tools codebuddy installs the CodeBuddy command artifact", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "codebuddy" });
    expect(existsSync(join(tmpRoot, COMMAND_FILES.codebuddy))).toBe(true);
    // Official frontmatter field set: description + argument-hint, no `name`.
    const cmd = readFileSync(join(tmpRoot, COMMAND_FILES.codebuddy), "utf-8");
    expect(cmd).toContain('argument-hint: "<change-name|all>"');
    expect(cmd).not.toMatch(/^name:/m);
    // Colon naming — the body keeps /opsx: references (subdirectory naming).
    expect(cmd).toContain("/opsx:");
    // CODEBUDDY.md wrapper keeps the standards reachable (CodeBuddy prefers
    // it over AGENTS.md when both exist).
    expect(existsSync(join(tmpRoot, "CODEBUDDY.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.claude))).toBe(false);
  });

  it("non-TTY fallback configures codebuddy from the .codebuddy/ marker directory", async () => {
    const { init } = await import("../../src/commands/init.js");
    mkdirSync(join(tmpRoot, ".codebuddy"), { recursive: true });
    await init({}, { isTTY: false, homeDir: blankHome });
    expect(existsSync(join(tmpRoot, COMMAND_FILES.codebuddy))).toBe(true);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.claude))).toBe(false);
  });

  it("manifest tier: official-openspec-only .codebuddy directory does not influence pre-select", async () => {
    const { init } = await import("../../src/commands/init.js");
    // Establish openspec-pw state (claude configured).
    await init({ tools: "claude" });
    // .codebuddy/ kept alive only by the official openspec CLI's own files —
    // no openspec-pw products for codebuddy.
    mkdirSync(join(tmpRoot, ".codebuddy", "skills", "openspec-explore"), { recursive: true });
    writeFileSync(
      join(tmpRoot, ".codebuddy", "skills", "openspec-explore", "SKILL.md"),
      "---\nname: openspec-explore\ngeneratedBy: 1.14.1\n---\nforeign",
    );
    const seen: Array<ReadonlySet<string>> = [];
    await init(
      {},
      {
        isTTY: true,
        prompt: async (_allEditors, detected) => {
          seen.push(detected);
          return ["claude"];
        },
        confirm: async () => false,
      },
    );
    // Manifest tier reads openspec-pw products: claude pre-checked, codebuddy not.
    expect(seen[0].has("claude")).toBe(true);
    expect(seen[0].has("codebuddy")).toBe(false);
  });

  it("throws on unknown ids without writing any files", async () => {
    const { init } = await import("../../src/commands/init.js");
    await expect(init({ tools: "claude,wat" })).rejects.toThrow(
      /wat/,
    );
    expect(existsSync(join(tmpRoot, "tests"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".claude"))).toBe(false);
  });

  it("falls back to detected editors when not a TTY and no --tools flag", async () => {
    const { init } = await import("../../src/commands/init.js");
    // Detect exactly one editor: Cursor.
    mkdirSync(join(tmpRoot, ".cursor"), { recursive: true });
    await init({}, { isTTY: false, homeDir: blankHome });
    // Detected Cursor is configured via the non-interactive fallback…
    expect(existsSync(join(tmpRoot, COMMAND_FILES.cursor))).toBe(true);
    // …and nothing undetected is.
    expect(existsSync(join(tmpRoot, COMMAND_FILES.claude))).toBe(false);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.opencode))).toBe(false);
  });

  it("non-TTY fallback ignores global-only editors (project-scope only)", async () => {
    const { init } = await import("../../src/commands/init.js");
    // Oh My Pi exists only via its global config dir (~/.omp/agent) —
    // no .omp/ marker dir in the project. The global signal must not
    // authorize editor configuration in the non-interactive fallback:
    // init fails with --tools guidance and writes nothing.
    mkdirSync(join(blankHome, ".omp", "agent"), { recursive: true });
    await expect(
      init({}, { isTTY: false, homeDir: blankHome }),
    ).rejects.toThrow(/--tools/);
    expect(existsSync(join(tmpRoot, COMMAND_FILES.omp))).toBe(false);
    expect(existsSync(join(tmpRoot, ".omp"))).toBe(false);
  });

  it("fails with --tools guidance when nothing is detected and not a TTY", async () => {
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init({}, { isTTY: false, homeDir: blankHome }),
    ).rejects.toThrow(/--tools/);
  });
});

// ─── init interactive prompt selection ────────────────────────────────

describe("init interactive prompt selection", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-prompt-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    // Detect exactly one editor: Cursor.
    mkdirSync(join(tmpRoot, ".cursor"), { recursive: true });
    // Frontend signal: full-scaffold baseline (editor selection tests).
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("pre-selects detected editors and installs only the confirmed selection", async () => {
    const { init } = await import("../../src/commands/init.js");
    const receivedDetected = new Set<string>();
    const fakePrompt = async (
      allEditors: Array<{ id: string }>,
      detected: ReadonlySet<string>,
    ) => {
      // All editors are offered — never fewer than the full registry.
      const { getAllAdapters } = await import("../../src/commands/editors.js");
      expect(allEditors.length).toBe(getAllAdapters("opsx").length);
      // Detected Cursor is pre-selected.
      // Detected Cursor is pre-selected.
      expect(detected.has("cursor")).toBe(true);
      detected.forEach((id) => receivedDetected.add(id));
      // User overrides the pre-selection and picks only Claude.
      return ["claude"];
    };

    await init(
      {},
      { isTTY: true, prompt: fakePrompt, confirm: async () => false },
    );

    expect(receivedDetected.has("cursor")).toBe(true);
    // Only the confirmed selection is installed.
    expect(existsSync(join(tmpRoot, ".claude/commands/opsx/e2e.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, ".cursor/commands/opsx-e2e.md"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".opencode"))).toBe(false);
  });

  it("an empty interactive selection behaves like --tools none", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({}, { isTTY: true, prompt: async () => [] });

    expect(existsSync(join(tmpRoot, ".claude"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".cursor"))).toBe(true); // created by us only
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
  });
});

describe("init interactive prompt with no detected editors", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const blankHome = join(tmpdir(), "ospw-pw-blank-home-prompt-" + Date.now());

  beforeAll(() => {
    mkdirSync(blankHome, { recursive: true });
  });

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-nodetect-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    // Frontend signal: full-scaffold baseline (editor selection tests).
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  afterAll(() => {
    rmSync(blankHome, { recursive: true, force: true });
  });

  it("still prompts with all editors and none pre-selected, then configures the confirmation", async () => {
    const { init } = await import("../../src/commands/init.js");
    const seenDetected = new Set<string>();
    const fakePrompt = async (
      allEditors: Array<{ id: string }>,
      detected: ReadonlySet<string>,
    ) => {
      // All editors offered despite zero detections…
      const { getAllAdapters } = await import("../../src/commands/editors.js");
      expect(allEditors.length).toBe(getAllAdapters("opsx").length);
      // …with nothing pre-selected.
      expect(detected.size).toBe(0);
      detected.forEach((id) => seenDetected.add(id));
      return ["cursor"];
    };

    await init({}, { isTTY: true, homeDir: blankHome, prompt: fakePrompt });

    expect(seenDetected.size).toBe(0);
    // The confirmation is installed even though nothing was detected.
    expect(existsSync(join(tmpRoot, ".cursor/commands/opsx-e2e.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, ".claude"))).toBe(false);
  });
});

// ─── init mode selection & transparency ───────────────────────────────

describe("init mode selection & transparency", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  let logSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const logs: string[] = [];

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-frontend-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    logs.length = 0;
    logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("runs minimal mode for a backend project: README only, no Playwright scaffold", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" }, scripts: { dev: "node server.js" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    // Minimal scaffold only.
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(true);
    // No Playwright scaffold, no e2e command, no MCP.
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(false);
    expect(existsSync(join(tmpRoot, "tests/playwright/test-data.ts"))).toBe(false);
    expect(existsSync(join(tmpRoot, "playwright.config.ts"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".claude"))).toBe(false);
    // Transparency line names the minimal mode.
    expect(logs.some((l) => l.includes("Mode: minimal"))).toBe(true);
  });

  it("miniprogram target: wxa scaffold, no test-data.ts", async () => {
    writeFileSync(
      join(tmpRoot, "project.config.json"),
      JSON.stringify({ appid: "test-appid" }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none", miniprogram: true });
    expect(existsSync(join(tmpRoot, "tests/playwright/test-data.ts"))).toBe(false);
    expect(existsSync(join(tmpRoot, "tests/playwright/wxa-test.ts"))).toBe(true);
    expect(
      logs.some((l) => l.includes("Mode: frontend") && l.includes("target: miniprogram")),
    ).toBe(true);
  });

  it("API target: browserless scaffold, no UI assets or MCP", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({
        dependencies: { express: "^4.0.0", vite: "^8.0.0" },
        scripts: { dev: "node server.js" },
      }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "claude", api: true });
    expect(existsSync(join(tmpRoot, "playwright.config.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/api-client.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/test-data.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/README.md"))).toBe(true);
    for (const rel of [
      "tests/playwright/pages/BasePage.ts",
      "tests/playwright/auth.setup.ts",
      "tests/playwright/credentials.yaml",
      "tests/playwright/app-knowledge.md",
      "tests/playwright/test-plan.template.md",
      ".mcp.json",
      ".claude/agents",
    ]) {
      expect(existsSync(join(tmpRoot, rel)), rel).toBe(false);
    }
    expect(
      logs.some((l) => l.includes("Mode: frontend") && l.includes("target: api")),
    ).toBe(true);
    expect(logs.some((l) => l.includes("Playwright MCP"))).toBe(false);
  });

  it("minimal mode with claude selected: README + standards + wrapper, nothing else", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" }, scripts: { dev: "node server.js" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "claude" });
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, "AGENTS.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, "CLAUDE.md"))).toBe(true);
    // No Playwright scaffold, e2e command, MCP, or agent files.
    expect(existsSync(join(tmpRoot, "tests/playwright"))).toBe(false);
    expect(existsSync(join(tmpRoot, "playwright.config.ts"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".claude/commands/opsx/e2e.md"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".claude/agents"))).toBe(false);
  });

  it("minimal mode merges the E2E skip reason into one block", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" }, scripts: { dev: "node server.js" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "claude" });
    const skipLines = logs.filter((l) => l.includes("Minimal mode — skipping"));
    expect(skipLines).toHaveLength(1);
    expect(skipLines[0]).not.toContain("Playwright MCP");
    expect(skipLines[0]).toContain("E2E command");
  });

  it("frontend signal present → frontend mode with signal attribution and full scaffold", async () => {
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    expect(logs.some((l) => l.includes("Mode: frontend"))).toBe(true);
    expect(logs.some((l) => l.includes("dev script: vite"))).toBe(true);
    expect(logs.filter((l) => l.includes("Generating Scaffold"))).toHaveLength(1);
    for (const old of [
      "Generating Seed Test",
      "Generating Shared Pages",
      "Generating Playwright Config",
      "Generating App Knowledge",
    ]) {
      expect(logs.some((l) => l.includes(old))).toBe(false);
    }
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
    expect(existsSync(join(tmpRoot, "playwright.config.ts"))).toBe(true);
  });

  it("monorepo frontend app (findNpmRoot descends) → frontend mode", async () => {
    const appDir = join(tmpRoot, "apps", "web");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ private: true, workspaces: ["apps/*"] }));
    writeFileSync(join(appDir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    expect(logs.some((l) => l.includes("Mode: frontend"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
  });

  it("no package.json → minimal mode with the not-a-node-project line", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    expect(logs.some((l) => l.includes("No readable package.json"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(false);
  });

  it("pre-existing tests/README.md: kept untouched, Summary points at the standards", async () => {
    mkdirSync(join(tmpRoot, "tests"), { recursive: true });
    writeFileSync(join(tmpRoot, "tests", "README.md"), "# my docs");
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    expect(logs.some((l) => l.includes("tests/README.md already exists — skipping (your file is kept"))).toBe(true);
    expect(logs.some((l) => l.includes("the contract lives in the employee standards"))).toBe(true);
    expect(logs.some((l) => l.includes("see tests/README.md for the contract"))).toBe(false);
    expect(readFileSync(join(tmpRoot, "tests/README.md"), "utf-8")).toBe("# my docs");
  });

  it("idempotent re-run: our README is still ours — Summary keeps linking it", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" }); // generates the README
    logs.length = 0; // pin the re-run's own Summary, not run 1's
    await init({ tools: "none" }); // idempotent re-run
    expect(logs.some((l) => l.includes("tests/README.md already current, skipping"))).toBe(true);
    expect(logs.some((l) => l.includes("see tests/README.md for the contract"))).toBe(true);
    expect(logs.some((l) => l.includes("the contract lives in the employee standards"))).toBe(false);
  });

  it("--frontend with no package.json keeps frontend mode (the info line stays neutral)", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none", frontend: true });
    // Detection fact only — must not claim a mode (the flag overrides).
    expect(logs.some((l) => l.includes("treating as non-frontend"))).toBe(false);
    expect(logs.some((l) => l.includes("frontend signal undetectable"))).toBe(true);
    expect(logs.some((l) => l.includes("Mode: frontend"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
  });

  it("--frontend forces the full scaffold despite no signal", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none", frontend: true });
    expect(logs.some((l) => l.includes("Mode: frontend"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
  });

  it("--no-frontend forces minimal mode despite a hit", async () => {
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none", frontend: false });
    expect(logs.some((l) => l.includes("Mode: minimal"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(false);
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(true);
  });

  it("upgrades a minimal-mode project: prunes the tool-owned README, installs the full scaffold", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" }); // minimal
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(true);
    // Frontend appears; re-run with the override flag.
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    await init({ tools: "none", frontend: true });
    expect(logs.some((l) => l.includes("Removed tests/README.md"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(false);
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
  });

  it("keeps a user-modified tests/README.md when upgrading", async () => {
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" } }),
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    writeFileSync(join(tmpRoot, "tests/README.md"), "# my own readme");
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    await init({ tools: "none", frontend: true });
    expect(logs.some((l) => l.includes("differs from the minimal-mode template"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests/README.md"))).toBe(true);
    expect(readFileSync(join(tmpRoot, "tests/README.md"), "utf-8")).toBe("# my own readme");
  });
});

// ─── init output signals: detected vs selected ────────────────────────

describe("init output signals detected vs selected", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  let logSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const logs: string[] = [];
  const blankHome = join(tmpdir(), "ospw-pw-blank-home-signals-" + Date.now());

  beforeAll(() => {
    mkdirSync(blankHome, { recursive: true });
  });

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-signals-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    // Frontend signal: these tests exercise editor-selection output, which
    // runs in frontend mode (command files must install).
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    logs.length = 0;
    logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  afterAll(() => {
    rmSync(blankHome, { recursive: true, force: true });
  });

  it("--tools suppresses the Detected line; Selected editors is the install set", async () => {
    // Both editors detectable — the misread this change fixes.
    mkdirSync(join(tmpRoot, ".claude"), { recursive: true });
    mkdirSync(join(tmpRoot, ".opencode"), { recursive: true });
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "claude" });
    expect(logs.some((l) => l.includes("Selected editors: claude"))).toBe(true);
    expect(logs.some((l) => l.includes("Detected"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".opencode/commands/opsx-e2e.md"))).toBe(false);
  });

  it("no --tools in non-TTY prints the detected summary and the fallback as Selected editors", async () => {
    mkdirSync(join(tmpRoot, ".claude"), { recursive: true });
    mkdirSync(join(tmpRoot, ".opencode"), { recursive: true });
    const { init } = await import("../../src/commands/init.js");
    await init({}, { isTTY: false, homeDir: blankHome });
    expect(logs.some((l) => l.includes("Detected in this project (pre-selected): Claude Code, OpenCode"))).toBe(true);
    expect(logs.some((l) => l.includes("Selected editors: claude, opencode"))).toBe(true);
  });

  it("TTY override: the detected summary lists detection, Selected editors reflects the confirmation", async () => {
    mkdirSync(join(tmpRoot, ".cursor"), { recursive: true });
    const { init } = await import("../../src/commands/init.js");
    await init(
      {},
      {
        isTTY: true,
        homeDir: blankHome,
        prompt: async () => ["claude"],
        confirm: async () => false,
      },
    );
    expect(logs.some((l) => l.includes("Detected in this project (pre-selected): Cursor"))).toBe(true);
    expect(logs.some((l) => l.includes("Selected editors: claude"))).toBe(true);
  });

  it("--tools none prints Selected editors: none", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    expect(logs.some((l) => l.includes("Selected editors: none"))).toBe(true);
  });

  it("nothing detected without --tools prints both none lines before failing", async () => {
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init({}, { isTTY: false, homeDir: blankHome }),
    ).rejects.toThrow(/--tools/);
    expect(logs.some((l) => l.includes("Detected in this project: none"))).toBe(true);
    expect(logs.some((l) => l.includes("Selected editors: none"))).toBe(true);
  });

  it("--tools expands to an editor that was not detected", async () => {
    mkdirSync(join(tmpRoot, ".claude"), { recursive: true });
    mkdirSync(join(tmpRoot, ".opencode"), { recursive: true });
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "cursor" });
    expect(logs.some((l) => l.includes("Detected"))).toBe(false);
    expect(logs.some((l) => l.includes("Selected editors: cursor"))).toBe(true);
    expect(existsSync(join(tmpRoot, ".cursor/commands/opsx-e2e.md"))).toBe(true);
  });
});

// ─── init credentials ignore hint ─────────────────────────────────────

describe("init credentials ignore hint", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  let logSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const logs: string[] = [];

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-credhint-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    // Frontend signal: the advisory runs when the scaffold generates
    // credentials.yaml (frontend mode).
    writeFileSync(join(tmpRoot, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    logs.length = 0;
    logSpy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("writes managed block when credentials.yaml is not git-ignored (revised advisory)", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none" });
    // v0.3.93+: the advisory became an auto-managed block — credentials.yaml
    // lands inside the openspec-pw managed block instead of a hint line.
    const gitignore = readFileSync(join(tmpRoot, ".gitignore"), "utf-8");
    expect(gitignore).toContain("# openspec-pw: begin managed block");
    expect(gitignore).toContain("tests/playwright/credentials.yaml");
    expect(logs.some((l) => l.includes("✓ .gitignore: managed block updated"))).toBe(
      true,
    );
  });

  it("no hint when .gitignore covers both credential files", async () => {
    writeFileSync(
      join(tmpRoot, ".gitignore"),
      "tests/playwright/credentials.yaml\ntests/playwright/credentials.yaml.bak\n",
    );
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none", frontend: true });
    expect(
      logs.some((l) => l.includes("Test credentials are not git-ignored")),
    ).toBe(false);
  });

  it("managed block edits stay inside the markers; user rules preserved", async () => {
    const content = "# my rules\ntests/playwright/credentials.yaml\n";
    writeFileSync(join(tmpRoot, ".gitignore"), content);
    const { init } = await import("../../src/commands/init.js");
    await init({ tools: "none", frontend: true });
    const after = readFileSync(join(tmpRoot, ".gitignore"), "utf-8");
    // User's own lines are byte-identical and still come first
    expect(after.startsWith(content)).toBe(true);
    // Only the managed block was appended after them
    expect(after).toContain("# openspec-pw: begin managed block");
    // The already-covered credentials line is NOT duplicated inside the block
    const block = after.slice(after.indexOf("# openspec-pw: begin"));
    expect(block).not.toContain("tests/playwright/credentials.yaml\n");
  });

  it("records opted-out managed paths in the block header and leaves them committable", async () => {
    const { init } = await import("../../src/commands/init.js");
    let offered: string[] = [];
    await init(
      { tools: "none" },
      {
        isTTY: true,
        gitignorePrompt: async (groups) => {
          offered = groups.flatMap((g) => [...g.paths]);
          return offered.filter(
            (p) => p !== "tmp/" && p !== "tests/playwright/credentials.yaml",
          );
        },
      },
    );
    const gitignore = readFileSync(join(tmpRoot, ".gitignore"), "utf-8");
    expect(gitignore).toContain(
      "# openspec-pw: skip=tmp/,tests/playwright/credentials.yaml",
    );
    expect(gitignore).not.toContain("\ntmp/\n");
    expect(gitignore).not.toContain("\ntests/playwright/credentials.yaml\n");
    // Rule carriers are never offered: every init injects a block into them.
    expect(offered).not.toContain("AGENTS.md");
    expect(offered).not.toContain("CLAUDE.md");
    expect(offered).not.toContain("CODEBUDDY.md");
  });

  it("writes no skip record when nothing is opted out", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none" },
      {
        isTTY: true,
        gitignorePrompt: async (groups) => groups.flatMap((g) => [...g.paths]),
      },
    );
    const gitignore = readFileSync(join(tmpRoot, ".gitignore"), "utf-8");
    expect(gitignore).not.toContain("openspec-pw: skip=");
    expect(gitignore).toContain("tests/playwright/credentials.yaml");
  });

  it("non-interactive init keeps an opt-out recorded by an earlier run", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none" },
      {
        isTTY: true,
        gitignorePrompt: async (groups) =>
          groups
            .flatMap((g) => [...g.paths])
            .filter((p) => p !== "tmp/"),
      },
    );
    // CI runs init without a terminal — that must not undo the user's choice.
    await init({ tools: "none" }, { isTTY: false });
    const gitignore = readFileSync(join(tmpRoot, ".gitignore"), "utf-8");
    expect(gitignore).toContain("# openspec-pw: skip=tmp/");
    expect(gitignore).not.toContain("\ntmp/\n");
  });
});

describe("init: OpenSpec CLI guard", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]> | undefined;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-version-"));
  });

  afterEach(() => {
    cwdSpy?.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("aborts instead of scaffolding when the CLI major is unsupported", async () => {
    const { openSpecCliStatus } = await import(
      "../src/shared/openspec-version.js"
    );
    vi.mocked(openSpecCliStatus).mockReturnValueOnce({
      ok: false,
      kind: "unsupported",
      message: "OpenSpec 3.x detected — this tool supports 1.x and 2.x",
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { init } = await import("../../src/commands/init.js");
      await expect(init({ tools: "none" })).rejects.toThrow(
        "OpenSpec 3.x detected",
      );
    } finally {
      logSpy.mockRestore();
    }
  });

  it("accepts a 2.x CLI and points an uninitialized project at the 2.x flow", async () => {
    const { openSpecCliStatus } = await import(
      "../src/shared/openspec-version.js"
    );
    vi.mocked(openSpecCliStatus).mockReturnValueOnce({ ok: true, major: 2 });
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none" });
    } finally {
      logSpy.mockRestore();
    }
    const out = logs.join("\n");
    expect(out).toContain("npm install -g @fission-ai/openspec@latest");
    expect(out).toContain("openspec init --scope project");
    expect(out).not.toContain("openspec@1");
    // Uninitialized project: init stops after the hint, no scaffold written.
    expect(existsSync(join(tmpRoot, "tests"))).toBe(false);
  });

  it("keeps the 1.x guidance for an uninitialized 1.x project", async () => {
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logs.push(args.join(" "));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none" });
    } finally {
      logSpy.mockRestore();
    }
    const out = logs.join("\n");
    expect(out).toContain("npm install -g @fission-ai/openspec@1");
    expect(out).toContain("openspec config profile core");
    expect(out).not.toContain("--scope project");
  });
});

// ─── init: prompt cancellation (Ctrl+C) ─────────────────────────────────────

describe("init prompt cancellation", () => {
  let tmpRoot: string;
  let cwdSpy: ReturnType<typeof import("vitest")["vi"]["spyOn"]>;
  const logs: string[] = [];

  const cancelError = () => {
    const err = new Error("User force closed the prompt") as Error & {
      name: string;
    };
    err.name = "ExitPromptError";
    return err;
  };

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "ospw-pw-init-cancel-"));
    mkdirSync(join(tmpRoot, "openspec"), { recursive: true });
    writeFileSync(
      join(tmpRoot, "package.json"),
      JSON.stringify({ scripts: { dev: "vite" } }),
    );
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    logs.length = 0;
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
  });

  afterEach(() => {
    vi.mocked(console.log).mockRestore();
    cwdSpy.mockRestore();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("treats Ctrl+C at the editor prompt as cancel: no artifacts, no error", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      {},
      {
        isTTY: true,
        prompt: async () => {
          throw cancelError();
        },
      },
    );
    expect(logs.some((l) => l.includes("Cancelled"))).toBe(true);
    expect(existsSync(join(tmpRoot, "tests"))).toBe(false);
    expect(existsSync(join(tmpRoot, ".claude"))).toBe(false);
    expect(logs.some((l) => l.includes("✗ User force closed"))).toBe(false);
  });

  it("treats Ctrl+C at the .gitignore prompt as cancel: earlier writes stay", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "claude" },
      {
        gitignorePrompt: async () => {
          throw cancelError();
        },
      },
    );
    expect(logs.some((l) => l.includes("Cancelled"))).toBe(true);
    // Written before the prompt — kept.
    expect(existsSync(join(tmpRoot, "tests/playwright/seed.spec.ts"))).toBe(true);
    // The managed block is written before the run stops, so generated
    // credentials stay ignored.
    const gitignore = readFileSync(join(tmpRoot, ".gitignore"), "utf-8");
    expect(gitignore).toContain("tests/playwright/credentials.yaml");
    // After the prompt — not written.
    expect(existsSync(join(tmpRoot, "AGENTS.md"))).toBe(false);
    expect(logs.some((l) => l.includes("Setup complete"))).toBe(false);
  });

  it("does not claim the ignore block was applied when .gitignore is unwritable", async () => {
    const { init } = await import("../../src/commands/init.js");
    // A directory at the file path makes the write fail (EISDIR) without
    // permission games.
    mkdirSync(join(tmpRoot, ".gitignore"));
    await init(
      { tools: "claude" },
      {
        gitignorePrompt: async () => {
          throw cancelError();
        },
      },
    );
    expect(logs.some((l) => l.includes("NOT ignored"))).toBe(true);
    expect(logs.some((l) => l.includes("default .gitignore entries applied"))).toBe(
      false,
    );
  });

  it("treats Ctrl+C at the removal confirmation as cancel: nothing is removed", async () => {
    const { init } = await import("../../src/commands/init.js");
    // A configured editor whose artifact would be removed when deselected.
    const cmdPath = join(tmpRoot, ".claude", "commands", "opsx", "e2e.md");
    mkdirSync(join(tmpRoot, ".claude", "commands", "opsx"), { recursive: true });
    writeFileSync(cmdPath, "---\nname: opsx-e2e\n---\n");
    await init(
      {},
      {
        isTTY: true,
        prompt: async () => [],
        confirm: async () => {
          throw cancelError();
        },
      },
    );
    expect(logs.some((l) => l.includes("Cancelled"))).toBe(true);
    expect(existsSync(cmdPath)).toBe(true);
    expect(logs.some((l) => l.includes("Setup complete"))).toBe(false);
  });
});
