import { describe, expect, it } from "vitest";
import { compareVersions } from "../../src/commands/miniprogram-runner.js";

describe("runner version comparison", () => {
  it("orders releases above their prereleases", () => {
    expect(compareVersions("0.3.130", "0.3.130-beta.1")).toBe(1);
    expect(compareVersions("0.3.130-beta.1", "0.3.130")).toBe(-1);
  });

  it("compares prerelease identifiers", () => {
    expect(compareVersions("0.3.130-beta.2", "0.3.130-beta.1")).toBe(1);
    expect(compareVersions("0.3.130-beta.1", "0.3.130-beta.1.1")).toBe(-1);
    expect(compareVersions("0.3.130-beta.1", "0.3.130-rc.1")).toBe(-1);
    expect(compareVersions("0.3.131-beta.1", "0.3.130")).toBe(1);
  });

  it("returns NaN for unparseable versions", () => {
    expect(Number.isNaN(compareVersions("v0.3.34", "0.3.34"))).toBe(true);
    expect(Number.isNaN(compareVersions("0.3", "0.3.34"))).toBe(true);
  });
});
