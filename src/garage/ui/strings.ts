/*
 * Generic interface wording of the runtime. Brand copy (objectives, story
 * lines, hints) comes from the host through BrandConfig.text and wins over
 * these defaults when a key exists in both.
 */
import type { Translate } from '../types.ts';

const DEFAULTS: Record<string, string> = {
  'ui.loading.engine': 'Loading the 3D engine',
  'ui.loading.world': 'Building the garage',
  'ui.loading.ready': 'Ready',
  'ui.loading.assets': 'Loading the bike and the room',
  'ui.loading.percent': '{percent}%',
  'end.back': 'Back into the garage',
  'end.again': 'Ride again',
  'end.route': 'The road: {route}',
  'end.tasksLabel': 'Finished tasks',
  'end.againTitle': 'Ride again?',
  'end.againBody': 'This clears the finished run and starts a new one.',
  'end.againConfirm': 'Start over',
  'ui.loading.failed': 'The garage could not be loaded.',
  'ui.loading.failedDetail':
    'Check your connection and try again, or go back to the site.',
  'ui.retry': 'Retry',
  'ui.exit': 'Exit to portfolio',
  'ui.exitShort': 'Exit to portfolio',
  'ui.nowebgl.title': 'This device cannot run the 3D garage',
  'ui.nowebgl.body':
    'Your browser did not give this page a WebGL context, so the playable game cannot start here. This screen is not the game. Try a current desktop or mobile browser with hardware acceleration turned on.',
  'ui.start.resume': 'Resume',
  'ui.start.new': 'New run',
  'ui.start.begin': 'Start',
  'ui.start.lead':
    'A bike, a garage and a road waiting outside. Get the bike ready, then ride out.',
  'ui.start.controlsKeyboard':
    'Walk with W and S, strafe with A and D, or use the up and down arrows to walk and the left and right arrows to turn. Drag to look. Press E or click to interact. Stations lists every place and works with Tab and Enter.',
  'ui.start.controlsTouch':
    'Left thumb walks, drag on the right to look, tap an object or the Interact button. Stations lists every place.',
  'ui.start.overwriteTitle': 'Start a new run?',
  'ui.start.overwriteBody':
    'This replaces your saved run. Settings stay as they are.',
  'ui.start.overwriteConfirm': 'Start new run',
  'ui.memoryNotice': 'Progress is only saved for this visit.',
  'ui.notice.corrupt':
    'The saved run could not be read, so a new one was started.',
  'ui.notice.version':
    'The saved run came from an older version, so a new one was started.',
  'ui.notice.blocked': 'Progress is only saved for this visit.',
  'ui.saved': 'Saved',
  'ui.stations': 'Stations',
  'ui.stations.title': 'Stations',
  'ui.stations.lead': 'Choose a place to walk there. Works with Tab and Enter.',
  'ui.stations.leadTouch': 'Choose a place to walk there.',
  'ui.stations.arrived': 'You are at: {name}',
  'ui.notebook': 'Notebook',
  'ui.notebook.count': 'Notebook {done}/{total}',
  'ui.notebook.chapter': 'Chapter',
  'ui.notebook.next': 'Next',
  'ui.notebook.locked': 'Check the service log to fill these pages.',
  'ui.notebook.discoveries': 'Things found: {done} of {total}',
  'ui.notebook.status.locked': 'Locked',
  'ui.notebook.status.available': 'To do',
  'ui.notebook.status.active': 'In progress',
  'ui.notebook.status.done': 'Done',
  'ui.sound.on': 'Sound: on',
  'ui.sound.off': 'Sound: off',
  'ui.pause': 'Pause',
  'ui.pause.title': 'Paused',
  'ui.pause.resume': 'Resume',
  'ui.pause.settings': 'Settings',
  'ui.pause.restart': 'Restart run',
  'ui.pause.restartTitle': 'Restart the run?',
  'ui.pause.restartBody':
    'All progress in this run is cleared. Settings stay as they are.',
  'ui.pause.restartConfirm': 'Restart run',
  'ui.pause.contextLost':
    'The graphics context was lost. Waiting for the browser to restore it.',
  'ui.pause.frameError':
    'Something went wrong while drawing the garage. Resume to try again.',
  'ui.pause.contextRestored': 'Graphics restored. Resume when you are ready.',
  'ui.cancel': 'Cancel',
  'ui.close': 'Close',
  'ui.back': 'Back',
  'ui.help': 'Help',
  'ui.more': 'More',
  'ui.less': 'Less',
  'ui.more.hint': 'Show the whole panel',
  'ui.less.hint': 'Make the panel small again',
  'ui.hint': 'Hint',
  'ui.interact': 'Interact',
  'ui.inHand': 'In hand',
  'ui.objective': 'Objective',
  'ui.settings.title': 'Settings',
  'ui.settings.controls': 'Controls',
  'ui.settings.sensitivity': 'Look sensitivity',
  'ui.settings.touchSensitivity': 'Touch look sensitivity',
  'ui.settings.fov': 'Field of view',
  'ui.settings.cameraShake': 'Camera shake in the ride-out',
  'ui.settings.invertY': 'Invert vertical look',
  'ui.settings.pointerLock':
    'Mouse look with pointer lock (click the view to lock, Esc to release)',
  'ui.settings.display': 'Display',
  'ui.settings.textSize': 'Text size',
  'ui.settings.textSize.1': 'Normal',
  'ui.settings.textSize.1.15': 'Large',
  'ui.settings.textSize.1.3': 'Larger',
  'ui.settings.reducedMotion': 'Reduced motion',
  'ui.settings.reducedMotion.system': 'Follow system',
  'ui.settings.reducedMotion.on': 'On',
  'ui.settings.reducedMotion.off': 'Off',
  'ui.settings.quality': 'Quality',
  'ui.settings.quality.auto': 'Auto',
  'ui.settings.quality.low': 'Low',
  'ui.settings.quality.high': 'High',
  'ui.settings.play': 'Play',
  'ui.settings.hints': 'Show hints',
  'ui.settings.assisted': 'Assisted mode (tap steps instead of gestures)',
  'ui.settings.haptics': 'Vibration on touch',
  // Feedback layer: the one line why of a refused step (the step comes from the task's own list).
  'fb.why.first': 'Not yet. First: {step}',
  'ui.settings.audio': 'Audio',
  'ui.settings.master': 'Master volume',
  'ui.settings.music': 'Music volume',
  'ui.settings.sfx': 'Effects volume',
  'ui.settings.mute': 'Mute all sound',
  'ui.portrait.title': 'Turn your device sideways',
  'ui.portrait.body':
    'The garage is built for landscape. You can keep going in portrait and use Stations to get around.',
  'ui.portrait.continue': 'Continue anyway',
  'ui.lock.denied': 'Pointer lock is not available here. Drag to look instead.',
  'ui.lock.released': 'Mouse released. Click the view to look around again.',
  'ui.quality.lowered': 'Quality lowered to keep things smooth.',
  'ui.canvas': '3D view of the garage. Use Stations to move with the keyboard.',
  'ui.prompt.key': '[E] {label}',
  'ui.prompt.tap': 'Tap: {label}',
  'ui.prompt.click': 'Click or [E]: {label}',
  'ui.hint.move.keyboard': 'Look around. Find the workbench.',
  'ui.hint.move.touch': 'Look around. Find the workbench.',
  'ui.focus.log.title': 'Service log',
  'ui.focus.log.instruction':
    'The log lists what the bike needs before a long ride. Read the log to open the page.',
  'ui.focus.log.read': 'Read the log',
  'ui.focus.log.done':
    'Service tasks added to the notebook. Three areas on the bike are marked.',
  'ui.focus.log.already':
    'You have read the log. The service tasks are in the notebook. Read the log again to reopen the page.',
  'ui.focus.log.help':
    'Choose Read the log. It opens the page and adds the service tasks to the notebook. Open the notebook with N or the Notebook button.',
  'ui.focus.story.help':
    'This is a story object. Choose Back when you are done.',
  'ui.focus.stereo.play': 'Play',
  'ui.focus.stereo.stop': 'Stop',
  'ui.focus.stereo.playing': 'Music on (placeholder sound).',
  'ui.focus.stereo.stopped': 'Music off.',
  'ui.found': 'Found: {name}',
  'ui.poi.inspect': 'Inspect {name}',
  'ui.poi.look': 'Look at {name}',
  'poi.service_log': 'service log',
  'stations.entry': 'Entry',
  'stations.bench': 'Mechanical bench',
  'stations.bike': 'Bike bay',
  'stations.wash': 'Wash and dry',
  'stations.packing': 'Packing bench',
  'stations.music': 'Music corner',
  'stations.desk': 'Design desk',
  'stations.memory': 'Memory shelf',
  'stations.map': 'Map and door',
};

export function createTranslate(brandText: (key: string) => string): Translate {
  return (key, vars) => {
    let s = brandText(key);
    if (s === key) s = DEFAULTS[key] ?? key;
    if (vars) {
      for (const k of Object.keys(vars))
        s = s.split(`{${k}}`).join(String(vars[k]));
    }
    return s;
  };
}

/** Translate with the built in wording only (loading and failure screens). */
export const defaultTranslate: Translate = createTranslate((k) => k);
