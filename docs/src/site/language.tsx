import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type SiteLanguage = "zh" | "en";
export type SitePage = "landing" | "feedback";

const META: Record<
  SitePage,
  Record<SiteLanguage, { title?: string; description: string }>
> = {
  landing: {
    zh: {
      description:
        "自动化 E2E 测试框架，专为 OpenSpec 规范驱动开发设计。AI 生成测试、Healer 自愈，支持 16 款 AI 编码编辑器，一键执行。",
    },
    en: {
      description:
        "Automated E2E testing framework designed for OpenSpec spec-driven development. AI generates tests, Healer heals selectors, one-command execution across 16 AI coding editors.",
    },
  },
  feedback: {
    zh: {
      title: "产品建议 · OpenSpec Playwright",
      description:
        "OpenSpec Playwright 产品建议：功能建议、体验问题与文档缺口，都可以在这里说。",
    },
    en: {
      title: "Product feedback · OpenSpec Playwright",
      description:
        "Product feedback for OpenSpec Playwright: share feature ideas, friction, and missing docs.",
    },
  },
};

const LanguageContext = createContext<{
  lang: SiteLanguage;
  setLang: (lang: SiteLanguage) => void;
}>({ lang: "zh", setLang: () => {} });

export function LanguageProvider({
  page,
  children,
}: {
  page: SitePage;
  children: ReactNode;
}) {
  const [lang, setLang] = useState<SiteLanguage>("zh");

  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.documentElement.dataset.lang = lang;
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", META[page][lang].description);
    document
      .querySelector('meta[property="og:locale"]')
      ?.setAttribute("content", lang === "zh" ? "zh_CN" : "en_US");
    const title = META[page][lang].title;
    if (title) document.title = title;
  }, [lang, page]);

  const value = useMemo(() => ({ lang, setLang }), [lang]);
  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
