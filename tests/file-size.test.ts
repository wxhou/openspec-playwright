import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { findViolations, MAX_LINES } from "../scripts/check-file-size.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function dayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

describe("file size cap", () => {
  it(`keeps every scanned file within ${MAX_LINES} lines`, () => {
    const violations = findViolations(ROOT);
    const message = violations.map((v) => `${v.file}: ${v.lines} lines`).join("\n");
    expect(violations, message).toEqual([]);
  });

  it("flags a file over the cap and accepts one at the cap", () => {
    const base = join(ROOT, "tmp", dayStamp());
    mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, "file-size-"));
    try {
      writeFileSync(join(dir, "over.ts"), "x\n".repeat(MAX_LINES + 1));
      writeFileSync(join(dir, "at.md"), "x\n".repeat(MAX_LINES));
      expect(findViolations(dir)).toEqual([
        { file: "over.ts", lines: MAX_LINES + 1 },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips generated runner copies marked by COPY-MANIFEST", () => {
    const base = join(ROOT, "tmp", dayStamp());
    mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, "file-size-runner-"));
    try {
      const runtime = join(dir, "runner", "runtime");
      mkdirSync(runtime, { recursive: true });
      writeFileSync(join(dir, "runner", "COPY-MANIFEST"), "{}");
      writeFileSync(join(runtime, "host.js"), "x\n".repeat(MAX_LINES + 1));
      writeFileSync(join(dir, "over.ts"), "x\n".repeat(MAX_LINES + 1));
      expect(findViolations(dir)).toEqual([
        { file: "over.ts", lines: MAX_LINES + 1 },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
