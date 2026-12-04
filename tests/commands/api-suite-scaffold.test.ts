import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { tmpdir } from "os";
import {
  apiSuitePathBlockers,
  initWithApiGate,
  renderCompanionClient,
  renderCompanionSeed,
  writeApiSuiteScaffold,
} from "../../src/commands/api-suite-scaffold.js";

const REPO_ROOT = process.cwd();
const CLIENT_TEMPLATE = join(REPO_ROOT, "templates", "api", "api-client.ts");
const SEED_TEMPLATE = join(REPO_ROOT, "templates", "api", "seed.spec.ts");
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

describe("api companion scaffold", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-api-suite-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("renders the companion client without the API-only marker or Web fallback", () => {
    const rendered = renderCompanionClient(readFileSync(CLIENT_TEMPLATE, "utf-8"));
    expect(rendered).toContain(MARKER);
    expect(rendered).not.toContain("openspec-pw:target=api");
    expect(rendered).not.toContain("process.env.BASE_URL");
    expect(rendered).toContain("process.env.E2E_API_BASE_URL");
    for (const env of [
      "E2E_API_TOKEN",
      "E2E_API_ROLES",
      "E2E_AUTH_API",
      "E2E_USERNAME",
      "E2E_PASSWORD",
    ]) {
      expect(rendered).toContain(env);
    }
  });

  it("renders a seed that fails before any request without an API origin", () => {
    const rendered = renderCompanionSeed(readFileSync(SEED_TEMPLATE, "utf-8"));
    expect(rendered).toContain("test.beforeAll");
    expect(rendered).toContain("Missing API origin");
    expect(rendered).toContain("E2E_API_BASE_URL");
    expect(rendered).toContain("E2E_API_SERVER_COMMAND");
    expect(rendered).not.toContain("process.env.BASE_URL");
    expect(rendered).toContain("API origin ${api.baseURL");
  });

  it("writes a browserless isolated config with a dedicated port and no reuse", () => {
    addWebScaffold(root);
    writeApiSuiteScaffold(root);
    const config = readFileSync(join(root, "playwright.api.config.ts"), "utf-8");
    expect(config).toContain(MARKER);
    expect(config).toContain("testDir: 'tests/api'");
    expect(config).toContain("outputDir: 'tests/api/test-results'");
    expect(config).not.toContain("configDir");
    expect(config).not.toContain("__dirname");
    expect(config).not.toContain("import.meta.url");
    expect(config).toContain("E2E_API_PORT");
    expect(config).toContain("3100");
    expect(config).toContain("reuseExistingServer: false");
    expect(config).toContain("Missing API origin");
    expect(config).not.toContain("process.env.BASE_URL");
    expect(config).not.toContain("process.env.E2E_SERVER_COMMAND");
    expect(config).not.toContain("process.env.PORT");
    expect(config).not.toContain("storageState");
    expect(config).not.toContain("projects:");
    expect(config).not.toContain("chromium");
  });

  it("writes companion docs with the three API variables and run command", () => {
    addWebScaffold(root);
    writeApiSuiteScaffold(root);
    const readme = readFileSync(join(root, "tests", "api", "README.md"), "utf-8");
    expect(readme).toContain("E2E_API_BASE_URL");
    expect(readme).toContain("E2E_API_SERVER_COMMAND");
    expect(readme).toContain("E2E_API_PORT");
    expect(readme).toContain("npx playwright test --config playwright.api.config.ts");
  });

  it("does not generate UI auth assets", () => {
    addWebScaffold(root);
    writeApiSuiteScaffold(root);
    const files = readdirSync(join(root, "tests", "api"), { recursive: true }).map(
      String,
    );
    expect(files.some((file) => file.includes("BasePage"))).toBe(false);
    expect(files.some((file) => file.includes("auth.setup.ts"))).toBe(false);
    expect(files.some((file) => file.includes("credentials.yaml"))).toBe(false);
    expect(files.some((file) => file.includes("test-plan"))).toBe(false);
    expect(files.some((file) => file.includes("app-knowledge"))).toBe(false);
    expect(files).toContain("test-data.ts");
  });

  it("keeps existing companion files on a second run", () => {
    addWebScaffold(root);
    writeApiSuiteScaffold(root);
    write(root, "tests/api/api-client.ts", `// ${MARKER}\n// user edit\n`);
    write(root, "tests/api/README.md", "# user readme\n");
    writeApiSuiteScaffold(root);
    expect(readFileSync(join(root, "tests", "api", "api-client.ts"), "utf-8")).toBe(
      `// ${MARKER}\n// user edit\n`,
    );
    expect(readFileSync(join(root, "tests", "api", "README.md"), "utf-8")).toBe(
      "# user readme\n",
    );
  });

  it("writes the gitignore entry idempotently", () => {
    addWebScaffold(root);
    writeApiSuiteScaffold(root);
    const first = readFileSync(join(root, ".gitignore"), "utf-8");
    expect(first).toContain("tests/api/test-results/");
    writeApiSuiteScaffold(root);
    expect(readFileSync(join(root, ".gitignore"), "utf-8")).toBe(first);
  });

  it("blocks an unmarked tests/api directory and config", () => {
    addWebScaffold(root);
    write(root, "tests/api/custom.spec.ts", "// user\n");
    write(root, "playwright.api.config.ts", "export default {};\n");
    const blockers = apiSuitePathBlockers(root);
    expect(blockers.join("\n")).toMatch(/tests\/api\/ already exists/);
    expect(blockers.join("\n")).toMatch(/playwright\.api\.config\.ts already exists/);
  });

  it("gates init --with-api as proceed/noop/refuse", () => {
    expect(initWithApiGate(root)).toEqual({ action: "proceed" });

    addWebScaffold(root);
    expect(initWithApiGate(root)).toMatchObject({ action: "refuse" });

    const companionRoot = mkdtempSync(join(tmpdir(), "openspec-pw-api-suite-noop-"));
    try {
      addWebScaffold(companionRoot);
      writeApiSuiteScaffold(companionRoot);
      expect(initWithApiGate(companionRoot)).toMatchObject({ action: "noop" });
    } finally {
      rmSync(companionRoot, { recursive: true, force: true });
    }

    const orphanRoot = mkdtempSync(join(tmpdir(), "openspec-pw-api-suite-orphan-"));
    try {
      write(orphanRoot, "tests/api/api-client.ts", `// ${MARKER}\n`);
      expect(initWithApiGate(orphanRoot)).toMatchObject({ action: "refuse" });
    } finally {
      rmSync(orphanRoot, { recursive: true, force: true });
    }
  });
});
