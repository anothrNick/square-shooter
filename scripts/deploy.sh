#!/usr/bin/env bash
# Build the game and publish it to the gh-pages branch (served at https://sjostrom.io/square-shooter/).
# The original version is published alongside it at /square-shooter/legacy/.
#
#   npm run deploy
set -euo pipefail

cd "$(dirname "$0")/.."
npm test
npm run build
cp -R legacy dist/legacy
touch dist/.nojekyll

src_commit=$(git rev-parse --short HEAD)
work=$(mktemp -d)
trap 'git worktree remove --force "$work" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

git fetch origin gh-pages
git worktree add --force "$work" origin/gh-pages >/dev/null
# replace everything on the branch with the fresh build
git -C "$work" rm -rq --ignore-unmatch .
cp -R dist/. "$work"/
git -C "$work" add -A
if git -C "$work" diff --cached --quiet; then
  echo "gh-pages is already up to date"
  exit 0
fi
git -C "$work" commit -qm "Deploy ${src_commit}"
git -C "$work" push origin HEAD:gh-pages
echo "Deployed ${src_commit} to gh-pages"
