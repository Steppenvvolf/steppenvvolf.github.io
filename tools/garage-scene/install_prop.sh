#!/usr/bin/env bash
# Return path for PROPS: install a remodelled prop GLB into the game.
#   tools/garage-scene/install_prop.sh <path/to/t_oil_pan.glb> [--force]
# The file name must be the id of a registered prop (a key of PROP_GLB_BYTES in src/garage/world/prop-glb.ts).
# 1. validate name, origin, size and forward axis against the file it replaces (glb_check.mjs)
# 2. webp textures + meshopt, like the other props (gltf-transform)
# 3. old file moved to /mnt/e/Archive/steppenvvolf-v03/props-old-<date>/, new file copied to public/garage/models/props/
# 4. PROP_GLB_BYTES updated
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SRC="$(realpath "$1")"; FORCE="${2:-}"
[[ -f "$SRC" ]] || { echo "no such file: $1"; exit 1; }
ID="$(basename "$SRC" .glb)"
REG="$REPO/src/garage/world/prop-glb.ts"
DEST="$REPO/public/garage/models/props/$ID.glb"
grep -qE "^  $ID: [0-9]+," "$REG" || { echo "ERROR: '$ID' is not a registered prop id. Name the file after the original (e.g. t_oil_pan.glb)."; exit 2; }
[[ -f "$DEST" ]] || { echo "ERROR: original $DEST is missing"; exit 2; }
echo "== validate $ID"
node "$HERE/glb_check.mjs" "$SRC" "$DEST" $FORCE
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
echo "== webp + meshopt"
gltf-transform webp "$SRC" "$W/a.glb" --quality 88 >/dev/null
gltf-transform meshopt "$W/a.glb" "$W/b.glb" --level medium >/dev/null
A="/mnt/e/Archive/steppenvvolf-v03/props-old-$(date +%F)"
[[ -e "$A/$ID.glb" ]] && A="$A-$(date +%H%M%S)"
mkdir -p "$A"
mv "$DEST" "$A/"
cp "$W/b.glb" "$DEST"
BYTES="$(stat -c %s "$DEST")"
sed -i -E "s/^  $ID: [0-9]+,/  $ID: $BYTES,/" "$REG"
echo "installed $ID.glb: $BYTES bytes (old file in $A). PROP_GLB_BYTES updated."
