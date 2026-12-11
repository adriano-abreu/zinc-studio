import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { formatSpan, formatTime } from './format';
import { Icon } from './icons';
import { editedTime, keptLength, mergeWith, MIN_SEGMENT, musicSpan, segLength, segmentAt, sourceTime } from './segments';
import { activeSteps } from './tutorial';
import type { ClickSample, Edits, Mask, Music, Segment, Zoom } from './types';

export type Selection = { kind: 'zoom' | 'segment' | 'mask' | 'step' | 'music'; id: string } | null;

type Props = {
  duration: number;
  /** Playhead, in source time. */
  time: number;
  playing: boolean;
  /** Horizontal zoom of the timeline: 1 = whole video fits. */
  scale: number;
  edits: Edits;
  clicks: ClickSample[];
  /** Audio peaks over the whole source, 0..1. */
  peaks: Float32Array | null;
  /** The background music's peaks and length in seconds, once it is decoded. */
  musicWave: { peaks: Float32Array | null; duration: number } | null;
  selection: Selection;
  onScale: (scale: number) => void;
  onSeek: (t: number) => void;
  onSegments: (segments: Segment[]) => void;
  onZooms: (zooms: Zoom[]) => void;
  onMasks: (masks: Mask[]) => void;
  onMusic: (music: Music) => void;
  onSelect: (s: Selection) => void;
  onAddZoom: (t: number) => void;
  onAddMask: (t: number) => void;
  onContext: (s: NonNullable<Selection>, x: number, y: number) => void;
};

const MIN_BLOCK = 0.5;
export const MAX_SCALE = 32;

type Block = { id: string; start: number; end: number };

/**
 * The timeline shows the edited video: kept segments sit back to back and cut ranges
 * take no space. Everything stored (segments, zooms, playhead) stays in source time;
 * positions are converted with editedTime/sourceTime at the edges.
 */
export function Timeline(props: Props) {
  const { duration, time, playing, scale, edits, clicks, selection, peaks } = props;
  const { onScale, onSeek, onSegments, onZooms, onMasks, onMusic, onSelect, onAddZoom, onAddMask, onContext } = props;
  const segs = edits.segments;
  const total = keptLength(segs);
  const ed = (t: number) => editedTime(segs, t);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pct = (e: number) => `${(e / Math.max(total, 0.001)) * 100}%`;
  const isSel = (kind: NonNullable<Selection>['kind'], id: string) => selection?.kind === kind && selection.id === id;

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
    if (e.button !== 0) return;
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
    if (e.button !== 0) return;
    onSeek(sourceTime(segs, timeAt(e.clientX)));
    drag(e, (_dt, t) => onSeek(sourceTime(segs, t)));
  };

  // Zooms and masks are dragged in edited time and stored back in source time; blocks
  // on the same track never overlap.
  function moveBlock<T extends Block>(e: React.PointerEvent, list: T[], b: T, edge: 'start' | 'end' | 'body', apply: (next: T[]) => void) {
    const bs = ed(b.start);
    const be = ed(b.end);
    const others = list.filter((o) => o.id !== b.id).map((o) => ({ s: ed(o.start), e: ed(o.end) }));
    const prevEnd = Math.max(0, ...others.filter((o) => o.e <= bs + 1e-6).map((o) => o.e));
    const nextStart = Math.min(total, ...others.filter((o) => o.s >= be - 1e-6).map((o) => o.s));
    drag(e, (dt) => {
      let s = bs;
      let en = be;
      if (edge === 'start') s = Math.min(Math.max(prevEnd, bs + dt), be - MIN_BLOCK);
      else if (edge === 'end') en = Math.max(Math.min(nextStart, be + dt), bs + MIN_BLOCK);
      else {
        const len = be - bs;
        s = Math.min(Math.max(prevEnd, bs + dt), nextStart - len);
        en = s + len;
      }
      const start = sourceTime(segs, s);
      const end = sourceTime(segs, en, true);
      apply(list.map((o) => (o.id === b.id ? { ...o, start, end } : o)));
    });
  }

  // The music lives in edited time already. Dragging it moves the whole block; once the
  // block meets an edge of the video the song slides under it instead, which picks the
  // part of the song that plays. The left edge trims the front of the song (the offset
  // follows), the right edge sets where it stops.
  const moveMusic = (e: React.PointerEvent, m: Music, edge: 'start' | 'end' | 'body') => {
    onSelect({ kind: 'music', id: 'music' });
    const { start, end, offset } = musicSpan(m, total);
    drag(e, (dt) => {
      let s = start;
      let en = end;
      let off = offset;
      if (edge === 'start') {
        s = Math.min(Math.max(0, start - offset, start + dt), end - MIN_BLOCK);
        off = offset + (s - start);
      } else if (edge === 'end') en = Math.max(Math.min(total, end + dt), start + MIN_BLOCK);
      else {
        const len = end - start;
        s = start + dt;
        if (s < 0) {
          off = offset - s;
          s = 0;
        } else if (s + len > total) {
          off = Math.max(0, offset - (s + len - total));
          s = total - len;
        }
        en = s + len;
      }
      // Reaching the end of the video means "until the end", so it keeps up with later cuts.
      onMusic({ ...m, start: s, end: en >= total - 0.02 ? undefined : en, offset: off });
    });
  };

  // Trimming a segment edge changes its source range; the pieces after it ripple along.
  const trimEdge = (e: React.PointerEvent, seg: Segment, which: 'start' | 'end') => {
    onSelect({ kind: 'segment', id: seg.id });
    const i = segs.findIndex((s) => s.id === seg.id);
    const lo = i > 0 ? segs[i - 1].end : 0;
    const hi = i < segs.length - 1 ? segs[i + 1].start : duration;
    const speed = seg.speed ?? 1;
    drag(e, (dt) => {
      const d = dt * speed;
      const next =
        which === 'start'
          ? { ...seg, start: Math.min(Math.max(lo, seg.start + d), seg.end - MIN_SEGMENT) }
          : { ...seg, end: Math.max(Math.min(hi, seg.end + d), seg.start + MIN_SEGMENT) };
      onSegments(segs.map((s) => (s.id === seg.id ? next : s)));
      onSeek(which === 'start' ? next.start : next.end - 1e-3);
    });
  };

  const context = (s: NonNullable<Selection>) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onSelect(s);
    onContext(s, e.clientX, e.clientY);
  };

  // Ruler ticks sized to what is visible, not to the whole video.
  const visible = total / scale;
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120].find((s) => visible / s <= 14) ?? 300;
  const ticks = Array.from({ length: Math.floor(total / step + 1e-6) + 1 }, (_, i) => i * step);

  let acc = 0;
  const laidOut = segs.map((s) => {
    const at = acc;
    acc += segLength(s);
    return { seg: s, at };
  });

  // A scissors pin wherever something was cut: trimmed ends and every seam between pieces.
  // Double-clicking one brings back what was cut there.
  type Cut = { key: string; at: number; restore: () => Segment[] | null };
  const cuts: Cut[] = [];
  if (segs.length) {
    const first = segs[0];
    const last = segs[segs.length - 1];
    if (first.start > 0.05) cuts.push({ key: 'start', at: 0, restore: () => segs.map((o) => (o.id === first.id ? { ...o, start: 0 } : o)) });
    laidOut.slice(1).forEach(({ seg, at }) => cuts.push({ key: seg.id, at, restore: () => mergeWith(segs, seg.id, -1) }));
    if (last.end < duration - 0.05) cuts.push({ key: 'end', at: total, restore: () => segs.map((o) => (o.id === last.id ? { ...o, end: duration } : o)) });
  }

  const blocks = <T extends Block>(list: T[], kind: 'zoom' | 'mask', apply: (next: T[]) => void, label: (b: T) => React.ReactNode, disabled: (b: T) => boolean) =>
    list.map((b) => {
      const bs = ed(b.start);
      const be = ed(b.end);
      if (be - bs < 0.05) return null; // entirely inside a cut
      return (
        <div
          key={b.id}
          className={`block ${kind}-block ${isSel(kind, b.id) ? 'selected' : ''} ${disabled(b) ? 'disabled' : ''}`}
          style={{ left: pct(bs), width: pct(be - bs) }}
          onPointerDown={(e) => {
            onSelect({ kind, id: b.id });
            moveBlock(e, list, b, 'body', apply);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={context({ kind, id: b.id })}
        >
          <div className="handle left" onPointerDown={(e) => { onSelect({ kind, id: b.id }); moveBlock(e, list, b, 'start', apply); }} />
          <span>{label(b)}</span>
          <div className="handle right" onPointerDown={(e) => { onSelect({ kind, id: b.id }); moveBlock(e, list, b, 'end', apply); }} />
        </div>
      );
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
              className={`clip ${isSel('segment', s.id) ? 'selected' : ''}`}
              style={{ left: pct(at), width: pct(segLength(s)) }}
              onPointerDown={(e) => {
                onSelect({ kind: 'segment', id: s.id });
                scrub(e);
              }}
              onContextMenu={context({ kind: 'segment', id: s.id })}
            >
              {peaks && <Waveform peaks={peaks} duration={duration} start={s.start} end={s.end} />}
              <span className="clip-label">
                <span className="clip-title">Clipe</span>
                <span className="clip-meta">
                  {formatSpan(segLength(s))}
                  <span className="clip-speed">
                    <Icon name="timer" size={11} /> {s.speed ?? 1}×
                  </span>
                  {(s.volume ?? 1) === 0 && <em className="clip-badge">mudo</em>}
                  {s.hideCursor && <em className="clip-badge">sem cursor</em>}
                </span>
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
          {activeSteps(edits).map((s, i) => (
            <button
              key={s.id}
              className={`step-pin ${isSel('step', s.id) ? 'on' : ''}`}
              style={{ left: pct(ed(s.t)) }}
              title={`Passo ${i + 1}`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                onSelect({ kind: 'step', id: s.id });
                onSeek(s.t);
              }}
            >
              {i + 1}
            </button>
          ))}
          {cuts.map((c) => (
            <div
              key={c.key}
              className={`cut-pin ${c.key === 'start' ? 'at-start' : c.key === 'end' ? 'at-end' : ''}`}
              style={{ left: pct(c.at) }}
              title="Corte · dois cliques para desfazer"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                onSeek(sourceTime(segs, c.at));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                const next = c.restore();
                if (next) onSegments(next);
              }}
            >
              <span className="cut-balloon">
                <Icon name="scissors" size={10} />
              </span>
            </div>
          ))}
        </div>

        <div
          className="track zoom-track"
          onPointerDown={(e) => e.button === 0 && onSelect(null)}
          onDoubleClick={(e) => onAddZoom(sourceTime(segs, timeAt(e.clientX)))}
        >
          {blocks(edits.zooms, 'zoom', onZooms, (z) => (
            <>
              <span className="block-title">{z.kind === 'loupe' ? 'Lupa' : 'Zoom'}</span>
              <span className="block-meta">
                <Icon name="search" size={11} /> {+z.scale.toFixed(1)}×
                <Icon name="mouse" size={11} /> {z.follow ? 'Auto' : 'Fixo'}
                {z.instant && <> · corte</>}
              </span>
            </>
          ), (z) => !!z.disabled)}
          {!edits.zooms.length && <span className="track-hint">Dois cliques para adicionar um zoom</span>}
        </div>

        <div
          className="track mask-track"
          onPointerDown={(e) => e.button === 0 && onSelect(null)}
          onDoubleClick={(e) => onAddMask(sourceTime(segs, timeAt(e.clientX)))}
        >
          {blocks(edits.masks, 'mask', onMasks, (m) => (
            <>
              <span className="block-title">Máscara</span>
              <span className="block-meta">
                <Icon name={m.kind === 'blur' ? 'eye-off' : 'mask'} size={11} /> {m.kind === 'blur' ? 'Desfoque' : 'Destaque'}
              </span>
            </>
          ), (m) => !!m.disabled)}
          {!edits.masks.length && <span className="track-hint">Dois cliques para adicionar uma máscara (desfoque ou destaque)</span>}
        </div>

        {edits.music && (() => {
          const m = edits.music;
          const span = musicSpan(m, total);
          return (
            <div className="track music-track" onPointerDown={(e) => e.button === 0 && onSelect(null)}>
              {props.musicWave?.peaks && (() => {
                // Faded, outside the block: the part trimmed off the front, and what would play past its end.
                const wave = props.musicWave as { peaks: Float32Array; duration: number };
                const headFrom = Math.max(0, span.start - span.offset);
                return (
                  <>
                    {span.start - headFrom > 0.05 && (
                      <div className="music-ghost" style={{ left: pct(headFrom), width: pct(span.start - headFrom) }}>
                        <MusicWave wave={wave} offset={span.offset - (span.start - headFrom)} length={span.start - headFrom} />
                      </div>
                    )}
                    {total - span.end > 0.05 && (
                      <div className="music-ghost" style={{ left: pct(span.end), width: pct(total - span.end) }}>
                        <MusicWave wave={wave} offset={span.offset + (span.end - span.start)} length={total - span.end} />
                      </div>
                    )}
                  </>
                );
              })()}
              <div
                className={`block music-block ${isSel('music', 'music') ? 'selected' : ''}`}
                style={{ left: pct(span.start), width: pct(span.end - span.start) }}
                onPointerDown={(e) => moveMusic(e, m, 'body')}
                onDoubleClick={(e) => e.stopPropagation()}
                onContextMenu={context({ kind: 'music', id: 'music' })}
              >
                {props.musicWave?.peaks && <MusicWave wave={props.musicWave as { peaks: Float32Array; duration: number }} offset={span.offset} length={span.end - span.start} />}
                <div className="handle left" onPointerDown={(e) => moveMusic(e, m, 'start')} />
                <span>
                  <span className="block-title">Música</span>
                  <span className="block-meta">
                    <Icon name="music" size={11} /> {m.name}
                  </span>
                </span>
                <div className="handle right" onPointerDown={(e) => moveMusic(e, m, 'end')} />
              </div>
            </div>
          );
        })()}

        <div className="playhead" style={{ left: pct(head) }}>
          <div className="playhead-knob" onPointerDown={scrub} />
        </div>
      </div>
    </div>
  );
}

/** The song under the music block: from `offset`, looping when the song runs out. */
function MusicWave({ wave, offset, length }: { wave: { peaks: Float32Array; duration: number }; offset: number; length: number }) {
  const d = useMemo(() => {
    const { peaks, duration } = wave;
    const n = Math.max(1, Math.min(600, Math.round(length * 20)));
    let path = '';
    for (let i = 0; i < n; i++) {
      const a = offset + (i / n) * length;
      const b = offset + ((i + 1) / n) * length;
      let m = 0;
      for (let t = a; t < b; t += duration / peaks.length) m = Math.max(m, peaks[Math.floor(((t % duration) / duration) * peaks.length)] ?? 0);
      const h = Math.max(2, Math.sqrt(m) * 80);
      path += `M${i + 0.15} 100V${100 - h}h0.7V100Z`;
    }
    return { path, n };
  }, [wave, offset, length]);
  return (
    <svg className="waveform" viewBox={`0 0 ${d.n} 100`} preserveAspectRatio="none" aria-hidden>
      <path d={d.path} />
    </svg>
  );
}

/** Audio peaks of one segment's source range, drawn as bars rising from the bottom. */
function Waveform({ peaks, duration, start, end }: { peaks: Float32Array; duration: number; start: number; end: number }) {
  const d = useMemo(() => {
    const a = Math.floor((start / duration) * peaks.length);
    const b = Math.max(a + 1, Math.ceil((end / duration) * peaks.length));
    const n = Math.min(600, b - a);
    let path = '';
    for (let i = 0; i < n; i++) {
      let m = 0;
      const from = a + Math.floor((i / n) * (b - a));
      const to = a + Math.floor(((i + 1) / n) * (b - a));
      for (let j = from; j < Math.max(to, from + 1); j++) m = Math.max(m, peaks[j] ?? 0);
      const h = Math.max(2, Math.sqrt(m) * 92);
      path += `M${i + 0.15} 100V${100 - h}h0.7V100Z`;
    }
    return { path, n };
  }, [peaks, duration, start, end]);
  return (
    <svg className="waveform" viewBox={`0 0 ${d.n} 100`} preserveAspectRatio="none" aria-hidden>
      <path d={d.path} />
    </svg>
  );
}
