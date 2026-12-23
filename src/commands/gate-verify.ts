import type { CheckResult } from "./gate.js";
import type { Ledger } from "./gate-ledger.js";

export interface GateVerification {
  scenarios: number;
  verified: number;
  status: "pass" | "fail" | "unavailable";
}

export function validateRequireVerifiedOption(
  requireVerified: boolean | undefined,
  hookMode: boolean,
  checks: readonly string[],
): string | null {
  if (requireVerified !== true) return null;
  if (hookMode) return "--require-verified is not supported with --hook";
  if (!checks.includes("e2e")) return "--require-verified requires the e2e check";
  return null;
}

export function applyRequireVerified(
  results: CheckResult[],
  ledger: Ledger,
): GateVerification {
  const scenarios = ledger.summary.scenarios;
  const verified = ledger.summary.verified;
  if (scenarios === 0) {
    return { scenarios, verified, status: "pass" };
  }
  const index = results.findIndex((result) => result.name === "e2e");
  if (index < 0) {
    results.push({
      name: "e2e",
      status: "error",
      exitCode: null,
      durationMs: 0,
      reason: `scenario verification unavailable: ${ledger.reason ?? "e2e did not run"}`,
    });
    return { scenarios, verified, status: "unavailable" };
  }
  const current = results[index];
  if (ledger.status === "unavailable") {
    results[index] = {
      ...current,
      status: "error",
      exitCode: null,
      reason: `scenario verification unavailable: ${ledger.reason ?? "ledger unavailable"}`,
    };
    return { scenarios, verified, status: "unavailable" };
  }
  if (verified < scenarios) {
    const summary = `verified scenarios ${verified}/${scenarios}`;
    const reason = current.reason
      ? current.reason.includes(summary)
        ? current.reason
        : `${current.reason}; ${summary}`
      : summary;
    results[index] = { ...current, status: "fail", exitCode: 1, reason };
    return { scenarios, verified, status: "fail" };
  }
  return { scenarios, verified, status: "pass" };
}
