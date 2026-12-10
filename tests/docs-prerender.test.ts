import { describe, it, expect } from "vitest";
import { injectRoot } from "../scripts/prerender-docs.mjs";

const shell =
  '<!DOCTYPE html><html><body><div id="root" data-page="landing"></div><script type="module" src="/assets/main.js"></script></body></html>';

describe("prerender injection", () => {
  it("injects the rendered markup and keeps the root attributes", () => {
    const html = injectRoot(shell, "<main>hello</main>");
    expect(html).toContain('<div id="root" data-page="landing"><main>hello</main></div>');
    expect(html).toContain('<script type="module"');
  });

  it("fails when the #root marker is missing", () => {
    expect(() => injectRoot("<html><body></body></html>", "<main>x</main>")).toThrow(
      /#root marker not found/,
    );
  });

  it("fails on an empty render", () => {
    expect(() => injectRoot(shell, "")).toThrow(/empty render/);
    expect(() => injectRoot(shell, "   \n ")).toThrow(/empty render/);
  });
});
