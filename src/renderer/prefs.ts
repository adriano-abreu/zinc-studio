/** Capture preferences shared by the toolbar and the on-screen pickers (same origin). */
export type CapturePrefs = { micId: string; cameraId: string; systemAudio: boolean; countdown: number; highlightArea: boolean };

const KEY = 'zinc.capture';
const DEFAULTS: CapturePrefs = { micId: '', cameraId: '', systemAudio: true, countdown: 3, highlightArea: true };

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
