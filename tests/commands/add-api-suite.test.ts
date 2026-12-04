import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";

const COMPANION_MARKER = "openspec-pw:api-suite";
const API_ONLY_MARKER = "openspec-pw:target=api";
const REPO_ROOT = process.cwd();

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function addWebScaffold(root: string): void {
  write(root, "playwright.config.ts", "export default { testDir: 'tests/playwright' };\n");
  write(root, "tests/playwright/seed.spec.ts", "import { test } from '@playwright/test';\n");
}

describe("add api", () => {
  let root: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;
  const logs: string[] = [];
  const errors: string[] = [];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-add-api-"));
    cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(root);
    logs.length = 0;
    errors.length = 0;
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.join(" "));
    });
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.join(" "));
    });
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  async function add(): Promise<number> {
    const { addApiSuite } = await import("../../src/commands/add-api-suite.js");
    return addApiSuite();
  }

  it("installs the companion into an existing Web project without touching it", async () => {
    addWebScaffold(root);
    const webConfig = readFileSync(join(root, "playwright.config.ts"), "utf-8");
    const webSeed = readFileSync(
      join(root, "tests", "playwright", "seed.spec.ts"),
      "utf-8",
    );

    expect(await add()).toBe(0);

    expect(readFileSync(join(root, "playwright.config.ts"), "utf-8")).toBe(webConfig);
    expect(
      readFileSync(join(root, "tests", "playwright", "seed.spec.ts"), "utf-8"),
    ).toBe(webSeed);
    expect(existsSync(join(root, "tests", "api", "seed.spec.ts"))).toBe(true);
    expect(existsSync(join(root, "tests", "api", "test-data.ts"))).toBe(true);
    expect(existsSync(join(root, "tests", "api", "README.md"))).toBe(true);

    const client = readFileSync(join(root, "tests", "api", "api-client.ts"), "utf-8");
    expect(client).toContain(COMPANION_MARKER);
    expect(client).not.toContain(API_ONLY_MARKER);
    const config = readFileSync(join(root, "playwright.api.config.ts"), "utf-8");
    expect(config).toContain(COMPANION_MARKER);
    expect(config).toContain("testDir: 'tests/api'");
    expect(config).not.toContain("process.env.BASE_URL");
    expect(config).not.toContain("process.env.E2E_SERVER_COMMAND");
  });

  it("adds the managed test:api script and preserves existing scripts", async () => {
    addWebScaffold(root);
    write(
      root,
      "package.json",
      JSON.stringify({ scripts: { test: "vitest" }, devDependencies: { "@playwright/test": "^1.0.0" } }),
    );
    expect(await add()).toBe(0);
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.test).toBe("vitest");
    expect(pkg.scripts["test:api"]).toBe(
      "playwright test --config playwright.api.config.ts",
    );
  });

  it("writes a config independent of the project module type", async () => {
    addWebScaffold(root);
    write(root, "package.json", JSON.stringify({ type: "module" }));
    expect(await add()).toBe(0);
    const esm = readFileSync(join(root, "playwright.api.config.ts"), "utf-8");

    rmSync(join(root, "playwright.api.config.ts"));
    write(root, "package.json", JSON.stringify({ type: "commonjs" }));
    expect(await add()).toBe(0);
    const cjs = readFileSync(join(root, "playwright.api.config.ts"), "utf-8");

    expect(cjs).toBe(esm);
    expect(cjs).not.toContain("import.meta.url");
    expect(cjs).not.toContain("__dirname");
  });

  it("backfills a missing config and keeps modified files", async () => {
    addWebScaffold(root);
    expect(await add()).toBe(0);
    const readme = join(root, "tests", "api", "README.md");
    writeFileSync(readme, "# user edit\n");
    rmSync(join(root, "playwright.api.config.ts"));

    expect(await add()).toBe(0);
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(true);
    expect(readFileSync(readme, "utf-8")).toBe("# user edit\n");
  });

  it("refuses an API-only project before writing", async () => {
    write(root, "tests/playwright/api-client.ts", `// ${API_ONLY_MARKER}\n`);
    expect(await add()).toBe(1);
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });

  it("refuses a mini-program project before writing", async () => {
    write(root, "tests/playwright/wxa-test.ts", "export {};\n");
    expect(await add()).toBe(1);
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });

  it("refuses a minimal-mode project before writing", async () => {
    write(
      root,
      "tests/README.md",
      readFileSync(join(REPO_ROOT, "templates", "tests-readme.md"), "utf-8"),
    );
    expect(await add()).toBe(1);
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });

  it("refuses a project without a Web scaffold", async () => {
    expect(await add()).toBe(1);
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });

  it("refuses an unmarked tests/api directory without overwriting it", async () => {
    addWebScaffold(root);
    write(root, "tests/api/custom.spec.ts", "// user test\n");
    expect(await add()).toBe(1);
    expect(readFileSync(join(root, "tests/api/custom.spec.ts"), "utf-8")).toBe(
      "// user test\n",
    );
    expect(existsSync(join(root, "tests/api/api-client.ts"))).toBe(false);
  });

  it("refuses an unmarked playwright.api.config.ts without overwriting it", async () => {
    addWebScaffold(root);
    write(root, "playwright.api.config.ts", "export default {};\n");
    expect(await add()).toBe(1);
    expect(readFileSync(join(root, "playwright.api.config.ts"), "utf-8")).toBe(
      "export default {};\n",
    );
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });

  it("refuses an orphaned companion shape before writing", async () => {
    write(root, "tests/api/api-client.ts", `// ${COMPANION_MARKER}\n`);
    expect(await add()).toBe(1);
    expect(errors.join("\n")).toContain("Invalid project shape");
    expect(existsSync(join(root, "playwright.api.config.ts"))).toBe(false);
  });

  it("refuses an API + mini-program shape before writing", async () => {
    write(root, "tests/playwright/api-client.ts", `// ${API_ONLY_MARKER}\n`);
    write(root, "tests/playwright/wxa-test.ts", "export {};\n");
    expect(await add()).toBe(1);
    expect(errors.join("\n")).toContain("Invalid project shape");
    expect(existsSync(join(root, "tests", "api"))).toBe(false);
  });

  it("prints a copy-pasteable API step for an existing CI workflow", async () => {
    addWebScaffold(root);
    write(root, ".github/workflows/openspec-pw.yml", "name: E2E\njobs: {}\n");

    expect(await add()).toBe(0);

    const text = logs.join("\n");
    expect(text).toContain("has no API step");
    expect(text).toContain("npx playwright test --config playwright.api.config.ts");
    expect(text).toContain("E2E_API_BASE_URL: ${{ secrets.E2E_API_BASE_URL }}");
    // The existing workflow is never rewritten.
    expect(readFileSync(join(root, ".github/workflows/openspec-pw.yml"), "utf-8")).toBe(
      "name: E2E\njobs: {}\n",
    );
  });
});
