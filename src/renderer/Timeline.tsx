import { useEffect, useLayoutEffect, useRef } from 'react';
import { formatTime } from './format';
import { Icon } from './icons';
import { editedTime, keptLength, MIN_SEGMENT, segmentAt, sourceTime } from './segments';
import type { ClickSample, Edits, Segment, Zoom } from './types';

type Props = {
  duration: number;
  /** Playhead, in source time. */
  time: number;
  playing: boolean;
  /** Horizontal zoom of the timeline: 1 = whole video fits. */
  scale: number;
  edits: Edits;
  clicks: ClickSample[];
  selectedZoom: string | null;
  selectedSegment: string | null;
  onScale: (scale: number) => void;
  onSeek: (t: number) => void;
  onSegments: (segments: Segment[]) => void;
  onSelectSegment: (id: string | null) => void;
  onZooms: (zooms: Zoom[]) => void;
  onSelectZoom: (id: string | null) => void;
  onAddZoom: (t: number) => void;
};

const MIN_ZOOM = 0.5;
export const MAX_SCALE = 32;

/**
 * The timeline shows the edited video: kept segments sit back to back and cut ranges
 * take no space. Everything stored (segments, zooms, playhead) stays in source time;
 * positions are converted with editedTime/sourceTime at the edges.
 */
export function Timeline(props: Props) {
  const { duration, time, playing, scale, edits, clicks, selectedZoom, selectedSegment } = props;
  const { onScale, onSeek, onSegments, onSelectSegment, onZooms, onSelectZoom, onAddZoom } = props;
  const segs = edits.segments;
  const total = keptLength(segs);
  const ed = (t: number) => editedTime(segs, t);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pct = (e: number) => `${(e / Math.max(total, 0.001)) * 100}%`;

  /** Edited time under the pointer. */
  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(total, Math.max(0, ((clientX - r.left) / r.width) * total));
  };

  // ---------- zoom & scroll ----------
  // When the scale changes, keep one point of the timeline under the same pixel:
  // the mouse for ctrl+wheel, otherwise the playhead.
  const anchor = useRef<{ t: number; x: number } | null>(null);
  const lastScale = useRef(scale);
  const lastScroll = useRef(0);
  const head = ed(time);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || lastScale.current === scale || !total) return;
    const vw = el.clientWidth;
    const oldW = vw * lastScale.current;
    const a = anchor.current ?? { t: head, x: Math.min(Math.max(0, (head / total) * oldW - lastScroll.current), vw) };
    el.scrollLeft = (a.t / total) * vw * scale - a.x;
    lastScroll.current = el.scrollLeft;
    lastScale.current = scale;
    anchor.current = null;
  }, [scale]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        anchor.current = { t: timeAt(e.clientX), x: e.clientX - el.getBoundingClientRect().left };
        onScale(Math.min(MAX_SCALE, Math.max(1, scale * Math.exp(-e.deltaY * 0.0025))));
      } else if (scale > 1 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing || scale <= 1) return;
    const x = (head / total) * el.scrollWidth;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = x - el.clientWidth * 0.1;
  }, [head, playing, scale, total]);

  // ---------- dragging ----------
  /** Generic pointer drag helper, reporting the edited-time delta since pointerdown. */
  const drag = (e: React.PointerEvent, onMove: (dt: number, t: number) => void) => {
    e.stopPropagation();
    e.preventDefault();
    const t0 = timeAt(e.clientX);
    const move = (ev: PointerEvent) => onMove(timeAt(ev.clientX) - t0, timeAt(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const scrub = (e: React.PointerEvent) => {
    onSeek(sourceTime(segs, timeAt(e.clientX)));
    drag(e, (_dt, t) => onSeek(sourceTime(segs, t)));
  };

  // Zooms are dragged in edited time and stored back in source time.
  const moveZoom = (e: React.PointerEvent, z: Zoom, edge: 'start' | 'end' | 'body') => {
    onSelectZoom(z.id);
    onSelectSegment(null);
    const zs = ed(z.start);
    const ze = ed(z.end);
    const others = edits.zooms.filter((o) => o.id !== z.id).map((o) => ({ s: ed(o.start), e: ed(o.end) }));
    const prevEnd = Math.max(0, ...others.filter((o) => o.e <= zs + 1e-6).map((o) => o.e));
    const nextStart = Math.min(total, ...others.filter((o) => o.s >= ze - 1e-6).map((o) => o.s));
    drag(e, (dt) => {
      let s = zs;
      let en = ze;
      if (edge === 'start') s = Math.min(Math.max(prevEnd, zs + dt), ze - MIN_ZOOM);
      else if (edge === 'end') en = Math.max(Math.min(nextStart, ze + dt), zs + MIN_ZOOM);
      else {
        const len = ze - zs;
        s = Math.min(Math.max(prevEnd, zs + dt), nextStart - len);
        en = s + len;
      }
      const start = sourceTime(segs, s);
      const end = sourceTime(segs, en, true);
      onZooms(edits.zooms.map((o) => (o.id === z.id ? { ...o, start, end } : o)));
    });
  };

  // Trimming a segment edge changes its source range; the pieces after it ripple along.
  const trimEdge = (e: React.PointerEvent, seg: Segment, which: 'start' | 'end') => {
    onSelectSegment(seg.id);
    onSelectZoom(null);
    const i = segs.findIndex((s) => s.id === seg.id);
    const lo = i > 0 ? segs[i - 1].end : 0;
    const hi = i < segs.length - 1 ? segs[i + 1].start : duration;
    drag(e, (dt) => {
      const next =
        which === 'start'
          ? { ...seg, start: Math.min(Math.max(lo, seg.start + dt), seg.end - MIN_SEGMENT) }
          : { ...seg, end: Math.max(Math.min(hi, seg.end + dt), seg.start + MIN_SEGMENT) };
      onSegments(segs.map((s) => (s.id === seg.id ? next : s)));
      onSeek(which === 'start' ? next.start : next.end - 1e-3);
    });
  };

  // Ruler ticks sized to what is visible, not to the whole video.
  const visible = total / scale;
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120].find((s) => visible / s <= 14) ?? 300;
  const ticks = Array.from({ length: Math.floor(total / step + 1e-6) + 1 }, (_, i) => i * step);

  let acc = 0;
  const laidOut = segs.map((s) => {
    const at = acc;
    acc += s.end - s.start;
    return { seg: s, at };
  });

  return (
    <div className="timeline-scroll" ref={scrollRef} onScroll={(e) => (lastScroll.current = e.currentTarget.scrollLeft)}>
      <div className="timeline" ref={ref} style={{ width: `${scale * 100}%` }}>
        <div className="ruler" onPointerDown={scrub}>
          {ticks.map((t) => (
            <span key={t} className="tick" style={{ left: pct(t) }}>
              {formatTime(t, step < 1)}
            </span>
          ))}
        </div>

        <div className="track clip-track" onPointerDown={scrub}>
          {laidOut.map(({ seg: s, at }) => (
            <div
              key={s.id}
              className={`clip ${selectedSegment === s.id ? 'selected' : ''}`}
              style={{ left: pct(at), width: pct(s.end - s.start) }}
              onPointerDown={(e) => {
                onSelectSegment(s.id);
                onSelectZoom(null);
                scrub(e);
              }}
            >
              <span className="clip-label">
                <Icon name="scissors" size={12} /> {formatTime(s.end - s.start, true)}
              </span>
              <div className="handle left" onPointerDown={(e) => trimEdge(e, s, 'start')} />
              <div className="handle right" onPointerDown={(e) => trimEdge(e, s, 'end')} />
            </div>
          ))}
          {clicks
            .filter((c) => segmentAt(segs, c.t))
            .map((c, i) => (
              <span key={i} className="click-mark" style={{ left: pct(ed(c.t)) }} />
            ))}
        </div>

        <div
          className="track zoom-track"
          onPointerDown={() => onSelectZoom(null)}
          onDoubleClick={(e) => onAddZoom(sourceTime(segs, timeAt(e.clientX)))}
        >
          {edits.zooms.map((z) => {
            const zs = ed(z.start);
            const ze = ed(z.end);
            if (ze - zs < 0.05) return null; // entirely inside a cut
            return (
              <div
                key={z.id}
                className={`zoom-block ${selectedZoom === z.id ? 'selected' : ''}`}
                style={{ left: pct(zs), width: pct(ze - zs) }}
                onPointerDown={(e) => moveZoom(e, z, 'body')}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <div className="handle left" onPointerDown={(e) => moveZoom(e, z, 'start')} />
                <span>
                  <Icon name="zoom" size={12} /> {z.scale.toFixed(1)}×{z.follow ? ' · auto' : ''}
                </span>
                <div className="handle right" onPointerDown={(e) => moveZoom(e, z, 'end')} />
              </div>
            );
          })}
          {!edits.zooms.length && <span className="track-hint">Dois cliques para adicionar um zoom</span>}
        </div>

        <div className="playhead" style={{ left: pct(head) }}>
          <div className="playhead-knob" onPointerDown={scrub} />
        </div>
      </div>
    </div>
  );
}
