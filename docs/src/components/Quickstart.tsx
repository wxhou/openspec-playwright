import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../site/language";
import {
  EDITOR_COMMAND,
  EDITOR_COMMENT,
  QUICKSTART_COMMANDS,
  useQuickstartCopy,
  type CopyState,
} from "../site/quickstart";

const HIDDEN_LINES = 6;

const COPY_LABELS: Record<"zh" | "en", Record<CopyState, string>> = {
  zh: { idle: "复制", ok: "已复制", fail: "复制失败" },
  en: { idle: "Copy", ok: "Copied", fail: "Copy failed" },
};

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function Terminal() {
  const { lang } = useLanguage();
  const { state, copy } = useQuickstartCopy();
  const [typed, setTyped] = useState(QUICKSTART_COMMANDS[0]);
  const [shown, setShown] = useState(0);
  const [started, setStarted] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (!("IntersectionObserver" in window)) {
      setStarted(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.unobserve(entry.target);
            setStarted(true);
          }
        }
      },
      { threshold: 0.4 },
    );
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!started) return;
    const full = QUICKSTART_COMMANDS[0];
    if (prefersReducedMotion()) {
      setTyped(full);
      setShown(HIDDEN_LINES);
      return;
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    const reveal = () => {
      for (let i = 1; i <= HIDDEN_LINES; i++) {
        timers.push(setTimeout(() => setShown(i), 120 + (i - 1) * 140));
      }
    };
    let index = 0;
    const interval = setInterval(() => {
      index += 1;
      setTyped(full.slice(0, index));
      if (index >= full.length) {
        clearInterval(interval);
        reveal();
      }
    }, 34);

    return () => {
      clearInterval(interval);
      for (const timer of timers) clearTimeout(timer);
    };
  }, [started]);

  const lineClass = (index: number) =>
    index < shown ? "t-hidden t-shown" : "t-hidden";
  const copyClass = [
    "terminal-copy-btn",
    state === "ok" ? "copied" : "",
    state === "fail" ? "copy-failed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="qs-terminal reveal">
      <div className="terminal-bar">
        <span className="terminal-dot" />
        <span className="terminal-dot" />
        <span className="terminal-dot" />
        <span className="terminal-title">terminal</span>
        <button
          className={copyClass}
          id="quickstart-copy"
          type="button"
          onClick={copy}
          title={lang === "zh" ? "复制安装命令" : "Copy install commands"}
        >
          <span className="copy-text-zh">{COPY_LABELS.zh[state]}</span>
          <span className="copy-text-en">{COPY_LABELS.en[state]}</span>
        </button>
      </div>
      <div className="terminal-body" id="terminal-body" ref={bodyRef}>
        <div>
          <span className="terminal-prompt">$</span>{" "}
          <span className="terminal-cmd" data-type={QUICKSTART_COMMANDS[0]}>
            {typed}
          </span>
        </div>
        {QUICKSTART_COMMANDS.slice(1).map((cmd, i) => (
          <div key={cmd} className={lineClass(i)}>
            <span className="terminal-prompt">$</span>{" "}
            <span className="terminal-cmd">{cmd}</span>
          </div>
        ))}
        <div className={`${lineClass(4)} terminal-comment`} data-copy-exclude="">
          {EDITOR_COMMENT}
        </div>
        <div className={lineClass(5)} data-copy-exclude="">
          <span className="terminal-prompt">$</span>{" "}
          <span className="terminal-cmd terminal-cmd-accent">
            {EDITOR_COMMAND}
          </span>
          <span className="terminal-cursor" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

export function Quickstart() {
  return (
    <section className="section" id="quickstart">
      <div className="section-header section-header-center anim">
        <div className="section-label section-label-center">
          <span className="qs-label-zh">快速开始</span>
          <span className="qs-label-en">Quick Start</span>
        </div>
        <h2 className="section-title">
          <span className="qs-title-zh">5 分钟上手</span>
          <span className="qs-title-en">Get Started in 5 Minutes</span>
        </h2>
        <p className="section-desc section-desc-center">
          <span className="qs-desc-zh">
            安装后跑一次 init，剩下的交给命令：init 自动检测编辑器并按各自规范装好命令工件。OpenSpec
            2.x 下命令为 <code>/openspec-e2e</code>（Codex 用{" "}
            <code>$openspec-e2e</code>，Kimi Code 用{" "}
            <code>/skill:openspec-e2e</code>）；1.x 下为 <code>/opsx:e2e</code> 与{" "}
            <code>/opsx-e2e</code>。
          </span>
          <span className="qs-desc-en">
            Install, run init once, and let the command take over: init
            auto-detects your editors and installs the command artifacts in each
            editor&apos;s convention. On OpenSpec 2.x the command is{" "}
            <code>/openspec-e2e</code> (<code>$openspec-e2e</code> in Codex,{" "}
            <code>/skill:openspec-e2e</code> in Kimi Code); on 1.x it is{" "}
            <code>/opsx:e2e</code> and <code>/opsx-e2e</code>.
          </span>
        </p>
      </div>

      <Terminal />

      <p className="works-with reveal">
        <span className="works-with-label-zh">适用于：</span>
        <span className="works-with-label-en">Works with:</span>
        <a className="claude-code-zh" href="https://code.claude.com/docs/zh-CN/overview" target="_blank" rel="noreferrer">
          Claude Code
        </a>
        <a className="claude-code-en" href="https://claude.com/product/claude-code" target="_blank" rel="noreferrer">
          Claude Code
        </a>
        <a className="opencode-zh" href="https://opencode.ai/zh" target="_blank" rel="noreferrer">
          OpenCode
        </a>
        <a className="opencode-en" href="https://opencode.ai/" target="_blank" rel="noreferrer">
          OpenCode
        </a>
        <a href="https://cline.bot" target="_blank" rel="noreferrer">
          Cline
        </a>
        <a className="cursor-zh" href="https://cursor.com/cn/" target="_blank" rel="noreferrer">
          Cursor
        </a>
        <a className="cursor-en" href="https://cursor.com/" target="_blank" rel="noreferrer">
          Cursor
        </a>
        <a href="https://pi.dev" target="_blank" rel="noreferrer">
          Pi
        </a>
        <a href="https://omp.sh" target="_blank" rel="noreferrer">
          Oh My Pi
        </a>
        <a className="codebuddy-zh" href="https://www.codebuddy.cn" target="_blank" rel="noreferrer">
          CodeBuddy CLI
        </a>
        <a className="codebuddy-en" href="https://www.codebuddy.ai" target="_blank" rel="noreferrer">
          CodeBuddy CLI
        </a>
        <a className="minimax-zh" href="https://agent.minimax.cn/download" target="_blank" rel="noreferrer">
          MiniMax Code CLI
        </a>
        <a className="minimax-en" href="https://agent.minimax.io/download" target="_blank" rel="noreferrer">
          MiniMax Code CLI
        </a>
        <a className="harness-zh" href="https://deepseek.com/harness" target="_blank" rel="noreferrer">
          DeepSeek Harness
        </a>
        <a className="harness-en" href="https://deepseek.com/en/harness" target="_blank" rel="noreferrer">
          DeepSeek Harness
        </a>
        <a className="gemini-zh" href="https://docs.cloud.google.com/gemini/docs/codeassist/gemini-cli?hl=zh-cn" target="_blank" rel="noreferrer">
          Gemini CLI
        </a>
        <a className="gemini-en" href="https://github.com/google-gemini/gemini-cli" target="_blank" rel="noreferrer">
          Gemini CLI
        </a>
        <a className="qwen-zh" href="https://qwenlm.github.io/qwen-code-docs/zh/users/overview" target="_blank" rel="noreferrer">
          Qwen Code
        </a>
        <a className="qwen-en" href="https://github.com/QwenLM/qwen-code" target="_blank" rel="noreferrer">
          Qwen Code
        </a>
        <a className="copilot-zh" href="https://docs.github.com/zh/copilot" target="_blank" rel="noreferrer">
          GitHub Copilot
        </a>
        <a className="copilot-en" href="https://github.com/features/copilot" target="_blank" rel="noreferrer">
          GitHub Copilot
        </a>
        <a href="https://github.com/RooCodeInc/Roo-Code" target="_blank" rel="noreferrer">
          Roo Code
        </a>
        <a className="trae-zh" href="https://www.trae.cn" target="_blank" rel="noreferrer">
          Trae
        </a>
        <a className="trae-en" href="https://www.trae.ai" target="_blank" rel="noreferrer">
          Trae
        </a>
        <a className="codex-zh" href="https://openai.com/zh-Hans-CN/codex" target="_blank" rel="noreferrer">
          Codex
        </a>
        <a className="codex-en" href="https://github.com/openai/codex" target="_blank" rel="noreferrer">
          Codex
        </a>
        <a href="https://www.kimi.com/code/" target="_blank" rel="noreferrer">
          Kimi Code
        </a>
      </p>

      <p className="works-with reveal">
        <span className="browser-tools-label-zh">浏览器工具（自行安装；Playwright MCP 默认，Chrome DevTools MCP 兜底）：</span>
        <span className="browser-tools-label-en">Browser tools (self-managed; Playwright MCP default, Chrome DevTools MCP fallback):</span>
        <a
          href="https://playwright.dev/docs/getting-started-mcp"
          target="_blank"
          rel="noreferrer"
        >
          Playwright MCP
        </a>
        <a
          href="https://developer.chrome.com/blog/chrome-devtools-mcp"
          target="_blank"
          rel="noreferrer"
        >
          Chrome DevTools MCP
        </a>
      </p>
    </section>
  );
}
