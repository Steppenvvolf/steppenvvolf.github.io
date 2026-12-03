#!/usr/bin/env bash
# Return path for CODE-BUILT items: install a remodelled GLB as a drop-in for the model the game builds in code.
#   tools/garage-scene/install_code_built.sh <path/to/oil_pan.glb> [--force]
# The file name is the name of the code-built root (see _assets-src/garage/scene-export/code-built/<name>.glb, the original).
# 1. validate against that original: origin, size, forward axis (glb_check.mjs)
# 2. webp + meshopt, copied to public/garage/models/overrides/<name>.glb (previous override moved to /mnt/e/Archive/steppenvvolf-v03/)
# 3. manifest.json entry { file, keep } where `keep` = the node names the remodel shares with the original: those nodes stay the
#    same objects in the game (the task code keeps animating them) and only take the new geometry and material.
# To go back to the code-built model: remove the entry from manifest.json (or run with --remove <name>).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OV="$REPO/public/garage/models/overrides"
MAN="$OV/manifest.json"
if [[ "${1:-}" == "--remove" ]]; then
  node -e 'const fs=require("fs");const m=JSON.parse(fs.readFileSync(process.argv[1]));delete m.overrides[process.argv[2]];fs.writeFileSync(process.argv[1],JSON.stringify(m,null,2)+"\n")' "$MAN" "$2"
  echo "removed override $2 from the manifest (the code-built model is back)"; exit 0
fi
SRC="$(realpath "$1")"; FORCE="${2:-}"
[[ -f "$SRC" ]] || { echo "no such file: $1"; exit 1; }
NAME="$(basename "$SRC" .glb)"
ORIG="$REPO/_assets-src/garage/scene-export/code-built/$NAME.glb"
[[ -f "$ORIG" ]] || { echo "ERROR: '$NAME' is not a code-built root (no $ORIG). Keep the original file name."; exit 2; }
echo "== validate $NAME"
node "$HERE/glb_check.mjs" "$SRC" "$ORIG" $FORCE
KEEP="$(node -e '
const a=JSON.parse(process.argv[1]), b=new Set(JSON.parse(process.argv[2]));
const generic=/^(mesh|object|group|scene|node|cube|sphere|cylinder|plane|empty)[._]?\d*$/i;
console.log(JSON.stringify([...new Set(a)].filter(n=>b.has(n)&&!generic.test(n))));
' "$(node "$HERE/glb_names.mjs" "$ORIG" "$NAME")" "$(node "$HERE/glb_names.mjs" "$SRC" "$NAME")")"
echo "shared node names kept as live objects: $KEEP"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
gltf-transform webp "$SRC" "$W/a.glb" --quality 88 >/dev/null
gltf-transform meshopt "$W/a.glb" "$W/b.glb" --level medium >/dev/null
mkdir -p "$OV"
if [[ -f "$OV/$NAME.glb" ]]; then
  A="/mnt/e/Archive/steppenvvolf-v03/overrides-old-$(date +%F-%H%M%S)"; mkdir -p "$A"; mv "$OV/$NAME.glb" "$A/"
fi
cp "$W/b.glb" "$OV/$NAME.glb"
node -e '
const fs=require("fs");const [man,name,keep]=process.argv.slice(1);
const m=fs.existsSync(man)?JSON.parse(fs.readFileSync(man)):{overrides:{}};
m.overrides=m.overrides||{};m.overrides[name]={file:name+".glb",keep:JSON.parse(keep)};
fs.writeFileSync(man,JSON.stringify(m,null,2)+"\n")' "$MAN" "$NAME" "$KEEP"
echo "installed override $NAME: $(stat -c %s "$OV/$NAME.glb") bytes, manifest updated. Reload the game to see it."
