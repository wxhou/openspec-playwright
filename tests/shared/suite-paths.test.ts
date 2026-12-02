import { describe, it, expect } from "vitest";
import { join } from "path";
import {
  API_SUITE_BASE_URL_ENV,
  API_SUITE_CLIENT,
  API_SUITE_CONFIG,
  API_SUITE_MARKER,
  API_SUITE_PORT_DEFAULT,
  API_SUITE_PORT_ENV,
  API_SUITE_ROOT,
  API_SUITE_SERVER_COMMAND_ENV,
  API_SUITE_TEST_RESULTS,
  WEB_SUITE_ROOT,
  suiteChangeDir,
  suiteResultsDir,
} from "../../src/shared/suite-paths.js";

describe("suite paths", () => {
  it("keeps the Web and API roots separate", () => {
    expect(WEB_SUITE_ROOT).toBe(join("tests", "playwright"));
    expect(API_SUITE_ROOT).toBe(join("tests", "api"));
    expect(API_SUITE_CLIENT).toBe(join("tests", "api", "api-client.ts"));
    expect(API_SUITE_TEST_RESULTS).toBe(join("tests", "api", "test-results"));
    expect(API_SUITE_CONFIG).toBe("playwright.api.config.ts");
  });

  it("exposes the companion marker and dedicated origin variables", () => {
    expect(API_SUITE_MARKER).toBe("openspec-pw:api-suite");
    expect(API_SUITE_BASE_URL_ENV).toBe("E2E_API_BASE_URL");
    expect(API_SUITE_SERVER_COMMAND_ENV).toBe("E2E_API_SERVER_COMMAND");
    expect(API_SUITE_PORT_ENV).toBe("E2E_API_PORT");
    expect(API_SUITE_PORT_DEFAULT).toBe(3100);
  });

  it("resolves change and result directories under a suite root", () => {
    const root = join("project");
    expect(suiteChangeDir(root, API_SUITE_ROOT, "demo")).toBe(
      join(root, "tests", "api", "changes", "demo"),
    );
    expect(suiteResultsDir(root, WEB_SUITE_ROOT)).toBe(
      join(root, "tests", "playwright", "test-results"),
    );
  });
});
