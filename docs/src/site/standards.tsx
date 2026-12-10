import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { copyToClipboard } from "../lib/clipboard";
import { standardsFor, type StandardsProfile } from "../content/standards";
import { useLanguage } from "./language";

type StandardsValue = {
  profile: StandardsProfile;
  setProfile: (profile: StandardsProfile) => void;
  copied: boolean;
  copy: () => void;
};

const StandardsContext = createContext<StandardsValue>({
  profile: "general",
  setProfile: () => {},
  copied: false,
  copy: () => {},
});

export function StandardsProvider({ children }: { children: ReactNode }) {
  const { lang } = useLanguage();
  const [profile, setProfile] = useState<StandardsProfile>("general");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const copy = useCallback(() => {
    copyToClipboard(
      standardsFor(lang, profile),
      () => {
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 2000);
      },
      () => {
        alert(
          lang === "zh"
            ? "复制失败，请手动选择复制"
            : "Copy failed, please select and copy manually",
        );
      },
    );
  }, [lang, profile]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const value = useMemo(
    () => ({ profile, setProfile, copied, copy }),
    [profile, copied, copy],
  );

  return (
    <StandardsContext.Provider value={value}>
      {children}
    </StandardsContext.Provider>
  );
}

export function useStandards() {
  return useContext(StandardsContext);
}
