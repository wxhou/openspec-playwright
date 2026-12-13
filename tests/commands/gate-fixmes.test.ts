import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import { collectNewFixmes } from "../../src/commands/gate-fixmes.js";
import type { Executor } from "../../src/commands/gate.js";

let root: string;

beforeEach(() => {
  root = join(
    tmpdir(),
    `ospw-fixmes-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const write = (rel: string, body: string): void => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
};

const diffFor = (rel: string, lines: string[]): string =>
  [
    `diff --git a/${rel} b/${rel}`,
    `--- a/${rel}`,
    `+++ b/${rel}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join("\n");

const execWith = (diff: string): Executor => (cmd, args) => {
  if (cmd === "git" && args[0] === "diff") {
    return { exitCode: 0, stdout: diff, stderr: "" };
  }
  return { exitCode: 0, stdout: "", stderr: "" };
};

describe("collectNewFixmes", () => {
  it("returns a new fixme without a marker", () => {
    const rel = "tests/playwright/x.spec.ts";
    const lines = ["// spec: cap#title", "test.fixme('x', async () => {});"];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([
      `${rel}:2`,
    ]);
  });

  it("drops a fixme carrying a complete spec-retire", () => {
    const rel = "tests/playwright/x.spec.ts";
    const lines = [
      "// spec-retire: replaced; owner=@a; remove-by=2026-06-30",
      "// spec: cap#title",
      "test.fixme('x', async () => {});",
    ];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([]);
  });

  it("accepts comma separators in the retire marker", () => {
    const rel = "tests/playwright/x.spec.ts";
    const lines = [
      "// spec-retire: replaced, owner=@a, remove-by=2026-06-30",
      "// spec: cap#title",
      "test.fixme('x', async () => {});",
    ];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([]);
  });

  it("still reports a fixme whose marker is incomplete", () => {
    const rel = "tests/playwright/x.spec.ts";
    const lines = [
      "// spec-retire: replaced; owner=@a",
      "// spec: cap#title",
      "test.fixme('x', async () => {});",
    ];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([
      `${rel}:3`,
    ]);
  });

  it("applies the same rule to untracked test files", () => {
    const rel = "tests/playwright/y.spec.ts";
    write(
      rel,
      [
        "// spec-retire: replaced; owner=@a; remove-by=2026-06-30",
        "// spec: cap#title",
        "test.fixme('y', async () => {});",
      ].join("\n"),
    );
    expect(
      collectNewFixmes(execWith(""), root, [{ path: rel }]),
    ).toEqual([]);
  });

  it("does not borrow a retire marker from the previous fixme", () => {
    const rel = "tests/playwright/x.spec.ts";
    const lines = [
      "// spec-retire: r; owner=@a; remove-by=2026-06-30",
      "// spec: cap#one",
      "test.fixme('one', async () => {});",
      "// spec: cap#two",
      "test.fixme('two', async () => {});",
    ];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([
      `${rel}:5`,
    ]);
  });

  it("does not accept a marker below the declaration", () => {
    const rel = "tests/playwright/z.spec.ts";
    const lines = [
      "// spec: cap#one",
      "test.fixme('one', async () => {",
      "  // spec-retire: r; owner=@a; remove-by=2026-06-30",
      "});",
    ];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([
      `${rel}:2`,
    ]);
  });

  it("reports only the unretired fixme when both shapes are present", () => {
    const rel = "tests/playwright/x.spec.ts";
    const lines = [
      "// spec-retire: replaced; owner=@a; remove-by=2026-06-30",
      "// spec: cap#one",
      "test.fixme('retired', async () => {});",
      "",
      "// spec: cap#two",
      "test.fixme('unexplained', async () => {});",
    ];
    write(rel, lines.join("\n"));
    expect(collectNewFixmes(execWith(diffFor(rel, lines)), root, [])).toEqual([
      `${rel}:6`,
    ]);
  });
});
