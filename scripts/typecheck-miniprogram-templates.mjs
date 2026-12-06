#!/usr/bin/env node
/**
 * Type-check the mini-program templates against the built runner.
 * The templates import `./runner/*`, which only exists after init copies it,
 * so the check runs on a throwaway layout instead of the template directory.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TEMPLATES = "templates/miniprogram";
const RUNNER = "dist/miniprogram-runner";
const DIR = join("tmp", `typecheck-miniprogram-${process.pid}`);
const TESTS = join(DIR, "tests", "playwright");

rmSync(DIR, { recursive: true, force: true });
mkdirSync(TESTS, { recursive: true });

for (const entry of readdirSync(TEMPLATES)) {
  if (entry === "playwright.config.ts") continue;
  cpSync(join(TEMPLATES, entry), join(TESTS, entry), { recursive: true });
}
cpSync(join(TEMPLATES, "playwright.config.ts"), join(DIR, "playwright.config.ts"));
cpSync(RUNNER, join(TESTS, "runner"), { recursive: true });

writeFileSync(
  join(DIR, "tsconfig.json"),
  `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2020",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        esModuleInterop: true,
        types: ["node"],
      },
      include: ["playwright.config.ts", "tests/**/*.ts"],
    },
    null,
    2,
  )}\n`,
);

try {
  execFileSync("node", ["node_modules/typescript/bin/tsc", "-p", join(DIR, "tsconfig.json")], {
    stdio: "inherit",
  });
} finally {
  rmSync(DIR, { recursive: true, force: true });
}
