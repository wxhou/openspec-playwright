/**
 * API-target scaffold: copies the browserless config, request client, seed and
 * contract doc, and keeps update's content-owned sync in one place so init.ts
 * stays under the file-size cap.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { basename, dirname, join } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";
import { normalizeEol } from "./editors.js";

const TEMPLATE_DIR = fileURLToPath(new URL("../../templates", import.meta.url));

const API_ASSETS = [
  { src: join("api", "seed.spec.ts"), dest: "seed.spec.ts" },
  { src: join("api", "api-client.ts"), dest: "api-client.ts" },
  { src: "test-data.ts", dest: "test-data.ts" },
] as const;

const API_README = {
  src: join("api", "tests-readme.md"),
  dest: "README.md",
} as const;

function writeMissing(name: string, src: string, dest: string): void {
  if (existsSync(dest)) {
    console.log(chalk.gray(`  - ${name} already exists, skipping`));
    return;
  }
  writeFileSync(dest, readFileSync(src));
  console.log(chalk.green(`  ✓ Generated: tests/playwright/${name}`));
}

/** Create the API scaffold; never overwrite an existing file. */
export function generateApiScaffold(projectRoot: string): void {
  const testsDir = join(projectRoot, "tests", "playwright");
  mkdirSync(testsDir, { recursive: true });
  for (const asset of API_ASSETS) {
    writeMissing(asset.dest, join(TEMPLATE_DIR, asset.src), join(testsDir, asset.dest));
  }
  writeMissing(
    API_README.dest,
    join(TEMPLATE_DIR, API_README.src),
    join(testsDir, API_README.dest),
  );
  ensureApiPackageJson(projectRoot);
}

/** npm-valid package name derived from the directory; never empty. */
export function sanitizePackageName(raw: string): string {
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .replace(/-{2,}/g, "-");
  return name || "api-e2e";
}

/** The tool's own @playwright/test range — never the CLI version. */
function playwrightTestRange(): string | null {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf-8"),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const range =
      pkg.devDependencies?.["@playwright/test"] ??
      pkg.dependencies?.["@playwright/test"];
    return typeof range === "string" && range.trim() ? range.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Non-Node repositories have no package.json, so the generated TS tests could
 * not resolve `@playwright/test`. Existing manifests stay untouched.
 */
export function ensureApiPackageJson(projectRoot: string): void {
  const manifestPath = join(projectRoot, "package.json");
  const installHint = "  - @playwright/test not installed; run: npm install -D @playwright/test";

  if (existsSync(manifestPath)) {
    let hasTest = false;
    try {
      const pkg = JSON.parse(readFileSync(manifestPath, "utf-8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      hasTest = Boolean(
        pkg.dependencies?.["@playwright/test"] ??
          pkg.devDependencies?.["@playwright/test"],
      );
    } catch {
      // Unreadable manifest is the user's to fix; the scaffold still works
      // once dependencies resolve.
      return;
    }
    if (!hasTest) console.log(chalk.gray(installHint));
    return;
  }

  const range = playwrightTestRange();
  if (!range) {
    // Writing a manifest without the dependency would produce a scaffold that
    // cannot run; the tool's own package is the only valid source for it.
    throw new Error(
      "Cannot read the bundled @playwright/test version from this openspec-playwright install; reinstall the CLI and re-run init.",
    );
  }
  const manifest: Record<string, unknown> = {
    name: sanitizePackageName(basename(projectRoot)),
    private: true,
    scripts: { "test:api": "playwright test" },
    devDependencies: { "@playwright/test": range },
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(chalk.green("  ✓ Generated: package.json (API test runtime)"));
}

const CONFIG_DIR_PLACEHOLDER = "const configDir = process.cwd();";
const CONFIG_DIR_IMPORT_PLACEHOLDER = "// @config-dir-import";

/** Nearest manifest decides ESM vs CJS, the same rule Playwright uses for a .ts config. */
export function configIsEsm(configDest: string): boolean {
  let dir = dirname(configDest);
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      try {
        return JSON.parse(readFileSync(manifest, "utf-8"))?.type === "module";
      } catch {
        return false;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

/** Replace the cwd-based placeholder so `--config` works from any working directory. */
export function renderApiPlaywrightConfig(template: string, esm: boolean): string {
  const importLine = esm ? "import { fileURLToPath } from 'url';" : "";
  const dirLine = esm
    ? "const configDir = fileURLToPath(new URL('.', import.meta.url));"
    : "const configDir = __dirname;";
  return template
    .replace(CONFIG_DIR_IMPORT_PLACEHOLDER, importLine)
    .replace(CONFIG_DIR_PLACEHOLDER, dirLine);
}

export function generateApiPlaywrightConfig(
  configSrc: string,
  configDest: string,
): void {
  if (existsSync(configDest)) {
    console.log(chalk.gray("  - playwright.config.ts already exists, skipping"));
    return;
  }
  if (!existsSync(configSrc)) {
    console.log(chalk.gray("  - API Playwright config template not found in package"));
    return;
  }
  writeFileSync(
    configDest,
    renderApiPlaywrightConfig(readFileSync(configSrc, "utf-8"), configIsEsm(configDest)),
  );
  console.log(chalk.green("  ✓ Generated: playwright.config.ts"));
  console.log(chalk.gray("  Set BASE_URL (or PORT) for your API; no browser install is needed."));
}

/**
 * Update: re-render an API-only config that still carries the other module
 * type's rendering — the nearest manifest changed after generation. Anything
 * else is user-owned: a config that matches neither rendering stays untouched.
 */
export function syncApiPlaywrightConfig(
  configSrc: string,
  configDest: string,
): void {
  if (!existsSync(configSrc) || !existsSync(configDest)) return;
  const template = readFileSync(configSrc, "utf-8");
  const existing = normalizeEol(readFileSync(configDest, "utf-8"));
  const esm = configIsEsm(configDest);
  const expected = renderApiPlaywrightConfig(template, esm);
  if (existing === normalizeEol(expected)) return;
  if (existing !== normalizeEol(renderApiPlaywrightConfig(template, !esm))) {
    return;
  }
  writeFileSync(configDest, expected);
  console.log(
    chalk.green(`  ✓ Regenerated: playwright.config.ts (${esm ? "ESM" : "CJS"})`),
  );
}

/** Update: backfill missing API templates, warn on drift, never overwrite. */
export function syncApiProjectTemplates(tmpDir: string, testsDir: string): void {
  for (const asset of API_ASSETS) {
    const src = join(tmpDir, "templates", asset.src);
    const dest = join(testsDir, asset.dest);
    if (!existsSync(src)) continue;
    const latest = readFileSync(src, "utf-8");
    if (!existsSync(dest)) {
      writeFileSync(dest, latest);
      console.log(chalk.green(`  ✓ Generated: tests/playwright/${asset.dest}`));
    } else if (normalizeEol(readFileSync(dest, "utf-8")) !== normalizeEol(latest)) {
      console.log(
        chalk.yellow(
          `  ⚠ tests/playwright/${asset.dest} differs from the bundled template — update it manually, or delete it and re-run \`openspec-pw init\``,
        ),
      );
    }
  }

  const readmeSrc = join(tmpDir, "templates", API_README.src);
  const readmeDest = join(testsDir, API_README.dest);
  if (
    existsSync(readmeSrc) &&
    existsSync(readmeDest) &&
    normalizeEol(readFileSync(readmeDest, "utf-8")) !==
      normalizeEol(readFileSync(readmeSrc, "utf-8"))
  ) {
    console.log(
      chalk.yellow(
        "  ⚠ tests/playwright/README.md differs from the bundled template — update it manually, or delete it and re-run `openspec-pw init`",
      ),
    );
  }
}

/** Run command this repo can actually execute; an existing manifest is never rewritten. */
function apiTestCommand(projectRoot: string): string {
  try {
    const pkg = JSON.parse(
      readFileSync(join(projectRoot, "package.json"), "utf-8"),
    ) as { scripts?: Record<string, string> };
    if (pkg.scripts?.["test:api"]) return "npm run test:api";
  } catch {
    // No usable manifest: `npx` runs the suite without a script entry.
  }
  return "npx playwright test";
}

export function printApiNextSteps(projectRoot: string): void {
  console.log(
    chalk.gray(
      '  1. Start the API: E2E_SERVER_COMMAND="<your start command>" (it must serve PORT, default 3000), or BASE_URL for an already-running service',
    ),
  );
  console.log(
    chalk.gray(
      `  2. Optional auth: export E2E_API_TOKEN=... or E2E_AUTH_API/E2E_USERNAME/E2E_PASSWORD; multi-role: export E2E_API_ROLES='{"admin":{"token":"..."}}'`,
    ),
  );
  console.log(chalk.gray(`  3. Run tests: ${apiTestCommand(projectRoot)}`));
  console.log(
    chalk.gray("  (No browser install; run npm install first if package.json was just created)"),
  );
}
