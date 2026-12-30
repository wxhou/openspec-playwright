import { test, expect } from "../../test-data";

// spec: project-api#Shows API health
test("Health endpoint responds", async ({ request }) => {
  const response = await request.get("/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
