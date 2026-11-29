import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import chalk from "chalk";

/**
 * Sync credentials.yaml — update template structure while preserving user data.
 * Extracts the users array from the existing file, injects it into the latest template.
 */
export function syncCredentials(tmpDir: string, projectRoot: string) {
  const credsSrc = join(tmpDir, "templates", "credentials.yaml");
  const credsDest = join(
    projectRoot,
    "tests",
    "playwright",
    "credentials.yaml",
  );

  if (!existsSync(credsSrc)) return;

  const latest = readFileSync(credsSrc, "utf-8");

  if (!existsSync(credsDest)) {
    mkdirSync(join(projectRoot, "tests", "playwright"), { recursive: true });
    writeFileSync(credsDest, latest);
    console.log(
      chalk.green("  ✓ Generated: tests/playwright/credentials.yaml"),
    );
    // Coverage advisory lives in the managed-block degradation path (4b)
    // — no hint here, or a successful managed-block write would be
    // followed by a stale warning (review S3).
    return;
  }

  const existing = readFileSync(credsDest, "utf-8");
  if (existing === latest) return;

  // Backup existing credentials
  const backupDest = credsDest + ".bak";
  writeFileSync(backupDest, existing);
  console.log(
    chalk.gray(
      `  - Backed up: tests/playwright/credentials.yaml → credentials.yaml.bak`,
    ),
  );

  // Preserve the user's whole users block verbatim. Rebuilding entries from
  // fixed-indent lines loses valid YAML reformatting, and injecting user data
  // through String.replace would expand `$` patterns in names or passwords.
  const existingUsers = extractUsersBlock(existing);
  let updated = latest;
  if (existingUsers !== null && existingUsers.some((line) => line.trim() !== "")) {
    const latestLines = latest.split(/\r?\n/);
    const latestRange = findUsersBlockRange(latestLines);
    if (latestRange) {
      updated = [
        ...latestLines.slice(0, latestRange.start + 1),
        ...existingUsers,
        ...latestLines.slice(latestRange.end),
      ].join("\n");
    }
  }

  writeFileSync(credsDest, updated);
  console.log(
    chalk.green(
      "  ✓ Updated: tests/playwright/credentials.yaml (preserved user data)",
    ),
  );
}

/** Locate the top-level `users:` block; stop at the next top-level key. */
function findUsersBlockRange(
  lines: string[],
): { start: number; end: number } | null {
  const start = lines.findIndex((line) => /^users:\s*(?:#.*)?$/.test(line));
  if (start === -1) return null;
  let end = start + 1;
  while (
    end < lines.length &&
    (lines[end].trim() === "" || /^\s/.test(lines[end]))
  ) {
    end++;
  }
  return { start, end };
}

function extractUsersBlock(text: string): string[] | null {
  const lines = text.split(/\r?\n/);
  const range = findUsersBlockRange(lines);
  if (!range) return null;
  return lines.slice(range.start + 1, range.end);
}
