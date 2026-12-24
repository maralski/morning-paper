#!/bin/sh
# ./run.sh <config> [harbor run options]: runs configs/<config>.yaml, for example
#   ./run.sh claude
#   ./run.sh codex -i '*injection' -k 3
set -eu
cd "$(dirname "$0")"
config=${1:-quick}
[ $# -gt 0 ] && shift
[ -f "configs/$config.yaml" ] || { echo "There is no configs/$config.yaml. Choose one of: $(ls configs | sed 's/\.yaml//' | tr '\n' ' ')" >&2; exit 2; }

# Docker: DOCKER_HOST or the current context if it answers, else a Colima VM named mpevals.
vm="$HOME/.colima/mpevals/docker.sock"
if [ -z "${DOCKER_HOST:-}" ] && ! docker info >/dev/null 2>&1; then
  [ -S "$vm" ] && export DOCKER_HOST="unix://$vm"
  docker info >/dev/null 2>&1 || { echo "Docker is not running. Start it, or: colima start mpevals --cpu 4 --memory 6 --disk 20 --activate=false" >&2; exit 1; }
fi
# A Docker config that names a credential helper you no longer have cannot pull even public images. The evals pull only
# those, so they use a config of their own and leave yours alone.
if [ -z "${DOCKER_CONFIG:-}" ]; then
  export DOCKER_CONFIG="$PWD/results/.docker"
  mkdir -p "$DOCKER_CONFIG"
  echo '{"cliPluginsExtraDirs":["/opt/homebrew/lib/docker/cli-plugins","'"$HOME"'/.docker/cli-plugins"]}' > "$DOCKER_CONFIG/config.json"
fi
# Harbor applies a task filter (-i, -x) only to a dataset named beside it.
for a in "$@"; do case $a in -i|-x|--include-task-name|--exclude-task-name) set -- -p tasks "$@"; break;; esac; done
PYTHONPATH="$PWD${PYTHONPATH:+:$PYTHONPATH}" exec harbor run --config "configs/$config.yaml" --yes "$@"
