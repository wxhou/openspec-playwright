import type { ForwardConsole } from '../core/src/runtime/types';
import { DevServer } from '../core/src/server/DevServer';

/** `openspec-pw mini-dev` 传给开发服务器的选项；路径已由调用方解析成绝对路径 */
export interface MiniDevOptions {
  projectPath: string;
  port?: number;
  host?: string;
  baseLibVersion?: string;
  setup?: string | false;
  watch?: boolean;
  forwardConsole?: ForwardConsole;
  pageTransition?: boolean;
  webViewWindow?: boolean;
}

/** 启动结果，只暴露普通值，调用方不需要 runner 的类型 */
export interface MiniDevServer {
  url: string;
  networkUrls: string[];
  projectRoot: string;
  baseLibVersion: string;
  baseLibSource: string;
  setupFile: string | null;
  /** 编译出的页面路径；构建失败时为空 */
  pages: string[];
  close(): Promise<void>;
}

export async function startMiniDev(options: MiniDevOptions): Promise<MiniDevServer> {
  const server = new DevServer({
    projectPath: options.projectPath,
    port: options.port,
    host: options.host,
    baseLibVersion: options.baseLibVersion,
    setup: options.setup,
    watch: options.watch,
    forwardConsole: options.forwardConsole,
    pageTransition: options.pageTransition,
    webViewWindow: options.webViewWindow,
  });
  const url = await server.start();
  let pages: string[] = [];
  try {
    // 启动时已经构建过一次；失败已在终端报告，这里取页面列表供 --path 校验
    pages = (await server.builder.build()).pages;
  } catch {
    // 构建错误由页面本身显示
  }
  return {
    url,
    networkUrls: server.networkUrls,
    projectRoot: server.project.root,
    baseLibVersion: server.baseLib.version,
    baseLibSource: server.baseLib.source,
    setupFile: server.setupFile,
    pages,
    close: () => server.close(),
  };
}
