# 分叉改动

上游已停止维护，本目录由本仓库接管。任何偏离上游 `5a8eba2` 的改动都记在这里。

## 记录格式

每条包含：提交号、改了什么、为什么、怎么验证。

## 初始并入时的改动

| 改动 | 原因 | 验证 |
|---|---|---|
| 包间 import 由 `@open-wxa/wxa-runner-*` 改为相对路径 | 四个包合并进一棵源码树，不再有包名 | `npm run typecheck:runner`；`grep -rn "@open-wxa/wxa-runner" src/miniprogram-runner/` 无输出 |
| `SETUP_MODULE` 由 `@open-wxa/wxa-runner-core/setup` 改为 `./runner/setup.cjs` | 生成项目以相对路径导入 runner，哨兵必须与模板一致 | `tests/miniprogram-runner-setup-module.test.ts` 逐字比对 |
| 新增 `SETUP_MODULE_FILTER`，转义后再拼 `RegExp` | 路径里的 `.` 不转义会变成通配符，哨兵会多匹配 | `tests/miniprogram-runner-setup-module.test.ts` 验证过滤器只匹配精确说明符 |
| `DevServer.ts` 的运行时查找报错改为 `openspec-pw update`（附仓库开发时的 `npm run build`） | 报错在生成项目里也会出现，`npm run build` 构建的是用户的小程序，不能修复 runner 副本 | `npm run build` |
| 构建改为 tsup 扁平输出到 `dist/miniprogram-runner/` | 与主项目 `tsc` 构建分离，产物直接复制给用户项目 | `npm run build`；产物布局断言 |

## 本仓库修复

| 改动 | 原因 | 验证 |
|---|---|---|
| `Host.activate` 返回 routeDone Promise，`launch` / 导航等待它；按实际是否播放转场决定立即或延迟发 routeDone（`routeDoneDelay`），减少动画、页面不可见与非转场路由都立即发 | 基础库收到 `routeDone` 时会 blur 没有 `focus` 属性的已聚焦输入框。原固定 300ms 延迟与页面可交互时间重叠，页面打开/跳转后第一次点输入框会被这次 blur 吞掉；只看 `pageTransition` 标志时，跳过转场的导航仍会晚发 | `tests/miniprogram-runner-route-done.test.ts`；临时夹具 0/200/1000ms 点击 9/9；真实记账小程序 4/4（转场开/关各跑） |
| `MiniProgram` 新增 `host: Page`，指向宿主页面 | tabBar、toast、loading、modal、actionSheet、picker 渲染在宿主页，不在 `current` 的页面 iframe 里，fixture 原先没有入口，测试只能改选择器或改用 API 绕过 | `tests/miniprogram-templates.test.ts`；记账小程序 1/1（tabBar + toast）；零食商城 9 页/4 tab 2/2（tabBar、modal、地址表单），均有头模式通过 |
| `MiniProgram` 新增 `webViewFrame({ index })`，返回 `web-view` 里的 H5 frame | 默认 iframe 模式下 H5 只能靠内部属性 `data-wxa-src` 定位，没有稳定 API；`webView()` 只覆盖新窗口模式 | 外部 wxPay 小程序：iframe 模式 1/1（加载、点击、文案变化），窗口模式仍走 `webView()` 1/1，均有头模式通过；窗口模式下误用 `webViewFrame()` 立即报错 |
| 新增 `cli/dev.ts`，导出 `startMiniDev()` 启动 `DevServer` 并返回普通值句柄，供 `openspec-pw mini-dev` 加载 | 上游 CLI 不随本仓库分发，E2E 工作流的探索步骤没有可用入口；入口只负责构造服务器，选项解析留在主 CLI | `npm run typecheck:runner`；`npm run build` 后 `require('dist/miniprogram-runner/dev.cjs').startMiniDev` 是函数；真实夹具（零食商城、wxPay H5）启动与 Ctrl+C 退出 |
| 新增 `core/src/server/address.ts` 的 `serverOrigin()`，`DevServer` 用它拼地址：IPv6 字面量加方括号 | `http://::1:3000` 不是合法 URL，`--host ::1` 时打印的地址打不开 | `tests/miniprogram-runner-address.test.ts`；`DevServer` 走同一函数 |

