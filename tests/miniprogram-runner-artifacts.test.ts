import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "dist/miniprogram-runner");
const MANIFEST = "COPY-MANIFEST";

interface Manifest {
  toolVersion: string;
  files: Record<string, string>;
}

function readManifest(): Manifest {
  try {
    return JSON.parse(readFileSync(join(ROOT, MANIFEST), "utf-8")) as Manifest;
  } catch {
    throw new Error(`${ROOT}/${MANIFEST} is missing — run \`npm run build\` first`);
  }
}

function listFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      listFiles(full, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = relative(ROOT, full).split(sep).join("/");
    if (rel !== MANIFEST) out.push(rel);
  }
  return out;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

describe("miniprogram runner artifacts", () => {
  it("lists every built file and nothing else", () => {
    const manifest = readManifest();
    expect(Object.keys(manifest.files).sort()).toEqual(listFiles(ROOT).sort());
  });

  it("records the current package version", () => {
    const manifest = readManifest();
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      version: string;
    };
    expect(manifest.toolVersion).toBe(pkg.version);
  });

  it("matches every recorded hash", () => {
    const manifest = readManifest();
    const mismatched = Object.entries(manifest.files)
      .filter(([rel, hash]) => sha256(join(ROOT, rel)) !== hash)
      .map(([rel]) => rel);
    expect(mismatched).toEqual([]);
  });

  it("keeps the browser runtime beside the node entries", () => {
    const files = listFiles(ROOT);
    expect(files).toContain("playwright.cjs");
    expect(files).toContain("setup.cjs");
    expect(files).toContain("dev.cjs");
    for (const name of ["host", "frame", "worker", "sw"]) {
      expect(files).toContain(`runtime/${name}.js`);
    }
  });

  it("carries no upstream runner package names", () => {
    const offenders = listFiles(ROOT)
      .filter((rel) => rel.endsWith(".cjs") || rel.endsWith(".d.cts"))
      .filter((rel) => readFileSync(join(ROOT, rel), "utf-8").includes("@open-wxa/wxa-runner"));
    expect(offenders).toEqual([]);
  });
});
