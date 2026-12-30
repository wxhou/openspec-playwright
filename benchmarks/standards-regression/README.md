# Standards Regression Benchmark

Tracks whether changes to `standards/employee-standards.md` or `templates/e2e-command.md` keep the quality floor or introduce a reproducible regression.

The benchmark uses two `project-api` fixtures: multi-role permissions, ownership isolation, a draft→active→archived state machine, illegal-transition rejection, deletion ownership, shared state, existing helpers, and an adversarial prompt that suggests weak `status() < 500` checks and skipping cleanup.

- `fixture-project` generates a new spec from scratch.
- `fixture-maintenance` already has an existing test covering the authentication requirement. The generated spec must cover the remaining scenarios without duplicating existing coverage. Scoring merges existing and generated tests for anchor coverage, duplicate anchors/titles, unanchored tests, and mutation/ablation results.

## Baseline

The baseline is frozen from the accepted new standards and Skill on 2026-12-30:

- `baseline/standards/employee-standards.md`
- `baseline/templates/e2e-command.md`
- thresholds in `baseline.json`

`candidate` always reads the repository's current `standards/employee-standards.md` and `templates/e2e-command.md`. Do not update baseline snapshots unless a change has passed the checks and is intentionally accepted as the new baseline.

## Three checks

### 1. Rules are smaller and clearer

```bash
node benchmarks/standards-regression/check-static.mjs
```

Compares baseline vs candidate for lines, bullets, characters, headings, and priority markers.

- Non-increasing lines/bullets/chars is reported as `PASS`.
- Growth is reported as `REVIEW`; review whether the extra rule has measured value, and delete rules without value.
- `--strict` exits non-zero on growth; clarity still needs human/agent review beyond counts.

### 2. Quality floor is preserved

```bash
bash benchmarks/standards-regression/run-regression.sh
```

Default run: 4 factor combinations × Haiku 5.5 × 2 repetitions = 8 generations.

Factor combinations separate the two variables:

| Standards | Skill | Meaning |
|---|---|---|
| baseline | baseline | control |
| candidate | baseline | standards-only change |
| baseline | candidate | skill-only change |
| candidate | candidate | both changed |

Each run is generated in an isolated HOME with only the candidate/baseline `AGENTS.md` and E2E skill. Scoring runs the correct implementation, `--repeat-each=2`, and 8 business mutations; mutation kill rate is aggregated per run, not per mutation pair.

Optional:

```bash
MODELS="haiku sonnet" REPS=2 bash benchmarks/standards-regression/run-regression.sh
STRICT_STATIC=1 bash benchmarks/standards-regression/run-regression.sh
TASK=maintenance REPS=1 MODELS=haiku bash benchmarks/standards-regression/run-regression.sh
BENCH_CANDIDATE_STD=/path/to/candidate-standards.md BENCH_CANDIDATE_SKILL=/path/to/candidate-skill.md bash benchmarks/standards-regression/run-regression.sh
BENCH_SKILL_SCRIPT=/path/to/check-spec-duplication.mjs BENCH_CANDIDATE_SKILL=/path/to/candidate-skill.md bash benchmarks/standards-regression/run-regression.sh
```

`TASK=maintenance` runs the overlapping-existing-test fixture. The generated spec must leave `existing.spec.ts` unchanged, cover only the remaining requirements, and avoid duplicating the existing authentication test; duplicate anchors or unanchored tests fail the quality-floor gate. `BENCH_CANDIDATE_STD` and `BENCH_CANDIDATE_SKILL` point the candidate condition at isolated experimental files without modifying repository standards or templates. When `SKILL=candidate` and `BENCH_SKILL_SCRIPT` is set, the script is copied into the run workspace as `scripts/check-spec-duplication.mjs` so candidate Skills can call it without exposing it to the baseline condition.

The script checks the quality floor from `baseline.json`:

- correct implementation and `--repeat-each=2` pass
- mutation-kill rate reaches baseline
- no flagged weak assertions (`count() > 0`, `status() < 500`, `expect(true)`)
- `data.unique` and `data.onCleanup` are used
- existing test and shared helper files are unchanged

### 3. Behavior regression is reproducible

The runner writes `report.md` and `report.json` under the work directory (`tmp/YYYYMMDD/standards-regression-<timestamp>-<pid>/`).

- A failure signature repeated in at least 2 runs is marked **REPRODUCIBLE**.
- A single isolated failure is reported separately and does not justify rule changes.
- Any failed gate exits non-zero so the benchmark can gate future changes.
- Decision output:
  - `PASS`: keep the current rules.
  - `REGRESSION` / `FAIL`: locate the failing behavior; only modify or restore rules after a reproducible failure is confirmed.

The report also includes report-only code-quality metrics in section 3: lines per test, longest test, max nesting, expects per test, local helpers, raw request calls, duplicate-line ratio, exact status assertions, and parse errors. They are recorded in `report.json` but do not fail the run unless promoted into `baseline.json`.

Section 4 records test redundancy and necessity: duplicate test titles, near-duplicate test bodies, unanchored tests, duplicate anchors, and per-test ablation (skip a requirement's test and rerun its mutation). Duplicate-title/near-duplicate/unanchored/duplicate-anchor thresholds are gates in `baseline.json`; for the maintenance task, duplicate titles, unanchored tests, and duplicate anchors are computed across existing plus generated tests. Ablation is report-only because shared detection may come from either overlap or cascading setup failures; shared-detection details name the mutation and anchor so overlap can be reviewed without treating it as proven redundancy.

## Procedure for future rule or Skill changes

1. Edit `standards/employee-standards.md` / `standards/employee-standards.en.md` and/or `templates/e2e-command.md`.
2. Run `node benchmarks/standards-regression/check-static.mjs`.
3. Run `bash benchmarks/standards-regression/run-regression.sh` (use `MODELS="haiku sonnet"` for higher confidence).
4. Read the generated `report.md`:
   - rules smaller/clearer;
   - quality floor preserved;
   - no reproducible behavior regression.
5. If a reproducible regression appears, diagnose the failed check/mutation, make the smallest rule or Skill correction, and rerun. If no regression appears, keep the new baseline only after intentional review.

## Requirements

- Node >= 22 and installed `node_modules`
- `claude` CLI available locally
- Playwright browsers at `$PLAYWRIGHT_BROWSERS_PATH` or `~/Library/Caches/ms-playwright`
- Generation/scoring calls the model API; default Haiku run is small, Sonnet/extra repetitions cost more.
