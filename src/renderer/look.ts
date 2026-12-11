import { DEFAULT_SILK } from './silk';
import type { Edits, Look } from './types';

export const DEFAULT_LOOK: Look = {
  background: 'zinc',
  customBackground: null,
  bgWallpaper: null,
  bgColor: '#27272a',
  bgGradient: ['#6366f1', '#ec4899'],
  bgAngle: 135,
  bgBlur: 0,
  silk: DEFAULT_SILK,
  padding: 0.07,
  radius: 18,
  shadow: 0.8,
  shadowAngle: 90,
  shadowDistance: 0.02,
  shadowBlur: 0.06,
  inset: 0,
  insetColor: '#ffffff',
  insetOpacity: 0.35,
  aspect: '16:9',
  customAspect: [16, 9],
  motion: 'smooth',
  motionBlur: false,
  clickEffect: 'ripple',
  clickPunch: false,
  clickSound: false,
  clickVolume: 0.6,
  zoomSound: false,
  zoomVolume: 0.5,
  cursorMotion: 'smooth',
  cursorSize: 1,
  cursorStyle: 'arrow-dark',
  cursorPointer: 'macos/pointer-1',
  hideIdleCursor: false,
  idleDelay: 2,
  loopCursor: false,
  removeShakes: true,
  cursorTilt: false,
  showKeys: false,
  keysSingle: false,
  keysSize: 1,
  brightness: 1,
  contrast: 1,
  saturation: 1,
  volume: 1,
  noiseReduction: false,
  normalizeAudio: false,
  camera: { visible: true, corner: 'br', size: 0.22, shape: 'circle', mirror: true, shrinkOnZoom: true },
};

export const LOOK_KEYS = Object.keys(DEFAULT_LOOK) as (keyof Look)[];

export function lookOf(e: Edits): Look {
  return Object.fromEntries(LOOK_KEYS.map((k) => [k, e[k]])) as Look;
}

// ---------- presets (shared by every project, kept in the main window's storage) ----------

export type Preset = { id: string; name: string; look: Look };
type PresetStore = { presets: Preset[]; defaultId: string | null; useLast: boolean; last: Look | null };

const KEY = 'zinc.presets';

export function loadPresets(): PresetStore {
  try {
    return { presets: [], defaultId: null, useLast: false, last: null, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { presets: [], defaultId: null, useLast: false, last: null };
  }
}

export function savePresets(s: PresetStore) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

/** The look a brand new project starts with. */
export function startingLook(): Look {
  const s = loadPresets();
  const preset = s.presets.find((p) => p.id === s.defaultId);
  const base = s.useLast && s.last ? s.last : preset?.look;
  return { ...DEFAULT_LOOK, ...base, camera: { ...DEFAULT_LOOK.camera, ...base?.camera }, silk: { ...DEFAULT_LOOK.silk, ...base?.silk } };
}

const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
function hsl(h: number, s: number, l: number) {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

export function randomColor() {
  return hsl(Math.random() * 360, 0.45 + Math.random() * 0.35, 0.35 + Math.random() * 0.3);
}

export function randomGradient(): [string, string] {
  const h = Math.random() * 360;
  return [hsl(h, 0.75, 0.55), hsl((h + 40 + Math.random() * 80) % 360, 0.7, 0.45)];
}
