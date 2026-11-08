/** Capture preferences shared by the toolbar, the on-screen pickers and Settings (same origin). */
export type CapturePrefs = {
  micId: string;
  cameraId: string;
  systemAudio: boolean;
  countdown: number;
  highlightArea: boolean;
  /** New projects start with zooms made from the clicks. */
  autoZoom: boolean;
  /** Max webcam height: 720, 1080 or 2160. */
  cameraHeight: number;
};

const KEY = 'zinc.capture';
export const DEFAULT_PREFS: CapturePrefs = { micId: '', cameraId: '', systemAudio: true, countdown: 3, highlightArea: true, autoZoom: true, cameraHeight: 1080 };

export function loadPrefs(): CapturePrefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(p: CapturePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: prefs just won't persist */
  }
}

/** Runs when another window (the toolbar or Settings) changes the prefs. */
export function onPrefsChanged(fn: (p: CapturePrefs) => void) {
  const listener = (e: StorageEvent) => (e.key === KEY || e.key === null) && fn(loadPrefs());
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
