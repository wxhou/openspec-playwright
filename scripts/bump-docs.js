import { readFileSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const version = pkg.version;

// Archive the CHANGELOG [Unreleased] section under this version, so the
// release flow can never ship with un-archived entries again (0.3.64 did).
// Runs after `npm version patch` in the release script, so pkg.version is
// already the new version. No-op when there is no [Unreleased] heading.
// The site badge is no longer patched here: docs/index.html is a build input
// and reads the version from package.json at build time.
const changelogPath = resolve(root, "CHANGELOG.md");
let changelog = readFileSync(changelogPath, "utf8");
const today = new Date().toISOString().slice(0, 10);
const archived = changelog.replace(
  // Trailing spaces/tabs only: `\s*` would swallow the blank line that
  // separates the heading from its first category.
  /^## \[Unreleased\][^\S\n]*$/m,
  `## [${version}] - ${today}`,
);
if (archived !== changelog) {
  writeFileSync(changelogPath, archived);
  console.log(`CHANGELOG.md archived under ${version}`);
}
