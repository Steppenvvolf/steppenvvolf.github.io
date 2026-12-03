#!/usr/bin/env bash
# Write remodelled objects of GARAGE-SCENE.blend back to GLBs (headless Blender, under the Blender lock).
#   tools/garage-scene/export_back.sh <out dir> <object name> [<object name> ...]
# Example: tools/garage-scene/export_back.sh /tmp/back prop_t_oil_pan oil_props
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
BLEND="${GARAGE_BLEND:-$REPO/_assets-src/garage/scene-export/GARAGE-SCENE.blend}"
OUT="$(realpath -m "$1")"; shift
mkdir -p "$OUT"
"$HERE/blender.sh" export_back.py "$BLEND" "$OUT" "$@" 2>&1 | grep -E "^\[back\]|Error|Traceback" || true
