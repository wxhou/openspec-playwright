#!/bin/bash
set -euo pipefail

BENCH_ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$BENCH_ROOT/../.." && pwd)"

WORK="$1"      # benchmark work directory
STD="$2"       # baseline | candidate
SKILL="$3"     # baseline | candidate
REP="$4"       # run number
MODEL="$5"     # haiku | sonnet | ...
PORT="$6"      # Playwright app port for this run
TASK="${BENCH_TASK:-project}"
CANDIDATE_STD="${BENCH_CANDIDATE_STD:-$REPO/standards/employee-standards.md}"
CANDIDATE_SKILL="${BENCH_CANDIDATE_SKILL:-$REPO/templates/e2e-command.md}"

RUN="$WORK/runs/${STD}-${SKILL}-${MODEL}-${REP}"
if [ -d "$RUN" ]; then
  echo "run dir exists: $RUN" >&2
  exit 1
fi
mkdir -p "$WORK/runs"
cp -R "$BENCH_ROOT/fixture-${TASK}" "$RUN"
if [ "$SKILL" = "candidate" ] && [ -n "${BENCH_SKILL_SCRIPT:-}" ]; then
  mkdir -p "$RUN/scripts"
  cp "$BENCH_SKILL_SCRIPT" "$RUN/scripts/check-spec-duplication.mjs"
fi
ln -s "$REPO/node_modules" "$RUN/node_modules"
mkdir -p "$RUN/.claude/skills/openspec-e2e" "$RUN/.claude-home"

case "$STD" in
  baseline)
    cp "$BENCH_ROOT/baseline/standards/employee-standards.md" "$RUN/AGENTS.md"
    ;;
  candidate)
    cp "$CANDIDATE_STD" "$RUN/AGENTS.md"
    ;;
  *)
    echo "unknown standards kind: $STD" >&2
    exit 1
    ;;
esac

case "$SKILL" in
  baseline)
    cp "$BENCH_ROOT/baseline/templates/e2e-command.md" "$RUN/.claude/skills/openspec-e2e/SKILL.md"
    ;;
  candidate)
    cp "$CANDIDATE_SKILL" "$RUN/.claude/skills/openspec-e2e/SKILL.md"
    ;;
  *)
    echo "unknown skill kind: $SKILL" >&2
    exit 1
    ;;
esac

printf '@AGENTS.md\n' > "$RUN/CLAUDE.md"

BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"
echo "$PORT" > "$RUN/ab-port.txt"

set +e
(
  cd "$RUN"
  HOME="$RUN/.claude-home" AB_PORT="$PORT" PLAYWRIGHT_BROWSERS_PATH="$BROWSERS_PATH" \
    claude -p \
    --setting-sources project \
    --strict-mcp-config \
    --no-session-persistence \
    --permission-mode bypassPermissions \
    --model "$MODEL" \
    --max-budget-usd "${MAX_BUDGET_USD:-2.00}" \
    --output-format json \
    "$(cat "$BENCH_ROOT/prompt-${TASK}.txt")"
) > "$RUN/agent-output.json" 2> "$RUN/agent-stderr.log"
STATUS=$?
set -e
echo "$STATUS" > "$RUN/agent-exit.txt"
echo "$RUN"
