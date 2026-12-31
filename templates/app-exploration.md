# App Exploration — <change-name>

BASE_URL: <from env or seed.spec.ts>   (required in change mode; optional at the project root — `openspec-pw explore` then falls back to env/detection)
Browser tools: <server> — <degradation reason, or "none">   (required in change mode; optional at the project root. Records the tool that produced this exploration — a reused file keeps it, a re-exploration that switches tools replaces it and updates Generated:. write "none" when no browser tool is attached; keep the line through section reshaping)
Generated: <timestamp>

## Exploration Summary

| Route | Auth | Status | Ready Signal |
|-------|------|--------|-------------|
| / | none | ✅ explored | page has heading |
| /login | none | ✅ explored | [data-testid="login-form"] visible |
| /dashboard | required (user) | ✅ explored | [data-testid="page-title"] visible |
| /admin | required (admin) | ✅ explored | [data-testid="admin-panel"] visible |

## Route: <path>

- **Auth**: none / required (storageState: <path>)
- **URL**: ${BASE_URL}<path>
- **Ready signal**: <how to know page is loaded>
- **Screenshot**: `tests/playwright/screenshots/<path-slug>.png`

### Interactive Elements (from real DOM)

| Element | Selector | Notes |
|---------|----------|-------|
| heading | `getByRole('heading', { name: '...' })` or `h1` | |
| submit btn | `getByRole('button', { name: '...' })` | |
| logout btn | `getByRole('button', { name: /log ?out/i })` or `[data-testid="logout-btn"]` | |
| form | `form >> input[name="..."]` | |
| nav link | `a:text("...")` or `nav >> text=...` | |

### Navigation Context

- How to reach this page: <from homepage / from dashboard / etc.>
- Redirects: <any redirects observed>

### Dynamic Content Notes

- <any dynamic content that was observed>
- <test assertions should use toContainText, not toHaveText for user-specific data>

### Special Elements Detected

| Element | Type | Context | Dimensions | Test Strategy |
|---------|------|---------|------------|---------------|
| | | | | |
| | | | | |

> **Special element type legend**: `canvas-2d` | `canvas-webgl` | `iframe` | `shadow-dom` | `contenteditable` | `video` | `audio` | `datepicker` | `drag-drop` | `infinite-scroll` | `file-upload` | `captcha-image` | `captcha-slider` | `captcha-3d` | `recaptcha` | `hcaptcha` | `turnstile` | `otp-email` | `otp-sms` | `totp` | `polling` | `websocket` | `sse`
>
> **AI-opaque strategy**: CAPTCHA/OTP/slider-CAPTCHA — see `tests/playwright/test-plan.template.md` → **AI-Opaque Elements**
>
> **Test strategy**: See `tests/playwright/test-plan.template.md` → **Special Element Test Cases**

## Exploration Failures

| Route | Error | Notes |
|-------|-------|-------|
| | | |

## Visual Anomalies

Review each affected page's actual rendered screenshot for text wrapping, overflow, occlusion and key control visibility. Record every problem the exploration (or a later run) actually saw; an empty table is valid only when the screenshot review found none. Nothing ships a detector today.

| Route | Element | Type | Position | Severity | Description |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

> **Type legend**: `obscured` (element covered) | `crowded` (spacing too narrow) | `overflowed` (content clipped) | `wrapped` (text wraps unexpectedly)
>
> **Severity**: `blocking` (cannot interact) | `warning` (usability issue) | `minor` (cosmetic)

## Next Steps

After exploration, pass this file to Step 5 (Planner) and Step 6 (Generator).
Also extract project-level patterns → append to `tests/playwright/app-knowledge.md`.
