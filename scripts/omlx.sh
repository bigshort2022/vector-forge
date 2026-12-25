#!/bin/zsh
# The oMLX server for Vector Forge and omp. Its files live in one folder, except ~/.omlx/bin/omlx-cluster-python,
# which oMLX also writes on each start.
#   scripts/omlx.sh start                      run the server in this terminal (Ctrl-C stops it)
#   scripts/omlx.sh admin METHOD PATH [JSON]   call its admin API
set -eu
base=${OMLX_FORGE_HOME:-$HOME/.omlx-forge}
[[ -r $base/api-key ]] || { echo "No API key at $base/api-key" >&2; exit 1; }
export OMLX_API_KEY=$(<$base/api-key)

case ${1:-} in
  start)
    # Two loaded Qwen4 models do not fit in memory beside other work.
    for port in 8000 8080; do
      if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null; then
        echo "Port $port is in use. Stop that server first (8080 is the older com.omlx.qwen4 server)." >&2
        exit 1
      fi
    done
    export OMLX_BASE_PATH=$base
    exec $base/venv/bin/omlx serve --base-path $base --model-dir $base/models --no-hf-cache --headless \
      --host 127.0.0.1 --port 8000 --memory-guard-gb 40 --max-concurrent-requests 4 \
      --paged-ssd-cache-dir $base/cache --paged-ssd-cache-max-size 30GB --hot-cache-max-size 0 ;;
  admin)
    [[ $# -ge 3 ]] || { echo "usage: $0 admin METHOD PATH [JSON]" >&2; exit 2; }
    # The key goes through a file descriptor, so it never appears in the process list.
    curl -sS --noproxy '*' --fail-with-body -X $2 -H @<(print -r -- "Authorization: Bearer $OMLX_API_KEY") \
      -H 'Content-Type: application/json' ${4:+--data-raw} ${4:+"$4"} "http://127.0.0.1:8000/admin/api/$3" ;;
  *) echo "usage: $0 start | admin METHOD PATH [JSON]" >&2; exit 2 ;;
esac
