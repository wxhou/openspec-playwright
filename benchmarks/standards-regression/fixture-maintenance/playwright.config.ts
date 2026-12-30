import { defineConfig } from "@playwright/test";

const port = Number(process.env.AB_PORT || 4173);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/playwright",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15000,
  use: {
    baseURL,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    command: "node app/server.mjs",
    url: `${baseURL}/health`,
    reuseExistingServer: false,
    timeout: 15000,
    env: { ...process.env, PORT: String(port) },
  },
});
