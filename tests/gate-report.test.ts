import { afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import {
  MAX_REPORT_BYTES,
  parsePlaywrightReport,
  readReportFile,
} from "../src/commands/gate-report.js";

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

  it("rejects malformed spec metadata instead of throwing", () => {
    for (const spec of [
      { title: 123 },
      { title: "x", tags: "@smoke" },
      { title: "x", tags: [1] },
      { title: "x", file: 3 },
    ]) {
      const summary = parsePlaywrightReport(
        JSON.stringify({ suites: [{ specs: [spec] }] }),
      );
      expect("error" in summary).toBe(true);
    }
  });

  it("records the describe path and the report rootDir", () => {
    const rootDir = resolve("tests/playwright");
    const summary = parsePlaywrightReport(
      JSON.stringify({
        config: { rootDir },
        suites: [
          {
            title: "changes/demo/demo.spec.ts",
            file: "changes/demo/demo.spec.ts",
            suites: [
              {
                title: "group",
                specs: [
                  {
                    title: "saves",
                    file: "changes/demo/demo.spec.ts",
                    tests: [
                      {
                        status: "expected",
                        results: [{ status: "passed" }],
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
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.rootDir).toBe(rootDir);
    expect(summary.tests[0].title).toBe("saves");
    expect(summary.tests[0].titlePath).toBe("group › saves");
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

  it("keeps the describe path and project on same-titled causes", () => {
    const failing = {
      specs: [
        {
          title: "saves",
          file: "a.spec.ts",
          tests: [
            {
              projectName: "chromium",
              results: [{ status: "failed", error: { message: "boom" } }],
            },
          ],
        },
      ],
    };
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          { title: "create", ...failing },
          { title: "update", ...failing },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(
      summary.failureCauses.map((cause) => [cause.titlePath, cause.project]),
    ).toEqual([
      ["create › saves", "chromium"],
      ["update › saves", "chromium"],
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

describe("readReportFile", () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("returns the file contents and named errors otherwise", () => {
    dir = mkdtempSync(join(tmpdir(), "report-read-"));
    const ok = join(dir, "ok.json");
    writeFileSync(ok, '{"suites":[]}');
    expect(readReportFile(ok)).toBe('{"suites":[]}');

    expect(readReportFile(join(dir, "missing.json"))).toEqual({
      error: "report file missing",
    });

    const huge = join(dir, "huge.json");
    writeFileSync(huge, "");
    truncateSync(huge, MAX_REPORT_BYTES + 1);
    expect(readReportFile(huge)).toEqual({ error: "report file too large" });
  });
});

describe("per-test ledger summaries", () => {
  it("records the five states with attempts, duration, project and tags", () => {
    const summary = parsePlaywrightReport(
      JSON.stringify({
        suites: [
          {
            specs: [
              {
                title: "passed @smoke",
                file: "a.spec.ts",
                tests: [
                  {
                    status: "expected",
                    projectName: "chromium",
                    results: [{ status: "passed", duration: 5 }],
                  },
                ],
              },
              {
                title: "failed",
                file: "a.spec.ts",
                tests: [
                  {
                    status: "unexpected",
                    results: [{ status: "failed", duration: 7 }],
                  },
                ],
              },
              {
                title: "retried",
                file: "a.spec.ts",
                tags: ["@flaky"],
                tests: [
                  {
                    status: "flaky",
                    results: [
                      { status: "failed", duration: 1 },
                      { status: "passed", duration: 2 },
                    ],
                  },
                ],
              },
              {
                title: "expected failure",
                file: "a.spec.ts",
                tests: [
                  {
                    status: "expected",
                    expectedStatus: "failed",
                    results: [{ status: "failed", duration: 3 }],
                  },
                ],
              },
              {
                title: "unexpected pass",
                file: "a.spec.ts",
                tests: [
                  {
                    status: "unexpected",
                    expectedStatus: "failed",
                    results: [{ status: "passed", duration: 4 }],
                  },
                ],
              },
              {
                title: "skipped",
                file: "a.spec.ts",
                tests: [{ status: "skipped", results: [{ status: "skipped" }] }],
              },
            ],
          },
        ],
      }),
    );
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    expect(summary.tests.map((t) => [t.title, t.status, t.attempts, t.durationMs])).toEqual([
      ["passed @smoke", "passed", 1, 5],
      ["failed", "failed", 1, 7],
      ["retried", "flaky", 2, 3],
      ["expected failure", "expected", 1, 3],
      ["unexpected pass", "failed", 1, 4],
      ["skipped", "skipped", 1, 0],
    ]);
    expect(summary.tests[0].project).toBe("chromium");
    expect(summary.tests[0].tags).toEqual(["@smoke"]);
    expect(summary.tests[2].tags).toEqual(["@flaky"]);
  });

  it("builds deep titled title paths in linear time", () => {
    const depth = 10_000;
    const leaf =
      '{"specs":[{"title":"deep test","file":"deep.spec.ts","tests":[{"results":[{"status":"failed"}]}]}]}';
    let nested = leaf;
    for (let i = depth - 1; i >= 0; i--) {
      nested = `{"title":"s${i}","suites":[${nested}]}`;
    }
    const summary = parsePlaywrightReport(`{"suites":[${nested}]}`);
    expect("error" in summary).toBe(false);
    if ("error" in summary) return;
    const expected = Array.from({ length: depth }, (_, i) => `s${i}`)
      .concat("deep test")
      .join(" › ");
    expect(summary.tests[0].titlePath).toBe(expected);
    expect(summary.failureCauses[0].titlePath).toBe(expected);
  });
});
