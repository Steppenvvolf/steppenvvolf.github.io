"""Export remodelled objects of GARAGE-SCENE.blend back to GLB files in their own local frame (Y up, metres).

  tools/garage-scene/export_back.sh <out dir> <object name> [<object name> ...]        (headless)
  GUI: select the objects and run this script from the Text editor (outputs next to the .blend in ./garage-return/)

For each object O (a prop, a code-built root or a room prop): O's children and everything below them are written WITHOUT O
itself, with O's own transform removed, so the file's origin is O's origin. That is the frame the game uses:
  prop:<file>        -> <out>/<file>.glb            -> tools/garage-scene/install_prop.sh <out>/<file>.glb
  code:<mod>:<name>  -> <out>/<name>.glb            -> tools/garage-scene/install_code_built.sh <out>/<name>.glb
  room-prop:<name>   -> <out>/<name>.glb            -> copy to _assets-src/garage/room/overrides/ and run rebuild_room.sh
Child names are kept (Blender's ".001" duplicate suffix is stripped from the written file when that is safe).
"""
import json
import os
import re
import struct
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if bpy.app.background:
    blend, out, names = argv[0], argv[1], argv[2:]
    bpy.ops.wm.open_mainfile(filepath=blend)
else:
    out = os.path.join(os.path.dirname(bpy.data.filepath) or ".", "garage-return")
    names = [o.name for o in bpy.context.selected_objects]
os.makedirs(out, exist_ok=True)


def unhide_all():
    """Hidden collections (Room parts) cannot be selected for export: show everything first (the .blend is not saved here)."""
    def walk(lc):
        lc.exclude = False
        lc.hide_viewport = False
        lc.collection.hide_viewport = False
        for ch in lc.children:
            walk(ch)
    walk(bpy.context.view_layer.layer_collection)
    for o in bpy.data.objects:
        o.hide_viewport = False
        o.hide_set(False)


unhide_all()


def file_name(ob):
    src = ob.get("source", "")
    if src.startswith("prop:"):
        return os.path.basename(src[5:])
    if src.startswith("code:"):
        return src.split(":", 2)[2] + ".glb"
    if src.startswith("room-prop:"):
        return src[len("room-prop:"):] + ".glb"
    return re.sub(r"\.\d{3}$", "", ob.name) + ".glb"


def strip_suffixes(path):
    """Drop Blender's .001 suffix from node and mesh names in the written GLB when the bare name is free in the file."""
    raw = open(path, "rb").read()
    jl = struct.unpack_from("<I", raw, 12)[0]
    js = json.loads(raw[20:20 + jl])
    for key in ("nodes", "meshes", "materials"):
        items = js.get(key, [])
        taken = {i.get("name") for i in items}
        for i in items:
            n = i.get("name", "")
            m = re.match(r"^(.*)\.\d{3}$", n)
            if m and m.group(1) not in taken:
                taken.discard(n)
                taken.add(m.group(1))
                i["name"] = m.group(1)
    body = json.dumps(js, separators=(",", ":")).encode()
    body += b" " * (-len(body) % 4)
    rest = raw[20 + jl:]
    total = 12 + 8 + len(body) + len(rest)
    open(path, "wb").write(raw[:8] + struct.pack("<I", total) + struct.pack("<I", len(body)) + b"JSON" + body + rest)


for name in names:
    ob = bpy.data.objects.get(name)
    if ob is None:
        print("[back] no such object", name)
        continue
    kids = list(ob.children)
    if not kids and ob.type == "MESH":
        # a leaf mesh (room props): export the object itself with its own transform removed
        from mathutils import Matrix
        ob.parent = None
        ob.matrix_world = Matrix.Identity(4)
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        path = os.path.join(out, file_name(ob))
        bpy.ops.export_scene.gltf(
            filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
            export_extras=True, export_cameras=False, export_lights=False, export_animations=False, export_image_format="AUTO")
        strip_suffixes(path)
        print("[back] wrote", path, os.path.getsize(path), "bytes")
        continue
    if not kids:
        print("[back] nothing below", name)
        continue
    inv = ob.matrix_world.inverted()
    world = {k: k.matrix_world.copy() for k in kids}
    for k in kids:
        k.parent = None
        k.matrix_world = inv @ world[k]
    bpy.ops.object.select_all(action="DESELECT")
    for k in kids:
        k.select_set(True)
        for c in k.children_recursive:
            c.select_set(True)
    path = os.path.join(out, file_name(ob))
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
        export_extras=True, export_cameras=False, export_lights=False, export_animations=False,
        export_image_format="AUTO")
    strip_suffixes(path)
    print("[back] wrote", path, os.path.getsize(path), "bytes")
    for k in kids:  # put the scene back as it was (the .blend is not saved here anyway)
        k.parent = ob
        k.matrix_world = world[k]
