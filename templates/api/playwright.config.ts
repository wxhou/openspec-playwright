import { defineConfig } from '@playwright/test';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

// API-only config: no browser projects, no browser binaries. The request
// fixture and `APIRequestContext` cover every test in this target.
const projectRoot = process.cwd();
const pkgPath = join(projectRoot, 'package.json');
const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf-8')) : {};
const scripts = pkg.scripts ?? {};

const scriptName = scripts.dev
  ? 'dev'
  : scripts.start
    ? 'start'
    : scripts.serve
      ? 'serve'
      : undefined;

const port = process.env.PORT ?? '3000';
const baseURL = process.env.BASE_URL ?? `http://localhost:${port}`;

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

  // Only start a local server when the project has one and no explicit
  // BASE_URL points elsewhere; a remote BASE_URL needs no webServer.
  webServer:
    scriptName && !process.env.BASE_URL
      ? {
          command: `npm run ${scriptName}`,
          url: baseURL,
          timeout: 120000,
          reuseExistingServer: !process.env.CI,
        }
      : undefined,
});
