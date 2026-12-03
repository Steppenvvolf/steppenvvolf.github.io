"""Contact sheet of GARAGE-SCENE.blend as a placement check (Workbench, flat texture colour, no GPU light work).

  tools/garage-scene/blender.sh contact_sheet.py <GARAGE-SCENE.blend> <out dir>

Writes plan.jpg (top view), start.jpg (cam_start), and four room corners; sheet.jpg is stitched by the caller (ffmpeg).
"""
import os
import sys

import bpy
from mathutils import Vector

blend, out = sys.argv[sys.argv.index("--") + 1:][:2]
bpy.ops.wm.open_mainfile(filepath=blend)
scn = bpy.context.scene
os.makedirs(out, exist_ok=True)
# EEVEE shows the lightmapped room the way the game bakes it (Emission = base x light map). `--workbench` for a flat check.
if "--workbench" in sys.argv:
    scn.render.engine = "BLENDER_WORKBENCH"
    sh = scn.display.shading
    sh.type, sh.light, sh.color_type, sh.show_backface_culling = "SOLID", "STUDIO", "TEXTURE", True
    for ob in scn.objects:
        if ob.type == "MESH" and len(ob.data.uv_layers):
            ob.data.uv_layers.active_index = 0
            ob.data.uv_layers[0].active_render = True
else:
    scn.render.engine = "BLENDER_EEVEE"
    scn.eevee.taa_render_samples = 16
scn.view_settings.view_transform = "Standard"
scn.render.resolution_x, scn.render.resolution_y = 1100, 760
scn.render.image_settings.file_format = "JPEG"
scn.render.image_settings.quality = 88
# Only what the game shows: hide the editable room parts and the bike reference (already hidden), keep lights off screen.
for o in scn.objects:
    if o.type in {"LIGHT"}:
        o.hide_render = True
cam_data = bpy.data.cameras.new("cs")
cam = bpy.data.objects.new("cs", cam_data)
scn.collection.objects.link(cam)
cam_data.clip_start, cam_data.clip_end = 0.05, 100


def shot(name, loc, tgt, ortho=None, lens=24):
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    if ortho:
        cam_data.type, cam_data.ortho_scale = "ORTHO", ortho
    else:
        cam_data.type, cam_data.lens = "PERSP", lens
    scn.camera = cam
    scn.render.filepath = os.path.join(out, name + ".jpg")
    bpy.ops.render.render(write_still=True)
    print("rendered", scn.render.filepath, flush=True)


# Blender axes: game north (-Z) is +Y. The room is 10 x 9 m, 3.8 m high, centred on the origin. A roof would hide the plan view.
for o in scn.objects:
    if o.type == "MESH" and o.dimensions.x > 8 and o.dimensions.y > 7 and o.location.z > 2.5:
        o.hide_render = True
shot("plan", (0, 0, 12), (0, 0, 0), ortho=11)
start = bpy.data.objects.get("cam_start")
if start:
    scn.camera = start
    scn.render.filepath = os.path.join(out, "start.jpg")
    bpy.ops.render.render(write_still=True)
shot("sw", (-4.6, -4.0, 2.4), (0, 0.5, 0.8), lens=22)
shot("se", (4.6, -4.0, 2.4), (0, 0.5, 0.8), lens=22)
shot("nw", (-4.6, 4.0, 2.4), (0, -0.5, 0.8), lens=22)
shot("ne", (4.6, 4.0, 2.4), (0, -0.5, 0.8), lens=22)
