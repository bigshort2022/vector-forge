#!/bin/zsh
# Coding tasks for the local model, each in a throwaway copy without docs, benchmarks or git history.
#   scripts/coding-task.sh prepare TASK   make the copy, print its folder and the prompt
#   scripts/coding-task.sh check DIR      run the hidden acceptance test and the copy's own tests
set -eu
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE # otherwise git -C could commit to another repository
repo=${0:A:h:h}
case ${1:-}:$# in
  prepare:2)
    task=$2
    prompt=$(jq -er --arg t $task '.[$t]' $repo/bench/coding/tasks.json) || { echo "Unknown task: $task" >&2; exit 2; }
    dir=$(mktemp -d "${TMPDIR:-/tmp}/forge-$task.XXXXXX")
    cp $repo/{forge,vector,backends,judge,best,studio,forge.test}.mjs $repo/studio.html $repo/prism.json $dir
    if [[ $task == curve ]]; then # plant the bug
      sed -i '' 's/(p.length - 2) % 6/(p.length - 2) % 3/' $dir/vector.mjs
      # Remove the one existing test that would reveal it.
      sed -i '' "/^test('the strict schema and the renderer allow the same number of points'/,/^});/d" $dir/forge.test.mjs
      if ! grep -q '(p.length - 2) % 3' $dir/vector.mjs || ! (cd $dir && node --test >/dev/null 2>&1); then
        echo "Could not plant the curve bug" >&2; exit 1
      fi
    fi
    print $task > $dir/.task
    git -C $dir init -q; git -C $dir add -A
    git -C $dir -c user.name=bench -c user.email=bench@localhost commit -qm start
    print -r -- $dir; print -r -- $prompt ;;
  check:2)
    dir=${2:A}; task=$(<$dir/.task)
    trap 'rm -f $dir/acceptance.test.mjs' EXIT # later attempts must not find it
    cp $repo/bench/coding/$task.check.mjs $dir/acceptance.test.mjs
    cd $dir; node --test ;;
  *) echo "usage: $0 prepare TASK | check DIR" >&2; exit 2 ;;
esac
