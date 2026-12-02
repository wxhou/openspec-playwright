import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf-8");
}

describe("README anchors", () => {
  it("documents add api and --with-api in the English CLI tree", () => {
    const readme = read("README.md");
    expect(readme).toContain("openspec-pw add api");
    expect(readme).toContain("--with-api");
    expect(readme).toContain("### Web + API companion");
    expect(readme).toContain("**API Companion**");
    expect(readme).toContain("backfills a missing");
    expect(readme).toContain("Suite-aware commands");
    expect(readme).toContain("API suite before the Web suite");
    expect(readme).toContain("per-suite counts");
    expect(readme).toContain("renders the companion variant");
    expect(readme).toContain("keeps the static gate job credential-free");
    expect(readme).not.toContain("both UI and API scaffolds");
    expect(readme).toContain("use `add api` / `init --with-api`");
  });

  it("documents add api and --with-api in the Chinese CLI tree", () => {
    const readme = read("README.zh-CN.md");
    expect(readme).toContain("openspec-pw add api");
    expect(readme).toContain("--with-api");
    expect(readme).toContain("### Web + API 组合");
    expect(readme).toContain("**API Companion**");
    expect(readme).toContain("回填缺失的");
    expect(readme).toContain("套件感知命令");
    expect(readme).toContain("先跑 API 套件再跑 Web 套件");
    expect(readme).toContain("生成组合变体");
    expect(readme).toContain("静态 gate 作业不含凭据");
    expect(readme).not.toContain("同一项目同时生成 UI 与 API 两套脚手架");
    expect(readme).toContain("Web 项目需要 API 套件时用");
  });
});
