/**
 * Capability model for the project shape. A project is a set of scaffolds,
 * not a single target: Web + API companion is two suites, while API-only,
 * mini and minimal stay exclusive. Invalid combinations are reported here so
 * every command refuses (or reports) them consistently.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import {
  hasApiArtifacts,
  hasApiCompanion,
  hasApiCompanionConfigMarker,
  hasMiniProgramArtifacts,
  hasWebScaffoldArtifacts,
} from "./app-detect.js";

export interface ProjectShape {
  /** Web scaffold (does not include an API-only target). */
  ui: boolean;
  /** API-only target at `tests/playwright`. */
  apiOnly: boolean;
  /** Additive browserless API suite alongside a Web scaffold. */
  apiCompanion: boolean;
  mini: boolean;
  /** `tests/README.md` still matches the minimal-mode template. */
  minimal: boolean;
}

export type InvalidProjectShapeKind = "api-and-mini" | "companion-without-web";

export interface InvalidProjectShape {
  kind: InvalidProjectShapeKind;
  message: string;
}

export interface ProjectShapeReport {
  shape: ProjectShape;
  invalid: InvalidProjectShape | null;
}

/** Client marker vs config marker, including the repairable partial states. */
export type CompanionState =
  | "none"
  | "complete"
  | "client-marker-only"
  | "config-only";

const MINIMAL_README_SRC = fileURLToPath(
  new URL("../../templates/tests-readme.md", import.meta.url),
);

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** Byte-identical to the bundled minimal README; anything else is user-owned. */
export function isMinimalProject(projectRoot: string): boolean {
  const readme = join(projectRoot, "tests", "README.md");
  if (!existsSync(readme) || !existsSync(MINIMAL_README_SRC)) return false;
  try {
    return (
      normalizeEol(readFileSync(readme, "utf-8")) ===
      normalizeEol(readFileSync(MINIMAL_README_SRC, "utf-8"))
    );
  } catch {
    return false;
  }
}

export function detectCompanionState(projectRoot: string): CompanionState {
  const client = hasApiCompanion(projectRoot);
  const config = hasApiCompanionConfigMarker(projectRoot);
  if (client && config) return "complete";
  if (client) return "client-marker-only";
  if (config) return "config-only";
  return "none";
}

export function detectProjectShape(projectRoot: string): ProjectShape {
  const apiOnly = hasApiArtifacts(projectRoot);
  const mini = hasMiniProgramArtifacts(projectRoot);
  const apiCompanion = hasApiCompanion(projectRoot);
  // The API-only config has a root playwright.config.ts and the seed lives
  // under tests/playwright, which also looks like a Web scaffold. The
  // API-only marker wins so the two targets never collapse into "ui".
  const ui = !apiOnly && !mini && hasWebScaffoldArtifacts(projectRoot);
  const minimal =
    !apiOnly && !mini && !apiCompanion && !ui && isMinimalProject(projectRoot);
  return { ui, apiOnly, apiCompanion, mini, minimal };
}

export function diagnoseProjectShape(
  projectRoot: string,
): ProjectShapeReport {
  const shape = detectProjectShape(projectRoot);
  if (shape.apiOnly && shape.mini) {
    return {
      shape,
      invalid: {
        kind: "api-and-mini",
        message:
          "Invalid project shape: an API-only target and a mini-program scaffold cannot coexist; remove one of them before running this command.",
      },
    };
  }
  if (shape.apiCompanion && !shape.ui) {
    return {
      shape,
      invalid: {
        kind: "companion-without-web",
        message: shape.apiOnly
          ? "Invalid project shape: an API companion cannot live in an API-only project; API-only projects cannot be converted in place. Remove tests/api/api-client.ts or start from a Web project."
          : "Invalid project shape: an API companion requires a Web scaffold. Run `openspec-pw init` to install the Web scaffold, or move the existing tests/api suite elsewhere.",
      },
    };
  }
  return { shape, invalid: null };
}
