export type RouteDoneOpenType =
  | 'appLaunch'
  | 'navigateTo'
  | 'navigateBack'
  | 'redirectTo'
  | 'reLaunch'
  | 'switchTab';

/** 页面转场时长；routeDone 要等转场结束再发 */
export const ROUTE_DONE_DELAY = 300;

/**
 * 没有转场的路由立即发 routeDone。基础库收到 routeDone 时会 blur 没有 focus
 * 属性的已聚焦输入框，晚发会让页面可点击后第一次输入框聚焦被吞掉。
 */
export function routeDoneDelay(openType: RouteDoneOpenType, pageTransition: boolean | undefined): number {
  const animated = !!pageTransition && (openType === 'navigateTo' || openType === 'navigateBack');
  return animated ? ROUTE_DONE_DELAY : 0;
}
