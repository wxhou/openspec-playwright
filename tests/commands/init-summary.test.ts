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
});
