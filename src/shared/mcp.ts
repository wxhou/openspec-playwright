/**
 * Shared MCP presence helpers.
 *
 * MCP configuration is user-owned: openspec-pw never installs or removes a
 * server. These helpers only read the editor's config so `doctor` can report
 * whether a browser tool is attached.
 */
import { type EditorAdapter } from "../commands/editors.js";

/** Check if the named MCP server is installed in this editor for `projectRoot`. */
export function isMcpInstalled(
  adapter: EditorAdapter,
  projectRoot: string,
  serverName: string,
): boolean {
  if (adapter.supportsMcp === false) return false;
  return adapter.isMcpInstalled(projectRoot, serverName);
}

/**
 * Presence check that tolerates entry-shape drift: an entry predating
 * `type: "stdio"` is still reported as present.
 */
export function isMcpEntryPresent(
  adapter: EditorAdapter,
  projectRoot: string,
  serverName: string,
): boolean {
  if (adapter.supportsMcp === false) return false;
  return (
    adapter.isMcpEntryPresent?.(projectRoot, serverName) ??
    adapter.isMcpInstalled(projectRoot, serverName)
  );
}

/**
 * Is a browser-capable Playwright MCP attached? Doctor asks whether a tool
 * is present, so entries whose shape predates `type: "stdio"` still count.
 */
export function isPlaywrightMcpAttached(
  adapter: EditorAdapter,
  projectRoot: string,
): boolean {
  return isMcpEntryPresent(adapter, projectRoot, "playwright");
}
