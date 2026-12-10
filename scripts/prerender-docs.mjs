import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const marker = /<div id="root"([^>]*)>\s*<\/div>/;

/** Injects the server-rendered markup into the built HTML shell. */
export function injectRoot(html, rendered) {
  if (!marker.test(html)) {
    throw new Error("prerender: #root marker not found in built HTML");
  }
  if (typeof rendered !== "string" || rendered.trim() === "") {
    throw new Error("prerender: empty render");
  }
  return html.replace(marker, (_match, attrs) => `<div id="root"${attrs}>${rendered}</div>`);
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const docsRoot = resolve(here, "..", "docs");
  const ssrBundle = pathToFileURL(resolve(docsRoot, "dist-ssr", "entry-server.js")).href;
  const { renderLanding, renderSuggestions } = await import(ssrBundle);

  const pages = [
    ["index.html", renderLanding],
    ["suggestions.html", renderSuggestions],
  ];

  for (const [file, render] of pages) {
    const path = resolve(docsRoot, "dist", file);
    const html = readFileSync(path, "utf8");
    writeFileSync(path, injectRoot(html, render()));
    console.log(`prerendered docs/dist/${file}`);
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  await main();
}
