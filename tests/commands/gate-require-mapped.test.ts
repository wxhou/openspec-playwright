import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { gate, selectChecks } from "../../src/commands/gate.js";
import {
  coverageArgs,
  rejectHookRequireMapped,
  shouldRunCoverage,
} from "../../src/commands/gate-coverage.js";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function dayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

const roots: string[] = [];

function makeProject(): string {
  const base = join(REPO_ROOT, "tmp", dayStamp());
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "pw-gate-mapped-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("selectChecks --require-mapped", () => {
  it("rejects the default set because it has no coverage check", () => {
    const result = selectChecks(undefined, undefined, { requireMapped: true });
    expect("error" in result && result.error).toContain("requires the coverage check");
  });

  it("accepts an explicit coverage selection", () => {
    const result = selectChecks("coverage", undefined, { requireMapped: true });
    expect(result).toEqual({ checks: ["coverage"] });
  });

  it("rejects skipping coverage", () => {
    const result = selectChecks(undefined, "coverage", { requireMapped: true });
    expect("error" in result).toBe(true);
  });

  it("leaves plain selection untouched", () => {
    const result = selectChecks("lint,typecheck");
    expect(result).toEqual({ checks: ["lint", "typecheck"] });
  });
});

describe("gate coverage args", () => {
  it("runs coverage without a threshold when mapping is required", () => {
    expect(shouldRunCoverage(undefined, true)).toBe(true);
    expect(coverageArgs("login", undefined, true)).toEqual([
      "coverage",
      "login",
      "--require-mapped",
    ]);
  });

  it("combines the threshold and the strict mapping", () => {
    expect(coverageArgs("login", "80", true)).toEqual([
      "coverage",
      "login",
      "--fail-under",
      "80",
      "--require-mapped",
    ]);
  });

  it("stays report-only without either option", () => {
    expect(shouldRunCoverage(undefined, undefined)).toBe(false);
  });
});

describe("rejectHookRequireMapped", () => {
  it("rejects the option in hook mode before any check runs", () => {
    const err = vi.fn();
    expect(rejectHookRequireMapped(true, true, err)).toBe(true);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("not supported with --hook"));
  });

  it("does nothing outside hook mode", () => {
    const err = vi.fn();
    expect(rejectHookRequireMapped(false, true, err)).toBe(false);
    expect(err).not.toHaveBeenCalled();
  });
});

describe("gate --require-mapped", () => {
  it("exits 2 before running a check when coverage is not selected", async () => {
    const root = makeProject();
    const err: string[] = [];
    const exec = vi.fn(() => {
      throw new Error("no check should run");
    });

    const code = await gate(undefined, { requireMapped: true }, {
      cwd: root,
      err: (line) => err.push(line),
      out: () => {},
      exec,
    });

    expect(code).toBe(2);
    expect(err.join("\n")).toContain("requires the coverage check");
    expect(exec).not.toHaveBeenCalled();
  });

  it("exits 2 with --hook before reading the hook payload", async () => {
    const root = makeProject();
    const err: string[] = [];

    const code = await gate(undefined, { requireMapped: true, hook: true }, {
      cwd: root,
      err: (line) => err.push(line),
    });

    expect(code).toBe(2);
    expect(err.join("\n")).toContain("not supported with --hook");
  });
});
