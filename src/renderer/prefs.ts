/** Capture preferences shared by the toolbar and the on-screen pickers (same origin). */
export type CapturePrefs = { micId: string; systemAudio: boolean; countdown: number };

const KEY = 'zinc.capture';
const DEFAULTS: CapturePrefs = { micId: '', systemAudio: true, countdown: 3 };

export function loadPrefs(): CapturePrefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

export function savePrefs(p: CapturePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: prefs just won't persist */
  }
}
