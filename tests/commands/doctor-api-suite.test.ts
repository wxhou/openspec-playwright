import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import {
  companionDoctorChecks,
  invalidShapeChecks,
} from "../../src/commands/doctor-api-suite.js";
import { isOptionalCheck } from "../../src/commands/doctor.js";

const MARKER = "openspec-pw:api-suite";

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addCompanion(root: string, withConfig = true): void {
  write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
  if (withConfig) {
    write(root, "playwright.api.config.ts", `// ${MARKER}\n`);
  }
}

function find(
  checks: ReturnType<typeof companionDoctorChecks>,
  name: string,
) {
  return checks.find((check) => check.name === name);
}

describe("doctor: API companion", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-doctor-api-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns no rows for a plain Web project", () => {
    expect(companionDoctorChecks(root, {})).toEqual([]);
  });

  it("reports a complete companion with an unset origin as informational", () => {
    addCompanion(root);
    const checks = companionDoctorChecks(root, {});
    expect(find(checks, "api-suite-client")?.ok).toBe(true);
    expect(find(checks, "api-suite-config")?.ok).toBe(true);
    expect(find(checks, "api-suite-origin")?.ok).toBe(true);
    expect(find(checks, "api-suite-origin")?.message).toContain(
      "E2E_API_BASE_URL",
    );
    expect(find(checks, "api-suite-origin")?.message).toContain(
      "E2E_API_SERVER_COMMAND",
    );
    expect(find(checks, "api-suite-origin")?.message).not.toMatch(/localhost/);
  });

  it("does not inherit Web BASE_URL, E2E_SERVER_COMMAND or PORT", () => {
    addCompanion(root);
    const checks = companionDoctorChecks(root, {
      BASE_URL: "http://web.example.test",
      E2E_SERVER_COMMAND: "npm run dev",
      PORT: "5173",
    });
    const origin = find(checks, "api-suite-origin")?.message ?? "";
    expect(origin).toContain("not set");
    expect(origin).not.toContain("web.example.test");
    expect(origin).not.toContain("npm run dev");
    expect(origin).not.toContain("5173");
    expect(find(checks, "api-suite-origin-url")?.message).toContain("3100");
  });

  it("reports the external API origin", () => {
    addCompanion(root);
    const checks = companionDoctorChecks(root, {
      E2E_API_BASE_URL: "https://api.example.test",
    });
    expect(find(checks, "api-suite-origin")?.message).toContain(
      "E2E_API_BASE_URL",
    );
    expect(find(checks, "api-suite-origin-url")?.message).toBe(
      "https://api.example.test",
    );
  });

  it("reports the local command and dedicated port", () => {
    addCompanion(root);
    const checks = companionDoctorChecks(root, {
      E2E_API_SERVER_COMMAND: "node server.js",
      E2E_API_PORT: "4100",
      PORT: "5173",
    });
    expect(find(checks, "api-suite-origin")?.message).toContain("node server.js");
    expect(find(checks, "api-suite-origin-url")?.message).toContain("4100");
    expect(find(checks, "api-suite-origin-url")?.message).not.toContain("5173");
  });

  it("treats blank API values as unset", () => {
    addCompanion(root);
    const checks = companionDoctorChecks(root, {
      E2E_API_BASE_URL: "   ",
      E2E_API_SERVER_COMMAND: "\t",
    });
    expect(find(checks, "api-suite-origin")?.message).toContain("not set");
  });

  it("reports a client-marker-only companion as incomplete", () => {
    addCompanion(root, false);
    const checks = companionDoctorChecks(root, {});
    expect(find(checks, "api-suite-client")?.ok).toBe(true);
    expect(find(checks, "api-suite-config")?.ok).toBe(false);
    expect(find(checks, "api-suite-config")?.message).toContain(
      "playwright.api.config.ts",
    );
  });

  it("reports a config-marker-only state without treating it as a companion", () => {
    write(root, "playwright.api.config.ts", `// ${MARKER}\n`);
    const checks = companionDoctorChecks(root, {});
    expect(find(checks, "api-suite-client")?.ok).toBe(false);
    expect(find(checks, "api-suite-config")?.ok).toBe(true);
  });

  it("registers every companion row as optional", () => {
    for (const name of [
      "api-suite-client",
      "api-suite-config",
      "api-suite-origin",
      "api-suite-origin-url",
      "api-suite-web-origin-isolation",
    ]) {
      expect(isOptionalCheck(name)).toBe(true);
    }
  });

  it("reports an orphaned companion as a non-optional failing row", () => {
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
    const checks = invalidShapeChecks(root);
    expect(checks).toHaveLength(1);
    expect(checks[0].name).toBe("project-shape");
    expect(checks[0].ok).toBe(false);
    expect(checks[0].message).toContain("Invalid project shape");
    // A failing project-shape row must flip allOk (not an optional row).
    expect(isOptionalCheck("project-shape")).toBe(false);
  });

  it("reports no shape row for a valid Web + companion project", () => {
    write(root, "playwright.config.ts", "export default {};\n");
    addCompanion(root);
    expect(invalidShapeChecks(root)).toEqual([]);
  });
});
