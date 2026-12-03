#!/usr/bin/env bash
# Refresh the runner checkout that builds read (CORPUS_DIR default:
# ../key-digest-runner) at deploy time.
#
# Replaces the hourly digest-ids-sync.timer: the corpus now updates once per
# deploy instead of mutating under a running build. registry minting itself
# stays in `pnpm run ids:mint` (deploy:full); this script only fast-forwards
# the runner checkout so mint, corpus:clean and the build see one consistent
# snapshot.
#
# Refuses nothing: if the runner tree is dirty or off main, warn loudly and
# build against the current corpus — ids:check still gates the result.
set -euo pipefail

SITE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNNER="${RUNNER_REPO:-$SITE/../key-digest-runner}"

[ -d "$RUNNER" ] || { echo "runner-sync: no runner checkout at $RUNNER" >&2; exit 1; }

cd "$RUNNER"
git fetch -q origin main
if [ "$(git branch --show-current)" = "main" ] && [ -z "$(git status --porcelain --untracked-files=no)" ]; then
  git merge --ff-only -q origin/main || echo "runner-sync: ff-merge failed (diverged?); keeping current corpus" >&2
  echo "runner-sync: runner at $(git log --oneline -1)"
else
  echo "runner-sync: runner checkout dirty or off main — building against current corpus $(git log --oneline -1)" >&2
fi
