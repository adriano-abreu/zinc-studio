import type { Edits, Segment } from './types';

/** Shortest piece a cut or trim may leave behind. */
export const MIN_SEGMENT = 0.25;

/** Bring edits saved by older versions up to date. */
export function migrateEdits(e: Edits & { trim?: [number, number] }, duration: number): Edits {
  const { trim, ...rest } = e;
  const [start, end] = trim ?? [0, duration];
  return {
    ...rest,
    cursorMotion: rest.cursorMotion ?? 'smooth',
    cursorSize: rest.cursorSize ?? 1,
    // A single `trim` range used to be stored instead of segments.
    segments: e.segments?.length ? e.segments : [{ id: crypto.randomUUID(), start, end }],
  };
}

export function segmentAt(segs: Segment[], t: number): Segment | null {
  return segs.find((s) => t >= s.start && t < s.end) ?? null;
}

/** The first segment that ends after `t` (the one playing, or the next one). */
export function segmentFrom(segs: Segment[], t: number): Segment | null {
  return segs.find((s) => s.end > t + 1e-3) ?? null;
}

export function keptLength(segs: Segment[]): number {
  return segs.reduce((n, s) => n + (s.end - s.start), 0);
}

/** Source time → time in the edited output (cuts removed). */
export function editedTime(segs: Segment[], t: number): number {
  let out = 0;
  for (const s of segs) {
    if (t <= s.start) break;
    out += Math.min(t, s.end) - s.start;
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
    const len = s.end - s.start;
    if (e < acc + len || (preferEnd && e <= acc + len)) return s.start + Math.max(0, e - acc);
    acc += len;
  }
  const last = segs[segs.length - 1];
  return last ? last.end : 0;
}

/** Cut the segment under `t` in two. Returns null when there is nothing to cut. */
export function splitAt(segs: Segment[], t: number): Segment[] | null {
  const s = segmentAt(segs, t);
  if (!s || t - s.start < MIN_SEGMENT || s.end - t < MIN_SEGMENT) return null;
  return segs.flatMap((o) =>
    o.id === s.id
      ? [
          { ...o, end: t },
          { id: crypto.randomUUID(), start: t, end: o.end },
        ]
      : [o],
  );
}
