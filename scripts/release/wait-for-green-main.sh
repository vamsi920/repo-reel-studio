#!/usr/bin/env bash
# Prints the tip of main once its tests are green; fails when they are red.
# Release markers are empty commits pushed by the workflow itself and have no
# test run, so the commit below them is the one that is checked.
# Needs GH_TOKEN and GITHUB_REPOSITORY.
set -euo pipefail

MARKER='^chore(site-release): '
CHECK='test-and-build (ubuntu)'

git fetch --quiet origin main
tip="$(git rev-parse origin/main)"
tested="$(git log --first-parent --invert-grep --grep="$MARKER" -1 --format=%H "$tip")"

for _ in $(seq 1 120); do
  state="$(gh api "repos/${GITHUB_REPOSITORY}/commits/${tested}/check-runs?per_page=100" \
    --jq "[.check_runs[] | select(.name == \"${CHECK}\")] | sort_by(.started_at) | last | .conclusion // .status // \"missing\"")"
  case "$state" in
    success)
      echo "$tip"
      exit 0
      ;;
    failure | cancelled | timed_out | action_required)
      echo "::error::Tests are '$state' on ${tested}. Nothing was released; fix main first." >&2
      exit 1
      ;;
  esac
  sleep 20
done
echo "::error::No test result for ${tested} after 40 minutes." >&2
exit 1
