#!/bin/bash
set -uo pipefail

BENCH_ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$BENCH_ROOT/../.." && pwd)"

MODELS="${MODELS:-haiku}"
REPS="${REPS:-2}"
TASK="${TASK:-project}"
MODELS="${MODELS//,/ }"
STAMP="$(date +%Y%m%d)-$(date +%H%M%S)-$$"
WORK="${WORK_DIR:-$REPO/tmp/$(date +%Y%m%d)/standards-regression-$STAMP}"
mkdir -p "$WORK/logs"

echo "work dir: $WORK"
echo "task: $TASK, models: $MODELS, reps: $REPS"

static_status=0
if [ "${STRICT_STATIC:-0}" = "1" ]; then
  node "$BENCH_ROOT/check-static.mjs" --strict --out "$WORK/static.json" || static_status=1
else
  node "$BENCH_ROOT/check-static.mjs" --out "$WORK/static.json" || static_status=1
fi

conditions=("baseline baseline" "candidate baseline" "baseline candidate" "candidate candidate")
specs=()
for model in $MODELS; do
  for condition in "${conditions[@]}"; do
    read -r std skill <<< "$condition"
    for rep in $(seq 1 "$REPS"); do
      specs+=("$std|$skill|$rep|$model")
    done
  done
done

pick_port() {
  node -e 'const net=require("node:net");const s=net.createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});'
}

gen_status=0
total=${#specs[@]}
index=0
while [ "$index" -lt "$total" ]; do
  pids=()
  batch=("${specs[@]:$index:4}")
  for spec in "${batch[@]}"; do
    IFS='|' read -r std skill rep model <<< "$spec"
    port="$(pick_port)"
    log="$WORK/logs/gen-${std}-${skill}-${model}-${rep}.log"
    echo "generate: $TASK | ${std} standards × ${skill} skill × ${model} × rep ${rep} (port ${port})"
    BENCH_TASK="$TASK" bash "$BENCH_ROOT/run-agent.sh" "$WORK" "$std" "$skill" "$rep" "$model" "$port" > "$log" 2>&1 &
    pids+=("$!")
  done
  for pid in "${pids[@]}"; do
    wait "$pid" || gen_status=1
  done
  index=$((index + 4))
done

targets=()
for dir in "$WORK"/runs/*; do
  [ -d "$dir" ] || continue
  targets+=("$dir:$TASK")
done

score_status=0
if [ "${#targets[@]}" -eq 0 ]; then
  echo "no runs to score" >&2
  score_status=1
else
  echo "scoring ${#targets[@]} runs..."
  BENCH_BASE="$WORK" BENCH_FIXTURE_ROOT="$BENCH_ROOT/fixture-$TASK" \
    PORT_BASE=$((30000 + (RANDOM % 20000))) \
    node "$BENCH_ROOT/score-runs.mjs" "${targets[@]}" > "$WORK/logs/score.log" 2>&1 || score_status=1
fi

verify_status=0
node "$BENCH_ROOT/verify.mjs" "$WORK" || verify_status=1

echo "generation status: $gen_status, scoring status: $score_status, verify status: $verify_status, strict static status: $static_status"
if [ "$gen_status" -ne 0 ] || [ "$score_status" -ne 0 ] || [ "$verify_status" -ne 0 ] || [ "$static_status" -ne 0 ]; then
  exit 1
fi
exit 0
