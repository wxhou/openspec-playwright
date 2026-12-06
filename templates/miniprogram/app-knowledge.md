# App Knowledge — <project-name>

Generated: <timestamp>
Last updated: <timestamp>

Cross-change E2E knowledge for the mini-program target. Updated by Step 4 exploration, read by Step 5/6.

## Pages

Discovered from the page manifest (`app.json` / `pages.json` / Taro `app.config`).

| Page | Entry | Auth | Page Object | Notes |
|------|-------|------|-------------|-------|
| pages/index/index | entryPagePath | guest | `HomePage.ts` | |
| pages/detail/detail | navigateTo | required | `DetailPage.ts` | |

## Exploration State

Written by Step 4 (idempotency): skip full re-exploration when the page manifest is unchanged.

| Field | Value |
|-------|-------|
| Last manifest hash | `<sha>` |
| Last exploration | `<timestamp>` |
| Pages known | `<N>` |

## Setup

Login state and native API stubs live in `tests/playwright/wxa.setup.ts`. Do not write `storageState` or `auth.setup.ts` for this target.

## Common Selector Patterns

Priority: verified selector from app-exploration.md > getByRole > getByLabel > getByText > `[data-testid]` > CSS id/class > positional. Page content is resolved inside `miniProgram.current`.

### Host UI

tabBar, toast, loading, modal, actionSheet and picker overlays render on the host page, outside the page frame. Use `miniProgram.host` (or `BasePage.host`): toasts are `host.getByRole('alert')`, tabBar items are `host.locator('.wxa-tabbar-item')`. The tabBar is only present on tabBar pages; from a detail page call `miniProgram.switchTab()`. A locator that fails in `current` may be host UI — check the host layer before changing the selector. `BasePage.expectToast()` and `BasePage.tapTabBar()` cover the common cases.

### web-view (H5)

A page can embed H5 in `<web-view>`. In iframe mode (default) use `miniProgram.webViewFrame()` (or `BasePage.webViewFrame()`) and locate inside it; `miniProgram.current` cannot see the H5. In window mode (`wxaWebView: 'window'`) use `await miniProgram.webView()` for the top-level page. Iframe mode cannot embed a site that sets `X-Frame-Options` or CSP `frame-ancestors`, and cross-site SameSite Lax/Strict or unset cookies are not stored or sent; use window mode for those sites. `wxa.setup.ts` `webView.rewriteUrl` can point a fixed H5 URL at a local or test environment.

## Limitations

Browser runs use base library 3.7.0 and an older compiler; passing here is not proof of real-device behavior.
