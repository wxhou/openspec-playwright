import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { join } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import type { APIRequestContext } from "@playwright/test";
import { createApiClient, hasConfiguredAuth } from "../templates/api/api-client.js";
import { renderCompanionClient } from "../src/commands/api-suite-scaffold.js";

const TEMPLATE = readFileSync(
  fileURLToPath(new URL("../templates/api/api-client.ts", import.meta.url)),
  "utf-8",
);

function dayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

/** Execute the rendered companion client, not the shared API-only template. */
async function loadRenderedCompanion(): Promise<{
  createApiClient: typeof createApiClient;
  hasConfiguredAuth: typeof hasConfiguredAuth;
}> {
  const base = join(process.cwd(), "tmp", dayStamp());
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "pw-companion-client-"));
  const file = join(dir, "api-client.ts");
  writeFileSync(file, renderCompanionClient(TEMPLATE));
  try {
    return (await import(pathToFileURL(file).href)) as {
      createApiClient: typeof createApiClient;
      hasConfiguredAuth: typeof hasConfiguredAuth;
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeRequest() {
  const calls: Array<{ path: string; options: Record<string, unknown> }> = [];
  const response = {
    ok: () => true,
    status: () => 200,
    statusText: () => "OK",
  };
  const request = {
    fetch: vi.fn(async (path: string, options: Record<string, unknown>) => {
      calls.push({ path, options });
      return response;
    }),
    post: vi.fn(async (path: string, options: Record<string, unknown>) => {
      calls.push({ path, options });
      return response;
    }),
  };
  return { request: request as unknown as APIRequestContext, calls };
}

const ENV_KEYS = [
  "E2E_API_ROLES",
  "E2E_API_TOKEN",
  "E2E_AUTH_API",
  "E2E_USERNAME",
  "E2E_PASSWORD",
  "E2E_API_BASE_URL",
  "BASE_URL",
  "CI",
] as const;

describe("API companion client", () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders with the companion marker and reads only the API origin", () => {
    const client = renderCompanionClient(TEMPLATE);
    expect(client).toContain("openspec-pw:api-suite");
    expect(client).not.toContain("openspec-pw:target=api");
    expect(client).toContain("process.env.E2E_API_BASE_URL?.trim()");
    expect(client).not.toContain("process.env.BASE_URL");
    // No browser/UI auth assets are involved.
    expect(client).not.toContain("storageState");
    expect(client).not.toContain("auth.setup");
    expect(client).not.toContain("openspec-pw:companion-ci-auth-guard");
    expect(client).not.toContain("openspec-pw:companion-ci-login-guard");
    expect(client).toContain(
      "API login in CI requires E2E_API_ROLES or explicit credentials",
    );
  });

  it("uses E2E_API_BASE_URL and ignores the Web BASE_URL", () => {
    vi.stubEnv("E2E_API_BASE_URL", "https://api.example.test");
    vi.stubEnv("BASE_URL", "https://web.example.test");
    const client = renderCompanionClient(TEMPLATE);

    expect(client).toContain(
      "options.baseURL ?? process.env.E2E_API_BASE_URL?.trim() ?? ''",
    );
    expect(client).not.toContain("process.env.BASE_URL");
  });

  it("authenticates with E2E_API_TOKEN", async () => {
    vi.stubEnv("E2E_API_TOKEN", "api-token");
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("token");
    expect(hasConfiguredAuth()).toBe(true);
    await api.get("/orders");

    expect(calls[0].options.headers).toMatchObject({
      Authorization: "Bearer api-token",
    });
  });

  it("authenticates with a role from E2E_API_ROLES", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "role-token" } }),
    );
    const { request, calls } = makeRequest();

    const api = createApiClient(request, { role: "admin" });
    expect(api.auth).toBe("token");
    await api.get("/admin");

    expect(calls[0].options.headers).toMatchObject({
      Authorization: "Bearer role-token",
    });
  });

  it("keeps the local legacy login variables working", async () => {
    vi.stubEnv("E2E_AUTH_API", "/api/auth/login");
    vi.stubEnv("E2E_USERNAME", "api-user");
    vi.stubEnv("E2E_PASSWORD", "api-pass");
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("login");
    await api.login();

    expect(calls[0].path).toBe("/api/auth/login");
    expect(calls[0].options.data).toEqual({
      username: "api-user",
      password: "api-pass",
    });
  });

  it("blocks the legacy Web pair in CI only for the rendered companion", async () => {
    const companion = await loadRenderedCompanion();
    vi.stubEnv("CI", "true");
    vi.stubEnv("E2E_AUTH_API", "/api/auth/login");
    vi.stubEnv("E2E_USERNAME", "web-user");
    vi.stubEnv("E2E_PASSWORD", "web-pass");
    const { request, calls } = makeRequest();

    const api = companion.createApiClient(request);
    expect(api.auth).toBe("none");
    expect(companion.hasConfiguredAuth()).toBe(false);
    await expect(api.login()).rejects.toThrow(
      /requires E2E_API_ROLES or explicit credentials/,
    );
    await expect(api.login({ username: "only" })).rejects.toThrow(
      /requires E2E_API_ROLES or explicit credentials/,
    );

    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "role-token" } }),
    );
    expect(companion.createApiClient(request, { role: "admin" }).auth).toBe(
      "token",
    );

    await api.login({ username: "api-user", password: "api-pass" });
    expect(calls[0].path).toBe("/api/auth/login");
    expect(calls[0].options.data).toEqual({
      username: "api-user",
      password: "api-pass",
    });
  });

  it("runs without credentials", async () => {
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("none");
    expect(hasConfiguredAuth()).toBe(false);
    await api.get("/health");

    expect(calls[0].options.headers).not.toHaveProperty("Authorization");
  });
});
