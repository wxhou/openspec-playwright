import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LINT_LANGUAGE_CHECK_NAMES,
  languageLintChecks,
  lintConfigAdvice,
  type LanguageLintCheck,
} from "../../src/commands/doctor-lint-languages.js";
import { isOptionalCheck } from "../../src/commands/doctor.js";

function withRoot(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "ospw-doctor-lint-languages-"));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeProjectFile(root: string, file: string): void {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), "");
}

describe("doctor lint language checks", () => {
  it("plain project → no language rows", () => {
    withRoot((root) => {
      expect(languageLintChecks(root)).toEqual([]);
    });
  });

  it.each([
    ["tsconfig.json", "lint-js-ts", "no-empty"],
    ["requirements.txt", "lint-python", "B904"],
    ["Cargo.toml", "lint-rust", "unused_must_use"],
    ["go.mod", "lint-go", "errcheck"],
    ["pom.xml", "lint-java", "EmptyCatchBlock"],
  ])("build file %s → %s signal", (file, name, ruleId) => {
    withRoot((root) => {
      writeProjectFile(root, file);
      const rows = languageLintChecks(root);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ category: "Lint", name, ok: true });
      expect(rows[0].message).toContain(ruleId);
      expect(rows[0].message).toContain("lint-guidelines.md");
    });
  });

  it("Gradle alone is not a Java signal", () => {
    withRoot((root) => {
      writeProjectFile(root, "build.gradle.kts");
      expect(languageLintChecks(root)).toEqual([]);
    });
  });

  it("Gradle with standard Java source is a Java signal", () => {
    withRoot((root) => {
      writeProjectFile(root, "build.gradle");
      writeProjectFile(root, "src/main/java/com/example/Foo.java");
      const rows = languageLintChecks(root);
      expect(rows).toHaveLength(1);
      expect(rows[0].name).toBe("lint-java");
      expect(rows[0].message).toContain("MissingJavadocMethod");
    });
  });

  it("Gradle with module Java source is a Java signal", () => {
    withRoot((root) => {
      writeProjectFile(root, "build.gradle.kts");
      writeProjectFile(root, "app/src/main/java/com/example/Foo.java");
      const rows = languageLintChecks(root);
      expect(rows).toHaveLength(1);
      expect(rows[0].name).toBe("lint-java");
      expect(rows[0].message).toContain("EmptyCatchBlock");
    });
  });

  it("Java source under a module build directory is not a signal", () => {
    withRoot((root) => {
      writeProjectFile(root, "build.gradle");
      writeProjectFile(root, "build/src/main/java/com/example/Foo.java");
      expect(languageLintChecks(root)).toEqual([]);
    });
  });

  it.each([
    ["src/app.py", "lint-python", "D100"],
    ["src/lib.rs", "lint-rust", "missing_docs"],
    ["src/main.go", "lint-go", "exported"],
    ["src/main/java/com/example/Foo.java", "lint-java", "ReturnValueIgnored"],
  ])("source file %s → %s signal without a build file", (file, name, ruleId) => {
    withRoot((root) => {
      writeProjectFile(root, file);
      const rows = languageLintChecks(root);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ category: "Lint", name, ok: true });
      expect(rows[0].message).toContain(ruleId);
    });
  });

  it("JS/TS source needs package.json, so docs-only scripts do not signal", () => {
    withRoot((root) => {
      writeProjectFile(root, "src/app.ts");
      expect(languageLintChecks(root)).toEqual([]);
      writeProjectFile(root, "package.json");
      const rows = languageLintChecks(root);
      expect(rows).toHaveLength(1);
      expect(rows[0].name).toBe("lint-js-ts");
    });
  });

  it.each([
    ["target", "out.rs"],
    ["vendor", "dep.go"],
    [".gradle", "generated.java"],
  ])("build output dir %s does not create a signal", (dir, file) => {
    withRoot((root) => {
      writeProjectFile(root, join(dir, file));
      expect(languageLintChecks(root)).toEqual([]);
    });
  });

  it("every language row is optional and cannot change the verdict", () => {
    for (const name of LINT_LANGUAGE_CHECK_NAMES) {
      expect(isOptionalCheck(name)).toBe(true);
    }
  });

  it("no-config advice stays neutral without JS/Python signals", () => {
    const row = (name: string): LanguageLintCheck => ({
      category: "Lint",
      name,
      ok: true,
      message: "",
    });
    expect(lintConfigAdvice([])).toContain("if you add one");
    expect(lintConfigAdvice([row("lint-rust")])).not.toContain(
      "JavaScript/TypeScript/Python",
    );
    expect(lintConfigAdvice([row("lint-python")])).toContain(
      "JavaScript/TypeScript/Python",
    );
    expect(lintConfigAdvice([row("lint-js-ts")])).toContain(
      "JavaScript/TypeScript/Python",
    );
  });
});
