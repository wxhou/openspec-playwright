import { describe, it, expect } from "vitest";
import { renderLanding, renderSuggestions } from "../docs/src/entry-server";

function buttonTag(html: string, lang: string): string {
  return html.match(new RegExp(`<button[^>]*data-lang="${lang}"[^>]*>`))?.[0] ?? "";
}

describe("language button accessibility", () => {
  it("ships initial names and pressed state on both pages", () => {
    for (const html of [renderLanding(), renderSuggestions()]) {
      const zh = buttonTag(html, "zh");
      const en = buttonTag(html, "en");
      expect(zh).toContain('aria-label="中文"');
      expect(zh).toContain('aria-pressed="true"');
      expect(zh).toContain("active");
      expect(en).toContain('aria-label="English"');
      expect(en).toContain('aria-pressed="false"');
      expect(en).not.toContain("active");
    }
  });

  it("renders both languages in the DOM so switching needs no reload", () => {
    const html = renderLanding();
    expect(html).toContain("工作方式");
    expect(html).toContain("How it works");
    expect(html).toContain("快速开始");
    expect(html).toContain("Quick Start");
    expect(html).toContain("产品建议");
    expect(html).toContain("Product feedback");
  });

  it("keeps the standards profile buttons out of the language selection state", () => {
    const html = renderLanding();
    const general = html.match(
      /<button[^>]*data-profile="general"[^>]*>/,
    )?.[0];
    const ml = html.match(/<button[^>]*data-profile="ml"[^>]*>/)?.[0];
    expect(general).toContain('aria-pressed="true"');
    expect(ml).toContain('aria-pressed="false"');
    expect(general).not.toContain("data-lang");
    expect(ml).not.toContain("data-lang");
  });
});
