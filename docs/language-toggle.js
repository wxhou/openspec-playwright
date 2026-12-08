/* Shared language-button state: keeps the active class and aria-pressed in
   sync on both site pages. Classic script loaded before each page script. */
function applyLanguageButtonState(buttons, lang) {
  buttons.forEach((btn) => {
    if (btn.dataset.profile) return;
    const active = btn.dataset.lang === lang;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}
