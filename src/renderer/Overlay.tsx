import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { loadPrefs } from './prefs';
import type { Crop } from './types';

type Info = { name: string | null; count: number; width: number; height: number; primary: boolean };

/** Monitor model ("DELL U2720Q") rather than a number: our order never matched Windows' numbering. */
function screenLabel(info: Info) {
  if (info.count <= 1) return 'Tela inteira';
  const name = info.name ?? (info.primary ? 'Tela principal' : 'Outra tela');
  return info.primary && info.name ? `${name} · principal` : name;
}

/** Full-screen picker shown on every display: hover a screen, or drag an area. */
export function Overlay({ mode, displayId }: { mode: 'screen' | 'area'; displayId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    window.zinc.displayInfo(displayId).then(setInfo);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && window.zinc.cancelPick();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [displayId]);

  const start = (crop?: Crop) => window.zinc.beginRecording({ kind: crop ? 'area' : 'screen', displayId, crop, ...loadPrefs() });

  if (mode === 'area') return <AreaPicker onConfirm={start} scale={info ? info.width / window.innerWidth : 1} />;

  return (
    <div className={`overlay-screen ${hover ? 'hover' : ''}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {hover && info && (
        <div className="overlay-card">
          <Icon name="monitor" size={28} />
          <strong>{screenLabel(info)}</strong>
          <span className="muted">
            {info.width} × {info.height}
          </span>
          <button className="btn primary big" onClick={() => start()}>
            <Icon name="record" /> Gravar esta tela
          </button>
          <span className="muted small">Esc para cancelar</span>
        </div>
      )}
    </div>
  );
}

type Rect = { x: number; y: number; w: number; h: number };

function AreaPicker({ onConfirm, scale }: { onConfirm: (crop: Crop) => void; scale: number }) {
  const [rect, setRect] = useState<Rect | null>(null);
  const [dragging, setDragging] = useState(false);
  const origin = useRef({ x: 0, y: 0 });

  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.area-actions')) return;
    origin.current = { x: e.clientX, y: e.clientY };
    setRect({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
    setDragging(true);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!dragging) return;
    const o = origin.current;
    setRect({ x: Math.min(o.x, e.clientX), y: Math.min(o.y, e.clientY), w: Math.abs(e.clientX - o.x), h: Math.abs(e.clientY - o.y) });
  };
  const up = () => {
    setDragging(false);
    if (rect && (rect.w < 40 || rect.h < 40)) setRect(null);
  };

  const confirm = () => {
    if (!rect) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    onConfirm({ x: rect.x / W, y: rect.y / H, w: rect.w / W, h: rect.h / H });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Enter' && confirm();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Keep the action buttons on screen: below the selection, or inside it near the bottom.
  const actionsBelow = rect && rect.y + rect.h + 64 < window.innerHeight;

  return (
    <div className="overlay-area" onPointerDown={down} onPointerMove={move} onPointerUp={up}>
      {!rect && <div className="area-hint">Arraste para selecionar a área · Esc para cancelar</div>}
      {rect && (
        <div className="area-rect" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
          <span className="area-size">
            {Math.round(rect.w * scale)} × {Math.round(rect.h * scale)}
          </span>
          {!dragging && (
            <div className={`area-actions ${actionsBelow ? 'below' : 'inside'}`}>
              <button className="btn ghost" onClick={() => setRect(null)}>
                Refazer
              </button>
              <button className="btn primary" onClick={confirm}>
                <Icon name="record" /> Gravar área
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
