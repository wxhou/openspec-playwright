import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { bundledTemplatePath } from "../src/shared/drift.js";

const template = readFileSync(
  bundledTemplatePath("templates/e2e-command.md"),
  "utf-8",
);
// `.claude/` is gitignored, so CI has no installed copy to compare against.
const installedCommandPath = join(
  __dirname,
  "..",
  ".claude",
  "commands",
  "opsx",
  "e2e.md",
);

// `--auto` exists so CI can run the e2e pipeline unattended. It must not turn
// the template into a no-gate run: the human plan approval is swapped for a
// deterministic coverage check, and every "wait for a human" path becomes a
// structured failure instead of silently continuing.
describe("e2e-command template: autonomous mode", () => {
  it("documents the flag and its substitutions", () => {
    expect(template).toContain("`--auto`");
    expect(template).toContain("**Autonomous mode (`--auto`)**");
  });

  it("replaces the plan gate with the deterministic coverage command", () => {
    expect(template).toContain("openspec-pw coverage <name> --plan");
    expect(template).toContain("Do not continue past a red plan gate");
  });

  it("turns human checkpoints into structured aborts", () => {
    expect(template).toContain("ABORT");
    expect(template).toContain("E2E ABORTED");
    expect(template).toContain("Repairs attempted:");
  });

  it("keeps the interactive gate and the healer guardrails untouched", () => {
    expect(template).toContain("**⚠️ Human verification**");
    expect(template).toContain("Ask user to confirm before proceeding to Step 6");
    expect(template).toContain("never** loosen assertions");
    expect(template).toContain("**Honest failure exit**");
  });

  it("says out loud that a self-read plan is not approval", () => {
    expect(template).toContain("Your own reading is not approval");
  });

  it("points generated tests at the test-data fixture", () => {
    expect(template).toContain("test-data.ts");
    expect(template).toContain("./test-data");
    expect(template).toContain("../../test-data");
    expect(template).toContain("data.unique");
    expect(template).toContain("data.onCleanup");
    expect(template).toContain("in reverse order");
    expect(template).toContain("no dependence on another test's leftovers");
  });

  // CI has no browser MCP. Without a documented fallback the agent improvises
  // and reports "the tool was denied" instead of producing exploration data.
  it("documents the no-browser-tool fallback for headless exploration", () => {
    expect(template).toContain("If neither is attached, use `openspec-pw explore --file`");
    expect(template).toContain("the CLI, and run artifacts");
    expect(template).toContain("a `tmp/` script is the last resort and is deleted after use");
    expect(template).toContain("npx playwright test");
  });

  it("defaults to Playwright MCP with chrome-devtools as fallback", () => {
    expect(template).not.toContain("Steps 5–9");
    expect(template).toContain("First execution, re-run, gate, regression");
    expect(template).toContain("Repair loop (Step 9, Phase 2");
    expect(template).toContain(
      "Use Playwright MCP (`playwright`, `@playwright/mcp`) by default",
    );
    expect(template).toContain(
      "do not use chrome-devtools unless Playwright MCP is absent or, after trying it, cannot complete the step",
    );
    expect(template).toContain(
      "Never write a throwaway script while any browser tool (Playwright MCP or chrome-devtools) is present",
    );
    expect(template).toContain("never a substitute for `npx playwright test`");
    expect(template).toContain(
      "claude mcp add --scope project playwright npx @playwright/mcp@latest",
    );
    expect(template).toContain("**Roles** (workflow phases)");

    // Default first, fallback second — not peers.
    const section = template.slice(
      template.indexOf("**Browser tools**"),
      template.indexOf("**Context budget**"),
    );
    const defaultAt = section.indexOf("Use Playwright MCP");
    const fallbackAt = section.indexOf("do not use chrome-devtools unless");
    expect(defaultAt).toBeGreaterThan(-1);
    expect(fallbackAt).toBeGreaterThan(-1);
    expect(defaultAt).toBeLessThan(fallbackAt);
  });

  // The diagnosis loop must stay anchored: failure artifacts first, then an
  // attached browser tool, then the CLI. Guard every anchor — indexOf returns
  // -1 for a missing anchor, and `-1 < positive` would pass silently.
  it("keeps browser diagnosis ahead of a throwaway script", () => {
    const start = template.indexOf("**Browser tools**");
    const end = template.indexOf("**Context budget**");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const routing = template.slice(start, end);
    const at = (needle: string): number => {
      const index = routing.indexOf(needle);
      if (index === -1) throw new Error(`missing routing anchor: ${needle}`);
      return index;
    };

    expect(at("Exploration (Step 4)")).toBeLessThan(at("Planning (Step 5)"));
    expect(at("openspec-pw explore --file")).toBeLessThan(
      at("a `tmp/` script is the last resort"),
    );
    // The prose governs the same case as the table: a script is the
    // no-browser-tool fallback — except on the mini target, which keeps its
    // own exception.
    expect(routing).toContain("the mini-program section keeps its own exception");
    expect(routing).toContain("When no browser tool is attached");
    // A re-run always starts in a fresh context, so switching servers to keep
    // state cannot work; the session-state paragraph must say so.
    expect(template).toContain("never switch browser servers to carry state");
    // The repair row must put the failure artifact first, then route to an
    // attached browser tool (Playwright MCP; chrome-devtools only as fallback).
    const rowStart = at("Repair loop (Step 9, Phase 2");
    const rowEnd = routing.indexOf("\n", rowStart);
    expect(rowEnd).toBeGreaterThan(rowStart);
    const repair = routing.slice(rowStart, rowEnd);
    const artifact = repair.indexOf("error-context.md");
    const browserTool = repair.indexOf("attached browser tool");
    if (artifact === -1) throw new Error("missing failure artifact: error-context.md");
    if (browserTool === -1) throw new Error("missing browser-tool route in repair row");
    expect(artifact).toBeLessThan(browserTool);
    // Phase 2-3 is what the agent actually executes. If it drifts from the
    // routing table again, the browser-side diagnosis silently disappears —
    // the failure mode this test exists to catch.
    const fixStart = template.indexOf("2-3. **Diagnose, fix + verify**");
    const fixEnd = template.indexOf("2-4.", fixStart);
    expect(fixStart).toBeGreaterThan(-1);
    expect(fixEnd).toBeGreaterThan(fixStart);
    const fixStep = template.slice(fixStart, fixEnd);
    expect(fixStep).toContain("connected browser tool");
    expect(fixStep).toContain("error-context.md");
    expect(fixStep).toContain(
      "Playwright MCP by default, falling back to chrome-devtools only when it is absent or cannot complete the step",
    );
  });

  // The routing rule says to record the tool, but `app-exploration.md` had no
  // slot for it — the ainovel run (2026-11-25) wrote the record into the report
  // instead. A field is what makes the requirement executable.
  it("gives the browser-tool record a fixed slot in the exploration file", () => {
    const web = readFileSync(
      bundledTemplatePath("templates/app-exploration.md"),
      "utf-8",
    );
    const mini = readFileSync(
      bundledTemplatePath("templates/miniprogram/app-exploration.md"),
      "utf-8",
    );
    expect(web).toContain("Browser tools: <server>");
    expect(mini).toContain("Browser tools: <server>");
    expect(web).toContain('write "none" when no browser tool is attached');
    expect(mini).toContain('write "none" when no browser tool is attached');
    // The project-root file is long-lived across runs, so the line is only
    // mandatory where the run is scoped to a change.
    expect(web).toContain("required in change mode");
    expect(mini).toContain("required in change mode");
    // A reused file must not have its recorded tool rewritten by a later run.
    expect(web).toContain("a reused file keeps it");
    expect(mini).toContain("a reused file keeps it");

    const routing = template.slice(
      template.indexOf("**Browser tools**"),
      template.indexOf("**Context budget**"),
    );
    expect(routing).toContain("`Browser tools:`");

    const step42 = template.slice(
      template.indexOf("**4.2. Explore each route**"),
      template.indexOf("**App-level error decisions**"),
    );
    expect(step42).toContain("`Browser tools:`");
    expect(step42).toContain("MUST be `BASE_URL:` and `Browser tools:` in change mode");
    expect(step42).toContain("may omit both");
    expect(step42).toContain("openspec/changes/<name>/specs/playwright/");
    // The batch command is the no-browser-tool fallback; either attached
    // browser tool wins, so the qualifier must name both.
    expect(step42).toContain("no Playwright MCP and no chrome-devtools");

    const miniSection = template.slice(
      template.indexOf("## Mini-program target"),
    );
    expect(miniSection).toContain("`Browser tools:`");
    // The mini template has no BASE_URL field, so the mini section cannot
    // require one.
    expect(miniSection).toContain("has no `BASE_URL:`");
    expect(miniSection).not.toContain("`BASE_URL:` and `Browser tools:` header lines");

    // Playwright MCP is the default and chrome-devtools the fallback; no
    // numbered rungs may come back.
    expect(template).not.toMatch(/rung/i);

    const reportSection = template.slice(
      template.indexOf("### 10. Report results"),
      template.indexOf("## Guardrails"),
    );
    expect(reportSection).toContain("Tool: `<server>`");
    expect(reportSection).toContain("without the `Tool:` line is incomplete");
    // A run may use more than one server; one recorded server would lose that.
    expect(reportSection).toContain("list each one");
    // The mini target has no BASE_URL, so the report field needs a value for it.
    expect(reportSection).toContain(
      "the mini target has no `BASE_URL:`, write `n/a`",
    );

    // Step 4.2 requires these lines as the first fields after the title; the
    // templates must order them that way or they contradict the instruction.
    // The anchor is the full line: "Generated:" also appears inside the
    // `Browser tools:` parenthetical, so the bare token would match there and
    // the comparison would stop testing line order.
    // indexOf returns -1 for a missing anchor, and `-1 < positive` would pass.
    const before = (haystack: string, first: string, second: string) => {
      const a = haystack.indexOf(first);
      const b = haystack.indexOf(second);
      if (a === -1) throw new Error(`missing template anchor: ${first}`);
      if (b === -1) throw new Error(`missing template anchor: ${second}`);
      expect(a).toBeLessThan(b);
    };
    before(web, "BASE_URL:", "\nGenerated: <timestamp>");
    before(web, "Browser tools:", "\nGenerated: <timestamp>");
    before(mini, "Browser tools:", "\nGenerated: <timestamp>");
  });

  it("closes every ask-user path in --auto", () => {
    expect(template).toContain("E2E ABORTED: change name required");
    expect(template).toContain("E2E ABORTED: no specs");
    expect(template).toContain("E2E ABORTED: test data required");
    expect(template).toContain("keep the test and note it in the report");
    // Removed requirements are the documented exception to keep-and-note.
    expect(template).toContain(
      "unmarked fixme or live test fails the `removal` gate",
    );
  });

  it("handles tests anchored to removed requirements", () => {
    expect(template).toContain(
      'REMOVED requirements are the exception to "ask before deleting"',
    );
    expect(template).toContain(
      "spec-retire: <reason>; owner=<owner>; remove-by=<YYYY-MM-DD>",
    );
    expect(template).toContain(
      "spec-keep: <reason>; owner=<owner>; expires=<YYYY-MM-DD>",
    );
  });

  it("passes the exploration file to the CLI in change mode", () => {
    expect(template).toContain(
      "openspec-pw explore --file <path-to-app-exploration.md>",
    );
    expect(template).toContain(
      "openspec/changes/<name>/specs/playwright/app-exploration.md",
    );
  });

  it("does not mark tasks verified when tests were skipped", () => {
    expect(template).toContain(
      "0 active App Bugs, 0 skipped and acceptance evidence is complete",
    );
    expect(template).toContain("E2E incomplete");
  });
});

describe("e2e-command template: mini-program target", () => {
  it("documents target detection and fixture imports", () => {
    expect(template).toContain("## Mini-program target");
    expect(template).toContain("tests/playwright/wxa-test.ts");
    expect(template).toContain("from `./wxa-test`");
  });

  it("uses the fixture API instead of URL navigation", () => {
    expect(template).toContain("miniProgram.open('<page>?<query>')");
    expect(template).toContain("miniProgram.current");
    expect(template).toContain("toHavePath");
    expect(template).toContain("toHavePageData");
    expect(template).toContain("waitForRequest");
  });

  it("forbids web-only exploration and auth", () => {
    expect(template).toContain("Do not call `openspec-pw explore`");
    expect(template).toContain("never sitemap.xml");
    expect(template).toContain("tests/playwright/wxa.setup.ts");
    expect(template).toContain("never URL login");
    expect(template).toContain("`storageState`");
    expect(template).toContain("`auth.setup.ts`");
  });

  it.skipIf(!existsSync(installedCommandPath))(
    "keeps the installed Claude command in sync with the template body",
    () => {
      const installed = readFileSync(installedCommandPath, "utf-8");
      const body = installed.replace(/^---[\s\S]*?---\n/, "");
      expect(body.trim()).toBe(template.trim());
    },
  );
});

describe("e2e-command template: generated test quality", () => {
  it("keeps quality rules in the existing principles and idempotency sections", () => {
    expect(template).not.toContain("Generation quality gate");
    expect(template).toContain("A business test must fail when the behavior it covers is broken");
    expect(template).toContain("pure existence or tautological assertions are not acceptance evidence");
    expect(template).toContain("Pure API tests use the Playwright `request` fixture");
    expect(template).toContain("parameterize input variants of the same flow");
    expect(template).toContain("before generating, review the whole existing test suite");
    expect(template).toContain("reuse helpers, keep existing useful tests");
    expect(template).toContain("remove only unused code introduced by this generation");
    expect(template).not.toContain("replacing the expected value with the broken value");
  });

  it("requires the duplicate audit fix loop without forcing helper extraction", () => {
    expect(template).toContain("**Duplicate check (required)**");
    expect(template).toContain("openspec-pw audit --gate");
    expect(template).toContain("collides within the same file");
    expect(template).toContain("keep independent scenario coverage and assertions");
    expect(template).toContain(
      "Cross-file duplicate titles, identical test bodies and repeated-code hints are advisory only",
    );
    expect(template).toContain("never add helpers just to clear a hint");
  });
});

describe("e2e-command template: API target", () => {
  it("documents detection and overrides the browser steps", () => {
    expect(template).toContain("## API target");
    expect(template).toContain("tests/playwright/api-client.ts");
    expect(template).toContain("including Steps 4, 6, 8 and 10");
  });

  it("discovers endpoints and uses request evidence", () => {
    expect(template).toContain("OpenAPI document first");
    expect(template).toContain("Playwright `request`");
    expect(template).toContain("E2E_API_TOKEN");
    expect(template).toContain("E2E_AUTH_API");
    expect(template).toContain("No Page Objects or selectors");
    expect(template).toContain("Tool: request (no browser)");
    expect(template).toContain("screenshots are not evidence");
  });

  it("documents multi-role API auth and context isolation", () => {
    expect(template).toContain("E2E_API_ROLES");
    expect(template).toContain("createApiClient(request, { role })");
    expect(template).toContain("Each role (token or login) uses its own");
    expect(template).toContain("never share a context between roles");
    expect(template).toContain("create one `APIRequestContext` per role");
  });

  it("does not require browser projects or screenshot config", () => {
    const section = template.slice(
      template.indexOf("## API target"),
      template.indexOf("## Testing Principles"),
    );
    expect(section).toContain("Do not add browser `projects`");
    expect(section).toContain("`--project`");
    expect(section).toContain("`screenshot`");
  });
});
