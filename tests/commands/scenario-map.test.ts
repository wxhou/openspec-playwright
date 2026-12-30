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

  it("does not map on a tag shared by more than one scenario", () => {
    const result = mapScenarios(
      [
        scenario("First smoke", ["@smoke"]),
        scenario("Second smoke", ["@smoke"]),
      ],
      [test("shared marker", ["@smoke"])],
    );
    expect(result.mapped).toEqual([]);
    expect(result.unmapped.map((entry) => entry.scenario)).toEqual([
      "First smoke",
      "Second smoke",
    ]);
  });

  it("keeps unique tags alongside repeated tags deterministic", () => {
    const result = mapScenarios(
      [
        scenario("First smoke", ["@smoke"]),
        scenario("Second smoke", ["@smoke", "@auth-fail"]),
      ],
      [test("shared marker", ["@smoke"]), test("shows an error", ["@auth-fail"])],
    );
    expect(result.mapped).toEqual(["Second smoke"]);
    expect(result.unmapped.map((entry) => entry.scenario)).toEqual(["First smoke"]);
  });

  it("does not map a duplicate title without an explicit binding", () => {
    const result = mapScenarios(
      [
        { name: "Reopen ticket", tags: [], capability: "board", requirement: "Board" },
        { name: "Reopen ticket", tags: [], capability: "detail", requirement: "Detail" },
      ],
      [test("Reopen ticket")],
    );
    expect(result.mapped).toEqual([]);
    expect(result.unmapped).toEqual([
      { scenario: "Reopen ticket", reason: "duplicate-title" },
      { scenario: "Reopen ticket", reason: "duplicate-title" },
    ]);
  });

  it("allows a duplicate title bound by a spec anchor", () => {
    const result = mapScenarios(
      [
        { name: "Reopen ticket", tags: [], capability: "board", requirement: "Board" },
        { name: "Reopen ticket", tags: [], capability: "detail", requirement: "Detail" },
      ],
      [
        {
          name: "Reopen ticket",
          tags: [],
          bindings: [{ capability: "board", requirement: "Board" }],
        },
      ],
    );
    expect(result.mapped).toEqual(["Reopen ticket"]);
    expect(result.unmapped).toEqual([
      { scenario: "Reopen ticket", reason: "duplicate-title" },
    ]);
  });

  it("still maps duplicate titles through unique scenario tags", () => {
    const result = mapScenarios(
      [
        { name: "Reopen ticket", tags: ["@board"] },
        { name: "Reopen ticket", tags: ["@detail"] },
      ],
      [test("shows the form", ["@board"])],
    );
    expect(result.mapped).toEqual(["Reopen ticket"]);
    expect(result.unmapped).toEqual([
      { scenario: "Reopen ticket", reason: "no-match" },
    ]);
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
