/** webViewFrame() 只在 iframe 模式下有意义；窗口模式下网页是顶层页面，用 webView() */
export function assertIframeWebViewMode(webViewWindow: boolean): void {
  if (webViewWindow) {
    throw new Error(
      "webViewFrame() 只适用于 iframe 模式：test.use({ wxaWebView: 'window' }) 下用 webView() 获取网页窗口",
    );
  }
}
