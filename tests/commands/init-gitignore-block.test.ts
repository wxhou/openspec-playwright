import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { ensureGitignoreEntries } from "../../src/shared/gitignore-managed.js";
import { maintainManagedGitignore } from "../../src/commands/init-gitignore-block.js";
import { syncProjectTemplates } from "../../src/commands/update.js";

describe("managed gitignore delta output", () => {
  let root: string;
  let logs: string[];
  let spy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "openspec-pw-gitignore-delta-"));
    logs = [];
    spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
  });

  afterEach(() => {
    spy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  });

  it("does not count kept-committable paths as a negative delta on init", () => {
    ensureGitignoreEntries(root);

    maintainManagedGitignore({
      projectRoot: root,
      selectedPaths: [],
      candidates: ["openspec/"],
      omit: [],
      ruleFiles: true,
    });

    const text = logs.join("\n");
    expect(text).toContain("✓ .gitignore: managed block updated");
    expect(text).not.toContain("(-");
    expect(text).toContain("kept committable: openspec/");
  });

  it("omits the added count when update only prunes stale entries", () => {
    ensureGitignoreEntries(root);
    const file = join(root, ".gitignore");
    writeFileSync(
      file,
      readFileSync(file, "utf-8").replace(
        "# openspec-pw: end managed block",
        ".claude/commands/old.md\n# openspec-pw: end managed block",
      ),
    );

    syncProjectTemplates(root, root);

    const text = logs.join("\n");
    expect(text).toContain(
      "✓ .gitignore: managed block updated (-1 pruned)",
    );
    expect(text).not.toContain("(+0");
  });
});
