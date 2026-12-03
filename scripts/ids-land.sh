#!/usr/bin/env bash
# Land the minted registry + regenerated skill index on origin/main as a
# merged PR, then fast-forward the operator checkout.
#
# Replaces the PR half of the retired hourly digest-ids-sync job
# (scripts/ids-sync.sh): registry minting happens in `pnpm run ids:mint`,
# this script commits the result so origin/main stays in step with what a
# deploy publishes. Idempotent: a no-op when nothing changed.
#
# Part of `pnpm run deploy:full`, between ids:check and build, so the build
# runs on the exact merged state. Requires the operator checkout to be on a
# clean main (deploy:full already assumes that).
set -euo pipefail

# A systemd unit hands us a minimal PATH; resolve bun like ids-sync.sh does.
BUN="$(command -v bun || true)"
if [ -z "$BUN" ]; then
  for candidate in \
    "$HOME/.vite-plus/bin/bun" \
    "$HOME/.bun/bin/bun" \
    /usr/local/bin/bun \
    /usr/bin/bun; do
    if [ -x "$candidate" ]; then
      BUN="$candidate"
      break
    fi
  done
fi
if [ -z "$BUN" ]; then
  echo "ids-land: bun not found on PATH or in ~/.vite-plus/bin, ~/.bun/bin, /usr/local/bin, /usr/bin" >&2
  exit 127
fi

SITE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNNER="${RUNNER_REPO:-$SITE/../key-digest-runner}"
REPO="${IDS_SYNC_GH_REPO:-arthrod/digest-law-us}"

cd "$SITE"
[ "$(git branch --show-current)" = "main" ] || { echo "ids-land: operator checkout not on main — refusing to land" >&2; exit 1; }

# Refresh SKILL.md area counts and agent-skills/index.json in step with the
# registry ids:mint just wrote.
if [ -d "$SITE/node_modules" ]; then
  "$BUN" scripts/agent-skills-index.ts
fi

TRACKED_PATHS=(src/data/concept-ids.json)
for path in public/.well-known/agent-skills public/downloads skills plugins/digest-law/skills; do
  [ -e "$path" ] && TRACKED_PATHS+=("$path")
done

if git diff --quiet -- "${TRACKED_PATHS[@]}"; then
  echo "ids-land: registry and skill index already in step"
  exit 0
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
branch="chore/ids-sync-$stamp"
runner_sha="$(git -C "$RUNNER" rev-parse --short origin/main)"

git add -q -- "${TRACKED_PATHS[@]}"
git checkout -q -b "$branch"
git commit -q --no-verify -m "chore(ids): mint concepts for key-digest-runner@$runner_sha

Landed by scripts/ids-land.sh as part of pnpm run deploy:full."
git push -q origin "$branch"
url="$(gh pr create -R "$REPO" --base main --head "$branch" \
  --title "chore(ids): mint concepts for key-digest-runner@$runner_sha" \
  --body "Automated registry sync (\`scripts/ids-land.sh\`, deploy:full): mints ids for corpus concepts at key-digest-runner \`origin/main\` @ $runner_sha, updates generated agent skill counts, and tombstones removed concepts.")"
gh pr merge "${url##*/}" -R "$REPO" --merge --delete-branch
git checkout -q main
git pull -q --ff-only origin main
echo "ids-land: merged $url"
