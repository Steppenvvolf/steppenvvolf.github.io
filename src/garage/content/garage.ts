import type { GameConfig } from '../state/types.ts';

// Typed copy of the design contract (game-design.json) plus step groups, zone info and discovery ids.
export const gameConfig: GameConfig = {
  schemaVersion: 1,
  brandId: 'stefan-malinovic',
  title: 'Chase the Horizon',
  locale: 'en',
  phases: [
    'entry',
    'service',
    'wash',
    'dry',
    'equip',
    'pack',
    'preflight',
    'depart',
    'complete',
  ],
  objectives: [
    {
      id: 'inspect',
      requires: [],
      phase: 'service',
      required: true,
    },
    {
      id: 'oil_filter',
      requires: ['inspect'],
      phase: 'service',
      required: true,
    },
    {
      id: 'air_cleaner',
      requires: ['inspect'],
      phase: 'service',
      required: true,
    },
    {
      id: 'spark_plugs',
      requires: ['inspect'],
      phase: 'service',
      required: true,
    },
    {
      id: 'final_drive',
      requires: ['inspect'],
      phase: 'service',
      required: true,
    },
    {
      id: 'safety',
      requires: ['inspect'],
      phase: 'service',
      required: true,
    },
    {
      id: 'wash',
      requires: [
        'oil_filter',
        'air_cleaner',
        'spark_plugs',
        'final_drive',
        'safety',
      ],
      phase: 'wash',
      required: true,
    },
    {
      id: 'dry',
      requires: ['wash'],
      phase: 'dry',
      required: true,
    },
    {
      id: 'crash_bar',
      requires: ['dry'],
      phase: 'equip',
      required: true,
    },
    {
      id: 'support_left',
      requires: ['dry'],
      phase: 'equip',
      required: true,
    },
    {
      id: 'support_right',
      requires: ['dry'],
      phase: 'equip',
      required: true,
    },
    {
      id: 'bag_left',
      requires: ['support_left'],
      phase: 'equip',
      required: true,
    },
    {
      id: 'bag_right',
      requires: ['support_right'],
      phase: 'equip',
      required: true,
    },
    {
      id: 'rear_rack',
      requires: ['dry'],
      phase: 'equip',
      required: true,
    },
    {
      id: 'pack',
      requires: ['crash_bar', 'bag_left', 'bag_right', 'rear_rack'],
      phase: 'pack',
      required: true,
    },
    {
      id: 'preflight',
      requires: ['pack'],
      phase: 'preflight',
      required: true,
    },
    {
      id: 'depart',
      requires: ['preflight'],
      phase: 'depart',
      required: true,
    },
  ],
  serviceSteps: {
    oil_filter: [
      'pan_placed',
      'drained',
      'old_filter_removed',
      'new_filter_seated',
      'fastener_closed',
      'refilled',
      'cap_closed',
      'pan_returned',
    ],
    air_cleaner: ['cover_open', 'old_removed', 'new_seated', 'cover_closed'],
    spark_plugs: [
      'left_removed',
      'left_replaced',
      'left_lead_connected',
      'right_removed',
      'right_replaced',
      'right_lead_connected',
    ],
    final_drive: ['inspected', 'indicator_resolved', 'closed'],
    safety: ['tires', 'brakes', 'lights', 'mirrors', 'controls'],
  },
  wash: {
    zones: [
      'front_fender',
      'rear_fender',
      'tank',
      'left_body',
      'right_body',
      'exterior_trim',
    ],
    threshold: 0.85,
    gridResolution: 32,
    sampleHz: 24,
    protectedTags: [
      'electrical',
      'intake',
      'exhaust',
      'bearings',
      'seals',
      'brakes',
    ],
    clothAlternative: true,
  },
  dry: {
    activeSeconds: 12,
    pauseWhenHidden: true,
  },
  inventory: {
    zones: {
      left: {
        width: 4,
        height: 3,
      },
      right: {
        width: 4,
        height: 3,
      },
      rack: {
        width: 4,
        height: 2,
      },
    },
    items: [
      {
        id: 'helmet',
        width: 1,
        height: 1,
        allowedZoneType: 'worn',
        required: true,
        rotatable: false,
      },
      {
        id: 'gloves',
        width: 1,
        height: 1,
        allowedZoneType: 'worn',
        required: true,
        rotatable: false,
      },
      {
        id: 'water',
        width: 1,
        height: 2,
        allowedZoneType: 'bag',
        required: true,
        rotatable: true,
      },
      {
        id: 'first_aid',
        width: 2,
        height: 1,
        allowedZoneType: 'bag',
        required: true,
        rotatable: true,
      },
      {
        id: 'tool_roll',
        width: 2,
        height: 1,
        allowedZoneType: 'bag',
        required: true,
        rotatable: true,
      },
      {
        id: 'map_journal',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: true,
        rotatable: true,
      },
      {
        id: 'food',
        width: 2,
        height: 1,
        allowedZoneType: 'bag',
        required: true,
        rotatable: true,
      },
      {
        id: 'rain_layer',
        width: 2,
        height: 2,
        allowedZoneType: 'bag',
        required: true,
        rotatable: true,
      },
      {
        id: 'bedroll',
        width: 3,
        height: 2,
        allowedZoneType: 'rack',
        required: true,
        rotatable: true,
      },
      {
        id: 'flashlight',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'compass',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'multitool',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'camp_pot',
        width: 2,
        height: 2,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'flask',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'extra_water',
        width: 1,
        height: 2,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'coffee',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'book',
        width: 1,
        height: 2,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
      {
        id: 'patch',
        width: 1,
        height: 1,
        allowedZoneType: 'bag',
        required: false,
        rotatable: true,
      },
    ],
    rackSecureRequired: true,
    zoneInfo: {
      left: {
        type: 'bag',
        requires: 'bag_left',
      },
      right: {
        type: 'bag',
        requires: 'bag_right',
      },
      rack: {
        type: 'rack',
        requires: 'rear_rack',
      },
    },
  },
  routeOptions: ['open-road', 'mountains', 'forest'],
  defaultRoute: 'open-road',
  hintSeconds: [12, 25, 45],
  controls: {
    move: [
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
    ],
    interact: 'KeyE',
    back: 'KeyQ',
    rotate: 'KeyR',
    notebook: 'KeyN',
    pause: 'KeyP',
    escape: 'Escape',
  },
  movement: {
    speedMps: 2,
    cameraHeightM: 1.65,
    reachM: 2.5,
  },
  qualityTargets: {
    desktopFps: 60,
    mobileFps: 30,
    desktopDrawCalls: 120,
    mobileDrawCalls: 80,
  },
  music: {
    provider: 'licensed-local',
    spotifyInGame: false,
  },
  ending: '…CHASE THE HORIZON!',
  stepGroups: {
    oil_filter: [
      [
        'pan_placed',
        'drained',
        'old_filter_removed',
        'new_filter_seated',
        'fastener_closed',
        'refilled',
        'cap_closed',
        'pan_returned',
      ],
    ],
    air_cleaner: [['cover_open', 'old_removed', 'new_seated', 'cover_closed']],
    spark_plugs: [
      ['left_removed', 'left_replaced', 'left_lead_connected'],
      ['right_removed', 'right_replaced', 'right_lead_connected'],
    ],
    final_drive: [['inspected', 'indicator_resolved', 'closed']],
    safety: [['tires'], ['brakes'], ['lights'], ['mirrors'], ['controls']],
  },
  discoveryIds: [
    'design_desk',
    'family_drawing',
    'notebook',
    'map',
    'stereo',
    'shelf',
  ],
};

/**
 * English copy, keyed by id. Message keys elsewhere in the game are dotted paths into `strings.<locale>`,
 * for example `lock.oil_filter` or `objectives.wash.title`. Add `strings.sr` later with the same shape.
 */
export const strings = {
  en: {
    captions: {
      intro: 'Every journey starts somewhere.',
      objective: 'Find out what the bike needs.',
      end: '…CHASE THE HORIZON!',
    },

    phases: {
      entry: 'Arrival',
      service: 'Service',
      wash: 'Wash',
      dry: 'Dry',
      equip: 'Fit the gear',
      pack: 'Pack',
      preflight: 'Walk-around',
      depart: 'Depart',
      complete: 'Done',
    },

    objectives: {
      inspect: {
        title: 'Check the service log',
        instruction: 'Open the service log on the bench.',
      },
      oil_filter: {
        title: 'Oil and filter',
        instruction: 'Go to the bike. The oil and filter are on the engine.',
      },
      air_cleaner: {
        title: 'Air cleaner',
        instruction: 'Swap the air cleaner element.',
      },
      spark_plugs: {
        title: 'Spark plugs',
        instruction: 'Do the left side, then the right side.',
      },
      final_drive: {
        title: 'Final drive',
        instruction: 'Check the rear drive housing.',
      },
      safety: {
        title: 'Safety check',
        instruction: 'Look over each safety point, in any order.',
      },
      wash: {
        title: 'Wash the bike',
        instruction: 'Rinse every part of the bike.',
      },
      dry: {
        title: 'Let it dry',
        instruction: 'Switch on the red lamp and give it a moment.',
      },
      crash_bar: {
        title: 'Crash bar',
        instruction: 'Fit the crash bar to the frame.',
      },
      support_left: {
        title: 'Left bag support',
        instruction: 'Fit the support on the left side.',
      },
      support_right: {
        title: 'Right bag support',
        instruction: 'Fit the support on the right side.',
      },
      bag_left: {
        title: 'Left bag',
        instruction: 'Hang the bag on the left support.',
      },
      bag_right: {
        title: 'Right bag',
        instruction: 'Hang the bag on the right support.',
      },
      rear_rack: {
        title: 'Rear rack',
        instruction: 'Fit the rack at the back.',
      },
      pack: {
        title: 'Pack for the ride',
        instruction: 'Fill the bags and the rack, then wear your gear.',
      },
      preflight: {
        title: 'Final walk-around',
        instruction: 'Look the bike over once more.',
      },
      depart: {
        title: 'Ride out',
        instruction: 'Open the door and go.',
      },
    },

    steps: {
      oil_filter: {
        pan_placed: 'Put the pan under the bike.',
        drained: 'Let the old oil drain.',
        old_filter_removed: 'Take off the old filter.',
        new_filter_seated: 'Fit the new filter.',
        fastener_closed: 'Close the drain fastener.',
        refilled: 'Add fresh oil.',
        cap_closed: 'Close the filler cap.',
        pan_returned: 'Return the pan to the bench.',
      },
      air_cleaner: {
        cover_open: 'Open the air cleaner cover.',
        old_removed: 'Take out the old element.',
        new_seated: 'Fit the clean element.',
        cover_closed: 'Close the cover.',
      },
      spark_plugs: {
        left_removed: 'Take out the left plug.',
        left_replaced: 'Fit the new left plug.',
        left_lead_connected: 'Reconnect the left lead.',
        right_removed: 'Take out the right plug.',
        right_replaced: 'Fit the new right plug.',
        right_lead_connected: 'Reconnect the right lead.',
      },
      final_drive: {
        inspected: 'Look over the rear drive housing.',
        indicator_resolved: 'Clear the indicator.',
        closed: 'Close the inspection panel.',
      },
      safety: {
        tires: 'Check the tires.',
        brakes: 'Check the brake indicators.',
        lights: 'Check the lights.',
        mirrors: 'Check the mirrors.',
        controls: 'Check the controls.',
      },
    },

    wash: {
      zones: {
        front_fender: 'Front fender',
        rear_fender: 'Rear fender',
        tank: 'Tank',
        left_body: 'Left side',
        right_body: 'Right side',
        exterior_trim: 'Trim',
      },
      useCloth: 'Use a cloth here.',
      take: 'Take the spray gun',
      again: 'Spray the bike again',
      title: 'Wash the bike',
      instruction:
        'Aim and hold to spray. Side: {side}. Delicate parts need a cloth.',
      instructionAgain:
        'The bike is already clean. Spray for fun, nothing changes. Side: {side}.',
      help: 'Aim with the mouse, a drag on the view or the arrow keys. Hold the mouse button, the Spray button or Space to spray. Comma and period change side. Or tap Clean on a zone.',
      spray: 'Spray',
      prev: 'Previous side',
      next: 'Next side',
      hangUp: 'Hang up the gun',
      clean: 'Clean {name}',
      sides: {
        front: 'front',
        right: 'right',
        rear: 'rear',
        left: 'left',
      },
      sideNow: 'Now looking at the {side} of the bike.',
      started: 'Spray gun in hand. Looking at the {side} of the bike.',
      zoneClean: '{name} is clean.',
      allClean: 'The bike is clean. The spray gun is back on its hook.',
      pop: 'SHHH',
      alreadyDry: 'The bike is drying. No more washing.',
    },

    items: {
      helmet: 'Helmet',
      gloves: 'Gloves',
      water: 'Water',
      first_aid: 'First aid kit',
      tool_roll: 'Tool roll',
      map_journal: 'Map and journal',
      food: 'Food',
      rain_layer: 'Rain layer',
      bedroll: 'Bedroll',
      flashlight: 'Flashlight',
      compass: 'Compass',
      multitool: 'Multitool',
      camp_pot: 'Camp pot',
      flask: 'Flask',
      extra_water: 'Extra water',
      coffee: 'Coffee',
      book: 'Book',
      patch: 'Road patch',
    },

    pack: {
      rack_secured: 'Rack secured',
    },

    routes: {
      'open-road': {
        title: 'Open road',
        caption: 'Long and straight, with the sky wide open.',
      },
      mountains: { title: 'Mountains', caption: 'Cold air and a long climb.' },
      forest: { title: 'Forest', caption: 'Green light through the trees.' },
    },

    lock: {
      not_entered: 'Step inside the garage first.',
      inspect: 'Check the service log first.',
      oil_filter: 'Finish the service first.',
      air_cleaner: 'Finish the service first.',
      spark_plugs: 'Finish the service first.',
      final_drive: 'Finish the service first.',
      safety: 'Finish the service first.',
      wash: 'Wash the bike first.',
      dry: 'Let the bike dry first.',
      crash_bar: 'Finish fitting the gear first.',
      support_left: 'Fit the left support first.',
      support_right: 'Fit the right support first.',
      bag_left: 'Fit the left bag first.',
      bag_right: 'Fit the right bag first.',
      rear_rack: 'Fit the rear rack first.',
      pack: 'Pack your gear first.',
      preflight: 'Do the final walk-around first.',
      depart: 'Not yet.',
      after_preflight: 'The bike is ready. No more changes.',
      done: 'That one is already done.',
    },

    reject: {
      unknown_id: 'That does not belong here.',
      locked: 'Not yet.',
      wrong_order: 'Try the matching part.',
      duplicate: 'Already done.',
      invalid_payload: 'That did not work. Try again.',
      finale_committed: 'The ride has started.',
      unknown_event: 'That did not work. Try again.',
      invalid_bits: 'That did not work. Try again.',
      not_packed: 'That is not packed.',
      rack: { empty: 'Put the bedroll on the rack first.' },
      pack: {
        zone: 'That does not go there.',
        worn: 'That one is worn, not packed.',
        rotation: 'That one does not turn.',
        bounds: 'That does not fit there.',
        occupied: 'Something is already there.',
        locked_zone: 'Fit that bag first.',
        nofit: 'Nothing more fits.',
      },
    },

    hints: {
      inspect: [
        'Something on the bench catches the light.',
        'The service log sits on the mechanical bench.',
        'Open the service log on the bench.',
      ],
      oil_filter: [
        'Look at the left side of the engine. Something there glows.',
        'Take it one step at a time. The glowing part is the next one.',
        'Use the main button in the panel, or turn on Assisted mode in Settings.',
      ],
      air_cleaner: [
        'There is a cover that does not sit quite flat.',
        'The air cleaner cover is on the side of the bike.',
        'Follow the highlighted step in the list. Assist can do it for you.',
      ],
      spark_plugs: [
        'Two small leads, one on each side.',
        'Each side is its own job. Finish one at a time.',
        'Follow the highlighted step in the list. Assist can do it for you.',
      ],
      final_drive: [
        'Have a look at the back of the bike.',
        'The housing at the rear wheel needs a look.',
        'Follow the highlighted step in the list. Assist can do it for you.',
      ],
      safety: [
        'Walk once around the bike.',
        'Tires, brakes, lights, mirrors, controls. Any order works.',
        'Pick any point in the list. Assist can do it for you.',
      ],
      wash: [
        'The hose is hanging on the wall.',
        'Every part of the bike needs a rinse. Keep the hose away from delicate bits.',
        'Tap a part in the list to clean it, or use the cloth.',
      ],
      dry: [
        'There is a switch on the wall by the hose.',
        'Flip the wall switch, then wait or keep busy.',
        'Switch on the lamp, or choose Finish drying.',
      ],
      crash_bar: [
        'A bar is leaning on the rack.',
        'Pick the crash bar from the rack and take it to the bike.',
        'Choose the crash bar in the list. Assist can fit it.',
      ],
      support_left: [
        'The left side of the bike looks bare.',
        'Pick the left support from the rack.',
        'Choose the left support in the list. Assist can fit it.',
      ],
      support_right: [
        'The right side of the bike looks bare.',
        'Pick the right support from the rack.',
        'Choose the right support in the list. Assist can fit it.',
      ],
      bag_left: [
        'A leather bag waits on the left.',
        'The left bag goes on the left support.',
        'Choose the left bag in the list. Assist can fit it.',
      ],
      bag_right: [
        'A leather bag waits on the right.',
        'The right bag goes on the right support.',
        'Choose the right bag in the list. Assist can fit it.',
      ],
      rear_rack: [
        'The back of the bike has room.',
        'The rear rack goes on at the back.',
        'Choose the rear rack in the list. Assist can fit it.',
      ],
      pack: [
        'Gear is lined up on the packing bench.',
        'Bags first, bedroll on the rack. Put on the helmet and gloves.',
        'Use Auto-fit to place everything you need.',
      ],
      preflight: [
        'One last look.',
        'Open the checklist. Everything should be ticked.',
        'Confirm the walk-around when the list is complete.',
      ],
      depart: [
        'The door is waiting.',
        'Climb on and get ready.',
        'Confirm to ride out.',
      ],
    },

    oil: {
      poi: 'Service the oil and filter',
      title: 'Oil and filter',
      tray: 'Tool tray',
      gauge: 'Oil level',
      gaugeBand: 'Fill to the band',
      gaugeValue: 'Oil level {pct} percent',
      stepCount: 'Step {n} of {total}',
      match: 'Match the shape of the old filter',
      hold: 'Hold to pour',
      help: 'Work through the steps in order. Drag a part from the tray to the glowing spot, circle a part to turn it, or hold to pour. Every step also works with the buttons below: use the main button, or pick a part in the tray.',
      part: {
        pan: 'Pan',
        ratchet: 'Ratchet',
        filter_new: 'Round filter',
        filter_box: 'Box filter',
        filter_slim: 'Slim filter',
        filter_old: 'Old filter',
        bottle_oil: 'Engine oil',
        bottle_gear: 'Gear oil',
      },
      partLong: {
        pan: 'Drain pan',
        ratchet: 'Ratchet',
        filter_new: 'Oil filter, round canister',
        filter_box: 'Filter, square box',
        filter_slim: 'Filter, slim tube',
        filter_old: 'The old filter, for comparing the shape',
        bottle_oil: 'Engine oil bottle',
        bottle_gear: 'Gear oil bottle, for the final drive later',
      },
      stepDo: {
        pan_placed: 'Place the pan',
        drained: 'Drain the oil',
        old_filter_removed: 'Remove the old filter',
        new_filter_seated: 'Fit the new filter',
        fastener_closed: 'Close the drain',
        refilled: 'Pour the fresh oil',
        cap_closed: 'Close the cap',
        pan_returned: 'Return the pan',
      },
      gestureDo: {
        place_pan: 'Place the pan',
        turn_drain_open: 'Open the drain fastener',
        unscrew_old: 'Unscrew the old filter',
        lift_old: 'Lift the old filter out',
        place_new: 'Place the new filter',
        turn_new: 'Turn the filter to seat it',
        turn_drain_close: 'Close the drain fastener',
        open_cap: 'Open the filler cap',
        place_bottle: 'Hold the oil over the filler',
        pour: 'Pour',
        turn_cap_close: 'Close the filler cap',
        return_pan: 'Return the pan',
      },
      how: {
        place_pan: 'Drag the pan from the tray to the glowing spot.',
        turn_drain_open:
          'Circle the drain fastener to turn it. Counter clockwise opens it.',
        unscrew_old: 'Circle the old filter to unscrew it. Counter clockwise.',
        lift_old: 'Drag the loose filter down to the tray.',
        place_new:
          'Drag the filter with the same shape as the old one to the glowing spot.',
        turn_new: 'Circle the filter to screw it on. Clockwise.',
        turn_drain_close:
          'Circle the drain fastener to close it. Clockwise closes it.',
        open_cap: 'Circle the filler cap to open it. Counter clockwise.',
        place_bottle:
          'Drag the engine oil to the glowing spot over the filler.',
        pour: 'Hold to pour. It stops by itself at the band. Let go to pause.',
        turn_cap_close: 'Circle the filler cap to close it. Clockwise.',
        return_pan: 'Drag the pan with the old oil back to the tray.',
      },
      assisted: 'Assisted: each tap does one move.',
      done: {
        pan_placed: 'The pan is under the engine.',
        drained: 'The old oil is in the pan.',
        old_filter_removed: 'The old filter is out.',
        new_filter_seated: 'The new filter is on.',
        fastener_closed: 'The drain fastener is closed.',
        refilled: 'Fresh oil is in, up to the marked band.',
        cap_closed: 'The filler cap is closed.',
        pan_returned: 'The pan is back on the bench.',
      },
      allDone: 'Oil and filter are done. Everything is closed and put away.',
      pop: { click: 'CLICK!', glug: 'GLUG' },
      nudgeTurn: 'Circle the glowing ring to turn it.',
      nudgeDrag: 'Drag the part from the tray, or use the main button.',
      nudgeAssist: 'Tap the glowing ring, or use the main button.',
      capFirst: 'Open the filler cap first.',
      later: 'Not needed yet.',
      idleHint: 'The glowing part is the next one.',
      idleAssist:
        'Stuck? Turn on Assisted mode in Settings, or use the main button.',
      cameraCap: 'The view moves to the filler cap.',
      cameraSide: 'The view moves back to the side of the engine.',
      afterLog:
        'The bike needs fresh oil and a filter. Go to the bike and look at the engine.',
    },

    story: {
      design_desk: {
        title: 'Design desk',
        line: "If it feels harder than it should, there's probably a better way.",
        note: 'Why?',
      },
      family_drawing: {
        title: 'Family drawing',
        line: "The best things I build aren't things.",
      },
      notebook: {
        title: 'Notebook',
        line: 'Take care of what is yours to do. Let the road be the road.',
      },
      map: {
        title: 'Map',
        line: 'Three ways out. Pick the one that feels right.',
      },
      stereo: {
        title: 'Stereo',
        line: 'A tape of original tracks. The first one is called Long Way Round.',
      },
      shelf: {
        title: 'Memory shelf',
        line: 'Sealed bottles and a flask. For after the ride.',
      },
    },
  },
} as const;

export type Locale = keyof typeof strings;

/** Resolve a dotted key such as `lock.wash` against a locale. Returns the key itself when missing. */
export function text(key: string, locale: Locale = 'en'): string {
  let node: unknown = strings[locale];
  for (const part of key.split('.')) {
    if (
      typeof node !== 'object' ||
      node === null ||
      !Object.prototype.hasOwnProperty.call(node, part)
    )
      return key;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : key;
}
