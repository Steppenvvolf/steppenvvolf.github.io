"""Import the exported garage world into GARAGE-SCENE.blend (Blender 5.2, headless or GUI).

  blender -b --factory-startup --python import_scene.py -- <garage-scene.glb> <out.blend> <repo root> [--room-parts <room-placements.json>]

Run it through tools/garage-scene/blender.sh (it holds the shared Blender lock and converts paths).

What it does
  * glTF Y-up -> Blender Z-up (the importer does this), metres, nothing re-placed: every object sits where it sits in the game.
  * Collections by the `source` extra: Room, Bike, Props, Code-built, Lights, Cameras.
    Each object that carries its own `source` gets the custom properties `source` and `return_path`
    (how a remodel comes back, see docs/garage/ASSET-ROUNDTRIP.md).
  * Bike: the imported game bike is hidden in `Bike (game export, reference)`; a collection instance of
    VL1500_Remodel linked from BIKE-SERVICE-R3.blend stands in its place, so bike edits happen in the real source.
  * Room lightmap: materials flagged `lightmapped` get Emission = base colour x light map (UV2) x intensity, i.e. the baked
    lighting of the browser, independent of Blender lights.
  * World from the game's hemisphere fill, cameras (cam_start + one per task focus), lights from KHR_lights_punctual.
  * Optional --room-parts: the prop GLBs of the room, placed one by one (linked duplicates, one mesh per prop name),
    in `Room parts (editable, hidden)`. The room itself arrives baked (merged static meshes).
"""
import json
import math
import os
import struct
import sys

import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
GLB, OUT, REPO = argv[0], argv[1], argv[2]
ROOM_PARTS = argv[argv.index("--room-parts") + 1] if "--room-parts" in argv else None
BIKE_BLEND = os.path.join(REPO, "_assets-src", "garage", "bike-remodel", "BIKE-SERVICE-R3.blend")
BIKE_COLLECTION = "VL1500_Remodel"
ROOM_PROPS_DIR = os.path.join(REPO, "_assets-src", "garage", "room", "props")


def log(*a):
    print("[scene]", *a, flush=True)


def glb_json(path):
    with open(path, "rb") as f:
        head = f.read(20)
        n = struct.unpack("<I", head[12:16])[0]
        f.seek(20)
        return json.loads(f.read(n))


def lin(hexs):
    c = [int(hexs[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c]


bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.unit_settings.system = "METRIC"
scn.unit_settings.scale_length = 1.0
before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=GLB, import_shading="NORMALS")
imported = [o for o in bpy.data.objects if o not in before]
log("imported", len(imported), "objects")

# ------------------------------------------------------------------ collections
ROOT = scn.collection
COLL = {}
for name in ("Room", "Bike", "Props", "Code-built", "Lights", "Cameras"):
    COLL[name] = bpy.data.collections.new(name)
    ROOT.children.link(COLL[name])


def own_source(o):
    v = o.get("source")
    return v if isinstance(v, str) else None


def effective(o):
    while o is not None:
        s = own_source(o)
        if s:
            return s
        o = o.parent
    return None


def collection_for(src, o):
    if o.type == "LIGHT" or src == "light":
        return "Lights"
    if o.type == "CAMERA" or src == "camera":
        return "Cameras"
    if src == "room":
        return "Room"
    if src == "bike":
        return "Bike"
    if src and src.startswith("prop:"):
        return "Props"
    return "Code-built"


def return_path(src):
    if src == "room":
        return ("room: the room arrives baked (merged static_* meshes). Remodel the props in `Room parts (editable, hidden)`; "
                "return via _assets-src/garage/room/overrides/<prop>.glb + _assets-src/garage/room/rebuild_room.sh")
    if src == "bike":
        return ("bike: edit BIKE-SERVICE-R3.blend (linked), save a new revision, then "
                "_assets-src/garage/bike-remodel/export_game.sh <new.blend> --install")
    if src.startswith("prop:"):
        return f"prop: tools/garage-scene/export_back.sh <this object> -> tools/garage-scene/install_prop.sh {os.path.basename(src[5:])}"
    if src.startswith("code:"):
        name = src.split(":", 2)[2]
        return f"code-built: tools/garage-scene/export_back.sh <this object> -> tools/garage-scene/install_code_built.sh {name}.glb"
    return ""


# The room's own focus anchors are Empties named cam_<id>: rename them so the real cameras keep the clean names.
for o in imported:
    if o.type == "EMPTY" and o.name.startswith("cam_"):
        o.name = "anchor_" + o.name

for o in imported:
    if o.type == "CAMERA" and o.name[-4:-3] == "." and o.name[:-4] not in bpy.data.objects:
        o.name = o.name[:-4]

# Move every imported object into its collection and stamp the properties.
for o in imported:
    src = effective(o)
    target = collection_for(src, o)
    for c in list(o.users_collection):
        c.objects.unlink(o)
    COLL[target].objects.link(o)
    if own_source(o):
        o["return_path"] = return_path(own_source(o))
    if src and "source" not in o.keys():
        pass
# Keep the full `source` on the top-level / source-change nodes only; children inherit it (they are in the same collection).

# ------------------------------------------------------------------ bike: linked source instead of the game export
bike_tops = [o for o in COLL["Bike"].objects if own_source(o) == "bike"]
if bike_tops:
    bt = bike_tops[0]
    mw = bt.matrix_world.copy()
    ref = bpy.data.collections.new("Bike (game export, reference)")
    ROOT.children.link(ref)
    for o in list(COLL["Bike"].objects):
        COLL["Bike"].objects.unlink(o)
        ref.objects.link(o)
        o.hide_render = True
    ref.hide_viewport = True
    ref.hide_render = True
    if os.path.exists(BIKE_BLEND):
        with bpy.data.libraries.load(BIKE_BLEND, link=True) as (src_lib, dst_lib):
            dst_lib.collections = [BIKE_COLLECTION]
        linked = dst_lib.collections[0]
        inst = bpy.data.objects.new("bike (linked from BIKE-SERVICE-R3.blend)", None)
        inst.instance_type = "COLLECTION"
        inst.instance_collection = linked
        inst.matrix_world = mw
        inst["source"] = "bike"
        inst["return_path"] = return_path("bike")
        COLL["Bike"].objects.link(inst)
        log("bike: linked", BIKE_COLLECTION, "from", BIKE_BLEND)
    else:
        log("WARN bike source blend missing; the game export stays visible")
        ref.hide_viewport = False
        ref.hide_render = False

# ------------------------------------------------------------------ materials: lightmap = base colour x light map (UV2)
fixed = 0
for mat in bpy.data.materials:
    if not mat.use_nodes or not mat.get("lightmapped"):
        continue
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if not bsdf or not out:
        continue
    emi = bsdf.inputs["Emission Color"]
    if not emi.is_linked:
        continue
    lm_sock = emi.links[0].from_socket
    base_in = bsdf.inputs["Base Color"]
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    if base_in.is_linked:
        nt.links.new(base_in.links[0].from_socket, mix.inputs["A"])
    else:
        mix.inputs["A"].default_value = base_in.default_value
    nt.links.new(lm_sock, mix.inputs["B"])
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = bsdf.inputs["Emission Strength"].default_value
    nt.links.new(mix.outputs["Result"], em.inputs["Color"])
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
    mat["lightmap_fixed"] = True
    fixed += 1
log("lightmapped materials rebuilt:", fixed)

# ------------------------------------------------------------------ world from the game's fill light
env = {}
try:
    env = glb_json(GLB).get("scenes", [{}])[0].get("extras", {}).get("environment", {})
except Exception as e:  # noqa: BLE001
    log("WARN no scene extras:", e)
hemi = next((f for f in env.get("fills", []) if f.get("kind") == "hemisphere"), None)
world = bpy.data.worlds.new("Garage (hemisphere fill)")
world.use_nodes = True
nt = world.node_tree
for n in list(nt.nodes):
    nt.nodes.remove(n)
wo = nt.nodes.new("ShaderNodeOutputWorld")
bg = nt.nodes.new("ShaderNodeBackground")
if hemi:
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    rng = nt.nodes.new("ShaderNodeMapRange")
    rng.inputs["From Min"].default_value = -1.0
    rng.inputs["From Max"].default_value = 1.0
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (*lin(hemi["ground"]), 1)
    mix.inputs["B"].default_value = (*lin(hemi["sky"]), 1)
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], rng.inputs["Value"])
    nt.links.new(rng.outputs["Result"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], bg.inputs["Color"])
    # three: irradiance = colour x intensity, diffuse = albedo x irradiance / pi. Blender: a world of strength S gives albedo x S.
    bg.inputs["Strength"].default_value = float(hemi["intensity"]) / math.pi
else:
    bg.inputs["Color"].default_value = (0.05, 0.05, 0.06, 1)
nt.links.new(bg.outputs["Background"], wo.inputs["Surface"])
scn.world = world
world["game_environment"] = json.dumps(env)
log("world: hemisphere fill", bool(hemi), "tone mapping and exposure of the browser are NOT reproduced")

# ------------------------------------------------------------------ cameras
cams = {o.name: o for o in COLL["Cameras"].objects if o.type == "CAMERA"}
if "cam_start" in cams:
    scn.camera = cams["cam_start"]
scn.render.resolution_x, scn.render.resolution_y = 1280, 720
for c in cams.values():
    c.data.clip_start, c.data.clip_end = 0.05, 100
log("cameras:", ", ".join(sorted(cams)))

# ------------------------------------------------------------------ room parts (the prop GLBs, one by one)
if ROOM_PARTS and os.path.exists(ROOM_PARTS):
    data = json.load(open(ROOM_PARTS))["placements"]
    parts = bpy.data.collections.new("Room parts (editable, hidden)")
    ROOT.children.link(parts)
    master = {}
    for name in sorted({p["prop"] for p in data}):
        # the override file wins over the original, like in the generator
        path = os.path.join(REPO, "_assets-src", "garage", "room", "overrides", name + ".glb")
        if not os.path.exists(path):
            path = os.path.join(ROOM_PROPS_DIR, name + ".glb")
        if not os.path.exists(path):
            log("WARN missing room prop", name)
            continue
        b2 = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        new = [o for o in bpy.data.objects if o not in b2]
        meshes = [o for o in new if o.type == "MESH"]
        if not meshes:
            continue
        # one object per prop: join, bake the import transform, origin stays at the glTF origin (middle of the base)
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        if len(meshes) > 1:
            bpy.ops.object.join()
        ob = bpy.context.view_layer.objects.active
        ob.name = "roomprop_" + name
        for o in new:
            if o is not ob:
                bpy.data.objects.remove(o)
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        master[name] = ob
    gl2bl = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))  # game (x, y, z) -> Blender (x, -z, y)
    seen = {}
    for p in data:
        ob = master.get(p["prop"])
        if ob is None:
            continue
        k = seen.get(p["prop"], 0)
        seen[p["prop"]] = k + 1
        inst = ob if k == 0 else bpy.data.objects.new(f"roomprop_{p['prop']}.{k:02d}", ob.data)  # linked duplicate: one mesh
        m = gl2bl @ Matrix(p["matrix"]) @ gl2bl.inverted()
        inst.matrix_world = m
        inst["source"] = f"room-prop:{p['prop']}"
        inst["return_path"] = (f"room: export this prop (all copies share the mesh) with tools/garage-scene/export_back.sh to "
                               f"_assets-src/garage/room/overrides/{p['prop']}.glb (Y up, origin at the middle of the base), "
                               f"then _assets-src/garage/room/rebuild_room.sh")
        parts.objects.link(inst)
    parts.hide_viewport = True
    parts.hide_render = True
    log("room parts:", sum(seen.values()), "placements of", len(seen), "props")

# ------------------------------------------------------------------ save
scn.render.engine = "BLENDER_EEVEE"
# Absolute paths: the .blend is copied to the Desktop, and the bike link must still find BIKE-SERVICE-R3.blend in the repo.
bpy.ops.file.make_paths_absolute()
bpy.ops.wm.save_as_mainfile(filepath=OUT, relative_remap=False)
log("saved", OUT)
