import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createContext, runInContext } from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "docs", "index.html"), "utf-8");
const quickstartSource = readFileSync(
  join(root, "docs", "quickstart-copy.js"),
  "utf-8",
);
const landingSource = readFileSync(join(root, "docs", "script.js"), "utf-8");

function slice(text: string, start: string, end: string): string {
  const normalized = text.replace(/\r\n/g, "\n");
  const from = normalized.indexOf(start);
  if (from === -1) return "";
  const to = normalized.indexOf(end, from);
  return to === -1 ? "" : normalized.slice(from, to + end.length);
}

interface FakeCommand {
  textContent: string;
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
}

interface FakeButton {
  zh: { textContent: string };
  en: { textContent: string };
  classes: Set<string>;
  querySelector: (selector: string) => { textContent: string } | null;
  classList: { toggle: (name: string, on: boolean) => void };
}

interface QuickstartApi {
  collectQuickstartCommands: (root: {
    querySelectorAll: (selector: string) => FakeCommand[];
  }) => string[];
  copyToClipboard: (
    text: string,
    onSuccess: () => void,
    onFailure: () => void,
  ) => void;
  applyQuickstartCopyState: (button: FakeButton, state: string) => void;
  resetQuickstartCopyState: (button: FakeButton) => number;
  showQuickstartCopyState: (
    button: FakeButton,
    state: string,
    generation?: number,
  ) => void;
  quickstartCopyGeneration: number;
}

function command(
  textContent: string,
  dataType: string | null = null,
  exclude = false,
): FakeCommand {
  return {
    textContent,
    getAttribute: (name) => (name === "data-type" ? dataType : null),
    hasAttribute: (name) => name === "data-copy-exclude" && exclude,
  };
}

function button(): FakeButton {
  const zh = { textContent: "复制" };
  const en = { textContent: "Copy" };
  const classes = new Set<string>();
  return {
    zh,
    en,
    classes,
    querySelector: (selector) =>
      selector === ".copy-text-zh" ? zh : selector === ".copy-text-en" ? en : null,
    classList: {
      toggle: (name, on) => {
        if (on) classes.add(name);
        else classes.delete(name);
      },
    },
  };
}

function loadQuickstartModule(
  globals: Record<string, unknown> = {},
): QuickstartApi {
  const sandbox: Record<string, unknown> = {
    setTimeout,
    clearTimeout,
    ...globals,
  };
  createContext(sandbox);
  runInContext(quickstartSource, sandbox);
  return sandbox as unknown as QuickstartApi;
}

describe("quickstart copy control", () => {
  it("places a copy control inside the terminal bar with both language labels", () => {
    const bar = slice(html, '<div class="terminal-bar">', "</div>");

    expect(bar).toContain('id="quickstart-copy"');
    expect(bar).toContain('onclick="copyQuickstart()"');
    expect(bar).toContain("copy-text-zh");
    expect(bar).toContain("copy-text-en");
    expect(bar).toContain("复制");
    expect(bar).toContain("Copy");
  });

  it("hooks the terminal body the handler reads commands from", () => {
    expect(html).toContain('id="terminal-body"');
    expect(html).toContain('<script src="quickstart-copy.js" defer></script>');
  });

  it("marks the editor-only lines as copy-excluded", () => {
    expect(html).toMatch(
      /class="t-hidden terminal-comment" data-copy-exclude/,
    );
    expect(html).toMatch(
      /class="terminal-cmd terminal-cmd-accent" data-copy-exclude/,
    );
  });
});

describe("quickstart copy behavior", () => {
  it("collects shell commands in order, skipping editor lines and using data-type while typing", () => {
    const api = loadQuickstartModule();
    const commands = api.collectQuickstartCommands({
      querySelectorAll: () => [
        command("n", "npm install -g @fission-ai/openspec@latest"),
        command("openspec init --scope project"),
        command("npm install -g openspec-playwright@latest"),
        command("openspec-pw init"),
        command("npx playwright install chromium"),
        command("/openspec-e2e <change-name>", null, true),
      ],
    });

    expect(commands).toEqual([
      "npm install -g @fission-ai/openspec@latest",
      "openspec init --scope project",
      "npm install -g openspec-playwright@latest",
      "openspec-pw init",
      "npx playwright install chromium",
    ]);
  });

  it("reports the bilingual failure state when clipboard and legacy copy both fail", async () => {
    const btn = button();
    const api = loadQuickstartModule({
      navigator: {
        clipboard: { writeText: () => Promise.reject(new Error("denied")) },
      },
      document: {
        createElement: () => ({ value: "", style: {}, select: () => undefined }),
        body: { appendChild: () => undefined, removeChild: () => undefined },
        execCommand: () => false,
      },
    });

    api.copyToClipboard(
      "echo hi",
      () => api.applyQuickstartCopyState(btn, "ok"),
      () => api.applyQuickstartCopyState(btn, "fail"),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(btn.zh.textContent).toBe("复制失败");
    expect(btn.en.textContent).toBe("Copy failed");
    expect(btn.classes.has("copy-failed")).toBe(true);
    expect(btn.classes.has("copied")).toBe(false);
  });

  it("applies success labels in both languages", () => {
    const btn = button();
    const api = loadQuickstartModule();

    api.applyQuickstartCopyState(btn, "ok");
    expect(btn.zh.textContent).toBe("已复制");
    expect(btn.en.textContent).toBe("Copied");
    expect(btn.classes.has("copied")).toBe(true);

    api.applyQuickstartCopyState(btn, "idle");
    expect(btn.zh.textContent).toBe("复制");
    expect(btn.en.textContent).toBe("Copy");
    expect(btn.classes.has("copied")).toBe(false);
  });

  it("resets the copy state from setLanguage and both copy callbacks", () => {
    const setLanguage = slice(landingSource, "function setLanguage(lang) {", "\n}\n");
    expect(setLanguage).toMatch(/languageChanged\s*=\s*currentLang\s*!==\s*lang/);
    expect(setLanguage).toContain("resetQuickstartCopyState(copyButton)");
    expect(setLanguage).toContain("if (languageChanged)");

    const copyQuickstart = slice(landingSource, "function copyQuickstart() {", "\n}\n");
    expect(copyQuickstart).toContain("const generation = quickstartCopyGeneration");
    expect(copyQuickstart).toContain("showQuickstartCopyState(btn, 'ok', generation)");
    expect(copyQuickstart).toContain("showQuickstartCopyState(btn, 'fail', generation)");
  });

  it("ignores a pending copy callback after a reset", () => {
    const btn = button();
    const api = loadQuickstartModule();
    const staleGeneration = api.quickstartCopyGeneration;
    api.resetQuickstartCopyState(btn);
    api.showQuickstartCopyState(btn, "ok", staleGeneration);

    expect(btn.zh.textContent).toBe("复制");
    expect(btn.en.textContent).toBe("Copy");
    expect(btn.classes.has("copied")).toBe(false);
    expect(btn.classes.has("copy-failed")).toBe(false);
  });

  it("resets the copy state and cancels a pending timer", async () => {
    const btn = button();
    const api = loadQuickstartModule();
    api.applyQuickstartCopyState(btn, "ok");

    api.resetQuickstartCopyState(btn);
    api.applyQuickstartCopyState(btn, "ok");
    api.resetQuickstartCopyState(btn);

    expect(btn.zh.textContent).toBe("复制");
    expect(btn.en.textContent).toBe("Copy");
    expect(btn.classes.has("copied")).toBe(false);
    expect(btn.classes.has("copy-failed")).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect(btn.zh.textContent).toBe("复制");
    expect(btn.en.textContent).toBe("Copy");
    expect(btn.classes.has("copied")).toBe(false);
  });
});
