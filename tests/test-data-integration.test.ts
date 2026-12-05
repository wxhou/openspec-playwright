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
function dayStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}
function makeConfig(root: string): string {
  return `import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "./tests", outputDir: ${JSON.stringify(join(root, "test-results"))}, reporter: "line", timeout: 30_000 });
`;
}

function makeProject(): string {
  const base = join(REPO_ROOT, "tmp", dayStamp());
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "pw-testdata-"));
  mkdirSync(join(root, "tests"), { recursive: true });
  copyFileSync(TEMPLATE, join(root, "tests", "test-data.ts"));
  writeFileSync(join(root, "playwright.config.ts"), makeConfig(root));
  return root;
}

function runPlaywright(root: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [PLAYWRIGHT_CLI, "test", ...args], {
    cwd: root,
    encoding: "utf-8",
    timeout: 45_000,
    env: { ...process.env, CI: "1", E2E_RUN_ID: "", ...env },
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
  }, 60_000);

  it("lets cleanup use the request fixture after the test body", () => {
    const root = makeProject();
    roots.push(root);
    writeFileSync(
      join(root, "tests", "cleanup-request.spec.ts"),
      `import { test, expect } from "./test-data";
test("cleanup may call the API context", async ({ data, request }) => {
  data.onCleanup(() => request.storageState());
  expect(1).toBe(1);
});
`,
    );

    const { status, output } = runPlaywright(root, ["--retries=0", "--workers=1"]);

    expect(status, output).toBe(0);
  }, 60_000);

  it("fails the test when a cleanup action throws", () => {
    const root = makeProject();
    roots.push(root);
    writeFileSync(
      join(root, "tests", "cleanup-fails.spec.ts"),
      `import { test, expect } from "./test-data";
test("body passes but cleanup throws", async ({ data }) => {
  data.onCleanup(() => {
    throw new Error("cleanup boom");
  });
  expect(1).toBe(1);
});
`,
    );

    const { status, output } = runPlaywright(root, ["--retries=0", "--workers=1"]);

    expect(status).not.toBe(0);
    expect(output).toContain("cleanup boom");
  }, 60_000);

  it("prefixes fixture values with E2E_RUN_ID", () => {
    const root = makeProject();
    roots.push(root);
    const out = join(root, "value.txt");
    writeFileSync(
      join(root, "tests", "run-id.spec.ts"),
      `import { test } from "./test-data";
import { writeFileSync } from "node:fs";
test("writes a value", async ({ data }) => {
  writeFileSync(process.env.OUT!, data.unique("v"));
});
`,
    );

    const { status, output } = runPlaywright(root, ["--retries=0", "--workers=1"], {
      OUT: out,
      E2E_RUN_ID: "run-9",
    });

    expect(status, output).toBe(0);
    expect(readFileSync(out, "utf-8")).toMatch(/^run-9-v-[0-9a-f-]{36}$/);
  }, 60_000);

  it("rejects an unsafe E2E_RUN_ID with an actionable error", () => {
    const root = makeProject();
    roots.push(root);
    writeFileSync(
      join(root, "tests", "bad-run-id.spec.ts"),
      `import { test } from "./test-data";
test("never runs", async ({ data }) => {
  data.unique("v");
});
`,
    );

    const { status, output } = runPlaywright(root, ["--retries=0", "--workers=1"], {
      E2E_RUN_ID: "bad id",
    });

    expect(status).not.toBe(0);
    expect(output).toContain("E2E_RUN_ID may contain only");
  }, 60_000);

  it("keeps values unique across parallel workers and a retry", () => {
    const root = makeProject();
    roots.push(root);
    const dataDir = join(root, "data");
    mkdirSync(dataDir);

    writeFileSync(
      join(root, "tests", "parallel.spec.ts"),
      `import { test, expect } from "./test-data";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
test.describe.configure({ mode: "parallel" });
const dir = process.env.DATA_DIR!;

function overlap(name: string, attempt: number) {
  const start = Date.now();
  appendFileSync(join(dir, "events.log"), \`\${name}-\${attempt} start \${start}\\n\`);
  const barrier = join(dir, "started");
  appendFileSync(barrier, \`\${name}\\n\`);
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const started = readFileSync(barrier, "utf-8").split("\\n");
    if (started.includes("a") && started.includes("b")) break;
  }
  const started = readFileSync(barrier, "utf-8").split("\\n");
  if (!started.includes("a") || !started.includes("b")) throw new Error("workers did not overlap");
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
    // The barrier already forces the workers to overlap (a worker only ends
    // after both names appear). Comparing Date.now() across processes is not
    // reliable on Windows CI, so only require each attempt's own interval.
    for (const name of ["a-0", "b-0", "a-1"]) {
      const { start, end } = interval(name);
      expect(Number.isFinite(start)).toBe(true);
      expect(end).toBeGreaterThanOrEqual(start);
    }
  }, 60_000);
});
