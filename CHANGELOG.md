# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.138] - 2026-12-31

### Changed
- 员工规范 §1 合并校验与修复计数、精准改动（要求解决根因而非临时绕过）、架构取舍及数据结构/状态建模条款；`debt:` 仅用于性能取舍，迁移允许必要自定义 SQL，原子操作可按契约捕获异常
- 员工规范在 UI 验证层补充本次变更入口清单、实际渲染截图检查与用户可观察断言要求；E2E 模板 Step 4 与探索模板同步要求逐页检查视觉异常和 Console 错误，不要求新增自动化测试；路由快照缓存仅复用路由清单，受影响 UI 仍须重新获取截图、Console 与交互证据，`explore --file` 仅作路由初查
- E2E Skill 收紧完成判定（验收项与 UI 证据不完整不得标记 Verified），按验收范围约束空状态与状态互斥断言，测试数据规则对齐 §4，修复计数统一引用 §1（初次执行不算修复），并补齐 `tasks.md`、`tmp/` 写入白名单
- Release 校验补齐模板、runner、小程序模板与 docs 独立 typecheck 及行数检查，与 CI 门禁对齐

### Fixed
- `audit` 的主 spec 需求锚点改为精确需求标题匹配，避免旧锚点因子串命中新标题（如“删除项目”匹配“管理员删除项目”）而被误判有效
- `audit`、`coverage` 与 `gate` 的需求标题解析统一过滤 HTML 注释、围栏及缩进代码块，避免注释或示例中的 `### Requirement:` / `## REMOVED Requirements` 被当作正式需求

## [0.3.137] - 2026-12-30

### Added
- `audit` 新增重复测试检查：仅同一文件内完整 `describe`+`test` 标题路径精确（区分大小写）冲突时阻断；跨文件同名、相同测试体与重复 2 行代码块仅作人工确认提示，不因代码相同误判不同角色、fixture 或 `test.use({ storageState })` 上下文；锚点审计同时读取未归档 change delta 中新增/修改/重命名的需求
- E2E 生成模板新增质量闸门：每条测试绑定单个需求锚点与可观察结果，禁止用存在性或 `status < 500` 充当唯一断言，要求 API 使用 `request`、跨文件去重、复用 helper 并清理未使用代码
- API seed 的凭据校验拒绝 401/403，支持 `E2E_AUTH_CHECK_PATH` 指向受保护接口
- 场景账本区分映射与执行：静态未执行测试参与映射并记为 `mapped-not-run`，场景测试引用支持 `not-run`，`summary.verified` 只统计 `passed` 场景
- 账本 JSON/Markdown 新增 `evidence`：命令、工具版本、git 提交与工作区状态、delta spec SHA-256、保留的 Playwright 报告/运行目录相对路径与同次 gate 结果
- `gate --require-verified` 要求所有场景均为 `passed`：任一未验证场景退出 `1`，账本不可用退出 `2`，不要求同时写账本；启用时 JSON 增加 `verification`
- `summary` 显示已验证计数并列出全部未验证场景；`report` 接受并显示账本中的 `not-run` 场景测试状态
- `summary` 在 gate JSON 含 `verification` 时显示其状态与 `verified/scenarios` 计数，非法字段标为 unavailable
- `openspec-pw summary` renders a compact Markdown summary from gate, Playwright report and scenario ledger JSON with explicit size limits and honest `unavailable` sections
- `init --ci` 生成的 E2E workflow 在支持 `--add-reporter` 时按套件采集 JSON 报告并写入 job summary 与运行链接；已有 JSON reporter 配置保持原样（复用其输出文件或跳过采集），旧版 Playwright 回退原命令，摘要步骤不改变测试结论且不携带 secrets
- auto-pipeline 的 PR `gate` 与 agent `Gate` 步骤把门禁裁决、检查结果与场景账本写入 job summary，不改变门禁退出码、权限、PR 正文或账本 artifact
- `init --git-hook[=static|full]` 在仓库生效的 hooks 目录安装受管 git `pre-push` 钩子，复用 `gate --hook` 档位并保留用户已有钩子；超时按阻断推送处理（Stop hook 保持非阻塞），`--no-git-hook` 与单项目 `remove` 移除受管块或仅工具文件并保留用户内容，拒绝符号链接、损坏标记与项目外 `core.hooksPath`
- Playwright 配置探测支持 `.mjs` 文件

### Changed
- E2E 生成模板新增重复检查修复循环：生成后运行 `openspec-pw audit --gate`，只修复同一文件内阻断的重复标题发现；跨文件同名、相同测试体与重复代码提示仅供人工确认，不得删除独立场景覆盖或断言
- E2E 模板将生成质量要求合并回既有测试原则、测试形态与幂等条款，移除独立质量闸门段落
- 项目专属技术栈、目录、验证命令与约束下沉到 `openspec/config.yaml`，`CLAUDE.md` 修正规范同步路径与生成 Skill 副本说明
- 员工规范合并 lint/typecheck 与测试验证层条款，明确截图仅作辅助、收窄数据编撰禁令以允许基于已核实契约构造隔离测试数据，并把自动回退限制为自身失败改动
- 员工规范删除注释密度偏好，压缩竞态防护门槛，并保留 OpenAPI 来源要求、基线安全例外与状态建模指引
- **BREAKING**: `coverage`、`report` 与场景账本改用无歧义的确定性映射：共享 `@tag` 必须在 change 全部场景中只出现一次，规范化标题必须在 change 内唯一；重名场景只接受唯一标签或测试 `// spec: capability#requirement` 锚点绑定身份，未绑定重名标题以 `duplicate-title` 列为未映射；重复/通用标签、关键词/子串只作 advisory，依赖重名标题或重复标签匹配的覆盖率可能下降
- `coverage --fail-under` 在缺少测试套件根目录或 change 不存在时返回退出码 `2`，`--json` 输出 `error`，不再按通过处理
- **BREAKING**: 移除 `init` / `update` 的 `--no-mcp` 空操作兼容别名与 `explore --parallel` 空操作参数；传入这些参数会按未知选项失败
- auto-pipeline 在 Playwright 支持 `--add-reporter` 时给 agent `Gate` 同时传入 `--require-verified`，reporter 不可用或 E2E 关闭时不传

### Fixed
- 员工规范把 §1 与「修复预算」的模糊引用改为具体校验与修复规则（同一失败最多修复 2 轮），同步中英文、AGENTS 镜像与文档副本
- README 与 README.zh-CN 的流程图链接指向 `docs/public/assets/workflow.svg`，修复 GitHub 上图片 404
- 账本 `evidence.command` 用 POSIX 单引号转义含空格或 shell 字符的 change 名，`$`、反引号与换行保持字面值，避免复跑命令被拆词或展开
- `report` 证据仅在同 suite、同文件且完整分段标题路径唯一匹配时采用；跨文件同标题改为 `stale`，同文件叶标题但路径不同改为 `mismatch`，多条匹配改为 `ambiguous`；账本 `evidence.specs` 按 `specs/` 全部 Markdown（含 test-plan）校验哈希与文件集合，过期账本记为 `stale`，另一份精确匹配证据仍可覆盖
- `summary` 拒绝非整数、越界或 `pass`/`fail` 计数矛盾的 gate `verification`，允许 `unavailable` 在全部场景已验证时通过校验，避免出现 `3/1 scenarios verified`
- 账本静态映射按 describe 全路径匹配，同文件兄弟用例已执行时不再抑制未运行的同叶标题用例，保留 `mapped-not-run` 与 `not-run` 引用
- 账本 spec 枚举按确定性顺序遍历；达到上限时在 `evidence.command` 标明截断，不再静默省略
- `coverage --plan` 对不存在的 change、缺失/不可读的 delta spec（含空 `specs/` 目录）或计划文件返回退出码 `2`（`--json` 输出 `error`），仅在有效 change 明确无场景时返回 `0`；HTML 注释（含跨行）与围栏代码块中的场景标题不计为覆盖，行内代码中的 `<!--` 不当作注释
- `coverage --require-mapped` 对空 `specs/` 目录或不可读 delta spec 返回退出码 `2`，不再按零场景通过
- `gate` 在运行检查前校验本次解析到的 change 存在且含可读 delta spec；不存在的 change、缺少、为空或不可读的 `specs/` 以退出码 `2` 结束，自动解析与显式传入的 change 都不再让 `--require-verified` 按 0/0 场景通过
- 场景账本按完整分段标题路径匹配静态测试与失败归因，修复标题路径分段合并导致的碰撞；同文件不同 describe 下的同名测试不再丢失 `// spec:` 锚点绑定，`test.fail` / `test.concurrent` 声明也能识别锚点

## [0.3.136] - 2026-12-16

### Changed
- E2E 流程默认只用 Playwright MCP 进行浏览器操作，仅在其未附加或无法完成步骤时降级到 Chrome DevTools MCP
- 员工规范移除「遗留与移除」规则；`removal` 检查与 `spec-retire` / `spec-keep` 标记说明保留在模板、README 与 gate 提示中

### Docs
- README 与官网 Quickstart 同步 Playwright MCP 默认 / Chrome DevTools MCP 兜底说明

## [0.3.135] - 2026-12-14

### Added
- `gate` 新增 `removal` 检查：change 的 `## REMOVED Requirements` 若仍有 live 锚定测试（或停用但无有效 `spec-retire`）则失败，`--only` / `--skip` 可显式控制
- 员工规范新增「遗留与移除」规则：内部代码直接删；公开契约保留须写明兼容窗口、owner 与 remove-by；新增兼容层须带 `debt:`、删除条件与移除测试

### Changed
- 含 REMOVED 的 change 自动在 `validate` 之后运行 `removal`；无 REMOVED 的 change 检查集合不变
- 假绿防护识别有效 `spec-retire`：带标记的新增 `test.fixme` 不再判 E2E 失败，无标记或字段不全仍失败
- `audit` 的「锚定到已删除需求」豁免有效 `spec-retire` / `spec-keep` 标记，归档后不再误报
- Stop hook 的 static/full 档位与 auto-pipeline agent 作业的静态 gate 加入 `removal`；已安装旧 hook 的项目需重跑 `init --hook` 才会带上该检查
- E2E 命令模板在 REMOVED 时删除或标记锚定测试，不再适用「ask before deleting / keep and note」的例外

### Fixed
- Stop hook 在没有 active change 或存在多个 active change 时不再以退出码 `2` 阻断回合：依赖 change 的检查记为 skipped，其余检查照常判定；非 hook 模式与工具故障仍以 `2` 结束
- hook 缓存按 change 作用域键复用，无 change 时的 pass 不会在新建 change 后继续放行

### Docs
- README、`--only` 帮助与官网规范预览同步 `removal` 检查与遗留/移除规则

## [0.3.134] - 2026-12-11

### Changed
- **BREAKING**: MCP 配置改为完全由用户管理——`init` / `update` 不再安装或写入任何 MCP 条目，`remove` 与交互式取消勾选不再删除用户 MCP 条目；`--mcp` 移除，`--no-mcp` 保留为静默兼容别名
- **BREAKING**: 移除 `--agents` 与 vendored planner agent——`init` 不再写入 `.claude/agents/`，`update` 不再刷新，`remove` 与取消勾选不再删除；旧版本写入的 agent 文件保留为用户文件
- 默认 MCP 推荐改为 browser-only `playwright`（`npx @playwright/mcp@latest`）：e2e 模板把 `playwright` 与 chrome-devtools 放在同一级别，哪个已附加就用哪个，不再编号档位；README 与 `doctor` 提示同步，且不枚举具体工具名；移除 `test_*` / `planner_*` / `generator_*` 条件流程
- `doctor` 的 MCP 检查改为只读提示：只接受 browser-only `playwright`，缺失时不再失败；移除 vendored agents 检查与 user-scope `playwright` 的 legacy 提示；检查名统一为 `playwright-mcp-<editor>`、`playwright-framework` 与 `playwright-framework-version`（`--json` 消费方需同步）
- 编辑器预选不再把用户自己的 MCP 条目当作 openspec-pw 已配置信号

### Docs
- README 与官网快速开始补充 Playwright MCP 与 Chrome DevTools MCP 的官方文档链接，并调整官网 MCP 行与 CLAUDE.md 预览的间距

## [0.3.133] - 2026-12-11

### Changed
- Playwright test-runner MCP 改为默认不安装（90+ 工具会进入每个编辑器会话）：`init` / `update` 用 `--mcp` 显式开启，已有安装保持不变，`doctor` 与 e2e 模板给出开启提示；未安装时 e2e 工作流优先使用 chrome-devtools，未配置再回退 explore/CLI；`--no-mcp` 保留为兼容别名
- 移除官网 CLAUDE.md 预览卡片下方的「快速开始 / GitHub」重复按钮组，保留首屏操作按钮和页脚链接
- 官网改为 Vite + React 19 构建：`npm run build:docs` 产出 `docs/dist`，新增 `dev:docs` 与 `typecheck:docs`，`docs/src` 纳入 ESLint
- 官网 Liquid Glass 只保留在功能层（导航、版本徽章），操作按钮与内容面板改用实色 `--surface`；hero 与工作方式区加入低频品牌色场，玻璃有可折射的内容，并支持降低透明度与增强对比偏好
- Pages 部署与 `deploy:docs` 先构建再发布 `docs/dist`；版本徽标由构建时从 `package.json` 注入，`bump-docs.js` 不再改写 HTML，发布脚本只归档 CHANGELOG

### Fixed
- `openspec-pw update` 在未初始化 openspec-pw 的项目（例如只有 `openspec/`）里只提示先运行 `openspec-pw init`，不再写入 `.gitignore` 托管块与 `lint-guidelines.md`，也不再报告 Update complete
- `openspec-pw update` 识别 `init --tools none` 生成的 seed / 最小模式 README，无编辑器产物的已初始化项目不再被误判为未初始化

### Docs
- README 增加官网本地开发、类型检查与构建命令

## [0.3.132] - 2026-12-09

### Added
- `openspec-pw report [change]` 生成只读的 spec → scenario → test 追溯矩阵：省略 change 时列出并选择；复用确定性映射规则，状态与证据只来自显式传入的 ledger/Playwright 报告，支持 JSON、项目内输出路径与 `--force` 覆盖
- `lint-guidelines.md` 的五语言规则补齐 Rust、Go、Java，并让 `doctor` 按构建文件或源码信号为 JavaScript/TypeScript、Python、Rust、Go、Java 给出可选提示；`--lint-config` 仍只生成 ESLint/ruff 配置

## [0.3.131] - 2026-12-08

### Changed
- `init` 的编辑器多选改为单列并按显示名 A–Z 排序，不再分成 Configured / Detected / Other；已配置项仍预勾选，探测提示行同样改用显示名并按 A–Z 排序
- Web 目标（含 Web + API）的 `init` Next steps 在安装浏览器后新增 seed 冒烟测试：先启动开发服务器，再运行 `npx playwright test tests/playwright/seed.spec.ts`，后续步骤编号顺延；API 与小程序目标不变

### Docs
- 官网新增产品建议页 `/suggestions.html`，首屏与导航加入入口：页面用 Giscus 嵌入 GitHub Discussions 评论区，评论需要 GitHub 账号；未配置时显示提示并保留 Discussions 链接，语言与浅色/深色主题跟随页面
- 官网快速开始终端新增复制按钮：一次复制全部 shell 安装命令（按页面顺序，不含 `$` 提示与 `/openspec-e2e` 编辑器命令），动画未播完时也能复制完整命令，成功/失败提示跟随中英文切换
- 官网首页与产品建议页的语言切换按钮补齐无障碍状态：按钮带可读名称和 `aria-pressed`，切换语言时与高亮同步更新，读屏能播报当前选中语言
- 官网快速开始复制按钮在切换语言时立即复位：不再让旧的成功/失败提示在新语言里残留，已排队的旧定时器也不会覆盖复位状态

## [0.3.130] - 2026-12-06

### Added
- `openspec-pw mini-dev [project]` starts the mini-program dev server for page exploration from the project's own runner copy: it prints the URL, `--path <page>` adds `?path=`, `--open` launches the browser, and `--port`, `--host`, `--baselib`, `--setup` / `--no-setup`, `--no-watch`, `--forward-console`, `--webview-window` pass through; a runner copy without `dev.cjs` or missing runtime dependencies exits non-zero with the fix command, and Ctrl+C closes the server
- 小程序 fixture 新增 `miniProgram.host`，`BasePage` 增加 `host`、`expectToast()`、`tapTabBar()`：tabBar、toast、modal、picker 等宿主 UI 不再需要改选择器或改用 API 绕过；在非 tabBar 页调用 `tapTabBar()` 立即报错，不再等到超时；`app-knowledge.md` 与 E2E 命令模板同步说明页面 iframe 与宿主页的边界
- 小程序 fixture 新增 `miniProgram.webViewFrame()`，`BasePage` 同步暴露：默认 iframe 模式可直接定位 `<web-view>` 里的 H5，不需要依赖内部选择器；窗口模式下调用立即报错并指向 `webView()`；模板补充 H5 两种模式、`webView.rewriteUrl` 示例与 X-Frame-Options/CSP、跨站 Cookie 限制
- `coverage --require-mapped` requires every delta-spec scenario to have a deterministic test mapping: a shared `@tag` or an identical normalized test title; keyword and substring near-misses stay advisory and never pass
- `gate --require-mapped` runs that check through the coverage gate without needing `--coverage-min`, and is rejected without the coverage check, with `--plan`, or with `--hook`
- `gate --repeat` attributes failing E2E tests with readable errors to a suspected cause (`timing`, `network`, `environment`, `test-data`, `product`, `test-code`, `unknown`) with one evidence line and a fix hint; `--json` adds optional `cause` / `evidence` and `failureCauses[]` entries carrying the advice and a recovered flag, without changing the verdict
- `gate --ledger <path>` writes a per-run scenario ledger (`<path>.json` + `.md`): scenario-to-test mapping, per-test status, attempts, duration and suspected cause; it requires the e2e check and Playwright ≥ 1.63, never changes the verdict, and marks the ledger `unavailable` rather than inventing results when a report cannot be read
- The generated auto-pipeline writes the scenario ledger when E2E is enabled and the installed Playwright supports `--add-reporter`: the PR body gains a per-scenario section and the JSON/Markdown upload as a separate `openspec-ledger-<run_id>` artifact, while older Playwright installs log a warning and keep the existing gate

### Changed
- `templates/e2e-command.md` 的探索步骤改用 `openspec-pw mini-dev`，不再引用未随包分发的 `npx wxa-runner dev`；`tests/playwright/README.md` 与两份 README 同步命令说明
- 小程序 runner 源码并入仓库（`src/miniprogram-runner/`），构建产物随脚手架复制到 `tests/playwright/runner/`：`init` / `update` 按复制清单刷新未改文件、保留用户改动，`doctor` 校验清单一致性，`remove` 只删仍一致的文件
- 小程序脚手架不再依赖 `@open-wxa/wxa-runner-*` npm 包，下一步提示与 `tests/playwright/README.md` 改为列出 `chokidar@^3`、`express@^4`（Express 5 不兼容）、`esbuild`、`less`、`sass`、`ws` 等运行时依赖；基础库与 `miniprogram-compiler` 仍来自 npm，无开发者工具时需一并安装
- 撤销小程序目标的弃用标记：`--miniprogram` 帮助、交互菜单与 `init` 写入前的警告不再提示 deprecated
- `doctor` 增加 `express@^4` / `chokidar@^3` / `ws@^8` 大版本与 `esbuild` 安装检查：装了不兼容的主版本或缺少加载期依赖时直接报出并给出固定版本的安装命令，不再等到跑测试才失败
- **BREAKING**：`mini-dev --host` 改为必须带值，监听所有网卡请写 `--host 0.0.0.0`；裸 `--host` 被当作缺少值报错
- `mini-dev` 的运行信息与参数错误改为英文，与 CLI 其余命令一致

### Fixed
- `gate --ledger` keeps Playwright failure artifacts: a ledger-only run no longer redirects traces and screenshots into the temporary report directory that it then deletes
- The ledger no longer merges static tags across same-named tests in different describes, and keys failure attribution by project plus full title path, omitting a cause when the tests cannot be told apart
- Ledger Markdown collapses newlines in table cells so a multi-line title cannot break the table
- Tags keep hyphens and CJK characters (`@auth-fail`, `@登录失败`) instead of collapsing to a shared `@auth` prefix, and scenario tags no longer leak from the next requirement's prose
- `gate --repeat` stays red when a rerun skips a first-run failure instead of counting the skip as covered evidence; the scenario ledger likewise keeps that test `failed`
- `init` / `update` 同步 runner 时对每个文件校验目标仍在项目内，不再经过项目外的符号链接写入或删除
- `doctor` 区分 runner 副本的「缺失」「旧版本遗留」「本地修改」；本地修改不再建议执行无法生效的 `update`
- `doctor` 在 runner 复制清单缺失或不可解析时返回非零，不再把无法判定归属的副本报成正常
- `doctor` 对更高版本 CLI 写入的 runner 副本提示升级当前 CLI，不再建议不会生效的 `update`
- `init` / `update` 在复制清单缺失时只登记与内置产物一致的文件，避免把旧内容误登记为新版本
- 旧版本 CLI 不再覆盖更高版本写入的 runner 副本；版本无法按 `x.y.z` 比较时同样保持副本不动，避免多机/CI 混用时的静默降级
- `init` / `update` 报告仍 import 旧 `@open-wxa/wxa-runner-*` 的生成文件，并按各文件所在目录给出 runner 的相对替换路径
- runner 副本随构建带上上游 `LICENSE` 与 `SOURCE.md`（MIT 声明随产物分发）；runner 文件与清单改为临时文件 + rename 写入
- 小程序模板的 `BasePage.fill()` / `fillAndVerify()` 定位 `<wx-input>` / `<wx-textarea>` 内部的原生输入元素，填充表单字段不再报 “not an input”
- 小程序 runner 在没有转场时立即发 `routeDone` 并让导航等待它；页面打开或跳转后第一次点击输入框不再被基础库的 `routeDone` blur 吞掉
- 小程序 runner 只在真正播放转场时延迟 `routeDone`：开启 `pageTransition` 但系统要求减少动画、页面不可见或非动画导航时不再等待 300ms
- 模板 `BasePage.fillAndVerify()` 恢复 blur，依赖 `bindblur` 的校验/提交逻辑照常执行
- `mini-dev` 在 `tests/playwright` 位于 npm 根（Taro/uni-app 产物目录）时也能找到 runner；`--open` 缺少浏览器 opener 时只提示、不再使命令崩溃；Windows 上带 `&` 的页面地址保持完整
- `mini-dev --path` 指向不在 `app.json` pages 的页面时立即报错并列出可用页面，不再静默打开首页
- runner 副本缺少 `runtime/host.js` 时提示 `openspec-pw update` 重新同步，不再让用户在生成项目里执行 `npm run build`
- `mini-dev` 在服务器关闭尚未完成时再次收到 SIGINT/SIGTERM 立即以 130 退出，不再等待关闭
- `mini-dev` 给 IPv6 字面量的地址加方括号，`--host ::1` 打印的 URL 可直接打开
- `remove` 对缺少 `COPY-MANIFEST` 的 runner 副本说明无法判定归属，不再误报「没有可删除文件」
- runner 副本的版本比较按 semver 处理预发布标识：`0.3.130-beta.2` 高于 `0.3.130-beta.1`，同号正式版高于预发布版

### Docs
- README（中英）补充流水线示意图、选型对比表、CI 徽章与贡献/反馈入口，回答「与直接用 Playwright 有何不同」
- README（中英）精简为使用指南：安装、快速开始、编辑器支持表、目标、命令、认证与故障排查，并指向项目站 / `--help` / `docs/llms.txt` 作为完整参考；架构与内部机制说明不再随包分发

### Internal
- `check:lines` 跳过带 `COPY-MANIFEST` 的 runner 副本，生成项目里的宿主运行时不再触发行数上限
- `typecheck:runner` 的 include 加入 `cli/`，探索服务器入口同样经过类型检查
- runner 的运行时依赖（`chokidar@^3`、`express@^4`、`esbuild`、`less`、`sass`、`ws`）加入 devDependencies，供本地类型检查与构建使用
- CI 增加 `typecheck:runner`、`typecheck:templates:miniprogram` 与 `scripts/verify-runner-install.mjs`

## [0.3.129] - 2026-12-05

### Changed
- 小程序目标标记为弃用：`init` 在写入前警告上游已应腾讯公司要求下线，交互菜单与 `--miniprogram` 帮助标注 deprecated，文档移除失效链接；存量项目的生成、`update`、`remove`、`gate` 行为不变

### Fixed
- `audit` 在 sitemap 不可达时清理探测定时器，不再在检查完成后额外挂起 30 秒
- `coverage` 完整提取场景描述中的路由，`/api/health` 不再被截成 `/health`，深层路径不再被段数上限丢弃
- Web + API companion 生成的标准 workflow 中，API 步骤作为一个连续块插入，不再在每行之间产生空行
- companion `playwright.api.config.ts` 改用配置目录相对路径，项目模块类型变化或从其他 cwd 运行 `--config` 时不再加载失败
- `update` 仅当 API-only 配置仍是另一模块类型的已知渲染时按当前类型重建，用户修改过的配置保持不变
- `add api` 不再无条件提示添加 API CI 步骤；`printWorkflowMigrationHint` 只在现有 workflow 缺少该步骤时输出
- `update` / `doctor` 在没有编辑器的项目里把员工规范提示指向 `openspec-pw init --tools <id>`，不再指向无效的普通 init
- 受管 `.gitignore` 增量输出只报新增与裁剪，不再出现 `(-1)` 或 `(+0 paths)`

## [0.3.128] - 2026-12-03

### Added
- `init --api --auto-pipeline` 生成 API 变体自动流水线：两个作业跳过浏览器安装，`E2E_SERVER_COMMAND` 在 agent 作业级、`BASE_URL`/`E2E_API_TOKEN` 在 E2E 步骤级，无锁文件时用 `npm install`
- API 目标支持 `E2E_API_ROLES` 多角色鉴权：每个角色可用 token 或用户名/密码登录，多角色测试各自使用独立请求上下文
- `openspec-pw add api` 与 `init --with-api` 为 Web 项目追加零浏览器 API companion 套件（`tests/api/` + `playwright.api.config.ts`），只读 `E2E_API_BASE_URL` / `E2E_API_SERVER_COMMAND` / `E2E_API_PORT`，不改 Web 配置与测试

### Changed
- `gate` / `coverage` / `audit` / `flake` 同时处理 Web 与 API 套件：`gate` 在两个 change 目录都存在时先跑 API，`coverage` 按并集匹配并输出分层统计，`audit` / `flake` 扫描两个根目录且不对 API 测试要求 UI 资源
- `update` / `doctor` / `remove` 识别 companion：`update` 回填缺失配置并对漂移告警，`doctor` 报告两个 origin（API 未设置仅为信息项），`remove` 保留 `tests/api/**` 与配置
- CI 与自动流水线生成 companion 变体：标准 workflow 在浏览器安装前插入隔离 env 的 API 步骤，自动流水线在 agent 作业级加 `E2E_API_SERVER_COMMAND`、E2E 步骤加 API env，静态 gate 作业保持无凭据

### Fixed
- API-only 目标在 CI 下保留 `E2E_AUTH_API` + `E2E_USERNAME` / `E2E_PASSWORD` 登录；该回退只在 companion 渲染的客户端于 CI 中禁用（`login()` 同样受控）
- 已有 companion 的项目运行 `init --ci` / `init --auto-pipeline` 时按磁盘形态生成 API CI 变体
- `gate --hook` 在项目形态无效时仍遵守 `stop_hook_active`；e2e 两套件之间检查 deadline，避免超出 hook 超时
- `flake` 的超时提升发现项在多套件项目中保留 `api:` / `web:` 前缀
- `gate --repeat` 的逐套件 flake 目录创建失败转为 `error` 检查，不再抛异常

### Docs
- README 修正 companion CI 的生成指引（`add api` 打印待粘贴步骤）、`--api` 冲突清单与 CI 鉴权说明
- api-suite spec 补齐 `E2E_API_PORT`；auto-pipeline 迁移提示要求 Generate E2E tests 与 Gate 两个步骤
- 员工规范精简：合并重复的检索与测试条款，压缩注释纪律、验收与 DO NOT 措辞，中英版、站点嵌入与同步测试锚点一并更新

### Internal
- 删除未使用的 companion README 检查导出

## [0.3.127] - 2026-12-01

### Added
- Web 项目生成 `tests/playwright/test-data.ts`：唯一值生成与按用例逆序清理，供生成的 E2E 测试隔离测试数据
- `init --api` 生成零浏览器 API 目标：`api-client.ts` 请求封装与目标标记、request seed、API 配置与 README，复用 `test-data.ts`
- `init` 首次运行增加交互式目标菜单（Web / API / 小程序 / 通用（仅规范））：默认沿用现有检测（含小程序优先），非 TTY、显式目标旗标或已有脚手架时跳过，不可用选项禁用并说明原因

### Changed
- `init` Summary 的模式依据对菜单选择显示 `selected`，不再复述被覆盖的检测信号
- `update` 为已有 Web 项目补写缺失的 `test-data.ts`；`data` fixture 依赖 `request`，清理动作在用例结束后仍可调用 API，`E2E_RUN_ID` 在 fixture 初始化时校验
- API 目标在 `doctor` 中豁免 Chromium、Playwright MCP、编辑器与 agents 检查；CI 跳过浏览器安装并传递 `E2E_API_TOKEN`
- `update` 按目标跳过 API 项目的 UI 资产、MCP 与 agents 同步；`remove` 保留 API 配置、客户端与测试，仅删除工具生成的 README
- `audit` 不再要求 API 目标的 `auth.setup.ts`；`coverage` 识别客户端发出的 `request` 路由
- `/opsx:e2e` 增加 API 覆盖段：OpenAPI/路由发现、request 探索与生成、token/cookie 鉴权、状态码诊断，不含选择器与截图证据
- API 目标改为栈中立：`E2E_SERVER_COMMAND` 可启动任意后端，未设置时回退项目根 `package.json` 的 `start`/`serve`/`dev`；仓库无 `package.json` 时生成最小清单（`@playwright/test` + `test:api`），已有清单不修改
- API CI 的 `BASE_URL` 只取 secret（未配置即空，允许 `webServer` 启动本地服务），新增 job 级 `E2E_SERVER_COMMAND` 仓库变量；无 lockfile 时改用 `npm install` 并去掉 npm 缓存
- API 目标的 `doctor` 按与生成配置相同的启动矩阵报告 App Server，不再读取前端 dev 脚本或 Vite 端口

### Fixed
- 站点的语言与规范切换在选中右侧选项时，选中框左侧的强调色边框不再缺失
- API 项目重跑 `init --no-frontend` 时遵循 minimal 模式，不再被 API 目标强制为 frontend
- API 项目配合 `--auto-pipeline` 时在写入前报错，不再生成带浏览器安装、Gate 步骤缺失 token 的工作流
- API 模板在设置 `BASE_URL` 时不再启动本地 `webServer`，远程 API 不会等待本地服务超时
- `coverage` 不再把 `test.skip` / `test.fixme` 的用例体、注释里的请求或测试文件末尾的模块级调用算作已覆盖路由
- API 配置按 `start → serve → dev` 选择启动脚本，并把 `PORT` 传给 `webServer`，避免等待地址与监听端口不一致
- 空白的 `BASE_URL`/`PORT`/`E2E_SERVER_COMMAND` 按未设置处理，CI 中未配置的 secret 不再产生空 `baseURL`
- `remove` 在 lockfile 增加或删除后仍能识别工具生成的 API workflow
- `coverage` 的路由报告不再计入行尾/块注释或 `test.describe.skip` / `test.describe.fixme` 中的请求，修正单行测试标题截断与跨行请求路径识别；`--fail-under` 仍按场景匹配率计算
- `coverage` 识别正则字面量、带嵌套参数的请求调用、`test.fail` / `test.concurrent` 与裸 `fetch`，标签只从标题和 test options 读取
- `init --api` 的 Next steps 在已有清单缺少 `test:api` 时推荐 `npx playwright test`，并提示启动命令必须监听 `PORT`
- 工具自身 `package.json` 读不到 `@playwright/test` 范围时 `init --api` 明确报错，不再写出缺少依赖的最小清单
- 生成的 API 配置在项目 `package.json` 无法解析时按「无脚本」处理，`BASE_URL` / `E2E_SERVER_COMMAND` 模式不受影响
- API CI 的 `BASE_URL` 只注入 `doctor` 与测试步骤，`E2E_SERVER_COMMAND` 在 job 级，两个步骤仍得出同一启动方式，secret 不进入安装脚本可读的环境
- API 目标改为识别 `api-client.ts` 中的 `openspec-pw:target=api` 标记，旧脚手架回退到 API-only 配置签名；Web 项目里同名的客户端文件不再误判为 API，`/opsx:e2e` 使用同一判据
- 生成的 API 配置按自身目录解析测试与输出目录（CJS 用 `__dirname`、ESM 用 `import.meta.url`），`--config` 在任意 cwd 下有效；npm 启动脚本从配置目录向上找带 `start`/`serve`/`dev` 的清单并在其目录运行，`E2E_SERVER_COMMAND` 仍在配置目录运行；`doctor` 使用同一查找规则
- API 工作流不再为 `E2E_AUTH_API` 填 `/api/auth/login` 默认值，未配置时按未鉴权运行；已存在的 workflow 保持原样不被覆盖
- `update` 能正确读取 API README 模板并在内容漂移时警告，此前模板路径缺少 `templates/` 导致警告不触发
- `coverage` 识别 `as`/`satisfies` 后缀、嵌套泛型与链式/工厂式 HTTP 调用，忽略非 HTTP 客户端接收者，拒绝插值/拼接路径、字符串内的伪调用以及同行 `describe.skip` 之后的用例，参数化测试标题不再丢失用例
- smoke 打包的暂存目录在复制失败时也会清理，不再残留临时目录

## [0.3.126] - 2026-11-28

### Added
- 员工规范新增 ML 版（`--standards ml`）：以评测完整性、数据边界、训练预算、可复现台账、制品源与结果汇报为主体；`init` 在 TTY 下询问一次版本，默认沿用已安装版本
- ML 版补齐社区模板的工程纪律：实验隔离与统一入口、保留/淘汰判据、停滞先读文献、重跑与恢复验证、探索性/结论性标注、数据与产物入库边界、评测包装器不可改、sweep 与日志格式
- `update --standards general|ml` 切换已安装规范块；`doctor` 按已安装版本比对漂移

### Changed
- `init` 的 `.gitignore` 分组改为 AI 编码助手 / 测试产物与凭据 / MCP 配置 / 其他工具与运行时文件，聚焦组行时显示该组全部路径，无需进入逐项列表
- 通用版规范收敛为 §0–§7，§8 大文件与外部制品源移入 ML 版
- ML 版补目标/指标映射、超参搜索空间与模型/数据卡，测试增加中英结构一致性校验
- ML 版吸收通用工程纪律：资源边界、lint/typecheck gate、依赖选型与抢注核查、单测纪律、变更授权、缺数据四选一、工具使用底线
- ML 版补制品加载信任边界（safetensors / `trust_remote_code`）、重复失败停止预算与红测分类
- ML 版 §6 更名为「外部制品与加载信任」，补外部请求超时/有限重试与红测重跑确认；§5 按训练 / 质量 / 测试分组

### Fixed
- ML 版数据划分按形态三分支（时序/实体分组/哈希），消除时序数据按样本哈希切分造成的时间泄漏
- 规范块局部被改后仍按 ML 版识别（多个锚点判定），避免下一次 `update` 静默降级为通用版
- `update` 找不到已装版本的文件时提示 `--standards`，且失败退出时不再打印「Update complete」
- `init --tools none --standards` 不再声称已安装规范；取消版本选择改为在写入前中止

### Docs
- README（中英）补 `--standards` 说明；站点预览增加通用 / ML 切换

## [0.3.125] - 2026-11-26

### Added
- 探索产物新增 `Browser tools:` 行，报告新增 `Tool: <server> (rung <n>)` 行
- `.gitignore` 选择改为四组开关，取消整组即提交整组，自定义入口继承分组状态
- `init` 编辑器选择按 Configured / Detected / Other 分段；`remove --all` 在 TTY 下就地确认
- `init` 的 Ctrl+C 按取消处理：打印提示、停止后续写入、退出码 0

### Changed
- 修复循环先读 `test-results/**/error-context.md`，进浏览器只用于产物没有记录的形态
- 路由段按阶段分档，`openspec-pw explore` 回到无 Playwright MCP 时的探索路径
- `update` 复用已安装包，全局已是 latest 时跳过安装，内容取自包内 `templates/`、`standards/`
- `update` 只在全局安装为已发布最新副本时代表包内容；registry 不可达时不再声称已更新
- `update` 不再带 `--prefer-online`
- `init` / `update` 输出精简为错误、实际写入结果、Summary 与 Next steps

### Fixed
- 受管 `.gitignore` 块剔除被目录覆盖的冗余旧条目
- 受管目录内的 skip 不再被整目录忽略覆盖
- `init` 取消路径不再谎报 `.gitignore` 已应用；写入失败时提示凭据未被忽略
- 取消 `.gitignore` 提示时仍写入默认受管块，凭据文件不失去忽略保护
- 编辑器多选仅在 stdin 为 TTY 时出现，`remove --all` 确认时 Ctrl+C 按拒绝处理
- e2e 一次性脚本只属「完全没有浏览器工具」档，小程序保留自己的例外
- 探索文件头改为 `BASE_URL:` / `Browser tools:` 在前，Step 4.2 补 web 限定
- 报告 `Base URL` 限定 web 目标；换档时 `Tool:` 列出全部 server 与最低档
- 子代理委派提示补 `--loop`，并注明须在 `openspec-pw init` 之前执行，官方 healer 仍禁用
- Session state 段补回「换服务不能保鲜」，与降档规则各司其职

### Docs
- 规范 §6 验收判据分档：权限验证限定 E2E/集成，无断言检验改为「破坏分支或改反返回值」，⚪ 档位启用
- README 标注分组开关数与嵌套 opt-out 行为
- README 编辑器表合并为一张，删去与 CLI 章节重复的架构叙述
- README 不再称 `remove --all` 为「默认 dry run」
- README 双语：`init-agents` 警告补上 `--loop`

### Internal
- 更新日志改为 Added / Changed / Fixed / Docs / Internal 分类，去掉逐条文件清单
- 删除过期 JSDoc 与重复提示；`isGlobalInstall` 用例补 Windows 分支
- `init` 的编辑器多选提示移入 `init-editor-prompt.ts`，`init.ts` 回到 1500 行内
- 三个测试文件不再依赖本机 OpenSpec 主版本
- e2e 模板收敛重复指令，353 → 348 行

## [0.3.124] - 2026-11-24

### Changed
- 生成的 seed / credentials / playwright.config 不再写死 1.x 命令名，包描述与站点统一为 2.x
- 安装提示统一为 `npm install -g @fission-ai/openspec@latest`；已装 1.x 时仍提示 `@1`

### Fixed
- `update` 原位改写生成物里的旧命令名，保留用户改动、幂等，无残留时不写入

## [0.3.123] - 2026-11-24

### Added
- 版本闸门接受 OpenSpec 1.x 与 2.x，并给出对应安装提示
- 2.x 下 e2e 产物改名 `openspec-e2e`；从 1.x 升级时按内容自动迁移未改动的旧 `opsx-e2e`
- 自主流水线改为运行时探测工作流面，自动 PR 不提交 `.agents/skills/openspec-*`
- 新增 `init --rule-files/--no-rule-files`，退出记录写在受管块 skip 行

### Changed
- 新模板安装 `@2`，已生成的旧流水线保持 `@1` 仍可运行
- 移除 pre-0.3.74 的 legacy skill 兼容

### Fixed
- 规则副本刷新后不再留下标题空壳
- 共享产物配置归属：Codex 正确预选，共享 `.mcp.json` 不再误标四家编辑器已配置
- `opencode.jsonc` 纳入受管 gitignore

### Docs
- 编辑器清单补齐中文入口（Claude Code / Gemini CLI / Qwen Code / GitHub Copilot / Trae / Codex）

### Internal
- `init.ts` 拆分受管 gitignore 与规则副本逻辑，1547 → 1421 行

## [0.3.122] - 2026-11-19

### Added
- 新增七个编辑器适配器：Gemini CLI、Qwen Code、GitHub Copilot、Roo Code、Trae、Codex、Kimi Code

### Docs
- 规范中三处与 §0 重复的措辞精简，条数与语义不变
- 经验沉淀改指项目的 `openspec/config.yaml` `context`

## [0.3.121] - 2026-11-18

### Changed
- 规范语言默认跟随系统语言，`update` 自更新后保留 `--lang`；旧版无锚点中文块按旧标题兜底识别

## [0.3.120] - 2026-11-18

### Added
- 新增小程序目标：检测强/弱信号并支持 `--miniprogram` 强制，脚手架改用官方 `wxa-runner` fixture
- 新增 `install --claude`：只包装官方安装器，默认打印命令，`--run` 才执行
- `init` / `update` 支持 `--lang zh|en`，新增英文 SSOT；`doctor` 按已装块语言比对
- 规范新增 §0「核实与求助」：不确定的事实先核实再作答，无法确认就问用户
- 规范新增 §8 大文件与外部制品源：≥1GB 按可信源顺序选源并校验哈希

### Changed
- 安装命令钉 `@1`；检出 2.x、缺 CLI 或版本不可读时 `doctor` 退出 1、`init` 中止
- 规范压缩到 190 行上限内，新增测试锁住长度
- 规范 SSOT 移到 `standards/`，运行时读取、打包与同步脚本随之更新
- 临时文件改为 `tmp/<日期>/` 分目录，文件名只需时间
- Playwright 升到 1.65.1，`engines.node` 提到 `>=22`

### Fixed
- 小程序目标解析与清理边界：uni-app 跟随构建脚本、原生读取 `miniprogramRoot`，迁移护栏覆盖反向切换
- 小程序目标判定与归属边界：既有 Web 脚手架保持 Web，`update` 不再覆盖用户改过的 `wxa-test.ts`
- 按 workspace 成员解析小程序产物、构建命令与页面清单
- 工作流归属：构建脚本增删改名后仍识别自己的工作流
- 按 Taro `outputRoot` 解析产物；Taro 3.6 在浏览器运行器不可用时要求停止而非关闭检查
- `remove` / `init` 摘要与 `doctor` 不再打印 codegraph 安装提示

### Docs
- 小程序模板说明编译框架会重命名 data 键，改为先读 `pageData()` 再断言稳定键

## [0.3.119] - 2026-11-15
- **fix(e2e): 修正认证检查与升级提示**. API/UI 的 `E2E_AUTH_CHECK_PATH` 检查禁用重定向，UI setup 也执行该检查；README 补旧 `auth.setup.ts`/workflow 的升级提示；skill 选择器表与 `docs/llms.txt` 的 explore 描述对齐。
  - `templates/auth.setup.ts`、`templates/e2e-command.md`、`docs/llms.txt`、`README.md`、`README.zh-CN.md`、`tests/init.test.ts`、`CHANGELOG.md`
- **fix(e2e): 修复 credentials 同步与 auto-pipeline 预检**. credentials 的 users 块按原文保留，避免 `$` 展开和 YAML 重排导致的数据丢失；label 事件恢复 E2E 阶段，预检安装并断言 `/opsx:e2e`；explore 忽略模板占位 BASE_URL。
  - `src/commands/update.ts`、`src/commands/explore.ts`、`templates/auto-pipeline.yml`、`templates/e2e-command.md`、`tests/update.test.ts`、`tests/auto-pipeline.test.ts`、`tests/commands/explore.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(e2e): 对齐自动流水线与 skill 的测试计划路径**. `--auto` 的 plan gate 改读 `openspec/changes/<name>/specs/playwright/test-plan.md`，并加契约测试，防止两处路径再次漂移。已有 `openspec-auto.yml` 不会被覆盖；请手动改路径并补 E2E 认证环境变量，或删除该文件后重跑 `init --auto-pipeline`。
  - `templates/auto-pipeline.yml`、`tests/auto-pipeline.test.ts`、`CHANGELOG.md`
- **fix(explore): 支持指定 app-exploration.md，并停止宣称并行**. `explore --file <path>` 让 change 模式使用自身探索文件；`--parallel` 保留兼容但 help 注明串行。
  - `src/commands/explore.ts`、`src/index.ts`、`tests/commands/explore.test.ts`、`CHANGELOG.md`
- **docs(e2e): 闭合无头与认证缺口**. `--auto` 对变更名歧义或缺测试数据直接 abort、删除测试保留并记录；plan 按 scenario 标题生成；Step 7 补 `E2E_AUTH_REQUIRED`、多用户环境变量与无凭据分支；tasks.md 在 skipped 时不再标 verified；4xx 按测试输入与 5xx 分开归类。
  - `templates/e2e-command.md`、`templates/credentials.yaml`、`templates/auth.setup.ts`、`templates/test-plan.md`、`templates/playwright.config.ts`、`templates/github-workflow.yml`、`templates/auto-pipeline.yml`、`README.md`、`README.zh-CN.md`、`tests/e2e-template-auto.test.ts`、`CHANGELOG.md`
- **docs(e2e): skill 按官方规范瘦身**. 正文从约 7.5k 降到约 5.8k tokens：删除重复块、Mode split 摘要与 Guardrails/Graceful 表，合并 Healer 步骤，补 MCP 全限定名与 Done when、修正 Step 2 认证措辞。
  - `templates/e2e-command.md`、`tests/e2e-template-auto.test.ts`、`CHANGELOG.md`
- **fix(e2e): 补 CI 认证变量并保留失败 trace**. workflow 传入 `E2E_AUTH_*` 仓库变量；config 与 Step 8 的 trace 改为 `retain-on-failure`。
  - `templates/github-workflow.yml`、`templates/playwright.config.ts`、`templates/e2e-command.md`、`CHANGELOG.md`
- **docs(e2e): 拆分 Healer 环境类失败并约束 strict locator**. 配置/不可达不再记 App Bug；歧义 locator 不得用 `.first()` 掩盖。
  - `templates/e2e-command.md`、`CHANGELOG.md`
- **fix(e2e): 避免 UI 登录断言泄露密码**. 去掉密码值断言，登录成功改用路径锚定的正向 URL 校验。
  - `templates/auth.setup.ts`、`CHANGELOG.md`
- **docs(e2e): 探索范围改为需求驱动**. Step 4 先探索 change 涉及的路由，仅在流程引出时扩展；all 模式仍覆盖全量路由。
  - `templates/e2e-command.md`、`CHANGELOG.md`
- **fix(e2e): 统一认证配置与选择器优先级**. `auth.setup.ts` 读取 `E2E_AUTH_API`，API 登录校验 cookie 并按可选 `E2E_AUTH_CHECK_PATH` 验证会话；选择器优先级统一为 role-first；Healer 不得用最接近元素替代消失目标；测试数据要求唯一值、逆序清理、UI 非被测行为时走 API；多用户从 `credentials.yaml` 读取用户。
  - `templates/auth.setup.ts`、`templates/credentials.yaml`、`templates/e2e-command.md`、`templates/app-knowledge.md`、`templates/app-exploration.md`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(update): 停止同步已废弃的 credentials.yaml `api` 字段**. update 只保留 users 配置。
  - `src/commands/update.ts`、`tests/update.test.ts`、`CHANGELOG.md`
- **docs(standards): 明确自动审查与自动修复边界**. 审查条与 verify 后 CRITICAL 修复标记为自动；WARNING/SUGGESTION 注明不自行修改。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(e2e): 补密钥处理与 healer 证据判据**. Testing Principles 增加 Secrets；Phase 1 先读 trace / 截图 / console，并给出三条诊断信号。
  - `templates/e2e-command.md`、`CHANGELOG.md`
- **docs(readme): 精简中英文 README**. 删除过时与重复内容，修正步数与检查项。
  - `README.md`、`README.zh-CN.md`
- **chore(repo): 缩小仓库跟踪范围**. `dist/` 改由 `prepare` 生成；本机 `config/mcporter.json` 与生成的 `tests/README.md` 加入 `.gitignore`；删除未引用的 `templates/e2e-test.ts`。
  - `.gitignore`、`package.json`、`config/mcporter.json`（取消跟踪）、`tests/README.md`（取消跟踪）、`dist/`（取消跟踪）、`templates/e2e-test.ts`（删除）、`tests/smoke.test.ts`、`CHANGELOG.md`

## [0.3.118] - 2026-11-14
- **feat(e2e): 按「引导而非限制」精简 e2e 模板**. 对齐 agentic-test 五条实践：补充测试数据自足、测试形状与失败证据（trace/截图、报告项），以及「动作不等于结果」「下载/邮件校验产物本身」「下一阶段就绪信号优先、值用 `expect.poll`」；合并会话状态、等待策略与选择器修复的重复说明；删除与其他条款重复的 healer 护栏句及两条通用护栏行。配套模板同步：config 默认采集失败截图、test-plan 增加 Data 字段、CI 上传测试产物目录、修正报告生成措辞；删除未接线的 `templates/report.md`。
  - `templates/e2e-command.md`、`templates/playwright.config.ts`、`templates/test-plan.md`、`templates/github-workflow.yml`、`templates/report.md`（删除）、`CHANGELOG.md`

## [0.3.117] - 2026-11-14
- **docs(standards): §3 结构移动，选型规则归位 §1**. 「新功能先跑通最小端到端」「架构决策不留临时方案」合并移入 §1 选型与设计；「本节优先于 skill 收尾建议」并入 §3 开头并压缩为一句；删除竞态防护条中已失效的 §3 指针。ZH/EN 副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
- **docs(standards): 自动链改为提案后自动审查**. 删除「唯一触发 / 仅确认范围不触发」；用户确认范围后自动 apply，收尾同一回合 verify；重复的门禁与测试提醒回落到 §3、§6 原有条款；ZH/EN 副本与锚点同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.116] - 2026-11-13
- **docs(standards): 修复预算上移 §0，自动链重排**. 全局条统一「同一失败最多修复 2 轮、不同失败分别计、连续 3 轮失败项未减少即停」；§1 lint 条与 §3 删除重复轮次与指针，任务验证条保留 2 轮口径，e2e 预算留给模板；自动链拆为触发/收尾/范围/停止/测试五条；ZH/EN 副本与锚点同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): 精简「默认上抛」条款，机制细节移入 lint 清单**. 条款只保留策略（默认上抛、两类合法出口、兜底判定）；降级、无类型 catch、Promise、try 边界移入 `templates/lint-guidelines.md` 的新章节，清单校验和更新；ZH/EN 文档副本与 docs-sync 锚点同步。同时删除 6 处 pylint 默认状态重复、4 处 presence-only 重复与过期校验说明。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`templates/lint-guidelines.md`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(remove/gate): 评审收敛修复**. `remove`：init 取消勾选不再删掉被 wrapper 符号链接指向的 AGENTS.md；`--all` 发现补上遗留 skill 目录与工具拥有的 vendored agents；ruff/eslint/checklist 读取失败不再被吞成「未找到」，超 1MB 的配置与计划读取有界，CI workflow/脚手架不可读时如实失败。`gate`：重跑报告嵌套结构非法时按证据不可用处理而不是崩溃；`--hook` 与 `--repeat` 同时使用直接以退出码 2 拒绝。
  - `src/shared/file-read.ts`（新增）、`src/shared/{discover,lint-guidelines,gitignore-managed}.ts`、`src/commands/{remove,init,gate}.ts`、`src/commands/editors/{agents,project-rules}.ts`、`src/commands/editors.ts`、测试、spec/design、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **BREAKING feat(cli): `uninstall` 改名 `remove`，并支持全机批量清理**. `remove` 清理当前项目（含新增的 CI workflow 与 `--auto-pipeline` 的 `openspec-auto.yml`、生成的 `eslint.config.mjs` 与 ruff managed block，均按所有权判断；规则文件与工具创建时字节一致则整文件删除，否则只删标记块；官方 OpenSpec 的 `OPENSPEC:` 块、未闭合标记与符号链接指向项目外的产物一律保留，init/update 也不再写穿符号链接的规则文件）；`remove --all` 扫描本机装过本工具的项目（单独 MCP 条目不算发现信号），默认只列计划，`--yes` 才执行，计划按同一所有权规则列出真正会删除的产物组；批量汇总区分「权限不可写 → skipped」与真实失败（failed，退出码 1）；`--root` 可重复限定扫描根（显式给出时范围即这些根，不并入当前项目；路径不存在或为 UNC 时退出 2；Windows 覆盖所有存在的盘根）；旧命令 `uninstall` 不再保留。
  - `src/index.ts`、`src/commands/remove.ts`（原 `uninstall.ts`）、`src/shared/discover.ts`、`src/shared/mcp.ts`、`src/shared/lint-guidelines.ts`、`src/shared/codegraph.ts`、`src/shared/index.ts`、`src/commands/{init,update,doctor}.ts`、`src/commands/editors/*`、测试、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **feat(gate): 加入运行时 flake 证据**. `gate --repeat <N>` 只重跑首跑失败的 E2E 用例，按尝试记录区分 flaky 与真失败；flaky 默认只报告，`--strict-flake` 才判失败；产物写入隔离的 tmp 目录，未开启时不改变现有行为。
  - `src/commands/gate.ts`、`src/index.ts`、`src/shared/ignore-check.ts`、`tests/gate.test.ts`、`tests/hooks.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **docs(standards): 补完未完成工作的收尾规则**. §3 禁止在用户已请求的工作完成前自行收尾：普通障碍先诊断并继续，需求不清仍先问，刻意阻断另找安全路径；§2 要求改动清单以实际 diff 为准。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.115] - 2026-11-11
- **docs(standards): 试运行代码库所有权约定**. §0 约定开头声明这份代码库归 AI 所有、用途与构建方式由其决定，观察一版后按效果决定去留。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): 扩充并发与事务规则**. §1 将「可变状态单写入口」扩为并发与事务，覆盖共享状态、事务边界、原子条件写与应用层锁边界。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 收口 P0 条款分歧**. 竞态门槛限定为并发与事务之外的新增防护；删除迁移的重复破坏性确认；公共接口改为写明用途。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): 加入无限循环检查**. §6 要求 UI 测试检查预期外的无限循环，覆盖动画、渲染、轮询、重连、定时器、监听器、重定向，须有终止条件或清理。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.114] - 2026-11-09
- **docs(standards): 加入状态建模启发式**. §1 增加状态建模引导（类型 → 工作流引擎 → 形式化），不新增 §3 交付清单。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): 加入数据库迁移规则**. §1 要求 schema 变更走项目已有迁移工具，不绕过工具手写脚本。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **feat(cli): 支持 `-v` 查版本**. `-v`、`-V`、`--version` 均输出 CLI 版本；README 命令表同步。
  - `src/index.ts`、`tests/smoke.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`

## [0.3.113] - 2026-11-08
- **fix(windows): 外部命令改用 cross-spawn**. 移除 `needsShell` 与 `shell: true` 参数数组用法，统一走 `src/shared/exec.ts`；npm/npx/claude/git 等调用不再触发 Node DEP0190。
  - `package.json`、`package-lock.json`、`src/shared/exec.ts`、`src/shared/platform.ts`（删除）、`src/commands/*.ts`、`src/shared/*.ts`、测试、`CHANGELOG.md`
- **fix(exec): 异步包装器忽略 stdin**. 避免 `stdio: "pipe"` 留下 stdin 管道导致读取 stdin 的命令挂起；新增 Windows 真实 npm/npx 集成测试与 CI `update --no-cli` smoke。
  - `src/shared/exec.ts`、`tests/shared/exec-windows.test.ts`、`.github/workflows/ci.yml`、`CHANGELOG.md`
- **fix(exec): 超时与 maxBuffer 超限立即终止**. 包装器自行计时，超时立即 kill 并销毁 stdout/stderr；输出超限时移除监听并销毁流，避免后代进程持管道导致挂起或内存累积。
  - `src/shared/exec.ts`、`tests/shared/exec.test.ts`、`CHANGELOG.md`
- **fix(cli): 版本提示改写到 stderr**. `--json` 命令的 stdout 不再混入升级提示；Windows CI smoke 改为断言 `update` 的 npm-pack 成功路径。
  - `src/shared/version-check.ts`、`tests/shared/version-check.test.ts`、`.github/workflows/ci.yml`、`CHANGELOG.md`

## [0.3.112] - 2026-11-07
- **fix(standards): §1 必做清理**. 删除 gate 异常的 import 旁路；「无须买断」改为「无须额外论证」；两处「2 轮」标注 lint/typecheck 与任务验证范围。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
- **fix(standards): 澄清四处高影响规则**. 竞态条件改为「四项都不存在」；try 控制流改为「捕获驱动控制流」；就地消化补明「上述两种」与「最外层/入口」；盲点改为「确实存在」。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **refactor(standards): 压缩默认上抛，补显式失败值边界**. 合并异步/重复记录/降级子项；吞错形状移到 lint 清单；窄类型 catch + 显式失败值不算兜底；主句改为默认/例外结构。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`templates/lint-guidelines.md`、`CHANGELOG.md`
- **fix(templates): 模板改用 type-only import，补模板 typecheck**. BasePage/seed/e2e-test 改 `type` 导入；BasePage 头部标明工具所有；新增 `tsconfig.templates.json` 与 CI 检查。
  - `templates/pages/BasePage.ts`、`templates/seed.spec.ts`、`templates/e2e-test.ts`、`tsconfig.templates.json`、`package.json`、`.github/workflows/ci.yml`、`CHANGELOG.md`

## [0.3.111] - 2026-11-07
- **fix(lint-guidelines): 校正 E722/BLE001 边界与 jsdoc 默认说明**. E722 改为 bare handlers；BLE001 补 re-raised 豁免；jsdoc 标注 ESLint core 默认关闭、插件 recommended 会开启。
  - `templates/lint-guidelines.md`、`src/shared/lint-guidelines.ts`、`CHANGELOG.md`
- **fix(standards): 修正 lint 清单与注释规则**. `jsdoc/require-jsdoc` 默认范围改准并补插件注册示例；补 `D102`；注释规则补 lint 跳过条件；三副本与测试锚点同步。
  - `templates/lint-guidelines.md`、`src/shared/lint-guidelines.ts`、`employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`tests/shared/lint-guidelines.test.ts`、`CHANGELOG.md`
- **refactor(standards): §3 任务审查与停止规则**. 审查按风险分级（2 轮，高风险独立）；门槛改多文件/架构；修复预算 2 轮、连续 3 轮无进展即停。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): §1 验证与注释纪律收口**. 验证重试改为「最多 2 轮修复」；注释纪律压缩为一段；恢复 `spec 锚` 豁免；删除悬空的「失效定义」引用。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **feat(lint-guidelines): 清单扩到文档注释，注释「存在性」下沉 lint**. 清单由 9 条扩到 16 条，§1 只保留签名外的契约；三副本同步。
  - `templates/lint-guidelines.md`、`src/shared/lint-guidelines.ts`、`employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/shared/lint-guidelines.test.ts`、`tests/docs-sync.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(standards): §2 工具规则收口**. 搜索规则补回代码索引降级路径；变更完成只报已验证盲点；等待后台任务时不发空调用。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **refactor(standards): 测试规则收口**. UI 测试禁令并入无断言价值条；验收期望不得从实现反推；补异步吞错与网络超时；删具体值断言条。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **refactor(standards): 压缩 WHY 行与重复子句**. 删 §5 超 24 小时条、§6 连跑两次、§7 哈希查找/CPU 分片；补规模门槛例外与「不同失败分别计」。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.110] - 2026-10-29
- **fix(standards): 注释纪律改为「只写三类 + 一句判据」**. 三类：接口注释、实现 why、机制标注豁免；一句判据收口。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 捕获条补两条机械规则，默认「上抛」**. 补「同一错误只处理一次」与「try 块只包可能失败的那一句」。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **feat(standards): §6 补两条底层原则**. 补「测试钉住行为，不钉实现」与「测试自足且确定」；合并两条重复的证据规则。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **refactor(standards): 两个超长条目拆成决策子项，§1 加分组标题**. §3 自动链与 §4 数据分支拆为子项，§1 加 6 个分组标题；纯结构，措辞未改。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
- **fix(standards): 组件测试禁令收窄到「无行为断言」**. 行为级组件测试改按点名标准判断，不再一并禁止；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.109] - 2026-10-28
- **fix(init): 已装 auto-pipeline 的项目重跑 init 不再忽略 `openspec/`**. 受管忽略按 flag 与已有 workflow 取并集；补回归测试。
  - `src/commands/init.ts`、`tests/auto-pipeline.test.ts`、`CHANGELOG.md`
- **feat(init): 受管 .gitignore 路径改为初始化时可勾选**. init 增加受管路径多选，取消项以 `# openspec-pw: skip=…` 记录，后续不再补回。
  - `src/shared/gitignore-managed.ts`、`src/commands/init.ts`、`src/commands/update.ts`、`tests/gitignore-managed.test.ts`、`tests/init.test.ts`、`README.md`、`openspec/specs/cli/init/spec.md`、`CHANGELOG.md`
- **fix(standards): 堵住 §6「测试红 → 更新断言」对重构的放行**. 条件改为「行为本次有意变更」，并写明重构只改结构、红即改坏；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 补 3 处规则内部的漏口，拆开 2 处合写条**. 重试出口补幂等前提，§5 的 🔴 只保留禁提交，§3 两轮审查拆成两条；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
- **fix(standards): 修掉 4 处执行不了的规则 + 3 处按判据精简**. 修正失效指向与生态措辞，补自动链兜底与 lint 清单缺失出口，删 3 处重复；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
- **fix(standards): 守卫条按「失败是否可见」重写**. 守卫只能把失败变成显式拒绝或默认值，不能静默消失；根因在别处时修根因；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **feat(standards): 补三条设计律（非法组合挡在构造处 / 写操作幂等 / 可变状态单写入口）**. 三条均限定作用域并让位 YAGNI 优先链；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 给「停下」补执行内容**. 停下前须写出各次尝试共同依赖的假设；复现的失败须来自预期的那条断言。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 四条工程纪律并入既有条款**. 守卫不得静默、空变异判据、失败测试先行并入条款；第四条由「精准改动」覆盖。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.108] - 2026-10-26
- **fix(docs): 内嵌规范改用哨兵收尾**. 改用 `// spec-embed:zh|en` 哨兵抽取，正文含反引号+分号不再截断；补 §3 提案入口锚点。
  - `docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 审阅驱动的一轮语义修正 + 措辞收敛**. 经验沉淀改为不指名载体；§3 门槛去掉编辑器分派；措辞收敛。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CLAUDE.md`、`CHANGELOG.md`
- **feat(editors): 恢复 DeepSeek Harness（dsh）适配器**. 恢复 dsh 适配器，装 `.dsh/skills/opsx-e2e/SKILL.md`；旧 `--tools minimax` 项目需重跑 init 落到 rank 100。
  - 新增 `src/commands/editors/adapters/dsh.ts`、`tests/editors-dsh.test.ts`；修改 `src/commands/editors/{types,registry}.ts`、`src/commands/editors.ts`、`src/commands/{init,doctor,uninstall,update}.ts`、`src/index.ts`、`src/shared/gitignore-managed.ts`、`tests/{editors-contract,editors-tools,editors-cursor,init,gitignore-managed,doctor}.test.ts`、`tests/commands/{doctor,uninstall-command}.test.ts`、`README.md`、`README.zh-CN.md`、`docs/index.html`、`CHANGELOG.md`
- **fix(templates): 移除指向已删除命令与不存在命令名的两处说明**. 删除指向已删 `vision-check` 与不存在的 `/handoff` 的说明，改为人工填写与人工交接。
  - `templates/app-exploration.md`、`templates/test-plan.md`、`CHANGELOG.md`
- **docs(claude-md): 文档同步表去掉已删除路径，模板产物描述区分命令与 skill**. 删除失效同步表行，并把模板产物描述改为命令与 skill 两种形态。
  - `CLAUDE.md`、`CHANGELOG.md`

## [0.3.107] - 2026-10-26
- **feat(cli): `flake` 与 `gate` 覆盖「调大超时掩盖竞态」**. 新增 `timeout-increase` 检测器并接入 `gate`；§0 命令改为 `openspec --help`。
  - `src/commands/flake.ts`、`src/commands/gate.ts`、`src/index.ts`、`templates/auto-pipeline.yml`、`tests/commands/flake.test.ts`、`tests/gate.test.ts`、`tests/auto-pipeline.test.ts`、`employee-standards.md`、`docs/script.js`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(standards): 封住「记日志 + 宽 catch 兜底返回」的逃生口**. 兜底返回按形状判吞错；无类型 catch 枚举不出即上抛。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **fix(standards): 「## 状态」补记提案阶段两轮审查的完成情况**. tasks.md 状态项补记两轮审查完成情况，避免会话中断后重做或漏检；三副本同步。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
- 未采纳的复审建议（记录取舍）：「`debug` 与必须可见」若改成固定 warning 会破坏「按影响」分级；审计日志例外已由 §1「简化有边界」覆盖；「带因包装不泄给外部」与同子弹「不带因=丢因果」互斥且属输出边界问题，另案处理；`finally`/`defer` 属语言机制不属准入与出口语义。已知未修：准入第三形态「失败本会就此丢失」需知道调用方行为，单文件编辑下判定不可本地化，存在「加/删日志」的方向性方差——修它要第三次改动准入语义且无实测支撑。

## [0.3.106] - 2026-10-25
- **fix(standards): 异常处理条款改为「默认不捕获」**. 只在能改变结果的地方捕获，并补三形态准入判据。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **feat(cli): 新增 `openspec-pw gate` 组合门禁**. 按 validate → lint → typecheck → test → flake → e2e 执行，三值退出码，含两条假绿护栏。
  - `src/commands/gate.ts`、`src/index.ts`、`tests/gate.test.ts`、`README.md`、`README.zh-CN.md`
- **feat(cli): `coverage` 与 `audit` 补齐判定退出码**. `coverage --fail-under` 与 `audit --gate` 低于阈值或有问题时退 1，默认行为不变。
  - `src/commands/coverage.ts`、`src/commands/audit.ts`、`src/index.ts`、`tests/check-exit-codes.test.ts`、`README.md`、`README.zh-CN.md`
- **feat(cli): 新增 Claude Code Stop hook（`init --hook`）**. `init --hook` 把 gate 装成 Stop hook，门禁红则阻断收尾；static/full 两档，合并写入并保留用户钩子。
  - `src/commands/hooks.ts`、`src/commands/gate.ts`、`src/commands/init.ts`、`src/commands/uninstall.ts`、`src/index.ts`、`tests/hooks.test.ts`、`tests/gate.test.ts`、`README.md`、`README.zh-CN.md`
- **feat(cli): 新增全自动流水线模板（`init --auto-pipeline`）**. 生成 `.github/workflows/openspec-auto.yml`，PR 跑 gate，标签或手动作业跑 apply → e2e → gate 并开 PR。
  - `templates/auto-pipeline.yml`、`src/commands/pipeline.ts`、`src/commands/init.ts`、`src/index.ts`、`tests/auto-pipeline.test.ts`、`README.md`、`README.zh-CN.md`
- **feat(cli): E2E 命令支持无头运行（`/opsx:e2e <name> --auto`）**. 无头模式用 `coverage --plan` 替代人工确认，HARD STOP 改为结构化中止；交互流程不变。
  - `templates/e2e-command.md`、`src/commands/coverage.ts`、`src/index.ts`、`tests/check-exit-codes.test.ts`、`tests/e2e-template-auto.test.ts`、`README.md`、`README.zh-CN.md`
- **fix(ci): 流水线补齐 verify 阶段与 PR 正文契约**. 补 verify 与 PR 正文明细；修正预检：先生成命令、profile 改 custom、allowedTools 改 Bash。
  - `templates/auto-pipeline.yml`、`tests/auto-pipeline.test.ts`、`README.md`、`README.zh-CN.md`
- **feat(e2e): 补上无浏览器 MCP 时的第三条探索路径**. 补一次性脚本探索路径，并明确工具路由是一条链而非菜单。
  - `templates/e2e-command.md`、`tests/e2e-template-auto.test.ts`、`CHANGELOG.md`
- **fix(gate): 无需变更名的检查不再因「多个活跃变更」判红**. 只有 validate / e2e / coverage 需要变更名，其余检查直接在当前工作树运行。
  - `src/commands/gate.ts`、`tests/gate.test.ts`、`CHANGELOG.md`
- **fix(ci): 流水线阶段改为「便宜的在前」**. apply 阶段改 `gate --skip e2e`，新增静态闸门，并补 pipefail 与关闭 e2e 时的 skip。
  - `templates/auto-pipeline.yml`、`tests/auto-pipeline.test.ts`、`README.md`、`README.zh-CN.md`
- **fix(ci): 流水线项目不再把 `openspec/` 写进受管 gitignore 块**. `--auto-pipeline` 项目把 `openspec/` 排除出受管块，update 检测到工作流时同步不再忽略。
  - `src/shared/gitignore-managed.ts`、`src/commands/init.ts`、`src/commands/update.ts`、`src/commands/pipeline.ts`、`tests/gitignore-managed.test.ts`、`tests/auto-pipeline.test.ts`、`README.md`、`README.zh-CN.md`
- **docs(site): 修正 MiniMax Code 的官方链接并明确 CLI 集成目标**. 官方链接改指 homepage，并补 `mcode` CLI 标注，避免只装桌面端的用户误判。
  - `docs/index.html`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`

## [0.3.105] - 2026-10-25
- **fix(standards): 自动链真正落到 verify**. 补「不受规模门槛限制」，收尾要求同回合调用 `/opsx:verify`，并修复 `sync-standards.mjs` 的静默失败。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`tests/docs-sync.test.ts`、`scripts/sync-standards.mjs`、`tests/standards-sync.test.ts`、`CHANGELOG.md`
- **refactor(editors): 适配器契约收敛为四维**. 契约收敛为 artifacts / detection / mcp / rules 四维；删除单点扩展点。
  - `src/commands/editors/{types,declaration,shared,registry,mcp-carriers,removal,preselect,project-rules}.ts`、`src/commands/editors/adapters/*.ts`、`src/commands/editors.ts`、`src/commands/init.ts`、`tests/editors-contract.test.ts`、`tests/format-artifact.test.ts`、`tests/mcp-carriers.test.ts`、`tests/editors-removal.test.ts`、`CHANGELOG.md`
- **fix(editors): 命令形式随适配器声明**. 命令形式移入适配器声明，受管忽略收窄到 `.agents/skills/opsx-e2e/`。
  - `src/commands/editors/{types,registry}.ts`、`src/commands/editors/adapters/{claude,codebuddy,minimax}.ts`、`src/commands/init.ts`、`src/shared/gitignore-managed.ts`、`tests/editors-command-form.test.ts`、`tests/editors-minimax.test.ts`、`tests/gitignore-managed.test.ts`、`tests/commands/init-deselect.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(cli): doctor 兜底命令提示按各编辑器的实际命令形式分组**. 兜底提示按适配器实际命令形式分组生成，并补齐共享 `.mcp.json` 的保留语义。
  - `src/commands/doctor.ts`、`src/commands/editors/adapters/cline.ts`、`src/commands/editors/types.ts`、`tests/doctor.test.ts`、`tests/commands/init-deselect.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **feat(editors): 新增 MiniMax Code 适配器**. 以 `.agents/skills/opsx-e2e/SKILL.md` 交付；共享 `.mcp.json` 按文件比对保留。
  - `src/commands/editors/adapters/minimax.ts`、`src/commands/editors/{types,shared,removal,tool-selection}.ts`、`src/commands/{init,update,doctor,uninstall}.ts`、`src/shared/gitignore-managed.ts`、`src/index.ts`、`tests/editors-minimax.test.ts`、`tests/commands/{init-deselect,doctor,uninstall-minimax}.test.ts`、`README.md`、`README.zh-CN.md`、`docs/index.html`、`CHANGELOG.md`
- **fix(cli): `update` 强制刷新 npm 缓存，版本不一致提示按来源分流**. `npm install` 加 `--prefer-online`，版本不一致提示按解析路径落在项目内还是全局分流。
  - `src/commands/update.ts`、`tests/update.version-shadow.test.ts`、`CHANGELOG.md`

## [0.3.104] - 2026-10-24
- **docs(standards): 补齐不可逆命令授权**. §2 新增破坏性命令授权；§7 询问条件收窄；§1 异常出口改用可观察判据。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): 归档授权收敛到一处**. 授权清单补 `archive`，删归档条目的「默认人工」表述，触发词收窄为「自动归档」。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`tests/docs-sync.test.ts`（锚点 −1 ZH / −1 EN / +2）、`CHANGELOG.md`
- **docs(standards): 自动链条目去重——e2e 排除合并、凑绿禁令改为指路**. 合并 e2e 排除的重复表述，凑绿禁令改为指向 §6 断言分歧条款；语义未变。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`CHANGELOG.md`
- **docs(standards): 密集规则改为嵌套列表**. §0 与 §1 四条规则拆成父项 + 子项；落地页渲染器支持缩进嵌套并补 3 条测试。
  - `employee-standards.md`、`docs/script.js`（渲染器 + ZH/EN 副本）、`docs/style.css`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): 合并碎片条款（规则与条件不变）**. 合并 5 组碎片条款，条目 70 → 67；规则与条件不变。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`CHANGELOG.md`
- **docs(standards): e2e 移出自动链——自动链止于 verify**. 自动链改为 apply → verify 即止，e2e 仅在用户显式调用时运行；任务状态字段同步。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`tests/docs-sync.test.ts`（+1 ZH / +1 EN 锚点）、`CHANGELOG.md`

## [0.3.103] - 2026-10-24
- **docs(standards): 「点名」术语归位——只保留验收语义**. 「点名」只保留 §6 验收语义，另三处改为「明确要求 / 明确指定」。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`CHANGELOG.md`
- **fix(standards): 两处标记档位归位，WHY 去重**. 「无断言价值的测试」与「不编造 URL/路径/字段名」升 🔴，§6 WHY 删去重复句。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`CHANGELOG.md`
- **docs(standards): 规范减法第一轮——合并重复表述（不改变语义）**. 六处重复表述合并，规则语义不变。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`CHANGELOG.md`
- **fix(standards): 跨章节矛盾与副本漂移修正（`standards-consistency-fixes`）**. 修 6 处：冲突裁决、规模门槛、上界确认、裸 `return null`。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 副本）、`tests/docs-sync.test.ts`（+4 ZH / +4 EN 锚点）、`CHANGELOG.md`
- **docs(standards): OpenSpec 阶段自动串联——两端人工 + 中间自动**. 新增阶段自动串联规则：两端人工、中间自动，含两轮审查、高风险确认与归档条件。
  - `employee-standards.md`、`docs/script.js`（ZH/EN 内嵌副本）、`tests/docs-sync.test.ts`（+5 ZH / +5 EN 锚点）、`CHANGELOG.md`

## [0.3.102] - 2026-10-23
- **refactor(standards): wrapper 只保留 `@AGENTS.md` 导入**. 移除 CodeGraph 块与工作流提示；已装项目 update 自动重写。
  - `src/commands/editors/project-rules.ts`、`src/commands/update.ts`、`tests/editors.test.ts`、`tests/editors-codebuddy.test.ts`、`tests/update.standards.test.ts`、`README.md`、`README.zh-CN.md`、`CLAUDE.md`、`CHANGELOG.md`
- **fix(standards): UI 文案删除测试补用户要求豁免（`ui-copy-restraint` 修订）**. 删除测试补「用户明确要求的除外」，消除与保留段的冲突；中英同步。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 1 处、EN 1 处）、`CHANGELOG.md`
- **docs(standards): 通篇审阅修三处范围边界**. 修模块化、UI 删除测试范围、买断条款概率依据三处边界。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 3 处、EN 3 处）、`CHANGELOG.md`
- **docs(standards): 推测性边界条款按二审加固**. 买断条款改用证据缺口、统一「信任边界」、补默认不加并去重。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 2 处、EN 2 处）、`tests/docs-sync.test.ts`（锚换 2）、`CHANGELOG.md`
- **docs(standards): §1 新增推测性边界买断条款**. 为推测性竞态/安全边界增加复杂度前，须说明失败模式、概率与代价并取得同意。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 1 处、EN 1 处）、`tests/docs-sync.test.ts`（锚 +2）、`CHANGELOG.md`
- **docs(standards): §1 新增条款按审阅加固**. UI 文案、库能力、模块化三条按审阅加固，合并重复并要求先查证据。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 3 处、EN 3 处）、`tests/docs-sync.test.ts`（锚换 2）、`CHANGELOG.md`
- **docs(standards): §1 补模块化与库能力假设条款（`modularity-and-capability-check`）**. 补模块化与「先查文档/类型再断言库缺能力」两条。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 2 处、EN 2 处）、`tests/docs-sync.test.ts`（锚 +4）、`CHANGELOG.md`
- **docs(standards): §1 新增界面文案克制条款**. 不写冗余次级标签、副标题与 slogan，能用布局/层级消解的不加文案。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 1 处、EN 1 处）、`tests/docs-sync.test.ts`（锚 +2）、`CHANGELOG.md`

## [0.3.101] - 2026-10-20
- **fix(lint): 配置代写与语义探测 review 轮修复**. 修 8 项：ruff 配置优先级、ESLint 片段分派、TS parser 作用域、静默失败改为可见记录。
  - `src/shared/lint-guidelines.ts`、`src/commands/init.ts`、`src/commands/doctor.ts`、`tests/shared/lint-guidelines.test.ts`、`tests/commands/init-lint-config.test.ts`、`tests/commands/doctor-lint-semantic.test.ts`、`openspec/changes/lint-config-bootstrap/{design,proposal,specs/lint-guidelines/spec}.md`、`CHANGELOG.md`
- **fix(lint): 清单 checksum 归一化 EOL，CRLF checkout 不再误判手改**. checksum 先归一化 EOL 再 hash，CRLF checkout 不再误判用户手改。
  - `src/shared/lint-guidelines.ts`、`tests/shared/lint-guidelines.test.ts`、`CHANGELOG.md`
- **feat(lint): `init --lint-config` 配置代写 + doctor 语义探测**. 生成或追加最小配置（opt-in、幂等、手改块保留）；doctor 用官方解析器探测规则生效。
  - `src/shared/lint-guidelines.ts`、`src/shared/index.ts`、`src/commands/init.ts`、`src/commands/doctor.ts`、`src/index.ts`、`tests/shared/lint-guidelines.test.ts`、`tests/commands/init-lint-config.test.ts`（新）、`tests/commands/doctor.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(lint): review 轮修复——doctor 探测与模板片段**. 修 9 项：配置读取守卫、清单刷新、模板片段拆分、删同义反复断言。
  - `src/commands/doctor.ts`、`src/commands/update.ts`、`src/shared/lint-guidelines.ts`、`templates/lint-guidelines.md`、`tests/commands/doctor.test.ts`、`tests/shared/lint-guidelines.test.ts`、`tests/update.test.ts`、`CHANGELOG.md`
- **feat(lint): 吞错清单 + doctor 覆盖 + 安装分发**. 新增吞错 lint 清单；doctor 探测覆盖；init/update/uninstall 按内容所有权分发。
  - `src/shared/lint-guidelines.ts`（新）、`templates/lint-guidelines.md`（新）、`src/commands/init.ts`、`src/commands/update.ts`、`src/commands/uninstall.ts`、`src/commands/doctor.ts`、`src/shared/index.ts`、`tests/shared/lint-guidelines.test.ts`（新）、`tests/commands/doctor.test.ts`（+6 用例）、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(lint): 本仓开启 no-empty 并修复 audit.ts 空 catch（词面层自证）**. 本仓启用 `no-empty` 并修掉 `audit.ts` 唯一空 catch，实证「lint 封不住带注释黑洞」。
  - `eslint.config.mjs`、`src/commands/audit.ts`、`dist/commands/audit.js`(+map)、`CHANGELOG.md`

## [0.3.100] - 2026-10-19
- **docs(standards): 吞错条款重写为出口白名单**. 包含上抛带因、窄类型记录后继续、catch-all 隔离点；§6 新增反断言弱化条。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 3 处、EN 3 处）、`CHANGELOG.md`
- **fix(doctor): config 不可读时记录 skip 而非静默吞掉（`doctor-unreadable-config-skip`）**. config 不可读时推 info 行而非静默吞掉，配套第六态测试。
  - `src/commands/doctor.ts`、`tests/commands/doctor.test.ts`（+1 用例）、`CHANGELOG.md`
- **feat(e2e): 浏览器工具角色路由 + doctor storageState 诊断**. e2e 模板改为角色路由并补会话状态语义，doctor 新增 `storage-state` 检查。
  - `templates/e2e-command.md`、`src/commands/doctor.ts`、`tests/commands/doctor.test.ts`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`

## [0.3.99] - 2026-10-10
- **feat(gitignore): 受管块新增探索截图目录（`managed-screenshots-local`）**. `tests/playwright/screenshots/` 入受管忽略（21→22 项），截图改为本地证据。
  - `src/shared/gitignore-managed.ts`、`tests/gitignore-managed.test.ts`（+1 用例）、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **docs(standards): 用户校准 6 处 + 复审去重 1 处**. 经验沉淀、防循环、PR 门、询问句、证据指向、WHY；双语嵌入同步。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 4 处、EN 4 处）、`CHANGELOG.md`
- **docs(standards): 落地审计延后三处 🟡 中的两处**. 选型链尾句改挂自实现层，§6 复现条款补「≥2 次未复现」分支。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 2 处、EN 2 处）、`CHANGELOG.md`
- **docs(standards): 审计后措辞精简收 4 处**. 11 个候选收 4 个，驳回 6 个并留档失败场景。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（ZH 嵌入 3 处、EN 嵌入 2 处）、`CHANGELOG.md`
- **docs(standards): 全规范弱模型解析审计（`standards-weak-model-audit`）**. §0-§7 收敛：新增用户指令优先、未标注默认 🟡、冲突出口；受管忽略补 `tmp/`。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入全量同步）、`tests/docs-sync.test.ts`（锚 +4 换 1）、`src/shared/gitignore-managed.ts`（受管块 20→21 项）、`CHANGELOG.md`
- **docs(standards): §1 注释纪律按弱模型证据升级**. 默认不写 + 正误示例 + 黑名单 + 自检门，锚 +2。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入各 1 行）、`tests/docs-sync.test.ts`（锚 +2）、`CHANGELOG.md`

## [0.3.98] - 2026-10-09
- **fix(audit): 锚的 capability 段误用 change 名时给精确诊断（`anchor-change-name-diagnosis`）**. 不再误报「retired capability」；模板补定义与正误示例。
  - `src/commands/audit.ts`、`tests/commands/audit.anchors.test.ts`（+2 用例：active/archive change 名各一）、`templates/e2e-command.md`、`CHANGELOG.md`
- **docs(standards): §6 测试取向反转**. 测试只随验收存在，未点名高价值场景须提议；修复类任务完成前后各复现一次。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入）、`tests/docs-sync.test.ts`（锚更新）、`CHANGELOG.md`
- **feat(editors): CodeBuddy CLI 编辑器适配（`codebuddy-adapter`）**. 新增第七款编辑器 CodeBuddy CLI：冒号命名 + CODEBUDDY.md wrapper + `.mcp.json`，受管忽略 18→20 项。
  - `src/commands/editors/adapters/codebuddy.ts`、`src/shared/gitignore-managed.ts`（+2 项）、`doctor/update/init/uninstall/editors/editors/*`（wrapper 泛化）、`tests/editors-codebuddy.test.ts`（+25 用例）及既有六套测试更新、双语 README（编辑器矩阵/使用表/首配清单/架构树/gitignore 注记等全量同位补齐；EN 侧顺带补齐既缺的 omp/Pi MCP 条目）、`docs/index.html`（meta description）、`CHANGELOG.md`
- **docs(standards): §1/§2 融合补 import 随迁与归位纪律（`import-relocation-discipline`）**. 补 import 随迁与静态 import 置顶，动态/函数内 import 豁免；锚 +4。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入各 2 行）、`tests/docs-sync.test.ts`（锚 +4）、`CHANGELOG.md`
- **docs(standards): 审计驱动的四处措辞加固**. 豁免补运行顺序依赖、豁免须注明缘由、无 linter 自查操作化、覆盖义务开裁决口。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入各 4 行）、`tests/docs-sync.test.ts`（锚 +4 换 3）、`CHANGELOG.md`
- **docs(standards): 最少语言修剪——新增条款九处减字（`standards-wordiness-slim`）**. 九处减字，一处「多处」误删已恢复；语义零损失。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入各 4 行）、`tests/docs-sync.test.ts`（锚换 1）、`CHANGELOG.md`
- **chore(scripts): AGENTS.md 镜像收敛为 SSOT 生成物（`standards-mirror-generator`）**. 新增 `npm run standards:sync`，AGENTS.md 镜像由 SSOT 再生；手工同步面 4→3。
  - `scripts/sync-standards.mjs`（新增）、`package.json`（`standards:sync`）、`tests/standards-sync.test.ts`（+14 用例，tempdir 全隔离——CI 安全）、`CHANGELOG.md`

## [0.3.97] - 2026-10-08
- **docs(standards): §1 新增 🔴 静默吞错禁令 + §2 断言证据纪律**. 补空 catch 等四族禁令；§2 补「引用作依据的文件先通读」。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入各 2 行）、`CHANGELOG.md`

## [0.3.96] - 2026-09-29
- **chore(scripts): 字体子集化固化为 `npm run fonts:subset`**. landing 文案引入新字符后可直接重跑。
  - `scripts/subset-fonts.py`（新增，~180 行）、`package.json`（`fonts:subset`）、`docs/fonts/noto-serif-sc-subset-600.woff2`（脚本再生成）、`CHANGELOG.md`
- **feat(init/update/uninstall): 受管 .gitignore 新增 4 条路径**. 新增 `.codegraph/`、`.playwright-mcp/`、`.mcp.json`、`playwright/.auth/`（14→18 项）。
  - `src/shared/gitignore-managed.ts`、`tests/gitignore-managed.test.ts`（新增 1 用例）、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **docs(standards): 规范校准锚点改为「弱一档前沿模型」**. 保留假设验证与分步验证激励，e2e 模板补不可信内容提示。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`docs/script.js`（双语嵌入各 2 行）、`templates/e2e-command.md`、`CHANGELOG.md`

## [0.3.95] - 2026-09-21
- **docs(standards): §1 DO NOT 九条压缩为两条**. DO NOT 九条并两簇（输入校验 / 写法纪律），AGENTS.md 继续忽略入库。
  - `employee-standards.md`、`AGENTS.md`（本地镜像）、`CLAUDE.md`、`docs/script.js`、`CHANGELOG.md`
- **docs(standards): 删「交付前自问」独立条与「即使你更倾向别的写法」尾缀**. 删重复的交付前自问与口味尾缀，并以 SSOT 重建镜像消除漂移。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`
## [0.3.94] - 2026-09-21
- **feat(init/update/uninstall): .gitignore 受管标记块**. 14 项敏感/运行时文件自动忽略，块外不动；含幂等、CRLF 容错与反向清理。
  - 新增 `src/shared/gitignore-managed.ts`；修改 `src/commands/{init,update,uninstall}.ts`、`src/shared/index.ts`（barrel）
  - 新增 `tests/gitignore-managed.test.ts`（16 用例）；`tests/init.test.ts`（advisory→受管块断言更新）
  - `README.md`、`README.zh-CN.md`

## [0.3.93] - 2026-09-20
- **refactor(standards): CLAUDE.md wrapper 的 CodeGraph 块精简至核心指令**. wrapper 的 CodeGraph 块只留核心四要素，删两句重复后果说明；已装项目 update 重写。
  - `src/commands/editors/project-rules.ts`
- **docs(standards): §0 自主边界/经验沉淀 + 选型链 + debt**. 补七级选型链与 debt 机制，§3 中止条款与 §6 证据条；同步嵌入。
  - `employee-standards.md`、`docs/script.js`、`.gitignore`、`CHANGELOG.md`

## [0.3.92] - 2026-09-18
- **docs(standards): 新增 §7 性能与资源边界**. 新增 §7（量级确认、无界读取/并发禁令、循环 I/O 与无界缓存），六章扩为七章。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`
- **docs(standards): §1 补依赖幻觉禁令与有界修复循环**. 补依赖幻觉禁令与修复循环 2 轮上限，折进既有 lint gate 条。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.91] - 2026-09-16
- **docs(landing): 全页居中 + 命令序修正**. 落地页改中轴居中；终端命令按依赖链重排，浏览器安装收窄为 `install chromium`。
  - `docs/index.html`、`docs/style.css`、`docs/script.js`、`src/commands/init.ts`、`README.md`、`dist/`
- **fix(agents): 退役角色 historicalHashes 判定链补通——旧项目干净副本恢复 tool-owned**. 补退役角色判定链：旧项目干净副本恢复 tool-owned，可卸载可报告。
  - `src/commands/editors/agents.ts`、`README.md`、`tests/agents.test.ts`、`CHANGELOG.md`
- **feat(agents)!: --agents 缩为单件 planner（generator、healer 全部退役）**. `--agents` 只装 planner，generator / healer 退役；模板 healer 禁令原样保留。
  - `src/commands/editors/agents.ts`、`src/commands/init.ts`、`src/index.ts`、`templates/agents/`（manifest.json、SOURCE.md、删 healer 快照）、`README.md`、`tests/agents.test.ts`、`tests/init.test.ts`、`CHANGELOG.md`
- **feat(agents): --agents 缩为 planner + healer（退役 generator）**. `--agents` 缩为 planner + healer，并删落地页过时的 MCP 手装说明。
  - `src/commands/editors/agents.ts`、`src/commands/init.ts`、`templates/agents/`（manifest.json、SOURCE.md、删 generator 快照）、`README.md`、`docs/index.html`、`tests/agents.test.ts`、`tests/init.test.ts`、`CHANGELOG.md`
- **docs(landing): 首页 11→4 section + 暗色 token 重构**. 首页由 11 节压到 4 节，换暗色单色 token；本地验收 19 项通过。
  - `docs/index.html`（1072→155 行）、`docs/style.css`（新增）、`docs/style-{base,sections,extra,storytelling}.css`（删除）、`docs/script.js`（467→487 行，删 counters 增打字机）
- **chore(agents): healer 价值错位知情提示 + e2e 模板 healer 禁令测试锁守卫**. 安装确认与 README 补 healer 知情提示，新增模板禁令守卫测试。
  - `src/commands/init.ts`、`README.md`、`tests/e2e-template-healer-ban.test.ts`（新增）、`CHANGELOG.md`

## [0.3.90] - 2026-09-14
- **docs(standards): §6 单测生成禁令化**. §6 单测清单升级为禁止生成，新增 UI 组件禁测与 3 项 AI 反模式；锚 +2。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`（ZH/EN 同步）、`tests/docs-sync.test.ts`（+2 锚）、`CHANGELOG.md`
- **docs(standards): §2 两处微修**. 「压缩上下文」移入 DO，格式化工具句改可读措辞。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`（ZH/EN 同步）、`CHANGELOG.md`
- **docs(standards): §6 结构统一为 DO / DO NOT**. §6 改为 DO / DO NOT 结构，语义不变，并合并两处正反双说。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`（ZH/EN 同步）、`CHANGELOG.md`

## [0.3.89] - 2026-09-11
- **fix(init): pre-existing `tests/README.md` 时 Summary 契约指引按所有权分叉**. `tests/README.md` 按所有权三态处理，用户文件不被误伤。
  - `src/commands/init.ts`、`tests/init.test.ts`、`CHANGELOG.md`
- **feat(init): minimal-mode-init——无前端项目最小初始化**. 无前端信号的项目只生成 README + 规范块，`--frontend/--no-frontend` 可覆盖。
  - `src/commands/init.ts`、`src/index.ts`、`src/shared/app-detect.ts`、`src/shared/index.ts`、`src/commands/update.ts`、`src/commands/doctor.ts`、`src/commands/uninstall.ts`、`src/commands/editors.ts`、`src/commands/editors/project-rules.ts`、`templates/tests-readme.md`、`tests/`（init/update/doctor/uninstall/app-detect 扩展）、`README.md`、`CHANGELOG.md`

## [0.3.88] - 2026-09-10
- **docs(standards): §1 补平台假设 DO NOT + 两处清理**. 补平台路径分隔符与换行格式假设禁令，并清理两处标点/枚举残句。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`（ZH/EN 同步）、`CHANGELOG.md`
- **docs(standards): §6 删除 B. 交付节——E2E 交付完全归 `/opsx:e2e` 工作流管**. 删 §6 交付节，E2E 回归资产只由显式工作流产生；移除两个锚。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`CHANGELOG.md`

## [0.3.87] - 2026-09-10
- **docs(standards): 全篇精简——§1–§5 同尺清理**. 补「不为想象中的场景写防御」，规范 5.9K→3.9K。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`（锚句等价替换）、`CHANGELOG.md`
- **docs(standards): §1 新增注释纪律条款（🟡）**. 新增注释纪律条款：只写 why，不留改动叙述与失效注释；含机制标注豁免。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`（ZH/EN 同步）、`CHANGELOG.md`

## [0.3.86] - 2026-09-04
- **feat(audit): spec 锚 + 锚差集审计**. 新增四态报告，只报告不删除；模板补锚规则。
  - `templates/e2e-command.md`（Spec idempotency 锚句 + MCP recording flow review 补锚）、`src/commands/audit.ts`（`extractSpecAnchors`/`extractFixmeLines`/`auditAnchorsCore` 纯函数层 + 检查 4c）、`tests/commands/audit.anchors.test.ts`（新，8 用例四态）、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **docs(standards): §6 深度精简——条目 15→9，🔴 密度 46.7%→44.4%（B. 交付子节 60%→50%）**. §6 条目 15→9，删重复与框架内建行为，🔴 义务全部保留。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`CHANGELOG.md`

## [0.3.85] - 2026-09-04
- **BREAKING fix(init): 首跑预选只看项目自身信号（`first-run-preselect-project-scope`）**. 首跑预选改用项目信号集，不再混入机器全局安装；非 TTY 行为不变。
  - 新增 `src/commands/editors/preselect.ts`；修改 `src/commands/init.ts`、`src/commands/editors.ts`；`tests/commands/init-preselect.test.ts`（+3 翻转/新增、:246 补无灰字断言）；`README.md`、`README.zh-CN.md`、`CHANGELOG.md`

## [0.3.84] - 2026-09-03
- **fix(templates): 修 `reuseExistingServer` 假绿风险（真实 E2E 冒烟实测发现）**. 生成 config 改 `reuseExistingServer: !process.env.CI`，模板加反假绿守卫。
  - `templates/playwright.config.ts`、`templates/e2e-command.md`、`CHANGELOG.md`
- **fix(templates): 通用工具视角两处加固（seed 去 project 名耦合 + npm 安装渠道声明）**. seed 去掉 project 名耦合，README 声明 npm 为唯一受支持安装渠道。
  - `templates/e2e-command.md`、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **feat(templates): `/opsx:e2e` 与 vendored agents 结合**. 允许条件委托 Planner / Generator，显式禁止委托 Healer。
  - `templates/e2e-command.md`（Step 5/6 注记 + Healer 护栏禁令）、`README.md`、`README.zh-CN.md`、`CHANGELOG.md`
- **fix(templates): 评审 16 项 findings 全量落地**. 修复护栏冲突、STOP 语义、selector 阶梯、主产物幂等、report 对齐。
  - `templates/e2e-command.md`、`templates/app-exploration.md`、`templates/test-plan.md`、`templates/report.md`、`templates/app-knowledge.md`、`templates/seed.spec.ts`、`src/commands/init.ts`（`generateTestPlanTemplate`）、`src/commands/update.ts`（同步相位）、`src/commands/editors/adapters/claude.ts`、`tests/init.test.ts`（+2）、`tests/update.test.ts`（+1）、`tests/editors.test.ts`（frontmatter 断言翻转）、`CHANGELOG.md`
- **fix(templates): e2e-command.md 三处修正 + 官方 MCP 工具条件注记**. 修三处内部矛盾与不可移植引用，补官方 MCP 工具的条件注记。
  - `templates/e2e-command.md`、`CLAUDE.md`、`CHANGELOG.md`
- **feat(init): `--agents` opt-in 安装官方 Playwright agents 快照**. 逐字安装 planner / generator / healer，归属按内容判定；doctor 新增 Vendored Agents 类目。
  - 新增 `templates/agents/`（3 快照 + SOURCE.md + manifest.json）、`src/commands/editors/agents.ts`；修改 `types.ts`（`optionalArtifacts(install)`）、`adapters/claude.ts`、`registry.ts`（`listOptionalArtifactPaths`/`installOptionalArtifacts`）、`removal.ts`（`removeOwnedVendoredAgents`）、`init.ts`、`uninstall.ts`、`update.ts`（`syncVendoredAgents`）、`doctor.ts`、`src/index.ts`
  - 新增 `tests/agents.test.ts`（25 用例）；`README.md`、`README.zh-CN.md`、`CLAUDE.md`（release checklist 打包校验）
- **docs: 澄清 `playwright-test` server 名来历（官方 init-agents 产物名，非自编）**. README 与 init 提示澄清 `playwright-test` 名为官方产物名，行为不变。
  - `README.md`、`README.zh-CN.md`、`src/commands/init.ts`（+1 提示行）、`CHANGELOG.md`

## [0.3.83] - 2026-09-01
- **docs(specs): 主 spec 追认 v0.3.81/0.3.82 行为（`sync-init-selection-spec`）**. 主 spec 追认两级预选与取消勾选移除语义，纯 spec 改动无代码变更。
  - `openspec/specs/init-tool-selection/spec.md`（归档时）、`tests/commands/init-preselect.test.ts`（+2）、`CHANGELOG.md`
- **docs(standards): §6 精简 + §2 两条互斥 🔴 删除**. §6 重写为 15 bullet（路由与交付合并）；§2 两条互斥 🔴 经裁决删除。
  - `employee-standards.md`、`AGENTS.md`、`CLAUDE.md`、`docs/script.js`、`tests/update.standards.test.ts`（+1 replace 分支用例）

## [0.3.82] - 2026-09-01
- **feat(init): 交互多选预选改用产物清单**. 按 `(configured)` 判定，零状态项目回退全检测；与 update/doctor 授权门控同源。
  - 新增 `src/commands/editors/configured.ts`（`isEditorConfigured`/`anyEditorConfigured`/`agentsFileHasMarkers`）；修改 `src/commands/init.ts`（两段式预选 + `Configured (pre-select):` 输出行）
  - 新增 `tests/commands/init-preselect.test.ts`（11 用例）；`tests/commands/init-deselect.test.ts`（mcp.json 残留场景翻转断言）
  - `README.md`、`README.zh-CN.md`

## [0.3.81] - 2026-08-31
- **BREAKING feat(init): 取消勾选的编辑器产物被移除**. 经整体确认移除该编辑器的命令/MCP/wrapper 产物；拒绝则仅跳过写入。
  - 新增 `src/commands/editors/removal.ts`（dry 枚举 `enumerateAdapterArtifacts` + 分部分删除小函数 `removeAdapterMcp`/`removeAdapterCommandArtifacts`/`removeClaudeLegacySkill`/`removeClaudeWrapper` + `cleanupEmptyDirs`）；修改 `src/commands/{init,uninstall}.ts`（init 新增 deselected-removal 阶段 + `InitDeps.confirm` 注入点；uninstall 按 section 复用原语，输出顺序不变）、`src/commands/editors/{project-rules,}.ts`（导出 `removeMarkersFromFile`）
  - 新增 `tests/editors-removal.test.ts`（13 用例）、`tests/commands/init-deselect.test.ts`（10 用例：确认/拒绝/run 级共享块/symlink/--tools/收敛与不收敛/pi 全局残留）；`tests/commands/uninstall-command.test.ts`（+characterization 保护网）
  - `README.md`、`README.zh-CN.md`

## [0.3.80] - 2026-08-31
- **feat: 测试凭据 git 忽略检测 + advisory 提示**. 未忽略时打印 advisory，不改写 `.gitignore`；`ignore` 升为直接依赖。
  - 新增 `src/shared/ignore-check.ts`、`tests/shared/ignore-check.test.ts`（10 用例：含 git 优先级顺序与「被排除目录内 negation 无效」两条 git 语义回归）；修改 `src/commands/{init,update}.ts`、`templates/credentials.yaml`、`tests/{init,update}.test.ts`（+7）；`dependencies` + `ignore@^7.0.7`（自 devDependencies 传递链升级为直接依赖——不升级则发布包运行时 `Cannot find module 'ignore'`）
  - `README.md`、`README.zh-CN.md`
- **fix(update): Summary 零授权行改为「No configured editors」**. 纯文案修正，替代「No supported editor detected」。
  - `src/commands/update.ts`、`tests/update.test.ts`（+1 源码守卫）
- **fix(init): Detected 仅作 TTY 预选信号，新增 `Selected editors:` 行**. `Selected editors:` 明示实际安装集。
  - `src/commands/init.ts`、`tests/init.test.ts`（+6 用例：--tools 抑制 Detected / 非 TTY fallback 双行 / TTY 覆盖预选 / `--tools none` / 无检测双 none 行 / --tools 扩展未检测编辑器）
  - `README.md`、`README.zh-CN.md`

## [0.3.79] - 2026-08-28
- **移除 DeepSeek Harness（dsh）编辑器支持**. 移除 dsh 支持（编辑器收窄为 6 个），保留退役清理与加回条件。
  - 删除：`src/commands/editors/adapters/dsh.ts`；修改：`src/commands/editors/{types,registry}.ts`、`src/commands/editors.ts`、`src/commands/{doctor,update,init,uninstall,index}.ts`
  - `tests/editors-cursor.test.ts`（自 editors-dsh-cursor 更名 + 退役清理 3 用例）、`tests/{editors,editors-tools,init}.test.ts`
  - `README.md`、`README.zh-CN.md`、`docs/index.html`

## [0.3.78] - 2026-08-28
- **专属标记命名空间 `OPENSPEC-PW:` + 存量自动迁移**. 防官方 openspec CLI 误删；doctor 检测块消失。
  - `src/shared/drift.ts`、`src/commands/editors/project-rules.ts`、`src/commands/update.ts`、`src/commands/doctor.ts`、`src/commands/init.ts`、`src/commands/editors.ts`
  - `tests/migrate-markers.test.ts`（新）、`tests/{editors,editors-dsh-cursor,update.standards,update,drift}.test.ts`、`tests/commands/doctor.test.ts`
  - `README.md`、`README.zh-CN.md`（共存注意事项）、根 `CLAUDE.md`/`AGENTS.md`（自吃狗粮迁移）

## [0.3.77] - 2026-08-28
- **前端信号分层检测 + monorepo workspace 感知**. 前端信号改分层检测并支持 workspace 成员扫描，修复 monorepo 漏装 MCP。
  - `src/shared/app-detect.ts`、`tests/shared/app-detect.test.ts`（+13 用例）、`README.md`、`README.zh-CN.md`

## [0.3.76] - 2026-08-28
### Changed
- **规范 review 修复（架构师二轮）**. 修 4 处：管道禁令扩到项目内已有文件、§6 补后端交付、内嵌补回「不重复堆」、锚标签纠错。
  - `employee-standards.md`、`AGENTS.md`、`docs/script.js`、`tests/docs-sync.test.ts`
- **新增 §6 测试与验证策略**. 单测命中才测、验收重心在集成层，覆盖义务与验收定义落地。
  - `employee-standards.md`、`docs/script.js`、`tests/docs-sync.test.ts`、`AGENTS.md`
- **精简 employee-standards（−20% token，零约束损失）**. 规范精简 163→130 行：删机器特定内容、合并小节、压缩工作流表；「未运行」升 🟡。
  - `employee-standards.md`、`docs/script.js`、`AGENTS.md`
- **编辑器写入授权收窄（领土语义）**. update 只维护已授权编辑器（命令工件为判据），未授权只提示 init；doctor 分档。
  - `src/commands/editors/types.ts`、`src/commands/editors/registry.ts`（`detectProjectAdapters` / `hasCommandArtifacts`）、`src/commands/editors/adapters/{pi,omp,dsh}.ts`、`src/commands/update.ts`、`src/commands/init.ts`、`src/commands/doctor.ts`
  - MCP 安装范围同步改「已授权编辑器」（原「检测到的编辑器」）；update 的前端 gate 静默跳过改为打印跳过说明行（对齐 init——修复「update 后 MCP 没装也没有任何解释」的排查黑洞）
  - `tests/update.test.ts`、`tests/update.standards.test.ts`（重写为新签名 + 标记即领土用例）、`tests/init.test.ts`、`tests/editors-tools.test.ts`、`tests/commands/doctor.test.ts`
  - `README.md`、`README.zh-CN.md`

## [0.3.75] - 2026-08-27
### Added
- **MCP 收敛为官方 test-runner server（playwright-test）**. MCP 收敛为单个官方 `playwright-test` server，uninstall 清历史条目，doctor 检查更新。
  - `src/shared/mcp.ts`、`src/shared/index.ts`、`src/commands/init.ts`、`src/commands/update.ts`、`src/commands/uninstall.ts`、`src/commands/doctor.ts`
  - `templates/e2e-command.md`
  - `tests/shared/mcp.test.ts`（+4）、`tests/init-mcp-scope.test.ts`（单 server 收敛 2 用例）、`tests/update.test.ts`（+1 源码守卫）、`tests/commands/uninstall.test.ts`（+2）、`tests/commands/doctor.test.ts`（镜像同步 +4）
  - `README.md`、`README.zh-CN.md`

### Changed
- **清理死代码（review 修复）**. 删除无调用者的 MCP helper 与测试块。
  - `src/shared/mcp.ts`、`src/shared/index.ts`、`tests/shared/mcp.test.ts`
- **CLAUDE.md CodeGraph 优先块措辞再优化**. CodeGraph 块改祈使句，8 个语义点保留。
  - `src/commands/editors/project-rules.ts`
- **employee-standards §0 约定下新增 OpenSpec 命令帮助行**. §0 补 OpenSpec 帮助命令行，锚 +2。
  - `employee-standards.md`、`docs/script.js`、`tests/docs-sync.test.ts`

## [0.3.74] - 2026-08-24
### Changed
- **`editors.ts` 拆分为 `editors/` 目录（纯重构，行为不变）**. `editors.ts` 拆为 `editors/` 目录，保留薄门面使 import 零改动。
  - `src/commands/editors.ts` — 1279 行 → 119 行门面
  - `src/commands/editors/` — 新增 12 个文件，最大 project-rules.ts 313 行
  - 第 N 个编辑器的新增模式定型：新增 adapters/<editor>.ts + registry 注册顺序一处
- **CI verify 矩阵扩展至三平台**. CI verify 扩到三平台 4 jobs，修 27 个 Windows 测试可移植性问题。
  - `.github/workflows/ci.yml`、8 个测试文件
- **依赖刷新 + build 脚本可移植化**. 依赖全量 in-range 升级，build 脚本改 Node 实现以兼容 Windows。
  - `package.json`、`package-lock.json`

### Added
- **`audit` / `update` 测试盲点清剿**. 补 audit / update 主函数测试，覆盖率缺口收窄。
- **`syncEmployeeStandards` 导出**（一行可见性变更）. 导出 `syncEmployeeStandards` 以便直测，无行为影响。
  - `src/commands/update.ts` — `function syncEmployeeStandards` → `export function syncEmployeeStandards`
  - `tests/commands/audit.main.test.ts`（新增）、`tests/commands/audit.test.ts`（+2）、`tests/update.standards.test.ts`（新增）

## [0.3.73] - 2026-08-19
### Added
- **`init` / `update` 末尾新增 CodeGraph 索引同步提示**. init/update 末尾按缺口提示 `codegraph sync` / `install`。
  - `src/commands/init.ts` — codegraph 提示块扩展 `else if` 分支
  - `src/commands/update.ts` — Summary 末尾（Restart 提示后）追加 codegraph 提示
- **`doctor` 新增 CodeGraph 检查项 + `init`/`update` 提示缺口化 + `uninstall` 清理提示**. doctor 新增 CodeGraph 三项检查，四个命令共用检测模块。
  - `src/shared/codegraph.ts`（新增）、`src/shared/index.ts`
  - `src/commands/doctor.ts`、`src/commands/init.ts`、`src/commands/update.ts`、`src/commands/uninstall.ts`
  - `tests/shared/codegraph.test.ts`（新增）、`tests/commands/doctor.test.ts`、`tests/init.test.ts`、`tests/update.test.ts`、`tests/commands/uninstall.test.ts`
- **CLAUDE.md 工作流提示**. CLAUDE.md wrapper 补「优先用 OpenSpec 工作流」提示。
  - `src/commands/editors.ts`
- **CLAUDE.md CodeGraph 优先块文案精简**. CodeGraph 块压到约 100 字，语义点不变。
  - `src/commands/editors.ts`

## [0.3.72] - 2026-08-18
### Changed
- **employee-standards 删除 §2 上下文管理**. 删除 §2 上下文管理整节，后续章节重编号并同步交叉引用；章节计数 8→7。
  - `employee-standards.md`、`docs/script.js`、`tests/docs-sync.test.ts`
- **`editors.ts` 引入 `defineAdapter` 工厂**. 7 个适配器改用 `defineAdapter` 工厂，行为不变，可读性提升。
  - `src/commands/editors.ts` — 新增 `EditorAdapterInit` interface + `defineAdapter` 函数；7 个适配器重写
- **`coverage` 末尾补 `checkForUpdate`**. `coverage` 末尾补 `checkForUpdate`，与其余交互命令对齐；`flake` 故意不加。
  - `src/index.ts` — `coverage` action 末尾追加 `await checkForUpdate(pkg.version);`；`flake` 注释说明跳过原因

### Added
- **`migrate.ts` 单测补全**. 132 行迁移函数补 7 个用例覆盖全部分支。
  - `tests/commands/migrate.test.ts`（新增 7 用例）

### Fixed
- **`docs/index.html` quickstart 第 03 步命令漂移修复**. quickstart 命令补 `--scope project` 并标为可选。
  - `docs/index.html` — quickstart 第 03 步命令 + label 改"可选" + 小字注释

## [0.3.71] - 2026-08-18
### Added
- **`openspec-pw init` 无前端项目引导提示**. 无前端信号时打印两行引导建议，不影响生成行为。
  - `src/shared/app-detect.ts` — 新增 `hasFrontendSignal`（`boolean | null`：null = 无 package.json 跳过检测），框架关键词常量与 `frameworkDefaultPort` 同模块并注释关系
  - `src/commands/init.ts` — 生成前检测 + Summary 提示（灰色，与 Next steps 同格式）
  - `tests/shared/app-detect.test.ts` / `tests/init.test.ts` — 信号匹配（含 vitest 不误命中、monorepo 下探）与提示输出用例
  - `README.md` / `README.zh-CN.md` — init 行为说明补充一行
- **`audit` / `explore` 的 BASE_URL 解析统一走 `detectAppServer` 检测链**. 两个命令统一走 `detectAppServer` 检测链，CLI 兜底字面量收敛到一处。
  - `src/commands/audit.ts` — `getSitemapRoutes(projectRoot)` 改用 `detectAppServer`（导出以便测试）
  - `src/commands/explore.ts` — `parseExplorationFile` 导出 + `baseUrl?: string`；新增导出 `resolveExploreBaseUrl`
  - `tests/commands/audit.test.ts`（新增 4 用例）、`tests/commands/explore.test.ts`（新增 6 用例）——两命令首次测试覆盖
  - `openspec/specs/cli/base-url/spec.md` — 新增 capability 契约（env > 文件 > 检测 > 兜底）
- **Playwright MCP 仅在有前端信号时自动安装**. MCP 仅在前端信号为真时自动安装，纯 API 项目跳过并说明。
  - `src/commands/init.ts` — `frontendSignal` 上移 + MCP 步骤 gate + 跳过说明
  - `tests/init-mcp-scope.test.ts` — fixtures 补前端信号 package.json；新增 gating 用例 3 个（纯 API 跳过 / 无 package.json 跳过 / 前端照装）
  - `README.md` / `README.zh-CN.md` — MCP 段落补充"检测到前端信号时自动安装"
- **Deploy Docs 工作流双站部署**. Pages 部署后追加 Cloudflare Pages 直传，secrets 未配置时跳过。
  - `.github/workflows/pages.yml`

### Fixed
- **release 脚本 badge commit message 版本号取旧值**. 版本号改为动态读取，commit message 不再显示旧版本。
- **新增 `deploy:docs` 脚本固定 wrangler 版本**. 固定 `wrangler@4.119.0` 恢复 OAuth 部署。
  - `package.json`
- **CLAUDE.md 为 symlink 时 init/update 覆盖 AGENTS.md 标准**. CLAUDE.md 为 symlink 时跳过写入，避免覆盖 AGENTS.md。
  - `src/commands/editors.ts`、`src/commands/update.ts`、`src/commands/doctor.ts`
  - `tests/editors.test.ts` — symlink 场景 2 用例（skip on win32）+ update/doctor 源码守卫 2 用例
- **`--no-skill` 不再静默跳过标准漂移检查**. `--no-skill` 只跳过命令/模板安装，标准同步照常执行。
  - `src/commands/update.ts`
- **docs/script.js 内嵌标准一致性测试**. 新增 16 个锚点用例，内嵌副本漂移即失败。
  - `tests/docs-sync.test.ts`
- **release 自动归档 CHANGELOG**. release 自动把 `[Unreleased]` 归档为版本段。
  - `scripts/bump-docs.js`、`package.json`
- **doctor 检出旧版全局 playwright MCP 残留**. doctor 检出全局残留并给出清理命令。
  - `src/commands/doctor.ts`

## [0.3.69] - 2026-08-17

### Added
- **`openspec-pw init --tools` 编辑器选择（补回）**. `--tools` 编辑器选择恢复：all / none / 列表与 TTY 多选，非 TTY 回退检测。
  - `src/index.ts` — `init` 命令注册 `--tools`；action 捕获 init 抛错打印并 `exit(1)`
  - `src/commands/editors.ts` — `resolveToolsArg` 纯函数与 `getAllAdapters()`；`installCommand` 自动建目录使未检测编辑器可装
  - `src/commands/init.ts` — `InitOptions.tools`、`InitDeps`（prompt/isTTY/homeDir 注入）、`promptSelectEditors`；移除 `detected.length === 0` 提前 return
  - `package.json` — 新增依赖 `@inquirer/prompts`
  - `tests/editors-tools.test.ts`、`tests/init.test.ts` — `resolveToolsArg` 13 个用例 + `--tools` 分支/交互注入共 10 个用例
  - `README.md` / `README.zh-CN.md` —「Selecting Editors on Init / 初始化时选择编辑器」一节
- **Claude Code 的 Playwright MCP 改为 project scope**. Claude Code MCP 改项目级（写 `.mcp.json`），不再碰全局配置。
  - `src/commands/editors.ts` — `claudeAdapter` 三方法（`isMcpInstalled`/`installMcp`/`removeMcp`）；删除废弃的 `claudeMcpOutputIncludes`
  - `src/commands/init.ts` — MCP 安装失败时手动命令提示含 `--scope project`，并提示旧 CLI 升级
  - `tests/editors-claude-mcp.test.ts`（新增 6 用例）、`tests/init-mcp-scope.test.ts`（新增 2 用例）、`tests/shared/mcp.test.ts`、`tests/commands/doctor.test.ts`、`tests/commands/uninstall.test.ts` — 全部按文件读取行为重写
  - `README.md` / `README.zh-CN.md` — MCP 段落 + 迁移说明 + First-Time Setup 表；编辑器计数适配 dsh（6→7）

### Fixed
- **`--tools` 帮助文本遗漏 `dsh`**. 帮助文本补 `dsh`。
  - `src/index.ts`

## [0.3.68] - 2026-08-16

### Added
- **DeepSeek Harness (dsh) 支持**. 新增 dsh 适配器（skill 形态，无 MCP），编辑器扩为 7 个。
  - `src/commands/editors.ts` — `EditorId` 扩为 7 个、`hasDsh` / `formatDshCommand` / `getDshCommandPath` / `dshAdapter`
  - `src/commands/init.ts` / `doctor.ts` / `update.ts` — 检测列表、无编辑器提示、`hasCommand` 判定同步 dsh skill 路径
  - `tests/editors.test.ts` — 新增 dsh 用例；既有 detectAdapters 全量用例扩为 7 个
  - `README.md` / `README.zh-CN.md` — 编辑器支持、init 检测、doctor 表、架构树同步

## [0.3.67] - 2026-08-12

### Added
- **`openspec-pw init --tools` 编辑器选择**. 新增 `--tools` 编辑器选择（all / none / 列表 + TTY 多选），非 TTY 回退检测。
  - `src/index.ts` — `init` 命令注册 `--tools`；action 捕获 init 抛错打印并 `exit(1)`（原未知 id 场景 exit 0）
  - `src/commands/editors.ts` — 新增 `resolveToolsArg` 纯函数与 `getAllAdapters()`；`installCommand` 已自动建目录使未检测编辑器可装
  - `src/commands/init.ts` — `InitOptions.tools`、`InitDeps`（prompt/isTTY/homeDir 注入）、`promptSelectEditors`；移除 `detected.length === 0` 提前 return（原 0 检测连脚手架都不生成）
  - `package.json` — 新增依赖 `@inquirer/prompts`
  - `tests/editors-tools.test.ts` — `resolveToolsArg` 13 个用例；`tests/init.test.ts` — `--tools` 分支 + 交互注入共 10 个用例
  - `README.md` / `README.zh-CN.md` — CLI 注释、Usage「Selecting Editors on Init / 初始化时选择编辑器」一节

### Changed
- **employee-standards 新增「工具调用纪律（防循环）」**. §3 补工具调用防循环纪律。
- **init/update 对裸 `@AGENTS.md` 的 CLAUDE.md 加提示**. 裸 `@AGENTS.md` 时提示可删除该行重跑 update。
  - `src/commands/editors.ts` — `installClaudeWrapper` 裸导入分支
  - `src/commands/update.ts` — standards 相位漂移检查

### Fixed
- **release 脚本 commit message 变量未展开**. 单引号改双引号，commit message 变量正常展开。
  - `package.json`

## [0.3.66] - 2026-08-11

### Added
- **Pi 与 Oh My Pi (omp) 支持**. 新增 Pi / omp 适配器，编辑器扩为 6 个。
  - `src/commands/editors.ts` — `EditorId` 扩为 6 个、接口新增 `supportsMcp`、Pi / omp 适配器
  - `src/shared/mcp.ts` — `supportsMcp:false` 的适配器跳过全部 MCP 相位（Pi 无 MCP 客户端，探索走 `openspec-pw explore`）
  - `src/commands/doctor.ts` — MCP 分类对 Pi 记录 `ok:true` 信息性检查（不阻断 exit code）
  - `tests/editors.test.ts` — 新增 21 个 pi/omp 用例；既有 detectAdapters 用例注入 fake home 防环境依赖
  - `README.md` / `README.zh-CN.md` — 编辑器支持、init 检测、doctor 表、架构树同步

### Changed
- **CLAUDE.md wrapper 沉淀官方依据**. JSDoc 与 README 记录 `@AGENTS.md` 的官方加载依据。
  - `src/commands/editors.ts` — `claudeWrapperStandardsContent` JSDoc 记录契约
  - `README.md` / `README.zh-CN.md` — AGENTS.md 加载机制补充官方依据

## [0.3.65] - 2026-08-08

### Added
- **docs 网页版内嵌标准同步**. 内嵌副本补齐两条 🔴 并删残留行。
  - `docs/script.js`
- **employee-standards 补齐 6 条工程选型/架构原则**. §1/§4 补 6 条选型与架构原则，其中 3 条 🔴。
  - `employee-standards.md`

### Changed
- **employee-standards 收敛去重**. §2/§3/§5 重复规则改为单一事实源。

## [0.3.64] - 2026-08-06

### Added
- **`openspec-pw doctor` Sync 分类**. doctor 新增 Sync 分类，检测标记段与模板漂移，未初始化项目不阻断。
  - `src/shared/drift.ts` — 新增纯函数（提取 OPENSPEC 段、内容相等比较、定位本地已装包模板，零网络）
  - `src/commands/doctor.ts` — 新增 Sync 分类 + 初始化闸门
- **employee-standards.md 新增 §7「浏览器验证证据链」**. 新增 §7 浏览器验证证据链，明确证据标准与提交前实跑。
  - `employee-standards.md`、`docs/script.js`（ZH + EN 内嵌标准）

### Changed
- **`openspec-pw update` 改为漂移感知**. update 先比较内容，一致时 no-op，不一致才覆盖并提示。
  - `src/commands/update.ts` — standards/commands 相位漂移判断
  - `src/commands/editors.ts` — 新增 `readOpenSpecBlock` / `blockMatchesExpected`，导出 `claudeWrapperStandardsContent`
  - `tests/drift.test.ts` — 新增纯函数测试；`tests/update.test.ts` / `tests/editors.test.ts` / `tests/doctor.test.ts` 扩展

### Fixed
- **`--no-mcp` 未注册 bug**. 补注册 `--no-mcp` 并在自重启时转发。
- **漂移判断边缘情况（code review 确认 7 个 bug）**. 修 7 个漂移判断 bug（CRLF、单边 marker、无 marker 等）。
  - `src/shared/drift.ts`、`src/commands/editors.ts`、`src/commands/update.ts`、`src/commands/doctor.ts`

## [0.3.63] - 2026-08-05

### Changed
- **CodeGraph 规则升级为「默认第一步」**. CodeGraph 规则升级为默认第一步，并写入 CLAUDE.md。

## [0.3.62] - 2026-08-05

### Changed
- **CodeGraph 优先规则改为引导式，不再禁止内置工具**. 规则改为引导式，不再禁止内置工具。

## [0.3.61] - 2026-08-05

### Added
- **CodeGraph 优先规则置顶员工标准**. 新增文首 CodeGraph 优先节，§4 改为引用。
- **移除 §3 架构 Invariants**. 删除项目特定 Invariants 节并重编号。

## [0.3.60] - 2026-07-31

### Added
- **Cursor editor support**. `openspec-pw init` auto-detects Cursor (`.cursor/` directory) alongside Claude Code, OpenCode, and Cline.
  - Dual install: `.cursor/commands/opsx-e2e.md` (plain markdown, `$1` change name) + `.cursor/skills/opsx-e2e/SKILL.md` (`disable-model-invocation: true`)
  - Playwright MCP merged into `.cursor/mcp.json` (`mcpServers.playwright`); shared `mcpServers` JSON helpers also used by Cline
  - `EditorAdapter.extraArtifacts` so install/uninstall/doctor share a dual-file contract
  - `doctor` reports Cursor command + skill readiness; `update` `hasCommand` recognizes Cursor paths
  - `README.md`, `README.zh-CN.md` — Cursor usage, prerequisites, architecture
  - `docs/index.html`, `docs/style-sections.css`, `docs/llms.txt` — Editors section (four assistants), hero/prereq/workflow copy, 2×2 grid
  - `package.json` — description + keywords updated for multi-editor support

## [0.3.59] - 2026-07-31

### Added
- **Cline editor support**. `openspec-pw init` now auto-detects Cline (`.cline/` or `.clinerules/`) and installs the `/opsx-e2e` skill and Playwright MCP.
  - `src/commands/editors.ts` — new `clineAdapter` (id `"cline"`), `formatClineCommand`, `getClineCommandPath`, `hasCline`; `.cline/mcp.json` read/write helpers; registered in adapter registry
  - `src/commands/init.ts` — detection prompt and MCP error messages updated for three editors
  - `src/commands/update.ts` — `hasCommand` check includes `.cline/skills/opsx-e2e/SKILL.md`
  - `src/commands/doctor.ts` — fallback hint lists all three editors
  - Cline conventions: skill at `.cline/skills/opsx-e2e/SKILL.md` (YAML frontmatter `name`+`description`, body rewritten `/opsx:`→`/opsx-`), MCP at `.cline/mcp.json` (`mcpServers` structure), `AGENTS.md` auto-detected natively (no wrapper file)
  - `tests/editors.test.ts` — 25 new Cline tests (adapter metadata, detection, command path/format, MCP CRUD, installCommand)
  - `tests/smoke.test.ts` — Cline added to `installCommand` and dist-exports checks
  - `README.md`, `README.zh-CN.md` — Cline added to supported editors, usage, prerequisites, architecture diagram

## [0.3.57] - 2026-07-16

### Changed
- **`openspec-pw doctor` checks expanded by 5 items.** Adds checks for Playwright config, browsers, specs, tests directory and Node engines.
  - **Playwright Config** — verifies `playwright.config.ts/.js/.mjs/.mts` exists (required; missing blocks all tests)
  - **Playwright Browsers** — verifies Chromium binary is downloaded via `playwright.chromium.executablePath()` (required; CLI may be installed while browsers are not)
  - **OpenSpec Specs** — counts `.spec.md` files in `openspec/` (optional warning; empty directory is valid for fresh projects)
  - **Tests Directory** — verifies `tests/playwright/` directory exists (required; missing means no test files can be generated)
  - **Node.js Engines** — validates current Node version against `package.json` `engines.node` (optional warning; mismatches cause cryptic runtime errors)
  - `src/commands/doctor.ts` — new checks, `OPTIONAL_NAMES` set for precise required/optional classification
  - `tests/commands/doctor.test.ts` — 7 new test cases covering all new items (225 total)
  - `README.md` — updated doctor CLI description to list covered areas

## [0.3.56] - 2026-07-12

### Removed
- **`init --seed` flag removed (BREAKING)**. Removed `--seed`; re-run init after deleting `seed.spec.ts` achieves the same.
  - `src/index.ts` — removed `--seed` option
  - `src/commands/init.ts` — removed `seed` from `InitOptions` and `generateSeedTest` `force` parameter
  - `README.md`, `README.zh-CN.md` — removed `--seed` from CLI description
- **`openspec-pw run <name>` command removed (BREAKING)**. Removed the never-validated `run` command; users run `npx playwright test` directly.
  - `src/commands/run.ts` — deleted (346 lines)
  - `src/index.ts` — removed command registration
  - `src/commands/migrate.ts` — updated verify hint to point at `/opsx:e2e` instead of `openspec-pw run`
  - `src/commands/init.ts` — removed `openspec-pw run` line from install summary
  - `templates/github-workflow.yml` — CI now calls `npx playwright test` directly
  - `templates/e2e-command.md` — Step 9 now documents `npx playwright test`
  - `templates/playwright.config.ts` — comment updated to reference `/opsx:e2e Healer`
  - `tests/run.test.ts`, `tests/commands/run.test.ts` — deleted
  - `tests/smoke.test.ts` — removed `run` import, `--help` check, `run --help` test, and `dist/commands/run.js` from critical-package-files list
  - `README.md`, `README.zh-CN.md` — removed from CLI list and Architecture tree
  - `docs/llms.txt` — removed from command list

### Changed
- **Docs site: removed decorative clutter**. Removed two hero background decoration layers.
  - `docs/index.html`, `docs/style-base.css` — removed two decoration layers
- **Docs site: removed hero CLI demo**. Removed the fabricated CLI transcript from the hero.
  - `docs/index.html`, `docs/style-sections.css` — removed `.cli-demo` block (124 lines)

## [0.3.55] - 2026-07-12

### Changed
- **Employee standards: frontend UI design trio**. Added the frontend-design / ui-ux-pro-max / web-design-guidelines skill trio to §4.
  - `employee-standards.md` — new 🟡 rule
  - `docs/script.js` — ZH + EN templates synced
- **Employee standards: agent-reach priority upgraded**. Promoted `agent-reach` to 🟡 in §4.
  - `employee-standards.md`, `docs/script.js` — synced

## [0.3.52] - 2026-07-06

### Fixed
- **`openspec-pw update`: AGENTS.md not created on first run after upgrade**. After the CLI update, update re-executes the freshly installed binary so post-CLI steps use the latest code.
  - `src/commands/update.ts` — re-execution block after CLI update

### Changed
- **CI: 1500-line max per source file**. CI fails when a scanned source file exceeds 1500 lines.
- **Deploy Docs auto-retry**. Pages deploy retries transient failures via `gh api` and re-triggers the workflow.
  - `.github/workflows/pages.yml` — `continue-on-error` + retry step (env-var based, no Actions injection)
- **Employee-grade standards: 1500-line rule**. Added to `employee-standards.md` §1 and the `docs/script.js` CLAUDE.md templates (ZH + EN).

### Added
- **Tests for `cleanProjectRules`**. Added 9 unit tests covering cleaning, idempotency, CRLF, and no-op cases.
  - `tests/editors.test.ts` — 233 → 242 tests

## [0.3.51] - 2026-07-05

### Changed
- **`editors.ts`: AGENTS.md becomes the standards SSOT**. CLAUDE.md becomes a thin `@AGENTS.md` wrapper; `opencode.jsonc` registers AGENTS.md; old-format CLAUDE.md migrates on install.
  - `src/commands/editors.ts` — `installProjectRules` rewritten; new `installClaudeWrapper`; `installProjectClaudeMd` renamed to `installOpenSpecBlock`; `cleanProjectRules` extracted to `removeMarkersFromFile`

### Fixed
- `installOpenSpecBlock`: trim `standardsContent` in create/append paths (was only trimmed in update path) — eliminates double blank lines around the `@AGENTS.md` wrapper
- `removeMarkersFromFile`: restore `\s*` capture + `\n{3,}` collapse so cleaned files don't accumulate 3+ blank lines around the removed block
- `installClaudeWrapper`: support CRLF line endings (`@AGENTS.md\r`) so the no-op guard works on Windows-authored CLAUDE.md
- `cleanProjectRules`: use `adapter.projectRulesPath` instead of hardcoding `CLAUDE.md`

## [0.3.50] - 2026-07-05

### Added
- **Cloudflare Web Analytics** on the docs site. Adds a deferred beacon script with SRI hash + `crossorigin="anonymous"` to `docs/index.html`. No cookies, no PII.
  - `docs/index.html` — `<script data-cf-beacon>` in `<head>`

## [0.3.49] - 2026-07-05

### Added
- **AI Coding Assistants section** on the docs site — Claude Code and OpenCode side-by-side, each with icon, command and feature list. Nav gains an "Editors" link.
- **Artistic background layers** on the docs site: film grain, Vercel-style grid, aurora gradient, amber glow and an animated 4-blob mesh gradient.
- **Stripe/Cursor-grade design polish** on the docs site: 500-weight display type, tabular numerals, glassmorphism cards, hairline borders, magnetic CTA, scroll reveal, shimmer hover.
- **Split `docs/index.html`** into `index.html` + `style-base.css` + `style-sections.css` + `style-extra.css` + `script.js`. GitHub Pages compatible.
- **`agent-reach` rule** added to `employee-standards.md` §4 and both `docs/script.js` CLAUDE.md templates: prefer `agent-reach` skill for web research to avoid WebFetch/WebSearch anti-bot blocks.

### Fixed
- 8 stale `max-width: 1160px` values upgraded to `1200px` for consistency with the new layout width.
- Duplicate `.section` CSS rule removed (was defined in both `style-base.css` and `style-sections.css`).
- gstack references fully removed from active files (only CHANGELOG historical entries remain).

## [0.3.48] - 2026-07-04

### Changed
- **Lazy CLI startup** continued: command modules loaded via dynamic `import()` on first use. `--help` loads only `commander`.

### Fixed
- README "How It Works" closed an unclosed code block and escaped a pipe in a template table; inline comments moved after code to avoid heading-like rendering.

## [0.3.47] - 2026-07-04

### Added
- **Temp file management rule** (`employee-standards.md` §7): non-source temp files go in `tmp/` at the project root, with timestamped names; mirrored into the ZH/EN templates.
  - `employee-standards.md` — new §7
  - `.gitignore` — `tmp/` ignored, `tmp/.gitkeep` tracked
  - `docs/script.js` — CLAUDE_MD_ZH + CLAUDE_MD_EN

## [0.3.46] - 2026-07-01

### Added
- **`openspec-pw coverage [change-name]`**: new command for spec–test coverage analysis. Reports per-change coverage, uncovered scenarios, orphaned tests and recommendations; supports `--json`.
  - `src/commands/coverage.ts` — core analysis (scenario parsing, test case parsing, L1-L5 matching, route extraction, report rendering)
  - `src/index.ts` — registered as lazy-imported command
- **`openspec-pw flake [change-name]`**: new command for flake detection. Detects networkidle, late route registration, storageState leakage and conflicting scopes; supports `--json` and `--gate`.
  - `src/commands/flake.ts` — core detection (regex, line-ordering, and heuristic analyzers)
  - `tests/commands/flake.test.ts` — 25 unit tests covering all detectors and report helpers

### Fixed
- `openspec list --json` returns `{"changes": [...]}` format in openspec v1.4.1; `getChangeNames` in both `audit` and `coverage` commands now handles the wrapped format in addition to the legacy formats
- `/opsx-e2e` not responding in OpenCode: compressed `e2e-command.md` template from 1173 to 313 lines (75%); the 65KB template exceeded OpenCode's config output size limit, causing the command to register silently but never match. Simplified structure with all decision logic, Healer phases, and guards preserved.

### Changed
- **CLI startup time reduced 93%**: command modules load via dynamic `import()` in action handlers; `--help` loads only `commander` (~0.17s vs ~2.3s). ESM cache removes repeat-call overhead.

## [0.3.45] - 2026-06-30

### Fixed
- `openspec-pw explore`: `## Exploration Failures` section in `app-exploration.md` is now replaced on re-run instead of duplicated (stale tables on every invocation).

### Changed
- `openspec-pw doctor`: Node < 22 reports `⚠ Node < 22 deprecated by GitHub Actions; recommend Node 22+` inline.
- `openspec-pw audit`: when sitemap fetch fails or no `BASE_URL` is set, an explicit note is shown explaining the route coverage check was skipped (previously silent skip).
- `openspec-pw explore`: dropped the fake "worker N" abstraction; routes now run sequentially in a single browser with honest output. `--parallel` flag is kept for backward compat but ignored.

## [0.3.44] - 2026-06-29

### Added
- **App server auto-detection**: generated `playwright.config.ts` detects `BASE_URL` from env, package script, Vite config, `.env*` and framework defaults.
- **Doctor app diagnostics**: `openspec-pw doctor` now reports detected dev script, detected base URL, and a non-blocking reachability check so `webServer` timeouts are easier to diagnose.
- **Existing config patch hints**: `openspec-pw init` now prints recommended checks when `playwright.config.ts` already exists instead of silently skipping all config guidance.
- **OpenCode support** (SST): auto-detected during `init` when `.opencode/` exists; installs `/opsx-e2e <change-name>` at `.opencode/commands/opsx-e2e.md`, with `/opsx:` rewritten to `/opsx-`.
- **EditorAdapter pattern**: multi-editor architecture with `claudeAdapter` and `opencodeAdapter`; future editors need only a new adapter.
- **Project rules routing**: `installProjectRules` writes standards to `CLAUDE.md` (Claude Code or both editors) or `AGENTS.md` (OpenCode only), and sets `opencode.jsonc.instructions`.

### Changed
- `seed.spec.ts` and `pages/BasePage.ts` now use Playwright `use.baseURL` when `BASE_URL` env is unset, so auto-detected ports work without duplicating the URL in every generated test helper.
- Internal TypeScript API change: `isPlaywrightMcpInstalled` / `ensurePlaywrightMcp` / `removePlaywrightMcp` now take an `EditorAdapter` first argument. This affects source consumers only; CLI behavior is unchanged.
- Added `jsonc-parser` for safe `opencode.jsonc` editing (preserves comments and formatting while merging MCP + `instructions` entries).

## [0.3.35] - 2026-06-10

### Added
- **Version update hint**: CLI checks npm once per 24 hours and prints a one-line upgrade hint.
### Changed
- **Unified `execFile` style**: replaced remaining `execSync` calls with `execFileSync` + args + `needsShell`.

### Fixed
- **Removed redundant `bin/openspec-pw` shell wrapper**: removed the wrapper that caused npm publish warnings.

## [0.3.34] - 2026-06-09

### Fixed
- **Windows: `spawn EINVAL`** — fixed by `shell: true` instead of a `.cmd` suffix.

## [0.3.33] - 2026-06-09

### Fixed
- **Windows: `spawn npm ENOENT`** — added cross-platform `needsShell` and applied it to all `execFile` calls.
- `src/commands/update.ts`: pass npm paths as arg arrays, bind `err` in every catch, add version-shadow self-check.
- `src/commands/init.ts`, `src/commands/doctor.ts`: migrated `npx ... --version` calls to `execFileSync` with arg arrays.
- Documentation install commands: all install references pinned to `@latest`.

### Changed
- `openspec-pw init`: removed `--no-seed` (breaking for scripts that pass it); use `--seed` or delete the seed file.
- gstack is no longer a hard prerequisite; docs list it as optional.
- `templates/e2e-command.md` rewritten to be tool-agnostic; removed gstack-specific shell calls.
- `employee-standards.md` §0 was tightened: removed the redundant E2E prerequisite line.

## [0.3.31] - 2026-06-04

### Fixed
- `docs/index.html`: fixed the "1 安装步骤" badge selector leak.
- `docs/index.html`: re-centered the `CLAUDE.md 一键配置` section header.
- `docs/`: removed stale `vision-check`, added `run` and `explore` to CLI lists, tightened `doctor` description.
- `package.json`: release now commits the badge update.
- `.gitignore`: fixed workflow un-ignore rules so `.github/workflows/ci.yml` is tracked.

### Changed
- `docs/index.html`: a11y + SEO pass; Lighthouse 90/100/80/50 → 100/100/100/100.
- `docs/index.html`: hero card replaced with a 4-KPI dashboard.
- `docs/index.html`: quickstart terminal now shows the real install sequence.
- `docs/index.html`: GitHub button gained the octocat icon.
- `docs/index.html`: spacing pass.
- `docs/index.html`: synced the `config.yaml` rule into the one-click template.
- `.github/workflows/`: opted into Node 24 action runtime ahead of the Node 20 deprecation.

## [0.3.30] - 2026-06-04

### Changed
- Migrated E2E command content from `.claude/skills/openspec-e2e/SKILL.md` to `templates/e2e-command.md` — `init` and `update` now read from the template instead of the deleted SKILL file
- Removed `installSkillTemplates`, `syncSkillTemplates`, `installSkill`, `extractSkillBody` — all SKILL-related dead code
- `update`: command content now read from `templates/e2e-command.md` in tarball instead of SKILL.md
- `update`: init detection now checks `.claude/commands/opsx/e2e.md` instead of SKILL.md
- `uninstall`: legacy skill directory removal labeled as backward-compat cleanup
- `employee-standards.md`: restructured into 6 sections (§0–§5), 127 → 81 lines
  - §0 Applicability (new): project config entry + E2E toolchain prereqs
  - §1 Code Quality (was §2): folded `lint:fix` tip from "Error Handling" into "every step has verifiable exit criteria"
  - §2 Context Management (was §3): added "no cross-change edits" sub-rule; condensed "OpenSpec phase isolation" (3 sentences → 1)
  - §3 Large-Scale Tasks (was §4): tightened 200-line gate from "prefer" to "must"
  - §4 Tool Constraints & Edit Safety (was §5): condensed "Security" spec to 3 AI-behavior rules (secrets + placeholders + log hygiene)
  - §5 Production Workflow (was §6): collapsed 8-step diagram to 1-line chain; `/ship → /retro` replaced with `/opsx:archive`
- `employee-standards.md`: removed "§1 Browser Constraints" — Chrome MCP is also a valid browser tool, no longer mandating gstack
- `docs/index.html`: synced webpage CLAUDE.md one-click config to new file content
  - Removed `## 错误处理指导` section
  - Condensed `## 安全规范` (secrets + placeholders + log hygiene)
  - Added `lint:fix` hint to `## 代码质量`
  - `## 大规模任务` "尽量使用" → "必须走" + added `(/opsx:propose)` + "禁止直接修改"
  - Added `## 安全规范` to JS const `CLAUDE_MD_ZH` (the version users actually see at runtime)

### Removed
- `.claude/skills/openspec-e2e/` directory — no longer shipped or installed
- `src/commands/mcpSync.ts` — dead code (SKILL.md sync, never called after removal)
- Related test cases for removed functions

## [0.3.24] - 2026-04-22

### Fixed
- `vision-check`: `analyzeScreenshot` API body now uses `effectivePrompt` consistently (was redundantly recomputing `selectVisionPrompt`)
- `vision-check`: HTML report screenshot path extraction uses `basename()` instead of `split("/").pop()` — fixes Windows compatibility
- `vision-check`: `screenshotHash` now computed once in `analyzeScreenshot` and passed to cache functions (was reading file 3x)
- `vision-check`: `DIFF_PROMPT` hardcoded Chinese → now has ZH/EN versions selected by model name (matching `VISION_PROMPT` behavior)
- `vision-check`: HTML report deduplicates same-name screenshots with sequential suffix; diff file lookup uses original basename (not deduplicated name)
- `vision-check`: `saveBaseline` viewport mode now includes viewport name in filename (`dashboard-mobile-baseline.png` vs `dashboard-baseline.png`); diff mode matching path updated accordingly
- `vision-check`: HTML report VLM output (element, description, position) now HTML-escaped to prevent potential XSS
- `vision-check`: Removed misleading "Auto-resize" comment in dimension mismatch path (code does not resize)
- `ollama.ts`: Removed unused `PixelDiffRegion` interface

### Added
- `vision-check`: `--threshold` validation (0–1 range, exits with code 2 on invalid)
- `vision-check`: Pre-flight validation — exits with error if neither `--screenshots` nor `--url + --viewport` is provided
- `.gitignore`: Added `.openspec-pw/vision-cache/` to prevent cached VLM results from being committed

## [0.3.23] - 2026-04-22

### Fixed
- `employee-standards.md` Section 2: 静态验证改为语言检测——扫描项目根目录源码文件扩展名检测主语言（.py→ruff+mypy, .ts/.tsx→ESLint+tsc, .go→gofmt+vet），不依赖特定目录名或配置文件
- `employee-standards.md` Section 3 & 4.4: 统一引用"对应语言 lint + typecheck"，替代写死的 ESLint/tsc
- `employee-standards.md` Section 5: 新增"禁止脚本改文件"规则——修改源码只能使用内置编辑工具，格式化工具（ruff fmt、prettier）除外
- `employee-standards.md` Section 5: 搜索规则补充排除目录（node_modules/、vendor/、__pycache__ 等），调试依赖时除外
- `employee-standards.md` Section 6: E2E 步骤补充注——Healer 需要 Playwright 环境，非 Node.js 项目参考各自语言集成
- `.claude/skills/openspec-e2e/SKILL.md`: 明确 scope 为 Node.js + TypeScript + Playwright 项目；Step 4 前增加 gstack 可用性检查（不可用则 STOP 并提示安装）；Step 8 BASE_URL 检测扩展支持 Python (pyproject.toml/uvicorn) 和 Go (main.go/.env)

### Added
- `employee-standards.md` Section 3: Add **上下文压缩恢复后** rule — after context compression in Apply phase, must check `git status` and re-read `proposal.md` + `tasks.md` before continuing

## [0.3.22] - 2026-04-22

### Changed
- `employee-standards.md` Section 4: Restructured implementation phase with 4 new subsections:
  - **4.1 变更边界检查**: Before/during/after scope validation against proposal.md
  - **4.2 任务类型区分**: Build/Verify/Dependent task completion criteria
  - **4.3 依赖链检查**: Check predecessor status before marking dependent tasks
  - **4.4 自动化 Gate**: Auto-run lint + typecheck, fail-fast
  - **4.5 Verify 强制化**: Must pass verify before marking complete
- Removed redundant "5. 自审" section (covered by 4.5)
- Renumbered workflow steps (removed old step 5, E2E now step 5)

## [0.3.19] - 2026-04-19

### Changed
- `employee-standards.md` Section 2: Refined code quality principles — "Surgical Changes" (only modify what's asked, clean up own mess), "Simplicity" (50-line solution in 50 lines, not 200), explicit search rule (Grep + Glob, scope defaults to all source types)
- `employee-standards.md` Section 5: Strengthened search rule — requires both content search (Grep) and filename search (Glob), scope defaults to all source types, explicit coverage of refactoring scenarios
- Clarified release flow: CI handles npm publish, local `npm publish` is forbidden

## [0.3.18] - 2026-04-17

### Fixed
- `package.json` bin: Changed from `./bin/openspec-pw` (Unix shell) to `./bin/openspec-pw.js` (Node.js) — fixes "The system cannot find the path specified" on Windows
- `bin/openspec-pw.js`: Added CWD preservation logic (save orig CWD → set env var → chdir to pkg root → restore on exit/SIGINT/SIGTERM) so `openspec-pw init` works correctly from user project directories on Windows

## [0.3.15] - 2026-04-16

### Added
- `src/utils/ollama.ts`: Vision Check config now reads from `tests/playwright/.env` (highest priority) and environment variables. No longer requires `app-knowledge.md` section.
- `src/utils/ollama.ts`: Enhanced VISION_PROMPT — adds QA engineer role, 2 new defect types (missing/incorrect), explicit exclusion rules, and clear severity definitions.
- `openspec-pw vision-check`: Three new capabilities:
  1. **Multi-viewport**: `--viewport mobile,tablet,desktop --url http://localhost:3000` captures and analyzes at multiple screen sizes
  2. **Pixel diff + baseline**: `--baseline` saves baseline screenshots; `--diff` compares with baseline using pixelmatch + VLM to detect semantic regressions
  3. **HTML report**: `--report <path>` generates a self-contained HTML report with embedded screenshots, anomaly summaries, and severity breakdown

### Fixed
- `src/utils/ollama.ts`: Fixed regex `\z` → `$` — JavaScript `\z` anchor never matches inside a lookahead
- `bin/openspec-pw`: Restore caller's working directory after node exits — `openspec-pw init --seed` now works correctly from user project directories
- `src/index.ts`: Read `OPENSPE_PW_CWD` env var and `chdir()` at startup to restore original CWD

## [0.3.14] - 2026-04-16

### Fixed
- `openspec-pw update`: Sync `openspec-playwright` in `devDependencies` when running from a project that has it as a local dependency

## [0.3.13] - 2026-04-16

### Changed
- `employee-standards.md` Section 2: Integrated LLM coding best practices — think before acting, goal-verification loops, refuse "good enough" code

## [0.3.12] - 2026-04-16

### Fixed
- `bin/openspec-pw`: Resolve symlinks to find real script location for global installs

## [0.3.11] - 2026-04-16

### Changed
- `bin/openspec-pw`: Correct CLI bin entry point to shell wrapper

## [0.3.10] - 2026-04-16

### Added
- Re-release of the vision-check feature set under the corrected version number after npm publish conflict
- `openspec-pw vision-check` command: Analyze screenshots for layout anomalies using Ollama VLM (Vision Language Model)
  - `--screenshots <pattern>` — Glob pattern or comma-separated list of screenshot paths (required)
  - `--parallel <n>` — Concurrent Ollama requests (default: 4)
  - `--severity <levels>` — Filter by severity: `blocking,warning,minor`
  - `--output <path>` — Write JSON results to file
  - `--dry-run` — List screenshots without analyzing
  - `--json` — Output JSON format
  - Exit codes: `0` = completed, `1` = Ollama unavailable (skip), `2` = disabled in config (skip)
- `src/utils/ollama.ts`: Ollama API wrapper with health check, batch analysis, and graceful degradation
- `openspec-pw doctor`: New "Vision Check" health check item — shows Ollama availability and configured vision model
- SKILL.md Step 4.5: Vision Check workflow — optional VLM-powered layout anomaly detection after exploration, before test generation
- `templates/app-exploration.md`: New "Visual Anomalies" section — auto-populated by `vision-check` command with de-duplication
- `templates/app-knowledge.md`: New "Vision Check Config" section — project-level Ollama configuration (url, model, enabled)

### Changed
- Vision Check configuration supports 2-tier priority: env vars (`OLLAMA_URL`, `OLLAMA_VISION_MODEL`) → `app-knowledge.md`. No config = disabled.
- Vision Check is optional and non-blocking — Ollama unavailable or disabled simply skips the check, workflow continues
- Added `glob` package for screenshot path resolution

## [0.3.8] - 2026-04-15

### Changed
- `.claude/skills/openspec-e2e/SKILL.md`: Require explicit `/opsx:e2e` or 'run E2E tests' trigger in SKILL.md description to prevent automatic invocation of E2E from other stages (explore/propose/apply/verify/continue).

## [0.3.7] - 2026-04-14

### Added
- `templates/global.teardown.ts`: Post-test cleanup template for database/file/cache/cache cleanup with project dependencies pattern (Playwright recommended approach)
- SKILL.md: New "Setup / Teardown" section with comparison table, implementation guidance, and teardown enablement instructions
- `playwright.config.ts`: Pre-configured teardown project (commented, ready to enable)
- README.md: Test Assets tree updated to include `global.teardown.ts`

### Fixed
- `employee-standards.md`: Removed reference to non-existent `/frontend-design` skill
- SKILL.md: Architecture section — clarified spec files are independent per change; added explicit opt-in warning for full regression
- SKILL.md: Title "Global Setup/Teardown" renamed to "Setup / Teardown" for accuracy
- `templates/playwright.config.ts`: Streamlined teardown comment block

### Changed
- `src/commands/init.ts`: `generateSeedTest`, `generateAppKnowledge`, `generateSharedPages`, `installSkillTemplates` now exported for use by other commands

## [0.3.6] - 2026-04-14

### Added
- SKILL.md v2.25: Complete Healer workflow redesign — Phase 1 Triage → Phase 2 Repair → Phase 3 Escalate replaces the original decision table
  - Phase 2 restructured into sub-steps: Phase 2-0 (batch diagnosis, no browser), Phase 2-1 (assertion fix with explicit EXPECTED vs ACTUAL comparison), Phase 2-5 (selector repair with stability ranking), Phase 2-5a/2-5b, Phase 2-6 (incremental per-test verify + targeted `--grep`), Phase 2-7 (logging with auto-de-duplicate)
  - **Phase 2-6 loop deadlock fixed**: failure type now routes to correct sub-step (assertion → Phase 2-1, selector → Phase 2-5, timeout → Flaky retry)
  - **Batch Detection**: multiple failing tests with same root cause now share one App Bug entry (not N bugs)
  - **Batch Detection Timeout handling**: now retry one isolated before labeling RAFT
  - **KNOWN_FIX shortcut**: Phase 2-0 diagnosis with `KNOWN_FIX=yes` jumps directly to Phase 2-6 using Selector Fixes table entry
  - **"same error pattern" rule**: Batch Detection now requires same root cause (console/network confirmed), not just same error type
  - **Phase 3 decision tree**: explicit 4-option (a/b/c/d) with per-choice actions and re-run instructions
  - **Global attempt guard**: per-test independent heal counter (≤3), no reset on Flaky retry
  - **Auto-de-duplicate** in Step 4.6 and Phase 2-7: composite keys prevent duplicate rows across multiple change runs
  - Graceful Degradation table: 4-column (Scenario / Classification / Action / Workflow Status)

### Fixed
- `src/commands/run.ts`: `--grep` + `--smoke` combined now correctly produces order-flexible AND pattern (all regex chars escaped)
- `templates/app-knowledge.md`: Added **Assertion Fixes** table; assertion modification guidance
- `templates/pages/BasePage.ts`: Timing fixes for React 19 concurrent mode
- `templates/playwright.config.ts`: storageState path now correctly resolves relative to cwd=projectRoot
- SKILL.md markdown: 7 instances of `| — |` fixed to `| --- |`
- SKILL.md selector priority corrected: `getByRole` > `getByLabel` > `getByPlaceholder` > `getByText` > `getByTestId`

## [0.3.4] - 2026-04-13

### Fixed
- `src/commands/editors.ts`: `installProjectClaudeMd` now replaces content inside OPENSPEC:START/END markers on every run (previously skipped if markers existed, leaving stale content forever)
- `openspec-pw update`: now syncs employee-grade standards to project CLAUDE.md alongside skill/commands/templates
- SKILL.md: removed space between `/` and command name in step tags
- Added `*.tgz` to `.gitignore`; removed stale tgz artifacts from repo root

### Added
- `scripts/bump-docs.js`: auto-updates version badge in `docs/index.html` on release
- `npm run release` now runs bump-docs.js before build/publish

## [0.3.2] - 2026-04-13

### Changed
- `employee-standards.md`: trim redundant content — removed Playwright MCP installation detail, "Claude Code auto-dispatch" boilerplate, arbitrary "3 edits max" rule, gstack skill enumeration, CSS audit code block, feedback loop table; streamlined workflow step descriptions; simplified title and header.

## [0.3.1] - 2026-04-12

### Added
- `openspec-pw explore` command: parallel route exploration with isolated Chromium workers, auth redirect detection, atomic writes, lock file, and signal cleanup.
- CLI: `openspec-pw run --smoke`, `-w/--workers <n>`, and `--grep` + `--smoke` AND pattern.
- SKILL.md Step 4.5: route snapshot hash to skip unchanged routes on re-runs.
- SKILL.md Step 6: selector caching reuses Step 4 exploration selectors.
- playwright.config.ts: CI workers default raised to 4.

### Fixed
- SKILL.md Step 4.2: replaced the broken shared-Chromium parallel approach with `openspec-pw explore`.
- `openspec-pw explore`: added auth redirect detection, atomic write with backup, stale-lock cleanup, signal handlers, and a worker cap.
- `openspec-pw run`: `--grep` and `--smoke` now combine into an AND pattern with full regex escaping.

### Changed
- **Healer Phase 2**: batch diagnosis then one combined `--workers=1` run, eliminating per-failure Playwright startups.
- **Healer Phase 2**: sequential isolated execution removes shared-state races.
- **Parallel exploration**: 4 workers by default (up to 16), roughly 3–4x faster exploration.

## [0.3.0] - 2026-04-12

### Changed
- `employee-standards.md`: complete rewrite with a 6-chapter structure and the full production workflow.
- `SKILL.md` v2.24: expanded the Mock Data Rule — no frontend mocking, API mocking only at the HTTP layer with user authorization, and business assertions verified through the API.
- `docs/index.html`: fixed the hero button layout gap.
- `employee-standards.md`: Step 5 CSS audit upgraded to a two-step framework-aware method with no hard-coded thresholds.

## [0.2.9] - 2026-04-10

### Changed
- `SKILL.md` v2.22: Phase 2 Step 5 selector repair split into 5a Extract (stability-ranked candidates) and 5b Select; selector-fix log gains a date field and a known-fix lookup step.

## [0.2.8] - 2026-04-10

### Changed
- `SKILL.md` v2.20: add redirect/refresh loop detection — navigate后两次URL对比+console累积检测；Phase 1 Triage新增Redirect Loop和Page Refresh Loop类型；Graceful Degradation新增对应条目

## [0.2.7] - 2026-04-10

### Changed
- `SKILL.md` v2.18: streamlined skill document — removed redundant Report Structure chapter, Step 5 confirmation criteria (duplicate of Test Plan Summary), and LoginPage duplicate example; compressed special element capture code and code templates into brief references pointing to templates; simplified Step 6.2 selector patterns into compact table (~230 lines reduced)

### Fixed
- `SKILL.md` v2.19: Test Plan Summary Special Elements section now only lists elements actually detected in Step 4 exploration (no longer pre-populates all 8 types); Infinite scroll and WebSocket/SSE detection now require explicit spec mention or real-time features (consistent with Date picker rule)

## [0.2.6] - 2026-04-09

### Added
- `openspec-pw audit` command: scans `tests/playwright/` for orphaned spec files, routes not in sitemap, missing auth.setup, and old-style file locations
- `openspec-pw run --update-snapshots`: passes `--update-snapshots` to Playwright for updating screenshot baselines
- `SKILL.md` Step 6: add `toHaveScreenshot()` visual regression examples for key pages, form states, and Canvas/WebGL

### Changed
- README.md & README.zh-CN.md: added `audit` and `migrate` to CLI command tree

## [0.2.5] - 2026-04-09

### Fixed
- `openspec-pw migrate`: removed OpenSpec validation to support archived/renamed changes

### Added
- `openspec-pw run`: `--headed` flag to show browser during test run

## [0.2.3] - 2026-04-09

### Changed
- Change test files now live under `tests/playwright/changes/<name>/<name>.spec.ts` (mirrors OpenSpec's change management philosophy); shared assets (seed.spec.ts, auth.setup.ts, credentials.yaml, pages/) remain at `tests/playwright/` root
- `run.ts`: test file lookup now uses `changes/<name>/` subdirectory structure
- `run.ts`: "all" mode test file lookup corrected to `tests/playwright/app-all.spec.ts` (not under changes/)
- `run.ts`: "file not found" error message now shows correct path for both change and "all" modes
- `run.ts`: added `--app-bugs`, `--healed`, `--raft`, `--escalated` flags for Healer classification reporting
- `SKILL.md`: updated all path references from `tests/playwright/<name>.spec.ts` to `tests/playwright/changes/<name>/<name>.spec.ts` (5 locations + Architecture table)
- `SKILL.md`: Phase 3 decision tree and Guardrails paths updated to new structure
- `README.md` & `README.zh-CN.md`: architecture diagram and CLI tree updated to reflect new structure
- `docs/plans/`: design doc path references updated

### Added
- `openspec-pw migrate` command: scans `tests/playwright/` for old-style `<name>.spec.ts` files and moves them to the new `changes/<name>/` structure; no longer requires OpenSpec change to exist (supports archived/renamed changes)
  - `--dry-run` / `-n`: preview without moving
  - `--force` / `-f`: overwrite existing files at destination

## [0.2.2] - 2026-04-08

### Fixed
- `SKILL.md` Signal table: re-run command was `openspec-pw run` during exploration phase (no test file exists yet) — now correctly uses `/opsx:e2e` to re-explore
- `SKILL.md` all mode: `app-all.spec.ts` filename didn't match `openspec-pw run` lookup (`all.spec.ts`) — `run.ts` now supports `all` as alias for `app-all.spec.ts`
- `SKILL.md` Graceful Degradation: exploration STOP (HTTP 5xx/JS error) had no defined follow-up — now specifies re-run `/opsx:e2e` to re-explore
- `SKILL.md` Phase 2: heal cap (3 attempts) was per-instance — same test could loop indefinitely — now added global attempt guard
- `SKILL.md` Phase 3: "same choice ≥2" guard only prevented (a→a), not (a→b→c→a) loops — now upgraded to 3 consecutive escalations trigger
- `SKILL.md` all mode: idempotency said "verify routes vs specs" — all mode has no specs — now says "verify routes vs live app"

### Changed
- `SKILL.md` Step 9 command syntax: `--project=<role>` → `[--project <role>`]` to match actual CLI interface
- `SKILL.md` Step 10 RAFT isolation: unified to `openspec-pw run --grep` (was using raw `npx playwright test`)
- `SKILL.md` Step 7 auth setup: "Re-run /opsx:e2e" → `openspec-pw run` with clarification that it jumps to Step 9 directly
- `SKILL.md` Step 5 all mode: clarified "skip" refers to test-plan generation, confirmation still shows
- `SKILL.md` Guardrails: corrected write permissions from `specs/playwright/` to accurate paths (`tests/playwright/` + `openspec/changes/<name>/specs/playwright/`)
- `run.ts`: added `--grep` / `-g` option for isolated test re-run (used by Healer Phase 1/2 and RAFT detection)

## [0.2.1] - 2026-04-08

### Changed
- `SKILL.md` Testing principles: clarify setup (API OK) vs assertion (UI required) — `page.request` only for visible results is now an explicit per-assertion rule
- `SKILL.md` Generator: add per-assertion UI check hook before writing each assertion
- `SKILL.md` Step 4: React 19/Next.js App Router → `networkidle`; Vue/Angular/React 18/Plain JS/jQuery → `waitForSelector`
- `SKILL.md` Phase 1 Timeout: add framework-aware healing path
- `employee-standards.md`: 200+ line changes must go through OpenSpec workflow

## [0.2.0] - 2026-04-08

### Changed
- `SKILL.md` Step 9 Healer: replace flat decision table with 3-phase protocol (Phase 1 Triage → Phase 2 Repair → Phase 3 Escalate)
- `SKILL.md` Step 9: add explicit "ASSERTION vs ACTUAL" comparison before fixing
- `SKILL.md` Step 9: distinguish Flaky (retry isolated, not counted) from Test Bug (Phase 2)
- `SKILL.md` Step 9: Phase 3 escalation outputs structured 4-option question to user instead of guessing test vs app bug
- `SKILL.md` Step 10: add RAFT detection guidance (suite fail → isolated pass = infrastructure coupling)
- `SKILL.md` Graceful Degradation: update failure classification with App Bug / Test Bug / RAFT / Human Escalation types
- `SKILL.md` Step 11: update report presentation to include failure type breakdown
- `templates/report.md`: redesigned with Summary metrics, Failure Classification table, Auto-Heal Log, RAFT Summary, Human Escalations sections
- `run.ts` `generateReport`: extended to output new report format with Failure Type / Healed columns and placeholder sections for Healer

### Breaking
- Drop support for Cursor, Cline, Gemini CLI, GitHub Copilot — E2E workflow is Claude Code only
- `editors.ts`: remove `detectEditors`, `installForAllEditors`, `ALL_ADAPTERS`, `EditorAdapter` interface; replace with `hasClaudeCode`, `installForClaudeCode`, `formatClaudeCommand`, `getClaudeCommandPath`
- `init.ts`: remove multi-editor detection logic; require `.claude/` to be present or exit early
- `update.ts`: same simplification
- `uninstall.ts`: remove adapter loop; use `getClaudeCommandPath` directly
- `tests/editors.test.ts`: rewrite for simplified API
- `tests/smoke.test.ts`: update smoke tests for new exports

### Fixed
- `doctor.ts`, `init.ts`, `update.ts`, `uninstall.ts`: replace direct `.claude.json` parsing with `claude mcp list` / `claude mcp remove`

## [0.1.80] - 2026-04-08

### Fixed
- `doctor.ts`, `init.ts`, `update.ts`, `uninstall.ts`: replace direct `.claude.json` parsing with `claude mcp list` / `claude mcp remove` — platform-independent, uses Claude Code CLI as source of truth instead of JSON file

## [0.1.80] - 2026-04-08

### Fixed
- `SKILL.md`: fix 6 template path references from `templates/xxx` to `.claude/skills/openspec-e2e/templates/xxx` (paths were broken in v0.1.78 refactor)
- `update.ts`: `syncProjectTemplates` now uses full content comparison instead of single-flag detection for BasePage.ts
- `update.ts`: add `syncCredentials` to preserve user credentials when updating credentials.yaml template (auto-backup + merge)
- `update.ts`: add `app-knowledge.md` generation (if missing) during update flow
- `update.ts`: add `.claude` existence check and "no editors detected" messages for consistency
- `.prettierignore`: restore `templates/` to ignore list

### Changed
- `src/index.ts`: `--seed/--no-seed` broken commander syntax replaced with two separate boolean options
- `syncSkillTemplates`: now only updates when content actually differs (no spurious output)

### Removed
- `cleanupDeprecatedSchema` from `update.ts` (schemas/ no longer in package — cleanup unnecessary)

## [0.1.79] - 2026-04-07

### Fixed
- `init.ts`: implement `--seed` flag to force regenerate `seed.spec.ts` (overwrites existing file)
- `update.ts`: fix duplicate warning when `seed.spec.ts` is outdated (`syncProjectTemplates` called twice)

### Changed
- `update.ts`: warning message now correctly suggests `openspec-pw init --seed` instead of non-existent `--seed` option

## [0.1.78] - 2026-04-07

### Added
- `SKILL.md` (v2.13): add Decision Table for Page Object file handling (create/extend/rewrite/remove)
- `SKILL.md` (v2.13): add Decision Table for route discovery fallback (sitemap→link→common paths)
- `SKILL.md` (v2.13): add Decision Table for Auth Confidence (High/Medium/Low → action)
- `SKILL.md` (v2.13): add Decision Table for Healer failure types (7 failure types with signals and actions)
- `SKILL.md` (v2.13): add complete Healer protocol (5-step workflow with STOP guard at 3 attempts)
- `SKILL.md` (v2.13): add STOP guard header to Graceful Degradation section
- `SKILL.md` (v2.13): restructure Guardrails from prose to Decision Table + file whitelist
- `SKILL.md` (v2.13): add Output path for `playwright.config.ts`
- `SKILL.md` (v2.13): clarify `app-exploration.md` template path (`.claude/skills/openspec-e2e/templates/`)
- `SKILL.md` (v2.12): add Step 1 Decision Table — Routes table replaces entirely (no append)
- `SKILL.md` (v2.12): add Step 6 Generator role identity + Page Object pattern (Read templates/e2e-test.ts)
- `SKILL.md` (v2.12): add ✅/❌ code pattern comparison for Page Objects (getters vs inline locators)
- `SKILL.md` (v2.12): add Page Object file naming convention (kebab→PascalCase)
- `templates/app-knowledge.md`: add **Routes** table for discovered routes (Route, Auth, Page Object, Notes)
- `templates/e2e-test.ts`: expand LoginPage example with full implementation pattern

### Fixed
- `SKILL.md` (v2.13): Step 6.1 LoginPage click consistency — `this.submitBtn.click()` → `this.click(this.submitBtn)`
- `SKILL.md` (v2.13): Step 8 `playwright.config.ts` template path now explicit
- `SKILL.md` (v2.13): Step 4.5 Dynamic content assertion — `toContainText` or regex (not `toHaveText`)
- `SKILL.md` (v2.13): Graceful Degradation table — remove duplicate **STOP** bold since header covers it
- `SKILL.md` (v2.13): Output section — remove duplicate "Auth setup" line
- `update.ts`: auto-sync `tests/playwright/pages/BasePage.ts` when missing `fillAndVerify()` (v0.1.75+ feature)
- `update.ts`: warn if `seed.spec.ts` is outdated and missing `fillAndVerify()` examples

## [0.1.77] - 2026-04-07

### Changed
- `run.ts`: switch from `--reporter=list` to `--reporter=json` for authoritative structured results
- `run.ts`: add `parsePlaywrightJsonReport()` to directly extract screenshot paths from Playwright JSON report output
- `run.ts`: `parsePlaywrightOutput()` (list stdout) becomes fallback when JSON report unavailable

### Added
- `JsonReporterSuite`, `JsonReporterTest`, `JsonReporterTestResult`, `JsonReporterAttachment` TypeScript interfaces for type-safe JSON parsing

## [0.1.76] - 2026-04-07

### Added
- Markdown report: add "Screenshot" column — links directly to screenshot file path from reporter attachment

## [0.1.75] - 2026-04-07

### Fixed
- `BasePage.fill()` / `type()`: add `blur()` after operation to trigger Vue/React change events and reactive updates, preventing "input not committed before next action" race conditions
- `BasePage`: add `fillAndVerify()` method for fields with debounced validation or when the next action depends on the value being fully committed

### Changed
- `SKILL.md`: update AppPage pattern example to use `fillAndVerify()`; update UI test code example to show verified fill pattern
- `auth.setup.ts`: add `toHaveValue()` verification after each fill in UI login fallback
- `seed.spec.ts`: update error path example to use `fillAndVerify()`
- `e2e-test.ts`: update login example to use `fillAndVerify()`

## [0.1.74] - 2026-04-03

### Added
- `SKILL.md`: add special element detection (Step 4.3.1) — canvas, iframe, Shadow DOM, contenteditable, video/audio, date pickers, drag-and-drop, infinite scroll, WebSocket/SSE
- `SKILL.md`: add special element test code patterns in Step 6 — with `toBeGreaterThan(0)` dimension checks and `toContainText` assertions
- `templates/app-exploration.md`: add "Special Elements Detected" table (Element, Type, Context, Dimensions, Test Strategy)
- `templates/test-plan.md`: add "Special Element Test Cases" section (canvas-2d, canvas-webgl, iframe, contenteditable, video, audio)
- `templates/pages/BasePage.ts`: new shared base class with goto, selector helpers (byTestId/byRole/byLabel/byText/byPlaceholder), safe click/fill/type with scrollIntoViewIfNeeded, waitForToast, waitForLoad, expectURL, expectText
- `templates/e2e-test.ts`: extend BasePage instead of inline AppPage class
- `templates/seed.spec.ts`: extend BasePage instead of inline AppPage class
- `init.ts`: generate `tests/playwright/pages/BasePage.ts` on init
- `SKILL.md Step 6.1`: add BasePage usage guide and AppPage pattern (extend BasePage → add page-specific selectors as getters)
- `SKILL.md Step 6.2`: add selector anti-pattern section (CSS class/ID fragility → prefer semantic selectors)

### Fixed
- `SKILL.md`: canvas context detection — check WebGL2→WebGL1→2D order to avoid consuming 2D context
- `SKILL.md`: canvas snapshot signal — use role="img" instead of tagName (tagName not in a11y tree)
- `SKILL.md`: test-plan.md heading typo ("Video — Audio Playback" → "Audio — Playback Control")
- `templates/pages/BasePage.ts`: fix expectGuest() broken logic (dead code) → use getByRole assertion
- `templates/pages/BasePage.ts`: waitForLoad comment clarified (silent timeout — caller should assert)
- `templates/pages/BasePage.ts`: expectText() — remove broken exact option for RegExp

### Changed
- `SKILL.md`: streamline Role mapping (table → inline note)
- `SKILL.md`: deduplicate Code examples section (removed redundant false-pass/API-login blocks)
- `SKILL.md`: compress Graceful Degradation table from 13 rows to 8 (merged duplicate scenarios)

## [0.1.72] - 2026-04-03

### Changed
- `update.ts`: auto-cleanup deprecated `openspec/schemas/playwright-e2e/` from pre-v0.1.71 versions
- `employee-standards.md`: streamline "搜索要全" rule wording (fewer words, same meaning)

## [0.1.71] - 2026-04-03

### Fixed
- `init.ts`: install 5 SKILL reference templates to `.claude/skills/openspec-e2e/templates/` (previously they were in npm package but never copied to project, causing SKILL references to fail)
- `update.ts`: sync SKILL reference templates from npm package
- `init.ts`: handle "already exists" gracefully when MCP is already installed (no scary error on Windows)
- `employee-standards.md`: OpenSpec 阶段隔离 title uses colon instead of period (format consistency)
- `employee-standards.md`: unify 'typecheck' spelling (remove inconsistent space)
- README.md & README.zh-CN.md: architecture diagrams updated to reflect new template location

### Changed
- Schema (openspec/schemas/playwright-e2e/) no longer installed to project — E2E workflow is fully SKILL-driven, not OpenSpec artifact-driven
- Templates migrated from `schemas/playwright-e2e/templates/` to `templates/` in npm package

## [0.1.70] - 2026-04-02

### Added
- `employee-standards.md`: E2E workflow isolation rule (prevents E2E auto-trigger from OpenSpec stages)

## [0.1.68] - 2026-04-02

### Added
- GitHub workflow for npm unpublish (temporary, later removed in this release)

### Removed
- GitHub unpublish workflow (no longer needed)

## [0.1.67] - 2026-04-02

### Changed
- (Unpublished — large refactor rolled back; see v0.1.68+)

## [0.1.66] - 2026-04-02

### Changed
- `employee-standards.md`: replace ambiguous "验证" with concrete terms ("lint + typecheck", "编辑要求")
- `employee-standards.md`: add OWASP Top 10 references for web and API projects
- `employee-standards.md`: principle-based code quality guidance (language-aware)
- Editor support: replace Windsurf with Cline (reduced supported editors from 23 to 5)
- Release workflow: add lockfile pre-check
- Smoke test: add npm pack verification and critical files check
- `package.json`: include `.claude/` and `employee-standards.md` in published package

## [0.1.65] - 2026-04-02

### Added
- `employee-standards.md`: E2E workflow isolation rule (prevents E2E auto-trigger from OpenSpec stages)

## [0.1.63] - 2026-04-02

### Added
- `openspec-pw uninstall` command to remove integration from a project
- `npm run typecheck` script (`tsc --noEmit`)
- `npm run test:smoke` script (build + smoke tests)
- `tests/smoke.test.ts` with smoke tests covering dist output, module imports, and CLI behavior
- CI workflow (`.github/workflows/ci.yml`) for pull request checks
- `package.json` `"files"` field to reduce npm package size
- Vitest coverage configuration (v8 + lcov reporter)
- CHANGELOG.md
- GitHub Issue Templates (bug report + feature request)

## [0.1.62] - 2026-04-02

### Changed
- `findNpmRoot` in `playwright.config.ts` now searches recursively (up to 5 levels) for nested monorepos
- Console listener leak fixed in `seed.spec.ts` — now properly removes listener in `test.afterEach`
- Empty `catch {}` blocks replaced with warnings in `init.ts`, `doctor.ts`, and `mcpSync.ts`
- `parseMcpReadme` now warns to stderr when README format changes and no tools are parsed
- README editor count corrected from 24 to 23

### Fixed
- Console listener leak in `seed.spec.ts` (`test.afterEach` now removes the handler)
- Release workflow version mismatch (tag now points to the version-bumped commit)
- Missing test step in release workflow (tests now run before publish)
