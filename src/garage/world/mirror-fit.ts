/*
 * Fit round mirror discs to the glass patches of the bike's mirror head mesh. Pure math, no three.js,
 * so the export can change (new vertex counts, moved heads) and the discs follow the geometry.
 * Everything is in the mesh's local space.
 */

export interface MirrorDisc {
  centre: [number, number, number];
  /** Unit normal, the side the glass faces. */
  normal: [number, number, number];
  radius: number;
}

/**
 * `index` triples in [start, start + count) are the glass triangles. Triangles that share a vertex
 * form one patch (one mirror). Returns the largest `max` patches, biggest first, each fitted as a disc:
 * area weighted centre and normal, radius = the farthest vertex in the glass plane.
 */
export function fitMirrorDiscs(
  position: ArrayLike<number>,
  index: ArrayLike<number>,
  start = 0,
  count = index.length - start,
  max = 2,
): MirrorDisc[] {
  const parent = new Map<number, number>();
  const find = (a: number): number => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r) as number;
    parent.set(a, r);
    return r;
  };
  const tris: [number, number, number][] = [];
  for (let t = start; t + 2 < start + count; t += 3) {
    const tri: [number, number, number] = [index[t], index[t + 1], index[t + 2]];
    tris.push(tri);
    for (const v of tri) if (!parent.has(v)) parent.set(v, v);
    parent.set(find(tri[1]), find(tri[0]));
    parent.set(find(tri[2]), find(tri[0]));
  }
  const patches = new Map<number, [number, number, number][]>();
  for (const tri of tris) {
    const k = find(tri[0]);
    const list = patches.get(k);
    if (list) list.push(tri);
    else patches.set(k, [tri]);
  }
  const P = (i: number): [number, number, number] => [
    position[i * 3],
    position[i * 3 + 1],
    position[i * 3 + 2],
  ];
  const out: (MirrorDisc & { area: number })[] = [];
  for (const list of patches.values()) {
    let area = 0;
    const c = [0, 0, 0];
    const n = [0, 0, 0];
    for (const [a, b, d] of list) {
      const pa = P(a);
      const pb = P(b);
      const pd = P(d);
      const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      const e2 = [pd[0] - pa[0], pd[1] - pa[1], pd[2] - pa[2]];
      const cr = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const w = Math.hypot(cr[0], cr[1], cr[2]) / 2;
      if (w < 1e-14) continue;
      area += w;
      for (let k = 0; k < 3; k++) {
        c[k] += ((pa[k] + pb[k] + pd[k]) / 3) * w;
        n[k] += cr[k] / 2;
      }
    }
    const nl = Math.hypot(n[0], n[1], n[2]);
    if (area <= 0 || nl < 1e-14) continue;
    const centre: [number, number, number] = [c[0] / area, c[1] / area, c[2] / area];
    const normal: [number, number, number] = [n[0] / nl, n[1] / nl, n[2] / nl];
    let radius = 0;
    for (const tri of list)
      for (const v of tri) {
        const p = P(v);
        const d = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
        const along = d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2];
        radius = Math.max(
          radius,
          Math.hypot(
            d[0] - along * normal[0],
            d[1] - along * normal[1],
            d[2] - along * normal[2],
          ),
        );
      }
    out.push({ centre, normal, radius, area });
  }
  out.sort((a, b) => b.area - a.area);
  return out.slice(0, max).map(({ centre, normal, radius }) => ({ centre, normal, radius }));
}
