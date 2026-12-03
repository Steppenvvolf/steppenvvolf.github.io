# How to remodel the garage (plain steps)

You have `GARAGE-SCENE.blend` (the whole game as it is now), `garage-scene.glb` (the same, as a file) and the folder `code-built/` (one GLB per item the game builds in code).
Commands below run in WSL from the repo root. The bike in the .blend is linked from the repo, so WSL must be running when you open it.
Metres everywhere. Blender "up" is Z. Everything sits where it sits in the game. Do not move, rotate or rescale the origin of anything you remodel.

## What is where in the .blend
Collections: **Room** (baked, look only), **Bike** (linked from the real bike file), **Props** (single props), **Code-built** (items made in code), **Lights**, **Cameras** (`cam_start` and one per task). **Room parts (editable, hidden)** holds the room's small props one by one.
Every object has two custom properties (N panel > Item > Custom Properties): `source` and `return_path`. `return_path` tells you the command that brings it back.

## The rule for every asset
Open it, remodel it, **keep the names and the origin**, export the GLB **under the same name**, run the install command. Keep the names of all children (a cap, a lever, a gauge needle). The game moves some of them by name.

## Bike
1. Open `BIKE-SERVICE-R3.blend` (the bike in the scene is linked from it), save a new revision, e.g. `BIKE-SERVICE-R4.blend`.
2. Run: `_assets-src/garage/bike-remodel/export_game.sh <new.blend> --install`

## Props (helmet, gloves, t_oil_pan, balls, hoop ...)
1. Remodel the object under **Props** (name `prop_<file>`). Origin stays at the middle of the base, front stays +Y in Blender.
2. Export it: `tools/garage-scene/export_back.sh /tmp/back prop_t_oil_pan`  (writes `t_oil_pan.glb`)
3. Install: `tools/garage-scene/install_prop.sh /tmp/back/t_oil_pan.glb`  (checks name, origin, size and direction against the old one, compresses it, updates the game)

## Code-built items (oil canisters, plugs, air filter, gauge, rack, bags, tool cart ...)
1. Open `code-built/<name>.glb` in Blender (File > Import > glTF), or use the object in the **Code-built** collection.
2. Remodel. Keep the root's origin and every child name. You can add new children freely.
3. Export GLB with the **same file name** (`oil_props.glb`), Y up. From the .blend: `tools/garage-scene/export_back.sh /tmp/back oil_props`.
4. Install: `tools/garage-scene/install_code_built.sh /tmp/back/oil_props.glb`
5. Undo any time: `tools/garage-scene/install_code_built.sh --remove oil_props`

## Room props (mug, desk, guitar, jacket ...)
1. Remodel the object in **Room parts (editable, hidden)** (show the collection first). All copies share one mesh, so edit once.
2. `tools/garage-scene/export_back.sh /tmp/back roomprop_mug`, copy the GLB to `_assets-src/garage/room/overrides/mug.glb`.
3. Rebuild the room (a few minutes, uses the GPU): `_assets-src/garage/room/rebuild_room.sh`
The room itself (walls, floor, furniture boxes) is baked into 12 big meshes: you can look at it but not remodel single boxes.

## What can look different from the browser
- **Tone mapping and exposure**: the game uses ACES; Blender's "Standard" or "Filmic/AgX" will not match exactly.
- **Post effects, ink outlines and highlights**: not in the file.
- **Live mirrors** on the bike and the reflection map (a procedural room): Blender uses a plain sky/ground world instead.
- **Lights**: the room's light is baked (looks right in Blender). The 3 dynamic lights are approximations of the game's.
- The few things that only show in some task steps (filters, ghost silhouettes, beacon rings) are not exported.
