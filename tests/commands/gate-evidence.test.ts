import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  collectLedgerEvidence,
  formatGateCommand,
} from "../../src/commands/gate-evidence.js";
import { writeLedger, type Ledger } from "../../src/commands/gate-ledger.js";

let root: string;
let outside: string;

function write(rel: string, content: string): string {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
  return full;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-evidence-test-"));
  outside = mkdtempSync(join(tmpdir(), "gate-evidence-outside-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe("gate command formatting", () => {
  it("quotes change names with spaces or shell characters", () => {
    expect(
      formatGateCommand("my change;rm -rf", { only: "e2e", ledger: "out/ledger" }),
    ).toBe(
      "openspec-pw gate 'my change;rm -rf' --only e2e --ledger out/ledger",
    );
  });

  it("keeps expansions, quotes and newlines literal in quoted arguments", () => {
    expect(
      formatGateCommand("x$HOME `id` 'quoted'\nline", { coverageMin: "90" }),
    ).toBe(
      "openspec-pw gate 'x$HOME `id` '\\''quoted'\\''\nline' --coverage-min 90",
    );
  });
});

describe("ledger evidence", () => {
  it("records bounded, project-relative evidence and omits outside paths", () => {
    const spec = write(
      "openspec/changes/demo/specs/web/spec.md",
      "# Spec\n\n#### Scenario: login\n- **WHEN** a\n",
    );
    write("openspec/changes/demo/specs/core/spec.md", "# Core\n");
    const report = write("tmp/run-1/first/report.json", "{}");
    mkdirSync(join(outside, "first"), { recursive: true });
    writeFileSync(join(outside, "first/report.json"), "{}");

    const evidence = collectLedgerEvidence({
      cwd: root,
      change: "demo",
      command: formatGateCommand("demo", {
        only: "e2e",
        ledger: "out/ledger",
        requireVerified: true,
      }),
      verdict: "pass",
      checks: [
        { name: "e2e", status: "pass", exitCode: 0, durationMs: 5 },
        {
          name: "lint",
          status: "skipped",
          exitCode: null,
          durationMs: 0,
          reason: "not selected",
        },
      ],
      runDirs: [join(root, "tmp/run-1"), outside],
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      toolVersion: "1.2.3",
      readGit: () => ({ commit: "abc123", dirty: true }),
    });

    expect(evidence).toEqual({
      generatedAt: "2026-12-22T12:00:00.000Z",
      toolVersion: "1.2.3",
      command:
        "openspec-pw gate demo --only e2e --ledger out/ledger --require-verified",
      git: { commit: "abc123", dirty: true },
      specs: [
        {
          path: "openspec/changes/demo/specs/core/spec.md",
          sha256: createHash("sha256").update("# Core\n").digest("hex"),
        },
        {
          path: "openspec/changes/demo/specs/web/spec.md",
          sha256: createHash("sha256")
            .update(readFileSync(spec))
            .digest("hex"),
        },
      ],
      reports: ["tmp/run-1/first/report.json"],
      artifacts: ["tmp/run-1"],
      gate: {
        verdict: "pass",
        checks: [
          { name: "e2e", status: "pass", exitCode: 0, durationMs: 5 },
          {
            name: "lint",
            status: "skipped",
            exitCode: null,
            durationMs: 0,
            reason: "not selected",
          },
        ],
      },
    });
    expect(evidence.reports).not.toContain(report);
    expect(JSON.stringify(evidence)).not.toContain(outside);
  });

  it("changes the spec hash when the delta spec changes", () => {
    write("openspec/changes/demo/specs/web/spec.md", "# One\n");
    const input = {
      cwd: root,
      change: "demo",
      command: "openspec-pw gate demo --ledger out/ledger",
      verdict: "pass" as const,
      checks: [],
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      toolVersion: "1.2.3",
      readGit: () => ({}),
    };
    const first = collectLedgerEvidence(input);
    write("openspec/changes/demo/specs/web/spec.md", "# Two\n");
    const second = collectLedgerEvidence(input);
    expect(first.specs[0].sha256).not.toBe(second.specs[0].sha256);
    expect(first).not.toHaveProperty("git");
  });

  it("marks specs over the read limit as unhashed", () => {
    write(
      "openspec/changes/demo/specs/web/spec.md",
      "x".repeat(1024 * 1024 + 1),
    );
    const evidence = collectLedgerEvidence({
      cwd: root,
      change: "demo",
      command: "openspec-pw gate demo --ledger out/ledger",
      verdict: "pass",
      checks: [],
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      toolVersion: "1.2.3",
      readGit: () => ({}),
    });
    expect(evidence.specs).toEqual([
      { path: "openspec/changes/demo/specs/web/spec.md", sha256: null },
    ]);
  });

  it("marks truncated spec enumeration on the recorded command", () => {
    write("openspec/changes/demo/specs/a.md", "# A\n");
    write("openspec/changes/demo/specs/b.md", "# B\n");
    write("openspec/changes/demo/specs/c.md", "# C\n");
    const evidence = collectLedgerEvidence({
      cwd: root,
      change: "demo",
      command: "openspec-pw gate demo --ledger out/ledger",
      verdict: "pass",
      checks: [],
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      toolVersion: "1.2.3",
      readGit: () => ({}),
      maxSpecEntries: 2,
    });
    expect(evidence.specs).toEqual([
      { path: "openspec/changes/demo/specs/a.md", sha256: expect.any(String) },
      { path: "openspec/changes/demo/specs/b.md", sha256: expect.any(String) },
    ]);
    expect(evidence.command).toBe(
      "openspec-pw gate demo --ledger out/ledger # spec list truncated",
    );
  });

  it("writes evidence to JSON and Markdown", () => {
    const evidence = collectLedgerEvidence({
      cwd: root,
      change: "demo",
      command: "openspec-pw gate demo --only e2e --ledger out/ledger",
      verdict: "fail",
      checks: [
        {
          name: "e2e",
          status: "fail",
          exitCode: 1,
          durationMs: 12,
          reason: "verified scenarios 0/1",
        },
      ],
      now: () => new Date("2026-12-22T12:00:00.000Z"),
      toolVersion: "1.2.3",
      readGit: () => ({ commit: "abc123", dirty: false }),
    });
    const ledger: Ledger = {
      change: "demo",
      status: "ok",
      suites: ["web"],
      summary: {
        scenarios: 0,
        mapped: 0,
        verified: 0,
        tests: 0,
        passed: 0,
        failed: 0,
        flaky: 0,
        expected: 0,
        skipped: 0,
      },
      scenarios: [],
      tests: [],
      evidence,
      unmappedScenarios: [],
      unmappedTests: [],
    };
    const written = writeLedger(root, "out/ledger", ledger);
    expect("jsonPath" in written).toBe(true);
    const json = JSON.parse(readFileSync(join(root, "out/ledger.json"), "utf-8"));
    expect(json.evidence).toEqual(evidence);
    const markdown = readFileSync(join(root, "out/ledger.md"), "utf-8");
    expect(markdown).toContain("## Evidence");
    expect(markdown).toContain("- Tool version: 1.2.3");
    expect(markdown).toContain("- Git: commit abc123, dirty no");
    expect(markdown).toContain("- Gate verdict: fail");
    expect(markdown).toContain("e2e: fail — verified scenarios 0/1");
  });
});
