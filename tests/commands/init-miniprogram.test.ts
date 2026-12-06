import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "url";
import { syncRunner } from "../../src/commands/miniprogram-runner.js";

// The OpenSpec CLI version comes from the machine — pin it so the suite does
// not depend on which CLI is installed.
vi.mock("../../src/shared/openspec-version.js", () => ({
  OPENSPEC_LATEST_MAJOR: 2,
  openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })),
}));

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const tmpDir = join(tmpdir(), "openspec-pw-miniprogram-init-" + Date.now());
const testsDir = join(tmpDir, "tests", "playwright");

function writeNativeProject() {
  writeFileSync(join(tmpDir, "project.config.json"), "{}");
  writeFileSync(
    join(tmpDir, "app.json"),
    JSON.stringify({
      entryPagePath: "pages/home/index",
      pages: ["pages/index/index", "pages/home/index"],
      subPackages: [{ root: "pkg", pages: ["detail/detail"] }],
    }),
  );
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(abs));
    else files.push(abs);
  }
  return files;
}

describe("mini-program scaffold generation", () => {
  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates the fixture scaffold without web auth assets", async () => {
    writeNativeProject();
    const {
      generateSeedTest,
      generateSharedPages,
      generatePlaywrightConfig,
      generateAppKnowledge,
      generateTestPlanTemplate,
    } = await import("../../src/commands/init.js");

    await generateSeedTest(tmpDir, "miniprogram");
    await generateSharedPages(tmpDir, "miniprogram");
    await generatePlaywrightConfig(tmpDir, "miniprogram");
    await generateAppKnowledge(tmpDir, "miniprogram");
    await generateTestPlanTemplate(tmpDir, "miniprogram");

    const seed = readFileSync(join(testsDir, "seed.spec.ts"), "utf-8");
    expect(seed).toContain("pages/home/index");
    expect(seed).not.toContain("__HOME_PAGE__");
    expect(seed).not.toContain("__SKIP_LINE__");

    const config = readFileSync(join(tmpDir, "playwright.config.ts"), "utf-8");
    expect(config).toContain("wxaProject: '.'");
    expect(config).toContain("channel: 'chrome'");
    expect(config).not.toContain("webServer:");

    expect(existsSync(join(testsDir, "wxa-test.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "wxa.setup.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "README.md"))).toBe(true);
    expect(existsSync(join(testsDir, "auth.setup.ts"))).toBe(false);
    expect(existsSync(join(testsDir, "credentials.yaml"))).toBe(false);

    const basePage = readFileSync(join(testsDir, "pages", "BasePage.ts"), "utf-8");
    expect(basePage).toContain("miniProgram.current");
    expect(basePage).not.toContain("goto(");

    const knowledge = readFileSync(join(testsDir, "app-knowledge.md"), "utf-8");
    expect(knowledge).toContain("## Pages");
    const plan = readFileSync(join(testsDir, "test-plan.template.md"), "utf-8");
    expect(plan).toContain("**Page**:");
  });

  it("skips existing scaffold files instead of overwriting them", async () => {
    writeNativeProject();
    mkdirSync(testsDir, { recursive: true });
    const seed = join(testsDir, "seed.spec.ts");
    const wrapper = join(testsDir, "wxa-test.ts");
    writeFileSync(seed, "// my seed\n");
    writeFileSync(wrapper, "// my wrapper\n");

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { generateMiniProgramScaffold } = await import("../../src/commands/miniprogram.js");
      await generateMiniProgramScaffold(tmpDir, testsDir);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(seed, "utf-8")).toBe("// my seed\n");
    expect(readFileSync(wrapper, "utf-8")).toBe("// my wrapper\n");
    expect(logs.join("\n")).toContain("seed.spec.ts already exists, skipping");
  });

  it("skips the seed with a reason when the page manifest is unreadable", async () => {
    writeFileSync(join(tmpDir, "project.config.json"), "{}");
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, "miniprogram");

    const seed = readFileSync(join(testsDir, "seed.spec.ts"), "utf-8");
    expect(seed).toContain("test.skip(true,");
    expect(seed).toContain("no readable page manifest");
  });

  it("reads uni-app pages.json for the home page", async () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ scripts: { dev: "uni" }, devDependencies: { "@dcloudio/uni-app": "^3.0.0" } }),
    );
    writeFileSync(
      join(tmpDir, "pages.json"),
      JSON.stringify({ pages: [{ path: "pages/uni/home" }] }),
    );
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, "miniprogram");
    expect(readFileSync(join(testsDir, "seed.spec.ts"), "utf-8")).toContain("pages/uni/home");
  });

  it("reads Taro app.config.ts when no compiled app.json exists", async () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ scripts: { dev: "taro" }, dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    mkdirSync(join(tmpDir, "src"), { recursive: true });
    writeFileSync(
      join(tmpDir, "src", "app.config.ts"),
      "export default { pages: ['pages/taro/index'] };",
    );
    const { generateSeedTest } = await import("../../src/commands/init.js");
    await generateSeedTest(tmpDir, "miniprogram");
    expect(readFileSync(join(testsDir, "seed.spec.ts"), "utf-8")).toContain("pages/taro/index");
  });
});

describe("update mini-program templates", () => {
  beforeEach(() => {
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(tmpDir, "project.config.json"), "{}");
    // The mini target marker: the generated config carries wxaProject.
    writeFileSync(
      join(tmpDir, "playwright.config.ts"),
      "export default { use: { wxaProject: '.' } };\n",
    );
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("syncs the mini-program BasePage and regenerates a missing wrapper", async () => {
    const { syncProjectTemplates } = await import("../../src/commands/update.js");
    syncProjectTemplates(ROOT, tmpDir);

    const basePage = readFileSync(join(testsDir, "pages", "BasePage.ts"), "utf-8");
    expect(basePage).toContain("miniProgram.current");
    expect(basePage).not.toContain("this.page.getByRole");

    const wrapper = readFileSync(join(testsDir, "wxa-test.ts"), "utf-8");
    expect(wrapper).toContain("./runner/playwright.cjs");

    expect(existsSync(join(testsDir, "credentials.yaml"))).toBe(false);
  });

  it("keeps a user-modified wrapper (the fixture import lives there) and hints", async () => {
    const edited = "export { test, expect } from '@open-wxa/wxa-runner-playwright';\n";
    writeFileSync(join(testsDir, "wxa-test.ts"), edited);
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { syncProjectTemplates } = await import("../../src/commands/update.js");
      syncProjectTemplates(ROOT, tmpDir);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(join(testsDir, "wxa-test.ts"), "utf-8")).toBe(edited);
    expect(logs.some((l) => l.includes("wxa-test.ts differs from the bundled template"))).toBe(true);
  });

  it("refreshes a runner file that is still at the recorded manifest hash", async () => {
    syncRunner(testsDir, tmpDir);
    const runner = join(testsDir, "runner");
    const stale = Buffer.from("// older build output\n");
    writeFileSync(join(runner, "playwright.cjs"), stale);
    const manifestPath = join(runner, "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["playwright.cjs"] = createHash("sha256").update(stale).digest("hex");
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const { syncProjectTemplates } = await import("../../src/commands/update.js");
    syncProjectTemplates(ROOT, tmpDir);

    expect(readFileSync(join(runner, "playwright.cjs"), "utf-8")).not.toBe(stale.toString());
  });

  it("keeps a user-modified runner file", async () => {
    syncRunner(testsDir, tmpDir);
    const target = join(testsDir, "runner", "setup.cjs");
    writeFileSync(target, "// mine\n");
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { syncProjectTemplates } = await import("../../src/commands/update.js");
      syncProjectTemplates(ROOT, tmpDir);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(target, "utf-8")).toBe("// mine\n");
    expect(logs.join("\n")).toContain("modified file(s) kept: setup.cjs");
  });

  it("warns about files that still import the retired runner packages", async () => {
    writeFileSync(
      join(testsDir, "wxa.setup.ts"),
      "import { defineSetup } from '@open-wxa/wxa-runner-core/setup';\n",
    );
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { syncProjectTemplates } = await import("../../src/commands/update.js");
      syncProjectTemplates(ROOT, tmpDir);
    } finally {
      spy.mockRestore();
    }
    const output = logs.join("\n");
    expect(output).toContain(
      "tests/playwright/wxa.setup.ts still imports @open-wxa/wxa-runner-*",
    );
    expect(output).toContain("import test/expect from ./runner/playwright.cjs");
    expect(output).toContain("defineSetup from ./runner/setup.cjs");
    expect(output).not.toContain("see tests/playwright/README.md");
  });

  it("suggests a runner path relative to each legacy-importing file", async () => {
    const { legacyRunnerImports } = await import(
      "../../src/commands/miniprogram-runner.js"
    );
    writeFileSync(
      join(tmpDir, "playwright.config.ts"),
      "import type { WxaOptions } from '@open-wxa/wxa-runner-playwright';\n",
    );
    mkdirSync(join(testsDir, "pages"), { recursive: true });
    writeFileSync(
      join(testsDir, "pages", "BasePage.ts"),
      "import type { MiniProgram } from '@open-wxa/wxa-runner-playwright';\n",
    );

    expect(legacyRunnerImports(testsDir, tmpDir)).toEqual([
      { file: "playwright.config.ts", runnerSpecifier: "./tests/playwright/runner" },
      { file: "tests/playwright/pages/BasePage.ts", runnerSpecifier: "../runner" },
    ]);
  });
});

describe("mini-program CI generation", () => {
  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:mp-weixin": "uni build -p mp-weixin" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("renders the GitHub workflow with Chrome and the build step", async () => {
    const { generateGithubWorkflow } = await import("../../src/commands/init.js");
    await generateGithubWorkflow(tmpDir, "miniprogram");
    const content = readFileSync(
      join(tmpDir, ".github", "workflows", "openspec-pw.yml"),
      "utf-8",
    );
    expect(content).toContain("npx playwright install --with-deps chrome");
    expect(content).toContain("npm run build:mp-weixin");
    expect(content.indexOf("npm run build:mp-weixin")).toBeLessThan(
      content.indexOf("npx playwright test"),
    );
  });

  it("inserts the build step into both auto-pipeline jobs", async () => {
    const { generateAutoPipeline } = await import("../../src/commands/pipeline.js");
    generateAutoPipeline(tmpDir, "miniprogram");
    const content = readFileSync(
      join(tmpDir, ".github", "workflows", "openspec-auto.yml"),
      "utf-8",
    );
    expect(content.match(/npm run build:mp-weixin/g)).toHaveLength(2);
  });

  it("keeps the web workflow byte-identical", async () => {
    const { generateGithubWorkflow } = await import("../../src/commands/init.js");
    await generateGithubWorkflow(tmpDir, "web");
    const generated = readFileSync(
      join(tmpDir, ".github", "workflows", "openspec-pw.yml"),
      "utf-8",
    );
    const bundled = readFileSync(join(ROOT, "templates", "github-workflow.yml"), "utf-8");
    expect(generated).toBe(bundled);
  });

  it("does not ask a native project to build", async () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ private: true }));
    writeFileSync(join(tmpDir, "app.json"), JSON.stringify({ pages: ["pages/index/index"] }));
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { generateGithubWorkflow } = await import("../../src/commands/init.js");
      await generateGithubWorkflow(tmpDir, "miniprogram");
    } finally {
      spy.mockRestore();
    }
    const content = readFileSync(
      join(tmpDir, ".github", "workflows", "openspec-pw.yml"),
      "utf-8",
    );
    expect(content).not.toContain("npm run");
    expect(logs.join("\n")).toContain("no build step needed");
  });
});

describe("init summary for the mini-program target", () => {
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
    mkdirSync(join(tmpDir, "openspec"), { recursive: true });
    writeNativeProject();
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpDir);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("prints fixture dependencies instead of web auth steps", async () => {
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none", miniprogram: true, mcp: false }, { isTTY: false });
    } finally {
      logSpy.mockRestore();
    }
    const output = logs.join("\n");
    expect(output).toContain("target: miniprogram");
    expect(output).not.toContain("Mini-program target is deprecated");
    expect(output).toContain("chokidar@^3 express@^4 esbuild less sass ws");
    expect(output).toContain("@open-wxa/wxa-baselib miniprogram-compiler");
    expect(output).toContain("tests/playwright/runner/ is already in the project");
    expect(output).not.toContain("@open-wxa/wxa-runner");
    expect(output).toContain("wxa.setup.ts");
    expect(output).not.toContain("Customize tests/playwright/credentials.yaml");
    expect(output).not.toContain("export E2E_USERNAME");
    expect(output).not.toContain("npx playwright test --project=setup");
  });

  it("does not warn when the mini-program target is auto-detected", async () => {
    writeNativeProject();
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none", mcp: false }, { isTTY: false });
    } finally {
      logSpy.mockRestore();
    }
    expect(logs.join("\n")).not.toContain("Mini-program target is deprecated");
  });

  it("stays silent in minimal mode, which writes no mini scaffold", async () => {
    writeNativeProject();
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init(
        { tools: "none", frontend: false, mcp: false },
        { isTTY: false },
      );
    } finally {
      logSpy.mockRestore();
    }
    expect(logs.join("\n")).not.toContain("Mini-program target is deprecated");
  });

  it("hints at the bundled config when a mini config already exists", async () => {
    writeFileSync(
      join(tmpDir, "playwright.config.ts"),
      "export default { use: { wxaProject: '.' } };\n",
    );
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none", miniprogram: true, mcp: false }, { isTTY: false });
    } finally {
      logSpy.mockRestore();
    }
    expect(logs.join("\n")).toContain(
      "Compare with templates/miniprogram/playwright.config.ts",
    );
  });

  it("does not ask a native project to build the output", async () => {
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none", miniprogram: true, mcp: false }, { isTTY: false });
    } finally {
      logSpy.mockRestore();
    }
    const output = logs.join("\n");
    expect(output).toContain("No build step needed");
    expect(output).not.toContain("Build the mini program output");
  });
});

describe("bundled mini-program runner copy", () => {
  beforeEach(() => {
    mkdirSync(testsDir, { recursive: true });
    writeNativeProject();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("writes every bundled file on the first sync", async () => {
    const { readBundledManifest, runnerDir, syncRunner } = await import(
      "../../src/commands/miniprogram-runner.js"
    );
    const bundled = readBundledManifest();
    const result = syncRunner(testsDir, tmpDir);

    const runner = runnerDir(testsDir);
    expect(result.written.sort()).toEqual(Object.keys(bundled.files).sort());
    for (const rel of Object.keys(bundled.files)) {
      expect(existsSync(join(runner, rel))).toBe(true);
    }
    expect(existsSync(join(runner, "COPY-MANIFEST"))).toBe(true);
    expect(existsSync(join(runner, "playwright.cjs"))).toBe(true);
    expect(existsSync(join(runner, "dev.cjs"))).toBe(true);
    expect(existsSync(join(runner, "runtime", "host.js"))).toBe(true);
  });

  it("refreshes a file that still matches the older manifest", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);

    // Simulate a copy produced by an older tool version: the file content and
    // the manifest entry agree, so the user has not touched it.
    const stale = Buffer.from("// older build output\n");
    const target = join(runner, "playwright.cjs");
    writeFileSync(target, stale);
    const manifestPath = join(runner, "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["playwright.cjs"] = createHash("sha256").update(stale).digest("hex");
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const result = syncRunner(testsDir, tmpDir);
    expect(result.refreshed).toContain("playwright.cjs");
    expect(readFileSync(target, "utf-8")).not.toBe(stale.toString());
  });

  it("keeps a file the user modified", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const target = join(runnerDir(testsDir), "setup.cjs");
    const edited = `${readFileSync(target, "utf-8")}\n// local tweak\n`;
    writeFileSync(target, edited);

    const result = syncRunner(testsDir, tmpDir);
    expect(result.kept).toContain("setup.cjs");
    expect(result.refreshed).not.toContain("setup.cjs");
    expect(readFileSync(target, "utf-8")).toBe(edited);
  });

  it("removes files that a previous manifest listed but the bundle no longer ships", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    const legacy = join(runner, "legacy.js");
    writeFileSync(legacy, "// old\n");
    const manifestPath = join(runner, "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["legacy.js"] = createHash("sha256").update(readFileSync(legacy)).digest("hex");
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const result = syncRunner(testsDir, tmpDir);

    expect(result.removed).toContain("legacy.js");
    expect(existsSync(legacy)).toBe(false);
  });

  it("leaves a copy written by a newer CLI untouched", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    const target = join(runner, "setup.cjs");
    const newer = Buffer.from("// newer build output\n");
    writeFileSync(target, newer);
    const manifestPath = join(runner, "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["setup.cjs"] = createHash("sha256").update(newer).digest("hex");
    manifest.toolVersion = "99.0.0";
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const result = syncRunner(testsDir, tmpDir);

    expect(result.downgradeFrom).toBe("99.0.0");
    expect(result.refreshed).toEqual([]);
    expect(result.written).toEqual([]);
    expect(readFileSync(target, "utf-8")).toBe(newer.toString());
  });

  it("leaves a copy untouched when its version cannot be ordered", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    const target = join(runner, "setup.cjs");
    const content = Buffer.from("// unorderable build\n");
    writeFileSync(target, content);
    const manifestPath = join(runner, "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["setup.cjs"] = createHash("sha256").update(content).digest("hex");
    manifest.toolVersion = "next";
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const result = syncRunner(testsDir, tmpDir);

    expect(result.downgradeFrom).toBe("next");
    expect(readFileSync(target, "utf-8")).toBe(content.toString());
  });

  it("does not claim an unverifiable copy when the manifest is missing", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    const stale = Buffer.from("// older build output\n");
    writeFileSync(join(runner, "playwright.cjs"), stale);
    rmSync(join(runner, "COPY-MANIFEST"));

    const result = syncRunner(testsDir, tmpDir);

    expect(result.kept).toContain("playwright.cjs");
    expect(readFileSync(join(runner, "playwright.cjs"), "utf-8")).toBe(stale.toString());
    const manifest = JSON.parse(readFileSync(join(runner, "COPY-MANIFEST"), "utf-8"));
    expect(manifest.files["playwright.cjs"]).toBeUndefined();
    expect(manifest.files["setup.cjs"]).toBeDefined();
  });

  it("restores a full manifest when every file still matches the bundle", async () => {
    const { readBundledManifest, runnerDir, syncRunner } = await import(
      "../../src/commands/miniprogram-runner.js"
    );
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    rmSync(join(runner, "COPY-MANIFEST"));

    syncRunner(testsDir, tmpDir);

    const manifest = JSON.parse(readFileSync(join(runner, "COPY-MANIFEST"), "utf-8"));
    expect(Object.keys(manifest.files).sort()).toEqual(
      Object.keys(readBundledManifest().files).sort(),
    );
  });

  it("copies no base library", async () => {
    const { runnerDir, syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    const files = walk(runner).map((file) => file.slice(runner.length + 1));
    expect(files.some((file) => /baselib/i.test(file))).toBe(false);
    expect(files.some((file) => file.split("/").includes("node_modules"))).toBe(false);
  });

  it("does not write through a symlinked runner subdirectory", async () => {
    const { syncRunner } = await import("../../src/commands/miniprogram-runner.js");
    const outside = mkdtempSync(join(tmpdir(), "ospw-runner-sync-outside-"));
    try {
      mkdirSync(join(testsDir, "runner"), { recursive: true });
      symlinkSync(outside, join(testsDir, "runner", "runtime"));

      const result = syncRunner(testsDir, tmpDir);

      expect(result.kept).toContain("runtime/host.js");
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("writes nothing in minimal mode", async () => {
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpDir);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mkdirSync(join(tmpDir, "openspec"), { recursive: true });
    try {
      const { init } = await import("../../src/commands/init.js");
      await init({ tools: "none", frontend: false, mcp: false }, { isTTY: false });
    } finally {
      logSpy.mockRestore();
      cwdSpy.mockRestore();
    }
    expect(existsSync(join(testsDir, "runner"))).toBe(false);
  });
});

describe("web scaffold detection with runner markers", () => {
  beforeEach(() => {
    mkdirSync(testsDir, { recursive: true });
    writeNativeProject();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("accepts a scaffold that imports the old runner package", async () => {
    writeFileSync(
      join(testsDir, "seed.spec.ts"),
      "import { test, expect } from '@open-wxa/wxa-runner-playwright';\n",
    );
    const { webScaffoldConflicts } = await import("../../src/commands/miniprogram.js");
    expect(webScaffoldConflicts(tmpDir)).not.toContain(
      join("tests", "playwright", "seed.spec.ts"),
    );
  });

  it("accepts a scaffold that imports the bundled runner", async () => {
    writeFileSync(
      join(testsDir, "seed.spec.ts"),
      "import { test, expect } from './runner/playwright.cjs';\n",
    );
    const { webScaffoldConflicts } = await import("../../src/commands/miniprogram.js");
    expect(webScaffoldConflicts(tmpDir)).not.toContain(
      join("tests", "playwright", "seed.spec.ts"),
    );
  });

  it("still flags a web seed", async () => {
    writeFileSync(
      join(testsDir, "seed.spec.ts"),
      "import { test, expect } from '@playwright/test';\n",
    );
    const { webScaffoldConflicts } = await import("../../src/commands/miniprogram.js");
    expect(webScaffoldConflicts(tmpDir)).toContain(join("tests", "playwright", "seed.spec.ts"));
  });
});

describe("init refuses a half migration to the mini-program target", () => {
  let cwdSpy: ReturnType<typeof vi.spyOn>;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
    mkdirSync(join(tmpDir, "openspec"), { recursive: true });
    writeNativeProject();
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpDir);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    logSpy.mockRestore();
    errorSpy.mockRestore();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("stops before writing when a web config is already present", async () => {
    writeFileSync(join(tmpDir, "playwright.config.ts"), "export default {};\n");
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init({ tools: "none", miniprogram: true, mcp: false }, { isTTY: false }),
    ).rejects.toThrow(/Existing web Playwright scaffold/);
    expect(existsSync(join(testsDir, "wxa-test.ts"))).toBe(false);
  });

  it("stops when a web BasePage is present without a mini config", async () => {
    mkdirSync(join(testsDir, "pages"), { recursive: true });
    writeFileSync(join(testsDir, "pages", "BasePage.ts"), "export class BasePage {}\n");
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init({ tools: "none", miniprogram: true, mcp: false }, { isTTY: false }),
    ).rejects.toThrow(/BasePage\.ts/);
    expect(existsSync(join(testsDir, "wxa-test.ts"))).toBe(false);
  });

  it("does not block minimal mode on a project with a web scaffold", async () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    writeFileSync(join(tmpDir, "playwright.config.ts"), "export default {};\n");
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init({ tools: "none", frontend: false, mcp: false }, { isTTY: false }),
    ).resolves.toBeUndefined();
    expect(existsSync(join(testsDir, "wxa-test.ts"))).toBe(false);
  });

  it("refuses --no-miniprogram over an existing mini scaffold", async () => {
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "wxa-test.ts"), "export {};\n");
    const { init } = await import("../../src/commands/init.js");
    await expect(
      init({ tools: "none", miniprogram: false, mcp: false }, { isTTY: false }),
    ).rejects.toThrow(/mini-program Playwright scaffold/);
    expect(existsSync(join(testsDir, "auth.setup.ts"))).toBe(false);
  });
});
