import { describe, it, expect } from "vitest";
import {
  ROUTE_DONE_DELAY,
  routeDoneDelay,
} from "../src/miniprogram-runner/core/src/runtime/host/routeDone";

describe("mini-program routeDone timing", () => {
  it("fires immediately when no page transition runs", () => {
    expect(routeDoneDelay("appLaunch", true)).toBe(0);
    expect(routeDoneDelay("navigateTo", false)).toBe(0);
    expect(routeDoneDelay("redirectTo", true)).toBe(0);
    expect(routeDoneDelay("reLaunch", true)).toBe(0);
    expect(routeDoneDelay("switchTab", true)).toBe(0);
    expect(routeDoneDelay("navigateTo", undefined)).toBe(0);
  });

  it("waits for the transition on animated push and pop", () => {
    expect(routeDoneDelay("navigateTo", true)).toBe(ROUTE_DONE_DELAY);
    expect(routeDoneDelay("navigateBack", true)).toBe(ROUTE_DONE_DELAY);
  });
});
