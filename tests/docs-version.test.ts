import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import config from "../docs/vite.config";

describe("docs version input", () => {
  it("injects the package version into the docs build", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8"));
    expect(config.define?.__SITE_VERSION__).toBe(JSON.stringify(pkg.version));
  });
});
