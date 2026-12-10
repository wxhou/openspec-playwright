import { describe, it, expect } from "vitest";
import { renderLanding } from "../docs/src/entry-server";
import {
  createQuickstartCopy,
  type CopyState,
} from "../docs/src/site/quickstart-copy";
import { QUICKSTART_COMMANDS } from "../docs/src/site/quickstart";

function harness() {
  let state: CopyState = "idle";
  let copiedText = "";
  let pendingSuccess: (() => void) | null = null;
  let pendingFailure: (() => void) | null = null;
  const timers: { handle: number; fn: () => void }[] = [];
  let nextHandle = 1;

  const controller = createQuickstartCopy({
    commands: QUICKSTART_COMMANDS,
    copyText: (text, onSuccess, onFailure) => {
      copiedText = text;
      pendingSuccess = onSuccess;
      pendingFailure = onFailure;
    },
    onChange: (next) => {
      state = next;
    },
    schedule: (fn) => {
      const handle = nextHandle++;
      timers.push({ handle, fn });
      return handle;
    },
    cancel: (handle) => {
      const index = timers.findIndex((timer) => timer.handle === handle);
      if (index !== -1) timers.splice(index, 1);
    },
  });

  return {
    controller,
    get state() {
      return state;
    },
    get text() {
      return copiedText;
    },
    succeed: () => pendingSuccess?.(),
    fail: () => pendingFailure?.(),
    fireTimers: () => {
      const pending = timers.splice(0, timers.length);
      for (const timer of pending) timer.fn();
    },
  };
}

describe("quickstart copy control", () => {
  const html = renderLanding();

  it("renders the copy control in the terminal bar with both language labels", () => {
    const bar = html.slice(
      html.indexOf('<div class="terminal-bar">'),
      html.indexOf("</div>", html.indexOf('<div class="terminal-bar">')),
    );
    expect(bar).toContain('id="quickstart-copy"');
    expect(bar).toContain("copy-text-zh");
    expect(bar).toContain("copy-text-en");
    expect(bar).toContain("复制");
    expect(bar).toContain("Copy");
  });

  it("renders the terminal body and marks the editor-only lines", () => {
    expect(html).toContain('id="terminal-body"');
    expect(html).toContain('data-copy-exclude');
    expect(html).toContain("terminal-cmd-accent");
  });
});

describe("quickstart copy behavior", () => {
  it("copies every shell command in order without the editor command", () => {
    const run = harness();
    run.controller.copy();
    expect(run.text.split("\n")).toEqual([...QUICKSTART_COMMANDS]);
    expect(run.text).not.toContain("/openspec-e2e");
  });

  it("reports success and returns to idle after the reset window", () => {
    const run = harness();
    run.controller.copy();
    run.succeed();
    expect(run.state).toBe("ok");
    run.fireTimers();
    expect(run.state).toBe("idle");
  });

  it("reports failure in the active language", () => {
    const run = harness();
    run.controller.copy();
    run.fail();
    expect(run.state).toBe("fail");
  });

  it("ignores a late clipboard callback after a language switch", () => {
    const run = harness();
    run.controller.copy();
    run.controller.reset();
    run.succeed();
    expect(run.state).toBe("idle");
  });

  it("ignores a stale reset timer after a language switch", () => {
    const run = harness();
    run.controller.copy();
    run.succeed();
    run.controller.reset();
    run.fireTimers();
    expect(run.state).toBe("idle");
  });
});
