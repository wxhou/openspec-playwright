import { describe, it, expect } from "vitest";
import { parsePlaywrightReport } from "../src/commands/gate-report.js";

describe("parsePlaywrightReport", () => {
  it("classifies a first-attempt pass on rerun as flaky", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                file: "a.spec.ts",
                tests: [{ status: "expected", results: [{ status: "passed" }] }],
              },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.flaky).toEqual([
      { title: "one", file: "a.spec.ts", passed: 1, failed: 0, trace: undefined },
    ]);
    expect(summary.failureCauses).toHaveLength(0);
    expect(summary.realFailures).toHaveLength(0);
  });

  it("classifies all-failed attempts as real failures", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  { results: [{ status: "failed" }, { status: "timedOut" }] },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.flaky).toHaveLength(0);
    expect(summary.realFailures).toEqual(["one"]);
  });

  it("treats an unexpected pass of a test.fail() as a real failure", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  { expectedStatus: "failed", results: [{ status: "passed" }] },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.flaky).toHaveLength(0);
    expect(summary.realFailures).toEqual(["one"]);
  });

  it("treats an expected failure on rerun as recovered, not a real failure", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  { expectedStatus: "failed", results: [{ status: "failed" }] },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.flaky).toHaveLength(1);
    expect(summary.realFailures).toHaveLength(0);
  });

  it("counts skipped tests separately from executed ones", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              { title: "skipped", tests: [{ results: [{ status: "skipped" }] }] },
              { title: "ran", tests: [{ results: [{ status: "passed" }] }] },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.skipped).toBe(1);
    expect(summary.total).toBe(1);
  });

  it("rejects reports without suites", () => {
    expect(parsePlaywrightReport("{}")).toEqual({ error: "report has no suites" });
  });

  it("reports malformed nested shapes as errors instead of throwing", () => {
    const malformed = [
      { suites: [null] },
      { suites: [{ specs: {} }] },
      { suites: [{ specs: [{ tests: {} }] }] },
      { suites: [{ specs: [{ tests: [{ results: {} }] }] }] },
      { suites: [{ specs: [{ tests: [{ results: [null] }] }] }] },
      { suites: [{ specs: [{ tests: [{ results: [{ attachments: {} }] }] }] }] },
      { suites: [{ suites: {} }] },
    ];
    for (const report of malformed) {
      const summary = parsePlaywrightReport(JSON.stringify(report));
      if (!("error" in summary)) {
        throw new Error(`expected an error for ${JSON.stringify(report)}`);
      }
      expect(summary.error).toMatch(/^report has /);
    }
  });
});

describe("parsePlaywrightReport attribution", () => {
  it("attributes a failed flaky attempt and marks it recovered", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                file: "a.spec.ts",
                tests: [
                  {
                    expectedStatus: "passed",
                    results: [
                      { status: "failed", error: { message: "TimeoutError: Timeout 30000ms exceeded" } },
                      { status: "passed" },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.flaky[0].cause).toBe("timing");
    expect(summary.failureCauses).toEqual([
      {
        title: "one",
        file: "a.spec.ts",
        cause: "timing",
        evidence: "TimeoutError: Timeout 30000ms exceeded",
        advice: expect.stringContaining("web-first assertion"),
        recovered: true,
      },
    ]);
  });

  it("attributes a real failure as not recovered", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        error: {
                          message:
                            "Error: strict mode violation: locator('button') resolved to 2 elements",
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.failureCauses[0].cause).toBe("test-code");
    expect(summary.failureCauses[0].recovered).toBe(false);
  });

  it("attributes a flaky whose failed attempt has no readable error", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [{ results: [{ status: "failed" }, { status: "passed" }] }],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.flaky[0]).toMatchObject({
      cause: "unknown",
      evidence: "recovered on rerun; no readable error",
    });
    expect(summary.failureCauses[0]).toMatchObject({
      cause: "unknown",
      evidence: "recovered on rerun; no readable error",
      recovered: true,
    });
  });

  it("does not attribute an expected failure", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  {
                    expectedStatus: "failed",
                    results: [{ status: "failed", error: { message: "Expected: boom" } }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.flaky).toHaveLength(1);
    expect(summary.flaky[0].cause).toBeUndefined();
    expect(summary.failureCauses).toHaveLength(0);
  });

  it("attributes an unexpected pass as unknown", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [{ expectedStatus: "failed", results: [{ status: "passed" }] }],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.failureCauses[0]).toMatchObject({
      cause: "unknown",
      evidence: "unexpected pass",
      recovered: false,
    });
  });

  it("reads a thrown non-Error value", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        error: { value: "connect ECONNREFUSED 127.0.0.1:3000" },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.failureCauses[0].cause).toBe("network");
  });

  it("reads a stack from errors[] when error is absent", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        errors: [{ stack: "TimeoutError: Timeout 5000ms exceeded" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.failureCauses[0].cause).toBe("timing");
    expect(summary.failureCauses[0].evidence).toContain("TimeoutError");
  });

  it("uses the first failed attempt's evidence", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "one",
                tests: [
                  {
                    results: [
                      { status: "failed", error: { message: "TimeoutError: Timeout 1000ms exceeded" } },
                      { status: "failed", error: { message: "connect ECONNREFUSED" } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    if ("error" in summary) throw new Error(summary.error);
    expect(summary.failureCauses[0].cause).toBe("timing");
    expect(summary.failureCauses[0].evidence).toContain("TimeoutError");
  });

  it("rejects a malformed error field", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                tests: [{ results: [{ status: "failed", error: "not an object" }] }],
              },
            ],
          },
        ],
      }),
    );
    expect(summary).toEqual({ error: "report has malformed result.error" });
  });
});
