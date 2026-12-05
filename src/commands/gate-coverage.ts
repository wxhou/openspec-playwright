/**
 * Option validation and argument assembly for the gate's coverage check.
 *
 * Kept out of gate.ts (1500-line cap) and out of scenario-map.ts, which only
 * owns scenario matching.
 */

/**
 * `--require-mapped` cannot run inside the Stop hook: a cached verdict and the
 * `stop_hook_active` escape both return before option validation.
 */
export function rejectHookRequireMapped(
  hookMode: boolean,
  enabled: boolean | undefined,
  err: (line: string) => void,
): boolean {
  if (!hookMode || enabled !== true) return false;
  err("  gate: --require-mapped is not supported with --hook");
  return true;
}

/** A threshold or the strict mapping both make the coverage check meaningful. */
export function shouldRunCoverage(coverageMin?: string, enabled?: boolean): boolean {
  return coverageMin !== undefined || enabled === true;
}

export function coverageArgs(
  change: string,
  coverageMin?: string,
  enabled?: boolean,
): string[] {
  const args = ["coverage"];
  if (change) args.push(change);
  if (coverageMin !== undefined) args.push("--fail-under", coverageMin);
  if (enabled === true) args.push("--require-mapped");
  return args;
}
