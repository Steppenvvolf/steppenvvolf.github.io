/*
 * The memory shelf: nine bottles on the east shelf, each with a card. The shelf
 * is a point of interest like the others: focusing it frames the shelf, the
 * panel lists the nine bottles as buttons, a tap on a bottle or its button
 * opens the card (previous, next, Close, Escape). Installed after the story
 * feature, which registered a plain shelf line first: this takes that id over
 * and keeps the same discovery.
 */
import * as THREE from 'three';
import type { Feature } from './api.ts';
import { BOTTLE_IDS } from './bottles-model.ts';
import { createBottleProps } from './bottles-props.ts';
import { createBottleCard } from './bottles-ui.ts';
import { createTapPick } from './tap-pick.ts';

const TARGET = 'shelf';

export const bottlesFeature: Feature = (ctx) => {
  const { t, room, picker, panel } = ctx;
  // Click on a mouse, tap on a phone: the wording follows the input in use.
  const instructionKey = () =>
    panel.custom.closest('.cth')?.classList.contains('cth--touch')
      ? 'bottles.ui.instructionTouch'
      : 'bottles.ui.instruction';
  const poi = room.pois.get(TARGET);
  const cam = room.find(`cam_${TARGET}`);
  if (!poi || !cam) return;
  const props = createBottleProps(ctx);
  const title = t(`story.${TARGET}.title`);
  const line = t(`story.${TARGET}.line`);
  let buttons: HTMLButtonElement[] = [];

  const card = createBottleCard(ctx, (i, px) => props.labelCanvas(BOTTLE_IDS[i], px), {
    onShow(i) {
      buttons.forEach((b, k) => b.setAttribute('aria-current', String(k === i)));
    },
    onClose() {
      buttons.forEach((b) => b.removeAttribute('aria-current'));
    },
  });

  const buildList = () => {
    const ul = document.createElement('ul');
    ul.className = 'bt-list';
    ul.setAttribute('aria-label', t('bottles.ui.listLabel'));
    ul.setAttribute('data-bottles', 'list');
    buttons = BOTTLE_IDS.map((id, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cth-btn bt-chip';
      b.textContent = t(`bottles.${id}.name`);
      b.setAttribute('data-bottle', id);
      b.setAttribute('aria-haspopup', 'dialog');
      b.addEventListener('click', () => card.open(i));
      const li = document.createElement('li');
      li.append(b);
      ul.append(li);
      return b;
    });
    return ul;
  };

  const tap = createTapPick(
    ctx,
    () => props.proxies,
    (obj) => {
      const id = props.idOf(obj);
      if (id) {
        ctx.audio.play('tick');
        card.open(BOTTLE_IDS.indexOf(id));
      }
    },
  );

  // The pack feature (installed later) keeps one stand-in model per drink for the flask pour, hidden until a pour starts.
  // The real bottles are the ones on the shelf, so drop the stand-ins' pick targets on the first frame. Water stays.
  const off = ctx.onFrame(() => {
    off();
    for (const it of picker.list()) {
      if (!it.id.startsWith('flask_bottle_') || it.id === 'flask_bottle_water') continue;
      for (const m of it.meshes) if (m.parent) m.parent.visible = false;
      picker.remove(it.id);
    }
  });

  picker.remove(TARGET);
  picker.add({
    id: TARGET,
    // The bottles count as the shelf: aiming at one in the room offers the shelf.
    meshes: [...poi.meshes, ...props.proxies],
    center: poi.group.getWorldPosition(new THREE.Vector3()),
    label: () => t('ui.poi.look', { name: title }),
    setHighlight: poi.setHighlight,
    onInteract() {
      const fresh =
        ctx.config.discoveryIds.includes(TARGET) &&
        !ctx.store.getState().discoveries.includes(TARGET);
      ctx.focus.begin({
        id: TARGET,
        cam,
        gestures: tap,
        panel: {
          title,
          quote: line,
          instruction: t(instructionKey()),
          help: t('bottles.ui.help'),
          onBack: () => ctx.focus.leave(),
        },
        onLeave() {
          card.close();
          panel.custom.replaceChildren();
        },
      });
      if (!panel.isOpen()) return;
      const list = buildList();
      panel.custom.replaceChildren(list);
      buttons[0]?.focus({ preventScroll: true });
      if (fresh && ctx.store.dispatch({ type: 'DISCOVER', id: TARGET }).ok) {
        ctx.audio.play('confirm');
        ctx.ui.announce(`${t('ui.found', { name: title })}. ${line}`);
      } else {
        ctx.ui.announce(`${title}. ${t(instructionKey())}`);
      }
    },
  });
};
