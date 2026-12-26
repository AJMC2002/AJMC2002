#!/usr/bin/env bash
# Runs on my computer: redraws the language chart with my gh login and pushes it if it changed.
set -euo pipefail
remote="${PROFILE_REMOTE:-https://github.com/AJMC2002/AJMC2002.git}"
dir="${PROFILE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/github-profile-stats}"
git_gh() { git -c credential.helper= -c credential.helper='!gh auth git-credential' "$@"; }

[ -d "$dir/.git" ] || git_gh clone --quiet "$remote" "$dir"
cd "$dir"
git_gh pull --quiet --rebase
GH_TOKEN="$(gh auth token)" node scripts/stats.mjs languages
git add assets
if git diff --cached --quiet; then
  echo "chart unchanged"
else
  git commit --quiet -m "Update language chart"
  git_gh push --quiet
  echo "chart pushed"
fi
