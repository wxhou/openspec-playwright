import { describe, it, expect } from "vitest";
import { classifyFailure } from "../../src/commands/gate-attribution.js";

const fallback = "no readable error";

describe("classifyFailure", () => {
  it("attributes a Playwright timeout to timing", () => {
    const result = classifyFailure(
      "TimeoutError: locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for locator('button')",
      fallback,
    );
    expect(result.cause).toBe("timing");
    expect(result.evidence).toContain("TimeoutError");
    expect(result.advice).toContain("web-first assertion");
  });

  it("attributes test-level and hook timeouts to timing", () => {
    for (const text of [
      "Test timeout of 30000ms exceeded.",
      "'beforeEach' hook timeout of 30000ms exceeded.",
      "Tearing down \"after each\" exceeded the test timeout of 30000ms.",
    ]) {
      expect(classifyFailure(text, fallback).cause).toBe("timing");
    }
  });

  it("attributes connection failures to network", () => {
    for (const text of [
      "Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:3000",
      "Error: connect ETIMEDOUT 10.0.0.1:443",
      "Error: connect ENETUNREACH 10.0.0.1:443",
      "Error: connect EHOSTUNREACH 10.0.0.1:443",
    ]) {
      expect(classifyFailure(text, fallback).cause).toBe("network");
    }
  });

  it("attributes a missing browser to environment", () => {
    const result = classifyFailure(
      "browserType.launch: Executable doesn't exist at /ms-playwright/chromium/chrome",
      fallback,
    );
    expect(result.cause).toBe("environment");
  });

  it("attributes a unique-key conflict to test-data", () => {
    const result = classifyFailure(
      "Error: E11000 duplicate key error collection: app.users index: email_1",
      fallback,
    );
    expect(result.cause).toBe("test-data");
  });

  it("attributes an explicit HTTP conflict to test-data", () => {
    const result = classifyFailure(
      "Error: apiRequestContext.post: 409 Conflict",
      fallback,
    );
    expect(result.cause).toBe("test-data");
  });

  it("attributes an assertion mismatch to product", () => {
    const result = classifyFailure(
      'Error: expect(received).toHaveText(expected)\n\nExpected: "Welcome"\nReceived: "Login"',
      fallback,
    );
    expect(result.cause).toBe("product");
  });

  it("attributes an unexpected status code to product", () => {
    const result = classifyFailure("Error: Unexpected HTTP status 503", fallback);
    expect(result.cause).toBe("product");
  });

  it("attributes a native HTTP status reason to product", () => {
    for (const text of [
      "apiRequestContext.get: 500 Internal Server Error",
      "Error: apiRequestContext.post: 503 Service Unavailable",
      "Error: APIResponse: 502 Bad Gateway",
    ]) {
      expect(classifyFailure(text, fallback).cause).toBe("product");
    }
  });

  it("keeps assertion text ahead of the conflict rule", () => {
    const result = classifyFailure(
      'Expected: "User already exists"',
      fallback,
    );
    expect(result.cause).toBe("product");
  });

  it("does not treat a bare 409 as a data conflict", () => {
    const result = classifyFailure("Error: api returned 409", fallback);
    expect(result.cause).toBe("unknown");
  });

  it("attributes an ambiguous locator to test-code", () => {
    const result = classifyFailure(
      "Error: strict mode violation: locator('button') resolved to 2 elements",
      fallback,
    );
    expect(result.cause).toBe("test-code");
  });

  it("falls back to unknown without inventing a cause", () => {
    const result = classifyFailure("Error: something odd happened", fallback);
    expect(result.cause).toBe("unknown");
    expect(result.evidence).toBe("Error: something odd happened");
    expect(result.advice).toContain("cause is unknown");
  });

  it("keeps timeout ahead of locator signals", () => {
    const result = classifyFailure(
      "TimeoutError: locator.click: Timeout 30000ms exceeded. waiting for locator('button') resolved to 2 elements",
      fallback,
    );
    expect(result.cause).toBe("timing");
  });

  it("uses the fallback evidence when the report has no text", () => {
    const result = classifyFailure(undefined, "unexpected pass");
    expect(result.cause).toBe("unknown");
    expect(result.evidence).toBe("unexpected pass");
  });

  it("skips blank leading lines in the evidence", () => {
    const result = classifyFailure("\n \nError: API returned garbage", fallback);
    expect(result.evidence).toBe("Error: API returned garbage");
  });

  it("strips non-SGR escapes and keeps the rewritten last line", () => {
    const result = classifyFailure(
      "\u001b[2Jprogress 10%\r\u001b[31mError\u001b[0m: boom",
      fallback,
    );
    expect(result.evidence).toBe("Error: boom");
    expect(result.evidence).not.toContain("\u001b");
    expect(result.evidence).not.toContain("\r");
  });

  it("strips ANSI, keeps one line and truncates long evidence", () => {
    const long = `\u001b[31mError: boom\u001b[0m ${"x".repeat(300)}\nsecond line`;
    const result = classifyFailure(long, fallback);
    expect(result.evidence.startsWith("Error: boom")).toBe(true);
    expect(result.evidence).not.toContain("\n");
    expect(result.evidence).not.toContain("second line");
    expect(result.evidence.length).toBeLessThanOrEqual(200);
  });

  it("truncates without splitting surrogate pairs", () => {
    const result = classifyFailure("😀".repeat(201), fallback);
    expect(result.evidence.endsWith("...")).toBe(true);
    for (const ch of result.evidence) {
      if (ch.length !== 1) continue;
      const code = ch.charCodeAt(0);
      expect(code >= 0xd800 && code <= 0xdfff).toBe(false);
    }
  });
});
