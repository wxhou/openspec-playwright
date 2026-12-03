import { describe, it, expect, afterEach, vi } from "vitest";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { request as playwrightRequest } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { createApiClient } from "../templates/api/api-client.js";

describe("api-client role contexts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps token and login role credentials in separate contexts", async () => {
    const server = createServer((incoming, response) => {
      if (incoming.url === "/login" && incoming.method === "POST") {
        let body = "";
        incoming.setEncoding("utf8");
        incoming.on("data", (chunk: string) => {
          body += chunk;
        });
        incoming.on("end", () => {
          const credentials = JSON.parse(body) as {
            username?: string;
            password?: string;
          };
          if (
            credentials.username !== "user-name" ||
            credentials.password !== "user-pass"
          ) {
            response.writeHead(401);
            response.end();
            return;
          }
          response.setHeader("Set-Cookie", "session=user-name; Path=/; HttpOnly");
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ ok: true }));
        });
        return;
      }

      if (incoming.url === "/whoami" && incoming.method === "GET") {
        const cookie = incoming.headers.cookie ?? "";
        const match = /(?:^|;\s*)session=([^;]+)/.exec(cookie);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({
            role: match ? decodeURIComponent(match[1]) : null,
            authorization: incoming.headers.authorization ?? null,
          }),
        );
        return;
      }

      response.writeHead(404);
      response.end();
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("test server did not bind to a TCP port");
    }
    const baseURL = `http://127.0.0.1:${(address as AddressInfo).port}`;

    vi.stubEnv(
      "E2E_API_ROLES",
      JSON.stringify({
        admin: { token: "admin-token" },
        user: {
          username: "user-name",
          password: "user-pass",
          endpoint: "/login",
        },
      }),
    );
    for (const key of [
      "E2E_API_TOKEN",
      "E2E_AUTH_API",
      "E2E_USERNAME",
      "E2E_PASSWORD",
    ]) {
      vi.stubEnv(key, "");
    }

    let adminContext: APIRequestContext | undefined;
    let userContext: APIRequestContext | undefined;
    try {
      adminContext = await playwrightRequest.newContext({ baseURL });
      userContext = await playwrightRequest.newContext({ baseURL });

      const admin = createApiClient(adminContext, { role: "admin" });
      const user = createApiClient(userContext, { role: "user" });
      await user.login();

      const adminResponse = await admin.get("/whoami");
      expect(await adminResponse.json()).toEqual({
        role: null,
        authorization: "Bearer admin-token",
      });

      const userResponse = await user.get("/whoami");
      expect(await userResponse.json()).toEqual({
        role: "user-name",
        authorization: null,
      });
    } finally {
      await adminContext?.dispose();
      await userContext?.dispose();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
