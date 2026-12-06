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
  return {
    url,
    networkUrls: server.networkUrls,
    projectRoot: server.project.root,
    baseLibVersion: server.baseLib.version,
    baseLibSource: server.baseLib.source,
    setupFile: server.setupFile,
    close: () => server.close(),
  };
}
