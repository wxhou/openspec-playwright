import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import type { TargetChoice } from "../../src/commands/init-target-prompt.js";

vi.mock("../../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

describe("init target menu", () => {
  const dir = join(tmpdir(), "openspec-pw-target-menu-" + Date.now());
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mkdirSync(join(dir, "openspec"), { recursive: true });
    mkdirSync(join(dir, "home"), { recursive: true });
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  async function run(choice: TargetChoice | null, withPrompt = true) {
    const { init } = await import("../../src/commands/init.js");
    const seen: TargetChoice[] = [];
    await init(
      { tools: "none" },
      {
        homeDir: join(dir, "home"),
        // Other prompts stay off; the injected targetPrompt is the test seam
        // and is the only interactive step this test exercises.
        isTTY: false,
        stdinIsTTY: false,
        targetPrompt: withPrompt
          ? async (_choices, preset) => {
              seen.push(preset);
              return choice;
            }
          : undefined,
      },
    );
    return seen;
  }

  it("selecting Web builds the full browser scaffold over a signal-less project", async () => {
    const seen = await run("web");
    expect(seen).toEqual(["minimal"]);
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "seed.spec.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "pages", "BasePage.ts"))).toBe(
      true,
    );
  });

  it("selecting API builds the browserless scaffold only", async () => {
    await run("api");
    expect(existsSync(join(dir, "tests", "playwright", "api-client.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "pages", "BasePage.ts"))).toBe(
      false,
    );
    expect(readFileSync(join(dir, "playwright.config.ts"), "utf-8")).not.toContain(
      "chromium",
    );
  });

  it("selecting Web + API builds both suites", async () => {
    await run("web-api");
    expect(existsSync(join(dir, "tests", "playwright", "seed.spec.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "api-client.ts"))).toBe(false);
    expect(existsSync(join(dir, "tests", "api", "api-client.ts"))).toBe(true);
    const companionConfig = readFileSync(
      join(dir, "playwright.api.config.ts"),
      "utf-8",
    );
    expect(companionConfig).toContain("openspec-pw:api-suite");
    expect(companionConfig).toContain("testDir: 'tests/api'");
    expect(companionConfig).toContain("E2E_API_PORT");
    expect(companionConfig).toContain("reuseExistingServer: false");
  });

  it("--with-api forces the Web + companion scaffold without a frontend signal", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none", withApi: true },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "seed.spec.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "README.md"))).toBe(false);
    const client = readFileSync(join(dir, "tests", "api", "api-client.ts"), "utf-8");
    expect(client).toContain("openspec-pw:api-suite");
    expect(client).not.toContain("openspec-pw:target=api");
    expect(client).not.toContain("process.env.BASE_URL");
    const seed = readFileSync(join(dir, "tests", "api", "seed.spec.ts"), "utf-8");
    expect(seed).toContain("Missing API origin");
    const readme = readFileSync(join(dir, "tests", "api", "README.md"), "utf-8");
    expect(readme).toContain("E2E_API_BASE_URL");
    expect(readme).toContain("E2E_API_SERVER_COMMAND");
    expect(readme).toContain("E2E_API_PORT");
    expect(readme).toContain("npx playwright test --config playwright.api.config.ts");
  });

  it("--with-api forces the Web target over a strong mini-program signal", async () => {
    writeFileSync(join(dir, "project.config.json"), "{}");
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none", withApi: true },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "seed.spec.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "wxa-test.ts"))).toBe(false);
    expect(existsSync(join(dir, "tests", "api", "api-client.ts"))).toBe(true);
  });

  it("--with-api refuses an existing Web project before editor writes", async () => {
    await run("web");
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init(
        { tools: "claude", withApi: true },
        { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
      ),
    ).rejects.toThrow(/openspec-pw add api/);
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(dir, "tests", "api"))).toBe(false);
  });

  it("--with-api refuses an API-only project", async () => {
    await run("api");
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init(
        { tools: "none", withApi: true },
        { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
      ),
    ).rejects.toThrow(/API-only/);
    expect(existsSync(join(dir, "tests", "api"))).toBe(false);
  });

  it("--with-api refuses an orphaned companion before editor writes", async () => {
    mkdirSync(join(dir, "tests", "api"), { recursive: true });
    writeFileSync(
      join(dir, "tests", "api", "api-client.ts"),
      "// openspec-pw:api-suite\nexport {};",
    );
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init(
        { tools: "none", withApi: true },
        { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
      ),
    ).rejects.toThrow(/Invalid project shape/);
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(false);
  });

  it("--with-api is a zero-write no-op on an existing companion", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none", withApi: true },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    const readme = join(dir, "tests", "api", "README.md");
    writeFileSync(readme, "# user edit\n");
    await init(
      { tools: "none", withApi: true },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    expect(readFileSync(readme, "utf-8")).toBe("# user edit\n");
  });

  it("selecting the mini-program target builds the wxa-runner scaffold", async () => {
    await run("miniprogram");
    expect(existsSync(join(dir, "tests", "playwright", "wxa-test.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "wxa.setup.ts"))).toBe(true);
    expect(existsSync(join(dir, "tests", "playwright", "pages", "BasePage.ts"))).toBe(
      true,
    );
  });

  it("--api --ci generates a browserless workflow with the API token", async () => {
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none", api: true, ci: true },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    const workflow = readFileSync(
      join(dir, ".github", "workflows", "openspec-pw.yml"),
      "utf-8",
    );
    expect(workflow).not.toContain("npx playwright install");
    expect(workflow).toContain("E2E_API_TOKEN");
  });

  it("honors --no-frontend in an existing API project", async () => {
    await run("api");
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none", frontend: false },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    expect(existsSync(join(dir, "tests", "README.md"))).toBe(true);
  });

  it("generates the API variant when --auto-pipeline runs on an API project", async () => {
    await run("api");
    const { init } = await import("../../src/commands/init.js");
    await init(
      { tools: "none", autoPipeline: true },
      { homeDir: join(dir, "home"), isTTY: false, stdinIsTTY: false },
    );
    const workflow = readFileSync(
      join(dir, ".github", "workflows", "openspec-auto.yml"),
      "utf-8",
    );
    expect(workflow).not.toContain("npx playwright install");
    expect(workflow).toContain("E2E_SERVER_COMMAND");
    expect(workflow.match(/E2E_API_TOKEN:/g)).toHaveLength(2);
  });

  it("selecting the general option keeps a signal-hit project in minimal mode", async () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ devDependencies: { vite: "^5.0.0" } }),
    );
    const seen = await run("minimal");
    expect(seen).toEqual(["web"]);
    expect(existsSync(join(dir, "tests", "README.md"))).toBe(true);
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(false);
  });

  it("does not prompt without a TTY and keeps the detected minimal default", async () => {
    const seen = await run(null, false);
    expect(seen).toEqual([]);
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(false);
  });
});
