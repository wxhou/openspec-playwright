import { describe, it, expect } from "vitest";
import {
  buildEditorChoices,
  sortEditorChoices,
} from "../../src/commands/init-editor-prompt.js";
import { getAllAdapters } from "../../src/commands/editors.js";
import type { EditorAdapter } from "../../src/commands/editors.js";

const all = getAllAdapters();

describe("editor prompt order", () => {
  it("sorts by display name, case-insensitively", () => {
    const sorted = sortEditorChoices([
      { displayName: "gamma" },
      { displayName: "Beta" },
      { displayName: "Alpha" },
    ] as EditorAdapter[]);

    expect(sorted.map((a) => a.displayName)).toEqual(["Alpha", "Beta", "gamma"]);
  });

  it("keeps every registered editor exactly once and in ascending order", () => {
    const sorted = sortEditorChoices(all);
    const names = sorted.map((a) => a.displayName);

    expect(new Set(sorted.map((a) => a.id))).toEqual(
      new Set(all.map((a) => a.id)),
    );
    expect(sorted).toHaveLength(all.length);
    expect(names).toEqual(
      [...names].sort((a, b) =>
        a.localeCompare(b, "en", { sensitivity: "base" }),
      ),
    );
  });

  it("does not mutate the registry order", () => {
    const before = all.map((a) => a.id);
    sortEditorChoices(all);

    expect(all.map((a) => a.id)).toEqual(before);
  });
});

describe("editor prompt choices", () => {
  it("offers every editor exactly once, alphabetically", () => {
    const choices = buildEditorChoices(all, new Set());

    expect(choices.map((c) => c.value)).toEqual(
      sortEditorChoices(all).map((a) => a.id),
    );
    expect(new Set(choices.map((c) => c.value)).size).toBe(all.length);
    expect(choices.every((c) => c.checked === false)).toBe(true);
  });

  it("checks exactly the pre-selected editors", () => {
    const preselected = new Set([all[0].id, all[all.length - 1].id]);
    const choices = buildEditorChoices(all, preselected);

    expect(choices.filter((c) => c.checked).map((c) => c.value).sort()).toEqual(
      [...preselected].sort(),
    );
  });
});
