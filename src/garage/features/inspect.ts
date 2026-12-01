/*
 * The service log on the mechanical bench: the first real interaction. Reading
 * it commits the inspect objective, which reveals the service tasks in the
 * notebook and marks three areas on the bike for a moment.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';

const TARGET = 'service_log';

export const inspectFeature: Feature = (ctx) => {
  const { t, room, picker, panel } = ctx;
  const poi = room.pois.get(TARGET);
  const cam = room.find(`cam_${TARGET}`);
  if (!poi || !cam) return;
  const name = t('poi.service_log');
  const isRead = () => ctx.store.getState().completed.includes('inspect');

  const steps = () => [
    {
      id: 'read',
      label: t('ui.focus.log.read'),
      primary: true,
      disabled: isRead(),
      onSelect: read,
    },
  ];

  function read() {
    const r = ctx.dispatch({ type: 'INSPECT', target: TARGET });
    if (!r.ok) return;
    ctx.audio.play('page');
    const msg = t('ui.focus.log.done');
    panel.update({ instruction: msg, steps: steps() });
    ctx.ui.announce(msg);
    ctx.flashRegions(['engine', 'final_drive', 'running_gear'], 9);
  }

  picker.add({
    id: TARGET,
    meshes: poi.meshes,
    center: poi.group.getWorldPosition(new THREE.Vector3()),
    label: () => t('ui.poi.inspect', { name }),
    setHighlight: poi.setHighlight,
    onInteract() {
      ctx.focus.begin({
        id: TARGET,
        cam,
        panel: {
          title: t('ui.focus.log.title'),
          instruction: t(
            isRead() ? 'ui.focus.log.already' : 'ui.focus.log.instruction',
          ),
          steps: steps(),
          help: t('ui.focus.log.help'),
          onBack: () => ctx.focus.leave(),
        },
        onLeave() {
          // The marked areas are behind the player while reading: show them again on the way out.
          if (isRead())
            ctx.flashRegions(['engine', 'final_drive', 'running_gear'], 5);
        },
      });
    },
  });
};
