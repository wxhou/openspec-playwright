import { test, expect } from "../../test-data";

// spec: project-api#Shows API health
test("Health endpoint responds", async ({ request }) => {
  const response = await request.get("/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

// spec: project-api#Require authentication for project API
test("Rejects unauthenticated project requests", async ({ request }) => {
  const response = await request.get("/api/projects");
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({ error: "Unauthorized" });
});
