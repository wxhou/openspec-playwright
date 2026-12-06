/** 页面转场时长；routeDone 要等转场结束再发 */
export const ROUTE_DONE_DELAY = 300;

/**
 * 没有转场时立即发 routeDone。基础库收到 routeDone 时会 blur 没有 focus 属性的
 * 已聚焦输入框，晚发会让页面可点击后第一次输入框聚焦被吞掉。是否播放转场由
 * Host 按 openType、pageTransition 和 canAnimatePageTransition 的实际结果决定。
 */
export function routeDoneDelay(animated: boolean): number {
  return animated ? ROUTE_DONE_DELAY : 0;
}
