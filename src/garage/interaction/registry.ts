/*
 * Interactable registry and picker. Features register objects here. The
 * picker answers "what would the player act on right now": the nearest valid
 * object within reach, not hidden behind anything.
 */
import * as THREE from 'three';

export interface Interactable {
  id: string;
  /** Meshes that count as the object for ray hits. */
  meshes: readonly THREE.Mesh[];
  /** World position used for reach and the forgiving cone pick. */
  center: THREE.Vector3;
  /** Short action label, for example "Inspect service log". */
  label(): string;
  /** Hidden from the picker when false. */
  enabled?(): boolean;
  setHighlight(on: boolean): void;
  onInteract(): void;
}

export interface PickerOptions {
  reach: number;
  /** Half angle of the forgiving cone around the aim ray, radians. */
  cone?: number;
  /** Solid world geometry that can hide an object. */
  occluders(): readonly THREE.Object3D[];
}

export interface Picker {
  add(item: Interactable): () => void;
  remove(id: string): void;
  get(id: string): Interactable | null;
  list(): readonly Interactable[];
  /**
   * Update the current target. `ndc` is the cursor in normalized device
   * coordinates, or null for the centre of the view (pointer lock, touch,
   * keyboard).
   */
  update(
    camera: THREE.Camera,
    ndc: { x: number; y: number } | null,
  ): Interactable | null;
  /** Pick at an explicit point without changing the current target. */
  pickAt(
    camera: THREE.Camera,
    ndc: { x: number; y: number },
  ): Interactable | null;
  current(): Interactable | null;
  clear(): void;
  /** True when nothing solid sits between two points. */
  isPathClear(from: THREE.Vector3, to: THREE.Vector3): boolean;
}

export function createPicker(opts: PickerOptions): Picker {
  const items = new Map<string, Interactable>();
  const byMesh = new Map<THREE.Object3D, Interactable>();
  const ray = new THREE.Raycaster();
  const los = new THREE.Raycaster();
  const cone = opts.cone ?? 0.3;
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const to = new THREE.Vector3();
  const centre = new THREE.Vector2(0, 0);
  const aim = new THREE.Vector2();
  let cur: Interactable | null = null;

  const active = (i: Interactable) => i.enabled?.() ?? true;

  const targets = () => {
    const list: THREE.Object3D[] = [...opts.occluders()];
    for (const i of items.values()) if (active(i)) list.push(...i.meshes);
    return list;
  };

  const find = (
    camera: THREE.Camera,
    ndc: { x: number; y: number } | null,
  ): Interactable | null => {
    if (items.size === 0) return null;
    aim.set(ndc?.x ?? 0, ndc?.y ?? 0);
    ray.setFromCamera(ndc ? aim : centre, camera);
    ray.far = opts.reach;
    const all = targets();
    const hit = ray.intersectObjects(all, false)[0];
    if (hit) {
      const direct = byMesh.get(hit.object);
      if (direct && active(direct)) return direct;
    }
    // Forgiving pick: the object closest to the aim direction inside a small
    // cone, as long as it is within reach and in plain sight.
    origin.copy(ray.ray.origin);
    dir.copy(ray.ray.direction);
    let best: Interactable | null = null;
    let bestAngle = cone;
    for (const i of items.values()) {
      if (!active(i)) continue;
      to.copy(i.center).sub(origin);
      const dist = to.length();
      if (dist > opts.reach || dist < 1e-4) continue;
      const angle = to.normalize().angleTo(dir);
      if (angle >= bestAngle) continue;
      los.set(origin, to);
      los.far = dist + 0.05;
      const first = los.intersectObjects(all, false)[0];
      if (
        first &&
        byMesh.get(first.object) !== i &&
        first.distance < dist - 0.06
      )
        continue;
      best = i;
      bestAngle = angle;
    }
    return best;
  };

  const setCurrent = (next: Interactable | null) => {
    if (next === cur) return;
    cur?.setHighlight(false);
    cur = next;
    cur?.setHighlight(true);
  };

  return {
    add(item) {
      items.set(item.id, item);
      for (const m of item.meshes) byMesh.set(m, item);
      return () => this.remove(item.id);
    },
    remove(id) {
      const item = items.get(id);
      if (!item) return;
      if (cur === item) setCurrent(null);
      for (const m of item.meshes) byMesh.delete(m);
      items.delete(id);
    },
    get: (id) => items.get(id) ?? null,
    list: () => [...items.values()],
    update(camera, ndc) {
      setCurrent(find(camera, ndc));
      return cur;
    },
    pickAt: (camera, ndc) => find(camera, ndc),
    current: () => cur,
    clear() {
      setCurrent(null);
    },
    isPathClear(from, target) {
      to.copy(target).sub(from);
      const dist = to.length();
      if (dist < 1e-4) return true;
      los.set(from, to.normalize());
      los.far = dist;
      return los.intersectObjects([...opts.occluders()], false).length === 0;
    },
  };
}
