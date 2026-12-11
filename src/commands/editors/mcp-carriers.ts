/**
 * MCP carrier readers. Every adapter declares how it carries MCP config
 * (`McpSpec`); this module turns that declaration into read-only presence
 * checks plus the shared file path. openspec-pw never writes MCP config.
 *
 * Four carriers:
 *   - none               → no MCP client (Pi)
 *   - mcp-servers-file  → `{ "mcpServers": { ... } }` JSON (Cline, Cursor,
 *                          Oh My Pi, CodeBuddy, MiniMax, GitHub Copilot)
 *   - claude-cli        → read the project `.mcp.json`
 *   - opencode-json     → exclusive `opencode.json(c)` (`mcp.<server>`)
 */
import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import {
  applyEdits,
  findNodeAtLocation,
  getNodeValue,
  modify,
  parseTree as parseJsonc,
  type FormattingOptions,
} from "jsonc-parser";
import { isPathInsideProjectRoot } from "../../shared/path-guard.js";
import type { McpSpec } from "./types.js";
import { isMcpServerInFile, readMcpServersFile } from "./shared.js";

export interface McpRuntime {
  supportsMcp: boolean;
  /** File whose entries may be shared with another adapter. */
  mcpConfigPath?: (root: string) => string;
  isMcpInstalled(root: string, serverName: string): boolean;
  /** Name-presence check that ignores entry-shape drift. */
  isMcpEntryPresent(root: string, serverName: string): boolean;
}

export function buildMcpRuntime(spec: McpSpec): McpRuntime {
  switch (spec.kind) {
    case "none":
      return {
        supportsMcp: false,
        isMcpInstalled: () => false,
        isMcpEntryPresent: () => false,
      };

    case "mcp-servers-file": {
      return {
        supportsMcp: true,
        mcpConfigPath: spec.path,
        isMcpInstalled(root, serverName) {
          const path = spec.path(root);
          if (!isMcpServerInFile(path, serverName)) return false;
          if (!spec.serverType) return true;
          const config = readMcpServersFile(path);
          const entry = config?.mcpServers as
            | Record<string, { type?: string }>
            | undefined;
          return entry?.[serverName]?.type === spec.serverType;
        },
        isMcpEntryPresent(root, serverName) {
          return isMcpServerInFile(spec.path(root), serverName);
        },
      };
    }

    case "claude-cli":
      return {
        supportsMcp: true,
        // The file stays the shared unit even though Claude Code resolves the
        // entry through its own CLI: a selected sibling editor reads it too.
        mcpConfigPath: spec.configPath,
        isMcpInstalled(root, serverName) {
          return isMcpServerInFile(spec.configPath(root), serverName);
        },
        isMcpEntryPresent(root, serverName) {
          return isMcpServerInFile(spec.configPath(root), serverName);
        },
      };

    case "opencode-json":
      return {
        supportsMcp: true,
        // opencode.json(c) is exclusive to OpenCode, so no other adapter can
        // share its entries — the shared-file guard never applies. The path is
        // exposed for boundary checks.
        mcpConfigPath: (root) =>
          findOpenCodeConfig(root)?.path ?? join(root, "opencode.jsonc"),
        isMcpInstalled(root, serverName) {
          const config = findOpenCodeConfig(root);
          if (!config) return false;
          return readOpenCodeValue(config.text, ["mcp", serverName]) !== undefined;
        },
        isMcpEntryPresent(root, serverName) {
          const config = findOpenCodeConfig(root);
          if (!config) return false;
          return readOpenCodeValue(config.text, ["mcp", serverName]) !== undefined;
        },
      };
  }
}

// ─── OpenCode JSONC helpers ──────────────────────────────────────────────

const JSONC_FORMAT: FormattingOptions = { tabSize: 2, insertSpaces: true };

/** Find the first existing opencode.json(c), or null. */
function findOpenCodeConfig(
  projectRoot: string,
): { path: string; text: string } | null {
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    const p = join(projectRoot, name);
    if (existsSync(p)) return { path: p, text: readFileSync(p, "utf-8") };
  }
  return null;
}

/**
 * Set a value at a JSON path inside opencode.json(c), creating the file
 * with a `$schema` scaffold if it doesn't exist. Replaces any existing
 * value at the path (does not merge arrays).
 */
function setOpenCodeValue(
  projectRoot: string,
  keySegments: string[],
  value: unknown,
): void {
  const existing = findOpenCodeConfig(projectRoot);
  const targetPath = existing?.path ?? join(projectRoot, "opencode.jsonc");
  // Refuse a symlinked path that escapes the project: writing there would
  // silently modify a file outside the project.
  if (!isPathInsideProjectRoot(projectRoot, targetPath)) {
    throw new Error(
      `${targetPath} resolves outside the project (symlink)`,
    );
  }

  if (!existing) {
    const scaffold: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
    };
    // Build nested scaffold for multi-segment keys (e.g. ["mcp", "playwright"])
    let cursor: Record<string, unknown> = scaffold;
    for (let i = 0; i < keySegments.length - 1; i++) {
      const k = String(keySegments[i]);
      cursor[k] = {};
      cursor = cursor[k] as Record<string, unknown>;
    }
    cursor[String(keySegments[keySegments.length - 1])] = value;
    // ponytail: new file uses 2-space indent; modify branch preserves existing formatting.
    writeFileSync(targetPath, JSON.stringify(scaffold, null, 2) + "\n");
    return;
  }

  const edits = modify(existing.text, keySegments, value, {
    formattingOptions: JSONC_FORMAT,
  });
  writeFileSync(targetPath, applyEdits(existing.text, edits));
}

/** Read the current value at a JSON path (returns undefined if missing). */
function readOpenCodeValue(text: string, keySegments: string[]): unknown {
  try {
    const tree = parseJsonc(text);
    if (!tree) return undefined;
    const node = findNodeAtLocation(tree, keySegments);
    return node ? getNodeValue(node) : undefined;
  } catch {
    return undefined;
  }
}

/** Read the current `instructions` array from opencode.json(c), or undefined. */
export function readOpenCodeInstructions(
  projectRoot: string,
): string[] | undefined {
  const config = findOpenCodeConfig(projectRoot);
  if (!config) return undefined;
  const value = readOpenCodeValue(config.text, ["instructions"]);
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
    return value as string[];
  }
  return undefined;
}

/** Replace the `instructions` array in opencode.json(c). */
export function writeOpenCodeInstructions(
  projectRoot: string,
  instructions: string[],
): void {
  setOpenCodeValue(projectRoot, ["instructions"], instructions);
}
