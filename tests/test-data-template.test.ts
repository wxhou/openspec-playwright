import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import {
  makeUniqueValue,
  addCleanup,
  runCleanups,
} from "../templates/test-data.js";
import type { Cleanup } from "../templates/test-data.js";

describe("makeUniqueValue", () => {
  it("generates distinct values and keeps the base", () => {
    const values = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const value = makeUniqueValue("order");
      expect(value.startsWith("order-")).toBe(true);
      values.add(value);
    }
    expect(values.size).toBe(1000);
  });

  it("keeps a base with surrounding spaces intact", () => {
    expect(makeUniqueValue(" order ")).toMatch(/^ order -[0-9a-f-]{36}$/);
  });

  it("prefixes the run id when provided", () => {
    expect(makeUniqueValue("order", "run-1")).toMatch(/^run-1-order-[0-9a-f-]{36}$/);
  });

  it("omits the prefix for an empty run id", () => {
    expect(makeUniqueValue("order", "  ")).toMatch(/^order-[0-9a-f-]{36}$/);
  });

  it("rejects a run id with unsafe characters", () => {
    expect(() => makeUniqueValue("order", "run 1")).toThrow(/runId may contain only/);
    expect(() => makeUniqueValue("order", "run/1")).toThrow(/runId may contain only/);
  });

  it("rejects an empty or whitespace-only base", () => {
    expect(() => makeUniqueValue("")).toThrow(/non-empty/);
    expect(() => makeUniqueValue("   ")).toThrow(/non-empty/);
  });
});

describe("addCleanup", () => {
  it("rejects a value that is not a function", () => {
    const cleanups: Cleanup[] = [];
    expect(() => addCleanup(cleanups, null as unknown as Cleanup)).toThrow(/expected a function/);
    expect(cleanups).toHaveLength(0);
  });

  it("registers a function", () => {
    const cleanups: Cleanup[] = [];
    const fn = () => {};
    addCleanup(cleanups, fn);
    expect(cleanups).toEqual([fn]);
  });
});

describe("runCleanups", () => {
  it("runs in reverse registration order", async () => {
    const order: string[] = [];
    await runCleanups([
      () => {
        order.push("a");
      },
      () => {
        order.push("b");
      },
    ]);
    expect(order).toEqual(["b", "a"]);
  });

  it("attempts every action and aggregates all failures", async () => {
    const order: string[] = [];
    const cleanups: Cleanup[] = [
      () => {
        order.push("a");
        throw new Error("a failed");
      },
      () => {
        order.push("b");
        throw new Error("b failed");
      },
    ];

    let caught: unknown;
    try {
      await runCleanups(cleanups);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors.map((e) => (e as Error).message)).toEqual([
      "b failed",
      "a failed",
    ]);
    expect(order).toEqual(["b", "a"]);
  });

  it("does nothing for an empty list", async () => {
    await expect(runCleanups([])).resolves.toBeUndefined();
  });
});

describe("template content", () => {
  const source = readFileSync(
    fileURLToPath(new URL("../templates/test-data.ts", import.meta.url)),
    "utf-8",
  );

  it("exports the documented API", () => {
    expect(source).toMatch(/export function makeUniqueValue/);
    expect(source).toMatch(/export async function runCleanups/);
    expect(source).toMatch(/export function addCleanup/);
    expect(source).toContain("export const test");
    expect(source).toContain("export { expect }");
  });

  it("contains no example emails, phone numbers, or URLs", () => {
    expect(source).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(source).not.toMatch(/\b1[3-9]\d{9}\b/);
    expect(source).not.toMatch(/https?:\/\//);
  });
});
