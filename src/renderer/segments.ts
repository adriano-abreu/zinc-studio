import { DEFAULT_LOOK } from './look';
import type { Edits, Music, Segment } from './types';

/** Shortest piece a cut or trim may leave behind. */
export const MIN_SEGMENT = 0.25;

const speedOf = (s: Segment) => s.speed ?? 1;
/** How long a segment lasts in the edited video. */
export const segLength = (s: Segment) => (s.end - s.start) / speedOf(s);

type OldEdits = Partial<Edits> & { trim?: [number, number]; clickRipple?: boolean };

/** Bring edits saved by older versions up to date. */
export function migrateEdits(e: OldEdits, duration: number): Edits {
  const { trim, clickRipple, ...rest } = e;
  const [start, end] = trim ?? [0, duration];
  return {
    ...DEFAULT_LOOK,
    ...(clickRipple === false ? { clickEffect: 'none' as const } : {}),
    ...rest,
    camera: { ...DEFAULT_LOOK.camera, ...rest.camera },
    silk: { ...DEFAULT_LOOK.silk, ...rest.silk },
    zooms: rest.zooms ?? [],
    masks: rest.masks ?? [],
    music: rest.music ?? null,
    // A single `trim` range used to be stored instead of segments.
    segments: e.segments?.length ? e.segments : [{ id: crypto.randomUUID(), start, end }],
  };
}

/** The kept pieces of a recording that was paused along the way. */
export function segmentsAround(pauses: [number, number][] | undefined, duration: number): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const [a, b] of [...(pauses ?? [])].sort((x, y) => x[0] - y[0])) {
    if (a - at >= MIN_SEGMENT) out.push({ id: crypto.randomUUID(), start: at, end: a });
    at = Math.max(at, b);
  }
  if (duration - at >= MIN_SEGMENT || !out.length) out.push({ id: crypto.randomUUID(), start: Math.min(at, duration - MIN_SEGMENT), end: duration });
  return out;
}

export function segmentAt(segs: Segment[], t: number): Segment | null {
  return segs.find((s) => t >= s.start && t < s.end) ?? null;
}

/** The first segment that ends after `t` (the one playing, or the next one). */
export function segmentFrom(segs: Segment[], t: number): Segment | null {
  return segs.find((s) => s.end > t + 1e-3) ?? null;
}

export function keptLength(segs: Segment[]): number {
  return segs.reduce((n, s) => n + segLength(s), 0);
}

/** Source time → time in the edited output (cuts removed, speed applied). */
export function editedTime(segs: Segment[], t: number): number {
  let out = 0;
  for (const s of segs) {
    if (t <= s.start) break;
    out += (Math.min(t, s.end) - s.start) / speedOf(s);
  }
  return out;
}

/**
 * Edited time → source time. At the seam between two segments `preferEnd` picks the end
 * of the earlier one instead of the start of the next.
 */
export function sourceTime(segs: Segment[], e: number, preferEnd = false): number {
  let acc = 0;
  for (const s of segs) {
    const len = segLength(s);
    if (e < acc + len || (preferEnd && e <= acc + len)) return s.start + Math.max(0, e - acc) * speedOf(s);
    acc += len;
  }
  const last = segs[segs.length - 1];
  return last ? last.end : 0;
}

/** Where the music sits in an edited video `length` seconds long, with its defaults filled in. */
export function musicSpan(m: Music, length: number) {
  const start = Math.min(Math.max(0, m.start ?? 0), Math.max(0, length - 0.05));
  const end = Math.max(start + 0.05, Math.min(m.end ?? length, length));
  return { start, end, offset: Math.max(0, m.offset ?? 0) };
}

/** Cut the segment under `t` in two. Returns null when there is nothing to cut. */
export function splitAt(segs: Segment[], t: number): Segment[] | null {
  const s = segmentAt(segs, t);
  if (!s || t - s.start < MIN_SEGMENT || s.end - t < MIN_SEGMENT) return null;
  return segs.flatMap((o) =>
    o.id === s.id
      ? [
          { ...o, end: t },
          { ...o, id: crypto.randomUUID(), start: t },
        ]
      : [o],
  );
}

/** Join a segment with its neighbour, bringing back whatever was cut between them. */
export function mergeWith(segs: Segment[], id: string, dir: -1 | 1): Segment[] | null {
  const i = segs.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= segs.length) return null;
  const [a, b] = dir === 1 ? [segs[i], segs[j]] : [segs[j], segs[i]];
  const merged = { ...a, end: b.end };
  return segs.flatMap((s, k) => (k === Math.min(i, j) ? [merged] : k === Math.max(i, j) ? [] : [s]));
}

/** Whether a segment and its neighbour touch in the source, with nothing cut between them. */
export function canJoin(segs: Segment[], id: string, dir: -1 | 1): boolean {
  const i = segs.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= segs.length) return false;
  const [a, b] = dir === 1 ? [segs[i], segs[j]] : [segs[j], segs[i]];
  return Math.abs(b.start - a.end) < 1e-3;
}

/** Join a segment with its neighbour, but only when that would not bring back a cut. */
export function joinWith(segs: Segment[], id: string, dir: -1 | 1): Segment[] | null {
  return canJoin(segs, id, dir) ? mergeWith(segs, id, dir) : null;
}
