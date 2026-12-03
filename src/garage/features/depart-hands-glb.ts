/*
 * The rider's gloved hands and forearms as a model file (/garage/models/props/ride-hands.glb): two meshes,
 * `ride_hand_r` and `ride_hand_l`, each in its own frame with the grip axis along X through the origin
 * (outboard = +X for the right hand, thumb inboard), the forearm running back and down toward +Z.
 * Every mesh carries two morph targets: `twist` (the hand rolled about the grip, fading out down the
 * sleeve) and `clutch` (the finger arcs slid around the grip). The file is fetched after the cockpit is
 * built; when it fails the coded hands stay.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Disposer } from '../core/disposal.ts';
import type { MaterialKit } from '../world/materials.ts';

export interface RideHand {
  /** Hang this under the hand root (on the grip axis). */
  group: THREE.Group;
  /** The leather mesh; its morph influences are `twist` and `clutch`. */
  mesh: THREE.Mesh;
  /** 0..1 roll of the hand about the grip. */
  setTwist(p: number): void;
  /** 0..1 finger arcs sliding around the grip. */
  setClutch(p: number): void;
}

export interface RideHands {
  left: RideHand;
  right: RideHand;
}

/** The reflection map the bike already carries. Null while the bike has none. */
function sceneEnvMap(scene: THREE.Scene): THREE.Texture | null {
  let env: THREE.Texture | null = null;
  scene.traverse((o) => {
    if (env) return;
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial && std.envMap) {
        env = std.envMap;
        return;
      }
    }
  });
  return env;
}

/**
 * Outline that follows the morph targets: the kit's own hull is a welded static copy, so it would stay
 * behind when the fingers move. This one shares the geometry and the influence array of the hand, and
 * the pixel width and resolution uniforms of the kit's ink material.
 */
const OUTLINE_VERT = /* glsl */ `
  #include <common>
  #include <morphtarget_pars_vertex>
  uniform float uThick;
  uniform vec2 uRes;
  void main() {
    #include <beginnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
    vec3 nView = normalize(normalMatrix * objectNormal);
    vec2 dir = nView.xy;
    float len = length(dir);
    dir = len > 1e-4 ? dir / len : vec2(0.0);
    clip.xy += dir * (uThick * 2.0 / uRes) * clip.w;
    gl_Position = clip;
  }
`;
const OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  void main() { gl_FragColor = vec4(uColor, 1.0); }
`;

export async function loadRideHands(
  baseUrl: string,
  scene: THREE.Scene,
  disposer: Disposer,
  kit: MaterialKit,
  /** Called every frame while the hands are alive, to keep the outline in step with the kit's ink switch. */
  onFrame: (fn: () => void) => void,
  signal: AbortSignal,
): Promise<RideHands | null> {
  try {
    const url = `${baseUrl}models/props/ride-hands.glb`;
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = await res.arrayBuffer();
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(data, url.slice(0, url.lastIndexOf('/') + 1));
    if (signal.aborted) return null;
    const found: Record<string, THREE.Mesh> = {};
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (o.name === 'ride_hand_r' || o.name === 'ride_hand_l')) found[o.name] = m;
    });
    const r = found['ride_hand_r'];
    const l = found['ride_hand_l'];
    if (!r || !l) return null;

    // One material for both hands. Lambert on purpose, like the rest of the rider leather: under the pendants a
    // standard material lights the black leather up like brown glass. The bike's reflection map is added at a
    // low strength for a sheen.
    const src = r.material as THREE.MeshStandardMaterial;
    const mat = disposer.track(
      new THREE.MeshLambertMaterial({
        map: src.map,
        normalMap: src.normalMap,
        envMap: sceneEnvMap(scene),
        reflectivity: 0.1,
        combine: THREE.AddOperation,
      }),
    );
    for (const t of [src.map, src.normalMap]) if (t) disposer.track(t);
    disposer.track(src);
    if (src !== (l.material as THREE.Material)) disposer.track(l.material as THREE.Material);

    // The kit's ink material is the source of the outline width and screen size: a hidden proxy hull gives it.
    const probeGeo = disposer.track(new THREE.BufferGeometry());
    probeGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    );
    const probe = new THREE.Mesh(probeGeo, mat);
    kit.addInk(probe, 'prop');
    const probeHull = probe.children[0] as THREE.Mesh | undefined;
    const inkSrc = probeHull?.material as THREE.ShaderMaterial | undefined;

    const make = (mesh: THREE.Mesh, name: string): RideHand => {
      disposer.track(mesh.geometry);
      mesh.material = mat;
      mesh.name = name;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.raycast = () => {};
      const group = new THREE.Group();
      group.name = `${name}_group`;
      mesh.removeFromParent();
      group.add(mesh);
      const dict = mesh.morphTargetDictionary ?? {};
      const iTwist = dict['twist'] ?? 0;
      const iClutch = dict['clutch'] ?? 1;
      if (inkSrc) {
        const outMat = disposer.track(
          new THREE.ShaderMaterial({
            side: THREE.BackSide,
            uniforms: {
              uThick: inkSrc.uniforms.uThick,
              uRes: inkSrc.uniforms.uRes,
              uColor: inkSrc.uniforms.uColor,
            },
            vertexShader: OUTLINE_VERT,
            fragmentShader: OUTLINE_FRAG,
            fog: false,
            toneMapped: false,
          }),
        );
        const out = new THREE.Mesh(mesh.geometry, outMat);
        out.name = `${name}_ink`;
        out.morphTargetInfluences = mesh.morphTargetInfluences;
        out.morphTargetDictionary = mesh.morphTargetDictionary;
        out.position.copy(mesh.position);
        out.quaternion.copy(mesh.quaternion);
        out.scale.copy(mesh.scale);
        out.frustumCulled = false;
        out.raycast = () => {};
        out.userData.isOutline = true;
        group.add(out);
        onFrame(() => {
          out.visible = probeHull?.visible ?? true;
        });
      }
      const infl = mesh.morphTargetInfluences ?? [];
      return {
        group,
        mesh,
        setTwist(p) {
          infl[iTwist] = p;
        },
        setClutch(p) {
          infl[iClutch] = p;
        },
      };
    };
    return { right: make(r, 'depart_ride_hand_r'), left: make(l, 'depart_ride_hand_l') };
  } catch {
    return null;
  }
}
