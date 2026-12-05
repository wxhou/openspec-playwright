import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SETUP_MODULE, SETUP_MODULE_FILTER } from "../src/miniprogram-runner/core/src/runtime/setupModule.js";

const SETUP_TEMPLATE = join(process.cwd(), "templates/miniprogram/wxa.setup.ts");

describe("runner setup sentinel", () => {
  it("matches the specifier used by the generated setup file", () => {
    const source = readFileSync(SETUP_TEMPLATE, "utf-8");
    const match = source.match(/from\s+'([^']+)'/);
    expect(match?.[1]).toBe(SETUP_MODULE);
  });

  it("escapes cleanly as an esbuild onResolve filter", () => {
    expect(SETUP_MODULE_FILTER.test(SETUP_MODULE)).toBe(true);
    expect(SETUP_MODULE_FILTER.test(`${SETUP_MODULE}x`)).toBe(false);
    // The dot must not act as a wildcard.
    expect(SETUP_MODULE_FILTER.test("./runner/setupXcjs")).toBe(false);
  });
});
