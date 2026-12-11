/// <reference types="vite/client" />
// Cursor sets drawn by the editor (from Screen Studio's assets/cursors/sets). Each file is
// named "<cursor>-<n>__<x>-<y>.svg", where x and y are the hotspot in percent of the image.
// A set may have several arrows (pointer-1, pointer-2...) and some of the other pointers;
// whatever a set lacks is drawn from the macOS set.

import type { CursorShape } from './types';

const FILES = import.meta.glob('./assets/cursors/sets/*/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

type Entry = { url: string; hx: number; hy: number };

/** set → cursor name ("pointer-1", "pointinghand-1", "ibeam-1"...) → file. */
const SETS: Record<string, Record<string, Entry>> = {};
for (const [path, url] of Object.entries(FILES)) {
  const m = /\/sets\/([^/]+)\/([^/]+?)__(\d+)-(\d+)\.svg$/.exec(path);
  if (!m) continue;
  (SETS[m[1]] ??= {})[m[2]] = { url, hx: +m[3] / 100, hy: +m[4] / 100 };
}

const setOrder = (s: string) => (s === 'macos' ? 0 : s === 'macos-tahoe' ? 1 : s.startsWith('custom-') ? 1 + +s.slice(7) : s === 'touch' ? 200 : 100);
const num = (n: string) => +(n.split('-').pop() ?? 0);

export const ZINC = 'zinc';
export const DEFAULT_POINTER = 'macos/pointer-1';

/** Every arrow there is to pick, grouped by set, macOS first. */
export const POINTER_GROUPS: { set: string; label: string; items: { id: string; url: string }[] }[] = Object.keys(SETS)
  .sort((a, b) => setOrder(a) - setOrder(b) || a.localeCompare(b))
  .map((set) => ({
    set,
    label: set === 'macos' ? 'macOS' : set === 'macos-tahoe' ? 'macOS Tahoe' : set === 'halloween' ? 'Halloween' : set === 'touch' ? 'Toque' : set.replace('custom-', 'Extra '),
    items: Object.keys(SETS[set])
      .filter((n) => n.startsWith('pointer-'))
      .sort((a, b) => num(a) - num(b))
      .map((n) => ({ id: `${set}/${n}`, url: SETS[set][n].url })),
  }))
  .filter((g) => g.items.length);

/** The file a recorded shape is drawn with, in a set: "hand" and "text" are the old names. */
function shapeFile(shape: CursorShape): string {
  return shape === 'hand' ? 'pointinghand' : shape === 'text' ? 'ibeam' : shape;
}

function find(set: string, base: string): Entry | undefined {
  const s = SETS[set];
  if (!s) return undefined;
  if (s[`${base}-1`]) return s[`${base}-1`];
  const key = Object.keys(s).find((k) => k.startsWith(`${base}-`));
  return key ? s[key] : undefined;
}

type Loaded = { img: HTMLImageElement; w: number; h: number; size: number };
const cache = new Map<string, Promise<Loaded | null>>();
const ready = new Map<string, Loaded>();

/** Loads an image and measures the drawing inside it (its largest side, without the soft shadow). */
function load(url: string): Promise<Loaded | null> {
  let p = cache.get(url);
  if (!p) {
    p = new Promise<Loaded | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 256;
        const h = img.naturalHeight || 256;
        let size = Math.max(w, h);
        try {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const x = c.getContext('2d', { willReadFrequently: true })!;
          x.drawImage(img, 0, 0, w, h);
          const d = x.getImageData(0, 0, w, h).data;
          let x0 = w, y0 = h, x1 = -1, y1 = -1;
          for (let j = 0; j < h; j++)
            for (let i = 0; i < w; i++)
              if (d[(j * w + i) * 4 + 3] > 40) {
                if (i < x0) x0 = i;
                if (i > x1) x1 = i;
                if (j < y0) y0 = j;
                if (j > y1) y1 = j;
              }
          if (x1 >= 0) size = Math.max(x1 - x0, y1 - y0) + 1;
        } catch {
          /* unreadable: use the whole image */
        }
        const l = { img, w, h, size };
        ready.set(url, l);
        resolve(l);
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    cache.set(url, p);
  }
  return p;
}

/** The file for a shape under the picked arrow: the set's own, else the macOS one. */
function resolve(pick: string, shape: CursorShape | undefined): Entry | null {
  const [set, name] = pick.split('/');
  const pointer = SETS[set]?.[name];
  if (!pointer) return null;
  if (!shape || set === 'touch') return pointer;
  return find(set, shapeFile(shape)) ?? find('macos', shapeFile(shape)) ?? pointer;
}

const ALL_SHAPES: CursorShape[] = ['hand', 'text', 'resizeleftright', 'resizeupdown', 'resizenorthwestsoutheast', 'resizenortheastsouthwest', 'move', 'notallowed', 'beachball', 'busybutclickable', 'crosshair', 'help'];

/** Loads everything the picked arrow may need, so an export draws it from the first frame. */
export async function preloadCursors(pick: string): Promise<void> {
  if (!pick || pick === ZINC) return;
  const urls = new Set<string>();
  for (const s of [undefined, ...ALL_SHAPES]) {
    const r = resolve(pick, s);
    if (r) urls.add(r.url);
  }
  await Promise.all([...urls].map(load));
}

/** How big (largest side, in the editor's cursor units) an arrow's drawing is; matches the built-in arrow. */
const ARROW_SIZE = 19;

/** Each shape's size next to the arrow. The files come in different scales, so every drawing is measured. */
const SHAPE_SIZE: Partial<Record<CursorShape, number>> = {
  hand: 0.9,
  text: 0.9,
  resizeleftright: 0.95,
  resizeupdown: 0.95,
  resizenorthwestsoutheast: 0.9,
  resizenortheastsouthwest: 0.9,
  move: 0.95,
  notallowed: 1.05,
  beachball: 0.8,
  busybutclickable: 1.1,
  crosshair: 0.9,
  help: 0.8,
};

/**
 * Draws the picked set's pointer with its hotspot on the origin, in the cursor's units.
 * Returns false when the image is not loaded yet (the caller draws the built-in arrow).
 */
export function drawSetCursor(ctx: CanvasRenderingContext2D, pick: string, shape: CursorShape | undefined): boolean {
  const entry = resolve(pick, shape);
  if (!entry) return false;
  const img = ready.get(entry.url);
  if (!img) {
    void load(entry.url);
    return false;
  }
  const own = entry === resolve(pick, undefined);
  const s = (ARROW_SIZE * (own ? 1 : SHAPE_SIZE[shape!] ?? 1)) / img.size;
  ctx.drawImage(img.img, -entry.hx * img.w * s, -entry.hy * img.h * s, img.w * s, img.h * s);
  return true;
}
