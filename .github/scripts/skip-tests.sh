#!/usr/bin/env bash
# Lets a hotfix publish without waiting for CI: nightly.yml runs it for a `[skip tests]` commit or the `skip-tests` input,
# and stable.yml (where it requires CI) for its `skip-tests` input. Tests still running or cancelled are accepted; a check
# of this commit that already failed is not.
set -euo pipefail

run_id=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$GITHUB_SHA&event=push&per_page=1" \
  --jq '.workflow_runs[0].id // empty')
failed=
if [ -n "$run_id" ]; then
  # `Passed` also fails when the run is cancelled, so only the checks themselves count.
  failed=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$run_id/jobs?filter=latest&per_page=100" \
    --jq '.jobs[] | select((.conclusion == "failure" or .conclusion == "timed_out") and (.name | test("(^|/ )(Passed|Report failures|Failures)$") | not)) | .name')
fi
if [ -n "$failed" ]; then
  echo "::error::Tests can be skipped, not ignored. Already failed in CI: ${failed//$'\n'/, }"
  exit 1
fi
echo "::warning::Publishing $GITHUB_SHA without waiting for its tests."
