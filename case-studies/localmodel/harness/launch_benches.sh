#!/bin/zsh
# Starts the issue bench and the chat bench against the gateway, one process
# per (bench, rep) so they share the pod's parallel slots. PIDs are written to
# data/runs/pids.txt once, after every process has started; kill only those.
# Usage: launch_benches.sh <study> <variant> <reps, e.g. "0 1">
set -e
S=/Users/vamsi/Desktop/neodevex/repo-reel-studio/case-studies/localmodel
PY=${SDK_PYTHON:-/private/tmp/claude-501/s/953294077979/scratchpad/muse/sdkvenv/bin/python}
export CHAT_BENCH_TEMPLATES=${CHAT_BENCH_TEMPLATES:-/private/tmp/claude-501/s/953294077979/scratchpad/muse/templates}
export OPENHANDS_SUPPRESS_BANNER=1
STUDY=$1; VARIANT=$2; REPS=(${=3})
mkdir -p $S/data/runs
pids=()
for rep in $REPS; do
  nohup $PY $S/harness/run_local_bench.py issues --study $STUDY --variant $VARIANT --reps $rep \
    --out $S/data/runs/issues-$VARIANT.jsonl > $S/data/runs/issues-$VARIANT-r$rep.log 2>&1 &
  pids+=("$! issues-$VARIANT-r$rep")
  nohup $PY $S/harness/run_local_bench.py chat --study $STUDY --variant $VARIANT --reps $rep \
    > $S/data/runs/chat-$VARIANT-r$rep.log 2>&1 &
  pids+=("$! chat-$VARIANT-r$rep")
done
printf '%s\n' "${pids[@]}" >> $S/data/runs/pids.txt
printf '%s\n' "${pids[@]}"
