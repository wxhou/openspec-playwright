/* Quickstart command copy: collected, copied and rendered here so the landing
   page and its tests exercise the same code. Classic script loaded before
   script.js; its top-level functions are the globals script.js calls. */
const QUICKSTART_COPY_LABELS = {
  zh: { idle: '复制', ok: '已复制', fail: '复制失败' },
  en: { idle: 'Copy', ok: 'Copied', fail: 'Copy failed' },
};

function collectQuickstartCommands(root) {
  return Array.from(root.querySelectorAll('.terminal-cmd'))
    .filter(el => !el.hasAttribute('data-copy-exclude'))
    .map(el => (el.getAttribute('data-type') || el.textContent || '').trim())
    .filter(Boolean);
}

function copyToClipboard(text, onSuccess, onFailure) {
  function legacyCopy() {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
    document.body.appendChild(textarea);
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (e) {
      copied = false;
    }
    document.body.removeChild(textarea);
    if (copied) {
      onSuccess();
    } else {
      onFailure();
    }
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onSuccess).catch(legacyCopy);
  } else {
    legacyCopy();
  }
}

function applyQuickstartCopyState(button, state) {
  const zh = button.querySelector('.copy-text-zh');
  const en = button.querySelector('.copy-text-en');
  if (zh) zh.textContent = QUICKSTART_COPY_LABELS.zh[state];
  if (en) en.textContent = QUICKSTART_COPY_LABELS.en[state];
  button.classList.toggle('copied', state === 'ok');
  button.classList.toggle('copy-failed', state === 'fail');
}

let quickstartCopyTimer = null;
var quickstartCopyGeneration = 0;

function showQuickstartCopyState(button, state, generation = quickstartCopyGeneration) {
  if (generation !== quickstartCopyGeneration) return;
  applyQuickstartCopyState(button, state);
  if (quickstartCopyTimer) clearTimeout(quickstartCopyTimer);
  quickstartCopyTimer = setTimeout(() => {
    quickstartCopyTimer = null;
    applyQuickstartCopyState(button, 'idle');
  }, 2000);
}

function resetQuickstartCopyState(button) {
  quickstartCopyGeneration += 1;
  if (quickstartCopyTimer) {
    clearTimeout(quickstartCopyTimer);
    quickstartCopyTimer = null;
  }
  applyQuickstartCopyState(button, 'idle');
  return quickstartCopyGeneration;
}
