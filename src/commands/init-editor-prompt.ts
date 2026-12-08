/**
 * Editor multi-select prompt: stable A–Z ordering and the inquirer call.
 * Kept out of init.ts so that file stays under the 1500-line cap; init owns
 * the decision, this module owns the presentation.
 */
import type { EditorAdapter, EditorId } from "./editors.js";

/**
 * Stable A–Z order by display name. The registry order is historical and
 * carries no meaning to the user; selection state is already visible through
 * the checkbox and the pre-prompt summary, so no state headers are added.
 */
export function sortEditorChoices(
  allEditors: readonly EditorAdapter[],
): EditorAdapter[] {
  return [...allEditors].sort((a, b) =>
    a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" }),
  );
}

/**
 * One prompt row. Pure so the checked mapping and order are testable without
 * a terminal.
 */
export interface EditorChoice {
  name: string;
  value: EditorId;
  checked: boolean;
}

/** Stable A–Z rows with the pre-selected ids checked. */
export function buildEditorChoices(
  allEditors: readonly EditorAdapter[],
  preselected: ReadonlySet<EditorId>,
): EditorChoice[] {
  return sortEditorChoices(allEditors).map((a) => ({
    name: a.displayName,
    value: a.id,
    checked: preselected.has(a.id),
  }));
}

/**
 * Interactive multi-select of all supported editors in alphabetical order,
 * pre-selecting the editors passed in `preselected`. Dynamically imports
 * @inquirer/prompts so non-interactive runs never load it.
 */
export async function promptSelectEditors(
  allEditors: EditorAdapter[],
  preselected: ReadonlySet<EditorId>,
): Promise<EditorId[]> {
  const { checkbox } = await import("@inquirer/prompts");
  const selected = await checkbox({
    message: "Select editors to configure",
    choices: buildEditorChoices(allEditors, preselected),
    pageSize: 20,
  });
  return selected as EditorId[];
}
