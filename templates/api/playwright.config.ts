import { defineConfig } from '@playwright/test';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

// API-only config: no browser projects, no browser binaries. The request
// fixture and `APIRequestContext` cover every test in this target.
//
// Startup matrix (stack-agnostic): BASE_URL -> external service;
// E2E_SERVER_COMMAND -> run that shell command; project-root npm
// start/serve/dev -> run it; otherwise no webServer. Blank values count as
// unset, because CI renders an unconfigured secret as an empty string.
const projectRoot = process.cwd();
const pkgPath = join(projectRoot, 'package.json');
// An unreadable manifest must not break `BASE_URL` / `E2E_SERVER_COMMAND`
// modes; it only means there are no npm scripts to fall back on (the same
// handling `resolveApiStartup` uses for doctor).
let scripts: Record<string, string> = {};
try {
  const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf-8')) : {};
  scripts = pkg?.scripts ?? {};
} catch {
  scripts = {};
}

const trimmed = (value: string | undefined) => (value ?? '').trim();
const baseUrlEnv = trimmed(process.env.BASE_URL);
const parsedPort = Number(trimmed(process.env.PORT) || '3000');
const port =
  Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : 3000;
const serverCommand = trimmed(process.env.E2E_SERVER_COMMAND);
const scriptName = ['start', 'serve', 'dev'].find((name) => scripts[name]);
const command = serverCommand || (scriptName ? `npm run ${scriptName}` : undefined);

const baseURL = baseUrlEnv || `http://localhost:${port}`;
const webServerCommand = baseUrlEnv ? undefined : command;

export default defineConfig({
  testDir: join(projectRoot, 'tests', 'playwright'),
  outputDir: join(projectRoot, 'tests', 'playwright', 'test-results'),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? (parseInt(process.env.PW_WORKERS || '4') || 4) : undefined,
  reporter: 'list',

  use: {
    baseURL,
    trace: 'retain-on-failure',
  },

  // A remote BASE_URL needs no webServer. Local modes wait for the port to
  // accept connections (an API's `/` may 404, so a 2xx readiness URL would
  // time out) and pass it down as PORT — the command must serve that port;
  // apps that ignore PORT should set BASE_URL and run themselves.
  webServer: webServerCommand
    ? {
        command: webServerCommand,
        port,
        timeout: 120000,
        reuseExistingServer: !process.env.CI,
        env: { PORT: String(port) },
      }
    : undefined,
});
