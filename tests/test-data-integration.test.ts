import { describe, it, expect, afterEach } from "vitest";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { join } from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PLAYWRIGHT_CLI = join(REPO_ROOT, "node_modules", "playwright", "cli.js");
const TEMPLATE = join(REPO_ROOT, "templates", "test-data.ts");
function makeConfig(root: string): string {
  return `import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "./tests", outputDir: ${JSON.stringify(join(root, "test-results"))}, reporter: "line", timeout: 15_000 });
`;
}

function makeProject(): string {
  mkdirSync(join(REPO_ROOT, "tmp"), { recursive: true });
  const root = mkdtempSync(join(REPO_ROOT, "tmp", "pw-testdata-"));
  mkdirSync(join(root, "tests"), { recursive: true });
  copyFileSync(TEMPLATE, join(root, "tests", "test-data.ts"));
  writeFileSync(join(root, "playwright.config.ts"), makeConfig(root));
  return root;
}

function runPlaywright(root: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [PLAYWRIGHT_CLI, "test", ...args], {
    cwd: root,
    encoding: "utf-8",
    timeout: 60_000,
    env: { ...process.env, CI: "1", ...env },
  });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

describe("test-data integration", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs cleanup when the test assertion fails", () => {
    const root = makeProject();
    roots.push(root);
    const marker = join(root, "cleaned.marker");
    writeFileSync(
      join(root, "tests", "failing.spec.ts"),
      `import { test, expect } from "./test-data";
import { writeFileSync } from "node:fs";
test("fails after registering cleanup", async ({ data }) => {
  data.onCleanup(() => writeFileSync(process.env.MARKER!, "cleaned"));
  expect(1).toBe(2);
});
`,
    );

    const { status, output } = runPlaywright(root, ["--retries=0", "--workers=1"], {
      MARKER: marker,
    });

    expect(status).not.toBe(0);
    expect(output).toMatch(/expect|toBe/i);
    expect(readFileSync(marker, "utf-8")).toBe("cleaned");
  });

  it("keeps values unique across parallel workers and a retry", () => {
    const root = makeProject();
    roots.push(root);
    const dataDir = join(root, "data");
    mkdirSync(dataDir);

    writeFileSync(
      join(root, "tests", "parallel.spec.ts"),
      `import { test, expect } from "./test-data";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
test.describe.configure({ mode: "parallel" });
const dir = process.env.DATA_DIR!;

function overlap(name: string, attempt: number) {
  const start = Date.now();
  appendFileSync(join(dir, "events.log"), \`\${name}-\${attempt} start \${start}\\n\`);
  const barrier = join(dir, "started");
  appendFileSync(barrier, "x");
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (existsSync(barrier) && readFileSync(barrier, "utf-8").length >= 2) break;
  }
  if (readFileSync(barrier, "utf-8").length < 2) throw new Error("workers did not overlap");
  const end = Date.now();
  appendFileSync(join(dir, "events.log"), \`\${name}-\${attempt} end \${end}\\n\`);
}

for (const name of ["a", "b"]) {
  test(name, async ({ data }, info) => {
    writeFileSync(join(dir, \`\${name}-\${info.retry}.txt\`), data.unique("v"));
    overlap(name, info.retry);
    if (name === "a" && info.retry === 0) expect(1).toBe(2);
  });
}
`,
    );

    const { status, output } = runPlaywright(root, ["--workers=2", "--retries=1"], {
      DATA_DIR: dataDir,
    });
    expect(status, output).toBe(0);

    const files = ["a-0.txt", "b-0.txt", "a-1.txt"];
    const values = files.map((file) => readFileSync(join(dataDir, file), "utf-8"));
    expect(new Set(values).size).toBe(files.length);

    const events = readFileSync(join(dataDir, "events.log"), "utf-8")
      .trim()
      .split("\n")
      .map((line) => line.split(" "));
    const interval = (name: string) => {
      const start = Number(events.find((e) => e[0] === name && e[1] === "start")?.[2]);
      const end = Number(events.find((e) => e[0] === name && e[1] === "end")?.[2]);
      return { start, end };
    };
    const a = interval("a-0");
    const b = interval("b-0");
    expect(a.start).toBeLessThanOrEqual(b.end);
    expect(b.start).toBeLessThanOrEqual(a.end);
  });
});
