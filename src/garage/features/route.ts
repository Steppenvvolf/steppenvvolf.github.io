/*
 * Route choice at the framed map by the door: three moods (open road,
 * mountains, forest), each with one caption. Cosmetic only: it records
 * CHOOSE_ROUTE and changes the caption and a small emblem on the frame. It
 * replaces the plain story interaction of the map (same id, registered after
 * the story feature), keeping its one sentence and its discovery.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Feature } from './api.ts';
import { PAL } from '../world/palette.ts';

const TARGET = 'map';

export const routeFeature: Feature = (ctx) => {
  const { t, room, picker, panel, store, config, gsap, disposer, scene } = ctx;
  const poi = room.pois.get(TARGET);
  const cam = room.find(`cam_${TARGET}`);
  if (!poi || !cam) return;
  const routes = config.routeOptions as readonly string[];
  const current = () => store.getState().route as string;
  const nameOf = (r: string) => t(`routes.${r}.title`);
  const capOf = (r: string) => t(`routes.${r}.caption`);

  /* ---------- emblems on the frame ---------- */
  const track = <T extends THREE.BufferGeometry>(g: T) => disposer.track(g);
  const root = new THREE.Group();
  root.name = 'route_emblems';
  const base = poi.group.getWorldPosition(new THREE.Vector3());
  root.position.set(base.x, base.y - 0.34, base.z + 0.04);
  scene.add(root);
  disposer.add(() => root.removeFromParent());
  // Each emblem is one merged mesh with vertex colours (one draw call, not four to seven).
  const emblemMat = disposer.track(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }),
  );
  const parts: THREE.BufferGeometry[] = [];
  const emblems = new Map<string, THREE.Group>();
  const mk = (id: string, x: number, build: (g: THREE.Group) => void) => {
    const g = new THREE.Group();
    g.position.x = x;
    parts.length = 0;
    build(g);
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(track(merged), emblemMat);
      mesh.raycast = () => {};
      g.add(mesh);
    }
    root.add(g);
    emblems.set(id, g);
  };
  const add = (geo: THREE.BufferGeometry, color: number, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0], scl: [number, number, number] = [1, 1, 1]) => {
    geo.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...pos),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
        new THREE.Vector3(...scl),
      ),
    );
    const c = new THREE.Color(color);
    const n = geo.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo);
  };
  mk('open-road', -0.34, (g) => {
    add(new THREE.BoxGeometry(0.16, 0.035, 0.006), 0x2b2d30, [0, 0, 0], [0, 0, 0], [1, 1, 1]);
    for (const x of [-0.05, 0, 0.05]) add(new THREE.BoxGeometry(0.02, 0.006, 0.008), PAL.amber, [x, 0, 0.003]);
    add(new THREE.CircleGeometry(0.03, 12), PAL.amber, [0.05, 0.05, 0]);
  });
  mk('mountains', 0, (g) => {
    add(new THREE.ConeGeometry(0.06, 0.1, 4), 0x6b7480, [-0.03, 0.02, 0], [0, 0.78, 0], [1, 1, 0.25]);
    add(new THREE.ConeGeometry(0.045, 0.075, 4), 0x8d969a, [0.04, 0.007, 0.004], [0, 0.78, 0], [1, 1, 0.25]);
    add(new THREE.ConeGeometry(0.02, 0.03, 4), PAL.cream, [-0.03, 0.055, 0.01], [0, 0.78, 0], [1, 1, 0.25]);
  });
  mk('forest', 0.34, (g) => {
    for (const [x, s] of [
      [-0.04, 1],
      [0.0, 1.3],
      [0.04, 0.9],
    ] as const) {
      add(new THREE.ConeGeometry(0.03 * s, 0.08 * s, 5), PAL.olive, [x, 0.03 * s, 0], [0, 0, 0], [1, 1, 0.3]);
      add(new THREE.BoxGeometry(0.008, 0.02, 0.006), PAL.leather, [x, -0.025, 0]);
    }
  });
  const syncEmblems = (pop: boolean) => {
    for (const [id, g] of emblems) {
      const on = id === current();
      const s = on ? 1.3 : 0.85;
      if (pop && on && !ctx.reducedMotion()) {
        gsap.fromTo(g.scale, { x: 0.9, y: 0.9, z: 0.9 }, { x: s, y: s, z: s, duration: 0.5, ease: 'elastic.out(1, 0.4)' });
      } else g.scale.setScalar(s);
    }
  };
  syncEmblems(false);
  ctx.onState((_s, e) => {
    if (!e || e.type === 'RESET') syncEmblems(false);
  });

  const steps = () =>
    routes.map((r) => ({
      id: r,
      label: nameOf(r),
      pressed: current() === r,
      onSelect() {
        choose(r);
      },
    }));

  function choose(r: string) {
    if (r !== current()) {
      const res = ctx.dispatch({ type: 'CHOOSE_ROUTE', route: r as never });
      if (!res.ok) return;
      ctx.audio.play('confirm');
      syncEmblems(true);
    }
    const msg = `${t('route.chosen', { name: nameOf(r) })} ${capOf(r)}`;
    panel.update({ instruction: msg, steps: steps() });
    ctx.ui.announce(msg);
  }

  picker.add({
    id: TARGET,
    meshes: poi.meshes,
    center: poi.group.getWorldPosition(new THREE.Vector3()),
    label: () => t('ui.poi.look', { name: t('route.poi') }),
    setHighlight: poi.setHighlight,
    onInteract() {
      const fresh =
        config.discoveryIds.includes(TARGET) &&
        !store.getState().discoveries.includes(TARGET);
      ctx.focus.begin({
        id: 'route',
        cam,
        panel: {
          title: t('route.title'),
          quote: t(`story.${TARGET}.line`),
          instruction: `${t('route.instruction')} ${capOf(current())}`,
          steps: steps(),
          help: t('route.instruction'),
          onBack: () => ctx.focus.leave(),
        },
      });
      if (fresh && store.dispatch({ type: 'DISCOVER', id: TARGET }).ok) {
        ctx.audio.play('confirm');
      }
    },
  });
};
