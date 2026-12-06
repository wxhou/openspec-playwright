import { describe, it, expect } from "vitest";
import {
  ROUTE_DONE_DELAY,
  routeDoneDelay,
} from "../src/miniprogram-runner/core/src/runtime/host/routeDone";

describe("mini-program routeDone timing", () => {
  it("fires immediately when no page transition runs", () => {
    expect(routeDoneDelay(false)).toBe(0);
  });

  it("waits for an actual transition", () => {
    expect(routeDoneDelay(true)).toBe(ROUTE_DONE_DELAY);
  });
});
