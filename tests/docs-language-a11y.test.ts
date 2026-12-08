import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createContext, runInContext } from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexHtml = readFileSync(join(root, "docs", "index.html"), "utf-8");
const feedbackHtml = readFileSync(
  join(root, "docs", "suggestions.html"),
  "utf-8",
);
const landingScript = readFileSync(join(root, "docs", "script.js"), "utf-8");
const feedbackScript = readFileSync(
  join(root, "docs", "suggestions.js"),
  "utf-8",
);
const toggleSource = readFileSync(
  join(root, "docs", "language-toggle.js"),
  "utf-8",
);

function buttonTag(html: string, lang: string): string {
  return html.match(new RegExp(`<button[^>]*data-lang="${lang}"[^>]*>`))?.[0] ?? "";
}

interface FakeButton {
  dataset: { lang?: string; profile?: string };
  attributes: Record<string, string>;
  classes: Set<string>;
  classList: { toggle: (name: string, on: boolean) => void };
  setAttribute: (name: string, value: string) => void;
}

interface ToggleApi {
  applyLanguageButtonState: (buttons: FakeButton[], lang: string) => void;
}

function button(options: { lang?: string; profile?: string } = {}): FakeButton {
  const attributes: Record<string, string> = {};
  const classes = new Set<string>();
  return {
    dataset: { ...options },
    attributes,
    classes,
    classList: {
      toggle: (name, on) => {
        if (on) classes.add(name);
        else classes.delete(name);
      },
    },
    setAttribute: (name, value) => {
      attributes[name] = value;
    },
  };
}

function loadToggle(): ToggleApi {
  const sandbox: Record<string, unknown> = {};
  createContext(sandbox);
  runInContext(toggleSource, sandbox);
  return sandbox as unknown as ToggleApi;
}

describe("language button accessibility", () => {
  it("ships initial names and pressed state in both pages", () => {
    for (const html of [indexHtml, feedbackHtml]) {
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

  it("loads the shared helper before each page script and passes the live language", () => {
    for (const [html, pageScript] of [
      [indexHtml, "script.js"],
      [feedbackHtml, "suggestions.js"],
    ]) {
      const helperAt = html.indexOf("language-toggle.js");
      const pageAt = html.indexOf(pageScript);
      expect(helperAt).toBeGreaterThanOrEqual(0);
      expect(pageAt).toBeGreaterThan(helperAt);
    }
    expect(landingScript).toMatch(
      /applyLanguageButtonState\([^;]*,\s*lang\s*\)/,
    );
    expect(feedbackScript).toMatch(
      /applyLanguageButtonState\([\s\S]*?isZh \? "zh" : "en"/,
    );
  });

  it("moves the active class and aria-pressed with the selected language", () => {
    const api = loadToggle();
    const zh = button({ lang: "zh" });
    const en = button({ lang: "en" });
    const profile = button({ profile: "general" });

    api.applyLanguageButtonState([zh, en, profile], "zh");
    expect(zh.classes.has("active")).toBe(true);
    expect(zh.attributes["aria-pressed"]).toBe("true");
    expect(en.classes.has("active")).toBe(false);
    expect(en.attributes["aria-pressed"]).toBe("false");

    api.applyLanguageButtonState([zh, en, profile], "en");
    expect(zh.classes.has("active")).toBe(false);
    expect(zh.attributes["aria-pressed"]).toBe("false");
    expect(en.classes.has("active")).toBe(true);
    expect(en.attributes["aria-pressed"]).toBe("true");
  });

  it("leaves profile buttons to their own pressed state", () => {
    const api = loadToggle();
    const profile = button({ profile: "general" });

    api.applyLanguageButtonState([profile], "en");
    expect(profile.classes.has("active")).toBe(false);
    expect(profile.attributes["aria-pressed"]).toBeUndefined();
  });
});
