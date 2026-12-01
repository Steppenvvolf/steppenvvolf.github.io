/*
 * Story objects: each shows its one sentence and records a discovery. They
 * never gate progress. The stereo also toggles a placeholder music state.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { POIS } from '../world/layout.ts';

export const storyFeature: Feature = (ctx) => {
  const { t, room, picker, panel } = ctx;

  for (const def of POIS) {
    if (def.kind !== 'story') continue;
    const poi = room.pois.get(def.id);
    const cam = room.find(`cam_${def.id}`);
    if (!poi || !cam) continue;
    const title = t(`story.${def.id}.title`);
    const line = t(`story.${def.id}.line`);
    const isStereo = def.id === 'stereo';

    const steps = () =>
      isStereo
        ? [
            {
              id: 'music',
              label: t(
                ctx.audio.musicOn()
                  ? 'ui.focus.stereo.stop'
                  : 'ui.focus.stereo.play',
              ),
              pressed: ctx.audio.musicOn(),
              onSelect() {
                const on = !ctx.audio.musicOn();
                ctx.audio.setMusic(on);
                room.setStereoPlaying(on);
                ctx.audio.play('tick');
                const msg = t(
                  on ? 'ui.focus.stereo.playing' : 'ui.focus.stereo.stopped',
                );
                panel.update({ instruction: msg, steps: steps() });
                ctx.ui.announce(msg);
              },
            },
          ]
        : [];

    picker.add({
      id: def.id,
      meshes: poi.meshes,
      center: poi.group.getWorldPosition(new THREE.Vector3()),
      label: () => t('ui.poi.look', { name: title }),
      setHighlight: poi.setHighlight,
      onInteract() {
        const fresh =
          ctx.config.discoveryIds.includes(def.id) &&
          !ctx.store.getState().discoveries.includes(def.id);
        ctx.focus.begin({
          id: def.id,
          cam,
          panel: {
            title,
            quote: line,
            instruction: '',
            steps: steps(),
            help: t('ui.focus.story.help'),
            onBack: () => ctx.focus.leave(),
          },
        });
        if (fresh && ctx.store.dispatch({ type: 'DISCOVER', id: def.id }).ok) {
          ctx.audio.play('confirm');
          ctx.ui.announce(`${t('ui.found', { name: title })}. ${line}`);
        } else {
          ctx.ui.announce(`${title}. ${line}`);
        }
      },
    });
  }
};
