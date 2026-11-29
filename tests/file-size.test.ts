import { describe, it, expect } from "vitest";
import { fileURLToPath } from "url";
import { findViolations, MAX_LINES } from "../scripts/check-file-size.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

describe("file size cap", () => {
  it(`keeps every scanned file within ${MAX_LINES} lines`, () => {
    const violations = findViolations(ROOT);
    const message = violations.map((v) => `${v.file}: ${v.lines} lines`).join("\n");
    expect(violations, message).toEqual([]);
  });
});
