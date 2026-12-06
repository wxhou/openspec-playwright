#!/usr/bin/env node
/**
 * 为 dist/miniprogram-runner 生成复制清单：toolVersion + 逐文件 sha256。
 * init 用它复制与升级，doctor 用它校验，remove 用它判定归属。
 */
import { createHash } from "node:crypto";
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = "dist/miniprogram-runner";
const MANIFEST = "COPY-MANIFEST";
const NOTICES = ["LICENSE", "SOURCE.md"];

function walk(dir, files) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, files);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = relative(ROOT, full).split(sep).join("/");
    if (rel === MANIFEST) continue;
    files.push(rel);
  }
}

// Ship the upstream notice and provenance with the copied tree (MIT requires
// the notice); the manifest then distributes them into user projects.
for (const name of NOTICES) {
  copyFileSync(join("src/miniprogram-runner", name), join(ROOT, name));
}

const files = [];
walk(ROOT, files);
files.sort();

const entries = {};
for (const rel of files) {
  entries[rel] = createHash("sha256").update(readFileSync(join(ROOT, rel))).digest("hex");
}

const toolVersion = JSON.parse(readFileSync("package.json", "utf-8")).version;
writeFileSync(join(ROOT, MANIFEST), `${JSON.stringify({ toolVersion, files: entries }, null, 2)}\n`);
console.log(`runner manifest: ${files.length} files @ ${toolVersion}`);
