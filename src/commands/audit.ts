import {
  existsSync,
  readdirSync,
  readFileSync,
} from "fs";
import { join, relative, sep, sep as pathSep } from "path";
import chalk from "chalk";
import {
  API_SUITE_ROOT,
  SHARED_FILE_NAMES,
  TIMEOUT,
  detectAppServer,
  diagnoseProjectShape,
  resolveProjectTarget,
} from "../shared/index.js";
import { execFileSync } from "../shared/exec.js";

interface AuditResult {
  fileName: string;
  issue: string;
  detail?: string;
}

export async function audit(opts?: { gate?: boolean }): Promise<number> {
  const projectRoot = process.cwd();
  const shapeReport = diagnoseProjectShape(projectRoot);
  if (shapeReport.invalid) {
    console.error(chalk.red(`\n  ✗ ${shapeReport.invalid.message}\n`));
    return 2;
  }
  const shape = shapeReport.shape;
  const testsDir = join(projectRoot, "tests", "playwright");
  const apiDir = join(projectRoot, API_SUITE_ROOT);
  const target = resolveProjectTarget(projectRoot);

  const roots: Array<{ layer: "web" | "api"; dir: string }> = [];
  if (existsSync(testsDir)) roots.push({ layer: "web", dir: testsDir });
  if (shape.apiCompanion && existsSync(apiDir)) {
    roots.push({ layer: "api", dir: apiDir });
  }

  if (roots.length === 0) {
    console.log(
      chalk.yellow("  tests/playwright/ not found. Run `openspec-pw init` first.\n"),
    );
    return 0;
  }

  console.log(chalk.blue("\n🔍 OpenSpec Playwright: Audit\n"));

  const results: AuditResult[] = [];

  // 1. Get sitemap routes
  const sitemapResult = await getSitemapRoutes(projectRoot);
  const allRoutes = sitemapResult.routes;
  if (sitemapResult.note) {
    console.log(chalk.gray(`  ℹ ${sitemapResult.note}`));
  }

  // 2. Get OpenSpec change names
  const changeNames = await getChangeNames(projectRoot);

  // 3. Scan all spec files recursively across every suite root
  const scanned = roots.flatMap((root) =>
    collectSpecFiles(root.dir).map((file) => ({ file, root })),
  );

  // 4. Audit each spec file
  const SHARED_FILES = SHARED_FILE_NAMES;

  for (const { file, root } of scanned) {
    const relPath = relative(root.dir, file).split(sep).join("/");
    const content = readFileSync(file, "utf-8");

    // Skip shared files
    const fileName = relPath.split("/").pop() ?? "";
    if (SHARED_FILES.has(fileName)) continue;

    // 4a. Orphaned spec file: no matching OpenSpec change. Only root-level
    // files are old-style; change-scoped files live under changes/<name>/.
    const changeName = fileName.replace(".spec.ts", "");
    if (root.layer === "web" && !relPath.includes("/")) {
      if (changeNames.length > 0 && !changeNames.includes(changeName)) {
        results.push({
          fileName: relPath,
          issue: "Orphaned spec file",
          detail: `No matching OpenSpec change found. Consider migrating to tests/playwright/changes/${changeName}/`,
        });
      }
    }

    // 4b. Check for hardcoded URLs not in sitemap. The sitemap is a Web
    // artifact; API specs legitimately call non-page endpoints.
    if (root.layer !== "web") continue;
    const urlMatches = content.match(/https?:\/\/[^\s'"]+/g);
    if (urlMatches) {
      for (const url of urlMatches) {
        const pathname = new URL(url).pathname;
        if (
          pathname !== "/" &&
          allRoutes.length > 0 &&
          !allRoutes.includes(pathname) &&
          !allRoutes.some((r) => pathname.startsWith(r))
        ) {
          results.push({
            fileName: relPath,
            issue: "Route not in sitemap",
            detail: `Found URL: ${url}`,
          });
        }
      }
    }
  }

  // 4c. Spec-anchor retire check: tests anchored to requirements that no
  // longer exist in the main spec. Report-only — audit never deletes.
  const anchorStats: string[] = [];
  for (const root of roots) {
    const rootFiles = scanned
      .filter((entry) => entry.root.dir === root.dir)
      .map((entry) => entry.file);
    const lines = auditSpecAnchors(projectRoot, root.dir, rootFiles, results);
    anchorStats.push(
      ...lines.map((line) => (roots.length > 1 ? `${root.layer}: ${line}` : line)),
    );
  }

  // 5. Check for missing auth.setup when tests reference protected routes.
  // Companion API specs authenticate through tests/api/api-client.ts, so UI
  // auth assets are required only for Web specs.
  const needsAuth = scanned
    .filter((entry) => entry.root.layer === "web")
    .some(({ file }) => {
      const content = readFileSync(file, "utf-8");
      const fileName = file.split("/").pop() ?? "";
      return (
        !SHARED_FILES.has(fileName) &&
        (content.includes("storageState") ||
          content.includes("auth.setup") ||
          content.includes("authenticated") ||
          content.includes("dashboard") ||
          content.includes("profile"))
      );
    });

  // The API target authenticates through api-client.ts (token or API login),
  // so auth.setup.ts is not part of it.
  if (
    target !== "api" &&
    needsAuth &&
    !existsSync(join(testsDir, "auth.setup.ts"))
  ) {
    results.push({
      fileName: "auth.setup.ts",
      issue: "Missing auth setup",
      detail:
        "Tests reference protected routes but auth.setup.ts is not found",
    });
  }

  // 6. Check for deprecated old-style file locations (Web scaffold only)
  if (existsSync(testsDir)) {
    const rootSpecFiles = readdirSync(testsDir).filter(
      (f) => f.endsWith(".spec.ts") && !SHARED_FILES.has(f),
    );
    for (const f of rootSpecFiles) {
      results.push({
        fileName: f,
        issue: "Old-style file location",
        detail: `Run \`openspec-pw migrate\` to move to tests/playwright/changes/${f.replace(".spec.ts", "")}/`,
      });
    }
  }

  // 7. Output results
  // Anchor-free info stats: visibility signal only, never counted as issues.
  for (const line of anchorStats) {
    console.log(chalk.gray(`  ℹ ${line}`));
  }
  if (results.length === 0) {
    if (anchorStats.length === 0) {
      console.log(
        chalk.green("  ✅ No issues found. All tests look healthy.\n"),
      );
    }
    return 0;
  }

  console.log(
    chalk.yellow(`─── Found ${results.length} issue(s) ───`),
  );

  // Group by issue type
  const grouped: Record<string, AuditResult[]> = {};
  for (const r of results) {
    if (!grouped[r.issue]) grouped[r.issue] = [];
    grouped[r.issue].push(r);
  }

  for (const [issue, items] of Object.entries(grouped)) {
    console.log(chalk.yellow(`\n  ⚠ ${issue}`));
    for (const item of items) {
      console.log(chalk.gray(`    - ${item.fileName}`));
      if (item.detail) {
        console.log(chalk.gray(`      → ${item.detail}`));
      }
    }
  }

  console.log(
    chalk.blue("\n─── Suggested fixes ───"),
  );
  if (Object.keys(grouped).some((k) => k.includes("Old-style"))) {
    console.log(
      chalk.green("  Run `openspec-pw migrate` to reorganize file structure."),
    );
  }
  if (Object.keys(grouped).some((k) => k.includes("Missing auth"))) {
    console.log(
      chalk.green("  Run `openspec-pw init` with auth credentials configured."),
    );
  }
  if (Object.keys(grouped).some((k) => k.includes("Route not in sitemap"))) {
    console.log(
      chalk.green("  Update sitemap or verify route is intentional."),
    );
  }
  console.log();
  return auditExitCode(results.length, opts?.gate);
}

/** `--gate` turns the audit from a report into a check. */
export function auditExitCode(issueCount: number, gate?: boolean): number {
  return gate && issueCount > 0 ? 1 : 0;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// ─── Spec anchors (check 4c) ───────────────────────────────────────────────
// Anchor format: `// spec: <capability>#<requirement-title-verbatim>`. The
// title is the exact `### Requirement:` text from the delta spec — no slug
// conversion, so matching against a main spec is a plain `includes`.

export interface SpecAnchor {
  capability: string;
  requirementTitle: string;
  /** 0-based line index of the anchor comment (directly usable for adjacency). */
  line: number;
}

const ANCHOR_RE = /^\/\/\s*spec:\s*([^#\n]+)#(.+)$/;

/** Shared-file exclusion set (SHARED_FILE_NAMES) as a local Set for helpers. */
const SHARED_FILES_LOCAL = new Set(SHARED_FILE_NAMES);

/** Extract every `// spec: <cap>#<title>` line from a spec file's content. */
export function extractSpecAnchors(content: string): SpecAnchor[] {
  const anchors: SpecAnchor[] = [];
  content.split("\n").forEach((line, idx) => {
    const m = ANCHOR_RE.exec(line.trim());
    if (m) {
      anchors.push({
        capability: m[1].trim(),
        requirementTitle: m[2].trim(),
        line: idx,
      });
    }
  });
  return anchors;
}

/**
 * Indices of content lines that belong to a `test.fixme(...)` block. A fixme
 * test is a declared "known-stale, kept on purpose" — anchor checks skip it
 * (reporting it would be noise and push users toward deleting the anchor to
 * silence the report). Line-level regex, same style as the flake scanner.
 */
export function extractFixmeLines(content: string): Set<number> {
  const lines = content.split("\n");
  const fixme = new Set<number>();
  lines.forEach((line, idx) => {
    if (/test\.fixme\s*\(/.test(line)) {
      // The fixme title string ends the declaration; the test body spans
      // until the matching close. Line-level approximation: the same line
      // plus the block that follows until a line starting with `});` at the
      // test's indentation. Cheap superset: mark the anchor candidates that
      // lie within [line, next `});` line].
      let end = idx;
      for (let j = idx + 1; j < lines.length; j++) {
        if (/^\s*\}\);/.test(lines[j])) {
          end = j;
          break;
        }
        if (j === lines.length - 1) end = j;
      }
      for (let k = idx; k <= end; k++) fixme.add(k);
    }
  });
  return fixme;
}

/** Whether a `// spec:` anchor at line index `line` is exempt (inside a fixme block). */
function anchorIsFixmeExempt(fixmeLines: Set<number>, line: number): boolean {
  return fixmeLines.has(line);
}

interface AnchorAuditInput {
  /** Project root containing `openspec/`. */
  projectRoot: string;
  /** tests/playwright directory. */
  testsDir: string;
  /** All collected .spec.ts files (absolute paths). */
  specFiles: string[];
}

export interface AnchorAuditOutput {
  /** Issue results to append to the main audit report. */
  results: AuditResult[];
  /** Per-directory info lines for anchor-free tests (never counted as issues). */
  infoLines: string[];
}

/**
 * Check 4c: report tests whose spec anchor points at a requirement that no
 * longer exists in the main spec. Pure computation over injected reads so
 * unit tests never need a real openspec tree — the fs-reading variant below
 * wires this into audit().
 */
export function auditAnchorsCore(
  input: AnchorAuditInput & {
    readMainSpec: (capability: string) => string | null;
    readArchivedDeltas: (capability: string) => Array<{ change: string; content: string }>;
    /** Active + archived change dir names, for detecting change-name anchors. */
    changeDirNames: string[];
  },
): AnchorAuditOutput {
  const { testsDir, specFiles, readMainSpec, readArchivedDeltas, changeDirNames } = input;
  const results: AuditResult[] = [];
  const unanchoredByDir = new Map<string, number>();
  // POSIX-normalize paths so reports and dir derivation are identical on
  // Windows (readdir/join yield backslashes there; relPath must stay /-cut).
  const toRelPosix = (absPath: string) =>
    absPath.replace(testsDir + pathSep, "").replaceAll(pathSep, "/");

  const mainSpecCache = new Map<string, string | null>();
  const getMainSpec = (cap: string): string | null => {
    if (!mainSpecCache.has(cap)) mainSpecCache.set(cap, readMainSpec(cap));
    return mainSpecCache.get(cap) ?? null;
  };

  for (const file of specFiles) {
    const relPath = toRelPosix(file);
    const fileName = relPath.split("/").pop() ?? "";
    if (SHARED_FILES_LOCAL.has(fileName)) continue;

    const content = readFileSync(file, "utf-8");
    const lines = content.split("\n");
    // Anchors carry their own line indices — duplicate anchor texts (same
    // requirement, multiple tests) each keep their true position.
    const anchors = extractSpecAnchors(content);
    // Tests without an anchor on the line directly above them.
    const testLines = lines
      .map((l, idx) => ({ idx, isTest: /^\s*(test|await\s+test)\s*[\('"]/.test(l) }))
      .filter((t) => t.isTest);
    const fixmeLines = extractFixmeLines(content);

    let unanchored = 0;
    for (const t of testLines) {
      const anchorAbove = anchors.find(
        (a) => a.line === t.idx - 1 || a.line === t.idx - 2,
      );
      if (!anchorAbove) unanchored++;
    }

    if (unanchored > 0) {
      const dir = relPath.includes("/")
        ? relPath.slice(0, relPath.lastIndexOf("/"))
        : relPath;
      unanchoredByDir.set(dir, (unanchoredByDir.get(dir) ?? 0) + unanchored);
    }

    for (const anchor of anchors) {
      if (anchor.line >= 0 && anchorIsFixmeExempt(fixmeLines, anchor.line)) continue;
      const mainSpec = getMainSpec(anchor.capability);
      if (mainSpec === null) {
        // A missing capability dir has two very different causes: the anchor
        // misuses a change name (generator slip — the test itself is fine) or
        // the capability was genuinely renamed/removed. Distinguishing them
        // keeps "retired capability" from becoming a delete-live-tests trap.
        if (changeDirNames.includes(anchor.capability)) {
          results.push({
            fileName: relPath,
            issue: "Anchor uses a change name, not a capability",
            detail: `Anchor capability \`${anchor.capability}\` is a change name — the first segment must be a capability dir under openspec/specs/ (e.g. \`// spec: user-auth#Login times out\`). Fix the anchor; the test itself needs no review.`,
          });
          continue;
        }
        results.push({
          fileName: relPath,
          issue: "Anchored to retired capability",
          detail: `Anchor capability \`${anchor.capability}\` has no openspec/specs/ directory — renamed or removed? Verify before retiring the test.`,
        });
        continue;
      }
      if (!mainSpec.includes(anchor.requirementTitle)) {
        const archived = readArchivedDeltas(anchor.capability);
        const culprit = archived.find((d) =>
          d.content.includes(`### Requirement: ${anchor.requirementTitle}`),
        );
        results.push({
          fileName: relPath,
          issue: "Anchored to removed requirement",
          detail: culprit
            ? `Requirement "${anchor.requirementTitle}" is gone from the main spec — removed by archived change \`${culprit.change}\`. Test is a retire candidate (delete, fixme with reason, or keep if the behavior lives on).`
            : `Requirement "${anchor.requirementTitle}" is gone from the main spec. Test is a retire candidate (delete, fixme with reason, or keep if the behavior lives on).`,
        });
      }
    }
  }

  const infoLines: string[] = [];
  for (const [dir, count] of unanchoredByDir) {
    infoLines.push(
      `${dir}/ — ${count} test(s) without spec anchors (pre-anchors legacy or missing anchors)`,
    );
  }
  return { results, infoLines };
}

/** fs-reading wiring of auditAnchorsCore for audit(). Report-only: no writes. */
function auditSpecAnchors(
  projectRoot: string,
  testsDir: string,
  specFiles: string[],
  results: AuditResult[],
): string[] {
  const output = auditAnchorsCore({
    projectRoot,
    testsDir,
    specFiles,
    changeDirNames: listChangeDirNames(projectRoot),
    readMainSpec: (cap) => {
      const specPath = join(projectRoot, "openspec", "specs", ...cap.split("/"), "spec.md");
      if (!existsSync(specPath)) return null;
      return readFileSync(specPath, "utf-8");
    },
    readArchivedDeltas: (cap) => {
      const archiveDir = join(projectRoot, "openspec", "changes", "archive");
      if (!existsSync(archiveDir)) return [];
      const out: Array<{ change: string; content: string }> = [];
      for (const entry of readdirSync(archiveDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const deltaPath = join(archiveDir, entry.name, "specs", ...cap.split("/"), "spec.md");
        if (!existsSync(deltaPath)) continue;
        out.push({ change: entry.name, content: readFileSync(deltaPath, "utf-8") });
      }
      return out;
    },
  });
  results.push(...output.results);
  return output.infoLines;
}

/** Active (openspec/changes/*) + archived change dir names, excluding bookkeeping entries. */
function listChangeDirNames(projectRoot: string): string[] {
  const names: string[] = [];
  const changesDir = join(projectRoot, "openspec", "changes");
  if (existsSync(changesDir)) {
    for (const e of readdirSync(changesDir, { withFileTypes: true })) {
      if (e.isDirectory() && e.name !== "archive") names.push(e.name);
    }
  }
  const archiveDir = join(changesDir, "archive");
  if (existsSync(archiveDir)) {
    for (const e of readdirSync(archiveDir, { withFileTypes: true })) {
      if (e.isDirectory()) names.push(e.name);
    }
  }
  return names;
}


export async function getSitemapRoutes(projectRoot: string): Promise<{
  routes: string[];
  note: string | null;
}> {
  // detectAppServer already prefers process.env.BASE_URL and falls back
  // through the full detection chain (script port → vite config → .env →
  // framework default → seed → localhost:3000).
  const { baseUrl, baseUrlSource } = detectAppServer(projectRoot);
  const hasBaseUrl = baseUrlSource === "BASE_URL env";
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT.OPENSPEC_LIST);
  try {
    const response = await fetch(`${baseUrl}/sitemap.xml`, { signal: controller.signal });

    if (!response.ok) {
      return {
        routes: [],
        note: `${baseUrl}/sitemap.xml returned ${response.status}; route coverage check skipped`,
      };
    }

    const text = await response.text();
    const urlRegex = /<loc>([^<]+)<\/loc>/g;
    const urls: string[] = [];
    let match;
    while ((match = urlRegex.exec(text)) !== null && urls.length < 50) {
      try {
        urls.push(new URL(match[1]).pathname);
      } catch (err) {
        if (!(err instanceof TypeError)) throw err;
        // 非法 <loc> 只影响该条 URL，其余条目照常收集
        console.debug(`audit: skipped malformed sitemap URL (${err.message})`);
      }
    }
    return { routes: [...new Set(urls)], note: null };
  } catch (err) {
    const reason = hasBaseUrl
      ? `fetch failed: ${(err as Error).message}`
      : `no BASE_URL set, fell back to ${baseUrl} (${baseUrlSource})`;
    return {
      routes: [],
      note: `sitemap.xml unreachable; route coverage check skipped (${reason})`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function getChangeNames(projectRoot: string): Promise<string[]> {
  try {
    const result = execFileSync("npx", ["openspec", "list", "--json"], {
      cwd: projectRoot,
      encoding: "utf-8",
      timeout: TIMEOUT.OPENSPEC_LIST,
    });
    const data = JSON.parse(result);
    if (Array.isArray(data)) return data.map((c: { name: string }) => c.name);
    if (data.changes && Array.isArray(data.changes)) return data.changes.map((c: { name: string }) => c.name);
    return Object.keys(data);
  } catch {
    return [];
  }
}

function collectSpecFiles(dir: string, collected: string[] = []): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip node_modules, .auth, __snapshots__ etc.
      if (
        !entry.name.startsWith(".") &&
        entry.name !== "node_modules" &&
        entry.name !== "__snapshots__"
      ) {
        collectSpecFiles(fullPath, collected);
      }
    } else if (entry.name.endsWith(".spec.ts")) {
      collected.push(fullPath);
    }
  }
  return collected;
}
