#!/usr/bin/env bash
set -euo pipefail

if (( $# > 2 )); then
  printf '用法：bash stars/liyuxuan/check-pr-scope.sh [基分支] [PR 分支 | --staged]\n' >&2
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"
base=${1:-origin/main}
head=${2:-HEAD}

if [[ "$head" == --staged ]]; then
  if [[ -n "$(git ls-files --unmerged)" ]]; then
    printf '索引中有尚未解决的合并冲突。\n' >&2
    exit 1
  fi
  merge_base=$(git merge-base -- "$base" HEAD)
  comparison=(--cached "$merge_base")
else
  merge_base=$(git merge-base -- "$base" "$head")
  head_commit=$(git rev-parse --verify --end-of-options "$head^{commit}")
  comparison=("$merge_base" "$head_commit")
fi

# 关闭重命名检测，让跨目录移动同时检查旧路径和新路径。
diff_args=(--name-only --no-renames --ignore-submodules=none "${comparison[@]}")
outside=$(git diff "${diff_args[@]}" -- . ':(exclude,glob)stars/liyuxuan/**')
if [[ -n "$outside" ]]; then
  printf 'PR 包含 stars/liyuxuan/ 以外的改动：\n%s\n' "$outside" >&2
  exit 1
fi

inside=$(git diff "${diff_args[@]}" -- stars/liyuxuan/)
if [[ -z "$inside" ]]; then
  printf 'PR 没有可提交的改动。\n' >&2
  exit 1
fi

printf 'PR 范围检查通过，所有改动都在 stars/liyuxuan/。\n'
