import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf-8");
}

describe("README anchors", () => {
  it("documents the API suite entry points in the English README", () => {
    const readme = read("README.md");
    expect(readme).toContain("openspec-pw add api");
    expect(readme).toContain("--with-api");
    expect(readme).toContain("### Web + API companion");
    expect(readme).toContain("E2E_API_BASE_URL");
    expect(readme).toContain("### Mini program");
  });

  it("documents the API suite entry points in the Chinese README", () => {
    const readme = read("README.zh-CN.md");
    expect(readme).toContain("openspec-pw add api");
    expect(readme).toContain("--with-api");
    expect(readme).toContain("### Web + API 组合");
    expect(readme).toContain("E2E_API_BASE_URL");
    expect(readme).toContain("### 小程序");
  });

  it("keeps the doctor command in both READMEs", () => {
    expect(read("README.md")).toContain("openspec-pw doctor");
    expect(read("README.zh-CN.md")).toContain("openspec-pw doctor");
  });
});
