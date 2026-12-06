import { describe, it, expect } from "vitest";
import { assertIframeWebViewMode } from "../src/miniprogram-runner/playwright/src/webViewFrame";

describe("mini-program webViewFrame", () => {
  it("rejects window mode with an actionable error", () => {
    expect(() => assertIframeWebViewMode(true)).toThrow(
      /webViewFrame\(\).*iframe.*webView\(\)/,
    );
    expect(() => assertIframeWebViewMode(false)).not.toThrow();
  });
});
