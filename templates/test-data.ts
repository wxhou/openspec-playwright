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

/**
 * Return `<runId>-<base>-<uuid>` (the prefix is omitted when `runId` is
 * absent). Uniqueness comes from the UUID; `runId` only groups values for
 * cross-test cleanup.
 */
export function makeUniqueValue(base: string, runId = process.env.E2E_RUN_ID): string {
  if (base.trim() === "") {
    throw new Error("makeUniqueValue: base must be a non-empty string");
  }
  const prefix = runId && runId.trim() !== "" ? `${runId.trim()}-` : "";
  return `${prefix}${base}-${randomUUID()}`;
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
  data: async ({}, use) => {
    const cleanups: Cleanup[] = [];
    await use({
      unique: (base) => makeUniqueValue(base),
      onCleanup: (fn) => addCleanup(cleanups, fn),
    });
    await runCleanups(cleanups);
  },
});

export { expect };
