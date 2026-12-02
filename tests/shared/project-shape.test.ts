import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import {
  detectCompanionState,
  diagnoseProjectShape,
  isMinimalProject,
} from "../../src/shared/project-shape.js";
import {
  hasApiCompanion,
  hasApiCompanionConfigMarker,
  hasTargetScaffold,
  resolveProjectTarget,
} from "../../src/shared/app-detect.js";

const WEB_CONFIG = "export default { testDir: 'tests/playwright' };\n";
const API_ONLY_MARKER = "// openspec-pw:target=api\n";
const COMPANION_MARKER = "// openspec-pw:api-suite\nexport {};\n";

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebScaffold(root: string): void {
  write(root, "playwright.config.ts", WEB_CONFIG);
  write(root, "tests/playwright/seed.spec.ts", "import { test } from '@playwright/test';\n");
}

function addCompanion(root: string): void {
  write(root, "tests/api/api-client.ts", COMPANION_MARKER);
  write(root, "playwright.api.config.ts", `// openspec-pw:api-suite\n${WEB_CONFIG}`);
}

describe("project shape", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-shape-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("detects a Web-only project and resolves target web", () => {
    addWebScaffold(root);
    expect(diagnoseProjectShape(root)).toEqual({
      shape: { ui: true, apiOnly: false, apiCompanion: false, mini: false, minimal: false },
      invalid: null,
    });
    expect(resolveProjectTarget(root)).toBe("web");
  });

  it("keeps the API-only target separate from the Web scaffold", () => {
    write(root, "tests/playwright/api-client.ts", API_ONLY_MARKER);
    write(root, "playwright.config.ts", WEB_CONFIG);
    const report = diagnoseProjectShape(root);
    expect(report.shape).toEqual({
      ui: false,
      apiOnly: true,
      apiCompanion: false,
      mini: false,
      minimal: false,
    });
    expect(report.invalid).toBeNull();
    expect(resolveProjectTarget(root)).toBe("api");
  });

  it("detects Web + companion without reclassifying it as API-only", () => {
    addWebScaffold(root);
    addCompanion(root);
    const report = diagnoseProjectShape(root);
    expect(report.shape).toEqual({
      ui: true,
      apiOnly: false,
      apiCompanion: true,
      mini: false,
      minimal: false,
    });
    expect(report.invalid).toBeNull();
    expect(resolveProjectTarget(root)).toBe("web");
    expect(hasTargetScaffold(root)).toBe(true);
  });

  it("detects the mini-program target", () => {
    write(root, "tests/playwright/wxa-test.ts", "export {};\n");
    expect(diagnoseProjectShape(root).shape).toEqual({
      ui: false,
      apiOnly: false,
      apiCompanion: false,
      mini: true,
      minimal: false,
    });
  });

  it("detects minimal mode from the pristine README", () => {
    const template = readFileSync(join(process.cwd(), "templates", "tests-readme.md"), "utf-8");
    write(root, "tests/README.md", template);
    expect(isMinimalProject(root)).toBe(true);
    expect(diagnoseProjectShape(root).shape.minimal).toBe(true);
  });

  it("treats a modified tests/README.md as user-owned, not minimal", () => {
    write(root, "tests/README.md", "# My own tests\n");
    expect(isMinimalProject(root)).toBe(false);
    expect(diagnoseProjectShape(root).shape.minimal).toBe(false);
  });

  it("reports an orphaned companion as invalid", () => {
    write(root, "tests/api/api-client.ts", COMPANION_MARKER);
    const report = diagnoseProjectShape(root);
    expect(report.shape.apiCompanion).toBe(true);
    expect(report.shape.ui).toBe(false);
    expect(report.invalid?.kind).toBe("companion-without-web");
  });

  it("reports API-only + companion as an invalid companion shape", () => {
    write(root, "tests/playwright/api-client.ts", API_ONLY_MARKER);
    write(root, "tests/api/api-client.ts", COMPANION_MARKER);
    const report = diagnoseProjectShape(root);
    expect(report.shape.apiOnly).toBe(true);
    expect(report.invalid?.kind).toBe("companion-without-web");
  });

  it("reports API-only + mini as invalid", () => {
    write(root, "tests/playwright/api-client.ts", API_ONLY_MARKER);
    write(root, "tests/playwright/wxa-test.ts", "export {};\n");
    expect(diagnoseProjectShape(root).invalid?.kind).toBe("api-and-mini");
  });

  it("does not treat a bare tests/api client as a companion", () => {
    addWebScaffold(root);
    write(root, "tests/api/api-client.ts", "export {};\n");
    expect(hasApiCompanion(root)).toBe(false);
    expect(diagnoseProjectShape(root).shape.apiCompanion).toBe(false);
    expect(detectCompanionState(root)).toBe("none");
  });

  it("reports a client-marker-only companion for update to repair", () => {
    addWebScaffold(root);
    write(root, "tests/api/api-client.ts", COMPANION_MARKER);
    expect(hasApiCompanion(root)).toBe(true);
    expect(hasApiCompanionConfigMarker(root)).toBe(false);
    expect(detectCompanionState(root)).toBe("client-marker-only");
  });

  it("reports a config-marker-only state without treating it as a companion", () => {
    addWebScaffold(root);
    write(root, "playwright.api.config.ts", `// openspec-pw:api-suite\n${WEB_CONFIG}`);
    expect(hasApiCompanion(root)).toBe(false);
    expect(hasApiCompanionConfigMarker(root)).toBe(true);
    expect(detectCompanionState(root)).toBe("config-only");
    expect(diagnoseProjectShape(root).shape.apiCompanion).toBe(false);
  });
});
