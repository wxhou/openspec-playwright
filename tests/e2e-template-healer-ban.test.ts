import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { bundledTemplatePath } from "../src/shared/drift.js";
const template = readFileSync(
  bundledTemplatePath("templates/e2e-command.md"),
  "utf-8",
);

// An installed agent whose prompt permits editing assertions and expected
// values could force tests green — the exact opposite of the e2e pipeline's
// honest-failure exit (test.fixme + human Phase 3 decision). The guardrail
// below is the only thing keeping the installed /opsx:e2e command from
// delegating repair to it. These anchors fail loudly if a template rewrite
// drops the red line.
describe("e2e-command template keeps the healer delegation ban", () => {
  it("explicitly bans delegating repair to an installed agent", () => {
    expect(template).toContain("**No subagent delegation for repair**");
    expect(template).toContain("allows editing assertions and expected values");
  });

  it("states the honest-failure exit (never loosen assertions autonomously)", () => {
    expect(template).toContain("**Honest failure exit**");
    expect(template).toContain("never** loosen assertions");
  });
});
