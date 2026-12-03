#!/usr/bin/env bash
# Run a tools/garage-scene Blender script headless (Windows Blender 5.2 from WSL) under the shared Blender lock.
#   tools/garage-scene/blender.sh <script.py> [args...]     absolute args become Windows paths, "--flag" and bare words stay
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BL="/mnt/c/Program Files/Blender Foundation/Blender 5.2/blender.exe"
LOCK="${GPU_LOCK:-/tmp/garage-gpu.lock}"  # shared lock so only one Blender run uses the GPU at a time
mkdir -p "$(dirname "$LOCK")"
script="$1"; shift
args=()
for a in "$@"; do
  if [[ "$a" == /* ]]; then args+=("$(wslpath -w "$a")"); else args+=("$a"); fi
done
exec flock "$LOCK" "$BL" -b -t 4 --factory-startup --python "$(wslpath -w "$HERE/$script")" -- "${args[@]}"
