/**
 * User-editable web scaffold assets. Kept out of init.ts so the command file
 * stays under the line cap and this copy loop has one responsibility.
 */
import { existsSync, writeFileSync } from "fs";
import { readFile } from "fs/promises";
import { join } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";

const TEMPLATE_DIR = fileURLToPath(new URL("../../templates", import.meta.url));

const WEB_ASSETS = [
  "seed.spec.ts",
  "auth.setup.ts",
  "credentials.yaml",
  "test-data.ts",
] as const;

/** Copy assets into tests/playwright; an existing file is never overwritten. */
export async function generateWebScaffoldAssets(testsDir: string): Promise<void> {
  for (const name of WEB_ASSETS) {
    const dest = join(testsDir, name);
    if (existsSync(dest)) {
      console.log(chalk.gray(`  - ${name} already exists, skipping`));
      continue;
    }
    const content = await readFile(join(TEMPLATE_DIR, name), "utf-8");
    writeFileSync(dest, content);
    console.log(chalk.green(`  ✓ Generated: tests/playwright/${name}`));
  }
}
