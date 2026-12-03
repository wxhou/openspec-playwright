/**
 * API companion scaffold: additive files under `tests/api/` plus a separate
 * root config and managed package/gitignore entries. The Web config and
 * `tests/playwright/` are never touched, and existing files are kept.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";
import { normalizeEol } from "./editors.js";
import { configIsEsm, renderApiPlaywrightConfig } from "./api-scaffold.js";
import {
  GITHUB_WORKFLOW_REL,
  ensureGitignoreEntries,
  readManagedSkipsSafe,
} from "../shared/index.js";
import { AUTO_PIPELINE_REL } from "./pipeline.js";
import { diagnoseProjectShape } from "../shared/project-shape.js";
import {
  API_SUITE_BASE_URL_ENV,
  API_SUITE_CLIENT,
  API_SUITE_CONFIG,
  API_SUITE_MARKER,
  API_SUITE_PORT_DEFAULT,
  API_SUITE_PORT_ENV,
  API_SUITE_ROOT,
  API_SUITE_SERVER_COMMAND_ENV,
} from "../shared/suite-paths.js";

const TEMPLATE_DIR = fileURLToPath(new URL("../../templates", import.meta.url));

const CLIENT_TEMPLATE = join(TEMPLATE_DIR, "api", "api-client.ts");
const SEED_TEMPLATE = join(TEMPLATE_DIR, "api", "seed.spec.ts");
const TEST_DATA_TEMPLATE = join(TEMPLATE_DIR, "test-data.ts");
const README_TEMPLATE = join(TEMPLATE_DIR, "api", "companion-readme.md");
const CONFIG_TEMPLATE = join(TEMPLATE_DIR, "api", "playwright.api.config.ts");

const API_TARGET_MARKER_LINE = "// openspec-pw:target=api";
const CLIENT_API_MARKER_COMMENT =
  "/** Configured BASE_URL (informational; relative paths use Playwright's use.baseURL). */";
const CLIENT_BASE_URL_LINE =
  "options.baseURL ?? process.env.BASE_URL ?? ''";

export const MISSING_API_ORIGIN_MESSAGE =
  "Missing API origin: set E2E_API_BASE_URL for an external API, or E2E_API_SERVER_COMMAND to let Playwright start a local API. The Web BASE_URL / E2E_SERVER_COMMAND / PORT are intentionally not used by this suite.";

export interface ApiSuiteScaffoldResult {
  written: string[];
  kept: string[];
}

function readIfExists(file: string): string | null {
  if (!existsSync(file)) return null;
  try {
    return readFileSync(file, "utf-8");
  } catch {
    return null;
  }
}

function fileHasMarker(file: string, marker: string): boolean {
  const content = readIfExists(file);
  return content !== null && content.includes(marker);
}

/**
 * Refuse an existing `tests/api` directory or config that belongs to the user
 * or another suite. Backfill is allowed only when the client marker proves
 * this is our companion.
 */
export function apiSuitePathBlockers(projectRoot: string): string[] {
  const blockers: string[] = [];
  const apiDir = join(projectRoot, API_SUITE_ROOT);
  if (existsSync(apiDir)) {
    const client = join(projectRoot, API_SUITE_CLIENT);
    if (!fileHasMarker(client, API_SUITE_MARKER)) {
      blockers.push(
        "tests/api/ already exists but is not an openspec-pw API companion. Move your tests elsewhere (or choose another directory) before running this command; no files were written.",
      );
    }
  }
  const config = join(projectRoot, API_SUITE_CONFIG);
  if (existsSync(config) && !fileHasMarker(config, API_SUITE_MARKER)) {
    blockers.push(
      `${API_SUITE_CONFIG} already exists without the ${API_SUITE_MARKER} marker. Move or rename it before running this command; no files were written.`,
    );
  }
  return blockers;
}

/** Why `add api` cannot run here; null means the Web project can host it. */
export function apiSuiteInstallRefusal(projectRoot: string): string | null {
  const report = diagnoseProjectShape(projectRoot);
  if (report.invalid) return report.invalid.message;
  if (report.shape.apiOnly) {
    return "This is an API-only project; it cannot be converted in place. Start from a Web project (openspec-pw init) and then run openspec-pw add api.";
  }
  if (report.shape.mini) {
    return "This is a mini-program project; the Web + API companion requires a Web scaffold. Initialize a Web project separately.";
  }
  if (report.shape.minimal) {
    return "This project is in minimal mode (no Web scaffold). Run openspec-pw init --frontend first, then openspec-pw add api.";
  }
  if (!report.shape.ui) {
    return "No Web scaffold found. Run openspec-pw init first, then openspec-pw add api.";
  }
  const blockers = apiSuitePathBlockers(projectRoot);
  return blockers.length > 0 ? blockers.join("\n  ") : null;
}

/**
 * `init --with-api` is fresh-only: an existing companion is a zero-write
 * no-op, any existing scaffold is refused with the migration path.
 */
export function initWithApiGate(
  projectRoot: string,
):
  | { action: "proceed" }
  | { action: "noop" | "refuse"; message: string } {
  const report = diagnoseProjectShape(projectRoot);
  if (report.invalid) return { action: "refuse", message: report.invalid.message };
  if (report.shape.apiCompanion) {
    return {
      action: "noop",
      message:
        "API companion already installed — nothing to do. Use `openspec-pw update` or `openspec-pw add api` to repair missing files.",
    };
  }
  if (report.shape.apiOnly) {
    return {
      action: "refuse",
      message:
        "This is an API-only project; --with-api needs a fresh Web project. Start in an empty directory or run openspec-pw init for the API target.",
    };
  }
  if (report.shape.mini) {
    return {
      action: "refuse",
      message:
        "This is a mini-program project; --with-api needs a fresh Web project. Run openspec-pw init without --with-api for the mini-program target.",
    };
  }
  if (report.shape.minimal) {
    return {
      action: "refuse",
      message:
        "This project already has the minimal scaffold; --with-api is fresh-only. Run openspec-pw add api after a Web scaffold exists.",
    };
  }
  if (report.shape.ui) {
    return {
      action: "refuse",
      message:
        "A Web scaffold already exists; run `openspec-pw add api` to add the companion without touching the Web config.",
    };
  }
  const blockers = apiSuitePathBlockers(projectRoot);
  if (blockers.length > 0) return { action: "refuse", message: blockers.join("\n  ") };
  return { action: "proceed" };
}

const COMPANION_CI_AUTH_GUARD_MARKER = "  // openspec-pw:companion-ci-auth-guard";
const COMPANION_CI_AUTH_GUARD = [
  "  // In CI the legacy Web pair is not an API credential; use API roles/token.",
  "  if (process.env.CI?.trim()) return { mode: 'none' };",
].join("\n");
const COMPANION_CI_LOGIN_GUARD_MARKER =
  "  // openspec-pw:companion-ci-login-guard";
const COMPANION_CI_LOGIN_GUARD = [
  "  // CI must not fall back to the legacy Web pair; pass explicit credentials or use a role.",
  "  if (",
  "    (credentials.username === undefined || credentials.password === undefined) &&",
  "    process.env.CI?.trim()",
  "  ) {",
  "    throw new Error(",
  "      'API login in CI requires E2E_API_ROLES or explicit credentials',",
  "    );",
  "  }",
].join("\n");

/** Companion client: the API-only marker becomes the companion marker, no
 * Web `BASE_URL` fallback survives, and CI ignores the legacy Web auth pair. */
export function renderCompanionClient(template: string): string {
  return template
    .replace(API_TARGET_MARKER_LINE, `// ${API_SUITE_MARKER}`)
    .replace(CLIENT_API_MARKER_COMMENT, `/** Configured API origin from ${API_SUITE_BASE_URL_ENV} (informational; relative paths use Playwright's use.baseURL). */`)
    .replace(
      CLIENT_BASE_URL_LINE,
      `options.baseURL ?? process.env.${API_SUITE_BASE_URL_ENV}?.trim() ?? ''`,
    )
    .replace(COMPANION_CI_AUTH_GUARD_MARKER, COMPANION_CI_AUTH_GUARD)
    .replace(COMPANION_CI_LOGIN_GUARD_MARKER, COMPANION_CI_LOGIN_GUARD);
}

/** Companion seed: fail before any request when neither API origin variable is set. */
export function renderCompanionSeed(template: string): string {
  const importLine =
    "import { createApiClient, hasConfiguredAuth } from './api-client';";
  const guard = [
    "",
    "const apiOriginConfigured = Boolean(",
    `  (process.env.${API_SUITE_BASE_URL_ENV} ?? '').trim() ||`,
    `  (process.env.${API_SUITE_SERVER_COMMAND_ENV} ?? '').trim(),`,
    ");",
    "test.beforeAll(() => {",
    "  if (!apiOriginConfigured) {",
    "    throw new Error(",
    `      '${MISSING_API_ORIGIN_MESSAGE}',`,
    "    );",
    "  }",
    "});",
  ].join("\n");
  return template
    .replace(importLine, `${importLine}\n${guard}`)
    .replace("BASE_URL ${api.baseURL", "API origin ${api.baseURL");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Add the managed `test:api` script; never overwrite a user script or deps. */
export function ensureCompanionPackageScript(projectRoot: string): void {
  const manifestPath = join(projectRoot, "package.json");
  if (!existsSync(manifestPath)) {
    console.log(
      chalk.gray(
        "  - No package.json — install @playwright/test, then run: npx playwright test --config playwright.api.config.ts",
      ),
    );
    return;
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Record<string, unknown>;
  } catch {
    console.log(chalk.yellow("  ⚠ package.json is unreadable — add a test:api script manually."));
    return;
  }
  if (manifest.scripts !== undefined && !isRecord(manifest.scripts)) {
    console.log(chalk.yellow("  ⚠ package.json scripts is not an object — add test:api manually."));
    return;
  }
  const scripts = isRecord(manifest.scripts) ? manifest.scripts : {};
  if (scripts["test:api"] !== undefined) {
    console.log(chalk.gray("  - package.json test:api already exists, keeping it"));
    return;
  }
  manifest.scripts = {
    ...scripts,
    "test:api": "playwright test --config playwright.api.config.ts",
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(chalk.green("  ✓ package.json: added test:api script"));
  const dependencies = {
    ...(isRecord(manifest.dependencies) ? manifest.dependencies : {}),
    ...(isRecord(manifest.devDependencies) ? manifest.devDependencies : {}),
  };
  if (dependencies["@playwright/test"] === undefined) {
    console.log(
      chalk.gray(
        "  - @playwright/test is not in package.json; run: npm install -D @playwright/test",
      ),
    );
  }
}

function ensureCompanionGitignore(projectRoot: string): void {
  try {
    const result = ensureGitignoreEntries(projectRoot, {
      skip: readManagedSkipsSafe(projectRoot),
    });
    if (result.changed) {
      console.log(chalk.green("  ✓ .gitignore: managed block updated for tests/api/test-results/"));
    }
  } catch {
    console.log(
      chalk.yellow(
        "  ⚠ Could not update .gitignore — add `tests/api/test-results/` manually.",
      ),
    );
  }
}

/** Create missing companion files; existing files keep their content. */
export function writeApiSuiteScaffold(
  projectRoot: string,
): ApiSuiteScaffoldResult {  const written: string[] = [];
  const kept: string[] = [];
  const write = (rel: string, content: string): void => {
    const dest = join(projectRoot, rel);
    if (existsSync(dest)) {
      kept.push(rel);
      return;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
    written.push(rel);
  };

  const client = readFileSync(CLIENT_TEMPLATE, "utf-8");
  write(API_SUITE_CLIENT, renderCompanionClient(client));
  const seed = readFileSync(SEED_TEMPLATE, "utf-8");
  write(join(API_SUITE_ROOT, "seed.spec.ts"), renderCompanionSeed(seed));
  write(
    join(API_SUITE_ROOT, "test-data.ts"),
    readFileSync(TEST_DATA_TEMPLATE, "utf-8"),
  );
  write(
    join(API_SUITE_ROOT, "README.md"),
    readFileSync(README_TEMPLATE, "utf-8"),
  );
  const config = readFileSync(CONFIG_TEMPLATE, "utf-8");
  write(
    API_SUITE_CONFIG,
    renderApiPlaywrightConfig(
      config,
      configIsEsm(join(projectRoot, API_SUITE_CONFIG)),
    ),
  );

  ensureCompanionPackageScript(projectRoot);
  ensureCompanionGitignore(projectRoot);

  for (const rel of written) {
    console.log(chalk.green(`  ✓ Generated: ${rel}`));
  }
  for (const rel of kept) {
    console.log(chalk.gray(`  - ${rel} already exists, keeping it`));
  }
  return { written, kept };
}

/**
 * update: backfill missing companion files from the fetched bundle, warn on
 * drift, never overwrite. Runs before update's `tests/playwright` early
 * return because the companion is independent of the Web test directory.
 */
export function syncApiSuiteTemplates(
  tmpDir: string,
  projectRoot: string,
): void {
  const bundle = (rel: string) => join(tmpDir, "templates", rel);
  const sync = (
    rel: string,
    srcRel: string,
    render: (template: string) => string,
  ): void => {
    const src = bundle(srcRel);
    if (!existsSync(src)) return;
    const dest = join(projectRoot, rel);
    const label = rel.split("\\").join("/");
    if (!existsSync(dest)) {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, render(readFileSync(src, "utf-8")));
      console.log(chalk.green(`  ✓ Generated: ${label}`));
      return;
    }
    let latest: string;
    let existing: string;
    try {
      latest = render(readFileSync(src, "utf-8"));
      existing = readFileSync(dest, "utf-8");
    } catch {
      return;
    }
    if (normalizeEol(existing) !== normalizeEol(latest)) {
      console.log(
        chalk.yellow(
          `  ⚠ ${label} differs from the bundled template — update it manually, or delete it and re-run \`openspec-pw add api\``,
        ),
      );
    }
  };

  sync(API_SUITE_CLIENT, join("api", "api-client.ts"), renderCompanionClient);
  sync(
    join(API_SUITE_ROOT, "seed.spec.ts"),
    join("api", "seed.spec.ts"),
    renderCompanionSeed,
  );
  sync(join(API_SUITE_ROOT, "test-data.ts"), "test-data.ts", (template) => template);
  sync(
    join(API_SUITE_ROOT, "README.md"),
    join("api", "companion-readme.md"),
    (template) => template,
  );
  sync(API_SUITE_CONFIG, join("api", "playwright.api.config.ts"), (template) =>
    renderApiPlaywrightConfig(
      template,
      configIsEsm(join(projectRoot, API_SUITE_CONFIG)),
    ),
  );
  ensureCompanionPackageScript(projectRoot);
}

export function printApiSuiteNextSteps(): void {
  console.log(
    chalk.gray(
      `  API suite: npx playwright test --config ${API_SUITE_CONFIG}`,
    ),
  );
  console.log(
    chalk.gray(
      `  API origin: export ${API_SUITE_BASE_URL_ENV}=... (external) or ${API_SUITE_SERVER_COMMAND_ENV}=... (Playwright starts it on ${API_SUITE_PORT_ENV}, default ${API_SUITE_PORT_DEFAULT})`,
    ),
  );
  console.log(
    chalk.gray(
      `  Existing CI workflow? Add an API step (see tests/api/README.md): npx playwright test --config ${API_SUITE_CONFIG}`,
    ),
  );
}

const API_WORKFLOW_STEP = [
  `      - name: Run API E2E tests`,
  `        run: npx playwright test --config ${API_SUITE_CONFIG}`,
  `        env:`,
  `          ${API_SUITE_BASE_URL_ENV}: \${{ secrets.${API_SUITE_BASE_URL_ENV} }}`,
  `          ${API_SUITE_SERVER_COMMAND_ENV}: \${{ vars.${API_SUITE_SERVER_COMMAND_ENV} }}`,
  `          ${API_SUITE_PORT_ENV}: \${{ vars.${API_SUITE_PORT_ENV} }}`,
  `          E2E_API_TOKEN: \${{ secrets.E2E_API_TOKEN }}`,
  `          E2E_API_ROLES: \${{ secrets.E2E_API_ROLES }}`,
  `          E2E_AUTH_API: \${{ vars.E2E_AUTH_API }}`,
].join("\n");

/**
 * Generated workflows are never rewritten, so an existing CI file predates the
 * companion. Print the exact step to paste (standard workflow) or the env to
 * add (auto-pipeline), and keep `update` warning while the file stays stale.
 */
export function printWorkflowMigrationHint(projectRoot: string): void {
  const standard = join(projectRoot, GITHUB_WORKFLOW_REL);
  if (existsSync(standard)) {
    try {
      if (!readFileSync(standard, "utf-8").includes(API_SUITE_CONFIG)) {
        console.log(
          chalk.yellow(
            "  ⚠ Existing CI workflow has no API step — add this before the browser install:",
          ),
        );
        console.log(chalk.gray(API_WORKFLOW_STEP));
      }
    } catch {
      // Unreadable workflow: leave it to the user; the scaffold still works.
    }
  }
  const pipeline = join(projectRoot, AUTO_PIPELINE_REL);
  if (existsSync(pipeline)) {
    try {
      if (!readFileSync(pipeline, "utf-8").includes(API_SUITE_BASE_URL_ENV)) {
        console.log(
          chalk.yellow(
            "  ⚠ Existing auto-pipeline has no API env — add E2E_API_SERVER_COMMAND at the agent job and E2E_API_BASE_URL / E2E_API_PORT / E2E_API_TOKEN / E2E_API_ROLES / E2E_AUTH_API to its Generate E2E tests and Gate steps.",
          ),
        );
      }
    } catch {
      // Same as above: a hint must not fail the install.
    }
  }
}
