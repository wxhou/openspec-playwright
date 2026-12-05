import { describe, it, expect } from "vitest";
import {
  extractTags,
  mapScenarios,
  normalizeTitle,
  stripTags,
} from "../../src/commands/scenario-map.js";

describe("tag lexing", () => {
  it("keeps hyphenated tags distinct instead of truncating them", () => {
    expect(extractTags("covers @auth-fail")).toEqual(["@auth-fail"]);
    expect(extractTags("@auth-fail @auth-success")).toEqual([
      "@auth-fail",
      "@auth-success",
    ]);
  });

  it("accepts CJK tags", () => {
    expect(extractTags("登录 @登录失败，")).toEqual(["@登录失败"]);
  });

  it("lower-cases tags and de-duplicates them", () => {
    expect(extractTags("@Auth @auth @FLOW_2")).toEqual(["@auth", "@flow_2"]);
  });

  it("strips tags without leaving double spaces", () => {
    expect(stripTags("Log in @auth-fail now")).toBe("Log in now");
  });
});

describe("normalizeTitle", () => {
  it("ignores case, whitespace and punctuation", () => {
    expect(normalizeTitle("User can log in!")).toBe(normalizeTitle("user CAN log-in"));
  });
});

describe("mapScenarios", () => {
  const scenario = (name: string, tags: string[] = []) => ({ name, tags });
  const test = (name: string, tags: string[] = []) => ({ name, tags });

  it("maps by a shared tag", () => {
    const result = mapScenarios(
      [scenario("Login fails", ["@auth-fail"])],
      [test("shows an error", ["@auth-fail"])],
    );
    expect(result.mapped).toEqual(["Login fails"]);
    expect(result.unmapped).toEqual([]);
  });

  it("does not map when only the hyphenated prefix is shared", () => {
    const result = mapScenarios(
      [scenario("Login fails", ["@auth-fail"])],
      [test("shows an error", ["@auth-success"])],
    );
    expect(result.mapped).toEqual([]);
    expect(result.unmapped[0].reason).toBe("no-match");
  });

  it("maps by an identical normalized title", () => {
    const result = mapScenarios(
      [scenario("User can log in!")],
      [test("user can login")],
    );
    expect(result.mapped).toEqual(["User can log in!"]);
  });

  it("ignores tags inside a test title when comparing titles", () => {
    const result = mapScenarios(
      [scenario("Login fails")],
      [test("Login fails @smoke", ["@smoke"])],
    );
    expect(result.mapped).toEqual(["Login fails"]);
  });

  it("does not map on keyword overlap and reports it as advisory", () => {
    const result = mapScenarios(
      [scenario("login success dashboard")],
      [test("login failure error")],
    );
    expect(result.mapped).toEqual([]);
    expect(result.unmapped[0].reason).toBe("keyword-only");
    expect(result.advisory).toHaveLength(1);
  });

  it("does not map on substring containment and reports it as advisory", () => {
    const result = mapScenarios([scenario("登录")], [test("用户登录流程")]);
    expect(result.mapped).toEqual([]);
    expect(result.unmapped[0].reason).toBe("substring-only");
  });

  it("reports no-tests when the change has no test files", () => {
    const result = mapScenarios([scenario("Checkout")], []);
    expect(result.mapped).toEqual([]);
    expect(result.unmapped[0]).toEqual({ scenario: "Checkout", reason: "no-tests" });
  });

  it("reports no-match when nothing is close", () => {
    const result = mapScenarios(
      [scenario("checkout flow")],
      [test("unrelated page")],
    );
    expect(result.unmapped[0].reason).toBe("no-match");
  });
});
