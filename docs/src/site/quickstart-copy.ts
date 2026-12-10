export type CopyState = "idle" | "ok" | "fail";

export type QuickstartCopyOptions = {
  commands: readonly string[];
  copyText: (
    text: string,
    onSuccess: () => void,
    onFailure: () => void,
  ) => void;
  onChange: (state: CopyState) => void;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
};

export type QuickstartCopyController = {
  copy: () => void;
  reset: () => void;
  dispose: () => void;
};

const IDLE_MS = 2000;

/**
 * Copy state machine for the terminal button: a late clipboard callback or a
 * stale reset timer must not overwrite the state after a language switch.
 */
export function createQuickstartCopy({
  commands,
  copyText,
  onChange,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}: QuickstartCopyOptions): QuickstartCopyController {
  let generation = 0;
  let timer: unknown = null;

  const clearTimer = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  };

  const reset = () => {
    generation += 1;
    clearTimer();
    onChange("idle");
  };

  const copy = () => {
    const current = generation;
    const settle = (state: CopyState) => {
      if (current !== generation) return;
      onChange(state);
      clearTimer();
      timer = schedule(() => {
        if (current === generation) onChange("idle");
        timer = null;
      }, IDLE_MS);
    };
    copyText(commands.join("\n"), () => settle("ok"), () => settle("fail"));
  };

  return {
    copy,
    reset,
    dispose: () => {
      generation += 1;
      clearTimer();
    },
  };
}
