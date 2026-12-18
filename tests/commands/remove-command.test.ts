import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { basename, join } from "path";
import { fileURLToPath } from "url";

// Keep real shared exports, stub only detectCodeGraphStatus so the
// CodeGraph cleanup note is controllable without touching the real CLI.
// removeChecklist stays real unless a test overrides it.
vi.mock("../../src/shared/index.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/shared/index.js")>();
  return { ...actual, detectCodeGraphStatus: vi.fn(), removeChecklist: vi.fn(actual.removeChecklist) };
});

// Keep real editors exports, stub detectAdapters so the removal only sees
// the adapters this test controls (no real ~/.claude.json etc).
vi.mock("../../src/commands/editors.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/commands/editors.js")>();
  return { ...actual, detectAdapters: vi.fn() };
});

// Deterministic CLI major: resolveArtifactStyle() reads this mock inside the
// registry too, unlike a barrel-level stub.
vi.mock("../../src/shared/openspec-version.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/shared/openspec-version.js")>();
  return { ...actual, openSpecCliStatus: vi.fn(() => ({ ok: true, major: 1 })) };
});

import {
  detectCodeGraphStatus,
  removeChecklist,
  generatedEslintConfigVariants,
  renderWorkflowTemplate,
} from "../../src/shared/index.js";
import {
  buildCommandMeta,
  detectAdapters,
  cursorAdapter,
  getAdapter,
  installCommand,
} from "../../src/commands/editors.js";
import { openSpecCliStatus } from "../../src/shared/openspec-version.js";
import { bundledTemplatePath } from "../../src/shared/drift.js";
import {
  describePlan,
  removeInProject,
  removeSingle,
  RemoveError,
} from "../../src/commands/remove.js";
import { syncRunner } from "../../src/commands/miniprogram-runner.js";
import {
  GIT_HOOK_BEGIN,
  installGitHook,
} from "../../src/commands/git-hooks.js";

const mockedDetectCodeGraphStatus = vi.mocked(detectCodeGraphStatus);
const mockedDetectAdapters = vi.mocked(detectAdapters);
const mockedRemoveChecklist = vi.mocked(removeChecklist);
const mockedResolveStyleProbe = vi.mocked(openSpecCliStatus);

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "ospw-remove-"));
  mockedDetectCodeGraphStatus.mockReset();
  mockedDetectAdapters.mockReset();
  mockedDetectAdapters.mockReturnValue([]);
  mockedResolveStyleProbe.mockReset();
  mockedResolveStyleProbe.mockReturnValue({ ok: true, major: 1 });
  mockedDetectCodeGraphStatus.mockReturnValue({
    cliInstalled: false,
    indexed: false,
    mcpInstalledAdapters: [],
  });
  mockedRemoveChecklist.mockClear();
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("removeInProject() CodeGraph cleanup note", () => {
  it("prints codegraph uninstall note when the MCP is installed", async () => {
    mockedDetectAdapters.mockReturnValue([cursorAdapter]);
    mockedDetectCodeGraphStatus.mockReturnValue({
      cliInstalled: true,
      indexed: true,
      mcpInstalledAdapters: ["cursor"],
    });

    const spy = vi.spyOn(console, "log");
    await removeInProject(tmp);
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining("codegraph uninstall"),
    );
    spy.mockRestore();
  });

  it("prints no codegraph note when the MCP is not installed", async () => {
    mockedDetectAdapters.mockReturnValue([cursorAdapter]);

    const spy = vi.spyOn(console, "log");
    await removeInProject(tmp);
    expect(spy).not.toHaveBeenCalledWith(
      expect.stringContaining("codegraph uninstall"),
    );
    spy.mockRestore();
  });
});

// ─── Characterization: section order + artifact removal ───────────────────

describe("removeInProject() characterization (section output + file removal)", () => {
  it("removes cursor artifacts + AGENTS.md block, preserves MCP config", async () => {
    mockedDetectAdapters.mockReturnValue([cursorAdapter]);

    mkdirSync(join(tmp, ".cursor", "commands"), { recursive: true });
    writeFileSync(join(tmp, ".cursor", "commands", "opsx-e2e.md"), "cmd");
    mkdirSync(join(tmp, ".cursor", "skills", "opsx-e2e"), { recursive: true });
    writeFileSync(join(tmp, ".cursor", "skills", "opsx-e2e", "SKILL.md"), "s");
    const mcpPath = join(tmp, ".cursor", "mcp.json");
    const mcpOriginal = JSON.stringify({
      mcpServers: { "playwright": { command: "npx", args: ["p"] } },
    });
    writeFileSync(mcpPath, mcpOriginal);
    mkdirSync(join(tmp, ".claude", "skills", "openspec-e2e"), { recursive: true });
    writeFileSync(join(tmp, ".claude", "skills", "openspec-e2e", "SKILL.md"), "old");
    writeFileSync(
      join(tmp, "AGENTS.md"),
      "user\n\n<!-- OPENSPEC-PW:START -->\nstandards\n<!-- OPENSPEC-PW:END -->\n",
    );

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    const sectionOrder = [
      "Removing E2E Commands",
      "Removing Schema",
      "Cleaning Rules Files",
      "Summary",
    ];
    const positions = sectionOrder.map((s) =>
      lines.findIndex((l) => String(l).includes(s)),
    );
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(lines.join("\n")).not.toContain("Retired");
    expect(lines.join("\n")).not.toContain("Removing Playwright MCP");

    expect(existsSync(join(tmp, ".cursor", "commands", "opsx-e2e.md"))).toBe(false);
    expect(existsSync(join(tmp, ".cursor", "skills", "opsx-e2e", "SKILL.md"))).toBe(false);
    expect(readFileSync(mcpPath, "utf-8")).toBe(mcpOriginal);
    // A pre-0.3.74 skill directory is no longer tool territory — left in place.
    expect(existsSync(join(tmp, ".claude", "skills", "openspec-e2e"))).toBe(true);
    const agentsAfter = readFileSync(join(tmp, "AGENTS.md"), "utf-8");
    expect(agentsAfter).toContain("user");
    expect(agentsAfter).not.toContain("OPENSPEC-PW:START");
  });

  it("deletes a rules copy written by an older update (single newline after the title)", async () => {
    writeFileSync(
      join(tmp, "AGENTS.md"),
      `# ${basename(tmp)}\n<!-- OPENSPEC-PW:START -->\n\nold standards\n\n<!-- OPENSPEC-PW:END -->\n`,
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, "AGENTS.md"))).toBe(false);
  });
});

// ─── 2.x cross-style cleanup ──────────────────────────────────────────────

describe("removeInProject() 2.x cleanup of 1.x leftovers", () => {
  const meta = () =>
    buildCommandMeta(
      readFileSync(bundledTemplatePath("templates/e2e-command.md"), "utf-8"),
    );

  it("deletes an untouched 1.x artifact and keeps a user-edited one", async () => {
    mockedResolveStyleProbe.mockReturnValue({ ok: true, major: 2 });
    const cursorOld = getAdapter("cursor", "opsx")!;
    const claudeOld = getAdapter("claude", "opsx")!;
    installCommand(cursorOld, meta(), tmp);
    installCommand(claudeOld, meta(), tmp);
    writeFileSync(join(tmp, claudeOld.commandFilePath("e2e")), "my own workflow\n");

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(existsSync(join(tmp, cursorOld.commandFilePath("e2e")))).toBe(false);
    expect(existsSync(join(tmp, ".cursor", "skills", "opsx-e2e"))).toBe(false);
    expect(readFileSync(join(tmp, claudeOld.commandFilePath("e2e")), "utf-8")).toBe(
      "my own workflow\n",
    );
    expect(lines.join("\n")).toContain("differs from this tool's 1.x output");
  });

  it("keeps edited 1.x artifacts out of the removal plan", async () => {
    mockedResolveStyleProbe.mockReturnValue({ ok: true, major: 2 });
    const claudeOld = getAdapter("claude", "opsx")!;
    installCommand(claudeOld, meta(), tmp);
    writeFileSync(join(tmp, claudeOld.commandFilePath("e2e")), "my own workflow\n");

    expect(describePlan(tmp)).not.toContain("commands");

    installCommand(getAdapter("cursor", "opsx")!, meta(), tmp);
    expect(describePlan(tmp)).toContain("commands 2");
  });
});

// ─── Lint-config products ─────────────────────────────────────────────────

describe("removeInProject() lint config", () => {
  it("removes the ruff managed block and deletes a block-only file", async () => {
    const ruffConfig =
      '# openspec-pw: lint-guidelines begin\n[lint]\nextend-select = ["B904"]\n# openspec-pw: lint-guidelines end\n';
    writeFileSync(join(tmp, "ruff.toml"), ruffConfig);

    await removeInProject(tmp);

    expect(existsSync(join(tmp, "ruff.toml"))).toBe(false);
  });

  it("keeps bytes outside the ruff block intact", async () => {
    const before = '[project]\nname = "demo"\n\n';
    const after = "\n[tool.black]\nline-length = 88\n";
    writeFileSync(
      join(tmp, "pyproject.toml"),
      `${before}# openspec-pw: lint-guidelines begin\n[tool.ruff.lint]\nextend-select = ["B904"]\n# openspec-pw: lint-guidelines end\n${after}`,
    );

    await removeInProject(tmp);

    const content = readFileSync(join(tmp, "pyproject.toml"), "utf-8");
    expect(content).toBe(`${before}${after}`);
  });

  it("removes an unmodified generated eslint config", async () => {
    const generated = generatedEslintConfigVariants()[0];
    writeFileSync(join(tmp, "eslint.config.mjs"), generated);

    await removeInProject(tmp);

    expect(existsSync(join(tmp, "eslint.config.mjs"))).toBe(false);
  });

  it("keeps a modified generated eslint config with a notice", async () => {
    const modified = `${generatedEslintConfigVariants()[0]}\n// my tweak\n`;
    writeFileSync(join(tmp, "eslint.config.mjs"), modified);

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(join(tmp, "eslint.config.mjs"), "utf-8")).toBe(modified);
    expect(lines.some((l) => l.includes("differs from the generated config"))).toBe(true);
  });

  it("never touches a user-authored eslint config", async () => {
    const own = "export default [];\n";
    writeFileSync(join(tmp, "eslint.config.mjs"), own);

    await removeInProject(tmp);

    expect(readFileSync(join(tmp, "eslint.config.mjs"), "utf-8")).toBe(own);
  });

  it("fails honestly when a ruff config exists but cannot be read", async () => {
    // A directory with the config's name is unreadable as a file on every
    // platform, deterministically (no chmod tricks, no root/admin variance).
    mkdirSync(join(tmp, "pyproject.toml"));

    await expect(removeInProject(tmp)).rejects.toThrow(
      /failed to inspect lint config: pyproject\.toml/,
    );
  });

  it("keeps an oversized ruff config instead of reading it whole", async () => {
    writeFileSync(
      join(tmp, "ruff.toml"),
      `# openspec-pw: lint-guidelines begin\n[lint]\nextend-select = ["B904"]\n# openspec-pw: lint-guidelines end\n${"#".repeat(1024 * 1024)}\n`,
    );

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(existsSync(join(tmp, "ruff.toml"))).toBe(true);
    expect(lines.some((l) => l.includes("too large to verify"))).toBe(true);
  });
});

// ─── CI workflow ─────────────────────────────────────────────────────────

describe("removeInProject() CI workflow", () => {
  const template = readFileSync(
    fileURLToPath(new URL("../../templates/github-workflow.yml", import.meta.url)),
    "utf-8",
  );

  it("removes the workflow when it matches the bundled template", async () => {
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(join(tmp, ".github", "workflows", "openspec-pw.yml"), template);

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
    // The empty .github/workflows chain is cleaned too.
    expect(existsSync(join(tmp, ".github"))).toBe(false);
  });

  it("removes a mini-program workflow rendered for the target", async () => {
    writeFileSync(join(tmp, "project.config.json"), "{}");
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:mp-weixin": "uni build" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "miniprogram", buildCommand: "npm run build:mp-weixin" }),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
  });

  it("removes an API workflow rendered without a lockfile, even after a lock appears", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "api-client.ts"), "// openspec-pw:target=api\nexport {};");
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "api", apiHasLockfile: false }),
    );
    // The lockfile arrived after generation — ownership must survive that.
    writeFileSync(join(tmp, "package-lock.json"), "{}");

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
  });

  it("removes an API workflow rendered with a lockfile when the lock is gone", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "api-client.ts"), "// openspec-pw:target=api\nexport {};");
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "api", apiHasLockfile: true }),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
  });

  it("refuses an invalid shape before deleting anything", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "tests", "playwright", "api-client.ts"),
      "// openspec-pw:target=api\nexport {};",
    );

    await expect(removeInProject(tmp)).rejects.toThrow(/Invalid project shape/);
    expect(existsSync(join(tmp, "tests", "playwright", "wxa-test.ts"))).toBe(true);
  });

  it("removes a companion-rendered Web + API workflow", async () => {
    writeFileSync(join(tmp, "playwright.config.ts"), "export default {};");
    mkdirSync(join(tmp, "tests", "api"), { recursive: true });
    writeFileSync(join(tmp, "tests", "api", "api-client.ts"), "// openspec-pw:api-suite\nexport {};");
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "web", apiCompanion: true }),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
    // The companion suite itself is preserved.
    expect(existsSync(join(tmp, "tests", "api", "api-client.ts"))).toBe(true);
  });

  it("keeps a modified companion workflow", async () => {
    writeFileSync(join(tmp, "playwright.config.ts"), "export default {};");
    mkdirSync(join(tmp, "tests", "api"), { recursive: true });
    writeFileSync(join(tmp, "tests", "api", "api-client.ts"), "// openspec-pw:api-suite\nexport {};");
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "web", apiCompanion: true }) +
        "\n# local edit\n",
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(true);
  });

  it("dry-run plan lists the mini-program workflow that --yes would remove", () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:mp-weixin": "uni build" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "miniprogram", buildCommand: "npm run build:mp-weixin" }),
    );

    expect(describePlan(tmp)).toContain("CI workflow");
  });

  it("removes the generated mini-program README", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "tests", "playwright", "README.md"),
      readFileSync(
        fileURLToPath(new URL("../../templates/miniprogram/tests-readme.md", import.meta.url)),
        "utf-8",
      ),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, "tests", "playwright", "README.md"))).toBe(false);
  });

  it("keeps a modified mini-program README with a notice", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(join(tmp, "tests", "playwright", "README.md"), "# my notes\n");

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(existsSync(join(tmp, "tests", "playwright", "README.md"))).toBe(true);
    expect(lines.join("\n")).toContain("tests/playwright/README.md differs");
  });

  it("lists the mini-program README in the dry-run plan", () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "tests", "playwright", "README.md"),
      readFileSync(
        fileURLToPath(new URL("../../templates/miniprogram/tests-readme.md", import.meta.url)),
        "utf-8",
      ),
    );

    expect(describePlan(tmp)).toContain("tests/playwright/README.md");
  });

  it("keeps the API config, client and tests; removes only the pristine README", async () => {
    const testsDir = join(tmp, "tests", "playwright");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(tmp, "playwright.config.ts"), "export default {};\n");
    writeFileSync(join(testsDir, "api-client.ts"), "// openspec-pw:target=api\nexport {};\n");
    writeFileSync(join(testsDir, "users.spec.ts"), "// user test\n");
    writeFileSync(
      join(testsDir, "README.md"),
      readFileSync(
        fileURLToPath(new URL("../../templates/api/tests-readme.md", import.meta.url)),
        "utf-8",
      ),
    );

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(existsSync(join(tmp, "playwright.config.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "api-client.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "users.spec.ts"))).toBe(true);
    expect(existsSync(join(testsDir, "README.md"))).toBe(false);
    expect(lines.join("\n")).toContain("API scaffold kept");
  });

  it("lists the API README and kept suite in the dry-run plan", () => {
    const testsDir = join(tmp, "tests", "playwright");
    mkdirSync(testsDir, { recursive: true });
    writeFileSync(join(testsDir, "api-client.ts"), "// openspec-pw:target=api\nexport {};\n");
    writeFileSync(
      join(testsDir, "README.md"),
      readFileSync(
        fileURLToPath(new URL("../../templates/api/tests-readme.md", import.meta.url)),
        "utf-8",
      ),
    );

    const plan = describePlan(tmp);
    expect(plan).toContain("tests/playwright/README.md");
    expect(plan).toContain("kept: API config, api-client.ts, tests/");
  });

  it("still recognizes its workflow after the build script is renamed", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:mp-weixin": "uni build" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "miniprogram", buildCommand: "npm run build:mp-weixin" }),
    );
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:weapp": "uni build -p mp-weixin" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
  });

  it("still recognizes its workflow after the build script is removed", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "miniprogram", buildCommand: "npm run build:mp-weixin" }),
    );
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({ scripts: { dev: "uni" }, devDependencies: { "@dcloudio/uni-app": "^3.0.0" } }),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
  });

  it("still recognizes its workflow after a build script is added", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      renderWorkflowTemplate(template, { target: "miniprogram", buildCommand: null }),
    );
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:mp-weixin": "uni build -p mp-weixin" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(false);
  });

  it("keeps a workflow the user added their own npm step to", async () => {
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "wxa-test.ts"), "export {};");
    writeFileSync(
      join(tmp, "package.json"),
      JSON.stringify({
        scripts: { dev: "uni", "build:mp-weixin": "uni build -p mp-weixin" },
        devDependencies: { "@dcloudio/uni-app": "^3.0.0" },
      }),
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(tmp, ".github", "workflows", "openspec-pw.yml"),
      `${renderWorkflowTemplate(template, { target: "miniprogram", buildCommand: "npm run build:mp-weixin" })}\n      - run: npm run my-own-step\n`,
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-pw.yml"))).toBe(true);
  });

  it("keeps a user-modified workflow with a notice", async () => {    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    const modified = `${template}\n# local tweak\n`;
    writeFileSync(join(tmp, ".github", "workflows", "openspec-pw.yml"), modified);

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(
      readFileSync(join(tmp, ".github", "workflows", "openspec-pw.yml"), "utf-8"),
    ).toBe(modified);
    expect(lines.some((l) => l.includes("differs from the bundled template"))).toBe(true);
  });

  it("fails honestly when the workflow cannot be read", async () => {
    // Same deterministic trick: a directory at the workflow path is never a
    // readable file, so "user-modified" would be a lie.
    mkdirSync(join(tmp, ".github", "workflows", "openspec-pw.yml"), {
      recursive: true,
    });

    await expect(removeInProject(tmp)).rejects.toThrow(
      /cannot read .*openspec-pw\.yml to verify ownership/,
    );
  });

  it("removes the auto pipeline workflow when it matches the bundled template", async () => {
    const auto = readFileSync(
      fileURLToPath(new URL("../../templates/auto-pipeline.yml", import.meta.url)),
      "utf-8",
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(join(tmp, ".github", "workflows", "openspec-auto.yml"), auto);

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-auto.yml"))).toBe(false);
  });

  it("keeps a user-modified auto pipeline workflow with a notice", async () => {
    const auto = readFileSync(
      fileURLToPath(new URL("../../templates/auto-pipeline.yml", import.meta.url)),
      "utf-8",
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    writeFileSync(join(tmp, ".github", "workflows", "openspec-auto.yml"), `${auto}\n# local tweak\n`);

    await removeInProject(tmp);

    expect(existsSync(join(tmp, ".github", "workflows", "openspec-auto.yml"))).toBe(true);
  });

  it("removes an API auto pipeline rendered with either lockfile variant", async () => {
    const auto = readFileSync(
      fileURLToPath(new URL("../../templates/auto-pipeline.yml", import.meta.url)),
      "utf-8",
    );
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(
      join(tmp, "tests", "playwright", "api-client.ts"),
      "// openspec-pw:target=api\n",
    );
    const workflow = join(tmp, ".github", "workflows", "openspec-auto.yml");

    for (const apiHasLockfile of [true, false]) {
      mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
      writeFileSync(
        workflow,
        renderWorkflowTemplate(auto, { target: "api", apiHasLockfile }),
      );
      await removeInProject(tmp);
      expect(existsSync(workflow)).toBe(false);
    }
  });

  it("keeps a user-modified API auto pipeline", async () => {
    const auto = readFileSync(
      fileURLToPath(new URL("../../templates/auto-pipeline.yml", import.meta.url)),
      "utf-8",
    );
    mkdirSync(join(tmp, "tests", "playwright"), { recursive: true });
    writeFileSync(
      join(tmp, "tests", "playwright", "api-client.ts"),
      "// openspec-pw:target=api\n",
    );
    mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    const workflow = join(tmp, ".github", "workflows", "openspec-auto.yml");
    writeFileSync(
      workflow,
      `${renderWorkflowTemplate(auto, { target: "api", apiHasLockfile: true })}\n# local tweak\n`,
    );

    await removeInProject(tmp);

    expect(existsSync(workflow)).toBe(true);
  });
});

// ─── MCP ownership ──────────────────────────────────────────────────────

describe("removeInProject() MCP ownership", () => {
  it("preserves a lone playwright entry when invoked explicitly", async () => {
    const opencode = join(tmp, "opencode.json");
    const original = JSON.stringify({
      mcp: { "playwright": { type: "local", command: ["npx"] } },
    });
    writeFileSync(opencode, original);

    await removeInProject(tmp);

    expect(readFileSync(opencode, "utf-8")).toBe(original);
  });

  it("preserves the legacy playwright entry in batch mode", async () => {
    const mcp = join(tmp, ".mcp.json");
    const original = JSON.stringify({
      mcpServers: { playwright: { command: "npx" } },
    });
    writeFileSync(mcp, original);

    await removeInProject(tmp, { all: true });

    expect(readFileSync(mcp, "utf-8")).toBe(original);
  });
});

// ─── Git hook ────────────────────────────────────────────────────────────

describe("removeInProject() git hook", () => {
  const prePush = () => join(tmp, ".git", "hooks", "pre-push");
  const initGit = () => execFileSync("git", ["init", "-q"], { cwd: tmp });

  it("removes the managed block and preserves user hook content", async () => {
    initGit();
    const original = "#!/bin/sh\necho user-check\n";
    writeFileSync(prePush(), original);
    installGitHook(tmp, "static");

    await removeInProject(tmp);

    expect(readFileSync(prePush(), "utf-8")).toBe(original);
  });

  it("deletes a tool-only git hook", async () => {
    initGit();
    installGitHook(tmp, "static");

    await removeInProject(tmp);

    expect(existsSync(prePush())).toBe(false);
  });

  it("skips malformed markers with a notice and keeps the file", async () => {
    initGit();
    const original = `#!/bin/sh\n${GIT_HOOK_BEGIN}\n`;
    writeFileSync(prePush(), original);
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(prePush(), "utf-8")).toBe(original);
    expect(lines.join("\n")).toContain("Git hook skipped");
  });

  it("skips a symlinked hook target", async () => {
    if (process.platform === "win32") return;
    initGit();
    const outside = mkdtempSync(join(tmpdir(), "ospw-git-hook-outside-"));
    try {
      const target = join(outside, "pre-push");
      const original = "#!/bin/sh\necho shared\n";
      writeFileSync(target, original);
      symlinkSync(target, prePush());
      const lines: string[] = [];
      const spy = vi.spyOn(console, "log");
      spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
      try {
        await removeInProject(tmp);
      } finally {
        spy.mockRestore();
      }

      expect(readFileSync(target, "utf-8")).toBe(original);
      expect(lines.join("\n")).toContain("Git hook skipped");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("skips a global core.hooksPath outside the repository", async () => {
    initGit();
    const outside = mkdtempSync(join(tmpdir(), "ospw-git-hook-shared-"));
    try {
      const sharedHook = join(outside, "pre-push");
      const original = `#!/bin/sh\n${GIT_HOOK_BEGIN}\necho shared\n`;
      writeFileSync(sharedHook, original);
      execFileSync("git", ["config", "core.hooksPath", outside], { cwd: tmp });
      const lines: string[] = [];
      const spy = vi.spyOn(console, "log");
      spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
      try {
        await removeInProject(tmp);
      } finally {
        spy.mockRestore();
      }

      expect(readFileSync(sharedHook, "utf-8")).toBe(original);
      expect(lines.join("\n")).toContain("Git hook skipped");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("does not clean git hooks in batch mode", async () => {
    initGit();
    installGitHook(tmp, "static");

    await removeInProject(tmp, { all: true });

    expect(existsSync(prePush())).toBe(true);
  });
});

// ─── Stop hook ───────────────────────────────────────────────────────────

describe("removeInProject() stop hook", () => {
  it("reports failure instead of success when settings.json is unparsable", async () => {
    mkdirSync(join(tmp, ".claude"), { recursive: true });
    writeFileSync(join(tmp, ".claude", "settings.json"), "{ not json");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await removeSingle(tmp)).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

// ─── Error path ──────────────────────────────────────────────────────────

describe("removeInProject() error path", () => {
  it("wraps a failure in RemoveError with the changes made so far", async () => {
    mockedDetectAdapters.mockReturnValue([cursorAdapter]);
    mkdirSync(join(tmp, ".cursor", "commands"), { recursive: true });
    writeFileSync(join(tmp, ".cursor", "commands", "opsx-e2e.md"), "cmd");
    mockedRemoveChecklist.mockImplementationOnce(() => {
      throw new Error("boom");
    });

    const err = await removeInProject(tmp).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RemoveError);
    expect((err as RemoveError).modified.length).toBeGreaterThan(0);
  });

  it("removeSingle returns exit code 1 and keeps completed changes", async () => {
    mockedDetectAdapters.mockReturnValue([cursorAdapter]);
    mkdirSync(join(tmp, ".cursor", "commands"), { recursive: true });
    writeFileSync(join(tmp, ".cursor", "commands", "opsx-e2e.md"), "cmd");
    mockedRemoveChecklist.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const code = await removeSingle(tmp);

    errorSpy.mockRestore();
    expect(code).toBe(1);
    expect(existsSync(join(tmp, ".cursor", "commands", "opsx-e2e.md"))).toBe(false);
  });

  it("removeSingle returns 0 on an uninstalled project (idempotent)", async () => {
    const code = await removeSingle(tmp);
    expect(code).toBe(0);
  });
});

// ─── User data ───────────────────────────────────────────────────────────

describe("removeInProject() user data", () => {
  it("never deletes credentials, real tests, or openspec specs", async () => {
    mkdirSync(join(tmp, "tests", "playwright", "changes", "demo"), { recursive: true });
    writeFileSync(join(tmp, "tests", "playwright", "credentials.yaml"), "username: u\n");
    writeFileSync(
      join(tmp, "tests", "playwright", "changes", "demo", "demo.spec.ts"),
      "// real test\n",
    );
    mkdirSync(join(tmp, "openspec", "specs", "cap"), { recursive: true });
    writeFileSync(join(tmp, "openspec", "specs", "cap", "spec.md"), "# spec\n");

    await removeInProject(tmp);

    expect(existsSync(join(tmp, "tests", "playwright", "credentials.yaml"))).toBe(true);
    expect(
      existsSync(join(tmp, "tests", "playwright", "changes", "demo", "demo.spec.ts")),
    ).toBe(true);
    expect(existsSync(join(tmp, "openspec", "specs", "cap", "spec.md"))).toBe(true);
  });
});

// ─── Minimal / mixed projects ────────────────────────────────────────────

describe("removeInProject() minimal-mode project (standards only, no command artifacts)", () => {
  it("removes the tool-owned tests/README.md and the standards block with zero detected editors", async () => {
    const template = readFileSync(
      fileURLToPath(new URL("../../templates/tests-readme.md", import.meta.url)),
      "utf-8",
    );
    mkdirSync(join(tmp, "tests"), { recursive: true });
    writeFileSync(join(tmp, "tests", "README.md"), template);
    writeFileSync(
      join(tmp, "AGENTS.md"),
      "user\n\n<!-- OPENSPEC-PW:START -->\nstandards\n<!-- OPENSPEC-PW:END -->\n",
    );

    await removeInProject(tmp);

    expect(existsSync(join(tmp, "tests", "README.md"))).toBe(false);
    const agentsAfter = readFileSync(join(tmp, "AGENTS.md"), "utf-8");
    expect(agentsAfter).toContain("user");
    expect(agentsAfter).not.toContain("OPENSPEC-PW:START");
    expect(agentsAfter).not.toContain("standards");
  });

  it("cleans a rules file larger than the discovery signal cap", async () => {
    const filler = "x".repeat(1024 * 1024 + 16);
    writeFileSync(
      join(tmp, "AGENTS.md"),
      `user\n\n${filler}\n\n<!-- OPENSPEC-PW:START -->\nstandards\n<!-- OPENSPEC-PW:END -->\n`,
    );

    await removeInProject(tmp);

    const after = readFileSync(join(tmp, "AGENTS.md"), "utf-8");
    expect(after).not.toContain("OPENSPEC-PW:START");
    expect(after).toContain("user");
  });

  it("keeps a user-modified tests/README.md with a notice", async () => {
    mkdirSync(join(tmp, "tests"), { recursive: true });
    writeFileSync(join(tmp, "tests", "README.md"), "# my own readme");

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    expect(existsSync(join(tmp, "tests", "README.md"))).toBe(true);
    expect(lines.some((l) => l.includes("kept (user-modified or user-owned)"))).toBe(true);
  });
});

describe("removeInProject() mixed project: cursor detected, claude wrapper only", () => {
  it("cleans the CLAUDE.md wrapper even when claude is not detected", async () => {
    mockedDetectAdapters.mockReturnValue([cursorAdapter]);
    writeFileSync(
      join(tmp, "AGENTS.md"),
      "user\n\n<!-- OPENSPEC-PW:START -->\nstandards\n<!-- OPENSPEC-PW:END -->\n",
    );
    writeFileSync(
      join(tmp, "CLAUDE.md"),
      "preamble\n<!-- OPENSPEC-PW:START -->\nwrapper\n<!-- OPENSPEC-PW:END -->\n",
    );

    await removeInProject(tmp);

    const agentsAfter = readFileSync(join(tmp, "AGENTS.md"), "utf-8");
    const claudeAfter = readFileSync(join(tmp, "CLAUDE.md"), "utf-8");
    expect(agentsAfter).not.toContain("OPENSPEC-PW:START");
    expect(claudeAfter).not.toContain("OPENSPEC-PW:START");
    expect(claudeAfter).toContain("preamble");
  });
});

describe("removeInProject() sensitive managed paths", () => {
  it("warns about every adapter MCP config left on disk", async () => {
    writeFileSync(
      join(tmp, ".gitignore"),
      "# openspec-pw: begin managed block\n.mcp.json\n# openspec-pw: end managed block\n",
    );
    mkdirSync(join(tmp, ".gemini"), { recursive: true });
    writeFileSync(
      join(tmp, ".gemini", "settings.json"),
      JSON.stringify({ mcpServers: { "playwright": { command: "npx" } } }),
    );
    writeFileSync(join(tmp, ".mcp.json"), JSON.stringify({ mcpServers: {} }));

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((m) => {
      logs.push(String(m));
    });
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }

    const output = logs.join("\n");
    expect(output).toMatch(/\.mcp\.json kept on disk/);
    expect(output).toMatch(/\.gemini[\\/]settings\.json kept on disk/);
  });
});

describe("removeInProject() symlink safety", () => {
  it("does not recurse into a symlinked skills directory", async () => {
    if (process.platform === "win32") return;
    const outside = mkdtempSync(join(tmpdir(), "ospw-outside-"));
    try {
      const skill = join(outside, "skills", "openspec-e2e");
      mkdirSync(skill, { recursive: true });
      writeFileSync(join(skill, "keep.md"), "user file");
      symlinkSync(outside, join(tmp, ".claude"));

      await removeInProject(tmp);

      expect(readFileSync(join(skill, "keep.md"), "utf-8")).toBe("user file");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("does not rewrite a symlinked .gitignore", async () => {
    if (process.platform === "win32") return;
    const outside = mkdtempSync(join(tmpdir(), "ospw-outside-"));
    try {
      const external = join(outside, ".gitignore");
      const original =
        "node_modules\n" +
        "# openspec-pw: begin managed block\n" +
        "/tests/playwright/changes/\n" +
        "# openspec-pw: end managed block\n";
      writeFileSync(external, original);
      symlinkSync(external, join(tmp, ".gitignore"));

      await removeInProject(tmp);

      expect(readFileSync(external, "utf-8")).toBe(original);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("keeps an official OPENSPEC: block written by the openspec CLI", async () => {
    const official =
      "# Project\n\n<!-- OPENSPEC:START -->\nOfficial instructions.\n<!-- OPENSPEC:END -->\n";
    writeFileSync(join(tmp, "AGENTS.md"), official);

    await removeInProject(tmp);

    expect(readFileSync(join(tmp, "AGENTS.md"), "utf-8")).toBe(official);
  });

  it("skips an MCP config that resolves outside the project", async () => {
    if (process.platform === "win32") return;
    const outside = mkdtempSync(join(tmpdir(), "ospw-outside-"));
    try {
      const external = join(outside, ".mcp.json");
      const config = JSON.stringify({
        mcpServers: { "playwright": { command: "npx" } },
      });
      writeFileSync(external, config);
      symlinkSync(external, join(tmp, ".mcp.json"));

      const modified = await removeInProject(tmp);

      expect(modified.some((marker) => marker.startsWith("mcp:"))).toBe(false);
      expect(readFileSync(external, "utf-8")).toBe(config);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("skips a Stop hook whose settings resolve outside the project", async () => {
    if (process.platform === "win32") return;
    const outside = mkdtempSync(join(tmpdir(), "ospw-outside-"));
    try {
      const settings = {
        hooks: {
          Stop: [
            {
              hooks: [
                { type: "command", command: "openspec-pw gate --hook --only validate" },
              ],
            },
          ],
        },
      };
      const external = join(outside, "settings.json");
      const original = JSON.stringify(settings, null, 2) + "\n";
      writeFileSync(external, original);
      symlinkSync(outside, join(tmp, ".claude"));

      const modified = await removeInProject(tmp);

      expect(modified.some((marker) => marker.endsWith("settings.json"))).toBe(
        false,
      );
      expect(readFileSync(external, "utf-8")).toBe(original);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("removeInProject() mini-program runner ownership", () => {
  const testsDir = () => join(tmp, "tests", "playwright");
  const runner = () => join(testsDir(), "runner");

  async function removeQuietly(): Promise<string> {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log");
    spy.mockImplementation((msg?: unknown) => lines.push(String(msg)));
    try {
      await removeInProject(tmp);
    } finally {
      spy.mockRestore();
    }
    return lines.join("\n");
  }

  it("plans and removes the runner when every file matches the manifest", async () => {
    syncRunner(testsDir(), tmp);
    expect(describePlan(tmp).join(", ")).toContain("tests/playwright/runner");

    const output = await removeQuietly();

    expect(existsSync(runner())).toBe(false);
    expect(output).toContain("Removed tests/playwright/runner/");
  });

  it("keeps a modified runner file and deletes the unmodified ones", async () => {
    syncRunner(testsDir(), tmp);
    writeFileSync(join(runner(), "setup.cjs"), "// edited\n");

    const output = await removeQuietly();

    expect(readFileSync(join(runner(), "setup.cjs"), "utf-8")).toBe("// edited\n");
    expect(existsSync(join(runner(), "playwright.cjs"))).toBe(false);
    expect(existsSync(join(runner(), "COPY-MANIFEST"))).toBe(true);
    expect(output).toContain("setup.cjs");
  });

  it("explains a missing COPY-MANIFEST instead of claiming nothing was removable", async () => {
    syncRunner(testsDir(), tmp);
    rmSync(join(runner(), "COPY-MANIFEST"));

    const output = await removeQuietly();

    expect(output).toContain("has no COPY-MANIFEST");
    expect(output).not.toContain("no unmodified files");
    expect(existsSync(join(runner(), "playwright.cjs"))).toBe(true);
  });

  it("never follows a manifest path that resolves outside the project", async () => {
    syncRunner(testsDir(), tmp);
    const outside = mkdtempSync(join(tmpdir(), "ospw-runner-outside-"));
    try {
      const secret = join(outside, "secret.txt");
      writeFileSync(secret, "keep me\n");
      symlinkSync(outside, join(runner(), "linked"));
      const manifestPath = join(runner(), "COPY-MANIFEST");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
      const hash = createHash("sha256").update(readFileSync(secret)).digest("hex");
      manifest.files["linked/secret.txt"] = hash;
      writeFileSync(manifestPath, JSON.stringify(manifest));

      await removeQuietly();

      expect(readFileSync(secret, "utf-8")).toBe("keep me\n");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("removes a manifest file larger than the capped-read limit", async () => {
    syncRunner(testsDir(), tmp);
    const big = join(runner(), "big.bin");
    writeFileSync(big, Buffer.alloc(1_100_000, 1));
    const manifestPath = join(runner(), "COPY-MANIFEST");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    manifest.files["big.bin"] = createHash("sha256").update(readFileSync(big)).digest("hex");
    writeFileSync(manifestPath, JSON.stringify(manifest));

    await removeQuietly();

    expect(existsSync(big)).toBe(false);
  });
});
