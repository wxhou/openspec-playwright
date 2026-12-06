import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import chalk from "chalk";
import { runnerDir } from "./miniprogram-runner.js";

export interface MiniDevCliOptions {
  port?: string;
  host?: string;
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
      `Mini program runner dev entry not found: ${candidates.join(" or ")}\n` +
        "Run openspec-pw update to sync the runner (or openspec-pw init --miniprogram to scaffold it).",
    );
  }
  return found;
}

/** Page path from a `--path` value, without its query or leading slash. */
function pagePathArg(page: string): string {
  const [rawPath] = page.split("?");
  const path = rawPath.replace(/^\/+/, "");
  if (!path) {
    throw new Error("--path needs a page path, e.g. pages/index/index");
  }
  return path;
}

/**
 * Add the mini program's initial page to the dev server URL. A page may carry
 * its own query (`pages/detail/detail?id=1`); those keys join the host URL so
 * the host reads `path` and the page parameters separately.
 */
export function withInitialPage(url: string, page?: string): string {
  if (!page) return url;
  const [, query = ""] = page.split("?");
  const path = pagePathArg(page);
  // Keep slashes readable in the page path; encode the page's own query.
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
  const shown = pages.slice(0, 8).join(", ");
  const more = pages.length > 8 ? ` (${pages.length} total)` : "";
  return `Page "${page}" is not in the mini program pages. Available: ${shown}${more}`;
}

function parsePort(port: string | undefined): number | undefined {
  if (port === undefined) return undefined;
  const value = Number(port);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`--port must be an integer between 0 and 65535, got "${port}"`);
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
        `Failed to load the mini program runner: ${(error as Error).message}\nInstall its runtime dependencies in the project: ${RUNNER_DEPS}`,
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
      chalk.yellow(`\n  ! Could not open the browser (${error.message}); open the URL above manually.`),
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
      ? "off"
      : forwardConsole === "all"
        ? "browser errors + console.warn / console.error"
        : "browser errors";
  const lines = [
    "",
    `  ${chalk.green("Mini program dev server is running")}`,
    `  URL        ${chalk.cyan(server.url)}`,
  ];
  if (page) lines.push(`  Page       ${chalk.cyan(pageUrl)}`);
  lines.push(
    `  Project    ${server.projectRoot}`,
    `  Base lib   ${server.baseLibVersion} (${server.baseLibSource})`,
    `  Setup      ${server.setupFile ?? "not used"}`,
    `  Console    ${consoleMode}`,
  );
  if (server.networkUrls.length > 0) {
    lines.push(`  Network    ${server.networkUrls.join(", ")}`);
  }
  lines.push("  Stop       Ctrl+C", "");
  console.log(lines.join("\n"));
}

interface ShutdownTarget {
  close(): Promise<void>;
}

interface ShutdownOptions {
  exit?: (code: number) => void;
  /** Register the handler that a repeated signal runs while close is pending. */
  onRepeatedSignal?: (handler: () => void) => void;
}

/** Signal-driven shutdown: first call closes, repeated calls exit 130. */
export function createShutdown(
  server: ShutdownTarget,
  {
    exit = (code: number): void => process.exit(code),
    onRepeatedSignal = (handler: () => void): void => {
      process.on("SIGINT", handler);
      process.on("SIGTERM", handler);
    },
  }: ShutdownOptions = {},
): { stop: () => void } {
  let stopping = false;
  const force = (): void => exit(130);
  const stop = (): void => {
    if (stopping) {
      force();
      return;
    }
    stopping = true;
    onRepeatedSignal(force);
    server.close().then(
      () => {
        console.log("\n  Stopped");
        exit(0);
      },
      (error: unknown) => {
        console.error(
          chalk.red(`\n  ✗ Failed to close the dev server: ${(error as Error).message}\n`),
        );
        exit(1);
      },
    );
  };
  return { stop };
}

export function waitForShutdown(server: MiniDevHandle): Promise<void> {
  return new Promise(() => {
    const { stop } = createShutdown(server);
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
    host: options.host || undefined,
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
