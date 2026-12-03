import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { APIRequestContext } from "@playwright/test";
import {
  createApiClient,
  hasConfiguredAuth,
} from "../templates/api/api-client.js";

type Call = { path: string; options: Record<string, unknown> };

function makeRequest() {
  const calls: Call[] = [];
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
  return { request: request as unknown as APIRequestContext, calls, raw: request };
}

function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected function to throw");
}

const ENV_KEYS = [
  "E2E_API_ROLES",
  "E2E_API_TOKEN",
  "E2E_AUTH_API",
  "E2E_USERNAME",
  "E2E_PASSWORD",
  "BASE_URL",
  "CI",
] as const;

describe("api-client template roles", () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the selected role token instead of the legacy token", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "admin-token" } }),
    );
    vi.stubEnv("E2E_API_TOKEN", "legacy-token");
    const { request, calls } = makeRequest();

    const api = createApiClient(request, { role: "admin" });
    expect(api.auth).toBe("token");
    await api.get("/orders");

    expect(calls[0].path).toBe("/orders");
    expect(calls[0].options.method).toBe("GET");
    expect(calls[0].options.headers).toMatchObject({
      Authorization: "Bearer admin-token",
    });
    expect(JSON.stringify(calls[0].options)).not.toContain("legacy-token");
  });

  it("logs in with the selected role credentials", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({
        user: {
          username: " user-name ",
          password: "user-pass",
          endpoint: "/auth/login",
        },
      }),
    );
    const { request, calls } = makeRequest();

    const api = createApiClient(request, { role: "user" });
    expect(api.auth).toBe("login");
    await api.login();

    expect(calls[0].path).toBe("/auth/login");
    expect(calls[0].options.data).toEqual({
      username: "user-name",
      password: "user-pass",
    });
  });

  it("uses the token role endpoint for an explicit login pair", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({
        admin: { token: "admin-token", endpoint: "/admin/login" },
      }),
    );
    const { request, calls } = makeRequest();

    const api = createApiClient(request, { role: "admin" });
    expect(api.auth).toBe("token");
    await api.login({ username: "admin-user", password: "admin-pass" });

    expect(calls[0].path).toBe("/admin/login");
    expect(calls[0].options.data).toEqual({
      username: "admin-user",
      password: "admin-pass",
    });
  });

  it("prefers the default role over the legacy token", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ default: { token: "default-token" } }),
    );
    vi.stubEnv("E2E_API_TOKEN", "legacy-token");
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("token");
    expect(hasConfiguredAuth()).toBe(true);
    await api.get("/");

    expect(calls[0].options.headers).toMatchObject({
      Authorization: "Bearer default-token",
    });
  });

  it("keeps the legacy token path when E2E_API_ROLES is unset", async () => {
    vi.stubEnv("E2E_API_TOKEN", "legacy-token");
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("token");
    expect(hasConfiguredAuth()).toBe(true);
    await api.get("/");

    expect(calls[0].options.headers).toMatchObject({
      Authorization: "Bearer legacy-token",
    });
  });

  it("keeps the legacy login path when E2E_API_ROLES is unset", async () => {
    vi.stubEnv("E2E_AUTH_API", "/legacy-login");
    vi.stubEnv("E2E_USERNAME", "legacy-user");
    vi.stubEnv("E2E_PASSWORD", "legacy-pass");
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("login");
    expect(hasConfiguredAuth()).toBe(true);
    await api.login();

    expect(calls[0].path).toBe("/legacy-login");
    expect(calls[0].options.data).toEqual({
      username: "legacy-user",
      password: "legacy-pass",
    });
  });

  it("keeps the legacy Web login pair in CI for the API-only target", async () => {
    vi.stubEnv("CI", "true");
    vi.stubEnv("E2E_AUTH_API", "/legacy-login");
    vi.stubEnv("E2E_USERNAME", "legacy-user");
    vi.stubEnv("E2E_PASSWORD", "legacy-pass");
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("login");
    expect(hasConfiguredAuth()).toBe(true);
    await api.login();

    expect(calls[0].path).toBe("/legacy-login");
    expect(calls[0].options.data).toEqual({
      username: "legacy-user",
      password: "legacy-pass",
    });
  });

  it("keeps the baseURL override when a role is selected", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "admin-token" } }),
    );
    const { request, calls } = makeRequest();

    const api = createApiClient(request, {
      baseURL: "https://api.example.test",
      role: "admin",
    });
    await api.get("/orders");

    expect(api.baseURL).toBe("https://api.example.test");
    expect(calls[0].options.headers).toMatchObject({
      Authorization: "Bearer admin-token",
    });
  });

  it("reports an unknown role without echoing credentials", () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "admin-secret" } }),
    );
    const { request } = makeRequest();

    const error = thrown(() => createApiClient(request, { role: "missing" }));
    expect(error.message).toMatch(/Unknown API role "missing"/);
    expect(error.message).toContain("admin");
    expect(error.message).not.toContain("admin-secret");
  });

  it("does not read inherited object keys as roles", () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "admin-token" } }),
    );
    for (const role of ["toString", "__proto__"]) {
      const error = thrown(() =>
        createApiClient(makeRequest().request, { role }),
      );
      expect(error.message).toMatch(/Unknown API role/);
    }
  });

  it("fails on invalid JSON without echoing the secret", () => {
    vi.stubEnv("E2E_API_ROLES", '{"admin":{"token":"super-secret"');
    const { request } = makeRequest();

    const error = thrown(() => createApiClient(request, { role: "admin" }));
    expect(error.message).toMatch(/not valid JSON/);
    expect(error.message).not.toContain("super-secret");
    expect(() => hasConfiguredAuth()).toThrow(/not valid JSON/);
  });

  it("fails on invalid role entries without echoing values", () => {
    const cases: Array<[string, unknown]> = [
      ["non-object", []],
      ["empty token", { token: "" }],
      [
        "both methods",
        { token: "secret-token", username: "u", password: "p" },
      ],
      ["partial pair", { username: "u" }],
      ["non-string field", { token: 123 }],
    ];

    for (const [label, entry] of cases) {
      vi.stubEnv("E2E_API_ROLES", JSON.stringify({ admin: entry }));
      const error = thrown(() =>
        createApiClient(makeRequest().request, { role: "admin" }),
      );
      expect(error.message, label).toContain('"admin"');
      expect(error.message, label).not.toContain("secret-token");
    }
  });

  it("rejects a partial explicit login pair for a role", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({
        user: { username: "user", password: "pass", endpoint: "/login" },
      }),
    );
    const { request, raw } = makeRequest();
    const api = createApiClient(request, { role: "user" });

    await expect(api.login({ username: "only" })).rejects.toThrow(
      /both username and password/,
    );
    expect(raw.post).not.toHaveBeenCalled();
  });

  it("rejects login() on a token-only role", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ admin: { token: "admin-token" } }),
    );
    vi.stubEnv("E2E_USERNAME", "legacy-user");
    vi.stubEnv("E2E_PASSWORD", "legacy-pass");
    const { request, raw } = makeRequest();
    const api = createApiClient(request, { role: "admin" });

    await expect(api.login()).rejects.toThrow(/token authentication/);
    expect(raw.post).not.toHaveBeenCalled();
  });

  it("falls back to E2E_AUTH_API for a role login endpoint", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ user: { username: "user", password: "pass" } }),
    );
    vi.stubEnv("E2E_AUTH_API", "/fallback-login");
    const { request, calls } = makeRequest();

    const api = createApiClient(request, { role: "user" });
    expect(api.auth).toBe("login");
    await api.login();

    expect(calls[0].path).toBe("/fallback-login");
  });

  it("stays unauthenticated without any credentials", async () => {
    const { request, calls } = makeRequest();

    const api = createApiClient(request);
    expect(api.auth).toBe("none");
    expect(hasConfiguredAuth()).toBe(false);
    await api.get("/");

    expect(calls[0].options.headers).not.toHaveProperty("Authorization");
  });

  it("reports a login role without endpoint as unconfigured", async () => {
    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({ default: { username: "user", password: "pass" } }),
    );
    const { request } = makeRequest();

    expect(hasConfiguredAuth()).toBe(false);
    const api = createApiClient(request, { role: "default" });
    expect(api.auth).toBe("none");
    await expect(api.login()).rejects.toThrow(/has no endpoint/);
  });
});
