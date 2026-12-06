const CONFIG = {
  repo: "wxhou/openspec-playwright",
  repoId: "R_kgDORxStAA",
  category: "Announcements",
  categoryId: "DIC_kwDORxStAM4DMzj6",
};

const GISCUS_SRC = "https://giscus.app/client.js";
const THREAD_ID = "feedback-thread";

const REQUIRED_KEYS = ["repo", "repoId", "category", "categoryId"];

export function isConfigured(config) {
  return REQUIRED_KEYS.every(
    (key) => typeof config[key] === "string" && config[key].trim() !== "",
  );
}

function setTextPair(lang) {
  const isZh = lang === "zh";
  document.querySelectorAll("[class*='-zh'], [class*='-en']").forEach((el) => {
    if (el.classList.contains("lang-btn")) return;
    const hasZh = Array.from(el.classList).some((c) => c.endsWith("-zh"));
    if (hasZh) {
      el.style.display = isZh ? "" : "none";
    } else {
      el.style.display = isZh ? "none" : "";
    }
  });
}

function mountThread(lang) {
  const mount = document.getElementById(THREAD_ID);
  if (!mount) return;

  document.querySelectorAll("script[data-giscus]").forEach((el) => el.remove());
  mount.replaceChildren();

  const loadError = document.getElementById("feedback-load-error");
  if (loadError) loadError.hidden = true;

  const script = document.createElement("script");
  script.src = GISCUS_SRC;
  script.async = true;
  script.crossOrigin = "anonymous";
  script.dataset.giscus = "";
  const attrs = {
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
    "data-lang": lang,
  };
  for (const [name, value] of Object.entries(attrs)) {
    script.setAttribute(name, value);
  }
  script.addEventListener("error", () => {
    if (loadError) loadError.hidden = false;
  });
  mount.appendChild(script);
}

function setLanguage(lang) {
  const isZh = lang !== "en";
  document.documentElement.lang = isZh ? "zh-CN" : "en";

  document.querySelectorAll(".lang-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === (isZh ? "zh" : "en"));
  });

  setTextPair(isZh ? "zh" : "en");

  document.title = isZh
    ? "产品建议 · OpenSpec Playwright"
    : "Product feedback · OpenSpec Playwright";
  document
    .querySelector('meta[name="description"]')
    ?.setAttribute(
      "content",
      isZh
        ? "OpenSpec Playwright 产品建议：功能建议、体验问题与文档缺口，都可以在这里说。"
        : "Product feedback for OpenSpec Playwright: share feature ideas, friction, and missing docs.",
    );
  document
    .querySelector('meta[property="og:locale"]')
    ?.setAttribute("content", isZh ? "zh_CN" : "en_US");

  const notice = document.getElementById("feedback-notice");
  if (!isConfigured(CONFIG)) {
    if (notice) notice.hidden = false;
    return;
  }
  if (notice) notice.hidden = true;
  mountThread(isZh ? "zh-CN" : "en");
}

function init() {
  document.querySelectorAll(".lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => setLanguage(btn.dataset.lang));
  });
  setLanguage("zh");
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
}
