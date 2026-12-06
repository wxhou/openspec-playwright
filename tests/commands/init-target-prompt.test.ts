import { describe, it, expect } from "vitest";
import {
  buildTargetChoices,
  choiceToTargetMode,
  defaultTargetChoice,
  isTargetChoice,
  resolvePresetChoice,
  resolveTargetSelection,
  shouldPromptTarget,
  targetChoiceDisabled,
  type TargetChoice,
  type TargetMenuOptions,
} from "../../src/commands/init-target-prompt.js";

function cancelled(): Error {
  const err = new Error("cancelled");
  err.name = "ExitPromptError";
  return err;
}

const CLEAN = { interactive: true, hasScaffold: false };

describe("choiceToTargetMode", () => {
  it("maps the five choices to target + mode", () => {
    expect(choiceToTargetMode("web")).toEqual({ target: "web", mode: "frontend" });
    expect(choiceToTargetMode("web-api")).toEqual({
      target: "web",
      mode: "frontend",
    });
    expect(choiceToTargetMode("api")).toEqual({ target: "api", mode: "frontend" });
    expect(choiceToTargetMode("miniprogram")).toEqual({
      target: "miniprogram",
      mode: "frontend",
    });
    expect(choiceToTargetMode("minimal")).toEqual({ target: "web", mode: "minimal" });
  });
});

describe("defaultTargetChoice", () => {
  it("keeps a mini-program target even in frontend mode", () => {
    expect(defaultTargetChoice("miniprogram", "frontend")).toBe("miniprogram");
  });

  it("maps api and web targets directly", () => {
    expect(defaultTargetChoice("api", "frontend")).toBe("api");
    expect(defaultTargetChoice("web", "frontend")).toBe("web");
  });

  it("maps minimal mode to the general option regardless of target", () => {
    expect(defaultTargetChoice("web", "minimal")).toBe("minimal");
  });
});

describe("disabled options", () => {
  const reasons = (options: TargetMenuOptions) =>
    Object.fromEntries(
      buildTargetChoices(options)
        .filter((c) => c.disabled !== undefined)
        .map((c) => [c.value, c.disabled]),
    );

  it("leaves every option enabled by default", () => {
    expect(reasons({})).toEqual({});
  });

  it("disables API under --agents", () => {
    expect(reasons({ agents: true })).toEqual({
      api: "--agents needs the browser MCP",
    });
  });

  it("keeps API available and disables the general option under --auto-pipeline", () => {
    expect(reasons({ autoPipeline: true })).toEqual({
      minimal: "--auto-pipeline runs Playwright tests",
    });
  });

  it("disables the general option under --frontend", () => {
    expect(reasons({ frontend: true })).toEqual({
      minimal: "--frontend forces frontend mode",
    });
  });

  it("disables the general option under --ci", () => {
    expect(reasons({ ci: true })).toEqual({
      minimal: "--ci generates a Playwright workflow (frontend only)",
    });
  });

  it("keeps API available under --ci", () => {
    expect(targetChoiceDisabled("api", { ci: true })).toBeNull();
  });

  it("keeps Web + API available under --agents, --ci and --auto-pipeline", () => {
    expect(targetChoiceDisabled("web-api", { agents: true })).toBeNull();
    expect(targetChoiceDisabled("web-api", { ci: true })).toBeNull();
    expect(targetChoiceDisabled("web-api", { autoPipeline: true })).toBeNull();
  });

  it("offers five choices with Web + API before API", () => {
    const values = buildTargetChoices({}).map((choice) => choice.value);
    expect(values).toEqual(["web", "web-api", "api", "miniprogram", "minimal"]);
  });

  it("describes the mini-program choice without a deprecation label", () => {
    const mini = buildTargetChoices({}).find((c) => c.value === "miniprogram");
    expect(mini?.description).toContain("mini-program automation");
    expect(mini?.description).not.toContain("deprecated");
  });
});

describe("resolvePresetChoice", () => {
  it("keeps the detected default when it is enabled", () => {
    const choices = buildTargetChoices({});
    expect(resolvePresetChoice(choices, "miniprogram")).toBe("miniprogram");
  });

  it("falls back to Web when the default is disabled", () => {
    const choices = buildTargetChoices({ frontend: true });
    expect(resolvePresetChoice(choices, "minimal")).toBe("web");
  });
});

describe("shouldPromptTarget", () => {
  it("prompts on an interactive clean run", () => {
    expect(shouldPromptTarget({ ...CLEAN, options: {} })).toBe(true);
  });

  it("skips when not interactive", () => {
    expect(
      shouldPromptTarget({ interactive: false, hasScaffold: false, options: {} }),
    ).toBe(false);
  });

  it("skips when a target flag is present", () => {
    expect(shouldPromptTarget({ ...CLEAN, options: { api: true } })).toBe(false);
    expect(
      shouldPromptTarget({ ...CLEAN, options: { miniprogram: true } }),
    ).toBe(false);
    expect(
      shouldPromptTarget({ ...CLEAN, options: { miniprogram: false } }),
    ).toBe(false);
  });

  it("skips with --no-frontend", () => {
    expect(shouldPromptTarget({ ...CLEAN, options: { frontend: false } })).toBe(false);
  });

  it("skips with --with-api (five-choice menu is not shown)", () => {
    expect(shouldPromptTarget({ ...CLEAN, options: { withApi: true } })).toBe(false);
  });

  it("skips when a target scaffold exists", () => {
    expect(
      shouldPromptTarget({ interactive: true, hasScaffold: true, options: {} }),
    ).toBe(false);
  });

  it("still prompts with --frontend (only the general option is disabled)", () => {
    expect(shouldPromptTarget({ ...CLEAN, options: { frontend: true } })).toBe(true);
  });
});

describe("resolveTargetSelection", () => {
  it("returns skipped without calling the prompt", async () => {
    let called = false;
    const result = await resolveTargetSelection({
      target: "web",
      mode: "minimal",
      options: {},
      interactive: false,
      hasScaffold: false,
      prompt: async () => {
        called = true;
        return "web";
      },
    });
    expect(result).toEqual({ kind: "skipped" });
    expect(called).toBe(false);
  });

  it("passes the detected target as the preset", async () => {
    let preset: TargetChoice | undefined;
    await resolveTargetSelection({
      target: "miniprogram",
      mode: "frontend",
      options: {},
      interactive: true,
      hasScaffold: false,
      prompt: async (_choices, value) => {
        preset = value;
        return "miniprogram";
      },
    });
    expect(preset).toBe("miniprogram");
  });

  it("maps the chosen option", async () => {
    const result = await resolveTargetSelection({
      target: "web",
      mode: "minimal",
      options: {},
      interactive: true,
      hasScaffold: false,
      prompt: async () => "web",
    });
    expect(result).toEqual({
      kind: "selected",
      choice: "web",
      target: "web",
      mode: "frontend",
    });
  });

  it("maps the general option to minimal mode", async () => {
    const result = await resolveTargetSelection({
      target: "web",
      mode: "frontend",
      options: {},
      interactive: true,
      hasScaffold: false,
      prompt: async () => "minimal",
    });
    expect(result).toEqual({
      kind: "selected",
      choice: "minimal",
      target: "web",
      mode: "minimal",
    });
  });

  it("cancels on null", async () => {
    const result = await resolveTargetSelection({
      target: "web",
      mode: "frontend",
      options: {},
      interactive: true,
      hasScaffold: false,
      prompt: async () => null,
    });
    expect(result).toEqual({ kind: "cancelled" });
  });

  it("cancels on ExitPromptError", async () => {
    const result = await resolveTargetSelection({
      target: "web",
      mode: "frontend",
      options: {},
      interactive: true,
      hasScaffold: false,
      prompt: async () => {
        throw cancelled();
      },
    });
    expect(result).toEqual({ kind: "cancelled" });
  });

  it("rejects a disabled choice returned by an injected prompt", async () => {
    await expect(
      resolveTargetSelection({
        target: "web",
        mode: "minimal",
        options: { agents: true },
        interactive: true,
        hasScaffold: false,
        prompt: async () => "api",
      }),
    ).rejects.toThrow(/--agents needs the browser MCP/);
  });

  it("rejects the general option under --frontend", async () => {
    await expect(
      resolveTargetSelection({
        target: "web",
        mode: "frontend",
        options: { frontend: true },
        interactive: true,
        hasScaffold: false,
        prompt: async () => "minimal",
      }),
    ).rejects.toThrow(/--frontend forces frontend mode/);
  });

  it("rejects an unknown value", async () => {
    await expect(
      resolveTargetSelection({
        target: "web",
        mode: "frontend",
        options: {},
        interactive: true,
        hasScaffold: false,
        prompt: async () => "bogus" as unknown as TargetChoice,
      }),
    ).rejects.toThrow(/Unknown target choice/);
  });
});

describe("isTargetChoice", () => {
  it("accepts the five options and rejects everything else", () => {
    for (const value of ["web", "web-api", "api", "miniprogram", "minimal"]) {
      expect(isTargetChoice(value)).toBe(true);
    }
    expect(isTargetChoice("bogus")).toBe(false);
    expect(isTargetChoice(null)).toBe(false);
  });
});
