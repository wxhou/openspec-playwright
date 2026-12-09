# Lint Guidelines — Swallowed Errors & Docstrings

<!-- openspec-pw: lint-guidelines 381e4b9f -->

Machine reference for two employee-standards clauses (§1 捕获/吞错: "a caught exception must never vanish silently — the failure must be visible, any one exit"; §1 注释纪律: 公共接口的文档注释), plus the swallow mechanics that the §1 捕获/吞错 clause delegates here. Maintained by openspec-pw; refresh with `npx openspec-pw update`.

## Rule catalogue

Each row names the rule, its clause family, the owning tool, the literal shape it sees, its default level, and what it does not cover. `on by default` means the rule fires once the owning tool runs without project-level rule selection; it does not mean this CLI installs or executes that tool.

### JavaScript / TypeScript

| Rule | Category | Tool | Fires on | Default | Boundary |
| --- | --- | --- | --- | --- | --- |
| `no-empty` | swallowed-errors | ESLint (`@eslint/js` recommended) | empty catch block with no comment | on by default | blocks containing a comment are exempt — the exception survives, and human review resolves it |
| `jsdoc/require-jsdoc` | docstrings | ESLint (`eslint-plugin-jsdoc`) | function declaration without a JSDoc block | **off by default** — opt in | default `require` checks `FunctionDeclaration` only; classes, methods and arrow functions are opt-in; use `publicOnly` to scope to exports and `contexts` for custom contexts; content rules (`jsdoc/require-param` etc.) are separate rules |

### Python

| Rule | Category | Tool | Fires on | Default | Boundary |
| --- | --- | --- | --- | --- | --- |
| `E722` | swallowed-errors | ruff | bare `except:` | on by default | bare handlers only — typed/narrow catches are not flagged |
| `S110` | swallowed-errors | ruff | `except Exception: pass` | on by default | broad or bare handlers only |
| `S112` | swallowed-errors | ruff | `except Exception: continue` | on by default | broad or bare handlers only |
| `BLE001` | swallowed-errors | ruff | blind `except Exception` / `BaseException` | on by default | re-raised exceptions and handlers logging with `exc_info` enabled are exempt |
| `B904` | swallowed-errors | ruff | `raise` inside an except handler without `from` (dropped causality) | **off by default** — opt in | rethrown as-is (`raise ... from err` / `from None`) is the fix; bare re-`raise` is exempt |
| `W0702` | swallowed-errors | pylint | bare-except | on by default | pylint's default rule set; disabled only by project config |
| `W0718` | swallowed-errors | pylint | broad-exception-caught | on by default | pylint's default rule set; disabled only by project config |
| `W0707` | swallowed-errors | pylint | raise-missing-from (dropped causality) | on by default | pylint's default rule set; disabled only by project config |
| `D100` | docstrings | ruff (pydocstyle) | public module without a docstring | **off by default** — opt in | checks presence only; the docstring's content is not checked |
| `D101` | docstrings | ruff (pydocstyle) | public class without a docstring | **off by default** — opt in | checks presence only; the docstring's content is not checked |
| `D102` | docstrings | ruff (pydocstyle) | public method without a docstring | **off by default** — opt in | checks presence only; underscore-prefixed names are exempt |
| `D103` | docstrings | ruff (pydocstyle) | public function without a docstring | **off by default** — opt in | checks presence only; underscore-prefixed names are exempt |
| `C0114` | docstrings | pylint | missing-module-docstring | on by default | pylint's default rule set; disabled only by project config |
| `C0115` | docstrings | pylint | missing-class-docstring | on by default | pylint's default rule set; disabled only by project config |
| `C0116` | docstrings | pylint | missing-function-docstring | on by default | pylint's default rule set; disabled only by project config |

### Rust

| Rule | Category | Tool | Fires on | Default | Boundary |
| --- | --- | --- | --- | --- | --- |
| `unused_must_use` | swallowed-errors | rustc | unused `#[must_use]` return value | on by default | warn by default; `let _ =` silences it; only `#[must_use]` values |
| `missing_docs` | docstrings | rustc | public item without documentation | **off by default** — opt in | opt in with `#![warn(missing_docs)]` or `-W missing_docs`; checks presence, not content; `clippy::missing_errors_doc` / `missing_panics_doc` are supplemental contracts |
| `let_underscore_must_use` | swallowed-errors | clippy | `let _ =` on a `#[must_use]` value | **off by default** — opt in | Clippy restriction lint; opt in via `-W clippy::let_underscore_must_use` or Cargo `[lints.clippy]` |
| `match_wild_err_arm` | swallowed-errors | clippy | `Err(_)` arm that panics instead of using the error value | **off by default** — opt in | Clippy pedantic lint; only `Result` matches whose wildcard `Err(_)` / `Err(_e)` arm immediately panics; does not catch `if let Err(_)` or `unwrap_or` |

### Go

| Rule | Category | Tool | Fires on | Default | Boundary |
| --- | --- | --- | --- | --- | --- |
| `errcheck` | swallowed-errors | errcheck | unchecked error return | on by default | unchecked errors when errcheck runs; `check-blank: true` also flags `_ = err`; not part of `go vet` |
| `exported` | docstrings | revive | exported identifier without a doc comment | on by default | revive's default rule set; comments on exported types, functions, methods, vars and consts; content is not checked |

### Java

| Rule | Category | Tool | Fires on | Default | Boundary |
| --- | --- | --- | --- | --- | --- |
| `EmptyCatchBlock` | swallowed-errors | PMD | empty catch block | **off by default** — opt in | PMD rule; opt in via a ruleset; `allowCommentedBlocks=false` also flags commented blocks |
| `MissingJavadocType` | docstrings | Checkstyle | public type without Javadoc | **off by default** — opt in | Checkstyle check; default public types; content is not checked |
| `MissingJavadocMethod` | docstrings | Checkstyle | public method without Javadoc | **off by default** — opt in | Checkstyle check; default public methods; `@Override` methods are exempt; content is not checked |
| `ReturnValueIgnored` | swallowed-errors | Error Prone | ignored return value that must be used (`@CheckReturnValue` or a known JDK/library method) | **off by default** — opt in | Error Prone checker; enabling the compiler plugin is project configuration; checks annotated and known JDK/library methods; ERROR once the plugin runs; compile-time |

## Enabling what is missing

Off-by-default rules above: `B904`, the pydocstyle family (`D100`–`D103`), `jsdoc/require-jsdoc`, Rust `missing_docs` plus the Clippy opt-in lints, and the Java PMD/Checkstyle/Error Prone checks.

In `pyproject.toml`:

```toml
[tool.ruff.lint]
extend-select = ["B904", "D100", "D101", "D102", "D103"]
```

In a dedicated `ruff.toml` / `.ruff.toml` (the `tool.ruff` prefix is dropped):

```toml
[lint]
extend-select = ["B904", "D100", "D101", "D102", "D103"]
```

In a Rust package's `Cargo.toml`:

```toml
[lints.rust]
missing_docs = "warn"

[lints.clippy]
let_underscore_must_use = "warn"
match_wild_err_arm = "warn"
```

In `.golangci.yml` (golangci-lint v2):

```yaml
version: "2"
linters:
  enable:
    - errcheck
    - revive
  settings:
    errcheck:
      check-blank: true
```

For Java, add `EmptyCatchBlock` to the PMD ruleset with `allowCommentedBlocks=false`, add `MissingJavadocType` / `MissingJavadocMethod` to the Checkstyle module list, and enable the Error Prone compiler plugin for `ReturnValueIgnored`. These remain project-owned configuration; `--lint-config` does not generate them.

For TS/JS, `no-empty` ships inside `@eslint/js`'s `recommended` config — a flat config that extends it already covers the shape. The JSDoc rules need the plugin installed and registered:

```js
import jsdoc from "eslint-plugin-jsdoc";

export default [
  { plugins: { jsdoc }, rules: { "jsdoc/require-jsdoc": "error" } },
];
```

## Maintenance and ownership

- `LINT_GUIDELINE_RULES` in `src/shared/lint-guidelines.ts` is the source of truth for rule ids, `language`, `category` and `defaultOn`; edit the matching row here in the same change.
- The checksum line at the top is computed from the file body. A tool-owned copy (checksum intact) is refreshed by `update`; a user-modified copy is kept.
- The rule tables are checked for id, category and default marker by the shared lint-guidelines tests; prose, examples and boundaries are reviewed with the code.

## Cross-project usage

- `init` installs this checklist; `update` refreshes tool-owned copies.
- `doctor` reports optional `lint-js-ts`, `lint-python`, `lint-rust`, `lint-go` and `lint-java` rows from build files or source files when it detects those projects; the rows are advice, not a verdict.
- `gate lint` still runs the project's `npm run lint`. Python, Rust, Go and Java projects run their own linter or CI command; `--lint-config` generates only ESLint and ruff configuration.

## Industry practice

The common layering is formatter → local linter/typecheck → compiler diagnostics → CI/deep analysis. Google's Error Prone moves common Java mistakes into compilation; Meta's Infer runs static analysis across its codebase in CI; OASIS SARIF standardizes static-analysis output so CI systems can consume it. This checklist follows the same split: it records the policy and rule ids, while the project's tools execute them. No SARIF parser or remote analysis service is part of this CLI.

Sources: rustc lint listings and Clippy lint list (`doc.rust-lang.org`), golangci-lint linters/configuration (`golangci-lint.run`), PMD `EmptyCatchBlock`, Checkstyle `MissingJavadocMethod` / `MissingJavadocType`, Error Prone `ReturnValueIgnored`, Infer (`fbinfer.com`), and OASIS SARIF 2.1.

## Swallow mechanics delegated by the §1 clause

The employee-standards clause keeps the policy (default propagate, the two legal exits). These mechanics live here; a human reviewer checks them, not a lint rule.

- **Promises**: an unawaited or uncaught promise counts as swallowing. Attach a handler or let the error propagate.
- **Cause chain**: a new error without a cause (`raise … from e` / `{cause: e}` / `%w`) loses the chain; logging then rethrowing unchanged is double handling, so log only at the exit.
- **Degrade and continue**: limited to a narrow catch (log debug/warning + an inline reason). The failed result must not be consumed downstream, and no inconsistent state may remain; otherwise propagate.
- **Untyped catch**: branch on error class (`instanceof` / error code). If the classes can't be enumerated, rethrow rather than guess a class or code.
- **Try scope**: a try block contains only the line that can fail (a bigger block swallows unrelated exceptions); cleanup goes in `finally` / `defer`.
- Inline reasons required by these rules are exempt from the comment-discipline blacklist.

## Boundary of this checklist

- These rules cover literal shapes only. The policy (default propagate, the two legal exits) is judged by the clause text. The delegated mechanics above are judged by human review, not by lint.
- A commented-out empty catch is exempt from ESLint `no-empty` — the comment does not make the failure visible. Human review carries it.
- The JS `.catch(() => null / false / undefined / {})` black-hole family has no built-in rule yet. Go `_ = err` is covered only when errcheck runs with `check-blank: true`.
- Docstring rules check presence and shape only; the contract the docstring must carry (units, return semantics, raised errors, side effects, preconditions) is judged by the clause, not by lint.
- Hooks (agent-internal interceptors) are deliberately not part of this checklist — execution is lint config, CI, and pre-commit, none of which depend on the agent.
