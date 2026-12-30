import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { dirname, isAbsolute, join, relative, resolve } from "path";
import { fileURLToPath } from "url";

export type EvidenceCheckStatus = "pass" | "fail" | "skipped" | "error";
export type EvidenceVerdict = "pass" | "fail" | "inconclusive";

export interface LedgerEvidenceCheck {
  name: string;
  status: EvidenceCheckStatus;
  exitCode: number | null;
  durationMs: number;
  reason?: string;
}

export interface LedgerEvidence {
  generatedAt: string;
  toolVersion: string;
  command: string;
  git?: { commit?: string; dirty?: boolean };
  specs: Array<{ path: string; sha256: string | null }>;
  reports: string[];
  artifacts: string[];
  gate: {
    verdict: EvidenceVerdict;
    checks: LedgerEvidenceCheck[];
  };
}

export interface GateCommandOptions {
  only?: string;
  skip?: string;
  json?: boolean;
  keepGoing?: boolean;
  coverageMin?: string;
  requireMapped?: boolean;
  repeat?: string;
  strictFlake?: boolean;
  ledger?: string;
  requireVerified?: boolean;
  hook?: boolean;
}

const EVIDENCE_FILE_LIMIT = 1024 * 1024;
const MAX_SPEC_ENTRIES = 2000;
const GIT_TIMEOUT_MS = 3000;

function posix(path: string): string {
  return path.split("\\").join("/");
}

function projectRelative(cwd: string, target: string): string | undefined {
  const rel = posix(relative(resolve(cwd), resolve(target)));
  if (!rel || rel === "." || rel.startsWith("..") || isAbsolute(rel)) return undefined;
  return rel;
}

// command is meant for a POSIX shell; single quotes keep $, backticks and newlines literal.
function quoteArg(value: string): string {
  if (/^[A-Za-z0-9_./:=@-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Rebuild the gate invocation from resolved options, without raw process args. */
export function formatGateCommand(
  change: string,
  options: GateCommandOptions,
): string {
  const parts = ["openspec-pw", "gate"];
  if (change) parts.push(quoteArg(change));
  const addValue = (flag: string, value: string | undefined): void => {
    if (value !== undefined) parts.push(flag, quoteArg(value));
  };
  addValue("--only", options.only);
  addValue("--skip", options.skip);
  addValue("--coverage-min", options.coverageMin);
  addValue("--repeat", options.repeat);
  addValue("--ledger", options.ledger);
  if (options.json === true) parts.push("--json");
  if (options.keepGoing === true) parts.push("--keep-going");
  if (options.requireMapped === true) parts.push("--require-mapped");
  if (options.strictFlake === true) parts.push("--strict-flake");
  if (options.requireVerified === true) parts.push("--require-verified");
  if (options.hook === true) parts.push("--hook");
  return parts.join(" ");
}

export interface GitState {
  commit?: string;
  dirty?: boolean;
}

/** Read commit and dirty state with explicit timeouts; unavailable fields stay absent. */
export function readGitState(cwd: string): GitState {
  const git = (args: string[]) =>
    spawnSync("git", args, {
      cwd,
      encoding: "utf-8",
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: EVIDENCE_FILE_LIMIT,
      stdio: ["ignore", "pipe", "ignore"],
    });
  const state: GitState = {};
  const head = git(["rev-parse", "HEAD"]);
  if (head.status === 0) {
    const commit = head.stdout.trim();
    if (commit) state.commit = commit;
  }
  const status = git(["status", "--porcelain"]);
  if (status.status === 0) state.dirty = status.stdout.trim().length > 0;
  return state;
}

function readToolVersion(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    join(here, "../../package.json"),
    join(here, "../package.json"),
  ]) {
    try {
      if (statSync(candidate).size > 65536) continue;
      const parsed = JSON.parse(readFileSync(candidate, "utf-8")) as {
        version?: unknown;
      };
      if (typeof parsed.version === "string" && parsed.version) return parsed.version;
    } catch {
      // Try the next layout (source tree vs bundled dist).
    }
  }
  return "unknown";
}

function collectSpecMarkdown(
  root: string,
  maxEntries: number,
): { files: string[]; truncated: boolean } {
  if (!existsSync(root)) return { files: [], truncated: false };
  const files: string[] = [];
  const stack = [root];
  let visited = 0;
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (visited >= maxEntries) return { files: files.sort(), truncated: true };
      visited += 1;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) files.push(full);
    }
  }
  return { files: files.sort(), truncated: false };
}

function sha256File(file: string): string | null {
  try {
    const info = statSync(file);
    if (!info.isFile() || info.size > EVIDENCE_FILE_LIMIT) return null;
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

function collectSpecs(
  cwd: string,
  change: string,
  maxEntries: number,
): { specs: Array<{ path: string; sha256: string | null }>; truncated: boolean } {
  const root = join(cwd, "openspec", "changes", change, "specs");
  const { files, truncated } = collectSpecMarkdown(root, maxEntries);
  return {
    specs: files.flatMap((file) => {
      const rel = projectRelative(cwd, file);
      return rel ? [{ path: rel, sha256: sha256File(file) }] : [];
    }),
    truncated,
  };
}

function collectRetainedPaths(
  cwd: string,
  runDirs: readonly string[],
): { reports: string[]; artifacts: string[] } {
  const reports = new Set<string>();
  const artifacts = new Set<string>();
  for (const runDirInput of runDirs) {
    const runDir = resolve(cwd, runDirInput);
    if (!runDirInput || !existsSync(runDir)) continue;
    let isDir = false;
    try {
      isDir = statSync(runDir).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) continue;
    const artifact = projectRelative(cwd, runDir);
    if (artifact) artifacts.add(artifact);
    for (const suite of ["", "web", "api"]) {
      for (const phase of ["first", "retry"]) {
        const report = suite
          ? join(runDir, suite, phase, "report.json")
          : join(runDir, phase, "report.json");
        try {
          if (!statSync(report).isFile()) continue;
        } catch {
          continue;
        }
        const rel = projectRelative(cwd, report);
        if (rel) reports.add(rel);
      }
    }
  }
  return {
    reports: [...reports].sort(),
    artifacts: [...artifacts].sort(),
  };
}

export interface CollectEvidenceInput {
  cwd: string;
  change: string;
  command: string;
  verdict: EvidenceVerdict;
  checks: LedgerEvidenceCheck[];
  runDirs?: readonly string[];
  now?: () => Date;
  toolVersion?: string;
  readGit?: () => GitState;
  maxSpecEntries?: number;
}

export function collectLedgerEvidence(input: CollectEvidenceInput): LedgerEvidence {
  const generatedAt = (input.now?.() ?? new Date()).toISOString();
  const git = input.readGit ? input.readGit() : readGitState(input.cwd);
  const { reports, artifacts } = collectRetainedPaths(input.cwd, input.runDirs ?? []);
  const { specs, truncated } = collectSpecs(
    input.cwd,
    input.change,
    input.maxSpecEntries ?? MAX_SPEC_ENTRIES,
  );
  return {
    generatedAt,
    toolVersion: input.toolVersion ?? readToolVersion(),
    command: truncated ? `${input.command} # spec list truncated` : input.command,
    ...(git.commit !== undefined || git.dirty !== undefined ? { git } : {}),
    specs,
    reports,
    artifacts,
    gate: {
      verdict: input.verdict,
      checks: input.checks.map((check) => ({
        name: check.name,
        status: check.status,
        exitCode: check.exitCode,
        durationMs: check.durationMs,
        ...(check.reason ? { reason: check.reason } : {}),
      })),
    },
  };
}
