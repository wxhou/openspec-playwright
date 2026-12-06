/**
 * 开发服务器
 *
 *   /                          宿主页面
 *   /__wxa__/app-info.json     构建信息（__wxConfig、页面列表、设备参数、setup）
 *   /__wxa__/setup.js          编译后的 setup 文件
 *   /__wxa__/appservice.html   逻辑层
 *   /__wxa__/webview/<page>.html  渲染层（路径与页面一致，wxml 里的相对资源路径因此能正确解析）
 *   /__wxa__/module/<file>.js  单个业务 JS 模块（含 workers 目录下的）
 *   /__wxa__/worker.js?id=     Worker 的入口
 *   /__wxa__/service-templates.js、page-templates.js  两层的模板（热更新时重新下发）
 *   /__wxa__/page-styles.js    渲染层的样式（热更新时重新下发）
 *   /__baselib__/*             官方基础库
 *   /__wxa__/proxy/<协议>/<域名><路径>  网络代理，如 /__wxa__/proxy/https/api.example.com/a?b=1
 *   /__wxa__/mock/<协议>/<域名><路径>   被拦截的请求在 Network 面板里的地址，由 Service Worker（runtime/sw.js）返回响应
 *   /__wxa__/fs/<会话>          文件系统接口（FileSystemManager），每个浏览器会话一份文件，会话标识见 runtime/fileSession.ts
 *   /__wxa__/tmp/<会话>         临时文件：POST ?type=png 保存，返回可直接访问的地址（GET 支持分段请求）；对该地址 HEAD 查大小、DELETE 删除
 *   /__wxa__/usr/<会话>/<路径>   用户目录（USER_DATA_PATH）下的文件，image 等组件和 uploadFile 按地址读取
 *   /__wxa__/region/<kind>     地区选择器用的行政区划数据（districts / streets），取自本机开发者工具
 *   /__wxa__/api/*             --devtools-login：wx.login 的 code、手机号，服务市场、插件的请求转发，只允许本机访问
 *   /__wxa__/socket            带自定义请求头的 WebSocket 转发，只接受同源连接
 *   /__wxa__/ws                文件变化通知：热更新（hot）或整页刷新（reload）；开启 forwardConsole 时浏览器从这里发来报错
 *   middlewares / 扩展挂载的路径  排在 runner 自己的路由之前
 *   其余路径                    小程序目录下的静态资源
 */

import { randomUUID } from 'crypto';
import { FileStore } from './FileStore';
import fs from 'fs';
import http, { IncomingMessage, ServerResponse } from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import express, { Express, NextFunction, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { readRegionData, resolveBaseLib, ResolvedBaseLib, usesIsolatedContext } from '../../../extractor/src/index';
import { AppBuilder } from '../project/AppBuilder';
import { MiniProgram } from '../project/MiniProgram';
import { ignoredStyleSources } from '../project/StyleMirror';
import { MOCK_PREFIX, PROXY_PREFIX } from '../runtime/networkPanel';
import type { AppInfo, DeviceProfile, ForwardConsole } from '../runtime/types';
import { hostHtml } from './html';
import { AppSource, DEFAULT_DEVICE, routeApp } from './appRoutes';
import { serverOrigin } from './address';
import { ignoreListSourceMap } from './ignoreList';
import { ignoreConsoleHook, printBrowserReports } from './forwardConsole';
import { handleProxy } from './proxy';
import { createSocketProxy } from './socketProxy';
import { planHotUpdate } from './hmr';
import { DevtoolsSession, devtoolsSession, TicketNotAllowed, TicketSource } from './developerTicket';
import { AppBuild, PluginStore } from './plugins';
import { devtoolsLoginRouter } from './devtoolsLogin';
import { requireUsableTicket, WechatDevClient } from './wechatDev';
import { bundleSetup, collectSetupEnv, findSetupFile } from './setup';
import { ProjectWatcher, watchProject } from './watcher';
import { applyExtensions, DevServerExtension, ExtensionEntry } from './extensions';

/** 注入每个渲染层页面的脚本，src 与 content 二选一 */
export type WebviewScript = ({ src: string; content?: never } | { content: string; src?: never }) & {
  /**
   * 'head'：在基础库（WAWebview.js）之前执行，用于要赶在基础库之前注册事件监听的脚本，执行时还没有 document.body；
   * 'body'（默认）：在 <body> 开头、页面开始渲染之前执行。不能放在 <body> 末尾：基础库渲染时会换掉 body，
   *   之后才解析到的脚本落在脱离文档的旧 body 里，不会执行
   */
  position?: 'head' | 'body';
};

/** 挂在开发服务器上的中间件：按前缀匹配，handler 收到的 req.url 已去掉 path 这段前缀 */
export interface DevServerMiddleware {
  /** 以 / 开头的字面量路径前缀，如 /__tool__；不能是 /，不能含通配符和参数，也不能落在 runner 保留的前缀下（见 RESERVED_PREFIXES） */
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void;
}

/** runner 自己使用的路径前缀，中间件不能占用 */
const RESERVED_PREFIXES = ['/__wxa__', '/__baselib__', '/__plugin__'];

/**
 * 交给 routeApp 的路径；其余 /__wxa__ 路径（运行时、文件接口等）不用等构建。
 * 渲染层下只认 .html：页面里用相对路径请求的图片等资源要交给后面的静态资源路由，不能带上 withBuild 的 no-store
 */
const APP_ROUTES = /^\/(?:__wxa__\/(?:appservice\.html|subcontext\.html|worker\.js|service-|page-|webview\/.+\.html$|plugin\/|module\/)|__plugin__\/)/;

export interface DevServerOptions {
  projectPath: string;
  /** 不传时从 3000 起找空闲的端口；指定的端口被占用时启动失败；传 0 使用随机端口 */
  port?: number;
  /** 监听地址，默认 localhost；0.0.0.0 或 :: 时局域网也能访问 */
  host?: string;
  /** 指定基础库版本，默认使用本机已安装的最新兼容版本 */
  baseLibVersion?: string;
  baseLibCacheDir?: string;
  watch?: boolean;
  device?: Partial<DeviceProfile>;
  /** navigateTo / navigateBack 时滑动页面内容，默认 false */
  pageTransition?: boolean;
  /**
   * 小程序启动前执行的 setup 文件；默认使用项目目录下的 wxa.setup.ts / .js / .mjs，传 false 不使用
   * 环境变量在构造时读取，只暴露 WXA_ 前缀的变量
   */
  setup?: string | false;
  /** 浏览器端运行时（host.js / frame.js）所在目录，默认取构建产物 */
  runtimeDir?: string;
  /**
   * 借本机微信开发者工具的登录态访问微信后台：真实的 wx.login code 和手机号、服务市场、插件。
   * 要先登录开发者工具，会真实请求微信
   */
  devtoolsLogin?: boolean;
  /**
   * 把浏览器里的报错打印到终端：'errors' 转发运行时错误和未实现 API 的提醒，'all' 再加上 console.warn / console.error。
   * 默认不转发；命令行默认 'errors'，检测到编程助手时 'all'
   */
  forwardConsole?: ForwardConsole;
  /**
   * web-view 的网页在新窗口打开，而不是嵌在模拟器里的 iframe 中。网页成为顶层页面，
   * 和模拟器域名不同时 Cookie 也能正常使用；默认 false
   */
  webViewWindow?: boolean;
  /** 注入每个渲染层页面（含插件页面、跳转后新建的页面）的脚本，供检查器等开发工具使用 */
  webviewScripts?: WebviewScript[];
  /** 挂在开发服务器上的中间件，供开发工具提供自己的页面和接口 */
  middlewares?: DevServerMiddleware[];
  /**
   * wxml 交给 wcc 编译前的转换，file 是相对小程序根目录的路径（如 pages/index/index.wxml）。
   * 不能改变行数，编译错误和热更新才能对应到源文件；相同输入要返回相同输出。源文件不会被修改
   */
  wxmlTransform?: (code: string, file: string) => string;
  /** 开发服务器扩展：把上面几个扩展点打包在一起的开发工具，按顺序合并在直接给出的选项之后，见 extensions.ts */
  extensions?: DevServerExtension[];
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export { DEFAULT_DEVICE };

export class DevServer {
  readonly project: MiniProgram;
  readonly builder: AppBuilder;
  readonly baseLib: ResolvedBaseLib;
  /** 生效的 setup 文件绝对路径，没有时为 null */
  readonly setupFile: string | null;
  /** 扩展提供的页面，按扩展的顺序 */
  readonly extensionEntries: ExtensionEntry[];
  private readonly setupEnv: Record<string, string>;
  private readonly device: DeviceProfile;
  private readonly logger: Pick<Console, 'log' | 'warn' | 'error'>;
  private readonly app: Express;
  private server: http.Server | null = null;
  private socketProxy: WebSocketServer | null = null;
  private sockets: WebSocketServer | null = null;
  private watcher: ProjectWatcher | null = null;
  /** 上次编译失败时页面上显示着错误，修好后整页刷新才能清掉 */
  private lastBuildFailed = false;
  private address = '';
  private lanAccess = false;
  /** 运行时生成的临时文件（canvas 导出、拍照等），随服务器进程存在 */
  private readonly fileSessions = new Map<string, FileStore>();
  private readonly devtoolsLogin: boolean;
  /** 开启 --devtools-login 时才有 */
  private readonly devtools: DevtoolsSession | null;
  private readonly ticketSource: TicketSource | null;
  private readonly plugins: PluginStore;

  /** 选项里直接给出的扩展点与各个扩展合并后的结果 */
  private readonly webviewScripts: WebviewScript[];
  private readonly middlewares: DevServerMiddleware[];

  constructor(private readonly options: DevServerOptions) {
    this.logger = options.logger || console;
    this.project = new MiniProgram(path.resolve(options.projectPath));
    for (const { plugin, files } of ignoredStyleSources(this.project, this.project.styleSetting)) {
      this.logger.warn(
        `[wxa-runner] ${files.length} 个 ${plugin} 样式文件不会生效（如 ${files[0]}）：project.config.json 的 setting.useCompilerPlugins 没有开启 ${plugin}，开发者工具同样不编译它们`
      );
    }
    const extended = applyExtensions(options, options.extensions ?? [], { projectPath: this.project.projectPath, root: this.project.root });
    extended.middlewares.forEach(({ path: mountPath }) => assertMountPath(mountPath));
    this.webviewScripts = extended.webviewScripts;
    this.middlewares = extended.middlewares;
    this.extensionEntries = extended.entries;
    this.baseLib = resolveBaseLib({ version: options.baseLibVersion, cacheDir: options.baseLibCacheDir });
    if (!this.baseLib.compatible) {
      this.logger.warn(`[wxa-runner] 基础库 ${this.baseLib.version} 高于已验证的版本范围，可能无法正常运行`);
    }
    this.devtoolsLogin = options.devtoolsLogin === true;
    // 有生效的 ext.json 就是三方平台代开发：运行时 appid 用授权方，登录、插件、账号信息都跟着走
    if (this.project.activeExtJson()) {
      const projectAppid = this.project.appid;
      this.logger.log(
        `[wxa-runner] 三方平台代开发模式（ext.json）：运行时 appid ${this.project.runtimeAppid}` +
          (this.project.runtimeAppid === projectAppid ? '' : `，项目 appid ${projectAppid}`)
      );
    }
    // 直接复用开发者工具里已打开的那个项目：三方平台代开发的项目 appid 是服务商的模板 appid，
    // 模拟器按 ext.json 的 extAppid 运行，它自己调 wx.login 拿到的 code 就属于授权方；
    // 反过来用服务商账号新建 appid 为授权方的项目，开发者工具会以「登录用户不是该小程序的开发者」拒绝
    this.devtools = this.devtoolsLogin
      ? devtoolsSession(this.project.projectPath, this.logger, { simulatorLogin: this.project.activeExtJson() !== null })
      : null;
    this.ticketSource = this.devtools?.findTicket ?? null;
    this.plugins = new PluginStore(this.ticketSource && new WechatDevClient(this.project.runtimeAppid, this.ticketSource), this.logger);
    this.device = { ...DEFAULT_DEVICE, ...options.device };
    this.builder = new AppBuilder(this.project, { wxmlTransform: extended.wxmlTransform });
    this.setupFile = resolveSetupFile(options.setup, this.project.projectPath);
    this.setupEnv = collectSetupEnv(process.env);
    this.app = this.createApp();
  }

  /** 本机访问的地址 */
  get url(): string {
    return this.address;
  }

  /** 局域网里其他设备访问的地址，每块网卡一个；只监听本机时为空 */
  get networkUrls(): string[] {
    if (!this.lanAccess) return [];
    const { port } = new URL(this.address);
    return Object.values(os.networkInterfaces())
      .flat()
      .filter(net => net && net.family === 'IPv4' && !net.internal)
      .map(net => `http://${net!.address}:${port}`);
  }

  async start(): Promise<string> {
    // 等文件监听就绪再构建：uni-app 等构建工具写出首轮产物就启动开发服务器，其余文件还在陆续写入。
    // 就绪前写入的文件构建时能读到，之后写入的由监听触发重新编译
    if (this.options.watch !== false) await this.startWatching();

    // 先构建一次：编译错误在终端里立即可见
    try {
      const build = await this.builder.build();
      this.logger.log(`[wxa-runner] 编译完成：${build.pages.length} 个页面，${build.components.length} 个组件，${build.durationMs}ms`);
    } catch (error) {
      this.lastBuildFailed = true;
      this.logger.error(`[wxa-runner] 编译失败：\n${(error as Error).message}`);
    }

    const server = http.createServer(this.app);
    // 浏览器只发来报错，单条用不了 64KB
    this.sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    this.sockets.on('connection', socket => {
      // 消息超过 maxPayload 等协议错误时 ws 会断开这个连接；没有监听器的 error 事件会让整个进程退出
      socket.on('error', () => undefined);
      if (this.options.forwardConsole) printBrowserReports(socket, this.logger);
    });
    this.socketProxy = createSocketProxy();
    server.on('upgrade', (req, socket, head) => {
      if (req.url === '/__wxa__/socket') {
        this.socketProxy!.handleUpgrade(req, socket, head, ws => this.socketProxy!.emit('connection', ws, req));
        return;
      }
      if (req.url?.startsWith('/__wxa__/ws')) {
        this.sockets!.handleUpgrade(req, socket, head, ws => this.sockets!.emit('connection', ws, req));
      } else {
        socket.destroy();
      }
    });

    const host = this.options.host || 'localhost';
    let port: number;
    try {
      port = await listen(server, this.options.port, host, this.logger);
    } catch (error) {
      await this.watcher?.close();
      this.watcher = null;
      throw error;
    }
    this.server = server;
    this.lanAccess = LOCAL_HOST_OF_ANY_ADDRESS.has(host);
    this.address = serverOrigin(LOCAL_HOST_OF_ANY_ADDRESS.get(host) ?? host, port);

    // 启动时先取一次：新版开发者工具要先为项目开启自动化接口，第一次 wx.login 就不用等；不可用时在终端提示原因
    this.ticketSource?.()
      .then(requireUsableTicket)
      .catch(error => {
        // 微信后台不给这个 appid 票据时取不到是常态，wx.login 会退回模拟器并在那时提示一次，不必报成「暂不可用」
        if (error instanceof TicketNotAllowed && this.devtools?.loginCode) return;
        this.logger.warn(`[wxa-runner] 开发者工具的登录态暂不可用（--devtools-login）：${error.message}`);
      });
    return this.address;
  }

  async close() {
    await this.watcher?.close();
    this.sockets?.clients.forEach(client => client.terminate());
    this.sockets?.close();
    this.socketProxy?.clients.forEach(client => client.terminate());
    this.socketProxy?.close();
    const server = this.server;
    this.server = null;
    if (server) {
      // 浏览器和 fetch 的 keep-alive 连接会让 close() 一直等到超时
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    this.fileSessions.clear();
    this.builder.dispose();
  }

  private createApp(): Express {
    const app = express();
    const root = this.project.root;
    const noStore = (res: Response) => res.setHeader('Cache-Control', 'no-store');

    for (const { path: mountPath, handler } of this.middlewares) {
      app.use(mountPath, (req, res, next) => handler(req, res, next));
    }

    app.get('/', (_req, res) => {
      noStore(res);
      res.type('html').send(hostHtml());
    });

    app.get('/favicon.ico', (_req, res) => {
      res.status(204).end();
    });

    app.get('/__wxa__/app-info.json', async (_req, res) => {
      noStore(res);
      // runtimeAppid 会读 ext.json，编辑时存了半成品会抛错：放进 try 里，别让请求挂住
      const common = {
        baseLibVersion: this.baseLib.version,
        device: this.device,
        pageTransition: this.options.pageTransition ?? false,
        devtoolsLogin: this.devtoolsLogin,
        socketProxy: true,
        forwardConsole: this.options.forwardConsole ?? false,
        webViewWindow: this.options.webViewWindow ?? false
      };
      try {
        // 宿主打开小程序时先取 app-info：这时重新决定用哪些插件，之后的请求都按这个结果
        const build = await this.plugins.refresh(await this.builder.build());
        const info: AppInfo = {
          ...common,
          appid: this.project.runtimeAppid,
          version: build.version,
          wxConfig: build.wxConfig,
          pages: build.pages
        };
        if (this.setupFile) info.setup = await this.setupInfo(this.setupFile);
        res.json(info);
      } catch (error) {
        res.json({ ...common, appid: this.project.appid, version: 0, wxConfig: {}, pages: [], buildError: (error as Error).message });
      }
    });

    app.get('/__wxa__/setup.js', async (_req, res) => {
      noStore(res);
      if (!this.setupFile) {
        res.status(404).type('text').send('没有 setup 文件');
        return;
      }
      try {
        res.type('js').send(await bundleSetup(this.setupFile));
      } catch (error) {
        res.status(500).type('text').send((error as Error).message);
      }
    });

    // 逻辑层、子上下文、渲染层的页面与代码，见 appRoutes.ts
    app.get(APP_ROUTES, this.withBuild((build, req, res, next) => {
      const response = routeApp(this.appSource(build), new URL(req.originalUrl, 'http://localhost'));
      if (!response) return next();
      res.status(response.status).type(response.type);
      res.send(typeof response.body === 'string' ? response.body : Buffer.from(response.body.buffer, response.body.byteOffset, response.body.byteLength));
    }));

    app.get('/__wxa__/runtime/frame.js.map', (_req, res, next) => {
      const file = path.join(this.runtimeDir(), 'frame.js.map');
      if (!fs.existsSync(file)) return next();
      res.type('json').send(ignoreConsoleHook(fs.readFileSync(file, 'utf8')));
    });
    app.use('/__wxa__/runtime', express.static(this.runtimeDir(), {
      cacheControl: false,
      // Service Worker 默认只能接管自己所在目录下的页面，宿主页面在根路径
      setHeaders: (res, file) => {
        if (path.basename(file) === 'sw.js') res.setHeader('Service-Worker-Allowed', '/');
      }
    }));
    // 基础库脚本加入 DevTools 的忽略列表，原始代码就是脚本本身（换个地址，免得和脚本混为一个文件）
    const sourceMaps = new Map<string, string>();
    app.get(/^\/__baselib__\/(.+\.js)\.map$/, (req, res, next) => {
      const file = path.resolve(this.baseLib.dir, req.params[0]);
      if (!file.startsWith(this.baseLib.dir + path.sep) || !fs.existsSync(file)) return next();
      if (!sourceMaps.has(file)) sourceMaps.set(file, ignoreListSourceMap(fs.readFileSync(file, 'utf8'), `${path.basename(file)}?original`));
      res.type('json').send(sourceMaps.get(file));
    });
    app.use('/__baselib__', express.static(this.baseLib.dir, {
      maxAge: '1d',
      setHeaders: (res, file) => {
        if (file.endsWith('.js')) res.setHeader('SourceMap', `${path.basename(file)}.map`);
      }
    }));
    // 用 app.use 而不是 app.all('…/*')：后者会先解码路径，见 handleProxy
    app.use(PROXY_PREFIX, express.raw({ type: () => true, limit: '100mb' }), handleProxy);
    // 被拦截的请求本该由 Service Worker 返回响应，到这里说明它没有生效
    app.use(MOCK_PREFIX, (_req, res) => {
      res.status(503).type('text').send('这个请求已被拦截规则拦下，这里只用于在 Network 面板里显示它。'
        + 'Service Worker 没有生效（如 DevTools 勾选了 Bypass for network），看不到拦截规则给出的响应');
    });

    // 每个浏览器会话一份 FileStore：刷新复用，不同的浏览器上下文（Playwright 的每个用例）互不可见。
    // 会话标识要拼进文件地址，只接受 fileSession() 生成的格式；不合法时返回 null
    const sessionFiles = (session: string): FileStore | null => {
      if (!/^[a-z0-9-]{1,80}$/i.test(session)) return null;
      let files = this.fileSessions.get(session);
      if (!files) {
        files = new FileStore([`/__wxa__/usr/${session}`, `/__wxa__/tmp/${session}`]);
        this.fileSessions.set(session, files);
      }
      return files;
    };
    app.post('/__wxa__/fs/:session', express.json({ limit: '150mb' }), (req, res) => {
      const files = sessionFiles(req.params.session);
      if (!files) {
        res.status(400).json({ error: `invalid filesystem session ${req.params.session}` });
        return;
      }
      // 文件不存在等是接口的正常失败，照样返回 200，免得每次失败都在浏览器控制台留下一条请求错误（基础库启动时就会探测不存在的文件）
      try {
        res.json({ result: files.execute(req.body.operation, req.body.args || {}) });
      } catch (error) {
        res.json({ error: (error as Error).message });
      }
    });

    // 返回完整的 http 地址：image、video 组件只原样使用 http(s) 地址。
    app.post('/__wxa__/tmp/:session', express.raw({ type: () => true, limit: '100mb' }), (req, res) => {
      const type = String(req.query.type || 'png');
      if (!/^[a-z0-9]+$/i.test(type)) {
        res.status(400).type('text').send(`非法的文件类型 ${type}`);
        return;
      }
      const files = sessionFiles(req.params.session);
      if (!files) {
        res.status(400).type('text').send(`非法的会话标识 ${req.params.session}`);
        return;
      }
      const filePath = `/__wxa__/tmp/${req.params.session}/${randomUUID()}.${type}`;
      files.write(filePath, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
      res.json({ url: `${req.protocol}://${req.get('host')}${filePath}` });
    });
    app.get('/__wxa__/region/:kind', (req, res) => {
      const kind = req.params.kind;
      const data = kind === 'districts' || kind === 'streets' ? readRegionData(kind) : null;
      if (!data) {
        res.status(404).end();
        return;
      }
      res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=86400').send(data);
    });

    app.get<{ kind: string; session: string; 0: string }>('/__wxa__/:kind(usr|tmp)/:session/*', (req, res) => {
      const files = this.fileSessions.get(req.params.session);
      const node = files?.stat(`/__wxa__/${req.params.kind}/${req.params.session}/` + req.params[0]);
      if (!node || node.dir) {
        res.status(404).end();
        return;
      }
      const data = Buffer.from(node.data.buffer, node.data.byteOffset, node.data.byteLength);
      res.type(path.extname(req.params[0]));
      // 每次写入更新版本号，追加和 Range 请求不再对整份文件计算哈希。
      res.setHeader('ETag', `"${node.etag}"`);
      // 支持分段请求，video 组件播放临时文件时才能跳转（不支持时浏览器认为视频不能跳转，seek 不起作用）
      res.setHeader('Accept-Ranges', 'bytes');
      const ranges = req.range(data.length);
      if (ranges === -1) {
        res.status(416).setHeader('Content-Range', `bytes */${data.length}`);
        res.end();
        return;
      }
      if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
        const { start, end } = ranges[0];
        res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${data.length}`);
        res.send(data.subarray(start, end + 1));
        return;
      }
      res.send(data);
    });
    app.delete<{ session: string; 0: string }>('/__wxa__/tmp/:session/*', (req, res) => {
      try {
        const files = this.fileSessions.get(req.params.session);
        if (!files) throw new Error('file not exist');
        files.remove(`/__wxa__/tmp/${req.params.session}/` + req.params[0], { dir: false });
        res.status(204).end();
      } catch {
        res.status(404).end();
      }
    });

    // 登录票据属于开发者工具当前登录的账号和它打开的项目（project.config.json 的 appid）。
    // 三方平台代开发时项目 appid 是服务商模板 appid，jslogin 产出的 code 属于它，换不了授权方的登录态，
    // 所以让开发者工具的模拟器自己调 wx.login（按 ext.json 的 extAppid 出 code）；ticket 仍按项目 appid 取
    if (this.devtools) {
      app.use(
        '/__wxa__/api',
        devtoolsLoginRouter(this.project.appid, this.devtools.findTicket, this.devtools.loginCode, {
          simulatorLogin: this.project.activeExtJson() !== null
        })
      );
    }

    // 渲染层页面路径下的相对资源（如 ../../images/a.png）
    app.use('/__wxa__/webview', express.static(root));
    app.use(express.static(root));

    app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
      this.logger.error('[wxa-runner]', error);
      res.status(500).type('text').send(error.message);
    });

    return app;
  }

  /** 先编译一遍 setup：编译错误随 app-info 交给宿主显示，而不是让浏览器 import 失败 */
  private async setupInfo(file: string): Promise<NonNullable<AppInfo['setup']>> {
    try {
      await bundleSetup(file);
      return { env: this.setupEnv };
    } catch (error) {
      return { env: this.setupEnv, error: (error as Error).message };
    }
  }

  /** 构建结果并入这次打开小程序时决定用的插件 */
  private async currentBuild(): Promise<AppBuild> {
    return this.plugins.current(await this.builder.build());
  }

  /** 需要构建结果的路由；构建失败时返回错误文本 */
  private appSource(build: AppBuild): AppSource {
    return {
      build,
      moduleScript: id => this.builder.getModuleScript(id),
      baseLib: { version: this.baseLib.version, hasWorker: fs.existsSync(path.join(this.baseLib.dir, 'WAWorker.js')) },
      isolated: usesIsolatedContext(this.baseLib.version),
      hot: this.hotEnabled,
      webviewScripts: this.webviewScripts
    };
  }

  private withBuild(handler: (build: AppBuild, req: Request, res: Response, next: NextFunction) => void) {
    return async (req: Request, res: Response, next: NextFunction) => {
      res.setHeader('Cache-Control', 'no-store');
      let build: AppBuild;
      try {
        build = await this.currentBuild();
      } catch (error) {
        res.status(500).type('text').send((error as Error).message);
        return;
      }
      try {
        handler(build, req, res, next);
      } catch (error) {
        next(error);
      }
    };
  }

  private runtimeDir(): string {
    return findRuntimeDir(this.options.runtimeDir);
  }


  /** 只在监听文件变化时打开基础库的热更新开关，跑测试（watch: false）时运行环境与真机一致 */
  private get hotEnabled(): boolean {
    return this.options.watch !== false;
  }

  /** 返回初次扫描完成的时刻，此前已存在的文件不会作为改动报告 */
  private startWatching(): Promise<void> {
    // 项目目录下的 setup 文件不一定在小程序根目录（miniprogramRoot）里
    const watched = [this.project.root];
    const outsideRoot = (file: string) => path.relative(this.project.root, file).startsWith('..');
    if (this.setupFile && outsideRoot(this.setupFile)) watched.push(this.setupFile);
    // less / sass 编译插件的设置在这里，改了要重新编译样式
    const projectConfig = path.join(this.project.projectPath, 'project.config.json');
    if (outsideRoot(projectConfig) && fs.existsSync(projectConfig)) watched.push(projectConfig);

    this.watcher = watchProject(this.project.root, watched, async ({ files, structural }) => {
      const reloadOnly = structural || this.lastBuildFailed;
      this.builder.invalidate(files);
      const label = files.length > 3 ? `${files.slice(0, 3).join(', ')} 等 ${files.length} 个文件` : files.join(', ');

      try {
        const build = await this.builder.build();
        this.lastBuildFailed = false;
        const plan = reloadOnly ? null : planHotUpdate(files, build);
        this.logger.log(`[wxa-runner] ${label} 已更新，重新编译 ${build.durationMs}ms${plan ? '，热更新' : ''}`);
        this.broadcast(plan ? { type: 'hot', version: build.version, ...plan } : { type: 'reload' });
      } catch (error) {
        this.lastBuildFailed = true;
        const message = (error as Error).message;
        this.logger.error(`[wxa-runner] 编译失败：\n${message}`);
        this.broadcast({ type: 'error', message });
      }
    });
    return this.watcher.ready;
  }

  private broadcast(message: Record<string, unknown>) {
    const data = JSON.stringify(message);
    this.sockets?.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) client.send(data);
    });
  }
}

const DEFAULT_PORT = 3000;
/** 监听所有地址时，本机访问用的地址：0.0.0.0 只监听 IPv4，localhost 可能解析到 IPv6 的 ::1 */
export const LOCAL_HOST_OF_ANY_ADDRESS = new Map([['0.0.0.0', '127.0.0.1'], ['::', 'localhost']]);

/** 开始监听，返回实际的端口。没指定端口时从 3000 起往后找空闲的，换了端口在终端提示 */
export async function listen(server: http.Server, port: number | undefined, host: string, logger: Pick<Console, 'warn'>): Promise<number> {
  for (let candidate = port ?? DEFAULT_PORT; ; candidate++) {
    // macOS 允许本机地址和所有地址上各有一个进程占着同一端口，两个方向都能绑定成功，打开 localhost 会进到哪边说不准
    const taken = (await takenOnLocalAddresses(candidate)) || !(await bind(server, candidate, host));
    if (!taken) {
      const actual = (server.address() as net.AddressInfo).port;
      if (port === undefined && actual !== DEFAULT_PORT) logger.warn(`[wxa-runner] 端口 ${DEFAULT_PORT} 已被占用，改用 ${actual}`);
      return actual;
    }
    if (port !== undefined) throw new Error(`端口 ${port} 已被占用：先关闭占用它的进程，或用 --port 换一个端口`);
  }
}

/** 返回 false 表示端口已被占用 */
function bind(server: net.Server, port: number, host: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve(true);
    });
  });
}

async function takenOnLocalAddresses(port: number): Promise<boolean> {
  for (const address of ['127.0.0.1', '::1', '0.0.0.0', '::']) {
    const probe = net.createServer();
    // 没有这个地址（如关掉了 IPv6）时不算占用
    const free = await bind(probe, port, address).catch(() => true);
    if (!free) return true;
    await new Promise(resolve => probe.close(resolve));
  }
  return false;
}

/**
 * 中间件路径不能盖住宿主页面，也不能落在 runner 保留的前缀下。
 * Express 把路径当模式匹配（支持 * 和 :参数）且不区分大小写，所以只收字面量路径，按小写比较保留前缀
 */
function assertMountPath(mountPath: string): void {
  const literal = typeof mountPath === 'string' && /^(\/[\w.~-]+)+$/.test(mountPath);
  const lower = literal ? mountPath.toLowerCase() : '';
  const reserved = RESERVED_PREFIXES.some(prefix => lower === prefix || lower.startsWith(prefix + '/'));
  if (!literal || reserved) {
    throw new Error(
      `中间件路径 ${String(mountPath)} 不可用：要以 / 开头，只含字母、数字和 _ . ~ -（不支持通配符和参数），不能是 /，` +
      `也不能用 wxa-runner 保留的前缀 ${RESERVED_PREFIXES.join('、')}（不区分大小写）`
    );
  }
}

function resolveSetupFile(option: string | false | undefined, projectPath: string): string | null {
  if (option === false) return null;
  if (!option) return findSetupFile(projectPath);
  const file = path.resolve(option);
  if (!fs.existsSync(file)) throw new Error(`找不到 setup 文件：${file}`);
  return file;
}

/**
 * 浏览器端运行时（host.js、frame.js 等）所在目录：给了 explicit 就用它，否则找本包的构建产物
 * @throws 都没有 host.js 时（源码运行但还没 npm run build）
 */
export function findRuntimeDir(explicit?: string): string {
  const candidates = [
    explicit,
    path.join(__dirname, 'runtime'),
    path.join(__dirname, '../runtime'),
    path.join(__dirname, '../../dist/runtime')
  ].filter((dir): dir is string => !!dir);
  const found = candidates.find(dir => fs.existsSync(path.join(dir, 'host.js')));
  if (!found) {
    throw new Error(
      '找不到浏览器端运行时（host.js）：runner 副本不完整。生成项目里运行 openspec-pw update 重新同步；在本仓库开发时先执行 npm run build'
    );
  }
  return found;
}
