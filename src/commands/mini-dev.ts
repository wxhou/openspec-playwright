import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import chalk from "chalk";
import { runnerDir } from "./miniprogram-runner.js";

export interface MiniDevCliOptions {
  port?: string;
  host?: string | boolean;
  baselib?: string;
  setup?: string | boolean;
  watch?: boolean;
  open?: boolean;
  path?: string;
  forwardConsole?: boolean;
  webviewWindow?: boolean;
}

interface MiniDevHandle {
  url: string;
  networkUrls: string[];
  projectRoot: string;
  baseLibVersion: string;
  baseLibSource: string;
  setupFile: string | null;
  pages: string[];
  close(): Promise<void>;
}

interface RunnerDevModule {
  startMiniDev(options: {
    projectPath: string;
    port?: number;
    host?: string;
    baseLibVersion?: string;
    setup?: string | false;
    watch?: boolean;
    forwardConsole?: "errors" | "all" | false;
    webViewWindow?: boolean;
  }): Promise<MiniDevHandle>;
}

const RUNNER_DEPS =
  "npm i -D @playwright/test@^1.65 chokidar@^3 express@^4 esbuild less sass ws";

/** Absolute path of the runner's dev entry inside the generated project. */
export function resolveMiniDevRunner(
  projectRoot: string,
  cwd = process.cwd(),
): string {
  // wxaProject may be a build output directory (Taro / uni-app); the scaffold
  // keeps tests/playwright at the npm root, so look there too.
  const candidates = [
    join(runnerDir(join(projectRoot, "tests", "playwright")), "dev.cjs"),
    join(runnerDir(join(cwd, "tests", "playwright")), "dev.cjs"),
  ];
  const found = candidates.find((entry) => existsSync(entry));
  if (!found) {
    throw new Error(
      `找不到小程序 runner 的开发入口：${candidates.join(" 或 ")}\n` +
        "旧版 runner 副本没有 dev.cjs，运行 openspec-pw update 同步 runner；" +
        "还没有脚手架时运行 openspec-pw init --miniprogram。",
    );
  }
  return found;
}

/**
 * Add the mini program's initial page to the dev server URL. A page may carry
 * its own query (`pages/detail/detail?id=1`); those keys join the host URL so
 * the host reads `path` and the page parameters separately.
 */
/** Page path from a `--path` value, without its query or leading slash. */
function pagePathArg(page: string): string {
  const [rawPath] = page.split("?");
  const path = rawPath.replace(/^\/+/, "");
  if (!path) {
    throw new Error("--path 需要一个页面路径，如 pages/index/index");
  }
  return path;
}

export function withInitialPage(url: string, page?: string): string {
  if (!page) return url;
  const [, query = ""] = page.split("?");
  const path = pagePathArg(page);
  // 页面路径保持可读（斜杠不编码），页面自带的查询参数按 URLSearchParams 编码
  const encodedPath = encodeURIComponent(path).replace(/%2F/gi, "/");
  const search = [`path=${encodedPath}`, query && new URLSearchParams(query).toString()]
    .filter(Boolean)
    .join("&");
  return `${url}?${search}`;
}

/** The scaffold's setup file, when the project has one. */
export function defaultMiniSetup(
  projectRoot: string,
  cwd = process.cwd(),
): string | undefined {
  // wxaProject may be a build output directory (Taro / uni-app); the scaffold
  // keeps tests/playwright at the npm root, so look there too.
  const dirs = [
    join(projectRoot, "tests", "playwright"),
    join(cwd, "tests", "playwright"),
  ];
  for (const dir of new Set(dirs)) {
    for (const ext of ["ts", "js", "mjs"]) {
      const file = join(dir, `wxa.setup.${ext}`);
      if (existsSync(file)) return file;
    }
  }
  return undefined;
}

/** Error listing valid pages when `--path` names an unknown page; null when valid. */
export function missingPageError(pages: string[], page: string): string | null {
  // A failed build yields no pages; the page itself shows the build error.
  if (pages.length === 0 || pages.includes(page)) return null;
  const shown = pages.slice(0, 8).join("、");
  const more = pages.length > 8 ? ` 等 ${pages.length} 个` : "";
  return `页面 "${page}" 不在小程序的 pages 里；可用页面：${shown}${more}`;
}

function parsePort(port: string | undefined): number | undefined {
  if (port === undefined) return undefined;
  const value = Number(port);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`--port 需要 0–65535 的整数，收到 "${port}"`);
  }
  return value;
}

function resolveSetupOption(
  option: string | boolean | undefined,
  projectRoot: string,
): string | false | undefined {
  if (option === false) return false;
  if (typeof option === "string") return resolve(option);
  return defaultMiniSetup(projectRoot);
}

function loadRunner(entry: string): RunnerDevModule {
  const require = createRequire(import.meta.url);
  try {
    return require(entry) as RunnerDevModule;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") {
      throw new Error(
        `加载小程序 runner 失败：${(error as Error).message}\n在项目里安装运行时依赖：${RUNNER_DEPS}`,
      );
    }
    throw error;
  }
}

/** Platform opener; exported so tests can pin the Windows quoting. */
export function browserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "win32") {
    // windowsVerbatimArguments drops empty args: use a literal "" title and encode quotes in the URL.
    const safe = url.replace(/"/g, "%22");
    return { command: "cmd", args: ["/c", "start", '""', `"${safe}"`] };
  }
  return { command: "xdg-open", args: [url] };
}

function openBrowser(url: string): void {
  const { command, args } = browserCommand(url);
  const child = spawn(command, args, {
    stdio: "ignore",
    detached: true,
    windowsVerbatimArguments: process.platform === "win32",
  });
  child.on("error", (error) => {
    console.error(
      chalk.yellow(`\n  ! 无法自动打开浏览器（${error.message}），请手动访问上面的地址`),
    );
  });
  child.unref();
}

function printServerInfo(
  server: MiniDevHandle,
  pageUrl: string,
  page: string | undefined,
  forwardConsole: "errors" | "all" | false,
): void {
  const consoleMode =
    forwardConsole === false
      ? "不转发浏览器报错"
      : forwardConsole === "all"
        ? "转发报错与 console.warn / console.error"
        : "转发报错";
  const lines = [
    "",
    `  ${chalk.green("小程序开发服务器已启动")}`,
    `  地址      ${chalk.cyan(server.url)}`,
  ];
  if (page) lines.push(`  页面      ${chalk.cyan(pageUrl)}`);
  lines.push(
    `  项目      ${server.projectRoot}`,
    `  基础库    ${server.baseLibVersion}（${server.baseLibSource}）`,
    `  setup     ${server.setupFile ?? "未使用"}`,
    `  控制台    ${consoleMode}`,
  );
  if (server.networkUrls.length > 0) {
    lines.push(`  局域网    ${server.networkUrls.join("、")}`);
  }
  lines.push("  停止      Ctrl+C", "");
  console.log(lines.join("\n"));
}

function waitForShutdown(server: MiniDevHandle): Promise<void> {
  return new Promise((done) => {
    let stopping = false;
    const stop = (): void => {
      if (stopping) return;
      stopping = true;
      server.close().then(
        () => {
          console.log("\n  已停止");
          done();
        },
        (error: unknown) => {
          console.error(
            chalk.red(`\n  ✗ 关闭开发服务器失败：${(error as Error).message}\n`),
          );
          process.exitCode = 1;
          done();
        },
      );
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

export async function miniDev(
  projectPath: string | undefined,
  options: MiniDevCliOptions,
): Promise<void> {
  const projectRoot = resolve(projectPath ?? ".");
  const runner = resolveMiniDevRunner(projectRoot);
  const forwardConsole =
    options.forwardConsole === true
      ? "all"
      : options.forwardConsole === false
        ? false
        : "errors";

  const server = await loadRunner(runner).startMiniDev({
    projectPath: projectRoot,
    port: parsePort(options.port),
    host: options.host === true ? "0.0.0.0" : options.host || undefined,
    baseLibVersion: options.baselib,
    setup: resolveSetupOption(options.setup, projectRoot),
    watch: options.watch,
    forwardConsole,
    webViewWindow: options.webviewWindow,
  });

  if (options.path) {
    const error = missingPageError(server.pages, pagePathArg(options.path));
    if (error) {
      await server.close();
      throw new Error(error);
    }
  }

  const pageUrl = withInitialPage(server.url, options.path);
  printServerInfo(server, pageUrl, options.path, forwardConsole);
  if (options.open) openBrowser(pageUrl);
  await waitForShutdown(server);
}
