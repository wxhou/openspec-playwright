export { GITHUB_WORKFLOW_REL, SHARED_FILE_NAMES, TIMEOUT } from "./constants.js";
export { isPlaywrightMcpAttached } from "./mcp.js";
export {
  LINT_GUIDELINE_RULES,
  LINT_GUIDELINES_RELPATH,
  computeChecklistChecksum,
  isChecklistUnmodified,
  installOrRefreshChecklist,
  removeChecklist,
  LINT_ESLINT_CONFIG_FILE,
  LINT_ESLINT_GENERATED_MARKER,
  LINT_ESLINT_SNIPPET,
  LINT_RUFF_BLOCK_BEGIN,
  LINT_RUFF_BLOCK_END,
  ESLINT_CONFIG_FILENAMES,
  buildRuffManagedBlock,
  findRuffManagedBlock,
  hasRuffLintTable,
  hasDedicatedRuffLintTable,
  findEslintConfig,
  findRuffConfig,
  findSourceFile,
  eslintMajorFromSpec,
  installLintConfig,
  buildGeneratedEslintConfig,
  generatedEslintConfigVariants,
  isToolGeneratedEslintConfig,
  removeGeneratedEslintConfig,
  removeRuffManagedBlock,
  isToolOwnedRuffBlock,
  type EslintConfigRemovalStatus,
  type RuffBlockRemovalStatus,
  type ChecklistDisposition,
  type ChecklistRemovalDisposition,
  type LintRuleEntry,
  type RuffTableHeader,
  type FoundLintConfig,
  type LintConfigAction,
  type LintConfigResult,
} from "./lint-guidelines.js";
export { detectCodeGraphStatus, codegraphHintLines } from "./codegraph.js";
export type { CodeGraphStatus } from "./codegraph.js";
export {
  detectAppServer,
  findNpmRoot,
  chooseDevScript,
  parsePort,
  hasFrontendSignal,
  explainFrontendSignal,
  detectMiniProgramSignal,
  hasMiniProgramSignal,
  configHasWxaProject,
  resolveTemplateTarget,
  resolveProjectTarget,
  resolveApiStartup,
  hasApiArtifacts,
  hasApiCompanion,
  hasApiCompanionConfigMarker,
  hasMiniProgramArtifacts,
  hasTargetScaffold,
  API_MARKER_REL,
  API_COMPANION_MARKER_REL,
  API_COMPANION_CONFIG,
} from "./app-detect.js";
export type { AppServerDetection, ApiStartup, MiniProgramSignal, TemplateTarget } from "./app-detect.js";
export {
  WEB_SUITE_ROOT,
  API_SUITE_ROOT,
  API_SUITE_CONFIG,
  API_SUITE_CLIENT,
  API_SUITE_MARKER,
  API_SUITE_BASE_URL_ENV,
  API_SUITE_SERVER_COMMAND_ENV,
  API_SUITE_PORT_ENV,
  API_SUITE_PORT_DEFAULT,
  API_SUITE_TEST_RESULTS,
  suiteResultsDir,
  suiteChangeDir,
} from "./suite-paths.js";
export {
  detectProjectShape,
  diagnoseProjectShape,
  detectCompanionState,
  isMinimalProject,
} from "./project-shape.js";
export type {
  ProjectShape,
  ProjectShapeReport,
  InvalidProjectShape,
  InvalidProjectShapeKind,
  CompanionState,
} from "./project-shape.js";
export {
  resolveWxaProject,
  resolvePageManifest,
  resolveBuildScript,
  resolveBuildCommand,
} from "./miniprogram.js";
export type { WxaProjectResolution, PageManifest } from "./miniprogram.js";
export { renderWorkflowTemplate } from "./workflow-render.js";
export type { WorkflowRenderOptions } from "./workflow-render.js";
export {
  visibleMarkdownLines,
  normalizeRequirementTitle,
  requirementTitleFromLine,
} from "./requirements.js";
export {
  detectInstalledLanguage,
  detectSystemLanguage,
  missingEnglishSections,
  resolveStandardsLanguage,
  validateLanguageFlag,
} from "./standards-language.js";
export type { StandardsLanguage } from "./standards-language.js";
export {
  STANDARDS_FILES,
  detectInstalledProfile,
  parseStandardsFlag,
  resolveStandardsProfile,
  validateStandardsFlag,
} from "./standards-profile.js";
export type { StandardsProfile } from "./standards-profile.js";
export {
  CREDENTIALS_RELPATHS,
  credentialsIgnoreHint,
  findUnignoredFiles,
} from "./ignore-check.js";
export {
  MANAGED_GITIGNORE_PATHS,
  LOCKED_GITIGNORE_PATHS,
  RULE_COPY_GITIGNORE_PATHS,
  managedPathFor,
  skippableManagedPaths,
  readManagedSkips,
  readManagedSkipsSafe,
  GITIGNORE_BLOCK_BEGIN,
  GITIGNORE_BLOCK_END,
  findUncoveredManagedPaths,
  ensureGitignoreEntries,
  removeManagedBlock,
  detectTrackedFiles,
  isIgnoredPath,
  managedBlockAdvisoryHint,
} from "./gitignore-managed.js";
