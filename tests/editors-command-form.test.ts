import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import {
  getAllAdapters,
  getAdapter,
  buildCommandMeta,
  slashCommandForAdapter,
  type EditorAdapter,
} from "../src/commands/editors.js";
import { bundledTemplatePath } from "../src/shared/drift.js";

// The slash-command hint used to be an id whitelist inside the registry
// ("claude" | "codebuddy" → colon). A new editor could join the registry
// and still be hinted with the wrong command form. The form now travels
// with the adapter.

const COLON_FORM = ["claude", "codebuddy", "gemini"];

describe("slash-command form comes from the adapter", () => {
  it("derives the hint from commandForm, not from the adapter id", () => {
    for (const adapter of getAllAdapters("opsx")) {
      const expected =
        adapter.declaration?.invocationHint ??
        (adapter.commandForm === "colon" ? "/opsx:e2e" : "/opsx-e2e");
      expect(slashCommandForAdapter(adapter)).toBe(expected);
    }
  });

  it("marks the command-file editors colon and the skill editors hyphen", () => {
    const byId = new Map(getAllAdapters("opsx").map((a) => [a.id, a]));
    for (const id of COLON_FORM) {
      expect(byId.get(id as EditorAdapter["id"])?.commandForm).toBe("colon");
    }
    for (const adapter of getAllAdapters("opsx")) {
      if (COLON_FORM.includes(adapter.id)) continue;
      expect(adapter.commandForm).toBe("hyphen");
    }
  });
});

describe("e2e command renders the test-data instruction in both styles", () => {
  const body = readFileSync(bundledTemplatePath("templates/e2e-command.md"), "utf-8");
  const paragraph = body.split("\n").find((line) => line.startsWith("**Test data**:"));

  it("carries the same paragraph in 1.x and 2.x output", () => {
    expect(paragraph).toBeTruthy();
    for (const style of ["opsx", "openspec"] as const) {
      const adapter = getAdapter("claude", style);
      expect(adapter).toBeTruthy();
      const rendered = adapter!.formatCommand(buildCommandMeta(body));
      expect(rendered).toContain(paragraph!);
      expect(rendered).toContain("tests/playwright/test-data.ts");
      expect(rendered).toContain("data.unique");
      expect(rendered).toContain("data.onCleanup");
    }
  });
});
