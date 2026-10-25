import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';

export function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h3>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Slider(props: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; disabled?: boolean }) {
  const pct = ((props.value - props.min) / (props.max - props.min)) * 100;
  return (
    <label className={`slider ${props.disabled ? 'disabled' : ''}`}>
      <span className="label">{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        disabled={props.disabled}
        style={{ '--pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => props.onChange(+e.target.value)}
      />
      <span className="value">{props.format(props.value)}</span>
    </label>
  );
}

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="toggle row" title={hint}>
      <span className="label">{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" />
    </label>
  );
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: { label?: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const control = (
    <div className="segmented small">
      {options.map(([k, l]) => (
        <button key={String(k)} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
  if (!label) return control;
  return (
    <div className="row">
      <span className="label">{label}</span>
      {control}
    </div>
  );
}

export function ColorInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="row color-input">
      <span className="label">{label}</span>
      <span className="color-chip" style={{ background: value }}>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
      </span>
    </label>
  );
}

// ---------- context menu ----------

export type MenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; hint?: string } | 'sep';
export type MenuState = { x: number; y: number; items: MenuItem[] } | null;

export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', key);
    };
  }, [menu, onClose]);
  // Keep the menu on screen.
  useEffect(() => {
    if (!menu || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(menu.x, innerWidth - r.width - 8), y: Math.min(menu.y, innerHeight - r.height - 8) });
  }, [menu]);
  if (!menu) return null;
  return (
    <div ref={ref} className="context-menu" style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? 'visible' : 'hidden' }}>
      {menu.items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className={`menu-item ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onClick();
            }}
          >
            <span>{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}

// ---------- confirm dialog ----------

// Without onConfirm it is a plain notice with a single OK button.
export type ConfirmState = { title: string; message?: string; confirmLabel?: string; danger?: boolean; onConfirm?: () => void } | null;

export function ConfirmDialog({ confirm, onClose }: { confirm: ConfirmState; onClose: () => void }) {
  useEffect(() => {
    if (!confirm) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [confirm, onClose]);
  if (!confirm) return null;
  return (
    <div className="overlay" onPointerDown={onClose}>
      <div className="dialog confirm-dialog" role="alertdialog" onPointerDown={(e) => e.stopPropagation()}>
        <h2>{confirm.title}</h2>
        {confirm.message && <p className="muted">{confirm.message}</p>}
        <div className="dialog-actions">
          {confirm.onConfirm && (
            <button className="btn ghost" onClick={onClose}>
              Cancelar
            </button>
          )}
          <button
            autoFocus
            className={`btn primary ${confirm.danger ? 'danger' : ''}`}
            onClick={() => {
              onClose();
              confirm.onConfirm?.();
            }}
          >
            {confirm.confirmLabel ?? (confirm.onConfirm ? 'Confirmar' : 'OK')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- command palette ----------

export type Command = { id: string; label: string; group: string; hint?: string; run: () => void };

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const list = useMemo(() => {
    const words = q.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/).filter(Boolean);
    return commands.filter((c) => {
      const s = `${c.group} ${c.label}`.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
      return words.every((w) => s.includes(w));
    });
  }, [q, commands]);
  useEffect(() => setI(0), [q]);
  const run = (c?: Command) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <div className="overlay palette-overlay" onPointerDown={onClose}>
      <div className="palette" onPointerDown={(e) => e.stopPropagation()}>
        <div className="palette-search">
          <Icon name="search" />
          <input
            autoFocus
            value={q}
            placeholder="Digite um comando…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setI((v) => Math.min(list.length - 1, v + 1));
              else if (e.key === 'ArrowUp') setI((v) => Math.max(0, v - 1));
              else if (e.key === 'Enter') run(list[i]);
              else if (e.key === 'Escape') onClose();
              else return;
              e.preventDefault();
            }}
          />
        </div>
        <div className="palette-list">
          {list.map((c, k) => (
            <button key={c.id} className={`palette-item ${k === i ? 'on' : ''}`} onMouseEnter={() => setI(k)} onClick={() => run(c)}>
              <span className="muted small">{c.group}</span>
              <span>{c.label}</span>
              {c.hint && <kbd>{c.hint}</kbd>}
            </button>
          ))}
          {!list.length && <p className="muted small palette-empty">Nenhum comando encontrado</p>}
        </div>
      </div>
    </div>
  );
}
