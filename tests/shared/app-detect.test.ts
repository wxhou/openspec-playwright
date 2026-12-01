import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  chooseDevScript,
  detectAppServer,
  parsePort,
  hasFrontendSignal,
  explainFrontendSignal,
  detectMiniProgramSignal,
  hasMiniProgramSignal,
  configHasWxaProject,
  resolveTemplateTarget,
  resolveProjectTarget,
  resolveApiStartup,
  hasTargetScaffold,
} from "../../src/shared/app-detect.js";

describe("app-detect", () => {
  const tmpDir = join(tmpdir(), "openspec-pw-app-detect-" + Date.now());

  beforeEach(() => {
    mkdirSync(tmpDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("prefers dev:all over dev", () => {
    expect(chooseDevScript({ dev: "vite", "dev:all": "concurrently a b" })).toBe("dev:all");
  });

  it("parses common port forms", () => {
    expect(parsePort("vite --port 5125")).toBe(5125);
    expect(parsePort("vite --port=5174")).toBe(5174);
    expect(parsePort("PORT=3001 next dev")).toBe(3001);
    expect(parsePort("server: { port: 4321 }")).toBe(4321);
  });

  it("uses BASE_URL env before detected ports", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "vite --port 5125" } }));
    const detected = detectAppServer(tmpDir, { BASE_URL: "http://localhost:9999" });
    expect(detected.baseUrl).toBe("http://localhost:9999");
    expect(detected.baseUrlSource).toBe("BASE_URL env");
  });

  it("detects port from package script", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "vite --port 5125" } }));
    const detected = detectAppServer(tmpDir, {});
    expect(detected.scriptName).toBe("dev");
    expect(detected.devCommand).toBe("npm run dev");
    expect(detected.baseUrl).toBe("http://localhost:5125");
    expect(detected.baseUrlSource).toBe("package.json scripts.dev");
  });

  it("detects vite config port", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    writeFileSync(join(tmpDir, "vite.config.ts"), "export default { server: { port: 5125 } }");
    const detected = detectAppServer(tmpDir, {});
    expect(detected.baseUrl).toBe("http://localhost:5125");
    expect(detected.baseUrlSource).toBe("vite.config.ts");
  });

  it("falls back to Vite default port", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "vite" }, devDependencies: { vite: "^8.0.0" } }));
    const detected = detectAppServer(tmpDir, {});
    expect(detected.baseUrl).toBe("http://localhost:5173");
    expect(detected.baseUrlSource).toBe("vite default");
  });

  it("finds npm root in a nested app", () => {
    const appDir = join(tmpDir, "apps", "web");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ private: true }));
    writeFileSync(join(appDir, "package.json"), JSON.stringify({ scripts: { dev: "vite --port 5126" } }));
    const detected = detectAppServer(tmpDir, {});
    expect(detected.npmRoot).toBe(appDir);
    expect(detected.devCommand).toBe(`cd "${appDir}" && npm run dev`);
    expect(detected.baseUrl).toBe("http://localhost:5126");
  });

  it("ignores seed '/' default and falls back to localhost:3000", () => {
    const seedDir = join(tmpDir, "tests", "playwright");
    mkdirSync(seedDir, { recursive: true });
    writeFileSync(
      join(seedDir, "seed.spec.ts"),
      "const BASE_URL = process.env.BASE_URL || '/';\n",
    );
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: {} }));
    const detected = detectAppServer(tmpDir, {});
    expect(detected.baseUrl).toBe("http://localhost:3000");
    expect(detected.baseUrlSource).toBe("default");
  });

  it("falls back to localhost:3000 with no package.json at all", () => {
    // No package.json anywhere — findNpmRoot falls back to projectRoot, pkg
    // is null, so the webServer fallback (localhost:3000) still applies.
    const detected = detectAppServer(tmpDir, {});
    expect(detected.baseUrl).toBe("http://localhost:3000");
    expect(detected.baseUrlSource).toBe("default");
  });

  it("uses seed http:// url when present", () => {
    const seedDir = join(tmpDir, "tests", "playwright");
    mkdirSync(seedDir, { recursive: true });
    writeFileSync(
      join(seedDir, "seed.spec.ts"),
      "const BASE_URL = process.env.BASE_URL || 'http://localhost:4000';\n",
    );
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: {} }));
    const detected = detectAppServer(tmpDir, {});
    expect(detected.baseUrl).toBe("http://localhost:4000");
    expect(detected.baseUrlSource).toBe("seed.spec.ts");
  });

  // ─── hasFrontendSignal ─────────────────────────────────────────────────

  it("hasFrontendSignal: exact dep match on react returns true", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: exact devDep match on vite returns true", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ devDependencies: { vite: "^8.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: scripts.dev 'next dev' returns true", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "next dev" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: pure backend deps return false", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { express: "^4.0.0" }, scripts: { dev: "node server.js" } }),
    );
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: empty package.json returns false", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({}));
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: no package.json returns null (detection skipped)", () => {
    expect(hasFrontendSignal(tmpDir)).toBe(null);
  });

  it("hasFrontendSignal: vitest does not false-hit vite", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ devDependencies: { vitest: "^4.0.0", "@vitest/ui": "^4.0.0" }, scripts: { dev: "node server.js" } }),
    );
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: finds a frontend in a nested app (monorepo)", () => {
    const appDir = join(tmpDir, "apps", "web");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ private: true, workspaces: ["apps/*"] }));
    writeFileSync(join(appDir, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" }, scripts: { dev: "vite" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  // ─── hasFrontendSignal: layered signals + workspace awareness ─────────

  it("hasFrontendSignal: framework config file hits even with backend-only deps", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    writeFileSync(join(tmpDir, "vite.config.ts"), "export default {};");
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: angular.json counts as a framework config signal", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({}));
    writeFileSync(join(tmpDir, "angular.json"), "{}");
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: config file at the nested npm root counts when the project root has none", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { build: "tsc" } }));
    const appDir = join(tmpDir, "apps", "web");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(join(appDir, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
    writeFileSync(join(appDir, "next.config.mjs"), "export default {};");
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: pnpm workspace member deps hit when root has a runnable script", () => {
    // atlasai shape: root dev:all pins findNpmRoot at the repo root, whose
    // package.json carries no frontend deps — only members do.
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { "dev:all": "concurrently a b" } }));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n  - packages/*\n");
    const web = join(tmpDir, "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: npm workspaces {packages: []} object form resolves members", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ scripts: { dev: "node server.js" }, workspaces: { packages: ["packages/*"] } }),
    );
    const ui = join(tmpDir, "packages", "ui");
    mkdirSync(ui, { recursive: true });
    writeFileSync(join(ui, "package.json"), JSON.stringify({ dependencies: { vue: "^3.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: workspace member config file hits without member deps", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
    const ui = join(tmpDir, "packages", "ui");
    mkdirSync(ui, { recursive: true });
    writeFileSync(join(ui, "package.json"), JSON.stringify({ devDependencies: { typescript: "^5.0.0" } }));
    writeFileSync(join(ui, "vite.config.ts"), "export default {};");
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: exact-path workspace pattern resolves the member directly", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ workspaces: ["apps/web"] }));
    const web = join(tmpDir, "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, "package.json"), JSON.stringify({ dependencies: { solid: "^1.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: marker-only workspace (turbo.json) falls back to bounded scan", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
    writeFileSync(join(tmpDir, "turbo.json"), "{}");
    const web = join(tmpDir, "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, "package.json"), JSON.stringify({ dependencies: { preact: "^10.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: leading-wildcard glob falls back to bounded scan", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({}));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "packages:\n  - '**/apps'\n");
    const web = join(tmpDir, "libs", "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, "package.json"), JSON.stringify({ dependencies: { svelte: "^5.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(true);
  });

  it("hasFrontendSignal: all-backend workspace returns false", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "packages:\n  - services/*\n");
    const api = join(tmpDir, "services", "api");
    mkdirSync(api, { recursive: true });
    writeFileSync(join(api, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: node_modules inside a member is skipped", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
    const nm = join(tmpDir, "packages", "api", "node_modules", "react");
    mkdirSync(nm, { recursive: true });
    writeFileSync(join(nm, "package.json"), JSON.stringify({ name: "react", dependencies: { react: "^19.0.0" } }));
    writeFileSync(join(tmpDir, "packages", "api", "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: members nested deeper than 3 levels are not reached (bounded)", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({}));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
    const deep = join(tmpDir, "apps", "a", "b", "c", "d");
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: member scan stops at the 50-member cap", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
    mkdirSync(join(tmpDir, "packages"), { recursive: true });
    for (let i = 1; i <= 55; i++) {
      const dir = join(tmpDir, "packages", `m${String(i).padStart(2, "0")}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    }
    // Alphabetically last: the scan must hit the member cap before reaching it.
    const frontend = join(tmpDir, "packages", "zz");
    mkdirSync(frontend, { recursive: true });
    writeFileSync(join(frontend, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
    expect(hasFrontendSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: repeat calls on unchanged state return the same result", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "node server.js" } }));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
    const web = join(tmpDir, "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    const first = hasFrontendSignal(tmpDir);
    expect(first).toBe(false);
    expect(hasFrontendSignal(tmpDir)).toBe(first);
  });

  // ─── explainFrontendSignal ─────────────────────────────────────────────

  it("explainFrontendSignal: attributes a framework config file hit", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    writeFileSync(join(tmpDir, "vite.config.ts"), "export default {};");
    expect(explainFrontendSignal(tmpDir)).toBe("vite.config.ts");
  });

  it("explainFrontendSignal: attributes a dependency hit", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0", react: "^19.0.0" } }));
    expect(explainFrontendSignal(tmpDir)).toBe("dependency: react");
  });

  it("explainFrontendSignal: attributes a dev-script keyword hit", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "next dev" } }));
    expect(explainFrontendSignal(tmpDir)).toBe("dev script: next");
  });

  it("explainFrontendSignal: attributes a workspace member hit with a relative posix dir", () => {
    const web = join(tmpDir, "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ workspaces: ["apps/*"] }));
    writeFileSync(join(web, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
    expect(explainFrontendSignal(tmpDir)).toBe("workspace member: apps/web (react)");
  });

  it("explainFrontendSignal: config file beats dependency attribution (layer order)", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
    writeFileSync(join(tmpDir, "next.config.mjs"), "export default {};");
    expect(explainFrontendSignal(tmpDir)).toBe("next.config.mjs");
  });

  it("explainFrontendSignal: returns null when there is no signal", () => {
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ dependencies: { express: "^4.0.0" } }));
    expect(explainFrontendSignal(tmpDir)).toBe(null);
  });

  it("explainFrontendSignal: returns null when package.json is unreadable", () => {
    expect(explainFrontendSignal(tmpDir)).toBe(null);
  });

  // ─── Mini-program signals ──────────────────────────────────────────────

  it("detectMiniProgramSignal: project.config.json is a strong signal", () => {
    writeFileSync(join(tmpDir, "project.config.json"), "{}");
    expect(detectMiniProgramSignal(tmpDir)).toEqual({
      kind: "strong",
      source: "project.config.json",
      miniRoot: tmpDir,
    });
    expect(hasMiniProgramSignal(tmpDir)).toBe(true);
  });

  it("detectMiniProgramSignal: compiled mp-weixin output is a strong signal", () => {
    mkdirSync(join(tmpDir, "dist", "dev", "mp-weixin"), { recursive: true });
    expect(detectMiniProgramSignal(tmpDir).kind).toBe("strong");
    expect(detectMiniProgramSignal(tmpDir).source).toBe("output: dist/dev/mp-weixin");
  });

  it("detectMiniProgramSignal: @tarojs and @dcloudio dependencies are strong", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    expect(detectMiniProgramSignal(tmpDir).source).toBe("dependency: @tarojs/taro");

    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ devDependencies: { "@dcloudio/uni-app": "^3.0.0" } }),
    );
    expect(detectMiniProgramSignal(tmpDir).source).toBe("dependency: @dcloudio/uni-app");
  });

  it("detectMiniProgramSignal: bare app.json without a companion file is ignored", () => {
    writeFileSync(join(tmpDir, "app.json"), JSON.stringify({ pages: ["pages/index/index"] }));
    expect(detectMiniProgramSignal(tmpDir)).toEqual({ kind: null, source: null });
  });

  it("detectMiniProgramSignal: app.json with app.wxss is a weak signal", () => {
    writeFileSync(join(tmpDir, "app.json"), JSON.stringify({ pages: ["pages/index/index"] }));
    writeFileSync(join(tmpDir, "app.wxss"), "");
    expect(detectMiniProgramSignal(tmpDir)).toEqual({
      kind: "weak",
      source: "app.json",
      miniRoot: tmpDir,
    });
    expect(hasMiniProgramSignal(tmpDir)).toBe(false);
  });

  it("hasFrontendSignal: native mini-program without package.json returns true", () => {
    writeFileSync(join(tmpDir, "project.config.json"), "{}");
    expect(hasFrontendSignal(tmpDir)).toBe(true);
    expect(explainFrontendSignal(tmpDir)).toBe("project.config.json");
  });

  it("resolveTemplateTarget: Taro plus react still resolves to miniprogram", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { "@tarojs/taro": "^4.0.0", react: "^19.0.0" } }),
    );
    expect(hasFrontendSignal(tmpDir)).toBe(true);
    expect(resolveTemplateTarget(tmpDir)).toBe("miniprogram");
  });

  it("resolveTemplateTarget: uni-app plus vue still resolves to miniprogram", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { "@dcloudio/uni-app": "^3.0.0", vue: "^3.5.0" } }),
    );
    expect(resolveTemplateTarget(tmpDir)).toBe("miniprogram");
  });

  it("resolveTemplateTarget: Expo-style app.json plus react stays web", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { react: "^19.0.0", expo: "^54.0.0" } }),
    );
    writeFileSync(join(tmpDir, "app.json"), JSON.stringify({ expo: { name: "demo" } }));
    expect(resolveTemplateTarget(tmpDir)).toBe("web");
  });

  it("resolveTemplateTarget: generated wxa-test.ts keeps an explicit choice", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { react: "^19.0.0" } }),
    );
    const testsDir = join(tmpDir, "tests", "playwright");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "wxa-test.ts"), "export {};");
    expect(resolveTemplateTarget(tmpDir)).toBe("miniprogram");
    expect(resolveTemplateTarget(tmpDir, { miniprogram: false })).toBe("web");
  });

  it("resolveTemplateTarget: explicit true wins without any signal", () => {
    expect(resolveTemplateTarget(tmpDir, { miniprogram: true })).toBe("miniprogram");
  });

  it("resolveTemplateTarget: an existing web scaffold wins over a mini signal", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    writeFileSync(join(tmpDir, "playwright.config.ts"), "export default {};\n");
    expect(resolveTemplateTarget(tmpDir)).toBe("web");
  });

  it("detectMiniProgramSignal: finds a workspace member mini app", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ scripts: { dev: "vite" }, workspaces: ["apps/*"] }),
    );
    const member = join(tmpDir, "apps", "mobile");
    mkdirSync(member, { recursive: true });
    writeFileSync(
      join(member, "package.json"),
      JSON.stringify({ dependencies: { "@dcloudio/uni-app": "^3.0.0" } }),
    );
    expect(detectMiniProgramSignal(tmpDir).kind).toBe("strong");
  });

  it("detectMiniProgramSignal: names the workspace member that holds the mini app", () => {
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ scripts: { dev: "vite" }, workspaces: ["apps/*"] }),
    );
    const member = join(tmpDir, "apps", "mobile");
    mkdirSync(member, { recursive: true });
    writeFileSync(
      join(member, "package.json"),
      JSON.stringify({ dependencies: { "@dcloudio/uni-app": "^3.0.0" } }),
    );
    expect(detectMiniProgramSignal(tmpDir).miniRoot).toBe(member);
  });
});

describe("configHasWxaProject", () => {
  it("accepts the option in any nesting", () => {
    expect(configHasWxaProject("export default { wxaProject: 'dist' };")).toBe(true);
    expect(configHasWxaProject("export default { use: { wxaProject: '.' } };")).toBe(true);
  });

  it("rejects a comment that only mentions it", () => {
    expect(
      configHasWxaProject("// wxaProject: 'dist'\nexport default { use: { baseURL: 'x' } };"),
    ).toBe(false);
    expect(
      configHasWxaProject("/* wxaProject: 'dist' */\nexport default {};"),
    ).toBe(false);
  });

  it("rejects a config without it", () => {
    expect(configHasWxaProject("export default { use: { baseURL: 'x' } };")).toBe(false);
  });
});

describe("target markers", () => {
  const dir = join(tmpdir(), "openspec-pw-target-markers-" + Date.now());

  beforeEach(() => {
    mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("resolveTemplateTarget: a config that only mentions wxaProject stays web", () => {
    writeFileSync(
      join(dir, "playwright.config.ts"),
      "// wxaProject: 'dist/mp-weixin'\nexport default { use: { baseURL: 'http://localhost:3000' } };\n",
    );
    expect(resolveTemplateTarget(dir)).toBe("web");
    expect(resolveProjectTarget(dir)).toBe("web");
  });

  it("resolveTemplateTarget: a config that configures wxaProject is mini", () => {
    writeFileSync(
      join(dir, "playwright.config.ts"),
      "export default { wxaProject: 'dist/mp-weixin' };\n",
    );
    expect(resolveTemplateTarget(dir)).toBe("miniprogram");
    expect(resolveProjectTarget(dir)).toBe("miniprogram");
  });
});

describe("API target markers", () => {
  const dir = join(tmpdir(), "openspec-pw-api-target-" + Date.now());

  beforeEach(() => {
    mkdirSync(join(dir, "tests", "playwright"), { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("a bare api-client.ts is not an API marker", () => {
    writeFileSync(join(dir, "playwright.config.ts"), "export default {};\n");
    writeFileSync(join(dir, "tests", "playwright", "seed.spec.ts"), "// web seed\n");
    writeFileSync(join(dir, "tests", "playwright", "api-client.ts"), "export {};\n");
    expect(resolveProjectTarget(dir)).toBe("web");
    expect(resolveTemplateTarget(dir)).toBe("web");
  });

  it("a client target marker resolves to api even with a web config", () => {
    writeFileSync(join(dir, "playwright.config.ts"), "export default {};\n");
    writeFileSync(join(dir, "tests", "playwright", "seed.spec.ts"), "// web seed\n");
    writeFileSync(
      join(dir, "tests", "playwright", "api-client.ts"),
      "// openspec-pw:target=api\nexport {};\n",
    );
    expect(resolveProjectTarget(dir)).toBe("api");
    expect(resolveTemplateTarget(dir)).toBe("api");
  });

  it("the legacy API config signature still resolves to api", () => {
    writeFileSync(
      join(dir, "playwright.config.ts"),
      "// API-only config: no browser projects\nexport default {};\n",
    );
    writeFileSync(join(dir, "tests", "playwright", "api-client.ts"), "export {};\n");
    expect(resolveProjectTarget(dir)).toBe("api");
    expect(resolveTemplateTarget(dir)).toBe("api");
  });

  it("keeps the legacy config fallback after the client file is deleted", () => {
    writeFileSync(
      join(dir, "playwright.config.ts"),
      "// API-only config: no browser projects\nexport default {};\n",
    );
    expect(resolveProjectTarget(dir)).toBe("api");
    expect(resolveTemplateTarget(dir)).toBe("api");
  });

  it("a client signature alone does not make a web project api", () => {
    writeFileSync(join(dir, "playwright.config.ts"), "export default {};\n");
    writeFileSync(join(dir, "tests", "playwright", "seed.spec.ts"), "// web seed\n");
    writeFileSync(
      join(dir, "tests", "playwright", "api-client.ts"),
      "export function createApiClient() { return process.env.E2E_API_TOKEN; }\n",
    );
    expect(resolveProjectTarget(dir)).toBe("web");
    expect(resolveTemplateTarget(dir)).toBe("web");
  });

  it("the API marker wins over mini artifacts", () => {
    writeFileSync(join(dir, "tests", "playwright", "wxa-test.ts"), "export {};\n");
    writeFileSync(
      join(dir, "tests", "playwright", "api-client.ts"),
      "// openspec-pw:target=api\nexport {};\n",
    );
    expect(resolveProjectTarget(dir)).toBe("api");
    expect(resolveTemplateTarget(dir)).toBe("api");
  });

  it("an explicit api option wins without any marker", () => {
    expect(resolveTemplateTarget(dir, { api: true })).toBe("api");
  });
});

describe("resolveProjectTarget", () => {
  const dir = join(tmpdir(), "openspec-pw-project-target-" + Date.now());

  beforeEach(() => {
    mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("stays web for a Taro project that only has a strong detection signal", () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    expect(resolveTemplateTarget(dir)).toBe("miniprogram");
    expect(resolveProjectTarget(dir)).toBe("web");
  });

  it("follows generated artifacts on disk", () => {
    const testsDir = join(dir, "tests", "playwright");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "wxa-test.ts"), "export {};");
    expect(resolveProjectTarget(dir)).toBe("miniprogram");
  });
});

describe("hasTargetScaffold", () => {
  const dir = join(tmpdir(), "openspec-pw-target-scaffold-" + Date.now());

  beforeEach(() => {
    mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("is false on an empty project", () => {
    expect(hasTargetScaffold(dir)).toBe(false);
  });

  it("does not treat the minimal tests/README.md as a target scaffold", () => {
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(join(dir, "tests", "README.md"), "# tests\n");
    expect(hasTargetScaffold(dir)).toBe(false);
  });

  it("detects each target marker", () => {
    mkdirSync(join(dir, "tests", "playwright"), { recursive: true });
    writeFileSync(
      join(dir, "tests", "playwright", "api-client.ts"),
      "// openspec-pw:target=api\nexport {};\n",
    );
    expect(hasTargetScaffold(dir)).toBe(true);
  });

  it("detects a mini-program scaffold", () => {
    mkdirSync(join(dir, "tests", "playwright"), { recursive: true });
    writeFileSync(join(dir, "tests", "playwright", "wxa-test.ts"), "export {};\n");
    expect(hasTargetScaffold(dir)).toBe(true);
  });

  it("detects a web scaffold", () => {
    writeFileSync(join(dir, "playwright.config.ts"), "export default {};\n");
    expect(hasTargetScaffold(dir)).toBe(true);
  });

  it("detects a wxaProject config as a mini-program scaffold", () => {
    writeFileSync(
      join(dir, "playwright.config.ts"),
      "export default { wxaProject: './' };\n",
    );
    expect(hasTargetScaffold(dir)).toBe(true);
  });
});

describe("resolveApiStartup", () => {
  const dir = join(tmpdir(), "openspec-pw-api-startup-" + Date.now());

  beforeEach(() => {
    mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("treats a set BASE_URL as an external service", () => {
    expect(resolveApiStartup(dir, { BASE_URL: " https://api.example.com " })).toEqual({
      kind: "external",
      baseUrl: "https://api.example.com",
    });
  });

  it("treats blank BASE_URL as unset", () => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { start: "node s.js" } }));
    expect(resolveApiStartup(dir, { BASE_URL: "   " })).toMatchObject({
      kind: "script",
      scriptName: "start",
    });
  });

  it("prefers E2E_SERVER_COMMAND over package scripts", () => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { start: "node s.js" } }));
    expect(
      resolveApiStartup(dir, { E2E_SERVER_COMMAND: "uvicorn app.main:app --port 8080", PORT: "8080" }),
    ).toEqual({
      kind: "command",
      command: "uvicorn app.main:app --port 8080",
      baseUrl: "http://localhost:8080",
      port: 8080,
    });
  });

  it("orders npm fallback start, serve, dev", () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { dev: "vite", serve: "node serve.js", start: "node api.js" } }),
    );
    expect(resolveApiStartup(dir, {})).toMatchObject({ kind: "script", scriptName: "start" });
  });

  it("falls back to serve, then dev", () => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    expect(resolveApiStartup(dir, {})).toMatchObject({ kind: "script", scriptName: "dev" });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { serve: "node s.js" } }));
    expect(resolveApiStartup(dir, {})).toMatchObject({ kind: "script", scriptName: "serve" });
  });

  it("ignores a nested frontend package.json", () => {
    mkdirSync(join(dir, "web"), { recursive: true });
    writeFileSync(join(dir, "web", "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    expect(resolveApiStartup(dir, {})).toEqual({
      kind: "none",
      baseUrl: "http://localhost:3000",
      port: 3000,
    });
  });

  it("finds a start script in an ancestor package.json", () => {
    const app = join(dir, "apps", "api");
    mkdirSync(app, { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { start: "node server.js" } }),
    );
    writeFileSync(join(app, "package.json"), JSON.stringify({}));
    expect(resolveApiStartup(app, {})).toMatchObject({
      kind: "script",
      scriptName: "start",
    });
  });

  it("rejects an invalid PORT and keeps 3000", () => {
    expect(resolveApiStartup(dir, { PORT: "99999" })).toMatchObject({ port: 3000 });
    expect(resolveApiStartup(dir, { PORT: "abc" })).toMatchObject({ port: 3000 });
  });
});
