/**
 * DeepSeek Harness adapter: skill bundle at `.dsh/skills/opsx-<id>/SKILL.md`
 * (project-dsh root, rank 100).
 *
 * dsh has no project-level MCP carrier — it configures MCP servers through
 * per-user profile patch layers under $DSH_HOME, disabled by default — so the
 * adapter declares `mcp: { kind: "none" }`; MCP checks report nothing to
 * configure for it.
 *
 * No artifact-root detection tier: `.dsh/skills` sits inside `.dsh/`, so the
 * marker directory would always match first.
 *
 * Project rules: dsh loads `AGENTS.md` / `CLAUDE.md` natively — no wrapper.
 */
import { join } from "path";
import type {
  AdapterDeclaration,
  ArtifactSpec,
  CommandMeta,
} from "../types.js";
import { defineAdapter } from "../declaration.js";
import { formatArtifact } from "../shared.js";
import { registerAdapter } from "../registry.js";

// ─── DeepSeek Harness adapter ────────────────────────────────────────────

export function getDshSkillPath(id: string): string {
  return join(".dsh", "skills", `opsx-${id}`, "SKILL.md");
}

export function getDshSkillPath2(id: string): string {
  return join(".dsh", "skills", `openspec-${id}`, "SKILL.md");
}

const DSH_SKILL: ArtifactSpec = {
  path: getDshSkillPath,
  naming: "hyphen-prefix",
  frontmatter: { name: true, description: true },
};

const DSH_SKILL2: ArtifactSpec = {
  path: getDshSkillPath2,
  naming: "hyphen-prefix",
  frontmatter: { name: true, description: true },
};

const dshDeclaration: AdapterDeclaration = {
  id: "dsh",
  label: "dsh",
  displayName: "DeepSeek Harness",
  artifacts: [DSH_SKILL],
  artifacts2: [DSH_SKILL2],
  detection: {
    projectPaths: [".dsh"],
    // ~/.dsh (DSH_HOME) — any-scope detection only, never a write authorization.
    globalPaths: [".dsh"],
  },
  mcp: { kind: "none" },
};

export const dshAdapter = defineAdapter(dshDeclaration);
export const dshAdapter2 = defineAdapter(dshDeclaration, "openspec");

// ─── Named exports (derived from the declaration) ────────────────────────

export function formatDshSkill(meta: CommandMeta): string {
  return formatArtifact(DSH_SKILL, meta);
}

export function hasDsh(projectRoot: string, homeDir?: string): boolean {
  return dshAdapter.detect(projectRoot, homeDir);
}

export function hasDshProjectSignal(projectRoot: string): boolean {
  return dshAdapter.projectSignal(projectRoot);
}

registerAdapter(dshAdapter);
registerAdapter(dshAdapter2);
