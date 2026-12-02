// openspec-pw:api-suite
import { defineConfig } from '@playwright/test';
import { join } from 'path';
// @config-dir-import

// API companion config: browserless and isolated from the Web suite. It reads
// only E2E_API_BASE_URL / E2E_API_SERVER_COMMAND / E2E_API_PORT — never the
// Web BASE_URL, E2E_SERVER_COMMAND or PORT.
//
// @config-dir: the scaffolder replaces this line with __dirname (CJS) or
// import.meta.url (ESM) so --config works from any cwd.
const configDir = process.cwd();

const trimmed = (value: string | undefined) => (value ?? '').trim();
const baseUrl = trimmed(process.env.E2E_API_BASE_URL);
const serverCommand = trimmed(process.env.E2E_API_SERVER_COMMAND);
const parsedPort = Number(trimmed(process.env.E2E_API_PORT) || '3100');
const port =
  Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : 3100;

if (!baseUrl && !serverCommand) {
  throw new Error(
    '[openspec-pw] Missing API origin: set E2E_API_BASE_URL for an external API, or E2E_API_SERVER_COMMAND to let Playwright start a local API. The Web BASE_URL / E2E_SERVER_COMMAND / PORT are intentionally not used by this suite.',
  );
}

export default defineConfig({
  testDir: join(configDir, 'tests', 'api'),
  outputDir: join(configDir, 'tests', 'api', 'test-results'),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? (parseInt(process.env.PW_WORKERS || '4') || 4) : undefined,
  reporter: 'list',

  use: {
    baseURL: baseUrl || `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },

  // An explicit external origin wins and starts nothing. A local command owns
  // the dedicated API port; reuse is disabled so a stale Web server on the
  // same port can never satisfy the suite silently.
  webServer: baseUrl
    ? undefined
    : {
        command: serverCommand ?? '',
        cwd: configDir,
        port,
        timeout: 120000,
        reuseExistingServer: false,
        env: { E2E_API_PORT: String(port), PORT: String(port) },
      },
});
