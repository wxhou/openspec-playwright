/**
 * API-target scaffold: copies the browserless config, request client, seed and
 * contract doc, and keeps update's content-owned sync in one place so init.ts
 * stays under the file-size cap.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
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
  writeFileSync(configDest, readFileSync(configSrc, "utf-8"));
  console.log(chalk.green("  ✓ Generated: playwright.config.ts"));
  console.log(chalk.gray("  Set BASE_URL (or PORT) for your API; no browser install is needed."));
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

  const readmeSrc = join(tmpDir, API_README.src);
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

export function printApiNextSteps(): void {
  console.log(
    chalk.gray("  1. Set BASE_URL to your API (or PORT for a local server)"),
  );
  console.log(
    chalk.gray(
      "  2. Optional auth: export E2E_API_TOKEN=... or E2E_AUTH_API/E2E_USERNAME/E2E_PASSWORD",
    ),
  );
  console.log(chalk.gray("  3. Run tests: npx playwright test"));
  console.log(chalk.gray("  (No browser install; API tests use the request fixture)"));
}
