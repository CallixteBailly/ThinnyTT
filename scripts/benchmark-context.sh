#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
root=$PWD
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/home"
bun_bin=$(command -v bun)
target=packages/daemon/tests/project-orders.test.ts

run_offline() {
  env -i HOME="$scratch/home" PATH="$PATH" "$bun_bin" --no-env-file "$@"
}

run_offline run agent budget
env -i HOME="$scratch/home" PATH="$PATH" THINNY_CONTEXT_BENCHMARK=1 \
  "$bun_bin" --no-env-file test "$root/$target" -t 'preview and adapter'

measure_log() {
  local name=$1
  shift
  local status=0
  run_offline "$@" >"$scratch/$name" 2>&1 || status=$?
  printf '%s: %s bytes, exit %s\n' "$name" "$(wc -c <"$scratch/$name" | tr -d ' ')" "$status"
  if [[ "$status" -ne 0 ]]; then
    cat "$scratch/$name"
    return "$status"
  fi
  sed -nE '/(^[[:space:]]*[0-9]+ (pass|fail)$|^OK ·)/p' "$scratch/$name"
}

measure_log plain test "$root/$target"
measure_log compact run agent check "$target"
measure_log full run agent check "$target" --full

if [[ "${1:-}" == "--delegated" ]]; then
  env -i HOME="$scratch/home" PATH="$PATH" THINNY_CONTEXT_BENCHMARK=1 \
    "$bun_bin" --no-env-file test "$root/packages/daemon/tests/subagents.test.ts" -t 'inline subagent arguments'
fi
