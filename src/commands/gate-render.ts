import type { GateReport } from "./gate.js";

export function renderHuman(report: GateReport, out: (line: string) => void): void {
  out("");
  out(`  OpenSpec Playwright gate — ${report.change ?? "(no change)"}`);
  out("");
  for (const c of report.checks) {
    const glyph =
      c.status === "pass"
        ? "✓"
        : c.status === "fail"
          ? "✗"
          : c.status === "skipped"
            ? "–"
            : "!";
    const ms = c.durationMs > 0 ? ` (${(c.durationMs / 1000).toFixed(1)}s)` : "";
    out(`  ${glyph} ${c.name.padEnd(9)} ${c.status}${ms}${c.reason ? ` — ${c.reason}` : ""}`);
  }
  out("");
  if (report.flaky && report.flaky.length > 0) {
    out("  Flaky E2E tests (failed on the first run, passed on rerun):");
    for (const f of report.flaky) {
      const label = f.title && f.title !== f.file ? `${f.title} — ${f.file}` : f.file;
      // Expected failures keep their existing flaky classification but are
      // not recoveries, so they carry neither a cause nor this label.
      const recovered = f.failed === 0 || f.cause !== undefined;
      const recovery = recovered ? "; recovered on rerun; cause unproven" : "";
      out(
        `    ${label} (${f.passed} pass / ${f.failed} fail${recovery})${f.trace ? `; trace: ${f.trace}` : ""}`,
      );
    }
    out("");
  }
  if (report.failureCauses && report.failureCauses.length > 0) {
    out("  Failure attribution (suspected):");
    for (const f of report.failureCauses) {
      const label = f.title && f.title !== f.file ? `${f.title} — ${f.file}` : f.file;
      out(`    ${label} — ${f.cause} — ${f.evidence}`);
      out(`      advice: ${f.advice}`);
    }
    out("");
  }
  if (report.flakeRunDir) {
    out(`  Flake evidence: ${report.flakeRunDir}`);
    out("");
  }
  if (report.flags.length > 0) {
    out("  Review these before trusting a green gate:");
    for (const f of report.flags) {
      out(`    ${f.path}${f.reason ? `  — ${f.reason}` : `  +${f.added}/-${f.removed}`}`);
    }
    out("");
  }
  const t = report.totals;
  out(
    `  ${t.pass} passed, ${t.fail} failed, ${t.skipped} skipped, ${t.error} undecidable`,
  );
  out(`  Verdict: ${report.verdict.toUpperCase()}`);
  out("");
}
