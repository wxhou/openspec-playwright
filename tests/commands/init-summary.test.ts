import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { printInitSummary } from "../../src/commands/init-summary.js";

describe("printInitSummary basis line", () => {
  const dir = join(tmpdir(), "openspec-pw-init-summary-" + Date.now());
  let logs: string[];
  let spy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mkdirSync(dir, { recursive: true });
    logs = [];
    spy = vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
      logs.push(String(line));
    });
  });

  afterEach(() => {
    spy.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });

  const base = {
    projectRoot: dir,
    editors: [],
    readmeGenerated: true,
    options: {},
  };

  it("marks a menu-chosen Web target as selected, not the overridden mini signal", () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { "@tarojs/taro": "^4.0.0" } }),
    );
    printInitSummary({
      ...base,
      mode: "frontend",
      target: "web",
      frontendSignal: true,
      selectionMade: true,
    });
    const output = logs.join("\n");
    expect(output).toContain("Mode: frontend (selected)");
    expect(output).not.toContain("(signal:");
  });

  it("marks a menu-chosen general target as selected even when the signal hit", () => {
    printInitSummary({
      ...base,
      mode: "minimal",
      target: "web",
      frontendSignal: true,
      selectionMade: true,
    });
    expect(logs.join("\n")).toContain("Mode: minimal (selected)");
  });

  it("keeps the detected signal line when no menu decided", () => {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ devDependencies: { vite: "^5.0.0" } }),
    );
    printInitSummary({
      ...base,
      mode: "frontend",
      target: "web",
      frontendSignal: true,
    });
    expect(logs.join("\n")).toContain("Mode: frontend (signal:");
  });

  it("keeps --no-frontend as the minimal reason", () => {
    printInitSummary({
      ...base,
      mode: "minimal",
      target: "web",
      frontendSignal: true,
      options: { frontend: false },
    });
    expect(logs.join("\n")).toContain("Mode: minimal (--no-frontend)");
  });

  describe("web next steps", () => {
    const seed =
      "2. With your dev server running, smoke-test the scaffold: npx playwright test tests/playwright/seed.spec.ts";

    it("lists the seed smoke step second and numbers the rest continuously", () => {
      printInitSummary({
        ...base,
        mode: "frontend",
        target: "web",
        frontendSignal: true,
      });
      const output = logs.join("\n");
      const install = output.indexOf("1. Install Playwright browsers");
      const smoke = output.indexOf(seed.trim());
      const credentials = output.indexOf(
        "3. Customize tests/playwright/credentials.yaml",
      );

      expect(install).toBeGreaterThanOrEqual(0);
      expect(smoke).toBeGreaterThan(install);
      expect(credentials).toBeGreaterThan(smoke);
      expect(output).toContain("4. Set credentials");
      expect(output).toContain("5. Run auth setup");
      expect(output).toContain("6. Page objects");
    });

    it("keeps the API companion block after the renumbered web steps", () => {
      printInitSummary({
        ...base,
        mode: "frontend",
        target: "web",
        frontendSignal: true,
        withApi: true,
      });
      const output = logs.join("\n");
      expect(output).toContain(seed.trim());
      expect(output.indexOf("API companion next steps:")).toBeGreaterThan(
        output.indexOf("6. Page objects"),
      );
    });

    it("numbers the CodeGraph hint after the six web steps", () => {
      mkdirSync(join(dir, ".codegraph"), { recursive: true });
      printInitSummary({
        ...base,
        mode: "frontend",
        target: "web",
        frontendSignal: true,
      });
      const output = logs.join("\n");
      expect(output).toContain("7. Refresh code index: codegraph sync");
      expect(output).not.toContain("6. Refresh code index");
    });

    it("leaves the API target next steps unchanged", () => {
      printInitSummary({
        ...base,
        mode: "frontend",
        target: "api",
        frontendSignal: true,
      });
      const output = logs.join("\n");
      expect(output).toContain("1. Start the API:");
      expect(output).toContain("3. Run tests:");
      expect(output).not.toContain("seed.spec.ts");
    });

    it("leaves the mini-program target next steps unchanged", () => {
      printInitSummary({
        ...base,
        mode: "frontend",
        target: "miniprogram",
        frontendSignal: true,
      });
      const output = logs.join("\n");
      expect(output).toContain(
        "1. Install deps: npm i -D @playwright/test@^1.65",
      );
      expect(output).toContain("2. Install Google Chrome");
      expect(output).not.toContain("seed.spec.ts");
    });
  });
});
