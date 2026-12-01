/*
 * Silhouette icons for the tray chips of the air cleaner and spark plug
 * tasks. 48 x 48, drawn in currentColor; the dark accents use the ink colour
 * of the panel. The look alike parts differ in outline on purpose.
 */

interface Icon {
  icon: string;
}

const SPOKES = Array.from({ length: 14 }, (_, i) => {
  const a = (i / 14) * Math.PI * 2;
  const x1 = 24 + Math.cos(a) * 9;
  const y1 = 24 + Math.sin(a) * 9;
  const x2 = 24 + Math.cos(a) * 18;
  const y2 = 24 + Math.sin(a) * 18;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
}).join('');

const ELEMENT = `<circle cx="24" cy="24" r="20.5"/><path d="${SPOKES}" stroke="var(--c-ink-2)" stroke-width="1.6" fill="none"/><circle cx="24" cy="24" r="8" fill="var(--c-ink-2)"/><circle cx="24" cy="24" r="4.2"/>`;

export const AIR_ICONS: Record<'cover' | 'filter_new' | 'filter_old', Icon> = {
  cover: {
    icon: '<circle cx="24" cy="24" r="20.5"/><circle cx="24" cy="24" r="14" fill="none" stroke="var(--c-ink-2)" stroke-width="2"/><circle cx="24" cy="24" r="7" fill="none" stroke="var(--c-ink-2)" stroke-width="2"/><rect x="11" y="39" width="7" height="6" rx="1.5"/><rect x="30" y="39" width="7" height="6" rx="1.5"/>',
  },
  filter_new: {
    icon: `${ELEMENT}<path d="M24 1.5l3 5h-6z" fill="#b64230"/>`,
  },
  filter_old: {
    icon: `${ELEMENT}<circle cx="14" cy="15" r="5" fill="#16120e" opacity=".85"/><circle cx="31" cy="12" r="3.4" fill="#16120e" opacity=".8"/><circle cx="35" cy="30" r="6" fill="#16120e" opacity=".85"/><circle cx="17" cy="34" r="3.6" fill="#16120e" opacity=".8"/><circle cx="26" cy="38" r="2.6" fill="#16120e" opacity=".75"/><path d="M24 1.5l3 5h-6z" fill="#7a3a2e"/>`,
  },
};

/** A spark plug standing up: terminal, ceramic, hex, thread of `thread` units, electrode. */
const plug = (thread: number, soot: boolean) => {
  const hexY = 24;
  const tipY = hexY + 6 + thread;
  return `<rect x="21" y="2" width="6" height="5" rx="1"/><rect x="19" y="7" width="10" height="17" rx="3"/><path d="M18 ${hexY}h12l2 3-2 3H18l-2-3z"/><rect x="20" y="${hexY + 6}" width="8" height="${thread}"/><path d="M20 ${hexY + 8}h8M20 ${hexY + 11}h8M20 ${hexY + 14}h8" stroke="var(--c-ink-2)" stroke-width="1.2" fill="none"/><path d="M24 ${tipY}v3M24 ${tipY + 3}h4" stroke="${soot ? '#16120e' : 'currentColor'}" stroke-width="2" fill="none"/>${soot ? `<rect x="19" y="${tipY - 3}" width="10" height="5" rx="1.5" fill="#16120e"/><circle cx="29" cy="${tipY + 4}" r="2.4" fill="#16120e"/>` : ''}`;
};

export const PLUG_ICONS: Record<
  'socket_plug' | 'socket_wide' | 'plug_new' | 'plug_long' | 'plug_old',
  Icon
> = {
  // A deep, narrow socket with a long drive stem and a ratchet head.
  socket_plug: {
    icon: '<rect x="20" y="2" width="8" height="9" rx="1"/><rect x="16" y="11" width="16" height="3"/><path d="M15 14h18l-1 29a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2z"/><rect x="20" y="30" width="8" height="12" rx="3" fill="var(--c-ink-2)"/>',
  },
  // A short, wide socket: it looks like a tool, but it is the wrong one.
  socket_wide: {
    icon: '<rect x="20" y="6" width="8" height="8" rx="1"/><rect x="15" y="14" width="18" height="3"/><path d="M8 17h32l-2 22a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3z"/><circle cx="24" cy="31" r="8" fill="var(--c-ink-2)"/>',
  },
  plug_new: { icon: plug(8, false) },
  // Same plug, longer thread: the wrong reach.
  plug_long: { icon: plug(14, false) },
  plug_old: { icon: plug(8, true) },
};
