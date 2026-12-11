import type { Layout } from './render';
import type { Mask, Step, Zoom } from './types';

type Rect = { x: number; y: number; w: number; h: number };

type Props = {
  /** The video's place in the (unzoomed) preview, in CSS pixels. */
  box: Layout;
  mask: Mask | null;
  zoom: Zoom | null;
  /** A tutorial step, whose selector box can be moved and resized. */
  step?: Step | null;
  onMask: (patch: Partial<Mask>) => void;
  onZoom: (patch: Partial<Zoom>) => void;
  onStep?: (patch: Partial<Step>) => void;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const MIN = 0.03;

/** Direct manipulation over the preview: move/resize a mask or a step's selector, or place a fixed zoom's focus. */
export function StageOverlay({ box, mask, zoom, step, onMask, onZoom, onStep }: Props) {
  const toNorm = (dx: number, dy: number) => ({ x: dx / box.iw, y: dy / box.ih });

  const drag = (e: React.PointerEvent, onMove: (dx: number, dy: number) => void) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const d = toNorm(ev.clientX - x0, ev.clientY - y0);
      onMove(d.x, d.y);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const area = { left: box.ix, top: box.iy, width: box.iw, height: box.ih };

  /** A rectangle that moves when dragged and resizes from its corners. */
  const rectEditor = (m0: Rect, onRect: (r: Rect) => void, cls: string, tag: string) => {
    const move = (e: React.PointerEvent) =>
      drag(e, (dx, dy) => onRect({ ...m0, x: clamp(m0.x + dx, 0, 1 - m0.w), y: clamp(m0.y + dy, 0, 1 - m0.h) }));
    const resize = (e: React.PointerEvent, hx: -1 | 1, hy: -1 | 1) =>
      drag(e, (dx, dy) => {
        let { x, y, w, h } = m0;
        if (hx === 1) w = clamp(m0.w + dx, MIN, 1 - m0.x);
        else {
          x = clamp(m0.x + dx, 0, m0.x + m0.w - MIN);
          w = m0.x + m0.w - x;
        }
        if (hy === 1) h = clamp(m0.h + dy, MIN, 1 - m0.y);
        else {
          y = clamp(m0.y + dy, 0, m0.y + m0.h - MIN);
          h = m0.y + m0.h - y;
        }
        onRect({ x, y, w, h });
      });
    return (
      <div className="stage-overlay" style={area}>
        <div
          className={`mask-box ${cls}`}
          style={{ left: `${m0.x * 100}%`, top: `${m0.y * 100}%`, width: `${m0.w * 100}%`, height: `${m0.h * 100}%` }}
          onPointerDown={move}
        >
          {([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([hx, hy]) => (
            <span
              key={`${hx}${hy}`}
              className="mask-handle"
              style={{ [hx < 0 ? 'left' : 'right']: -6, [hy < 0 ? 'top' : 'bottom']: -6, cursor: hx === hy ? 'nwse-resize' : 'nesw-resize' }}
              onPointerDown={(e) => resize(e, hx, hy)}
            />
          ))}
          <span className="mask-tag">{tag} · arraste para mover</span>
        </div>
      </div>
    );
  };

  if (mask) return rectEditor(mask, (r) => onMask(r), mask.kind, mask.kind === 'blur' ? 'Desfoque' : 'Destaque');
  if (step && onStep) return rectEditor(step.box, (r) => onStep({ box: r }), 'step', 'Selecionador');

  if (zoom && !zoom.follow) {
    const z0 = zoom;
    // Click anywhere on the video to place the focus, or drag the dot.
    const place = (e: React.PointerEvent) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const x = clamp((e.clientX - r.left) / r.width, 0, 1);
      const y = clamp((e.clientY - r.top) / r.height, 0, 1);
      onZoom({ x, y });
      const start = { x, y };
      drag(e, (dx, dy) => onZoom({ x: clamp(start.x + dx, 0, 1), y: clamp(start.y + dy, 0, 1) }));
    };
    // The shot that zoom shows, as a frame around the focus.
    const fw = 1 / zoom.scale;
    const fx = clamp(z0.x - fw / 2, 0, 1 - fw);
    const fy = clamp(z0.y - fw / 2, 0, 1 - fw);
    return (
      <div className="stage-overlay focus-mode" style={area} onPointerDown={place}>
        {zoom.kind !== 'loupe' && <div className="focus-frame" style={{ left: `${fx * 100}%`, top: `${fy * 100}%`, width: `${fw * 100}%`, height: `${fw * 100}%` }} />}
        <span className="focus-dot" style={{ left: `${zoom.x * 100}%`, top: `${zoom.y * 100}%` }} />
        <span className="focus-hint">Clique ou arraste para escolher onde o zoom foca</span>
      </div>
    );
  }
  return null;
}
