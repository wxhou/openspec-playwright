import { useEffect, useState } from "react";
import { useLanguage, type SitePage } from "../site/language";
import { useStandards } from "../site/standards";
import { GlassSurface } from "./GlassSurface";

function CopyIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function Nav({ page }: { page: SitePage }) {
  const { lang, setLang } = useLanguage();
  const { copied, copy } = useStandards();
  const [scrolled, setScrolled] = useState(false);
  const isFeedback = page === "feedback";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const howHref = isFeedback ? "index.html#how" : "#how";
  const quickstartHref = isFeedback ? "index.html#quickstart" : "#quickstart";
  const logoHref = isFeedback ? "index.html" : "#";

  return (
    <GlassSurface
      as="nav"
      className={scrolled ? "scrolled" : ""}
      tint={0.55}
      blur={10}
    >
      <div className="nav-inner">
        <a href={logoHref} className="nav-logo">
          <div className="nav-logo-mark">OP</div>
          <span className="nav-logo-text">openspec-playwright</span>
        </a>
        <ul className="nav-links">
          <li className="nav-link-item">
            <a href={howHref}>
              <span className="nav-link-text how-nav-zh">工作方式</span>
              <span className="nav-link-text how-nav-en">How it works</span>
            </a>
          </li>
          <li className="nav-link-item">
            <a href={quickstartHref}>
              <span className="nav-link-text quickstart-zh">快速开始</span>
              <span className="nav-link-text quickstart-en">Quick Start</span>
            </a>
          </li>
          <li className="nav-link-item">
            <a
              href="suggestions.html"
              aria-current={isFeedback ? "page" : undefined}
            >
              <span className="nav-link-text feedback-nav-zh">产品建议</span>
              <span className="nav-link-text feedback-nav-en">Product feedback</span>
            </a>
          </li>
          <li className="lang-switch">
            <button
              className={lang === "zh" ? "lang-btn active" : "lang-btn"}
              data-lang="zh"
              aria-label="中文"
              aria-pressed={lang === "zh"}
              onClick={() => setLang("zh")}
            >
              中
            </button>
            <button
              className={lang === "en" ? "lang-btn active" : "lang-btn"}
              data-lang="en"
              aria-label="English"
              aria-pressed={lang === "en"}
              onClick={() => setLang("en")}
            >
              EN
            </button>
          </li>
          {!isFeedback && (
            <li>
              <button
                className={copied ? "nav-copy-btn copied" : "nav-copy-btn"}
                onClick={copy}
                title={
                  lang === "zh"
                    ? "复制 CLAUDE.md 配置到剪贴板"
                    : "Copy CLAUDE.md configuration to clipboard"
                }
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? (
                  <span>{lang === "zh" ? "已复制!" : "Copied!"}</span>
                ) : (
                  <>
                    <span className="copy-text-zh">复制配置</span>
                    <span className="copy-text-en">Copy Config</span>
                  </>
                )}
              </button>
            </li>
          )}
        </ul>
      </div>
    </GlassSurface>
  );
}
