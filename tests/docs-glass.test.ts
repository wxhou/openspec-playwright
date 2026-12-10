import { createElement } from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { decideGlassMode, GlassSurface } from "../docs/src/components/GlassSurface";

describe("glass mode decision", () => {
  it("uses glass only with WebGL2 and no motion, transparency or contrast preference", () => {
    expect(decideGlassMode(true, false)).toBe("glass");
    expect(decideGlassMode(true, true)).toBe("fallback");
    expect(decideGlassMode(false, false)).toBe("fallback");
    expect(decideGlassMode(false, true)).toBe("fallback");
    expect(decideGlassMode(true, false, true)).toBe("fallback");
    expect(decideGlassMode(true, false, false, true)).toBe("fallback");
  });
});

describe("GlassSurface server rendering", () => {
  it("renders the fallback surface without a canvas or glass host attribute", () => {
    const html = renderToStaticMarkup(
      createElement(GlassSurface, { className: "hero-card-badge" }, "v1.0.0"),
    );
    expect(html).toContain("glass-surface hero-card-badge");
    expect(html).toContain("v1.0.0");
    expect(html).not.toContain("<canvas");
    expect(html).not.toContain("data-glass-host");
  });

  it("keeps the requested element and panel class", () => {
    const html = renderToStaticMarkup(
      createElement(
        GlassSurface,
        { as: "nav", className: "scrolled" },
        createElement("div", { className: "nav-inner" }),
      ),
    );
    expect(html.startsWith("<nav")).toBe(true);
    expect(html).toContain('class="glass-surface scrolled"');
    expect(html).toContain('class="nav-inner"');
  });
});
