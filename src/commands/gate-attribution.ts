/**
 * Deterministic suspected-cause attribution for failed E2E attempts.
 *
 * Pure input-to-label mapping: no file access, no model calls. The gate treats
 * the result as advisory — it never changes a verdict or an exit code.
 */

export type FailureCause =
  | "timing"
  | "network"
  | "environment"
  | "test-data"
  | "product"
  | "test-code"
  | "unknown";

export interface FailureAttribution {
  cause: FailureCause;
  /** First non-empty line of the original error, escapes stripped and truncated. */
  evidence: string;
  advice: string;
}

const ANSI_ESCAPE =
  /\u001b\[[0-?]*[ -/]*[@-~]|\u009b[0-?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const EVIDENCE_MAX = 200;

const ADVICE: Record<FailureCause, string> = {
  timing: "use a web-first assertion or wait for an explicit condition",
  network: "check API availability, mocking, or retry policy",
  environment: "fix the runtime environment or reinstall dependencies and browsers",
  "test-data": "isolate data, use unique fixtures, and clean up",
  product: "review as a possible product defect",
  "test-code": "narrow the locator to a single element",
  unknown: "inspect the raw evidence; cause is unknown",
};

// Order matters: infrastructure and timeout signals beat assertion-derived
// ones, and `product` is the broadest bucket before the unknown fallback.
const RULES: Array<{ cause: FailureCause; pattern: RegExp }> = [
  {
    cause: "environment",
    pattern:
      /(Executable doesn't exist|browserType\.launch|EACCES|EPERM|ENOSPC|Cannot find module|is not installed)/i,
  },
  {
    cause: "timing",
    pattern:
      /(TimeoutError|Timeout(?: of)? \d+ms exceeded|timeout of \d+ms\b|waiting for .* to (be|become))/i,
  },
  {
    cause: "network",
    pattern:
      /(net::ERR_|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN|UND_ERR_|fetch failed|socket hang up)/i,
  },
  {
    cause: "test-data",
    pattern: /(duplicate key|unique constraint|E11000|409 Conflict)/i,
  },
  {
    cause: "test-code",
    pattern: /(strict mode violation|resolved to \d+ elements|locator.*(ambiguous|multiple elements))/i,
  },
  {
    cause: "product",
    pattern:
      /(Expected|Received|expect\(|toHave|toBe|toEqual|assertion failed|unexpected(?:ly)?[^\n]{0,30}?\bstatus(?: code)?\b[^\n]{0,10}?\b[45]\d\d\b|\b[45]\d\d\s+(?:internal server error|bad request|unauthorized|forbidden|not found|method not allowed|not acceptable|unprocessable|too many requests|bad gateway|service unavailable|gateway timeout))/i,
  },
];

function firstLine(text: string): string {
  // Blank leading lines must not hide the error; a bare `\r` rewrites the
  // line on a terminal, so keep the text after the last one.
  const line =
    text
      .replace(ANSI_ESCAPE, "")
      .split(/\r\n|\n/)
      .map((part) => {
        const visible = part.slice(part.lastIndexOf("\r") + 1);
        return visible.replace(CONTROL_CHARS, "").trim();
      })
      .find((part) => part.length > 0) ?? "";
  // Slice by code point so truncation never emits a lone surrogate.
  const chars = Array.from(line);
  return chars.length > EVIDENCE_MAX
    ? `${chars.slice(0, EVIDENCE_MAX - 3).join("")}...`
    : line;
}

/**
 * Classify one error text. `fallbackEvidence` describes the anomaly when the
 * report carries no readable error (for example an unexpected pass).
 */
export function classifyFailure(
  text: string | undefined,
  fallbackEvidence: string,
): FailureAttribution {
  const cleaned = (text ?? "").replace(ANSI_ESCAPE, "");
  const evidence = firstLine(cleaned) || fallbackEvidence;
  if (!cleaned.trim()) {
    return { cause: "unknown", evidence, advice: ADVICE.unknown };
  }
  for (const rule of RULES) {
    if (rule.pattern.test(cleaned)) {
      return { cause: rule.cause, evidence, advice: ADVICE[rule.cause] };
    }
  }
  return { cause: "unknown", evidence, advice: ADVICE.unknown };
}
