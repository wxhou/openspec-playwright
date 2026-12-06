import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  browserCommand,
  createShutdown,
  defaultMiniSetup,
  missingPageError,
  resolveMiniDevRunner,
  withInitialPage,
} from "../../src/commands/mini-dev.js";

let tmpDir = "";

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "openspec-pw-mini-dev-"));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function writeSetup(name: string): void {
  const dir = join(tmpDir, "tests", "playwright");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), "");
}

describe("resolveMiniDevRunner", () => {
  it("points at the project's copied runner entry", () => {
    const runner = join(tmpDir, "tests", "playwright", "runner");
    mkdirSync(runner, { recursive: true });
    writeFileSync(join(runner, "dev.cjs"), "");
    expect(resolveMiniDevRunner(tmpDir, tmpDir)).toBe(join(runner, "dev.cjs"));
  });

  it("falls back to the npm root for a build-output wxaProject", () => {
    const runner = join(tmpDir, "tests", "playwright", "runner");
    mkdirSync(runner, { recursive: true });
    writeFileSync(join(runner, "dev.cjs"), "");
    const projectRoot = join(tmpDir, "dist", "build", "mp-weixin");
    mkdirSync(projectRoot, { recursive: true });
    expect(resolveMiniDevRunner(projectRoot, tmpDir)).toBe(
      join(runner, "dev.cjs"),
    );
  });

  it("tells the user how to refresh an old runner copy", () => {
    expect(() => resolveMiniDevRunner(tmpDir, tmpDir)).toThrow(
      /openspec-pw update/,
    );
  });
});

describe("browserCommand", () => {
  it("builds a cmd.exe line that keeps & in the page query", () => {
    const { command, args } = browserCommand(
      "http://localhost:3000?path=pages/detail/detail&id=1",
      "win32",
    );
    expect(command).toBe("cmd");
    // windowsVerbatimArguments copies args as-is; an empty arg vanishes, so "" is literal.
    expect([command, ...args].join(" ")).toBe(
      'cmd /c start "" "http://localhost:3000?path=pages/detail/detail&id=1"',
    );
  });

  it("encodes quotes so the URL cannot break out of its quotes", () => {
    const { args } = browserCommand('http://x/?q=" & calc & "', "win32");
    expect(args[3]).toBe('"http://x/?q=%22 & calc & %22"');
  });

  it("uses the platform opener on macOS and Linux", () => {
    expect(browserCommand("http://localhost:3000", "darwin").command).toBe("open");
    expect(browserCommand("http://localhost:3000", "linux").command).toBe(
      "xdg-open",
    );
  });
});

describe("missingPageError", () => {
  it("returns null for a known page and for a failed build", () => {
    expect(missingPageError(["pages/index/index"], "pages/index/index")).toBeNull();
    expect(missingPageError([], "pages/typo/index")).toBeNull();
  });

  it("names the unknown page and lists alternatives", () => {
    const error = missingPageError(
      ["pages/index/index", "pages/add/add"],
      "pages/typo/index",
    );
    expect(error).toContain('"pages/typo/index"');
    expect(error).toContain("Available: pages/index/index, pages/add/add");
  });

  it("truncates long page lists", () => {
    const pages = Array.from({ length: 10 }, (_, i) => `pages/p${i}/p${i}`);
    const error = missingPageError(pages, "pages/missing");
    expect(error).toContain("(10 total)");
    expect(error).not.toContain("pages/p8/p8");
  });
});

describe("withInitialPage", () => {
  it("returns the server URL unchanged without a page", () => {
    expect(withInitialPage("http://localhost:3000", undefined)).toBe(
      "http://localhost:3000",
    );
  });

  it("sets path and strips leading slashes", () => {
    expect(withInitialPage("http://localhost:3000/", "/pages/index/index")).toBe(
      "http://localhost:3000/?path=pages/index/index",
    );
  });

  it("keeps the page's own query parameters", () => {
    expect(
      withInitialPage("http://localhost:3000", "pages/detail/detail?id=1&tab=a b"),
    ).toBe("http://localhost:3000?path=pages/detail/detail&id=1&tab=a+b");
  });

  it("rejects a page without a path", () => {
    expect(() => withInitialPage("http://localhost:3000", "?id=1")).toThrow(
      /page path/,
    );
  });
});

describe("createShutdown", () => {
  it("closes once and exits 0", async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const exit = vi.fn();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { stop } = createShutdown(
      { close },
      { exit, onRepeatedSignal: () => undefined },
    );
    stop();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(close).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("exits 1 when close fails", async () => {
    const close = vi.fn().mockRejectedValue(new Error("boom"));
    const exit = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { stop } = createShutdown(
      { close },
      { exit, onRepeatedSignal: () => undefined },
    );
    stop();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    vi.restoreAllMocks();
  });

  it("exits 130 when a signal repeats while close is pending", () => {
    const close = vi.fn(() => new Promise<void>(() => undefined));
    const exit = vi.fn();
    let repeated: (() => void) | undefined;
    const { stop } = createShutdown(
      { close },
      { exit, onRepeatedSignal: (handler) => (repeated = handler) },
    );
    stop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(repeated).toBeDefined();
    repeated!();
    expect(exit).toHaveBeenCalledWith(130);
  });
});

describe("defaultMiniSetup", () => {
  it("is undefined when the project has no setup file", () => {
    expect(defaultMiniSetup(tmpDir, tmpDir)).toBeUndefined();
  });

  it("prefers .ts, then .js, then .mjs", () => {
    writeSetup("wxa.setup.mjs");
    expect(defaultMiniSetup(tmpDir, tmpDir)).toBe(
      join(tmpDir, "tests", "playwright", "wxa.setup.mjs"),
    );
    writeSetup("wxa.setup.js");
    expect(defaultMiniSetup(tmpDir, tmpDir)).toBe(
      join(tmpDir, "tests", "playwright", "wxa.setup.js"),
    );
    writeSetup("wxa.setup.ts");
    expect(defaultMiniSetup(tmpDir, tmpDir)).toBe(
      join(tmpDir, "tests", "playwright", "wxa.setup.ts"),
    );
  });

  it("falls back to the npm root for a build-output wxaProject", () => {
    const projectRoot = join(tmpDir, "dist", "build", "mp-weixin");
    mkdirSync(projectRoot, { recursive: true });
    writeSetup("wxa.setup.ts");
    expect(defaultMiniSetup(projectRoot, tmpDir)).toBe(
      join(tmpDir, "tests", "playwright", "wxa.setup.ts"),
    );
  });
});
