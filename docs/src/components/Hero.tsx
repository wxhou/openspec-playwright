import { useLanguage } from "../site/language";
import { useNpmDownloads } from "../site/downloads";
import { GlassSurface } from "./GlassSurface";

export function Hero() {
  const { lang } = useLanguage();
  const { month, unavailable, label } = useNpmDownloads();

  return (
    <section className="hero">
      <div className="hero-eyebrow anim">
        AI-Driven E2E Testing
        <GlassSurface className="hero-card-badge" tint={0.5} blur={4}>
          {`v${__SITE_VERSION__}`}
        </GlassSurface>
      </div>
      <h1 className="hero-title anim anim-1">
        <span className="hero-title-zh">
          <span className="kinetic-line">AI 研发闭环，</span>
          <br />
          <span className="kinetic-line">
            <em>从规范到测试自动完成</em>
          </span>
        </span>
        <span className="hero-title-en">
          AI Development Loop,
          <br />
          <em>From Spec to Test, Automated</em>
        </span>
      </h1>
      <p className="hero-desc anim anim-2">
        <span className="hero-desc-zh">
          OpenSpec 规范自动转化为 Playwright E2E 测试：AI 生成用例、Healer
          自愈选择器、一条命令跑完生成到报告。
        </span>
        <span className="hero-desc-en">
          OpenSpec specs become Playwright E2E tests: AI writes cases, Healer
          heals selectors, one command runs generation through report.
        </span>
      </p>
      <div className="hero-actions anim anim-3">
        <a href="#quickstart" className="btn btn-primary">
          <span className="quickstart-zh">快速开始</span>
          <span className="quickstart-en">Quick Start</span>
        </a>
        <a href="suggestions.html" className="btn btn-secondary">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            width="16"
            height="16"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.5 8.5 0 0 1-.9-3.8A8.4 8.4 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8z" />
          </svg>
          <span className="feedback-zh">产品建议</span>
          <span className="feedback-en">Product feedback</span>
        </a>
        <a
          href="https://github.com/wxhou/openspec-playwright"
          target="_blank"
          rel="noreferrer"
          className="btn btn-secondary"
        >
          <svg
            viewBox="0 0 24 24"
            fill="currentColor"
            width="16"
            height="16"
            aria-hidden="true"
          >
            <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2.02c-3.2.69-3.87-1.54-3.87-1.54-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.68 1.24 3.34.95.1-.74.4-1.24.72-1.53-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.18-3.08-.12-.29-.51-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.62 1.59.23 2.77.11 3.06.74.8 1.18 1.82 1.18 3.08 0 4.42-2.7 5.4-5.27 5.68.41.36.78 1.05.78 2.13v3.16c0 .31.21.67.8.56C20.21 21.38 23.5 17.07 23.5 12 23.5 5.65 18.35.5 12 .5z" />
          </svg>
          GitHub
        </a>
      </div>
      <div className="hero-facts anim anim-4 surface-panel">
        <div className="hero-fact">
          <span className="hero-fact-k">OpenSpec</span>
          <span className="hero-fact-v">spec → plan → test</span>
        </div>
        <div className="hero-fact-sep" />
        <div className="hero-fact">
          <span className="hero-fact-k">Healer</span>
          <span className="hero-fact-v">3-phase repair loop</span>
        </div>
        <div className="hero-fact-sep" />
        <div className="hero-fact">
          <span className="hero-fact-k">Report</span>
          <span className="hero-fact-v">markdown, per change</span>
        </div>
        <div className="hero-fact-sep hero-fact-sep--live" />
        <div
          className={
            unavailable
              ? "hero-fact hero-fact--live is-unavailable"
              : "hero-fact hero-fact--live"
          }
          data-live-fact=""
          title={
            lang === "zh"
              ? "npm 官方统计 · 滚动 30 天窗口"
              : "Official npm stats · rolling 30-day window"
          }
          role="group"
          aria-label={label}
          aria-busy={month === null && !unavailable ? true : undefined}
        >
          <span className="hero-fact-k" aria-hidden="true">
            DOWNLOADS
          </span>
          <span className="hero-fact-v hero-fact-v--live" aria-hidden="true">
            <span id="dl-month">
              {month === null ? "—" : month.toLocaleString("en-US")}
            </span>
            <span className="dl-suffix"> / mo</span>
          </span>
        </div>
      </div>
    </section>
  );
}
