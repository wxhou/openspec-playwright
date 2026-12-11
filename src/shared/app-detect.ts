import { existsSync, readFileSync, readdirSync } from "fs";
import { join, relative, sep } from "path";
import { readTextFileCapped } from "./file-read.js";
import {
  API_SUITE_CLIENT,
  API_SUITE_CONFIG,
  API_SUITE_MARKER,
} from "./suite-paths.js";

export interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
}

export interface AppServerDetection {
  projectRoot: string;
  npmRoot: string;
  packageJsonPath: string;
  scripts: Record<string, string>;
  scriptName?: string;
  scriptCommand?: string;
  devCommand?: string;
  baseUrl: string;
  baseUrlSource: string;
  port?: number;
  portSource?: string;
}

function readPackageJson(path: string): PackageJson | null {
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as PackageJson;
  } catch {
    return null;
  }
}

function hasRunnableScript(pkg: PackageJson): boolean {
  const scripts = pkg.scripts ?? {};
  return Boolean(
    scripts["dev:all"] || scripts.dev || scripts.start || scripts.serve || scripts.preview,
  );
}

export function findNpmRoot(projectRoot: string, maxDepth = 5): string {
  function search(dir: string, depth: number): string | null {
    if (depth > maxDepth) return null;
    const pkgPath = join(dir, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = readPackageJson(pkgPath);
      if (pkg && hasRunnableScript(pkg)) return dir;
    }

    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const found = search(join(dir, entry.name), depth + 1);
        if (found) return found;
      }
    } catch {
      // ignore unreadable directories
    }
    return null;
  }

  return search(projectRoot, 0) ?? projectRoot;
}

export function chooseDevScript(scripts: Record<string, string>): string | undefined {
  if (scripts["dev:all"]) return "dev:all";
  if (scripts.dev) return "dev";
  if (scripts.start) return "start";
  if (scripts.serve) return "serve";
  if (scripts.preview) return "preview";
  return undefined;
}

export function parsePort(text: string): number | undefined {
  const patterns = [
    /(?:^|\s)(?:--port|-p)\s+([0-9]{2,5})(?:\s|$)/,
    /(?:^|\s)--port=([0-9]{2,5})(?:\s|$)/,
    /(?:^|\s)(?:PORT|VITE_PORT|PLAYWRIGHT_PORT|E2E_PORT)=([0-9]{2,5})(?:\s|$)/,
    /port\s*:\s*([0-9]{2,5})/,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const port = Number(match[1]);
      if (port > 0 && port <= 65535) return port;
    }
  }
  return undefined;
}

function parseEnvPort(content: string): number | undefined {
  const lines = content.split(/\r?\n/);
  for (const key of ["PLAYWRIGHT_PORT", "E2E_PORT", "VITE_PORT", "PORT"]) {
    for (const line of lines) {
      const match = line.match(new RegExp(`^\\s*${key}\\s*=\\s*["']?([0-9]{2,5})["']?\\s*$`));
      if (match) {
        const port = Number(match[1]);
        if (port > 0 && port <= 65535) return port;
      }
    }
  }
  return undefined;
}

function detectPortFromEnv(env: NodeJS.ProcessEnv): { port: number; source: string } | undefined {
  for (const key of ["PLAYWRIGHT_PORT", "E2E_PORT", "VITE_PORT", "PORT"]) {
    const value = env[key];
    if (!value) continue;
    const port = Number(value);
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return { port, source: `${key} env` };
    }
  }
  return undefined;
}

function detectPortFromEnvFiles(npmRoot: string): { port: number; source: string } | undefined {
  for (const file of [".env.local", ".env.development", ".env"]) {
    const path = join(npmRoot, file);
    if (!existsSync(path)) continue;
    const port = parseEnvPort(readFileSync(path, "utf-8"));
    if (port) return { port, source: file };
  }
  return undefined;
}

function detectVitePort(npmRoot: string): { port: number; source: string } | undefined {
  for (const file of ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs", "vite.config.cjs"]) {
    const path = join(npmRoot, file);
    if (!existsSync(path)) continue;
    const port = parsePort(readFileSync(path, "utf-8"));
    if (port) return { port, source: file };
  }
  return undefined;
}

function detectSeedBaseUrl(projectRoot: string): { baseUrl: string; source: string } | undefined {
  const seedSpec = join(projectRoot, "tests", "playwright", "seed.spec.ts");
  if (!existsSync(seedSpec)) return undefined;

  const content = readFileSync(seedSpec, "utf-8");
  const match = content.match(/BASE_URL\s*=\s*process\.env\.BASE_URL\s*\|\|\s*['"]([^'"]+)['"]/);
  if (match) {
    const baseUrl = match[1];
    // Skip seed defaults like '/' that are relative to Playwright use.baseURL
    if (baseUrl.startsWith("http://") || baseUrl.startsWith("https://")) {
      return { baseUrl, source: "seed.spec.ts" };
    }
  }
  return undefined;
}

function dependencyExists(pkg: PackageJson, name: string): boolean {
  return Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
}

function frameworkDefaultPort(pkg: PackageJson, command = ""): { port: number; source: string } | undefined {
  if (command.includes("vite") || dependencyExists(pkg, "vite")) return { port: 5173, source: "vite default" };
  if (command.includes("astro") || dependencyExists(pkg, "astro")) return { port: 4321, source: "astro default" };
  if (command.includes("next") || dependencyExists(pkg, "next")) return { port: 3000, source: "next default" };
  if (command.includes("nuxt") || dependencyExists(pkg, "nuxt")) return { port: 3000, source: "nuxt default" };
  return undefined;
}

// Frontend framework dependency keys — exact key match on deps/devDeps
// (substring would false-hit vitest/nextra). Scoped packages use their full
// name (e.g. "@angular/core"). Keep the framework set in sync with
// frameworkDefaultPort above (vite/astro/next/nuxt subset) — one module,
// one maintenance point.
const FRONTEND_FRAMEWORK_DEPS = [
  "react", "next", "vue", "nuxt", "svelte", "sveltekit", "astro",
  "angular", "solid", "preact", "remix", "vite", "@angular/core",
];

// Frontend dev-command keywords — substring match on scripts.dev (command
// text is naturally matched by inclusion).
const FRONTEND_DEV_COMMAND_KEYWORDS = ["vite", "next", "nuxt", "svelte-kit", "astro"];

// Framework config files — the strongest zero-ambiguity signal: presence at
// a project/npm root means "frontend" even when dependencies live elsewhere
// (monorepo roots commonly hold no frontend deps at all).
const FRONTEND_CONFIG_FILES = [
  "vite.config.js", "vite.config.ts", "vite.config.mjs",
  "next.config.js", "next.config.ts", "next.config.mjs",
  "nuxt.config.js", "nuxt.config.ts", "nuxt.config.mjs",
  "angular.json",
  "svelte.config.js", "svelte.config.ts",
  "astro.config.js", "astro.config.mjs", "astro.config.ts",
  "vue.config.js", "vue.config.ts",
  "remix.config.js", "remix.config.ts",
];

// Workspace-scan bounds (spec: frontend-signal-detection): never walk deeper
// than 3 directory levels and never inspect more than 50 member package.jsons
// — guards against unbounded scans on huge repos.
const WORKSPACE_SCAN_MAX_DEPTH = 3;
const WORKSPACE_SCAN_MAX_MEMBERS = 50;

function findFrontendConfigFile(dir: string): string | null {
  return FRONTEND_CONFIG_FILES.find((file) => existsSync(join(dir, file))) ?? null;
}

function hasFrontendConfigFile(dir: string): boolean {
  return findFrontendConfigFile(dir) !== null;
}

function packageHasFrontendDeps(pkg: PackageJson): boolean {
  return FRONTEND_FRAMEWORK_DEPS.some((name) => dependencyExists(pkg, name));
}

/**
 * Workspace member globs for a detected monorepo, or null when the project
 * is not a detectable workspace. An empty array means "workspace but no
 * member globs discoverable" (marker files only) — the caller falls back to
 * a bounded tree scan. Reads pnpm-workspace.yaml naively (list items only)
 * and package.json workspaces (array or {packages} form); turbo/nx/lerna/
 * rush markers carry no member list at all.
 */
function workspaceGlobPatterns(root: string, pkg: PackageJson): string[] | null {
  const pnpmYaml = join(root, "pnpm-workspace.yaml");
  let isWorkspace = false;
  if (existsSync(pnpmYaml)) {
    isWorkspace = true;
    try {
      const patterns = readFileSync(pnpmYaml, "utf-8")
        .split(/\r?\n/)
        .filter((line) => /^\s*-/.test(line))
        .map((line) => line.replace(/^\s*-\s*/, "").trim().replace(/^['"]|['"]$/g, ""))
        .filter((pattern) => pattern.length > 0);
      if (patterns.length > 0) return patterns;
    } catch {
      // unreadable → fall through to the other markers
    }
  }
  if (Array.isArray(pkg.workspaces)) return pkg.workspaces;
  const wsPackages = (pkg.workspaces as { packages?: string[] } | undefined)?.packages;
  if (Array.isArray(wsPackages)) return wsPackages;
  for (const marker of ["turbo.json", "nx.json", "lerna.json", "rush.json"]) {
    if (existsSync(join(root, marker))) return [];
  }
  return isWorkspace ? [] : null;
}

/**
 * Expand member globs ("apps/*", "packages/**", "apps/web") into candidate
 * member directories. Supports only the simple forms — an exact path, or a
 * star-wildcard in the last segment. Anything else (leading/middle wildcards)
 * returns null so the caller falls back to a bounded tree scan.
 */
function resolveMemberDirs(root: string, patterns: string[]): string[] | null {
  const dirs: string[] = [];
  for (const raw of patterns) {
    const pattern = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (pattern === "") continue;
    const segments = pattern.split("/");
    const last = segments.length - 1;
    if (segments.some((seg, i) => i !== last && seg.includes("*"))) return null;
    if (segments[last].includes("*")) {
      const baseDir = join(root, ...segments.slice(0, last));
      if (!existsSync(baseDir)) continue;
      try {
        for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
          dirs.push(join(baseDir, entry.name));
        }
      } catch {
        // unreadable base directory — skip this pattern
      }
    } else {
      dirs.push(join(root, ...segments)); // exact member path
    }
  }
  return dirs;
}

/**
 * Bounded scan of member candidate dirs for frontend deps or config files.
 * Each seed gets `budget` directory levels below it; at most
 * WORKSPACE_SCAN_MAX_MEMBERS member package.jsons are inspected. Skips
 * node_modules and dot-directories (same convention as findNpmRoot).
 * Returns a hit description ("<rel-posix dir> (<file-or-dep>)") for
 * attribution, or null when nothing matches — hasFrontendSignal consumes
 * it as a boolean, explainFrontendSignal surfaces it verbatim.
 */
function findFrontendInDirs(seeds: string[], budget: number, baseDir: string): string | null {
  let checked = 0;
  const relPosixFromBase = (dir: string): string => {
    const rel = relative(baseDir, dir);
    const posix = rel.split(sep).join("/");
    return posix === "" ? "." : posix;
  };
  const visit = (dir: string, remaining: number): string | null => {
    if (remaining < 0 || checked >= WORKSPACE_SCAN_MAX_MEMBERS) return null;
    const pkg = readPackageJson(join(dir, "package.json"));
    if (pkg) checked++;
    if (pkg !== null) {
      const dep = FRONTEND_FRAMEWORK_DEPS.find((name) => dependencyExists(pkg, name));
      if (dep) return `${relPosixFromBase(dir)} (${dep})`;
    }
    const config = findFrontendConfigFile(dir);
    if (config) return `${relPosixFromBase(dir)} (${config})`;
    if (remaining === 0) return null;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const hit = visit(join(dir, entry.name), remaining - 1);
      if (hit) return hit;
    }
    return null;
  };
  for (const seed of seeds) {
    const hit = visit(seed, budget);
    if (hit) return hit;
  }
  return null;
}

/**
 * Bounded scan of workspace members for a mini-program package. The repo
 * root may carry a runnable `dev` script (so findNpmRoot stops there), while
 * the mini app lives in a member directory; a native app may have no
 * package.json at all. Same limits and skip rules as findFrontendInDirs.
 */
function findMiniProgramInDirs(
  seeds: string[],
  budget: number,
  baseDir: string,
): { dir: string; source: string } | null {
  let checked = 0;
  const relPosixFromBase = (dir: string): string => {
    const rel = relative(baseDir, dir);
    const posix = rel.split(sep).join("/");
    return posix === "" ? "." : posix;
  };
  const visit = (dir: string, remaining: number): { dir: string; source: string } | null => {
    if (remaining < 0 || checked >= WORKSPACE_SCAN_MAX_MEMBERS) return null;
    const pkg = readPackageJson(join(dir, "package.json"));
    if (pkg) checked++;
    if (existsSync(join(dir, "project.config.json"))) {
      return { dir, source: `${relPosixFromBase(dir)} (project.config.json)` };
    }
    const output = firstExistingDir(dir, MINI_PROGRAM_OUTPUT_DIRS);
    if (output) return { dir, source: `${relPosixFromBase(dir)} (output: ${output})` };
    const dep = hasMiniProgramDependency(pkg);
    if (dep) return { dir, source: `${relPosixFromBase(dir)} (${dep})` };
    if (remaining === 0) return null;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const hit = visit(join(dir, entry.name), remaining - 1);
      if (hit) return hit;
    }
    return null;
  };
  for (const seed of seeds) {
    const hit = visit(seed, budget);
    if (hit) return hit;
  }
  return null;
}

/**
 * Detect whether the project has frontend code — layered signals, specific
 * first, stop on first hit:
 *   1. framework config files at the project/npm root (strongest);
 *   2. framework dependencies in the package.json located by findNpmRoot
 *      (same source as detectAppServer, so monorepo conclusions match);
 *   3. dev-script command keywords;
 *   4. monorepo workspace members (bounded scan) — frontend code commonly
 *      lives in member packages (e.g. pnpm apps/*) whose root package.json
 *      carries no frontend deps at all.
 * Returns null when no readable package.json is found at the located root —
 * consumers select init's minimal mode for that case (init-minimal-mode) and
 * print an informational line; "false" means no signal at all. The signal
 * also selects init mode (frontend | minimal) and gates the Playwright MCP
 * / vendored-agents installs — see explainFrontendSignal for attribution.
 */
export type TemplateTarget = "web" | "miniprogram" | "api";

/** Generated API client: both the durable target marker and the request wrapper. */
export const API_MARKER_REL = join("tests", "playwright", "api-client.ts");

/** Marker written into the generated client; a bare client file is not enough. */
export const API_TARGET_MARKER = "openspec-pw:target=api";

/** Generated API companion client; its marker is authoritative for detection. */
export const API_COMPANION_MARKER_REL = API_SUITE_CLIENT;

/** Generated companion config; carries the marker but is not required for detection. */
export const API_COMPANION_CONFIG = API_SUITE_CONFIG;

/** Signature of the API config generated by older versions (no marker yet). */
const LEGACY_API_CONFIG_SIGNATURE = "API-only config: no browser projects";

const PLAYWRIGHT_CONFIG_EXTS = ["ts", "js", "mjs", "mts", "cjs", "cts"] as const;

function hasLegacyApiConfig(projectRoot: string): boolean {
  for (const ext of PLAYWRIGHT_CONFIG_EXTS) {
    const config = join(projectRoot, `playwright.config.${ext}`);
    if (!existsSync(config)) continue;
    try {
      if (readFileSync(config, "utf-8").includes(LEGACY_API_CONFIG_SIGNATURE)) return true;
    } catch {
      // unreadable → not evidence of an API scaffold
    }
  }
  return false;
}

export function hasApiArtifacts(projectRoot: string): boolean {
  const client = join(projectRoot, API_MARKER_REL);
  if (existsSync(client)) {
    try {
      if (readFileSync(client, "utf-8").includes(API_TARGET_MARKER)) return true;
    } catch {
      // unreadable → fall back to the config signature
    }
  }
  // The config signature persists when the client is regenerated or deleted,
  // which is the remediation `update` suggests for a drifted client.
  return hasLegacyApiConfig(projectRoot);
}

/**
 * Web + API companion. The client marker is authoritative: a missing config
 * is repairable by `update`, while a bare or user-owned `tests/api` is not a
 * companion at all.
 */
export function hasApiCompanion(projectRoot: string): boolean {
  const client = join(projectRoot, API_COMPANION_MARKER_REL);
  if (!existsSync(client)) return false;
  try {
    return readFileSync(client, "utf-8").includes(API_SUITE_MARKER);
  } catch {
    return false;
  }
}

/** Config marker alone: an incomplete companion, reported by doctor. */
export function hasApiCompanionConfigMarker(projectRoot: string): boolean {
  const config = join(projectRoot, API_COMPANION_CONFIG);
  if (!existsSync(config)) return false;
  try {
    return readFileSync(config, "utf-8").includes(API_SUITE_MARKER);
  } catch {
    return false;
  }
}

export interface MiniProgramSignal {
  kind: "strong" | "weak" | null;
  source: string | null;
  /**
   * Directory that holds the mini program — the repo root or the workspace
   * member that owns it. Resolution must use it: the repo root can own the
   * runnable dev script (so findNpmRoot stops there) while the mini app lives
   * in a member directory.
   */
  miniRoot?: string;
}

const MINI_PROGRAM_OUTPUT_DIRS = [
  "dist/build/mp-weixin",
  "dist/dev/mp-weixin",
  "dist/mp-weixin",
  "mp-weixin",
];

const MINI_PROGRAM_COMPANION_FILES = [
  "app.wxss",
  "sitemap.json",
  "project.private.config.json",
];

function firstExistingDir(root: string, candidates: string[]): string | null {
  return candidates.find((rel) => existsSync(join(root, rel))) ?? null;
}

function hasMiniProgramDependency(pkg: PackageJson | null): string | null {
  if (!pkg) return null;
  const names = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ];
  return names.find((name) => name.startsWith("@tarojs/") || name.startsWith("@dcloudio/")) ?? null;
}

function hasWeakAppJson(dir: string): boolean {
  const appJson = join(dir, "app.json");
  if (!existsSync(appJson)) return false;
  try {
    const parsed = JSON.parse(readFileSync(appJson, "utf-8")) as { pages?: unknown };
    if (!Array.isArray(parsed.pages)) return false;
  } catch {
    return false;
  }
  return MINI_PROGRAM_COMPANION_FILES.some((file) => existsSync(join(dir, file)));
}

/**
 * Mini-program signals, split by strength. Strong signals (WeChat project
 * file, compiled mp-weixin output, Taro/uni-app dependencies) beat generic
 * web framework signals, because Taro/uni-app projects also depend on
 * react/vue. A bare app.json is weak: Expo/React Native projects have one
 * too, so it only counts next to a WeChat-specific companion file.
 */
export function detectMiniProgramSignal(projectRoot: string): MiniProgramSignal {
  const npmRoot = findNpmRoot(projectRoot);
  const pkg = readPackageJson(join(npmRoot, "package.json"));
  const roots = npmRoot === projectRoot ? [projectRoot] : [projectRoot, npmRoot];

  for (const dir of roots) {
    if (existsSync(join(dir, "project.config.json"))) {
      return { kind: "strong", source: "project.config.json", miniRoot: dir };
    }
  }
  for (const dir of roots) {
    const output = firstExistingDir(dir, MINI_PROGRAM_OUTPUT_DIRS);
    if (output) return { kind: "strong", source: `output: ${output}`, miniRoot: dir };
  }
  const dep = hasMiniProgramDependency(pkg);
  if (dep) return { kind: "strong", source: `dependency: ${dep}`, miniRoot: npmRoot };

  // A workspace member may hold the mini app while the root package.json
  // owns the runnable dev script (findNpmRoot stops at the root); a native
  // app may have no package.json at all. Member globs come from the repo
  // root's package.json — it is the workspace root, not the npm root.
  const rootPkg = readPackageJson(join(projectRoot, "package.json")) ?? pkg;
  const patterns = rootPkg ? workspaceGlobPatterns(projectRoot, rootPkg) : null;
  if (patterns !== null || !rootPkg) {
    const memberDirs = patterns ? resolveMemberDirs(projectRoot, patterns) : null;
    const hit =
      memberDirs !== null && memberDirs.length > 0
        ? findMiniProgramInDirs(memberDirs, WORKSPACE_SCAN_MAX_DEPTH - 1, projectRoot)
        : findMiniProgramInDirs([projectRoot], WORKSPACE_SCAN_MAX_DEPTH, projectRoot);
    if (hit) {
      return { kind: "strong", source: `workspace member: ${hit.source}`, miniRoot: hit.dir };
    }
  }

  for (const dir of roots) {
    if (hasWeakAppJson(dir)) return { kind: "weak", source: "app.json", miniRoot: dir };
  }
  return { kind: null, source: null };
}

export function hasMiniProgramSignal(projectRoot: string): boolean {
  return detectMiniProgramSignal(projectRoot).kind === "strong";
}

/**
 * A Playwright config that configures the mini-program runner. The check is
 * for the `wxaProject` option, not the word: a comment mentioning it must not
 * turn a web config into a mini one.
 */
export function configHasWxaProject(content: string): boolean {
  const code = content
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  return /(^|[{,\s])wxaProject\s*:/.test(code);
}

/** Generated artifacts make an explicit `--miniprogram` choice survive `update`. */
export function hasMiniProgramArtifacts(projectRoot: string): boolean {
  if (existsSync(join(projectRoot, "tests", "playwright", "wxa-test.ts"))) return true;
  for (const ext of ["ts", "js", "mjs", "mts"]) {
    const config = join(projectRoot, `playwright.config.${ext}`);
    if (!existsSync(config)) continue;
    try {
      if (configHasWxaProject(readFileSync(config, "utf-8"))) return true;
    } catch {
      // unreadable → not evidence of a mini scaffold
    }
  }
  return false;
}

/**
 * A web scaffold already on disk. Plain `init` on an older Taro/uni-app
 * project must refresh that scaffold, not reinterpret it as mini and abort.
 */
export function hasWebScaffoldArtifacts(projectRoot: string): boolean {
  for (const ext of ["ts", "js", "mjs", "mts"]) {
    const config = join(projectRoot, `playwright.config.${ext}`);
    if (!existsSync(config)) continue;
    try {
      if (!configHasWxaProject(readFileSync(config, "utf-8"))) return true;
    } catch {
      // unreadable → fall through to the other artifacts
    }
  }
  const seed = join(projectRoot, "tests", "playwright", "seed.spec.ts");
  if (existsSync(seed)) {
    try {
      const content = readFileSync(seed, "utf-8");
      if (
        !content.includes("./wxa-test") &&
        !content.includes("@open-wxa/wxa-runner-playwright") &&
        !content.includes("./runner/playwright")
      ) {
        return true;
      }
    } catch {
      // unreadable → fall through
    }
  }
  const basePage = join(projectRoot, "tests", "playwright", "pages", "BasePage.ts");
  if (existsSync(basePage)) {
    try {
      if (!readFileSync(basePage, "utf-8").includes("miniProgram")) return true;
    } catch {
      // unreadable → fall through
    }
  }
  return false;
}

/**
 * Any target scaffold already on disk. `init` skips the interactive target
 * menu when true so it never offers a conversion the scaffold guard refuses.
 */
export function hasTargetScaffold(projectRoot: string): boolean {
  return (
    hasApiArtifacts(projectRoot) ||
    hasApiCompanion(projectRoot) ||
    hasMiniProgramArtifacts(projectRoot) ||
    hasWebScaffoldArtifacts(projectRoot)
  );
}

/**
 * Tool-generated files that only `init` writes: the three seed variants and
 * the minimal-mode README. `update` refreshes existing seeds but never
 * creates a missing one, so the signature identifies a project initialized
 * with `--tools none`, which has no editor artifacts to prove it.
 */
export function hasInitGeneratedScaffold(projectRoot: string): boolean {
  const seed = readTextFileCapped(
    join(projectRoot, "tests", "playwright", "seed.spec.ts"),
  );
  if (seed.kind === "ok") {
    if (
      seed.content.includes("Seed test for Playwright Test Agents") ||
      seed.content.includes("Seed test for the mini-program target") ||
      seed.content.includes("Seed for the API target")
    ) {
      return true;
    }
  }
  const readme = readTextFileCapped(join(projectRoot, "tests", "README.md"));
  return readme.kind === "ok" && readme.content.includes("`openspec-pw init` detected");
}

/**
 * Target for commands that have no explicit flag and must not re-detect:
 * update/remove/doctor follow the shape already on disk. A Taro/uni-app
 * project scaffolded as Web by an older version stays Web — switching it on
 * a strong signal would overwrite its Web BasePage/test-plan. A Web + API
 * companion stays `web`; the companion is an additive suite, not a target.
 */
export function resolveProjectTarget(projectRoot: string): TemplateTarget {
  if (hasApiArtifacts(projectRoot)) return "api";
  return hasMiniProgramArtifacts(projectRoot) ? "miniprogram" : "web";
}

/** Scripts that serve a backend, most specific first. */
const API_START_SCRIPTS = ["start", "serve", "dev"] as const;

/**
 * How the API target's server is provided. `external` means the caller points
 * `BASE_URL` at an already-running service; the local kinds carry the command
 * Playwright's webServer should run plus the port it waits on.
 */
export type ApiStartup =
  | { kind: "external"; baseUrl: string }
  | { kind: "command"; command: string; baseUrl: string; port: number }
  | { kind: "script"; scriptName: string; command: string; baseUrl: string; port: number }
  | { kind: "none"; baseUrl: string; port: number };

/**
 * Nearest ancestor manifest that owns a backend start script — the same walk
 * the generated config performs from its own directory.
 */
function findApiScriptRoot(startDir: string): string | null {
  let dir = startDir;
  for (let depth = 0; depth < 10; depth++) {
    const scripts = readPackageJson(join(dir, "package.json"))?.scripts ?? {};
    if (API_START_SCRIPTS.some((name) => scripts[name])) return dir;
    const parent = join(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Startup matrix for the API target — stack-agnostic: `BASE_URL` wins
 * (external service), then `E2E_SERVER_COMMAND`, then the nearest ancestor
 * `package.json` with a backend script. Blank values count as unset; a nested
 * frontend's `package.json` never decides this.
 */
export function resolveApiStartup(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): ApiStartup {
  const trimmed = (value: string | undefined): string => (value ?? "").trim();
  const baseUrlEnv = trimmed(env.BASE_URL);
  const parsedPort = Number(trimmed(env.PORT) || "3000");
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : 3000;
  const baseUrl = baseUrlEnv || `http://localhost:${port}`;

  if (baseUrlEnv) return { kind: "external", baseUrl };

  const command = trimmed(env.E2E_SERVER_COMMAND);
  if (command) return { kind: "command", command, baseUrl, port };

  const scriptRoot = findApiScriptRoot(projectRoot);
  const scripts = scriptRoot
    ? readPackageJson(join(scriptRoot, "package.json"))?.scripts ?? {}
    : {};
  const scriptName = API_START_SCRIPTS.find((name) => scripts[name]);
  if (scriptName) {
    return { kind: "script", scriptName, command: `npm run ${scriptName}`, baseUrl, port };
  }

  return { kind: "none", baseUrl, port };
}

/**
 * Resolve the target for `init`: explicit CLI choice wins, then the scaffold
 * already on disk (api, mini or web), then detection (strong mini-program >
 * web > weak app.json). Other commands use `resolveProjectTarget` so they
 * never re-detect.
 */
export function resolveTemplateTarget(
  projectRoot: string,
  options: {
    miniprogram?: boolean;
    api?: boolean;
    miniSignal?: MiniProgramSignal;
  } = {},
): TemplateTarget {
  if (options.api === true) return "api";
  if (options.miniprogram === true) return "miniprogram";
  if (options.miniprogram === false) return "web";
  if (hasApiArtifacts(projectRoot)) return "api";
  if (hasMiniProgramArtifacts(projectRoot)) return "miniprogram";
  if (hasWebScaffoldArtifacts(projectRoot)) return "web";

  const mini = options.miniSignal ?? detectMiniProgramSignal(projectRoot);
  if (mini.kind === "strong") return "miniprogram";

  const npmRoot = findNpmRoot(projectRoot);
  const pkg = readPackageJson(join(npmRoot, "package.json"));
  if (pkg && hasWebFrontendSignal(projectRoot, npmRoot, pkg)) return "web";
  if (mini.kind === "weak") return "miniprogram";
  return "web";
}

function hasWebFrontendSignal(projectRoot: string, npmRoot: string, pkg: PackageJson): boolean {
  if (hasFrontendConfigFile(projectRoot) || (npmRoot !== projectRoot && hasFrontendConfigFile(npmRoot))) return true;
  if (packageHasFrontendDeps(pkg)) return true;
  const dev = pkg.scripts?.dev ?? "";
  if (FRONTEND_DEV_COMMAND_KEYWORDS.some((kw) => dev.includes(kw))) return true;

  const patterns = workspaceGlobPatterns(projectRoot, pkg);
  if (patterns === null) return false;
  const memberDirs = resolveMemberDirs(projectRoot, patterns);
  if (memberDirs !== null && memberDirs.length > 0) {
    return findFrontendInDirs(memberDirs, WORKSPACE_SCAN_MAX_DEPTH - 1, projectRoot) !== null;
  }
  return findFrontendInDirs([projectRoot], WORKSPACE_SCAN_MAX_DEPTH, projectRoot) !== null;
}

export function hasFrontendSignal(
  projectRoot: string,
  miniSignal?: MiniProgramSignal,
): boolean | null {
  const mini = miniSignal ?? detectMiniProgramSignal(projectRoot);
  const npmRoot = findNpmRoot(projectRoot);
  const pkg = readPackageJson(join(npmRoot, "package.json"));
  const web = pkg !== null && hasWebFrontendSignal(projectRoot, npmRoot, pkg);

  if (mini.kind === "strong") return true;
  if (mini.kind === "weak" && !web) return true;
  if (!pkg) return null;
  return web;
}

/**
 * Attribution companion to hasFrontendSignal: re-runs the same layers in the
 * same order and returns a human-readable description of the hit
 * ("vite.config.ts", "dependency: react", "dev script: vite",
 * "workspace member: apps/web (react)") for init's Summary transparency
 * line; null when there is no hit (signal false or undetectable — callers
 * gate on the boolean first). Deliberately a separate re-computation instead
 * of widening the hasFrontendSignal return type: existing callers keep their
 * boolean contract, and the re-scan is bounded by the same workspace limits.
 */
export function explainFrontendSignal(projectRoot: string): string | null {
  const mini = detectMiniProgramSignal(projectRoot);
  if (mini.kind === "strong") return mini.source;

  const npmRoot = findNpmRoot(projectRoot);
  const pkg = readPackageJson(join(npmRoot, "package.json"));
  const web = pkg === null ? null : explainWebFrontendSignal(projectRoot, npmRoot, pkg);
  if (web) return web;
  if (mini.kind === "weak") return mini.source;
  return null;
}

function explainWebFrontendSignal(
  projectRoot: string,
  npmRoot: string,
  pkg: PackageJson,
): string | null {
  for (const dir of npmRoot !== projectRoot ? [projectRoot, npmRoot] : [projectRoot]) {
    const config = findFrontendConfigFile(dir);
    if (config) return config;
  }
  const dep = FRONTEND_FRAMEWORK_DEPS.find((name) => dependencyExists(pkg, name));
  if (dep) return `dependency: ${dep}`;
  const dev = pkg.scripts?.dev ?? "";
  const keyword = FRONTEND_DEV_COMMAND_KEYWORDS.find((kw) => dev.includes(kw));
  if (keyword) return `dev script: ${keyword}`;

  const patterns = workspaceGlobPatterns(projectRoot, pkg);
  if (patterns === null) return null;
  const memberDirs = resolveMemberDirs(projectRoot, patterns);
  if (memberDirs !== null && memberDirs.length > 0) {
    const hit = findFrontendInDirs(memberDirs, WORKSPACE_SCAN_MAX_DEPTH - 1, projectRoot);
    return hit === null ? null : `workspace member: ${hit}`;
  }
  const hit = findFrontendInDirs([projectRoot], WORKSPACE_SCAN_MAX_DEPTH, projectRoot);
  return hit === null ? null : `workspace member: ${hit}`;
}

export function detectAppServer(projectRoot: string, env: NodeJS.ProcessEnv = process.env): AppServerDetection {
  const npmRoot = findNpmRoot(projectRoot);
  const packageJsonPath = join(npmRoot, "package.json");
  const pkg = readPackageJson(packageJsonPath) ?? {};
  const scripts = pkg.scripts ?? {};
  const scriptName = chooseDevScript(scripts);
  const scriptCommand = scriptName ? scripts[scriptName] : undefined;
  const devCommand = scriptName
    ? npmRoot === projectRoot
      ? `npm run ${scriptName}`
      : `cd "${npmRoot}" && npm run ${scriptName}`
    : undefined;

  if (env.BASE_URL) {
    return {
      projectRoot,
      npmRoot,
      packageJsonPath,
      scripts,
      scriptName,
      scriptCommand,
      devCommand,
      baseUrl: env.BASE_URL,
      baseUrlSource: "BASE_URL env",
    };
  }

  const portDetection =
    detectPortFromEnv(env) ??
    (scriptCommand ? (() => {
      const port = parsePort(scriptCommand);
      return port ? { port, source: `package.json scripts.${scriptName}` } : undefined;
    })() : undefined) ??
    detectVitePort(npmRoot) ??
    detectPortFromEnvFiles(npmRoot) ??
    frameworkDefaultPort(pkg, scriptCommand);

  if (portDetection) {
    return {
      projectRoot,
      npmRoot,
      packageJsonPath,
      scripts,
      scriptName,
      scriptCommand,
      devCommand,
      baseUrl: `http://localhost:${portDetection.port}`,
      baseUrlSource: portDetection.source,
      port: portDetection.port,
      portSource: portDetection.source,
    };
  }

  const seed = detectSeedBaseUrl(projectRoot);
  return {
    projectRoot,
    npmRoot,
    packageJsonPath,
    scripts,
    scriptName,
    scriptCommand,
    devCommand,
    baseUrl: seed?.baseUrl ?? "http://localhost:3000",
    baseUrlSource: seed?.source ?? "default",
  };
}
