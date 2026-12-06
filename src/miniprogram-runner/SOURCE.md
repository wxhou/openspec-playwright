# 来源与边界

本目录是 wxa-runner 的源码快照，作为本仓库的一等代码维护。

| 项 | 值 |
|---|---|
| 上游仓库 | `https://github.com/ggbdpq/wxa-runner`（`open-wxa/wxa-runner` 的镜像 fork） |
| 提交 | `5a8eba2d6c65e519fa18a895c5ab225779ea511b`（`chore: release 0.14.0`） |
| 基线版本 | 0.14.0 |
| 拉取日期 | 2026-12-06 |
| 许可 | MIT（见同目录 `LICENSE`，版权归 open-wxa） |

## 收了什么

`core`、`playwright`、`compiler`、`extractor` 四个子系统的 `src/`，共 96 个 TypeScript 文件。

## 没收回来的

- `viewer` 与上游 `cli`：本工具不分发它们。本目录的 `cli/dev.ts` 是本仓库新增的最小启动入口，只构造 `DevServer`，不复用上游 CLI。
- 文档站、示例、上游的 vitest / Playwright 测试与发布配置。
- 各包的 `package.json`：包边界不再存在，依赖声明集中在本仓库构建配置里。

## 规则

- 这份快照按原样保留，**不要**按本仓库风格重排或改写。
- 需要改行为时，在代码里照常改，并在 `PATCHES.md` 记录原因与验证方式。
- 本目录不参与主项目的 lint、typecheck 与行数检查；它由自己的 `tsconfig.json` 与 tsup 配置管理。
- 基础库 `@open-wxa/wxa-baselib` 不在此目录，也不随本仓库分发：它是腾讯版权、非 MIT，仍作为 npm optional 依赖。
