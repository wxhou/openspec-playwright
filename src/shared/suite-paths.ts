/**
 * Suite layout constants shared by detection, scaffolding, lifecycle commands
 * and the gate. The Web suite is the original Playwright target; the API
 * companion is a separate browserless suite with its own root and config.
 */
import { join } from "path";

export const WEB_SUITE_ROOT = join("tests", "playwright");
export const API_SUITE_ROOT = join("tests", "api");

export const API_SUITE_CONFIG = "playwright.api.config.ts";
export const API_SUITE_CLIENT = join(API_SUITE_ROOT, "api-client.ts");

/** Client marker; authoritative for companion detection. */
export const API_SUITE_MARKER = "openspec-pw:api-suite";

export const API_SUITE_BASE_URL_ENV = "E2E_API_BASE_URL";
export const API_SUITE_SERVER_COMMAND_ENV = "E2E_API_SERVER_COMMAND";
export const API_SUITE_PORT_ENV = "E2E_API_PORT";
export const API_SUITE_PORT_DEFAULT = 3100;

export const API_SUITE_TEST_RESULTS = join(API_SUITE_ROOT, "test-results");

export function suiteResultsDir(projectRoot: string, suiteRoot: string): string {
  return join(projectRoot, suiteRoot, "test-results");
}

export function suiteChangeDir(projectRoot: string, suiteRoot: string, change: string): string {
  return join(projectRoot, suiteRoot, "changes", change);
}
