#!/usr/bin/env node
/**
 * Verify the copied runner loads in a project that has only the public
 * dependencies — no @open-wxa packages, no link back to this repository.
 * Runs a throwaway project under the OS temp dir and removes it afterwards.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEPS = [
  "@playwright/test",
  "chokidar@^3",
  "esbuild",
  "express@^4",
  "less",
  "sass",
  "ws",
];
const dir = mkdtempSync(join(tmpdir(), "runner-install-"));

const verify = `
const { accessSync } = require("node:fs");
const { join } = require("node:path");
const entry = require.resolve("./tests/playwright/runner/playwright.cjs");
const mod = require(entry);
if (typeof mod.test !== "function" || typeof mod.expect !== "function") {
  throw new Error("runner entry does not export test/expect");
}
const setup = require("./tests/playwright/runner/setup.cjs");
if (typeof setup.defineSetup !== "function") {
  throw new Error("runner setup does not export defineSetup");
}
const dev = require("./tests/playwright/runner/dev.cjs");
if (typeof dev.startMiniDev !== "function") {
  throw new Error("runner dev entry does not export startMiniDev");
}
for (const name of ["host", "frame", "worker", "sw"]) {
  accessSync(join("./tests/playwright/runner/runtime", name + ".js"));
}
console.log("runner install verified");
`;

try {
  cpSync("dist/miniprogram-runner", join(dir, "tests/playwright/runner"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name: "runner-install-probe", version: "0.0.0", private: true }, null, 2)}\n`,
  );
  writeFileSync(join(dir, "verify.cjs"), verify);

  execFileSync("npm", ["install", "--no-audit", "--no-fund", ...DEPS], {
    cwd: dir,
    stdio: "inherit",
  });
  execFileSync(process.execPath, ["verify.cjs"], { cwd: dir, stdio: "inherit" });

  const installed = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8"));
  if (installed.dependencies && Object.keys(installed.dependencies).some((n) => n.startsWith("@open-wxa/"))) {
    throw new Error("probe installed an @open-wxa package");
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
