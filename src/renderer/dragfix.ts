import { cursorAt } from './motion';
import type { ClickSample, Crop, CursorSample } from './types';

/**
 * While a window is being dragged, Windows draws the system cursor into the screen image
 * (even Windows Graphics Capture keeps it then), so it shows up in recordings that are
 * otherwise cursor-free. The dragged window moves rigidly with the cursor, so the pixels
 * around the grab point look the same as just before the press, only shifted: each drag
 * keeps a clean patch from that moment, finds where it moved to in every frame of the
 * drag, and paints the clean pixels back over the cursor.
 */

export type DragPatch = {
  start: number;
  end: number;
  /** The clean patch and where the cursor hotspot sits inside it. */
  image: ImageData;
  hx: number;
  hy: number;
  /** Hotspot at the press, in video pixels. */
  x0: number;
  y0: number;
  /** Size of the cursor's footprint below-right of the hotspot, in video pixels. */
  cw: number;
  ch: number;
};

const BUTTON_LEFT = 1;
const MIN_TRAVEL = 0.012; // normalized; ~20 px on 1080p
const STILL = 0.2; // seconds without movement that end an inferred drag
const MAX_DRAG = 10;

/** Left-button drags that moved the pointer. Older recordings have no release times,
 *  so the drag is taken to end once the pointer stops. */
export function dragIntervals(clicks: ClickSample[], cursor: CursorSample[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const left = clicks.filter((c) => c.button === BUTTON_LEFT);
  left.forEach((c, i) => {
    const next = left[i + 1]?.t ?? Infinity;
    let end = c.up;
    let travel = 0;
    let lastMove = c.t;
    let prev = cursorAt(cursor, c.t);
    for (const s of cursor) {
      if (s.t <= c.t) continue;
      if (s.t >= next || s.t > c.t + MAX_DRAG || (end !== undefined && s.t > end)) break;
      const d = Math.hypot(s.x - prev.x, s.y - prev.y);
      if (d > 0.0008) lastMove = s.t;
      else if (end === undefined && s.t - lastMove > STILL) break;
      travel = Math.max(travel, Math.hypot(s.x - c.x, s.y - c.y));
      prev = { ...s, a: 1 };
    }
    end ??= lastMove;
    if (travel >= MIN_TRAVEL && end > c.t) out.push({ start: c.t, end: Math.min(end, next) });
  });
  return out;
}

function sourceRect(video: HTMLVideoElement, crop: Crop | null | undefined) {
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const W = video.videoWidth || 1920;
  const H = video.videoHeight || 1080;
  return { x: c.x * W, y: c.y * H, w: c.w * W, h: c.h * H };
}

/** Patch margins around the hotspot, in DIPs: wide enough to recognise the window part
 *  under the cursor, and to cover large pointer schemes with a shadow. */
const PAD = { left: 40, top: 28, right: 100, bottom: 104 };
const CURSOR = { w: 52, h: 64 };
/** DIPs the footprint reaches up and left of the hotspot (outline, anti-aliasing). */
const MARGIN = 8;

/** Grab the clean patch for each drag, from the frame just before the press: Windows
 *  starts drawing the pointer as soon as the button goes down on a title bar. */
export async function extractDragPatches(
  url: string,
  clicks: ClickSample[],
  cursor: CursorSample[],
  crop: Crop | null | undefined,
  scale: number,
): Promise<DragPatch[]> {
  const drags = dragIntervals(clicks, cursor);
  if (!drags.length) return [];
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous'; // getImageData needs an untainted canvas
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('vídeo indisponível'));
  });
  const src = sourceRect(video, crop);
  const k = Math.max(1, scale);
  const pw = Math.round((PAD.left + PAD.right) * k);
  const ph = Math.round((PAD.top + PAD.bottom) * k);
  const canvas = document.createElement('canvas');
  canvas.width = pw;
  canvas.height = ph;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const out: DragPatch[] = [];
  for (const d of drags) {
    video.currentTime = Math.max(0, d.start - 0.03);
    await new Promise<void>((resolve) => (video.onseeked = () => resolve()));
    const p = cursorAt(cursor, d.start);
    const x0 = src.x + p.x * src.w;
    const y0 = src.y + p.y * src.h;
    const left = Math.round(x0 - PAD.left * k);
    const top = Math.round(y0 - PAD.top * k);
    ctx.clearRect(0, 0, pw, ph);
    ctx.drawImage(video, left, top, pw, ph, 0, 0, pw, ph);
    out.push({
      start: d.start,
      end: d.end,
      image: ctx.getImageData(0, 0, pw, ph),
      hx: x0 - left,
      hy: y0 - top,
      x0,
      y0,
      cw: CURSOR.w * k,
      ch: CURSOR.h * k,
    });
  }
  video.removeAttribute('src');
  video.load();
  return out;
}

const LAG = 0.03; // seconds the captured picture trails the tracked pointer
const SEARCH = 32; // video pixels around the predicted spot
const PIXEL_TOL = 36; // summed RGB difference that still counts as the same pixel
const GROW = 4; // DIPs the repaired area reaches past the pixels that changed
const MIN_MATCH = 0.62; // share of matching edge pixels needed to trust the match
const NEAR = 10; // search radius around the last frame's match
const COARSE_EDGES = 700; // edge pixels sampled for the coarse search

const EDGE = 60; // summed RGB step to a neighbour that makes a pixel an edge

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const edgeCache = new WeakMap<DragPatch, number[]>();
const tracks = new WeakMap<DragPatch, { t: number; dx: number; dy: number }>();

/** Byte offsets of the patch pixels that sit on an edge, outside the cursor footprint. */
function edgesOf(patch: DragPatch) {
  let out = edgeCache.get(patch);
  if (out) return out;
  const { data, width: w, height: h } = patch.image;
  const m = MARGIN * (patch.cw / CURSOR.w);
  const fx0 = patch.hx - m;
  const fy0 = patch.hy - m;
  const fx1 = patch.hx + patch.cw;
  const fy1 = patch.hy + patch.ch;
  out = [];
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      if (x >= fx0 && x < fx1 && y >= fy0 && y < fy1) continue;
      const i = (y * w + x) * 4;
      if (data[i + 3] < 255) continue; // outside the video
      const r = i + 4;
      const d = i + w * 4;
      if (
        Math.abs(data[i] - data[r]) + Math.abs(data[i + 1] - data[r + 1]) + Math.abs(data[i + 2] - data[r + 2]) > EDGE ||
        Math.abs(data[i] - data[d]) + Math.abs(data[i + 1] - data[d + 1]) + Math.abs(data[i + 2] - data[d + 2]) > EDGE
      )
        out.push(i);
    }
  }
  edgeCache.set(patch, out);
  return out;
}

let work: HTMLCanvasElement | null = null;
let scratch: HTMLCanvasElement | null = null;

/** A same-size stand-in for the current video frame with the drag cursor painted out,
 *  or the video itself when nothing needs fixing. */
export function cleanFrame(
  video: HTMLVideoElement,
  t: number,
  patches: DragPatch[] | null | undefined,
  cursor: CursorSample[],
  crop: Crop | null | undefined,
): CanvasImageSource {
  const patch = patches?.find((p) => t > p.start + 0.02 && t < p.end + 0.12);
  if (!patch || !video.videoWidth) return video;
  const src = sourceRect(video, crop);
  const c = cursorAt(cursor, t - LAG);
  const px = src.x + c.x * src.w;
  const py = src.y + c.y * src.h;

  const { image } = patch;
  const pw = image.width;
  const ph = image.height;
  // Read the area where the patch may have moved to.
  const ox = Math.round(px - patch.hx - SEARCH);
  const oy = Math.round(py - patch.hy - SEARCH);
  const sw = pw + SEARCH * 2;
  const sh = ph + SEARCH * 2;
  scratch ??= document.createElement('canvas');
  if (scratch.width !== sw || scratch.height !== sh) {
    scratch.width = sw;
    scratch.height = sh;
  }
  const sctx = scratch.getContext('2d', { willReadFrequently: true })!;
  sctx.clearRect(0, 0, sw, sh);
  sctx.drawImage(video, ox, oy, sw, sh, 0, 0, sw, sh);
  const cur = sctx.getImageData(0, 0, sw, sh).data;
  const ref = image.data;

  // Flat UI matches anywhere, so only the patch's edges (text, icons, borders) vote; the
  // cursor's footprint is left out, since the cursor itself sits there in the frame.
  const edges = edgesOf(patch);
  if (edges.length < 40) return video;
  const score = (dx: number, dy: number, stride = 1) => {
    let hit = 0;
    let n = 0;
    for (let k = 0; k < edges.length; k += stride, n++) {
      const ri = edges[k];
      const x = (ri >> 2) % pw;
      const y = ((ri >> 2) - x) / pw;
      const ci = ((y + dy) * sw + x + dx) * 4;
      if (Math.abs(ref[ri] - cur[ci]) + Math.abs(ref[ri + 1] - cur[ci + 1]) + Math.abs(ref[ri + 2] - cur[ci + 2]) < PIXEL_TOL) hit++;
    }
    return hit / n;
  };
  const search = (cx: number, cy: number, r: number) => {
    const stride = Math.max(1, Math.floor(edges.length / COARSE_EDGES));
    let best = { dx: cx, dy: cy, s: -1 };
    for (let dy = Math.max(0, cy - r); dy <= Math.min(SEARCH * 2, cy + r); dy += 2) {
      for (let dx = Math.max(0, cx - r); dx <= Math.min(SEARCH * 2, cx + r); dx += 2) {
        const s = score(dx, dy, stride);
        if (s > best.s) best = { dx, dy, s };
      }
    }
    // Refine around the coarse hit, pixel by pixel, with every edge.
    const coarse = best;
    best = { ...coarse, s: -1 };
    for (let dy = Math.max(0, coarse.dy - 1); dy <= Math.min(SEARCH * 2, coarse.dy + 1); dy++) {
      for (let dx = Math.max(0, coarse.dx - 1); dx <= Math.min(SEARCH * 2, coarse.dx + 1); dx++) {
        const s = score(dx, dy);
        if (s > best.s) best = { dx, dy, s };
      }
    }
    return best;
  };
  // The window trails the tracked pointer by a lag that changes smoothly, so start
  // from where the last frame found it; look everywhere only when that fails.
  const last = tracks.get(patch);
  let best = last && Math.abs(t - last.t) < 0.2 ? search(last.dx + SEARCH, last.dy + SEARCH, NEAR) : null;
  if (!best || best.s < MIN_MATCH) {
    best = search(SEARCH, SEARCH, SEARCH);
    // Early in a drag the window may not have left its place yet.
    const sx = Math.round(patch.x0 - px) + SEARCH;
    const sy = Math.round(patch.y0 - py) + SEARCH;
    if (best.s < MIN_MATCH && sx >= 0 && sy >= 0 && sx <= SEARCH * 2 && sy <= SEARCH * 2) {
      const still = search(sx, sy, NEAR);
      if (still.s > best.s) best = still;
    }
  }
  if (best.s >= MIN_MATCH) tracks.set(patch, { t, dx: best.dx - SEARCH, dy: best.dy - SEARCH });
  if (best.s < MIN_MATCH) return video; // the content under the pointer did not move with it

  // Where the cursor sits on the found patch: at the grab point once the window follows
  // it, elsewhere while the window still trails it (the start of a drag).
  const m = MARGIN * (patch.cw / CURSOR.w);
  const fx0 = clamp(Math.floor(patch.hx - (best.dx - SEARCH) - m), 0, pw);
  const fy0 = clamp(Math.floor(patch.hy - (best.dy - SEARCH) - m), 0, ph);
  const fx1 = clamp(Math.ceil(patch.hx - (best.dx - SEARCH) + patch.cw), 0, pw);
  const fy1 = clamp(Math.ceil(patch.hy - (best.dy - SEARCH) + patch.ch), 0, ph);
  if (fx1 <= fx0 || fy1 <= fy0) return video;

  // Paint clean pixels back only inside the cursor's footprint: where they clearly differ,
  // grown by a few pixels so the pointer's dark outline and shadow go too.
  const fw = fx1 - fx0;
  const fh = fy1 - fy0;
  const fixed = sctx.getImageData(best.dx + fx0, best.dy + fy0, fw, fh);
  const fd = fixed.data;
  const diff = new Uint8Array(fw * fh);
  let changed = 0;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const ri = ((y + fy0) * pw + (x + fx0)) * 4;
      if (ref[ri + 3] < 255) continue;
      const fi = (y * fw + x) * 4;
      const d = Math.abs(ref[ri] - fd[fi]) + Math.abs(ref[ri + 1] - fd[fi + 1]) + Math.abs(ref[ri + 2] - fd[fi + 2]);
      if (d >= PIXEL_TOL) {
        diff[y * fw + x] = 1;
        changed++;
      }
    }
  }
  if (!changed) return video;
  const grow = Math.round(GROW * (patch.cw / CURSOR.w));
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const ri = ((y + fy0) * pw + (x + fx0)) * 4;
      if (ref[ri + 3] < 255) continue;
      let near = false;
      for (let yy = Math.max(0, y - grow); yy <= Math.min(fh - 1, y + grow) && !near; yy++) {
        for (let xx = Math.max(0, x - grow); xx <= Math.min(fw - 1, x + grow); xx++) {
          if (diff[yy * fw + xx]) {
            near = true;
            break;
          }
        }
      }
      if (!near) continue;
      const fi = (y * fw + x) * 4;
      fd[fi] = ref[ri];
      fd[fi + 1] = ref[ri + 1];
      fd[fi + 2] = ref[ri + 2];
    }
  }

  work ??= document.createElement('canvas');
  if (work.width !== video.videoWidth || work.height !== video.videoHeight) {
    work.width = video.videoWidth;
    work.height = video.videoHeight;
  }
  const wctx = work.getContext('2d')!;
  wctx.drawImage(video, 0, 0);
  wctx.putImageData(fixed, ox + best.dx + fx0, oy + best.dy + fy0);
  return work;
}
