/**
 * Claude Code Stop-hook stdin payload for `gate --hook`.
 *
 * Kept out of gate.ts (1500-line cap); parsing stays tolerant because a
 * hand-run `gate --hook` may have no stdin at all.
 */
import { readFileSync } from "fs";

export interface HookPayload {
  /** True when this stop is already the result of a previous block. */
  stop_hook_active?: boolean;
}

/** Claude Code writes the event payload to stdin; absent stdin means none. */
export function readHookPayload(): HookPayload {
  if (process.stdin.isTTY) return {};
  try {
    const raw = readFileSync(0, "utf-8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as HookPayload)
      : {};
  } catch {
    // No payload (or not JSON) is normal for a hand-run `gate --hook`.
    return {};
  }
}
