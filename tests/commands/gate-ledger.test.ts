import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import {
  buildLedger,
  ledgerPaths,
  validateLedgerOption,
  writeLedger,
  writeRunLedger,
  type Ledger,
  type LedgerRunInput,
} from "../../src/commands/gate-ledger.js";
import type {
  FailureCauseEntry,
  LedgerTest,
  PlaywrightReportSummary,
} from "../../src/commands/gate-report.js";

let root: string;

function write(rel: string, content: string) {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

const SPEC_FILE = "openspec/changes/demo/specs/web/spec.md";
const TEST_FILE = "tests/playwright/changes/demo/demo.spec.ts";

function entry(
  title: string,
  overrides: Partial<LedgerTest> = {},
): LedgerTest {
  return {
    title,
    file: TEST_FILE,
    status: "passed",
    attempts: 1,
    durationMs: 10,
    tags: [],
    ...overrides,
  };
}

function summary(
  tests: LedgerTest[],
  overrides: Partial<PlaywrightReportSummary> = {},
): PlaywrightReportSummary {
  return {
    flaky: [],
    realFailures: [],
    failureCauses: [],
    tests,
    total: tests.length,
    skipped: 0,
    fatalErrors: 0,
    ...overrides,
  };
}

function build(runs: LedgerRunInput[], status: "ok" | "unavailable" = "ok"): Ledger {
  return buildLedger({
    cwd: root,
    change: "demo",
    companion: false,
    runs,
    status,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-ledger-test-"));
  write(
    SPEC_FILE,
    [
      "# Spec",
      "",
      "### Requirement: r",
      "",
      "#### Scenario: login works @smoke",
      "- **WHEN** a",
      "",
      "#### Scenario: logout runs @logout",
      "- **WHEN** a",
      "",
      "#### Scenario: signing in",
      "- **WHEN** a",
      "",
      "#### Scenario: grouped case @describe-only",
      "- **WHEN** a",
      "",
      "#### Scenario: nobody covers this @absent",
      "- **WHEN** a",
      "",
    ].join("\n"),
  );
  write(
    TEST_FILE,
    [
      "test('login works @smoke', async () => {});",
      "test('logout runs', { tag: ['@logout'] }, async () => {});",
      "test('Signing in', async () => {});",
      "test.describe('group', { tag: ['@describe-only'] }, () => {",
      "  test('Grouped', async () => {});",
      "});",
      "",
    ].join("\n"),
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("ledger option validation", () => {
  it("is inert when the option is absent", () => {
    expect(validateLedgerOption(undefined, false, ["e2e"])).toBeNull();
    expect(validateLedgerOption(undefined, true, ["lint"])).toBeNull();
  });

  it("rejects hook mode and runs without e2e", () => {
    expect(validateLedgerOption("out/x", true, ["e2e"])).toContain("--hook");
    expect(validateLedgerOption("out/x", false, ["lint"])).toContain("e2e");
  });
});

describe("static-only scenario mapping", () => {
  it("separates mapped-not-run, not-run refs, and verified scenarios", () => {
    const change = "static";
    const spec = "openspec/changes/static/specs/web/spec.md";
    const testFile = "tests/playwright/changes/static/static.spec.ts";
    write(
      spec,
      [
        "# Spec",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: multi @multi",
        "- **WHEN** a",
        "",
        "#### Scenario: orphan scenario",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      testFile,
      [
        "test('multi first', { tag: ['@multi'] }, async () => {});",
        "test('multi second', { tag: ['@multi'] }, async () => {});",
        "test.describe('group', () => {",
        "  test('orphan scenario', async () => {});",
        "});",
        "",
      ].join("\n"),
    );
    const ledger = buildLedger({
      cwd: root,
      change,
      companion: false,
      runs: [
        {
          suite: "web",
          first: summary([
            entry("multi first", { file: testFile, tags: ["@multi"] }),
            entry("unrelated executed", { file: testFile }),
          ]),
        },
      ],
      status: "ok",
    });

    expect(ledger.summary).toMatchObject({
      scenarios: 2,
      mapped: 2,
      verified: 1,
      tests: 2,
      passed: 2,
    });
    const byName = new Map(ledger.scenarios.map((s) => [s.scenario, s]));
    const multi = byName.get("multi");
    expect(multi?.status).toBe("passed");
    expect(multi?.tests).toHaveLength(2);
    expect(multi?.tests.filter((t) => t.status === "not-run")).toEqual([
      expect.objectContaining({ title: "multi second", status: "not-run" }),
    ]);
    const orphan = byName.get("orphan scenario");
    expect(orphan?.status).toBe("mapped-not-run");
    expect(orphan?.tests).toEqual([
      expect.objectContaining({
        title: "orphan scenario",
        titlePath: "group › orphan scenario",
        status: "not-run",
      }),
    ]);
    expect(ledger.unmappedScenarios).toEqual([]);
    expect(ledger.tests.map((t) => t.title)).toEqual([
      "multi first",
      "unrelated executed",
    ]);
    expect(ledger.unmappedTests.map((t) => t.title)).toEqual(["unrelated executed"]);
  });

  it("does not count skipped-only scenarios as verified", () => {
    const change = "skipped";
    const testFile = "tests/playwright/changes/skipped/skipped.spec.ts";
    write(
      "openspec/changes/skipped/specs/web/spec.md",
      "# Spec\n\n### Requirement: r\n\n#### Scenario: later\n- **WHEN** a\n",
    );
    const ledger = buildLedger({
      cwd: root,
      change,
      companion: false,
      runs: [
        {
          suite: "web",
          first: summary([
            entry("later", { file: testFile, status: "skipped" }),
          ]),
        },
      ],
      status: "ok",
    });
    expect(ledger.scenarios[0].status).toBe("skipped");
    expect(ledger.summary).toMatchObject({ mapped: 1, verified: 0 });
  });

  it("still reports a scenario with no matching test as unmapped", () => {
    const change = "unmapped";
    write(
      "openspec/changes/unmapped/specs/web/spec.md",
      [
        "# Spec",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: absent scenario",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    const ledger = buildLedger({
      cwd: root,
      change,
      companion: false,
      runs: [
        {
          suite: "web",
          first: summary([entry("something else", { file: "tests/x.spec.ts" })]),
        },
      ],
      status: "ok",
    });
    expect(ledger.scenarios[0].status).toBe("unmapped");
    expect(ledger.summary.verified).toBe(0);
    expect(ledger.unmappedScenarios[0].scenario).toBe("absent scenario");
  });
});

describe("buildLedger", () => {
  it("maps scenarios by tags, options tags and exact titles", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("login works", { project: "chromium" }),
          entry("logout runs", { status: "flaky", attempts: 2, durationMs: 30 }),
          entry("Signing in", { status: "expected" }),
          entry("Grouped"),
          entry("Extra check"),
          entry("Windows path", {
            file: "tests\\playwright\\changes\\demo\\demo.spec.ts",
          }),
          entry("Outside", { file: resolve(root, "..", "outside.spec.ts") }),
        ]),
      },
    ]);

    expect(ledger.status).toBe("ok");
    expect(ledger.suites).toEqual(["web"]);
    expect(ledger.summary).toEqual({
      scenarios: 5,
      mapped: 3,
      verified: 1,
      tests: 6,
      passed: 4,
      failed: 0,
      flaky: 1,
      expected: 1,
      skipped: 0,
    });

    const byName = new Map(ledger.scenarios.map((s) => [s.scenario, s]));
    expect(byName.get("login works")?.status).toBe("passed");
    expect(byName.get("login works")?.tests[0]).toMatchObject({
      title: "login works",
      project: "chromium",
      status: "passed",
    });
    expect(byName.get("logout runs")?.status).toBe("flaky");
    expect(byName.get("signing in")?.status).toBe("expected");
    // The tag exists only on test.describe, so it must not map.
    expect(byName.get("grouped case")?.status).toBe("unmapped");
    expect(byName.get("nobody covers this")?.status).toBe("unmapped");

    expect(ledger.unmappedScenarios).toEqual([
      { scenario: "grouped case", reason: "keyword-only" },
      { scenario: "nobody covers this", reason: "no-match" },
    ]);
    expect(ledger.unmappedTests.map((t) => t.title)).toEqual([
      "Extra check",
      "Grouped",
      "Windows path",
    ]);
    expect(ledger.tests.find((t) => t.title === "Windows path")?.file).toBe(
      TEST_FILE,
    );
    expect(ledger.tests.find((t) => t.title === "Extra check")?.source).toBe(
      "report",
    );
    expect(ledger.tests.some((t) => t.title === "Outside")).toBe(false);
  });

  it("merges the rerun report and keeps its attribution", () => {
    const cause: FailureCauseEntry = {
      title: "login works",
      file: TEST_FILE,
      project: "chromium",
      cause: "timing",
      evidence: "Timeout 30000ms exceeded",
      advice: "raise the timeout",
      recovered: true,
    };
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("login works", {
            status: "failed",
            attempts: 1,
            durationMs: 100,
            project: "chromium",
          }),
        ]),
        retry: summary(
          [
            entry("login works", {
              status: "flaky",
              attempts: 2,
              durationMs: 200,
              project: "chromium",
            }),
          ],
          { failureCauses: [cause] },
        ),
      },
    ]);

    expect(ledger.tests).toEqual([
      {
        title: "login works",
        file: TEST_FILE,
        suite: "web",
        project: "chromium",
        status: "flaky",
        attempts: 3,
        durationMs: 300,
        cause: "timing",
        evidence: "Timeout 30000ms exceeded",
        advice: "raise the timeout",
      },
    ]);
  });

  it("marks a rerun recovery as flaky even when the rerun reports a plain pass", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("login works", { status: "failed" })]),
        retry: summary([entry("login works", { status: "passed" })]),
      },
    ]);
    expect(ledger.tests[0]).toMatchObject({
      status: "flaky",
      attempts: 2,
    });
    // No failureCauses entry means no attribution is invented.
    expect(ledger.tests[0]).not.toHaveProperty("cause");
    expect(ledger.tests[0]).not.toHaveProperty("evidence");
    expect(ledger.tests[0]).not.toHaveProperty("advice");
  });

  it("matches same-leaf tests across describes and keeps their tags", () => {
    write(
      SPEC_FILE,
      [
        "# Spec",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: create save @create",
        "- **WHEN** a",
        "",
        "#### Scenario: update save @update",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      TEST_FILE,
      [
        "test.describe('create', () => {",
        "  test('saves @create', async () => {});",
        "});",
        "test.describe('update', () => {",
        "  test('saves @update', async () => {});",
        "});",
        "",
      ].join("\n"),
    );
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("saves", {
            titlePath: "create › saves",
            tags: ["@create"],
            status: "passed",
          }),
          entry("saves", {
            titlePath: "update › saves",
            tags: ["@update"],
            status: "failed",
          }),
        ]),
      },
    ]);

    const byPath = new Map(ledger.tests.map((t) => [t.titlePath, t]));
    expect(byPath.get("create › saves")?.source).toBeUndefined();
    expect(byPath.get("update › saves")?.source).toBeUndefined();
    const byScenario = new Map(
      ledger.scenarios.map((s) => [s.scenario, s.status]),
    );
    expect(byScenario.get("create save")).toBe("passed");
    expect(byScenario.get("update save")).toBe("failed");
  });

  it("attributes same-titled tests in different describes separately", () => {
    const causes: FailureCauseEntry[] = [
      {
        title: "saves",
        file: TEST_FILE,
        titlePath: "create › saves",
        cause: "timing",
        evidence: "Timeout 30000ms exceeded",
        advice: "raise the timeout",
        recovered: true,
      },
      {
        title: "saves",
        file: TEST_FILE,
        titlePath: "update › saves",
        cause: "network",
        evidence: "ECONNRESET",
        advice: "check the server",
        recovered: true,
      },
    ];
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("saves", { titlePath: "create › saves", status: "failed" }),
          entry("saves", { titlePath: "update › saves", status: "failed" }),
        ]),
        retry: summary(
          [
            entry("saves", { titlePath: "create › saves", status: "passed" }),
            entry("saves", { titlePath: "update › saves", status: "passed" }),
          ],
          { failureCauses: causes },
        ),
      },
    ]);
    const byPath = new Map(ledger.tests.map((t) => [t.titlePath, t]));
    expect(byPath.get("create › saves")?.cause).toBe("timing");
    expect(byPath.get("update › saves")?.cause).toBe("network");
  });

  it("omits attribution when causes cannot be told apart", () => {
    const causes: FailureCauseEntry[] = [
      {
        title: "saves",
        file: TEST_FILE,
        cause: "timing",
        evidence: "first",
        advice: "a",
        recovered: true,
      },
      {
        title: "saves",
        file: TEST_FILE,
        cause: "network",
        evidence: "second",
        advice: "b",
        recovered: true,
      },
    ];
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("saves", { status: "failed" })]),
        retry: summary([entry("saves", { status: "passed" })], {
          failureCauses: causes,
        }),
      },
    ]);
    expect(ledger.tests[0].status).toBe("flaky");
    expect(ledger.tests[0]).not.toHaveProperty("cause");
  });

  it("is deterministic across identical builds", () => {
    const runs: LedgerRunInput[] = [
      {
        suite: "web",
        first: summary([
          entry("Zeta", { file: "tests/b.spec.ts" }),
          entry("alpha", { file: "tests/a.spec.ts" }),
        ]),
      },
    ];
    expect(build(runs)).toEqual(build(runs));
  });

  it("maps a report-only test by its report tags", () => {
    write(
      SPEC_FILE,
      [
        "# Spec",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: extra behavior @extra",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("Extra check", { tags: ["@extra"] })]),
      },
    ]);
    expect(ledger.scenarios[0].status).toBe("passed");
    expect(ledger.scenarios[0].tests[0].title).toBe("Extra check");
    expect(ledger.tests[0].source).toBe("report");
  });

  it("keeps a rerun that fails again as failed", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("login works", { status: "failed" })]),
        retry: summary([entry("login works", { status: "failed" })]),
      },
    ]);
    expect(ledger.tests[0]).toMatchObject({ status: "failed", attempts: 2 });
  });

  it("does not downgrade a first-run failure when the rerun skips it", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("login works", { status: "failed" })]),
        retry: summary([entry("login works", { status: "skipped" })]),
      },
    ]);
    expect(ledger.tests[0]).toMatchObject({ status: "failed", attempts: 2 });
  });

  it("keeps same-title tests from different describes apart", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("saves", { titlePath: "create › saves", status: "failed" }),
          entry("saves", { titlePath: "update › saves", status: "passed" }),
        ]),
      },
    ]);
    expect(ledger.tests.map((t) => [t.titlePath, t.status])).toEqual([
      ["create › saves", "failed"],
      ["update › saves", "passed"],
    ]);
  });

  it("keeps an unexecuted static sibling with the same leaf title as mapped-not-run", () => {
    write(
      SPEC_FILE,
      [
        "# Spec",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: saves",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      TEST_FILE,
      [
        "test.describe('create', () => {",
        "  test('saves', async () => {});",
        "});",
        "test.describe('update', () => {",
        "  test('saves', async () => {});",
        "});",
        "",
      ].join("\n"),
    );
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("saves", { titlePath: "create › saves", status: "passed" }),
        ]),
      },
    ]);
    expect(ledger.scenarios[0].status).toBe("passed");
    expect(ledger.scenarios[0].tests.map((t) => [t.titlePath, t.status])).toEqual([
      ["create › saves", "passed"],
      ["update › saves", "not-run"],
    ]);
  });

  it("resolves report files against the report rootDir", () => {
    const rootDir = join(root, "tests/playwright");
    const ledger = build([
      {
        suite: "web",
        first: summary(
          [entry("login works", { file: "changes/demo/demo.spec.ts" })],
          { rootDir },
        ),
      },
    ]);
    expect(ledger.tests[0].file).toBe(
      "tests/playwright/changes/demo/demo.spec.ts",
    );
  });

  it("omits tests whose rootDir lies outside the project", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("login works", { file: "demo.spec.ts" })], {
          rootDir: resolve(root, "..", "outside"),
        }),
      },
    ]);
    expect(ledger.tests).toEqual([]);
  });

  it("disambiguates duplicate titles through capability, requirement, and anchor", () => {
    write(
      SPEC_FILE,
      [
        "# Spec",
        "",
        "### Requirement: Board",
        "",
        "#### Scenario: Reopen a closed ticket",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      "openspec/changes/demo/specs/detail/spec.md",
      [
        "# Detail",
        "",
        "### Requirement: Detail",
        "",
        "#### Scenario: Reopen a closed ticket",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      TEST_FILE,
      [
        "// spec: web#Board",
        "test('Reopen a closed ticket', async () => {});",
        "",
      ].join("\n"),
    );
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("Reopen a closed ticket")]),
      },
    ]);
    const byCapability = new Map(
      ledger.scenarios.map((scenario) => [scenario.capability, scenario.status]),
    );
    expect(byCapability.get("web")).toBe("passed");
    expect(byCapability.get("detail")).toBe("unmapped");
  });

  it("keeps anchor bindings for same-leaf tests across describes", () => {
    write(
      SPEC_FILE,
      [
        "# Spec",
        "",
        "### Requirement: Board",
        "",
        "#### Scenario: Reopen ticket",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      "openspec/changes/demo/specs/detail/spec.md",
      [
        "# Detail",
        "",
        "### Requirement: Detail",
        "",
        "#### Scenario: Reopen ticket",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      TEST_FILE,
      [
        "test.describe('Board view', () => {",
        "  // spec: web#Board",
        "  test('Reopen ticket', async () => {});",
        "});",
        "test.describe('Detail view', () => {",
        "  // spec: detail#Detail",
        "  test('Reopen ticket', async () => {});",
        "});",
        "",
      ].join("\n"),
    );
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("Reopen ticket", {
            titlePath: "Board view › Reopen ticket",
            status: "passed",
          }),
          entry("Reopen ticket", {
            titlePath: "Detail view › Reopen ticket",
            status: "passed",
          }),
        ]),
      },
    ]);
    const byCapability = new Map(
      ledger.scenarios.map((scenario) => [scenario.capability, scenario.status]),
    );
    expect(byCapability.get("web")).toBe("passed");
    expect(byCapability.get("detail")).toBe("passed");
    expect(ledger.summary).toMatchObject({ scenarios: 2, mapped: 2, verified: 2 });
  });

  it("keeps title paths with different segment boundaries separate", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("b c", { titlePath: "a › b c", status: "passed" }),
          entry("c", { titlePath: "a b › c", status: "failed" }),
        ]),
      },
    ]);
    const byPath = new Map(ledger.tests.map((t) => [t.titlePath, t.status]));
    expect(byPath.get("a › b c")).toBe("passed");
    expect(byPath.get("a b › c")).toBe("failed");
    expect(ledger.tests).toHaveLength(2);
  });

  it("does not map scenarios from a tag shared by more than one scenario", () => {
    write(
      SPEC_FILE,
      [
        "# Spec",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: First smoke @smoke",
        "- **WHEN** a",
        "",
        "#### Scenario: Second smoke @smoke",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(TEST_FILE, "test('shared marker', { tag: ['@smoke'] }, async () => {});\n");
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("shared marker", { tags: ["@smoke"] })]),
      },
    ]);
    expect(ledger.scenarios.map((scenario) => scenario.status)).toEqual([
      "unmapped",
      "unmapped",
    ]);
    expect(ledger.summary.mapped).toBe(0);
  });

  it("keeps same-named scenarios in different specs apart", () => {
    write(
      SPEC_FILE,
      [
        "# A",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: shared @alpha",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    write(
      "openspec/changes/demo/specs/api/spec.md",
      [
        "# B",
        "",
        "### Requirement: r",
        "",
        "#### Scenario: shared @beta",
        "- **WHEN** a",
        "",
      ].join("\n"),
    );
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("one", { tags: ["@alpha"] })]),
      },
    ]);
    const bySpec = new Map(
      ledger.scenarios.map((scenario) => [scenario.spec, scenario.status]),
    );
    expect(bySpec.get("openspec/changes/demo/specs/api/spec.md")).toBe("unmapped");
    expect(bySpec.get("openspec/changes/demo/specs/web/spec.md")).toBe("passed");
  });

  it("keeps different projects as separate entries", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("login works", { project: "chromium" }),
          entry("login works", { project: "firefox" }),
        ]),
      },
    ]);
    expect(ledger.tests.map((t) => t.project)).toEqual(["chromium", "firefox"]);
  });

  it("orders tests by file, normalized title and project", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([
          entry("Zeta", { file: "tests/b.spec.ts" }),
          entry("alpha", { file: "tests/a.spec.ts" }),
          entry("Beta", { file: "tests/a.spec.ts" }),
        ]),
      },
    ]);
    expect(ledger.tests.map((t) => `${t.file}:${t.title}`)).toEqual([
      "tests/a.spec.ts:alpha",
      "tests/a.spec.ts:Beta",
      "tests/b.spec.ts:Zeta",
    ]);
  });
});

describe("ledgerPaths", () => {
  it("derives a json path and its markdown sibling", () => {
    expect(ledgerPaths("out/ledger")).toEqual({
      jsonPath: "out/ledger.json",
      mdPath: "out/ledger.md",
    });
    expect(ledgerPaths("out/ledger.json").jsonPath).toBe("out/ledger.json");
  });
});

describe("writeLedger", () => {
  function ledger(change = "demo"): Ledger {
    return { ...build([]), change };
  }

  it("writes both files and overwrites a previous ledger", () => {
    expect(writeLedger(root, "out/ledger", ledger("demo"))).toMatchObject({
      jsonPath: join(root, "out/ledger.json"),
      mdPath: join(root, "out/ledger.md"),
    });
    expect(JSON.parse(readFileSync(join(root, "out/ledger.json"), "utf-8")).change).toBe(
      "demo",
    );
    const md = readFileSync(join(root, "out/ledger.md"), "utf-8");
    expect(md).toContain("| Scenario | Status | Tests |");
    expect(md).toContain("## Unmapped scenarios");

    writeLedger(root, "out/ledger", ledger("other"));
    const overwritten = JSON.parse(
      readFileSync(join(root, "out/ledger.json"), "utf-8"),
    );
    expect(overwritten.change).toBe("other");
  });

  it("escapes pipes in rendered file paths", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("login works", { file: "tests/a|b.spec.ts" })]),
      },
    ]);
    writeLedger(root, "out/ledger", ledger);
    const md = readFileSync(join(root, "out/ledger.md"), "utf-8");
    expect(md).toContain("tests/a\\|b.spec.ts");
  });

  it("collapses newlines in rendered cells", () => {
    const ledger = build([
      {
        suite: "web",
        first: summary([entry("line1\nline2")]),
      },
    ]);
    writeLedger(root, "out/ledger", ledger);
    const md = readFileSync(join(root, "out/ledger.md"), "utf-8");
    expect(md).toContain("line1 line2");
    expect(md).not.toContain("line1\nline2");
  });

  it("treats a .json target as the json file itself", () => {
    const written = writeLedger(root, "out/ledger.json", ledger());
    expect(written).toMatchObject({
      jsonPath: join(root, "out/ledger.json"),
      mdPath: join(root, "out/ledger.md"),
    });
  });

  it("removes the json output when the markdown rename fails", () => {
    mkdirSync(join(root, "out/ledger.md"), { recursive: true });
    const written = writeLedger(root, "out/ledger", ledger());
    expect("error" in written).toBe(true);
    expect(existsSync(join(root, "out/ledger.json"))).toBe(false);
  });

  it("reports a write failure and leaves no partial pair", () => {
    write("blocked", "not a directory");
    const written = writeLedger(root, "blocked/ledger", ledger());
    expect("error" in written).toBe(true);
    expect(existsSync(join(root, "blocked.json"))).toBe(false);
    expect(existsSync(join(root, "blocked.md"))).toBe(false);
  });
});

describe("writeRunLedger", () => {
  function request(runs: LedgerRunInput[]) {
    return {
      cwd: root,
      change: "demo",
      companion: false,
      target: "out/ledger",
      runs,
    };
  }

  it("marks the ledger ok when every first report is present", () => {
    const written = writeRunLedger(
      request([{ suite: "web", first: summary([entry("login works")]) }]),
    );
    expect("error" in written).toBe(false);
    const ledger = JSON.parse(
      readFileSync(join(root, "out/ledger.json"), "utf-8"),
    ) as Ledger;
    expect(ledger.status).toBe("ok");
  });

  it("marks the ledger unavailable when a first report is missing", () => {
    writeRunLedger(
      request([{ suite: "web", firstError: "report file missing" }]),
    );
    const ledger = JSON.parse(
      readFileSync(join(root, "out/ledger.json"), "utf-8"),
    ) as Ledger;
    expect(ledger.status).toBe("unavailable");
    expect(ledger.reason).toContain("web: first-run report report file missing");
    expect(ledger.tests).toEqual([]);
  });

  it("marks the ledger unavailable when e2e never ran", () => {
    writeRunLedger({ ...request([]), e2e: { status: "skipped", reason: "no suite" } });
    const ledger = JSON.parse(
      readFileSync(join(root, "out/ledger.json"), "utf-8"),
    ) as Ledger;
    expect(ledger.status).toBe("unavailable");
    expect(ledger.reason).toBe("e2e skipped: no suite");
  });

  it("marks a usable first run with a failed rerun report unavailable", () => {
    writeRunLedger(
      request([
        {
          suite: "web",
          first: summary([entry("login works", { status: "failed" })]),
          retryError: "rerun did not run: timeout",
        },
      ]),
    );
    const ledger = JSON.parse(
      readFileSync(join(root, "out/ledger.json"), "utf-8"),
    ) as Ledger;
    expect(ledger.status).toBe("unavailable");
    expect(ledger.reason).toContain("rerun did not run: timeout");
    expect(ledger.tests[0]?.status).toBe("failed");
  });
});
