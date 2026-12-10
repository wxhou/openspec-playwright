export const CONFIG = {
  repo: "wxhou/openspec-playwright",
  repoId: "R_kgDORxStAA",
  category: "Announcements",
  categoryId: "DIC_kwDORxStAM4DMzj6",
};

export const REQUIRED_KEYS = ["repo", "repoId", "category", "categoryId"] as const;

export function isConfigured(config: Record<string, unknown>): boolean {
  return REQUIRED_KEYS.every(
    (key) => typeof config[key] === "string" && (config[key] as string).trim() !== "",
  );
}
