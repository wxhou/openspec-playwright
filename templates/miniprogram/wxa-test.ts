// Stable import surface for the mini-program fixture.
// Specs import from './wxa-test'; the runner itself lives in tests/playwright/runner/.
export { test, expect } from './runner/playwright.cjs';
export type { WxaOptions } from './runner/playwright.cjs';
