import { defineConfig } from "tsup";

const outDir = "dist/miniprogram-runner";

// tsup 默认读 cwd 的 tsconfig（本仓库是 NodeNext），会要求相对导入带扩展名；
// 显式指定 runner 自己的配置。
const tsconfig = "src/miniprogram-runner/tsconfig.json";

// Node 侧：Playwright fixture、setup 与探索用开发服务器入口。依赖 express/ws/less/sass 等在用户项目里安装。
// 保留 tsup 默认的 .cjs 扩展名：它自描述 CJS，不受宿主项目 "type" 影响，类型走 .d.cts。
const nodeEntries = {
  playwright: "src/miniprogram-runner/playwright/src/index.ts",
  setup: "src/miniprogram-runner/core/src/setup.ts",
  dev: "src/miniprogram-runner/cli/dev.ts",
};

// 浏览器侧：宿主页面、注入 iframe 的桥、Worker、Service Worker。
// 必须与入口同级输出到 runtime/，findRuntimeDir() 的第一候选才会命中。
const runtimeEntries = {
  "runtime/host": "src/miniprogram-runner/core/src/runtime/host/index.ts",
  "runtime/frame": "src/miniprogram-runner/core/src/runtime/frame.ts",
  "runtime/worker": "src/miniprogram-runner/core/src/runtime/worker.ts",
  "runtime/sw": "src/miniprogram-runner/core/src/runtime/sw.ts",
};

export default defineConfig([
  {
    entry: nodeEntries,
    outDir,
    tsconfig,
    format: ["cjs"],
    platform: "node",
    target: "node18",
    dts: true,
    sourcemap: true,
    clean: false,
    shims: true,
    external: [
      "@playwright/test",
      "chokidar",
      "esbuild",
      "express",
      "less",
      "sass",
      "ws",
    ],
  },
  {
    entry: runtimeEntries,
    outDir,
    tsconfig,
    format: ["iife"],
    platform: "browser",
    target: "es2020",
    sourcemap: true,
    clean: false,
    outExtension: () => ({ js: ".js" }),
  },
]);
