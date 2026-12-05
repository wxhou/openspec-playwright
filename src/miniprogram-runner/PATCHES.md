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
| `DevServer.ts` 的运行时查找报错由 `pnpm build` 改为 `npm run build` | 本仓库用 npm 构建，原提示会让用户执行不存在的命令 | `npm run build` |
| 构建改为 tsup 扁平输出到 `dist/miniprogram-runner/` | 与主项目 `tsc` 构建分离，产物直接复制给用户项目 | `npm run build`；产物布局断言 |
