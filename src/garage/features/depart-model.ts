/*
 * Pure rules of the walk-around and the departure: what the checklist card
 * shows, the order of the ignition controls, when the bike may move, the
 * authored path out of the door and the curve the door curtain follows as it
 * rolls up. No three.js, no DOM, so node:test covers all of it.
 */
import type { GameConfig, RunState } from '../state/types.ts';

/* ---------- walk-around checklist ---------- */

export interface CheckItem {
  id: string;
  /** Dotted key into the copy. */
  titleKey: string;
  done: boolean;
}

export type CheckGroupId =
  'service' | 'wash' | 'dry' | 'equip' | 'pack' | 'strap' | 'helmet' | 'gloves';

export interface CheckGroup {
  id: CheckGroupId;
  /** Station of the station list where the missing work is done. */
  station: string;
  items: CheckItem[];
  done: number;
  total: number;
  ok: boolean;
}

export interface PreflightReport {
  groups: CheckGroup[];
  /** Every missing item, in card order. */
  missing: CheckItem[];
  /** Nothing is missing: the walk-around can be signed off. */
  ready: boolean;
  /** PREFLIGHT_CONFIRM has been committed. */
  signed: boolean;
}

const STATION: Record<CheckGroupId, string> = {
  service: 'bike',
  wash: 'wash',
  dry: 'wash',
  equip: 'bike',
  pack: 'packing',
  strap: 'packing',
  helmet: 'packing',
  gloves: 'packing',
};

const WORN_GROUPS: readonly CheckGroupId[] = ['helmet', 'gloves'];

function group(id: CheckGroupId, items: CheckItem[]): CheckGroup {
  const done = items.filter((i) => i.done).length;
  return {
    id,
    station: STATION[id],
    items,
    done,
    total: items.length,
    ok: done === items.length,
  };
}

/**
 * Everything the bike and the rider need before the engine may start, grouped
 * the way the card shows it. Worn gear and the rack strap get their own lines
 * because they are the ones people forget.
 */
export function preflightReport(s: RunState, cfg: GameConfig): PreflightReport {
  const objective = (id: string): CheckItem => ({
    id,
    titleKey: `objectives.${id}.title`,
    done: s.completed.includes(id),
  });
  const byPhase = (phase: string) =>
    cfg.objectives
      .filter((o) => o.required && o.phase === phase)
      .map((o) => objective(o.id));

  const required = cfg.inventory.items.filter((i) => i.required);
  const packed = required
    .filter((i) => i.allowedZoneType !== 'worn')
    .map<CheckItem>((i) => ({
      id: i.id,
      titleKey: `items.${i.id}`,
      done: Object.prototype.hasOwnProperty.call(s.packed, i.id),
    }));
  const worn = required.filter((i) => i.allowedZoneType === 'worn');

  const groups: CheckGroup[] = [
    group('service', byPhase('service')),
    group('wash', byPhase('wash')),
    group('dry', byPhase('dry')),
    group('equip', byPhase('equip')),
    group('pack', packed),
  ];
  if (cfg.inventory.rackSecureRequired)
    groups.push(
      group('strap', [
        {
          id: 'rack_secured',
          titleKey: 'pack.rack_secured',
          done: s.rackSecured,
        },
      ]),
    );
  worn.forEach((it, i) => {
    // Known worn gear gets its own line, anything a reskin adds joins the last one.
    const id = (WORN_GROUPS as readonly string[]).includes(it.id)
      ? (it.id as CheckGroupId)
      : (WORN_GROUPS[Math.min(i, WORN_GROUPS.length - 1)] as CheckGroupId);
    const item: CheckItem = {
      id: it.id,
      titleKey: `items.${it.id}`,
      done: s.worn.includes(it.id),
    };
    const hit = groups.find((g) => g.id === id);
    if (hit) {
      hit.items.push(item);
      hit.total++;
      if (item.done) hit.done++;
      hit.ok = hit.done === hit.total;
    } else groups.push(group(id, [item]));
  });

  const missing = groups.flatMap((g) => g.items.filter((i) => !i.done));
  // The reducer is the judge: every required objective before the walk-around must be complete.
  let graphReady = s.entered;
  for (const o of cfg.objectives) {
    if (o.id === 'preflight') break;
    if (o.required && !s.completed.includes(o.id)) graphReady = false;
  }
  return {
    groups,
    missing,
    ready: missing.length === 0 && graphReady,
    signed: s.completed.includes('preflight'),
  };
}

/* ---------- the seated sequence ---------- */

/** Beats of the finale, in order. Runtime only: nothing here is saved. */
export const BEATS = [
  'walk',
  'mount',
  'key',
  'run',
  'start',
  'door',
  'opening',
  'ready',
  'ride',
  'done',
] as const;
export type Beat = (typeof BEATS)[number];

/** The control the player works at a beat, or null while the game is playing a clip. */
export type Control =
  'sign' | 'mount' | 'key' | 'run' | 'start' | 'door' | 'go';

export function controlFor(
  beat: Beat,
  report: PreflightReport,
): Control | null {
  switch (beat) {
    case 'walk':
      return !report.ready ? null : report.signed ? 'mount' : 'sign';
    case 'key':
      return 'key';
    case 'run':
      return 'run';
    case 'start':
      return 'start';
    case 'door':
      return 'door';
    case 'ready':
      return 'go';
    default:
      return null;
  }
}

/** Beat that follows a finished control. */
export function afterControl(c: Control): Beat {
  switch (c) {
    case 'sign':
      return 'walk';
    case 'mount':
      return 'mount';
    case 'key':
      return 'run';
    case 'run':
      return 'start';
    case 'start':
      return 'door';
    case 'door':
      return 'opening';
    case 'go':
      return 'ride';
  }
}

export interface DoorState {
  /** 0 closed .. 1 fully open. */
  open: number;
  /** The latch has dropped: the opening is clear. */
  latched: boolean;
}

/** The bike moves only once the door is fully open and latched. */
export function doorClear(d: DoorState): boolean {
  return d.open >= 1 && d.latched;
}

export function canRide(beat: Beat, d: DoorState, engineOn: boolean): boolean {
  return beat === 'ready' && engineOn && doorClear(d);
}

/* ---------- ride path ---------- */

export const RIDE = {
  /** Metres travelled along the path during the cinematic. */
  length: 15.5,
  /** Straight run before the path bends to the right, metres. */
  straight: 8.2,
  /** Radius of the bend. */
  radius: 46,
  /** Seconds, start of the roll to the last frame of travel. */
  seconds: 5.4,
  /** Door plane, world Z. The bike starts at Z 0 and rides north (-Z). */
  doorZ: -4.5,
  /** Axle offsets from the bike origin along the path, metres ahead (+) or behind (-). */
  frontAxle: 0.85,
  rearAxle: -0.85,
} as const;

export interface RidePose {
  x: number;
  z: number;
  /** Heading, radians about Y. Negative turns right. */
  yaw: number;
  /** Signed curvature, 1/m. Positive bends right. */
  curvature: number;
}

/** Pose of the bike origin after `s` metres along the authored path. */
export function ridePose(s: number): RidePose {
  const d = Math.max(0, s);
  if (d <= RIDE.straight) return { x: 0, z: -d, yaw: 0, curvature: 0 };
  const a = (d - RIDE.straight) / RIDE.radius;
  return {
    x: RIDE.radius * (1 - Math.cos(a)),
    z: -(RIDE.straight + RIDE.radius * Math.sin(a)),
    yaw: -a,
    curvature: 1 / RIDE.radius,
  };
}

/** Distance along the path at progress 0..1 of the roll: a slow release, then drive. */
export function rideDistance(p: number): number {
  const t = Math.min(1, Math.max(0, p));
  // Blend of a cubic and a square: gentle off the line, strong by the door.
  return RIDE.length * (0.35 * t * t * t + 0.65 * t * t);
}

/** Speed in m/s at progress `p` of the roll. */
export function rideSpeed(p: number): number {
  const t = Math.min(1, Math.max(0, p));
  return (RIDE.length * (1.05 * t * t + 1.3 * t)) / RIDE.seconds;
}

/** Distance at which an axle crosses the door track. */
export function axleCrossing(axle: number): number {
  return -RIDE.doorZ - axle;
}

/** Lean in radians for a speed and curvature (flat turn, small angles), clamped. */
export function leanFor(speed: number, curvature: number, max = 0.16): number {
  const a = Math.atan((speed * speed * curvature) / 9.81);
  return Math.max(-max, Math.min(max, a));
}

/* ---------- door curtain ---------- */

export interface CurtainShape {
  /** Height above the floor where the curtain leaves the guides and meets the drum. */
  top: number;
  /** Radius of the bare drum. */
  drum: number;
  /** Radius gained per turn (the thickness of one wrap). */
  wrap: number;
  /** +1 rolls toward the room (+Z), -1 away from it. */
  side: 1 | -1;
}

export interface CurtainPoint {
  /** Height above the floor. */
  y: number;
  /** Offset from the curtain plane along Z. */
  z: number;
  /** Angle already wound around the drum, radians (0 while still hanging). */
  wound: number;
}

/**
 * Where a point of the curtain sits once the door has risen by `raise`.
 * `height` is the point's height above the floor with the door shut. Below the
 * drum the curtain hangs straight. Above it, it winds onto a spiral whose
 * radius grows by one wrap per turn, so slats stack instead of sharing a path.
 */
export function curtainPoint(
  height: number,
  raise: number,
  c: CurtainShape,
): CurtainPoint {
  const u = height + Math.max(0, raise);
  if (u <= c.top) return { y: u, z: 0, wound: 0 };
  const arc = u - c.top;
  const k = c.wrap / (2 * Math.PI);
  // Arc length of r = drum + k * phi from 0 to phi, solved for phi.
  const phi =
    k > 1e-9
      ? (Math.sqrt(c.drum * c.drum + 2 * k * arc) - c.drum) / k
      : arc / c.drum;
  const r = c.drum + k * phi;
  return {
    y: c.top + r * Math.sin(phi),
    z: c.side * (c.drum - r * Math.cos(phi)),
    wound: phi,
  };
}

/** Height of the bottom edge of the curtain for an open fraction 0..1. */
export function doorGap(open: number, travel: number): number {
  return Math.min(1, Math.max(0, open)) * travel;
}

/** Length of the sunlit floor behind the door for a gap and a sun elevation (radians). */
export function wedgeLength(gap: number, elevation: number): number {
  return gap / Math.tan(elevation);
}

/* ---------- engine ---------- */

/** Firing offsets of the two cylinders inside one 720 degree cycle (uneven V-twin beat). */
export const FIRING = [0, 315 / 720] as const;

/** Exhaust pulses per second at an engine speed. */
export function pulseRate(rpm: number): number {
  return (Math.max(0, rpm) / 60 / 2) * FIRING.length;
}

/** Seconds of one full cycle (two crank turns). */
export function cycleSeconds(rpm: number): number {
  return 120 / Math.max(1, rpm);
}
