import { createHash } from "crypto";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { miniProgramChecks } from "../../src/commands/doctor.js";
import { runnerDir, syncRunner } from "../../src/commands/miniprogram-runner.js";

// A fresh directory per test: Node caches successful require.resolve hits by
// request + search paths, so reusing one path would let a stale hit survive
// after node_modules is deleted.
let tmpDir = "";

function writePackage(name: string, version: string) {
  const dir = join(tmpDir, "node_modules", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version, main: "index.js" }),
  );
  writeFileSync(join(dir, "index.js"), "module.exports = {};");
}

describe("doctor mini-program checks", () => {
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "openspec-pw-doctor-miniprogram-"));
    writeFileSync(join(tmpDir, "project.config.json"), "{}");
    writeFileSync(
      join(tmpDir, "app.json"),
      JSON.stringify({ pages: ["pages/index/index"] }),
    );
    writeFileSync(join(tmpDir, "package.json"), JSON.stringify({ scripts: { dev: "x" } }));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("passes runner, runtime deps, version, and output checks when everything is present", () => {
    writePackage("@playwright/test", "1.65.1");
    writePackage("express", "4.21.2");
    writePackage("chokidar", "3.6.0");
    writePackage("ws", "8.18.3");
    writePackage("esbuild", "0.28.2");
    syncRunner(join(tmpDir, "tests", "playwright"), tmpDir);
    const checks = miniProgramChecks(tmpDir);
    expect(checks.find((c) => c.name === "chrome")).toBeDefined();
    expect(checks.find((c) => c.name === "wxa-runner")?.ok).toBe(true);
    expect(checks.find((c) => c.name === "express-version")?.ok).toBe(true);
    expect(checks.find((c) => c.name === "chokidar-version")?.ok).toBe(true);
    expect(checks.find((c) => c.name === "ws-version")?.ok).toBe(true);
    expect(checks.find((c) => c.name === "esbuild-version")?.ok).toBe(true);
    expect(checks.find((c) => c.name === "playwright-framework-version")?.ok).toBe(true);
    expect(checks.find((c) => c.name === "wxa-project")?.ok).toBe(true);
  });

  it("rejects a wrong express, chokidar or ws major with the pinned install command", () => {
    writePackage("express", "5.1.0");
    writePackage("chokidar", "4.0.3");
    writePackage("ws", "7.5.10");
    const checks = miniProgramChecks(tmpDir);

    const express = checks.find((c) => c.name === "express-version");
    expect(express?.ok).toBe(false);
    expect(express?.message).toContain("requires ^4");
    expect(express?.message).toContain("npm i -D express@^4");

    const chokidar = checks.find((c) => c.name === "chokidar-version");
    expect(chokidar?.ok).toBe(false);
    expect(chokidar?.message).toContain("requires ^3");
    expect(chokidar?.message).toContain("npm i -D chokidar@^3");

    const ws = checks.find((c) => c.name === "ws-version");
    expect(ws?.ok).toBe(false);
    expect(ws?.message).toContain("requires ^8");
    expect(ws?.message).toContain("npm i -D ws@^8");
  });

  it("reports missing runtime deps with their install commands", () => {
    const checks = miniProgramChecks(tmpDir);
    expect(checks.find((c) => c.name === "express-version")?.message).toContain(
      "npm i -D express@^4",
    );
    expect(checks.find((c) => c.name === "chokidar-version")?.message).toContain(
      "npm i -D chokidar@^3",
    );
    expect(checks.find((c) => c.name === "ws-version")?.message).toContain("npm i -D ws@^8");
    expect(checks.find((c) => c.name === "esbuild-version")?.message).toContain(
      "npm i -D esbuild",
    );
  });

  it("fails the version check below 1.64 and names the requirement", () => {
    writePackage("@playwright/test", "1.63.0");
    const check = miniProgramChecks(tmpDir).find((c) => c.name === "playwright-framework-version");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("requires >=1.64");
  });

  it("reports a missing runner with the re-init hint", () => {
    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-runner");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("openspec-pw init --miniprogram");
  });

  it("reports a locally modified runner file without pointing at update", () => {
    const testsDir = join(tmpDir, "tests", "playwright");
    syncRunner(testsDir, tmpDir);
    const target = join(runnerDir(testsDir), "setup.cjs");
    writeFileSync(target, `${readFileSync(target, "utf-8")}\n// local tweak\n`);

    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-runner");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("modified");
    expect(check?.message).toContain("setup.cjs");
    expect(check?.message).toContain("git checkout");
    expect(check?.message).not.toContain("openspec-pw update");
  });

  it("reports an untouched older copy as outdated and recommends update", () => {
    const testsDir = join(tmpDir, "tests", "playwright");
    syncRunner(testsDir, tmpDir);
    const runner = runnerDir(testsDir);
    const target = join(runner, "setup.cjs");
    const older = Buffer.from("// older build output\n");
    writeFileSync(target, older);
    const manifestPath = join(runner, "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["setup.cjs"] = createHash("sha256").update(older).digest("hex");
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-runner");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("outdated");
    expect(check?.message).toContain("openspec-pw update");
  });

  it("reports a missing manifest even when every file matches", () => {
    const testsDir = join(tmpDir, "tests", "playwright");
    syncRunner(testsDir, tmpDir);
    rmSync(join(runnerDir(testsDir), "COPY-MANIFEST"));

    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-runner");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("COPY-MANIFEST");
    expect(check?.message).toContain("openspec-pw update");
  });

  it("asks for a CLI upgrade when the copy came from a newer version", () => {
    const testsDir = join(tmpDir, "tests", "playwright");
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

    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-runner");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("outdated");
    expect(check?.message).toContain("upgrade this CLI");
    expect(check?.message).not.toContain("openspec-pw update");
  });

  it("fails the output check when the build output is missing", () => {
    rmSync(join(tmpDir, "project.config.json"));
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({ scripts: { dev: "x" }, dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-project");
    expect(check?.ok).toBe(false);
    expect(check?.message).toContain("build first");
  });

  it("names the build command when the output is missing", () => {
    rmSync(join(tmpDir, "project.config.json"));
    writeFileSync(
      join(tmpDir, "package.json"),
      JSON.stringify({
        scripts: { dev: "x", "build:weapp": "taro build --type weapp" },
        dependencies: { "@tarojs/taro": "^4.0.0" },
      }),
    );
    const check = miniProgramChecks(tmpDir).find((c) => c.name === "wxa-project");
    expect(check?.message).toContain("npm run build:weapp");
  });

  it("names the upgrade command when the Playwright version is too low", () => {
    writePackage("@playwright/test", "1.63.0");
    const check = miniProgramChecks(tmpDir).find((c) => c.name === "playwright-framework-version");
    expect(check?.message).toContain("npm i -D @playwright/test@^1.65");
  });
});
