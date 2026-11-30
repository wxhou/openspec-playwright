import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { apiStartupChecks } from "../../src/commands/doctor.js";

let dir = "";

function row(
  checks: ReturnType<typeof apiStartupChecks>,
  name: string,
): { message?: string; ok?: boolean } | undefined {
  return checks.find((check) => check.name === name);
}

describe("doctor API App Server checks", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "openspec-pw-doctor-api-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("reports E2E_SERVER_COMMAND ahead of package scripts", () => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { start: "node api.js" } }));
    const checks = apiStartupChecks(dir, { E2E_SERVER_COMMAND: "uvicorn app.main:app" });
    expect(row(checks, "dev-script")?.message).toContain(
      "E2E_SERVER_COMMAND: uvicorn app.main:app",
    );
    expect(row(checks, "base-url")?.message).toContain("http://localhost:3000");
  });

  it("reports the root start script, not a nested frontend", () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { dev: "vite", start: "node api.js" } }),
    );
    const checks = apiStartupChecks(dir, {});
    expect(row(checks, "dev-script")?.message).toContain("npm run start");
  });

  it("reports an external service when BASE_URL is set", () => {
    const checks = apiStartupChecks(dir, { BASE_URL: "https://api.example.com" });
    expect(row(checks, "dev-script")?.message).toContain("external service");
    expect(row(checks, "base-url")?.message).toContain("https://api.example.com");
  });

  it("reports no startup method without any source", () => {
    const checks = apiStartupChecks(dir, {});
    expect(row(checks, "dev-script")?.message).toContain("no startup method");
    // Optional check, so it still exits 0 — but it must not render as a pass.
    expect(row(checks, "dev-script")?.ok).toBe(false);
  });
});
