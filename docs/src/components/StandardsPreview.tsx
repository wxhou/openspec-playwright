import { useLanguage } from "../site/language";
import { useStandards } from "../site/standards";
import { renderMarkdown } from "../content/markdown";
import { standardsFor, type StandardsProfile } from "../content/standards";

const PROFILES: { id: StandardsProfile; zh: string; en: string }[] = [
  { id: "general", zh: "通用", en: "General" },
  { id: "ml", zh: "ML", en: "ML" },
];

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

export function StandardsPreview() {
  const { lang } = useLanguage();
  const { profile, setProfile, copied, copy } = useStandards();
  const html = renderMarkdown(standardsFor(lang, profile));

  return (
    <div className="claude-config-wrapper reveal" id="claude-config">
      <div className="claude-config-header">
        <span className="claude-config-filename">CLAUDE.md</span>
        <div className="claude-config-actions">
          <span className="claude-config-badge">Preview</span>
          <div
            className="profile-switch"
            role="group"
            aria-label={lang === "zh" ? "规范版本" : "Standards profile"}
          >
            {PROFILES.map((entry) => {
              const active = profile === entry.id;
              return (
                <button
                  key={entry.id}
                  className={
                    active ? "lang-btn profile-btn active" : "lang-btn profile-btn"
                  }
                  data-profile={entry.id}
                  aria-pressed={active}
                  type="button"
                  onClick={() => setProfile(entry.id)}
                >
                  {entry.id === "ml" ? (
                    "ML"
                  ) : (
                    <>
                      <span className="copy-text-zh">{entry.zh}</span>
                      <span className="copy-text-en">{entry.en}</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          <button
            className={copied ? "claude-copy-btn copied" : "claude-copy-btn"}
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
        </div>
      </div>
      <div
        className="claude-config-rendered"
        id="claude-md-rendered"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
