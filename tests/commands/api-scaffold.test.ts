import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  renderApiPlaywrightConfig,
  syncApiPlaywrightConfig,
} from "../../src/commands/api-scaffold.js";

const TEMPLATE = join(process.cwd(), "templates", "api", "playwright.config.ts");

describe("syncApiPlaywrightConfig", () => {
  let root: string;
  let dest: string;
  const template = readFileSync(TEMPLATE, "utf-8");
  let logs: string[];
  let spy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-api-config-"));
    dest = join(root, "playwright.config.ts");
    logs = [];
    spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
  });

  afterEach(() => {
    spy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  it("rebuilds a config carrying the other module type's rendering", () => {
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "cjs-app", private: true }),
    );
    writeFileSync(dest, renderApiPlaywrightConfig(template, true));

    syncApiPlaywrightConfig(TEMPLATE, dest);

    expect(readFileSync(dest, "utf-8")).toBe(
      renderApiPlaywrightConfig(template, false),
    );
    expect(logs.join("\n")).toContain("Regenerated: playwright.config.ts (CJS)");
  });

  it("rebuilds the CJS rendering when the project turns ESM", () => {
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "esm-app", type: "module" }),
    );
    writeFileSync(dest, renderApiPlaywrightConfig(template, false));

    syncApiPlaywrightConfig(TEMPLATE, dest);

    expect(readFileSync(dest, "utf-8")).toBe(
      renderApiPlaywrightConfig(template, true),
    );
    expect(logs.join("\n")).toContain("Regenerated: playwright.config.ts (ESM)");
  });

  it("leaves a user-edited config untouched", () => {
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app" }));
    const edited = `${renderApiPlaywrightConfig(template, true)}\n// local edit\n`;
    writeFileSync(dest, edited);

    syncApiPlaywrightConfig(TEMPLATE, dest);

    expect(readFileSync(dest, "utf-8")).toBe(edited);
    expect(logs.join("\n")).not.toContain("Regenerated");
  });

  it("does nothing when the config already matches the module type", () => {
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app" }));
    const current = renderApiPlaywrightConfig(template, false);
    writeFileSync(dest, current);

    syncApiPlaywrightConfig(TEMPLATE, dest);

    expect(readFileSync(dest, "utf-8")).toBe(current);
    expect(logs.join("\n")).not.toContain("Regenerated");
  });
});
