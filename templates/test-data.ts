/**
 * Test data isolation for E2E tests.
 *
 * Generate unique values per test and register cleanup actions that run in
 * reverse order when the test ends, including when it fails.
 *
 * Business objects are NOT created here: pass a base name and let the test
 * create the entity through the UI or API. This file must stay free of
 * domain data.
 */
import { randomUUID } from "node:crypto";
import { test as base, expect } from "@playwright/test";

export type Cleanup = () => Promise<void> | void;

const RUN_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Return `<runId>-<base>-<uuid>` (the prefix is omitted when `runId` is
 * absent). Uniqueness comes from the UUID; `runId` only groups values for
 * cross-test cleanup. `runId` must be a safe token so it cannot smuggle
 * separators or quotes into generated values. Surrounding whitespace in
 * `base` is ignored.
 */
export function makeUniqueValue(base: string, runId?: string): string {
  const trimmedBase = base.trim();
  if (trimmedBase === "") {
    throw new Error("makeUniqueValue: base must be a non-empty string");
  }
  let prefix = "";
  if (runId !== undefined && runId.trim() !== "") {
    const trimmed = runId.trim();
    if (!RUN_ID_PATTERN.test(trimmed)) {
      throw new Error(
        "makeUniqueValue: runId may contain only letters, digits, '.', '_' and '-'",
      );
    }
    prefix = `${trimmed}-`;
  }
  return `${prefix}${trimmedBase}-${randomUUID()}`;
}

function runIdFromEnv(): string | undefined {
  const value = process.env.E2E_RUN_ID;
  if (value === undefined || value.trim() === "") return undefined;
  const trimmed = value.trim();
  if (!RUN_ID_PATTERN.test(trimmed)) {
    throw new Error(
      `E2E_RUN_ID may contain only letters, digits, '.', '_' and '-' (got "${trimmed}")`,
    );
  }
  return trimmed;
}

/** Register a cleanup action; reject values that are not callable. */
export function addCleanup(cleanups: Cleanup[], fn: Cleanup): void {
  if (typeof fn !== "function") {
    throw new Error("onCleanup: expected a function");
  }
  cleanups.push(fn);
}

/**
 * Run every cleanup in reverse registration order. All actions are attempted
 * even when one fails; failures are aggregated so none is silently swallowed.
 */
export async function runCleanups(cleanups: readonly Cleanup[]): Promise<void> {
  const errors: unknown[] = [];
  for (let i = cleanups.length - 1; i >= 0; i--) {
    try {
      await cleanups[i]();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      `test data cleanup failed (${errors.length} action${errors.length === 1 ? "" : "s"})`,
    );
  }
}

export interface DataApi {
  /** Unique value for this test attempt. */
  unique(base: string): string;
  /** Cleanup action, run in reverse order after the test. */
  onCleanup(fn: Cleanup): void;
}

export const test = base.extend<{ data: DataApi }>({
  // Depend on `request` purely for teardown order: Playwright disposes a
  // fixture's dependencies after the fixture itself, so cleanups may still
  // call the API after the test body (including on failure) has finished.
  data: async ({ request }, use) => {
    void request;
    const runId = runIdFromEnv();
    const cleanups: Cleanup[] = [];
    await use({
      unique: (base) => makeUniqueValue(base, runId),
      onCleanup: (fn) => addCleanup(cleanups, fn),
    });
    await runCleanups(cleanups);
  },
});

export { expect };
