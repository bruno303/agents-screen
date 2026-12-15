#!/usr/bin/env bash
# Builds .fixtures/demo/{main,wt-a,wt-b}: one repository with two linked
# worktrees, for trying the extension by hand. Safe to re-run.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)/.fixtures/demo"
rm -rf "$root"
mkdir -p "$root/main"

# Isolate from the user's git configuration so the fixture is reproducible.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=Demo GIT_AUTHOR_EMAIL=demo@example.com
export GIT_COMMITTER_NAME=Demo GIT_COMMITTER_EMAIL=demo@example.com

git -C "$root/main" init -q -b main
echo "# demo" > "$root/main/README.md"
git -C "$root/main" add .
git -C "$root/main" commit -q -m "init"
git -C "$root/main" worktree add -q -b feature/a "$root/wt-a"
git -C "$root/main" worktree add -q -b feature/b "$root/wt-b"

echo "Fixture ready: $root/main"
