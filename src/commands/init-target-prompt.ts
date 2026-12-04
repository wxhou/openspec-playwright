/**
 * Interactive target menu for `init`: choice labels, disabled-option rules and
 * the choice → target/mode mapping. Kept out of init.ts so that file stays
 * under the 1500-line cap; init owns the run, this module owns the selection.
 */
import chalk from "chalk";
import type { TemplateTarget } from "../shared/index.js";

export type TargetChoice = "web" | "web-api" | "api" | "miniprogram" | "minimal";
export type InitMode = "frontend" | "minimal";

export interface TargetMenuChoice {
  value: TargetChoice;
  label: string;
  description: string;
  disabled?: string;
}

export interface TargetMenuOptions {
  /** `--api` */
  api?: boolean;
  /** `--miniprogram` / `--no-miniprogram` */
  miniprogram?: boolean;
  /** `--frontend` / `--no-frontend` */
  frontend?: boolean;
  /** `--with-api` (fresh Web + companion; no menu) */
  withApi?: boolean;
  agents?: boolean;
  autoPipeline?: boolean;
  ci?: boolean;
}

/** Injected prompt seam; `null` cancels the same way Ctrl+C does. */
export type TargetPrompt = (
  choices: readonly TargetMenuChoice[],
  preset: TargetChoice,
) => Promise<TargetChoice | null>;

export type TargetSelection =
  | { kind: "skipped" }
  | { kind: "cancelled" }
  | { kind: "selected"; choice: TargetChoice; target: TemplateTarget; mode: InitMode };

const CHOICES: readonly {
  value: TargetChoice;
  label: string;
  description: string;
}[] = [
  {
    value: "web",
    label: "Web",
    description: "Full browser scaffold: seed, Page Objects, auth setup, config",
  },
  {
    value: "web-api",
    label: "Web + API",
    description: "Web scaffold plus an additive browserless API companion suite",
  },
  {
    value: "api",
    label: "API",
    description: "Request-only scaffold: api-client, request seed, browserless config",
  },
  {
    value: "miniprogram",
    label: "小程序",
    description: "wxa-runner scaffold for mini-program automation (deprecated — upstream taken offline at Tencent's request)",
  },
  {
    value: "minimal",
    label: "通用（仅规范）",
    description: "tests/README.md + standards only; no Playwright target scaffold",
  },
];

/**
 * Why an option cannot be picked in this run. The same reasons gate the menu
 * and the pre-write guard, so a bypassing prompt stub cannot slip through.
 */
/** Upstream shutdown notice; init calls this before writing a mini scaffold. */
export function warnMiniprogramDeprecated(): void {
  console.log(
    chalk.yellow(
      "\n  ⚠ Mini-program target is deprecated: upstream wxa-runner was taken offline at Tencent's request.",
    ),
  );
  console.log(
    chalk.gray(
      "    Existing projects keep working; this target will be removed in the next major version.",
    ),
  );
}

export function targetChoiceDisabled(
  choice: TargetChoice,
  options: TargetMenuOptions,
): string | null {
  if (choice === "api") {
    if (options.agents) return "--agents needs the browser MCP";
  }
  if (choice === "minimal") {
    if (options.frontend) return "--frontend forces frontend mode";
    if (options.ci) return "--ci generates a Playwright workflow (frontend only)";
    if (options.autoPipeline) return "--auto-pipeline runs Playwright tests";
  }
  return null;
}

export function buildTargetChoices(options: TargetMenuOptions): TargetMenuChoice[] {
  return CHOICES.map(({ value, label, description }) => {
    const disabled = targetChoiceDisabled(value, options);
    return disabled
      ? { value, label, description, disabled }
      : { value, label, description };
  });
}

export function choiceToTargetMode(choice: TargetChoice): {
  target: TemplateTarget;
  mode: InitMode;
} {
  if (choice === "minimal") return { target: "web", mode: "minimal" };
  if (choice === "web-api") return { target: "web", mode: "frontend" };
  return { target: choice, mode: "frontend" };
}

/** Default mirrors the pre-menu resolution: minimal mode wins over the target. */
export function defaultTargetChoice(
  target: TemplateTarget,
  mode: InitMode,
): TargetChoice {
  return mode === "minimal" ? "minimal" : target;
}

/** Keep the detected default unless it is disabled; fall back in menu order. */
export function resolvePresetChoice(
  choices: readonly TargetMenuChoice[],
  preferred: TargetChoice,
): TargetChoice {
  const preferredChoice = choices.find((c) => c.value === preferred);
  if (preferredChoice && preferredChoice.disabled === undefined) return preferred;
  const fallback = choices.find((c) => c.disabled === undefined);
  if (!fallback) throw new Error("No target choice is available.");
  return fallback.value;
}

export function isTargetChoice(value: unknown): value is TargetChoice {
  return CHOICES.some((c) => c.value === value);
}

export function shouldPromptTarget(args: {
  options: TargetMenuOptions;
  interactive: boolean;
  hasScaffold: boolean;
}): boolean {
  return (
    args.interactive &&
    args.options.withApi !== true &&
    args.options.api !== true &&
    args.options.miniprogram === undefined &&
    args.options.frontend !== false &&
    !args.hasScaffold
  );
}

/**
 * Full selection step: skip conditions, default, disabled guard and
 * cancellation. Pure — the caller resolves `interactive` from TTY state (or an
 * injected prompt) and `hasScaffold` from the target markers.
 */
export async function resolveTargetSelection(args: {
  target: TemplateTarget;
  mode: InitMode;
  options: TargetMenuOptions;
  interactive: boolean;
  hasScaffold: boolean;
  prompt?: TargetPrompt;
}): Promise<TargetSelection> {
  if (!shouldPromptTarget(args)) return { kind: "skipped" };

  const choices = buildTargetChoices(args.options);
  const preset = resolvePresetChoice(
    choices,
    defaultTargetChoice(args.target, args.mode),
  );

  let picked: TargetChoice | null;
  try {
    picked = await (args.prompt ?? promptSelectTarget)(choices, preset);
  } catch (err) {
    if ((err as { name?: string } | null)?.name === "ExitPromptError") {
      return { kind: "cancelled" };
    }
    throw err;
  }
  if (picked === null) return { kind: "cancelled" };
  if (!isTargetChoice(picked)) {
    throw new Error(`Unknown target choice: ${String(picked)}`);
  }
  const disabled = targetChoiceDisabled(picked, args.options);
  if (disabled) {
    throw new Error(`The "${picked}" target cannot be used here: ${disabled}.`);
  }
  return { kind: "selected", choice: picked, ...choiceToTargetMode(picked) };
}

const MESSAGE = "What kind of Playwright scaffold should this project use?";

/** Default prompt; the lazy import keeps CLI startup free of prompt code. */
export async function promptSelectTarget(
  choices: readonly TargetMenuChoice[],
  preset: TargetChoice,
): Promise<TargetChoice> {
  const { select } = await import("@inquirer/prompts");
  return (await select({
    message: MESSAGE,
    choices: choices.map((c) => ({
      value: c.value,
      name: c.label,
      description: c.description,
      disabled: c.disabled,
    })),
    default: preset,
  })) as TargetChoice;
}
