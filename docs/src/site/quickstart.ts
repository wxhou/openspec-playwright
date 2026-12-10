import { useCallback, useEffect, useRef, useState } from "react";
import { copyToClipboard } from "../lib/clipboard";
import { useLanguage } from "./language";
import {
  createQuickstartCopy,
  type CopyState,
  type QuickstartCopyController,
} from "./quickstart-copy";

export type { CopyState };

export const QUICKSTART_COMMANDS = [
  "npm install -g @fission-ai/openspec@latest",
  "openspec init --scope project",
  "npm install -g openspec-playwright@latest",
  "openspec-pw init",
  "npx playwright install chromium",
];

export const EDITOR_COMMENT = "# In Claude Code:";
export const EDITOR_COMMAND = "/openspec-e2e <change-name>";

export function useQuickstartCopy() {
  const { lang } = useLanguage();
  const [state, setState] = useState<CopyState>("idle");
  const controller = useRef<QuickstartCopyController | null>(null);
  const mounted = useRef(false);

  if (controller.current === null) {
    controller.current = createQuickstartCopy({
      commands: QUICKSTART_COMMANDS,
      copyText: copyToClipboard,
      onChange: setState,
    });
  }

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    controller.current?.reset();
  }, [lang]);

  useEffect(
    () => () => {
      controller.current?.dispose();
      controller.current = null;
    },
    [],
  );

  const copy = useCallback(() => controller.current?.copy(), []);

  return { state, copy };
}
