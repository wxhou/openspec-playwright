import { useEffect, useState } from "react";
import { LanguageProvider, useLanguage } from "../site/language";
import { Nav } from "../components/Nav";
import { Footer } from "../components/Footer";
import { CONFIG, isConfigured } from "../feedback/config";

const GISCUS_SRC = "https://giscus.app/client.js";
const THREAD_ID = "feedback-thread";
const CONFIGURED = isConfigured(CONFIG as unknown as Record<string, unknown>);

const NOSCRIPT_HTML =
  '<p class="feedback-noscript"><span class="fb-noscript-zh">启用 JavaScript 后显示评论，也可直接前往 <a href="https://github.com/wxhou/openspec-playwright/discussions">GitHub Discussions</a>。</span><span class="fb-noscript-en">JavaScript is required for comments. Join the discussion on <a href="https://github.com/wxhou/openspec-playwright/discussions">GitHub Discussions</a>.</span></p>';

function useGiscus(lang: "zh" | "en") {
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const mount = document.getElementById(THREAD_ID);
    if (!mount || !CONFIGURED) return;

    document.querySelectorAll("script[data-giscus]").forEach((el) => el.remove());
    mount.replaceChildren();
    setLoadError(false);

    const script = document.createElement("script");
    script.src = GISCUS_SRC;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.dataset.giscus = "";
    const attrs: Record<string, string> = {
      "data-repo": CONFIG.repo,
      "data-repo-id": CONFIG.repoId,
      "data-category": CONFIG.category,
      "data-category-id": CONFIG.categoryId,
      "data-mapping": "pathname",
      "data-strict": "0",
      "data-reactions-enabled": "1",
      "data-emit-metadata": "0",
      "data-input-position": "bottom",
      "data-theme": "dark",
      "data-lang": lang === "zh" ? "zh-CN" : "en",
    };
    for (const [name, value] of Object.entries(attrs)) {
      script.setAttribute(name, value);
    }
    const onError = () => setLoadError(true);
    script.addEventListener("error", onError);
    mount.appendChild(script);

    return () => {
      script.removeEventListener("error", onError);
      script.remove();
    };
  }, [lang]);

  return { loadError };
}

export function FeedbackNotice({ configured }: { configured: boolean }) {
  return (
    <p
      className="feedback-notice"
      id="feedback-notice"
      role="status"
      hidden={configured}
    >
      <span className="fb-notice-zh">
        评论暂未配置，可先前往 GitHub Discussions。
      </span>
      <span className="fb-notice-en">
        Comments are not configured yet — use GitHub Discussions.
      </span>
    </p>
  );
}

function FeedbackContent() {
  const { lang } = useLanguage();
  const { loadError } = useGiscus(lang);

  return (
    <>
      <Nav page="feedback" />
      <main>
        <section className="section feedback-page">
          <header className="feedback-hero">
            <h1 className="feedback-title">
              <span className="fb-title-zh">
                想<em>加点什么</em>？
              </span>
              <span className="fb-title-en">
                What should we <em>add</em>?
              </span>
            </h1>
            <p className="feedback-lede">
              <span className="fb-lede-zh">
                功能建议、体验问题和文档缺口，都可以在这里说。
              </span>
              <span className="fb-lede-en">
                Feature ideas, friction, and missing docs — tell us here.
              </span>
            </p>
          </header>

          <section
            className="feedback-comments"
            aria-labelledby="feedback-comments-title"
          >
            <h2 className="feedback-sr" id="feedback-comments-title">
              <span className="fb-comments-title-zh">讨论区</span>
              <span className="fb-comments-title-en">Discussion</span>
            </h2>
            <FeedbackNotice configured={CONFIGURED} />
            <p
              className="feedback-notice"
              id="feedback-load-error"
              role="status"
              hidden={!loadError}
            >
              <span className="fb-error-zh">评论加载失败，请刷新重试。</span>
              <span className="fb-error-en">
                Comments failed to load — refresh to retry.
              </span>
            </p>
            <div className="feedback-thread" id={THREAD_ID} />
            <p className="feedback-meta">
              <span className="fb-meta-zh">
                评论与账号信息由 GitHub 存储和处理 · 需 GitHub 账号 ·{" "}
                <a
                  href="https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement"
                  target="_blank"
                  rel="noreferrer"
                >
                  隐私声明
                </a>{" "}
                ·{" "}
                <a
                  href="https://github.com/wxhou/openspec-playwright/discussions"
                  target="_blank"
                  rel="noreferrer"
                >
                  GitHub Discussions ↗
                </a>
              </span>
              <span className="fb-meta-en">
                Comments and profiles are stored and processed by GitHub ·
                GitHub account required ·{" "}
                <a
                  href="https://docs.github.com/en/site-policy/privacy-policies/github-privacy-statement"
                  target="_blank"
                  rel="noreferrer"
                >
                  Privacy
                </a>{" "}
                ·{" "}
                <a
                  href="https://github.com/wxhou/openspec-playwright/discussions"
                  target="_blank"
                  rel="noreferrer"
                >
                  GitHub Discussions ↗
                </a>
              </span>
            </p>
            <noscript dangerouslySetInnerHTML={{ __html: NOSCRIPT_HTML }} />
          </section>
        </section>
      </main>
      <Footer />
    </>
  );
}

export function FeedbackPage() {
  return (
    <LanguageProvider page="feedback">
      <FeedbackContent />
    </LanguageProvider>
  );
}
