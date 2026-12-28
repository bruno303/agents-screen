#!/usr/bin/env bash
# Verification gate shared by the Claude Code and OpenCode hooks.
# Usage:
#   scripts/agent-check.sh --file <path...>   ESLint only the relevant edited files
#   scripts/agent-check.sh                    full gate (npm run ci)
set -euo pipefail

caller_pwd="$PWD"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$root"

if [ "$#" -eq 0 ]; then
  exec npm run ci
fi

if [ "${1:-}" != "--file" ]; then
  echo "usage: scripts/agent-check.sh [--file <path...>]" >&2
  exit 2
fi
shift

files=()
count=0
for arg in "$@"; do
  case "$arg" in
    /*) candidate="$arg" ;;
    *) candidate="$caller_pwd/$arg" ;;
  esac
  [ -f "$candidate" ] || continue
  dir="$(cd "$(dirname "$candidate")" && pwd -P)"
  abs="$dir/$(basename "$candidate")"
  case "$abs" in
    "$root"/src/* | "$root"/test/*) ;;
    *) continue ;;
  esac
  case "$abs" in
    *.ts | *.mts | *.cts) ;;
    *) continue ;;
  esac
  files+=("${abs#"$root"/}")
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  exit 0
fi

sorted=()
while IFS= read -r file; do
  sorted+=("$file")
done < <(printf '%s\n' "${files[@]}" | LC_ALL=C sort -u)

exec ./node_modules/.bin/eslint --max-warnings 0 "${sorted[@]}"
