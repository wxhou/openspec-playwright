import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { renderMarkdown } from "../docs/src/content/markdown";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const standards = readFileSync(join(root, "standards", "employee-standards.md"), "utf-8");
const standardsEn = readFileSync(join(root, "standards", "employee-standards.en.md"), "utf-8");
const standardsMl = readFileSync(join(root, "standards", "employee-standards.ml.md"), "utf-8");
const standardsMlEn = readFileSync(join(root, "standards", "employee-standards.ml.en.md"), "utf-8");
const standardsTs = readFileSync(join(root, "docs", "src", "content", "standards.ts"), "utf-8");
const markdownTs = readFileSync(join(root, "docs", "src", "content", "markdown.ts"), "utf-8");

// Extract the CLAUDE_MD_ZH / CLAUDE_MD_EN template bodies from the content
// module. docs/src/content/standards.ts embeds a condensed copy of the
// standards (ZH + EN) for the landing page "Copy config" button; nothing
// forces it to follow employee-standards.md, and it has drifted before
// (fixed in 0.3.65). These anchors fail loudly when a standards change
// forgets the docs copy.
//
// The end of each literal is marked by a `// spec-embed:<tag>` sentinel rather
// than by the closing backtick: the body may legitimately contain a
// backtick-semicolon pair, and a backtick-anchored scan stops there and
// truncates the copy.
function extractEmbed(
  script: string,
  name: string,
  tag: "zh" | "en" | "ml-zh" | "ml-en",
): string {
  const head = `const ${name} = \``;
  const start = script.indexOf(head);
  if (start === -1) return "";
  const bodyStart = start + head.length;
  const end = script.indexOf(`\`; // spec-embed:${tag}`, bodyStart);
  return end === -1 ? "" : script.slice(bodyStart, end);
}

const zh = extractEmbed(standardsTs, "CLAUDE_MD_ZH", "zh");
const en = extractEmbed(standardsTs, "CLAUDE_MD_EN", "en");
// The ML profile ships as a standalone embed (`# 项目规范 · ML`), not a delta
// appended to the general one.
const mlZh = extractEmbed(standardsTs, "ML_DELTA_ZH", "ml-zh");
const mlEn = extractEmbed(standardsTs, "ML_DELTA_EN", "ml-en");

const ZH_ANCHORS: [string, string][] = [
  ["§0 openspec help", "npx openspec --help"],
  ["§0 核实与求助", "不确定属实的事实先核实再作答"],
  ["§0 代码库所有权", "这份代码库是你的"],
  ["§0 用户指令优先", "用户显式指令可偏离"],
  ["§0 未标注档位", "未标注的条款按 🟡 处理"],
  ["§1 lint gate", "每批逻辑完整的修改后"],
  ["§1 精准改动", "以彻底解决根因"],
  ["§1 变更可追溯", "每处变更均可追溯到需求"],
  ["§1 过时的直接删", "过时的**内部代码**直接删"],
  ["§1 1500 行上限", "代码文件行数上限 1500"],
  ["§1 依赖幻觉禁令", "幻觉包名"],
  ["§0 修复规则", "最多修复 2 轮"],
  ["§1 停下先写假设", "共同依赖的假设"],
  ["§1 无 linter 自查", "检查缺失、未运行或失败必须如实报告"],
  ["§1 注释纪律自检", "删掉这句，读者会不会调用错或改错"],
  ["§1 公共接口文档注释", "公共接口必须写明用途"],
  ["§1 lint 清单未装跳过", "未安装或该语言无对应规则"],
  ["§1 机制标注豁免", "机制标注（lint/类型抑制"],
  ["§1 spec 锚豁免", "spec 锚"],
  ["§1 UI 文案克制", "界面不写冗余"],
  ["§1 竞态防护门槛", "先说明失败模式"],
  ["§1 竞态依据四项", "四项依据（复现、事故记录、威胁模型、合规依据）均不存在"],
  ["§1 基线安全实践免论证", "基线安全实践（参数化查询"],
  ["§1 状态建模简单流程", "简单流程不必引入状态机库"],
  ["§4 OpenAPI 来源", "先查 OpenAPI 或接口文档"],
  ["§4 检索后询问", "经检索仍缺数据/字段名/URL/接口形态"],
  ["§1 库能力假设", "断言现成依赖缺少某能力"],
  ["§1 模块化", "模块化与关注点分离"],
  ["§1 非法组合挡在构造处", "把非法组合挡在构造处"],
  ["§1 状态建模", "状态建模"],
  ["§1 关键协议形式化模型", "关键协议再考虑形式化模型"],
  ["§1 数据库迁移", "数据库迁移"],
  ["§1 写操作幂等", "不重复插入"],
  ["§1 并发与事务", "事务只包临界读写"],
  ["§1 应用层锁边界", "应用层锁只保护进程内状态"],
  ["§1 默认上抛", "默认上抛"],
  ["§1 注释存在性下沉 lint", "文档注释的存在性交给 lint"],
  ["§1 兜底返回形状", "只记录或只加注释不构成豁免"],
  ["§1 显式失败值边界", "调用方按契约消费"],
  ["§1 守卫不掩盖失败", "不能让它静默消失"],
  ["§1 修根因", "根因在别处时修根因"],
  ["§2 挪动随迁", "其 import 随迁"],
  ["§2 豁免标注", "例外须行内注明缘由"],
  ["§2 回退不覆盖他人", "禁止覆盖用户或其他 Agent 的修改"],
  ["§2 破坏性命令授权", "破坏性/不可逆命令"],
  ["§2 只报确实存在的盲点", "确实存在的盲点"],
  ["§2 改动清单以 diff 为准", "改动清单以实际 diff 为准"],
  ["§2 占位调用", "等后台任务通知期间禁止发占位/空调用"],
  ["§3 阶段自动串联", "做到绿"],
  ["§3 完成前不收尾", "完成前不得自行收尾"],
  ["§3 审查分级", "按风险分级自动审查"],
  ["§3 verify 后自动修复", "按 §1 修复规则自动修复并复跑 verify"],
  ["§3 WARNING 不自行修改", "记录后交用户裁决，不自行修改"],
  ["§0 熔断", "失败项未减少即停"],
  ["§0 失败分别计", "不同失败分别计"],
  ["§3 独立视角", "独立上下文"],
  ["§3 高风险设计确认", "高风险变更"],
  ["§3 自动归档条件", "要求「自动归档」，且"],
  ["§3 归档授权", "commit/push/merge/release/archive 须用户授权"],
  ["§3 自动链止于 verify", "e2e 不在链内"],
  ["§3 自动链同一回合 verify", "收尾同一回合 verify"],
  ["§3 自动链触发", "用户确认范围后自动 apply"],
  ["§3 规模门槛", "跨多个文件的代码修改"],
  ["§3 规模门槛行数", "超过 200 行（按增删合计）"],
  ["§3 规模门槛例外", "纯文档、注释、格式除外"],
  ["§3 提案入口", "必须走 OpenSpec 提案流程"],
  ["§0 同档冲突处置", "先按该条款执行"],
  ["§1 授权标注豁免", "来源与授权"],
  ["§7 确认上界例外", "已有确认的上界"],
  ["§4 数据编撰禁令", "不编造外部事实、业务数据"],
  ["§4 隔离测试数据范围", "允许依据已核实的契约和验收标准构造隔离测试数据"],
  ["§5 临时文件管理", "临时文件管理"],
  ["§5 日期目录", "按写入当天建的日期目录"],
  ["§6 测试与验证策略", "测试与验证策略"],
  ["§6 截图≠行为", "截图仅作辅助"],
  ["§6 质量滤网", "点名不豁免"],
  ["§6 无效测试判据", "破坏被测分支或核心返回值后仍绿"],
  ["§6 测试随验收", "测试只随验收存在"],
  ["§6 测试提议义务", "不静默略过"],
  ["§6 测试行为不钉实现", "测试钉行为不钉实现"],
  ["§6 测试确定性", "按行为选择验证层"],
  ["§6 UI 入口与视觉验收", "列出本次变更影响的用户入口"],
  ["§6 UI 视觉检查", "检查换行、溢出、遮挡、关键控件可见性"],
  ["§6 UI 交互断言", "接口响应或内部状态不能替代"],
  ["§6 UI 视觉检查不新增测试", "视觉检查不强制新增自动化测试"],
  ["§6 架构层审查", "另查跨组件共享状态/不变量与硬编码绕过"],
  ["§6 无限循环检查", "异步任务和 UI 生命周期须可终止、可清理"],
  ["§6 循环清理", "等待用条件而非固定 sleep"],
  ["§6 验证证据尾句", "先核对本次产物"],
  ["§6 覆盖义务", "点名项必须有某层测试覆盖"],
  ["§6 点名滤网仲裁", "停下裁决"],
  ["§6 验收定义", "接口用受控真实服务及数据"],
  ["§6 期望不反推", "不从实现反推"],
  ["§6 UI 组件禁令", "UI 渲染冒烟/快照/纯存在断言"],
  ["§6 修复复现时序", "修前证明存在且失败来自预期断言"],
  ["§6 失败测试先行", "会失败的测试"],
  ["§6 失败原因正确", "失败来自预期断言"],
  ["§6 有意变更须有依据", "须有验收条款或用户确认"],
  ["§7 无界读取禁令", "禁止无界读取进内存"],
  ["§7 无界并发禁令", "禁止无界并发"],
  ["§7 外部调用超时", "禁止无超时的外部调用"],
  ["§0 经验沉淀载体", "openspec/config.yaml"],
];

const EN_ANCHORS: [string, string][] = [
  ["§0 openspec help", "npx openspec --help"],
  ["§0 verify and ask", "verify facts you are not sure are true before answering"],
  ["§0 codebase ownership", "This codebase is yours"],
  ["§0 user-instruction primacy", "explicit user instructions may override"],
  ["§0 unmarked tier", "unmarked rules are treated as"],
  ["§1 lint gate", "After each logically complete batch of changes"],
  ["§1 precise changes", "fix the root cause completely"],
  ["§1 traceable changes", "every change traceable to a requirement"],
  ["§1 delete obsolete", "Delete obsolete **internal** code outright"],
  ["§1 1500 line cap", "Code file line limit 1500"],
  ["§1 dependency hallucination", "hallucinate package names"],
  ["§0 repair rules", "at most 2 rounds"],
  ["§1 name the shared assumption", "the assumption every attempt relied on"],
  ["§1 no-linter self-check", "Missing, unrun, or failed checks must be reported honestly"],
  ["§1 comment self-check scope", "if deleting this line would not make a reader"],
  ["§1 public API doc comments", "state its purpose"],
  ["§1 lint checklist skip guard", "if it is not installed, or the language has no matching rule"],
  ["§1 mechanism-marking exemption", "Mechanism markings (lint/type suppression"],
  ["§1 spec anchor exemption", "spec anchors"],
  ["§1 UI copy restraint", "redundant secondary labels"],
  ["§1 speculative robustness buy-in", "state the failure mode"],
  ["§1 race protection four bases", "all four are absent (reproduction, incident record, project threat model, compliance basis)"],
  ["§1 baseline security practice", "Baseline security practice (parameterized queries"],
  ["§1 state modeling simple flows", "Simple flows do not need a state-machine library"],
  ["§4 API docs source", "search OpenAPI or API docs first"],
  ["§4 ask after search", "still missing after checking docs"],
  ["§1 library capability check", "lacks a capability"],
  ["§1 modularity", "separation of concerns"],
  ["§1 illegal combinations at construction", "make illegal combinations impossible at construction"],
  ["§1 state modeling", "Data structures and state modeling"],
  ["§1 critical-protocol formal models", "critical protocols justify formal models"],
  ["§1 database migrations", "Database migrations"],
  ["§1 idempotent writes", "no duplicate inserts"],
  ["§1 concurrency and transactions", "keep transactions limited to the critical reads and writes"],
  ["§1 application lock boundary", "Application-level locks protect in-process state only"],
  ["§1 propagate by default", "Propagate by default"],
  ["§1 docstring existence to lint", "leave docstring existence to lint"],
  ["§1 broad-catch fallback shape", "merely logging or commenting does not exempt them"],
  ["§1 explicit failure value boundary", "consumed by the caller under its contract"],
  ["§1 guard vs silent failure", "never let it disappear silently"],
  ["§1 fix the root cause", "fix the cause instead of stopping this one instance"],
  ["§6 testing & verification", "Testing & Verification Strategy"],
  ["§6 screenshot ≠ behavior", "screenshots are auxiliary only"],
  ["§1 selection chain", "priority chain"],
  ["§2 move migration", "its imports migrate with it"],
  ["§2 exemption annotation", "annotated inline with its reason"],
  ["§2 rollback scope", "never overwrite edits by the user or another agent"],
  ["§2 destructive command consent", "Destructive/irreversible commands"],
  ["§2 actual blind spots", "blind spots that actually exist"],
  ["§2 change list from diff", "report the change list from the actual diff"],
  ["§2 placeholder calls", "placeholder/no-op calls"],
  ["§3 phase auto-chain", "run this change through"],
  ["§3 do not wrap up early", "Do not wrap up before the work the user requested is done"],
  ["§3 risk-tiered review", "review is risk-tiered"],
  ["§3 critical auto-repair", "automatically fix under the §1 repair rules"],
  ["§3 warnings user-owned", "do not modify them yourself"],
  ["§0 circuit breaker", "no reduction in failing items"],
  ["§0 per-failure counting", "different failures count separately"],
  ["§3 independent review", "independent context"],
  ["§3 high-risk design gate", "High-risk changes"],
  ["§3 auto-archive conditions", "Auto-archive only when explicitly requested"],
  ["§3 archive authorization", "commit/push/merge/release/archive require user authorization"],
  ["§3 auto-chain stops at verify", "e2e is not part of the chain"],
  ["§3 auto-chain same-turn verify", "verify runs in the same turn"],
  ["§3 auto-chain trigger", "once the user confirms the scope"],
  ["§3 size gate", "Code changes across multiple files"],
  ["§3 size gate lines", "more than 200 changed lines (additions plus deletions)"],
  ["§3 size gate exception", "docs, comments and formatting excepted"],
  ["§3 proposal entry", "must go through the OpenSpec proposal flow"],
  ["§0 same-tier conflict handling", "follow that clause first"],
  ["§1 authorization annotation exemption", "source and authorization"],
  ["§7 confirmed upper bound", "confirmed upper bound"],
  ["§6 tests follow acceptance", "Tests exist only where acceptance demands them"],
  ["§6 test proposal duty", "never skip silently"],
  ["§6 test behavior not implementation", "Tests pin behavior, not implementation"],
  ["§6 deterministic tests", "Choose the verification layer by behavior"],
  ["§6 UI entry and visual review", "list every user entry point affected by this change"],
  ["§6 UI visual check", "text wrapping, overflow, occlusion, key control visibility"],
  ["§6 UI interaction assertions", "API responses or internal state cannot substitute"],
  ["§6 UI visual check no new tests", "visual checks do not require new automated tests"],
  ["§6 architecture audit", "Verification goes beyond running tests"],
  ["§6 infinite loop check", "async jobs and UI lifecycles must be terminable and clean up"],
  ["§6 loop cleanup", "Poll for conditions instead of fixed sleeps"],
  ["§6 verification evidence tail", "first confirm the tested build is the current one"],
  ["§6 quality filter", "Tests without assertion value are never written"],
  ["§6 valueless test check", "if it still passes"],
  ["§6 coverage duty", "must be covered by some test layer"],
  ["§6 named-filter arbitration", "stop and let the user decide"],
  ["§6 acceptance definition", "APIs → a controlled real service and data"],
  ["§6 expectations not reverse-engineered", "must never be reverse-engineered from the implementation"],
  ["§6 UI component ban", "UI render-smoke/snapshot/existence assertions"],
  ["§6 fix repro timing", "reproduce before and after completion"],
  ["§6 failing test first", "a test that fails before the fix"],
  ["§6 failure from the expected assertion", "failure coming from the expected assertion"],
  ["§6 intentional change needs evidence", "must be backed by an acceptance clause or user confirmation"],
  ["§7 performance section", "Performance & Resource Bounds"],
  ["§7 unbounded reads", "Never read unbounded data into memory"],
  ["§7 unbounded concurrency", "Never fan out unbounded concurrency"],
  ["§7 external call timeout", "Never make external calls without a timeout"],
  ["§4 data fabrication ban", "Do not fabricate external facts, business data"],
  ["§4 isolated test data scope", "construct isolated test data from verified contracts"],
  ["§5 temp file management", "Temp File Management"],
  ["§5 daily directory", "named for the day the file is written"],
  ["§0 experience-distillation carrier", "openspec/config.yaml"],
];

// The ML profile is ML-first: §1–§8 cover evaluation integrity, data
// boundaries, run budgets, reproducibility, dependencies, artifacts,
// reporting, and the baseline safety floor.
const ML_ZH_ANCHORS: [string, string][] = [
  ["ML §0 代码库所有权", "这份代码库是你的"],
  ["ML §0 核实与求助", "不凭记忆写"],
  ["ML §0 优先级", "结论不可信"],
  ["ML §0 变更授权", "变更授权"],
  ["ML §1 评测完整性", "评测完整性"],
  ["ML §1 不改评测面", "不改评测面"],
  ["ML §1 评测包装器", "评测包装器"],
  ["ML §1 目标与指标", "主指标是目标的代理"],
  ["ML §2 数据边界", "数据边界"],
  ["ML §2 不变哈希键", "不变哈希键"],
  ["ML §2 时序切分", "时间边界"],
  ["ML §2 实体分组", "按实体分组"],
  ["ML §2 数据不入库", "数据集不入版本控制"],
  ["ML §3 训练运行与预算", "训练运行与预算"],
  ["ML §3 先冒烟再批量", "先冒烟再批量"],
  ["ML §3 实验隔离", "专用分支"],
  ["ML §3 超时规模", "超时按作业规模设定"],
  ["ML §3 外部请求超时", "逐请求带超时与有限重试"],
  ["ML §3 sweep", "sweep 脚本"],
  ["ML §4 可复现与台账", "可复现与台账"],
  ["ML §4 只追加不改写", "只追加不改写"],
  ["ML §4 保留判据", "也算赢"],
  ["ML §4 重跑验证", "逐样本预测"],
  ["ML §4 探索性", "exploratory / confirmatory"],
  ["ML §4 文献优先", "不随机抖超参"],
  ["ML §4 超参搜索空间", "超参搜索空间"],
  ["ML §5 代码、依赖与环境", "代码、依赖与环境"],
  ["ML §5 日志按行", "日志可按行解析"],
  ["ML §5 lint gate", "lint 与 typecheck"],
  ["ML §5 过时内部代码删除", "过时的内部代码直接删"],
  ["ML §5 依赖抢注", "抢注攻击"],
  ["ML §5 无界内存", "无界读取进内存"],
  ["ML §5 单测纪律", "单测钉行为不钉实现"],
  ["ML §5 红测分类", "不删、不跳过、不放宽断言"],
  ["ML §5 红测重跑", "先重跑两次确认差异可复现"],
  ["ML §5 失败停止预算", "连续 3 轮失败项未减少"],
  ["ML §6 外部制品与加载信任", "外部制品与加载信任"],
  ["ML §6 加载信任边界", "trust_remote_code"],
  ["ML §6 不静默换源", "不按 IP、时区或语言静默切换源"],
  ["ML §7 结果汇报", "结果汇报"],
  ["ML §7 模型卡", "模型卡与数据卡"],
  ["ML §8 通用底线", "通用底线"],
  ["ML §8 四选一", "四选一"],
  ["ML §8 工具纪律", "不就地改写已有文件"],
];

const ML_EN_ANCHORS: [string, string][] = [
  ["ML §0 codebase ownership", "This codebase is yours"],
  ["ML §0 verify and ask", "never write from memory"],
  ["ML §0 priority", "untrustworthy or irreproducible"],
  ["ML §0 change authorization", "Change authorization"],
  ["ML §1 Evaluation Integrity", "Evaluation Integrity"],
  ["ML §1 evaluation surface", "evaluation surface"],
  ["ML §1 evaluation wrappers", "evaluation wrapper"],
  ["ML §1 objective proxy", "proxy for the goal"],
  ["ML §2 Data Boundaries", "Data Boundaries"],
  ["ML §2 invariant hash key", "invariant hash key"],
  ["ML §2 time split", "time boundary"],
  ["ML §2 entity grouping", "group by entity"],
  ["ML §2 datasets out of VCS", "Datasets never enter version control"],
  ["ML §3 Training Runs and Budgets", "Training Runs and Budgets"],
  ["ML §3 smoke-test", "Smoke-test before batching"],
  ["ML §3 experiment isolation", "dedicated branch"],
  ["ML §3 timeout sizing", "Size timeouts to the job"],
  ["ML §3 per-request timeout", "per-request timeout and bounded retries"],
  ["ML §3 sweep", "sweep script"],
  ["ML §4 Reproducibility and the Run Ledger", "Reproducibility and the Run Ledger"],
  ["ML §4 append-only", "append-only"],
  ["ML §4 keep criterion", "Keep criterion"],
  ["ML §4 rerun check", "per-example predictions"],
  ["ML §4 exploratory", "exploratory or confirmatory"],
  ["ML §4 literature", "jitter hyperparameters"],
  ["ML §4 HP search space", "hyperparameter search space"],
  ["ML §5 Code, Dependencies, and Environment", "Code, Dependencies, and Environment"],
  ["ML §5 line-parseable logs", "line-parseable"],
  ["ML §5 lint gate", "lint and typecheck"],
  ["ML §5 obsolete internal code deletion", "Delete obsolete internal code outright"],
  ["ML §5 dependency squatting", "squatting attacks"],
  ["ML §5 unbounded memory", "unbounded data into memory"],
  ["ML §5 unit tests", "Unit tests pin behavior"],
  ["ML §5 red-test triage", "never delete, skip, or loosen"],
  ["ML §5 rerun before assertion", "rerun twice to confirm"],
  ["ML §5 retry budget", "3 consecutive rounds"],
  ["ML §6 external artifacts and load trust", "External Artifacts and Load Trust"],
  ["ML §6 load trust boundary", "trust_remote_code"],
  ["ML §6 community mirrors", "community mirrors"],
  ["ML §7 Reporting Results", "Reporting Results"],
  ["ML §7 model card", "model card"],
  ["ML §8 Baseline Safety", "Baseline Safety"],
  ["ML §8 four paths", "follow the user's answer"],
  ["ML §8 tool discipline", "Never generate the same call"],
];

// The catch clause carries four sub-bullets. The mirrors must hold the same
// four in the same order — a standards change that adds, drops or reorders one
// has to update both mirrors and this list. A single phrase anchor cannot catch
// that drift: the EN mistranslation in 0.3.106 shipped through one.
const CATCH_SUB_BULLETS_ZH = [
  "上抛（默认出口）",
  "就地消化（仅两种）",
  "兜底返回不算出口",
];
const CATCH_SUB_BULLETS_EN = [
  "Rethrow (the default exit)",
  "Absorb in place",
  "Fallbacks outside",
];

function catchSubBullets(text: string, startMarker: string): string[] {
  const start = text.indexOf(startMarker);
  if (start === -1) return [];
  const rest = text.slice(start);
  const end = rest.search(/\n(?:- |## )/);
  const clause = end === -1 ? rest : rest.slice(0, end);
  return clause
    .split("\n")
    .filter((l) => l.startsWith("  - "))
    .map((l) => l.slice(4));
}

describe("docs content module embedded standards stay in sync", () => {
  it("anchors exist in employee-standards.md (guard against stale anchors)", () => {
    for (const [label, phrase] of ZH_ANCHORS) {
      expect(standards, `${label} anchor missing from standards`).toContain(phrase);
    }
  });

  it.each(ZH_ANCHORS)("ZH embed contains %s", (_label, phrase) => {
    expect(zh, `docs/src/content/standards.ts CLAUDE_MD_ZH missing: ${phrase}`).toContain(phrase);
  });

  it.each(EN_ANCHORS)("EN embed contains %s", (_label, phrase) => {
    expect(en, `docs/src/content/standards.ts CLAUDE_MD_EN missing: ${phrase}`).toContain(phrase);
  });

  it("ML anchors exist in employee-standards.ml.md (guard against stale anchors)", () => {
    for (const [label, phrase] of ML_ZH_ANCHORS) {
      expect(standardsMl, `${label} anchor missing from the ML standards`).toContain(phrase);
    }
  });

  it("ML EN anchors exist in employee-standards.ml.en.md", () => {
    for (const [label, phrase] of ML_EN_ANCHORS) {
      expect(standardsMlEn, `${label} anchor missing from the ML English standards`).toContain(phrase);
    }
  });

  it.each(ML_ZH_ANCHORS)("ML ZH embed contains %s", (_label, phrase) => {
    expect(mlZh, `docs/src/content/standards.ts ML_DELTA_ZH missing: ${phrase}`).toContain(phrase);
  });

  it.each(ML_EN_ANCHORS)("ML EN embed contains %s", (_label, phrase) => {
    expect(mlEn, `docs/src/content/standards.ts ML_DELTA_EN missing: ${phrase}`).toContain(phrase);
  });

  it("keeps the ML preview standalone (ML-first, not general + appendix)", () => {
    expect(mlZh.startsWith("# 项目规范 · ML")).toBe(true);
    expect(mlEn.startsWith("# Project Guidelines · ML")).toBe(true);
  });

  it("extracts the whole embed when the body contains a backtick-semicolon", () => {
    const fake = "const CLAUDE_MD_ZH = `a `; b`; // spec-embed:zh";
    expect(extractEmbed(fake, "CLAUDE_MD_ZH", "zh")).toBe("a `; b");
  });

  it("keeps the catch clause's sub-bullets aligned across all three copies", () => {
    const ssot = catchSubBullets(standards, "🔴 默认上抛");
    const zhCopy = catchSubBullets(zh, "🔴 默认上抛");
    const enCopy = catchSubBullets(en, "🔴 Propagate by default");
    expect(ssot).toHaveLength(CATCH_SUB_BULLETS_ZH.length);
    expect(zhCopy).toHaveLength(CATCH_SUB_BULLETS_ZH.length);
    expect(enCopy).toHaveLength(CATCH_SUB_BULLETS_EN.length);
    ssot.forEach((line, i) => {
      expect(
        line.startsWith(CATCH_SUB_BULLETS_ZH[i]),
        `standards sub-bullet ${i + 1} must start with "${CATCH_SUB_BULLETS_ZH[i]}"`,
      ).toBe(true);
    });
    zhCopy.forEach((line, i) => {
      expect(
        line.startsWith(CATCH_SUB_BULLETS_ZH[i]),
        `ZH embed sub-bullet ${i + 1} must start with "${CATCH_SUB_BULLETS_ZH[i]}"`,
      ).toBe(true);
    });
    enCopy.forEach((line, i) => {
      expect(
        line.startsWith(CATCH_SUB_BULLETS_EN[i]),
        `EN embed sub-bullet ${i + 1} must start with "${CATCH_SUB_BULLETS_EN[i]}"`,
      ).toBe(true);
    });
  });

  it("general standards cover sections 0..7 and leave section 8 to the ML profile", () => {
    // Section HEADINGS drift in wording between the full standards and the
    // condensed copy, so match by number coverage instead of exact titles.
    const sectionCount = (standards.match(/^## \d+\./gm) ?? []).length;
    expect(sectionCount).toBeGreaterThanOrEqual(8); // §0..§7
    expect(standards).not.toContain("## 8.");
    // The condensed ZH copy carries all major sections as headings too.
    const zhHeadings = (zh.match(/^## /gm) ?? []).length;
    expect(zhHeadings).toBeGreaterThanOrEqual(sectionCount - 1);
  });

  it("English general SSOT covers sections 0..7; the ML SSOTs add section 8", () => {
    const enSections = [...standardsEn.matchAll(/^## (\d+)\./gm)].map((m) => m[1]);
    expect(enSections).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
    const mlSections = [...standardsMl.matchAll(/^## (\d+)\./gm)].map((m) => m[1]);
    expect(mlSections).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8"]);
    const mlEnSections = [...standardsMlEn.matchAll(/^## (\d+)\./gm)].map((m) => m[1]);
    expect(mlEnSections).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8"]);
  });

  it("each SSOT carries its language-detection anchor", () => {
    expect(standards).toContain("这份代码库是你的");
    expect(standardsEn).toContain("This codebase is yours");
  });

  // Landing-page rendering contracts (beyond the embed text): the dark
  // preview renders priority emoji as single-voice glyphs, and the embed's
  // headings are demoted so the page keeps exactly one h1. Both were
  // deliberate (0.3.90-era tuning) and are easy to lose in a rewrite.
  it("renders priority emoji as monochrome prio spans, not raw emoji", () => {
    expect(markdownTs).toContain(".replace(/🔴/g, '<span class=\"prio prio-critical\"></span>')");
    expect(markdownTs).toContain(".replace(/🟡/g, '<span class=\"prio prio-important\"></span>')");
    expect(markdownTs).toContain(".replace(/⚪/g, '<span class=\"prio prio-standard\"></span>')");
  });

  it("demotes embed headings (renderMarkdown never emits an h1)", () => {
    expect(markdownTs).not.toMatch(/<h1>/);
    expect(markdownTs).toContain('h${level + offset}');
  });
});

describe("landing-page markdown renderer", () => {
  const render = renderMarkdown;

  it("renders indented items as a nested <ul> inside the parent <li>", () => {
    const html = render("- parent\n  - child\n- sibling");
    expect(html).toContain("<li>parent<ul>");
    expect(html).toContain("<li>child</li>");
    expect(html).toContain("<li>sibling</li>");
  });

  it("closes the nested list before the next block", () => {
    const html = render("- parent\n  - child\n\ntext");
    expect(html.indexOf("</ul>")).toBeLessThan(html.indexOf("<p>text</p>"));
  });

  it("the standards embed actually uses nested lists", () => {
    expect(zh).toMatch(/^ {2}- /m);
    expect(en).toMatch(/^ {2}- /m);
  });
});
