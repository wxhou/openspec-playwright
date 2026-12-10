import { useEffect, useRef, useState } from "react";

const MESSAGES = [
  "Spec-driven development FTW!",
  "Tests write themselves.",
  "Healer says hi!",
  "E2E all the things!",
];

export function Footer({ easterEgg = false }: { easterEgg?: boolean }) {
  const [message, setMessage] = useState<string | null>(null);
  const clicks = useRef(0);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (clickTimer.current) clearTimeout(clickTimer.current);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    [],
  );

  const onLogoClick = () => {
    if (!easterEgg) return;
    clicks.current += 1;
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(() => {
      clicks.current = 0;
    }, 2000);
    if (clicks.current >= 3) {
      clicks.current = 0;
      setMessage(MESSAGES[Math.floor(Math.random() * MESSAGES.length)]);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setMessage(null), 2800);
    }
  };

  return (
    <footer>
      <div className="footer-inner">
        <div>
          <div className="footer-brand">
            <div className="footer-brand-mark" onClick={onLogoClick}>
              OP
            </div>
            openspec-playwright
          </div>
          <p className="footer-desc">
            <span className="footer-desc-zh">
              自动化 E2E 测试框架，专为 OpenSpec 规范驱动开发设计。
            </span>
            <span className="footer-desc-en">
              Automated E2E testing framework, designed for OpenSpec spec-driven
              development.
            </span>
          </p>
        </div>
        <div className="footer-links">
          <a href="https://github.com/wxhou/openspec-playwright" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a href="https://github.com/wxhou/openspec-playwright#readme" target="_blank" rel="noreferrer">
            <span className="footer-link-zh">文档</span>
            <span className="footer-link-en">Docs</span>
          </a>
          <a href="https://www.npmjs.com/package/openspec-playwright" target="_blank" rel="noreferrer">
            npm
          </a>
          <a href="https://openspec.dev/" target="_blank" rel="noreferrer">
            OpenSpec
          </a>
          <a href="mailto:hooupythonic@gmail.com">hooupythonic@gmail.com</a>
        </div>
      </div>
      <div className="footer-copy">
        MIT License · Built with Claude Code + Playwright + OpenSpec
      </div>
      {message && (
        <div className="easter-egg-message" role="status">
          {message}
        </div>
      )}
    </footer>
  );
}
