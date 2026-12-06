/** setup 打包时对 runner setup 入口的替换：开发服务器和在浏览器里编译 setup 的宿主（如查看器）共用同一实现；defineSetup 只提供类型提示，运行时原样返回。 */
export const SETUP_MODULE = './runner/setup.cjs';
export const SETUP_MODULE_SOURCE = 'export function defineSetup(setup) { return setup; }';

/** esbuild onResolve 过滤器：转义 `.` 等元字符，否则路径里的点会变成通配符 */
export const SETUP_MODULE_FILTER = new RegExp(
  `^${SETUP_MODULE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
);
