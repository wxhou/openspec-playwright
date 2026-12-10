import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";

const REPO_ROOT = process.cwd();
const MARKER = "openspec-pw:api-suite";

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebScaffold(root: string): void {
  write(root, "playwright.config.ts", "export default { testDir: 'tests/playwright' };\n");
  write(root, "tests/playwright/seed.spec.ts", "import { test } from '@playwright/test';\n");
}

function addCompanion(root: string, withConfig = true): void {
  write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
  if (withConfig) {
    write(root, "playwright.api.config.ts", `// ${MARKER}\nexport default {};\n`);
  }
}

/** An openspec-pw rules block marks a project openspec-pw already initialized. */
function markInitialized(root: string): void {
  write(
    root,
    "AGENTS.md",
    "<!-- OPENSPEC-PW:START -->\n# Standards\n<!-- OPENSPEC-PW:END -->\n",
  );
}

describe("update: API companion", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-update-companion-"));
    cpSync(join(REPO_ROOT, "templates"), join(root, "templates"), {
      recursive: true,
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  async function sync(): Promise<void> {
    const { syncProjectTemplates } = await import(
      "../../src/commands/update.js"
    );
    syncProjectTemplates(root, root);
  }

  it("backfills a missing companion config for a Web + companion project", async () => {
    addWebScaffold(root);
    addCompanion(root, false);
    await sync();
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(true);
    const config = readFileSync(join(root, "playwright.api.config.ts"), "utf-8");
    expect(config).toContain(MARKER);
    expect(config).toContain("testDir: 'tests/api'");
  });

  it("preserves modified companion files and warns on drift", async () => {
    addWebScaffold(root);
    addCompanion(root);
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n// user edit\n`);
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      await sync();
    } finally {
      spy.mockRestore();
    }
    expect(readFileSync(join(root, "tests/api/api-client.ts"), "utf-8")).toBe(
      `// ${MARKER}\n// user edit\n`,
    );
    expect(logs.join("\n")).toContain(
      "tests/api/api-client.ts differs from the bundled template",
    );
  });

  it("refuses an invalid shape before writing", async () => {
    write(root, "tests/playwright/wxa-test.ts", "export {};");
    write(root, "tests/playwright/api-client.ts", "// openspec-pw:target=api\nexport {};");
    const { update } = await import("../../src/commands/update.js");
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    const logs: string[] = [];
    const errors: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation((line: unknown) => {
      errors.push(String(line));
    });
    let exitCode: typeof process.exitCode;
    try {
      await update({});
      exitCode = process.exitCode;
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
      cwdSpy.mockRestore();
      process.exitCode = undefined;
    }
    expect(exitCode).toBe(1);
    expect(errors.join("\n")).toContain("Invalid project shape");
    expect(existsSync(join(root, "tests/playwright/api-client.ts"))).toBe(true);
  });

  it("warns when an existing CI workflow has no API step", async () => {
    addWebScaffold(root);
    addCompanion(root);
    write(root, ".github/workflows/openspec-pw.yml", "name: E2E\n");
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      await sync();
    } finally {
      spy.mockRestore();
    }
    expect(logs.join("\n")).toContain("has no API step");
    expect(logs.join("\n")).toContain("E2E_API_BASE_URL");
    expect(readFileSync(join(root, ".github/workflows/openspec-pw.yml"), "utf-8")).toBe(
      "name: E2E\n",
    );
  });

  it("backs a missing companion template without touching Web files", async () => {
    addWebScaffold(root);
    addCompanion(root);
    const webSeed = readFileSync(
      join(root, "tests/playwright/seed.spec.ts"),
      "utf-8",
    );
    const { syncApiSuiteTemplates } = await import(
      "../../src/commands/api-suite-scaffold.js"
    );
    syncApiSuiteTemplates(root, root);
    expect(existsSync(join(root, "tests", "api", "seed.spec.ts"))).toBe(true);
    expect(
      readFileSync(join(root, "tests/playwright/seed.spec.ts"), "utf-8"),
    ).toBe(webSeed);
  });

  it("does nothing for a Web-only project", async () => {
    addWebScaffold(root);
    await sync();
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(false);
  });

  it("reports an orphaned companion before the Web early return", async () => {
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n`);
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    const previous = process.exitCode;
    try {
      await sync();
    } finally {
      spy.mockRestore();
      process.exitCode = previous;
    }
    expect(logs.join("\n")).toContain("Invalid project shape");
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(false);
  });

  it("--no-skill skips companion repair", async () => {
    mkdirSync(join(root, "openspec"), { recursive: true });
    markInitialized(root);
    addWebScaffold(root);
    addCompanion(root, false);
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      const { update } = await import("../../src/commands/update.js");
      await update({ cli: false, skill: false, mcp: false });
    } finally {
      logSpy.mockRestore();
      cwdSpy.mockRestore();
    }
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(false);
    // Positive proof the initialization gate let the run through.
    expect(logs.join("\n")).toContain("--no-skill");
  });
});
