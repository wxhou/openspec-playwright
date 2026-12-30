# OpenSpec + Playwright E2E 验证

[English version](./README.md)

[![npm version](https://img.shields.io/npm/v/openspec-playwright.svg)](https://www.npmjs.com/package/openspec-playwright)
[![npm 下载量（月）](https://img.shields.io/npm/dm/openspec-playwright.svg)](https://www.npmjs.com/package/openspec-playwright)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node >= 22](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](https://nodejs.org)
[![CI](https://github.com/wxhou/openspec-playwright/actions/workflows/ci.yml/badge.svg)](https://github.com/wxhou/openspec-playwright/actions/workflows/ci.yml)

在 AI 编辑器里把一份 OpenSpec change（`openspec/changes/<name>/` 下带 delta specs 的目录）变成 Playwright E2E 测试：一条命令完成规划、生成、执行与报告，无需手搭测试框架。

`spec → plan → generate → run → heal → report`：测试来自 change spec（每条测试保留 `// spec: capability#requirement` 锚），每次运行以一份针对该 change 的报告收尾。

![一次 change 的完整流程：change spec → 编辑器命令 → Playwright 用例 → 质量门禁 → 报告](https://raw.githubusercontent.com/wxhou/openspec-playwright/main/docs/public/assets/workflow.svg)

## 为什么需要它

Playwright 提供运行器，但不负责「行为」与「证明它的测试」之间的那根线。手写 E2E 会逐渐偏离 spec；让模型直接生成测试，得到的代码看似合理，却没有锚点指回原始意图。这里的每条测试都从 change delta spec 里的一条 requirement 出发，并保留 `// spec:` 锚：需求被删除时会成为 `audit` 的显式发现，而不是悄无声息地丢失覆盖。

| | 裸 Playwright | 手写 E2E | 直接让模型生成 | openspec-pw |
|---|---|---|---|---|
| 依据 | 代码 | 代码 | 提示词 | change 的 delta spec |
| 与行为的对应 | 命名与注释 | 命名与注释 | 默认没有 | 每条测试一个 `// spec:` 锚 |
| 需求变更后 | 手工修改 | 手工修改 | 重新生成 | 原地更新；`audit` 找出孤儿用例 |
| 运行结束 | 运行器报告 | 运行器报告 | 运行器报告 | coverage、audit、gate 与该 change 的报告 |

## 要求

- Node.js 22+
- 项目已初始化 OpenSpec 1.x 或 2.x（不支持 3.x）
- 一个受支持的 AI 编码编辑器（见下表）

## 安装

```bash
npm install -g openspec-playwright@latest
```

请使用 npm。`openspec-pw update` 通过 `npm install -g` 自更新，用 pnpm/bun/yarn 全局安装会产生第二份冲突副本。

## 快速开始

本节以 Web 目标为例。API 项目请改跑 `openspec-pw init --api` 并跳过浏览器安装；小程序项目请改跑 `openspec-pw init --miniprogram`，然后按[小程序](#小程序)一节操作。

```bash
# 在项目根目录
npm install -g @fission-ai/openspec@latest
openspec init --scope project        # OpenSpec 1.x 用：openspec init
openspec-pw init                     # 写入编辑器命令与测试脚手架
npm i -D @playwright/test@^1.65      # 项目里还没有时安装
npx playwright install chromium      # Linux CI 加 --with-deps
```

另开一个终端启动开发服务器，并保持运行：

```bash
npm run dev                          # 探测不到端口时设置 BASE_URL
```

然后验证浏览器、服务与配置是否就绪：

```bash
npx playwright test tests/playwright/seed.spec.ts
```

`seed.spec.ts` 是脚手架的环境冒烟测试。通过后，在编辑器中运行下表对应的生成命令，例如 `/openspec-e2e <change>`。还没有 change 时先执行 `openspec new change <name>` 并补齐 delta specs。加 `--auto` 可无头运行、不再人工确认。测试写入 `tests/playwright/changes/<name>/<name>.spec.ts`，报告写入 `openspec/reports/`。

`init` 会写入编辑器命令、`tests/playwright/` 脚手架（配置、seed、页面对象、认证）、`AGENTS.md` 中的编码规范段，以及 `lint-guidelines.md`。

## 编辑器

`init` 自动检测已配置的编辑器，并为每个编辑器安装命令或技能。OpenSpec 1.x 下同一批产物装在 `opsx-` 路径：Claude Code、CodeBuddy 与 Gemini CLI 用 `/opsx:e2e`，其余用 `/opsx-e2e`，Codex 用 `$opsx-e2e`，Kimi Code 用 `/skill:opsx-e2e`。

| 编辑器 | `--tools` id |
|---|---|
| Claude Code | `claude` |
| OpenCode | `opencode` |
| Cline | `cline` |
| Cursor | `cursor` |
| Pi | `pi` |
| Oh My Pi | `omp` |
| CodeBuddy CLI | `codebuddy` |
| MiniMax Code | `minimax` |
| DeepSeek Harness | `dsh` |
| Gemini CLI | `gemini` |
| Qwen Code | `qwen` |
| GitHub Copilot | `github-copilot` |
| Roo Code | `roocode` |
| Trae | `trae` |
| Codex | `codex` |
| Kimi Code | `kimi` |

除 DeepSeek Harness（`openspec-e2e` 技能）、Codex（`$openspec-e2e <change>`）与 Kimi Code（`/skill:openspec-e2e <change>`）外，其余编辑器都调用 `/openspec-e2e <change>`。

`oh-my-pi` 是 `omp` 的别名，`minimax-code` 是 `minimax` 的别名；id 大小写不敏感。用 `--tools claude,cursor`、`--tools all` 或 `--tools none` 限定安装集。

## MCP

Playwright MCP 由用户自行管理且为默认浏览器工具：在编辑器的 MCP 配置中添加 browser-only `playwright`（`npx @playwright/mcp@latest`；Claude Code：`claude mcp add --scope project playwright npx @playwright/mcp@latest`），见 [Playwright MCP 文档](https://playwright.dev/docs/getting-started-mcp)。默认只用 Playwright MCP，仅当它未附加或无法完成该步骤时改用 [Chrome DevTools MCP](https://developer.chrome.com/blog/chrome-devtools-mcp) 兜底。openspec-pw 不写入任何 MCP 配置；两者都没有时使用 `openspec-pw explore`、CLI 与运行产物。Pi 与 DeepSeek Harness 改用 `openspec-pw explore`。

## 目标

`init` 检测到前端项目时使用 Web。没有 Web 或小程序信号、也未指定目标时，进入 minimal 模式：只写 `tests/README.md` 与规范，不生成 Playwright 脚手架。用参数选择其他目标；`--frontend` / `--no-frontend` 强制或关闭浏览器脚手架。

### Web

完整浏览器脚手架：`playwright.config.ts`、`seed.spec.ts`、`BasePage.ts`、认证配置与测试数据。自动探测 Vite、Next、Nuxt、Astro 的开发脚本与端口；`test-data.ts` 提供唯一值与清理钩子。测试位于 `tests/playwright/`（all 模式）或 `tests/playwright/changes/<name>/`（change 模式）。`--no-frontend` 只写 `tests/README.md` 与编码规范段，适用于非浏览器项目。

### API

```bash
openspec-pw init --api
npm install                                                    # 仅当脚手架新建了 package.json
npm i -D @playwright/test@^1.65                                # 项目里还没有时安装
E2E_SERVER_COMMAND="uvicorn app.main:app --port 3000" npx playwright test
BASE_URL=https://api.example.com npx playwright test           # 指向外部服务
```

零浏览器 Playwright 项目，包含 `api-client.ts` 与一个 seed 测试。认证使用 `E2E_API_TOKEN`，或 `E2E_AUTH_API` + `E2E_USERNAME` / `E2E_PASSWORD`；多角色客户端由 `E2E_API_ROLES` 提供。`BASE_URL` 与 `E2E_SERVER_COMMAND` 都未设置时，配置会运行最近的 `start` / `serve` / `dev` 脚本并等待其端口。

Rust 后端同样适用。若希望 CI 或并行 worktree 下构建更快，推荐 [`huacnlee/cargo`](https://huacnlee.github.io/cargo/)——Cargo 的 drop-in 替代，跨项目共享编译依赖并限制 `target/` 体积。

### 小程序

```bash
openspec-pw init --miniprogram
npm i -D @playwright/test@^1.65 chokidar@^3 express@^4 esbuild less sass ws
npx playwright install chrome
npx playwright test
```

runner 随脚手架放在项目内的 `tests/playwright/runner/`，模板以相对路径导入，不需要安装 `@open-wxa/wxa-runner-*`。Taro 与 uni-app 先构建产物（`build:weapp` / `build:mp-weixin`）；没有构建脚本的原生项目可直接跑测试。没有微信开发者工具时（CI / Linux），另需安装 `@open-wxa/wxa-baselib` 与 `miniprogram-compiler`。测试运行在无头 Chrome 中，不是开发者工具；真实登录、支付与原生组件未覆盖。Taro 项目可以构建，但 Taro 运行时可能在无头 runner 中初始化失败（`没有找到页面实例`）；先跑 seed，seed 失败即视为该应用不受支持。

不写用例、直接在浏览器里看页面：`openspec-pw mini-dev <wxaProject> --path pages/index/index --open`，Ctrl+C 停止。`--setup`、`--port`、`--host <host>`、`--no-watch`、`--webview-window` 透传给 runner；`--host` 必须带值，监听所有网卡用 `--host 0.0.0.0`。

### Web + API 组合

`openspec-pw add api` 追加 `tests/api/` 与 `playwright.api.config.ts`，不改 Web 配置与套件；`init --with-api` 在全新项目一次生成两套。API 套件只读取 `E2E_API_BASE_URL`、`E2E_API_SERVER_COMMAND` 与 `E2E_API_PORT`（默认 `3100`），不复用 Web 的 `BASE_URL` 或开发服务器；`E2E_API_*` 命名让组合套件与 Web 套件的 `E2E_*` 变量互不影响。

## 命令

| 命令 | 用途 |
|---|---|
| `openspec-pw -v` | 打印版本。 |
| `openspec-pw init` | 安装集成并生成目标脚手架。 |
| `openspec-pw update` | 更新 CLI 并刷新生成文件；对工具文件的本地修改会保留。 |
| `openspec-pw doctor` | 检查前置条件；必需项失败时退出码非零。`--json` 输出机器可读格式。 |
| `openspec-pw mini-dev [project]` | 启动小程序开发服务器，用于在浏览器里探索页面；`--path <page>` 直接打开页面，`--open` 打开浏览器。 |
| `openspec-pw gate [change]` | 运行全部质量检查：validate → lint → typecheck → test → flake → e2e。含 `## REMOVED Requirements` 的 change 在 validate 之后另跑 `removal`。 |
| `openspec-pw add api` | 为已有 Web 项目追加零浏览器 API 套件。 |
| `openspec-pw coverage <change>` | 使用确定性场景映射（仅出现在一个场景中的 `@tag`、在 change 中唯一的规范化标题，或由 `// spec: capability#requirement` 锚点绑定的重名标题）报告 spec 与测试的覆盖情况；重复/通用标签与关键词/子串重叠只作为 advisory 显示，未绑定的重名标题以 `duplicate-title` 列为未映射。`--fail-under <pct>` 设阈值（缺少套件或 change 时退出 `2`）；`--plan <file>` 校验有效 Markdown 计划内容，change、delta spec 或计划文件不可读时退出 `2`；`--require-mapped` 在存在未映射场景时失败。 |
| `openspec-pw summary` | 从 `--gate`、可重复的 `--report` 与 `--ledger` JSON 生成紧凑 Markdown 摘要（含 gate 验证状态、已验证计数与未验证场景）；`--artifacts-url` 添加运行链接。缺失、损坏或超大输入标为 unavailable；至少提供一个输入时退出 0。 |
| `openspec-pw report [change]` | 打印只读的 spec → scenario → test 追溯矩阵，省略 change 时选择：`--json` 输出结构化数据；`--out <path>` 写入项目内路径；`--ledger` / `--report` 提供按套件、文件与完整标题路径匹配的证据，并明确输出 `stale`、`mismatch`、`ambiguous` 与 `unavailable` 状态（含过期账本 spec 哈希）；`--force` 覆盖已有输出。 |
| `openspec-pw audit` | 审计失效的 spec 锚（含未归档 change delta 中的新增/修改需求）、同一文件内完整测试标题冲突、跨文件/测试体/重复代码提示与脚手架问题；`--gate` 在阻断发现时退出 1。 |
| `openspec-pw flake` | 检测不稳定模式；`--gate <severity>`（HIGH、MEDIUM 或 ALL）有发现时退出非零。 |
| `openspec-pw migrate` | 迁移旧测试文件到当前目录结构。 |
| `openspec-pw explore` | 用 Playwright 探索应用路由。 |
| `openspec-pw remove` | 删除工具自有文件；`--all` 扫描 home 目录，`--yes` 跳过确认。单项目移除还会清理受管 git `pre-push` 钩子块。 |
| `openspec-pw install --claude` | 打印或执行官方 Claude Code 安装器；`--run` 执行安装，`--verify` 检查已有安装。 |

`gate` 退出码 `0`（通过）、`1`（不达标）、`2`（无法判定）。本次运行解析到的 change 必须存在且包含可读 delta spec；缺失、为空或不可读时在运行检查前退出 `2`。`--keep-going` 跑完全部检查，`--only` / `--skip` 选择检查项，`--coverage-min <pct>` 设覆盖率阈值，`--strict-flake` 把 flaky 判失败，`--repeat N` 重跑失败的 E2E，`--ledger <path>` 写出场景账本。`--require-verified` 要求每个 delta-spec 场景都有通过的已执行测试（需要 e2e，不要求同时传 `--ledger`）。账本会列出 `mapped-not-run` 场景，并包含 `evidence`（命令、git 提交与工作区状态、spec SHA-256、保留的报告路径与 gate 结果）。`removal` 在被删需求的锚定测试仍为 live（或停用但无理由）时失败；用 `spec-retire` / `spec-keep` 退休或保留。

常用 `init` 参数：`--tools`（编辑器）、`--lang zh|en`、`--standards general|ml`（`ml` 为 ML-first 规范）、`--hook[=static|full]`、`--git-hook[=static|full]`、`--no-git-hook`、`--ci`、`--auto-pipeline`。

目标参数：`--api`、`--miniprogram`、`--with-api`、`--frontend` / `--no-frontend`（见[目标](#目标)）。完整参数用 `openspec-pw <command> --help`。

**CI。** `init --ci` 生成的 GitHub Actions 工作流运行 Playwright，在支持 `--add-reporter` 时把各套件 JSON 报告写入 runner 临时目录，并追加紧凑的 job summary（包含用例统计、失败项与运行 artifact 链接）。项目配置中已有的 JSON reporter 保持原样（复用其输出文件；只输出到 stdout 时跳过采集）。旧版 Playwright 回退原测试命令并把报告标为 unavailable；摘要步骤不改变测试结论，也不接收 secrets。`--auto-pipeline` 追加无头 agent 工作流（由 `openspec:auto` 标签或手动触发启动），需要 `ANTHROPIC_API_KEY` secret（需要认证的应用还要 `E2E_*` 认证 secrets）。其 `gate` 与 agent `Gate` 步骤还会把裁决、检查结果与场景账本写入 PR 检查页可见的 job summary。Playwright 支持 JSON reporter 时，agent `Gate` 步骤还会传入 `--require-verified`。

**钩子与 lint。** `--hook[=static|full]` 安装 Claude Code Stop hook，在 gate 失败时阻止 agent 收尾。没有 active change 或同时存在多个时，依赖 change 的检查（`validate`、`removal`、`e2e`、`coverage`）记为 skipped，不阻断回合；`openspec` 缺失等解析失败仍会阻断。升级后重跑 `init --hook` 以带上新增检查（如 `removal`）。`--git-hook[=static|full]` 独立安装 git `pre-push` 钩子到仓库当前生效的 hooks 目录（尊重 `core.hooksPath` 与关联 worktree），复用同一档位与 `gate --hook` 语义，并用 `/dev/null` 作为 stdin 以免消费 push 的 ref 行。钩子设置 `OPENSPEC_PW_GIT_HOOK=1`，因此达到 gate deadline 时以非零退出阻断推送；Claude Stop hook 的超时保持非阻塞。已有用户钩子保留在受管块之外（包括仅含 shebang 的文件与块后追加内容）；符号链接路径、损坏的标记、非 git 目录，以及位于项目根与 git common dir 之外的 hooks 目录（如全局 `core.hooksPath`）都会被拒绝。`--no-git-hook` 或单项目 `remove` 会移除受管块并删除仅工具文件，保留用户内容；`remove --all` 不扫描 `.git/hooks`。升级后重跑 `init --git-hook` 刷新档位与检查列表。`--lint-config` 为吞错清单生成 ESLint/ruff 配置。安装的 `lint-guidelines.md` 同时覆盖 JavaScript/TypeScript、Python、Rust、Go、Java 规则；`doctor` 检测到这些项目时会给出可选提示，具体配置仍由项目维护。

**参考。** [项目站](https://openspec-playwright.pages.dev/)覆盖功能与工作流；[`docs/llms.txt`](https://github.com/wxhou/openspec-playwright/blob/main/docs/llms.txt) 是精简索引；[`CHANGELOG.md`](https://github.com/wxhou/openspec-playwright/blob/main/CHANGELOG.md) 记录行为变更。

## 认证

本节适用于 Web 脚手架；API 目标使用 `E2E_API_TOKEN` / `E2E_API_ROLES`，小程序目标使用 `wxa.setup.ts`。应用不需要登录时跳过；需要时录制一次登录状态：

```bash
export E2E_AUTH_REQUIRED=true
export E2E_AUTH_METHOD=api            # 或 ui
export E2E_USERNAME=you@example.com
export E2E_PASSWORD=secret

npx playwright test --project=setup   # 录制一次登录状态
```

之后的测试自动复用保存的会话。Windows PowerShell 用 `$env:NAME=value` 设置同名变量。角色测试从 `tests/playwright/credentials.yaml` 与 `E2E_<ROLE>_USERNAME` / `E2E_<ROLE>_PASSWORD` 读取用户。凭据与登录状态已被 gitignore；不要把密钥提交进仓库。

## 故障排查

- 先运行 `openspec-pw doctor`：检查 Node、OpenSpec、Playwright、Chrome、runner 清单、运行时依赖大版本、MCP 与应用服务器。
- seed 测试失败：启动开发服务器、设置 `BASE_URL`，或修正 `playwright.config.ts` 的 `webServer`。
- 小程序：按上文列出的依赖安装，并执行 `npx playwright install chrome`。
- 认证：重跑 `npx playwright test --project=setup`，检查 `E2E_AUTH_*`。

## 相关工具

- [cluede](https://github.com/dwisiswant0/cluede)：给 Claude Code 的无损会话记忆。它归档会话记录并通过 MCP 工具检索，让 agent 跨会话回忆之前的测试运行。可选，与本项目相互独立。

## 贡献与反馈

问题与功能建议请开 [issue](https://github.com/wxhou/openspec-playwright/issues)。欢迎 PR：提交前先跑 `npm run lint`、`npm run typecheck` 与 `npm run test:run`。

## 许可

MIT
