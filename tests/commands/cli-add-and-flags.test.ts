import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { spawnSync } from "child_process";

const ROOT = join(__dirname, "..", "..");
const CLI = join(ROOT, "dist", "index.js");
const distExists = existsSync(CLI);

function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, OPENSPE_PW_CWD: "" },
  });
}

(distExists ? describe : describe.skip)("CLI add and init flag conflicts", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "openspec-pw-cli-add-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("rejects an unknown add target with exit code 1", () => {
    const result = run(["add", "web"], dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Unknown suite");
  });

  it("shows help for add api", () => {
    const result = run(["add", "api", "--help"], dir);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage: openspec-pw add");
  });

  it.each([
    ["--api"],
    ["--miniprogram"],
    ["--no-miniprogram"],
    ["--no-frontend"],
  ])("rejects --with-api %s with exit code 2 before writing", (flag) => {
    const result = run(["init", "--with-api", flag], dir);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Conflicting flags");
    expect(readdirSync(dir)).toEqual([]);
  });
});
