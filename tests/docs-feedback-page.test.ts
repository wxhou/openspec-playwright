import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { isConfigured } from "../docs/suggestions.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexHtml = readFileSync(join(root, "docs", "index.html"), "utf-8");
const pageHtml = readFileSync(join(root, "docs", "suggestions.html"), "utf-8");

function slice(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from === -1) return "";
  const to = text.indexOf(end, from);
  return to === -1 ? "" : text.slice(from, to + end.length);
}

describe("feedback entry points", () => {
  it("places the hero feedback action between Quick Start and GitHub", () => {
    const hero = slice(indexHtml, 'class="hero-actions', "</div>");
    const quickStart = hero.indexOf('href="#quickstart"');
    const feedback = hero.indexOf('href="suggestions.html"');
    const github = hero.indexOf("https://github.com/wxhou/openspec-playwright");

    expect(quickStart).toBeGreaterThanOrEqual(0);
    expect(feedback).toBeGreaterThan(quickStart);
    expect(github).toBeGreaterThan(feedback);
    expect(hero).toContain("产品建议");
    expect(hero).toContain("Product feedback");
  });

  it("adds the feedback page to the top navigation with both language labels", () => {
    const nav = slice(indexHtml, '<ul class="nav-links">', "</ul>");

    expect(nav).toContain('href="suggestions.html"');
    expect(nav).toContain("产品建议");
    expect(nav).toContain("Product feedback");
  });
});

describe("feedback page content", () => {
  it("has a single page heading and the guidance copy in both languages", () => {
    expect((pageHtml.match(/<h1\b/g) ?? []).length).toBe(1);
    expect(pageHtml).toContain("功能建议");
    expect(pageHtml).toContain("文档缺口");
    expect(pageHtml).toContain("Feature ideas");
  });

  it("states GitHub storage and the account requirement, and links its privacy statement", () => {
    expect(pageHtml).toContain(
      "https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement",
    );
    expect(pageHtml).toContain("隐私声明");
    expect(pageHtml).toContain("需 GitHub 账号");
    expect(pageHtml).toContain("GitHub account required");
  });

  it("offers the Discussions fallback without JavaScript", () => {
    const noscript = slice(pageHtml, "<noscript>", "</noscript>");
    expect(noscript).toContain("https://github.com/wxhou/openspec-playwright/discussions");
    expect(pageHtml).toContain('id="feedback-thread"');
    expect(pageHtml).toContain('id="feedback-notice"');
  });

  it("adapts the navigation to the secondary page and sets canonical metadata", () => {
    expect(pageHtml).toContain('href="index.html" class="nav-logo"');
    expect(pageHtml).toContain('href="index.html#how"');
    expect(pageHtml).toContain('href="index.html#quickstart"');
    expect(pageHtml).toContain('rel="canonical" href="https://openspec-playwright.pages.dev/suggestions.html"');
    expect(pageHtml).toContain('property="og:url" content="https://openspec-playwright.pages.dev/suggestions.html"');
  });
});

describe("isConfigured", () => {
  const full = {
    repo: "wxhou/openspec-playwright",
    repoId: "R_kgDORxStAA",
    category: "Announcements",
    categoryId: "DIC_kwDORxStAM4DMzj6",
  };

  it("accepts a fully configured widget", () => {
    expect(isConfigured(full)).toBe(true);
  });

  it("rejects an empty configuration", () => {
    expect(isConfigured({ repo: "", repoId: "", category: "", categoryId: "" })).toBe(false);
    expect(isConfigured({})).toBe(false);
  });

  it("rejects each missing or whitespace-only value while the rest are filled", () => {
    for (const key of Object.keys(full)) {
      expect(isConfigured({ ...full, [key]: "" })).toBe(false);
      expect(isConfigured({ ...full, [key]: "   " })).toBe(false);
    }
  });
});
