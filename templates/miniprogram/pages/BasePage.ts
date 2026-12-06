// BasePage — shared selectors and state helpers for mini-program page objects.
// Tool-owned: `openspec-pw update` overwrites this file; extend it in
// tests/playwright/pages/<PageName>.ts instead.

import { type FrameLocator, type Locator, type Page } from '@playwright/test';
import type { MiniProgram } from '../runner/playwright.cjs';
import { expect } from '../wxa-test';

export class BasePage {
  protected miniProgram: MiniProgram;

  constructor(miniProgram: MiniProgram) {
    this.miniProgram = miniProgram;
  }

  /** The current page's frame; follows navigation automatically. */
  get current(): FrameLocator {
    return this.miniProgram.current;
  }

  /** The host page: tabBar, toast, modal, actionSheet and picker overlays live here, outside the page frame. */
  get host(): Page {
    return this.miniProgram.host;
  }

  /** The H5 frame of the current page's `<web-view>` in iframe mode; use `miniProgram.webView()` in window mode. */
  webViewFrame(options?: { index?: number }): FrameLocator {
    return this.miniProgram.webViewFrame(options);
  }

  // ─── Navigation ────────────────────────────────────────────────────────────

  /** Open a page, e.g. `pages/detail/detail?id=1`. Defaults to the home page. */
  async open(pagePath?: string) {
    await this.miniProgram.open(pagePath);
  }

  async waitForPage(pagePath: string, timeout?: number) {
    await this.miniProgram.waitForPage(pagePath, timeout);
  }

  // ─── Page state ────────────────────────────────────────────────────────────

  async pageData(pagePath?: string): Promise<Awaited<ReturnType<MiniProgram['pageData']>>> {
    return this.miniProgram.pageData(pagePath);
  }

  async errors(): Promise<Awaited<ReturnType<MiniProgram['errors']>>> {
    return this.miniProgram.errors();
  }

  async requests(pattern?: string): Promise<Awaited<ReturnType<MiniProgram['requests']>>> {
    return this.miniProgram.requests(pattern);
  }

  // ─── Selector helpers — use in priority order ──────────────────────────────

  byRole(
    role: Parameters<FrameLocator['getByRole']>[0],
    options?: { name?: string | RegExp; exact?: boolean },
  ): Locator {
    return this.current.getByRole(role, options);
  }

  byLabel(label: string | RegExp, options?: { exact?: boolean }): Locator {
    return this.current.getByLabel(label, options);
  }

  byText(text: string | RegExp, options?: { exact?: boolean }): Locator {
    return this.current.getByText(text, options);
  }

  byTestId(id: string): Locator {
    return this.current.getByTestId(id);
  }

  locator(selector: string): Locator {
    return this.current.locator(selector);
  }

  // ─── Host UI — outside the page frame ──────────────────────────────────────

  /** Assert a native toast (`wx.showToast`); toasts render on the host page. */
  async expectToast(text: string | RegExp, timeout?: number) {
    await expect(this.host.getByRole('alert').filter({ hasText: text })).toBeVisible({ timeout });
  }

  /** Tap a native tabBar item by its text, then wait until it becomes selected. */
  async tapTabBar(name: string | RegExp) {
    const item = this.host.locator('.wxa-tabbar-item', { hasText: name });
    if ((await item.count()) === 0) {
      throw new Error(`tabBar item "${name}" not found: the current page has no tabBar, switch to a tabBar page first`);
    }
    await item.click();
    await expect(item).toHaveClass(/is-selected/);
  }

  // ─── Safe interactions ──────────────────────────────────────────────────────

  async click(selector: Locator | string, options?: Parameters<Locator['click']>[0]) {
    const el = typeof selector === 'string' ? this.locator(selector) : selector;
    await el.scrollIntoViewIfNeeded();
    await el.click(options);
  }

  private async fillable(el: Locator): Promise<Locator> {
    // <input>/<textarea> compile to <wx-input>/<wx-textarea>; only the native
    // element inside the custom element accepts fill().
    const input = el.locator('input, textarea').first();
    return (await input.count()) > 0 ? input : el;
  }

  async fill(selector: Locator | string, value: string) {
    const el = typeof selector === 'string' ? this.locator(selector) : selector;
    const input = await this.fillable(el);
    await input.scrollIntoViewIfNeeded();
    await input.fill(value);
    await input.blur();
  }

  async fillAndVerify(selector: Locator | string, value: string) {
    const el = typeof selector === 'string' ? this.locator(selector) : selector;
    const input = await this.fillable(el);
    await input.scrollIntoViewIfNeeded();
    await input.fill(value);
    // 与 fill() 一致：blur 让 bindblur 的校验/提交逻辑照常执行
    await input.blur();
    await expect(input).toHaveValue(value);
  }

  // ─── Assertion shortcuts ───────────────────────────────────────────────────

  /** Assert the current page path; retries until the timeout. */
  async expectPath(pagePath: string, timeout?: number) {
    await expect(this.miniProgram).toHavePath(pagePath, { timeout });
  }

  /** Assert the current page data contains the given fields; retries. */
  async expectPageData(data: Record<string, unknown>, options?: { path?: string; timeout?: number }) {
    await expect(this.miniProgram).toHavePageData(data, options);
  }
}
