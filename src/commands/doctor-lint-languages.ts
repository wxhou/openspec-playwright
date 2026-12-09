import { existsSync, readdirSync, type Dirent } from "node:fs";
import { join, relative } from "node:path";
import { SCAN_SKIP_DIRS, findSourceFile } from "../shared/lint-guidelines.js";

export interface LanguageLintCheck {
  category: "Lint";
  name: string;
  ok: true;
  message: string;
}

/** Optional doctor rows; a language signal never changes the verdict. */
export const LINT_LANGUAGE_CHECK_NAMES = [
  "lint-js-ts",
  "lint-python",
  "lint-rust",
  "lint-go",
  "lint-java",
] as const;

interface LanguageSignal {
  name: (typeof LINT_LANGUAGE_CHECK_NAMES)[number];
  buildFiles: string[];
  extensions: string[];
  /** Build files that are not language-specific until matching source exists. */
  buildFileRequiresSource?: string[];
  /** Additional standard source roots, e.g. Maven's src/main/java. */
  sourceRoots?: string[];
  /** Standard roots repeated inside top-level modules, e.g. app/src/main/java. */
  moduleSourceRoots?: string[];
  /** A source-only signal needs this manifest too (avoids docs/tooling scripts). */
  sourceRequiresFile?: string;
  guidance: string;
}

const MAX_MODULE_DIRS = 50;

const LANGUAGE_SIGNALS: LanguageSignal[] = [
  {
    name: "lint-js-ts",
    buildFiles: ["tsconfig.json", "jsconfig.json"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"],
    sourceRequiresFile: "package.json",
    guidance:
      "review ESLint no-empty and jsdoc/require-jsdoc in lint-guidelines.md",
  },
  {
    name: "lint-python",
    buildFiles: [
      "pyproject.toml",
      "requirements.txt",
      "requirements-dev.txt",
      "setup.py",
      "setup.cfg",
      "Pipfile",
      "poetry.lock",
    ],
    extensions: [".py"],
    guidance:
      "review ruff/pylint swallowed-error and docstring rules in lint-guidelines.md (for example E722, S110, B904 and D100-D103)",
  },
  {
    name: "lint-rust",
    buildFiles: ["Cargo.toml"],
    extensions: [".rs"],
    guidance:
      "review rustc unused_must_use / missing_docs and Clippy let_underscore_must_use / match_wild_err_arm in lint-guidelines.md",
  },
  {
    name: "lint-go",
    buildFiles: ["go.mod"],
    extensions: [".go"],
    guidance:
      "review errcheck (including check-blank) and revive exported in lint-guidelines.md",
  },
  {
    name: "lint-java",
    buildFiles: [
      "pom.xml",
      "build.gradle",
      "build.gradle.kts",
      "settings.gradle",
      "settings.gradle.kts",
    ],
    extensions: [".java"],
    buildFileRequiresSource: [
      "build.gradle",
      "build.gradle.kts",
      "settings.gradle",
      "settings.gradle.kts",
    ],
    sourceRoots: ["src/main/java", "src/test/java"],
    moduleSourceRoots: ["src/main/java", "src/test/java"],
    guidance:
      "review PMD EmptyCatchBlock, Checkstyle MissingJavadocType / MissingJavadocMethod and Error Prone ReturnValueIgnored in lint-guidelines.md",
  },
];

function findSourceUnder(
  root: string,
  relativeRoot: string,
  extensions: string[],
): string | null {
  const sourceRoot = join(root, relativeRoot);
  return existsSync(sourceRoot)
    ? findSourceFile(sourceRoot, extensions)
    : null;
}

function findModuleSource(
  projectRoot: string,
  roots: string[],
  extensions: string[],
): string | null {
  let dirs: Dirent[];
  try {
    dirs = readdirSync(projectRoot, { withFileTypes: true });
  } catch (err) {
    console.error(
      `openspec-pw: skipped unreadable directory during module source scan — ${projectRoot} (${err instanceof Error ? err.message : String(err)})`,
    );
    return null;
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name));
  let checked = 0;
  for (const dir of dirs) {
    if (checked >= MAX_MODULE_DIRS) break;
    if (!dir.isDirectory()) continue;
    if (dir.name.startsWith(".") || SCAN_SKIP_DIRS.has(dir.name)) continue;
    checked++;
    const moduleRoot = join(projectRoot, dir.name);
    for (const root of roots) {
      const found = findSourceUnder(moduleRoot, root, extensions);
      if (found) return found;
    }
  }
  return null;
}

function findSignalSource(
  projectRoot: string,
  signal: LanguageSignal,
): string | null {
  const direct = findSourceFile(projectRoot, signal.extensions);
  if (direct) return direct;
  for (const root of signal.sourceRoots ?? []) {
    const found = findSourceUnder(projectRoot, root, signal.extensions);
    if (found) return found;
  }
  if (signal.moduleSourceRoots?.length) {
    return findModuleSource(
      projectRoot,
      signal.moduleSourceRoots,
      signal.extensions,
    );
  }
  return null;
}

function signalLabel(projectRoot: string, signal: LanguageSignal): string | null {
  const buildFile = signal.buildFiles.find((file) =>
    existsSync(join(projectRoot, file)),
  );
  if (buildFile) {
    if (
      signal.buildFileRequiresSource?.includes(buildFile) &&
      !findSignalSource(projectRoot, signal)
    ) {
      return null;
    }
    return buildFile;
  }
  const sourceFile = findSignalSource(projectRoot, signal);
  if (!sourceFile) return null;
  if (
    signal.sourceRequiresFile &&
    !existsSync(join(projectRoot, signal.sourceRequiresFile))
  ) {
    return null;
  }
  return relative(projectRoot, sourceFile);
}

/** Generic no-config advice that does not imply JS/Python exist. */
export function lintConfigAdvice(checks: LanguageLintCheck[]): string {
  const hasJsOrPython = checks.some(
    (check) => check.name === "lint-js-ts" || check.name === "lint-python",
  );
  if (!hasJsOrPython) {
    return "no ESLint or ruff config found — see lint-guidelines.md if you add one";
  }
  return "no ESLint or ruff config for JavaScript/TypeScript/Python — see the language lint rows above and lint-guidelines.md";
}

/** Informational lint rows for JavaScript/TypeScript, Python, Rust, Go and Java. */
export function languageLintChecks(projectRoot: string): LanguageLintCheck[] {
  const checks: LanguageLintCheck[] = [];
  for (const signal of LANGUAGE_SIGNALS) {
    const label = signalLabel(projectRoot, signal);
    if (!label) continue;
    checks.push({
      category: "Lint",
      name: signal.name,
      ok: true,
      message: `${label} found — ${signal.guidance}`,
    });
  }
  return checks;
}
