/*
 * Pure model of the equip task: the six parts, which side and which socket
 * each one belongs to, what each needs before it can go on, and the checks a
 * drop or a tap on a mount goes through. The game state (`installed`) is the
 * only truth; the reducer still has the last word on INSTALL.
 */

export const EQUIP_PARTS = [
  'crash_bar',
  'support_left',
  'support_right',
  'bag_left',
  'bag_right',
  'rear_rack',
] as const;
export type PartId = (typeof EQUIP_PARTS)[number];

export type Side = 'left' | 'right' | 'front' | 'rear';
export type Kind = 'crash_bar' | 'support' | 'bag' | 'rack';

export interface PartDef {
  id: PartId;
  kind: Kind;
  side: Side;
  /** Accessory node in bike.glb. */
  node: string;
  /** Socket node the node hangs on. */
  socket: string;
  /** Symbolic fasteners to secure (1 or 2). */
  fasteners: 1 | 2;
  /** Part that must be installed first, or null. */
  needs: PartId | null;
  /** Which view works on it. */
  view: 'front' | 'left' | 'right' | 'rear';
}

export const PART_DEFS: Readonly<Record<PartId, PartDef>> = {
  crash_bar: {
    id: 'crash_bar',
    kind: 'crash_bar',
    side: 'front',
    node: 'crash_bar',
    socket: 'socket_crash_bar',
    fasteners: 2,
    needs: null,
    view: 'front',
  },
  support_left: {
    id: 'support_left',
    kind: 'support',
    side: 'left',
    node: 'support_l',
    socket: 'socket_support_l',
    fasteners: 2,
    needs: null,
    view: 'left',
  },
  support_right: {
    id: 'support_right',
    kind: 'support',
    side: 'right',
    node: 'support_r',
    socket: 'socket_support_r',
    fasteners: 2,
    needs: null,
    view: 'right',
  },
  bag_left: {
    id: 'bag_left',
    kind: 'bag',
    side: 'left',
    node: 'bag_l',
    socket: 'socket_bag_l',
    fasteners: 1,
    needs: 'support_left',
    view: 'left',
  },
  bag_right: {
    id: 'bag_right',
    kind: 'bag',
    side: 'right',
    node: 'bag_r',
    socket: 'socket_bag_r',
    fasteners: 1,
    needs: 'support_right',
    view: 'right',
  },
  rear_rack: {
    id: 'rear_rack',
    kind: 'rack',
    side: 'rear',
    node: 'rear_rack',
    socket: 'socket_rear_rack',
    fasteners: 2,
    needs: null,
    view: 'rear',
  },
};

export const isPart = (id: string): id is PartId =>
  (EQUIP_PARTS as readonly string[]).includes(id);

/** The mirrored twin of a left/right part, or null for the centre parts. */
export function mirrorOf(part: PartId): PartId | null {
  const d = PART_DEFS[part];
  if (d.side !== 'left' && d.side !== 'right') return null;
  const other = d.side === 'left' ? 'right' : 'left';
  return (
    EQUIP_PARTS.find(
      (p) => PART_DEFS[p].kind === d.kind && PART_DEFS[p].side === other,
    ) ?? null
  );
}

/** Parts not installed yet, in the fixed order. */
export function remaining(installed: readonly string[]): PartId[] {
  return EQUIP_PARTS.filter((p) => !installed.includes(p));
}

/** Parts that are not installed and whose requirement is met. */
export function available(installed: readonly string[]): PartId[] {
  return remaining(installed).filter((p) => {
    const need = PART_DEFS[p].needs;
    return need === null || installed.includes(need);
  });
}

/** The part the main button fits next, or null when all are on. */
export function nextAvailable(installed: readonly string[]): PartId | null {
  return available(installed)[0] ?? null;
}

export type AttachCheck =
  | { ok: true }
  | {
      ok: false;
      reason: 'duplicate' | 'wrong_side' | 'needs_support' | 'locked';
      /** The part to fit first (needs_support) or the part that belongs on that mount (wrong_side). */
      need?: PartId;
    };

/**
 * May `part` go on the mount that belongs to `target`? The mount of another
 * part of the same kind is the wrong side; a mount of a different kind is
 * simply the wrong place. Dryness is the reducer's gate, passed in as `dry`.
 */
export function checkAttach(
  installed: readonly string[],
  part: PartId,
  target: PartId,
  dry = true,
): AttachCheck {
  if (installed.includes(part)) return { ok: false, reason: 'duplicate' };
  if (!dry) return { ok: false, reason: 'locked' };
  if (target !== part) {
    return {
      ok: false,
      reason: 'wrong_side',
      need: PART_DEFS[target].kind === PART_DEFS[part].kind ? target : undefined,
    };
  }
  const need = PART_DEFS[part].needs;
  if (need && !installed.includes(need))
    return { ok: false, reason: 'needs_support', need };
  return { ok: true };
}

/** Mounts shown for a selected part: its own and the mirrored twin (the wrong side is real, so it is offered). */
export function mountsFor(part: PartId): PartId[] {
  const twin = mirrorOf(part);
  return twin ? [part, twin] : [part];
}

/** Parts still on the rack for the given state. */
export const onRack = remaining;

/** Number of parts installed. */
export const installedCount = (installed: readonly string[]): number =>
  EQUIP_PARTS.filter((p) => installed.includes(p)).length;
