import { useEffect, useRef, useState } from 'react';
import { formatTime } from './format';
import { Icon } from './icons';

/** Floating control bar shown while recording (excluded from capture). */
export function Bar() {
  const [now, setNow] = useState(() => Date.now());
  const [paused, setPaused] = useState(false);
  // Recorded time excludes paused stretches, since those start out cut.
  const clock = useRef({ start: Date.now(), pausedFor: 0, pausedAt: 0 });

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const togglePause = () => {
    const c = clock.current;
    if (paused) c.pausedFor += Date.now() - c.pausedAt;
    else c.pausedAt = Date.now();
    window.zinc.setPaused(!paused);
    setPaused(!paused);
  };

  // Pause shortcut / tray menu, routed here because the bar owns the clock.
  useEffect(() => window.zinc.onBarTogglePause(togglePause));

  const c = clock.current;
  const shown = ((paused ? c.pausedAt : now) - c.start - c.pausedFor) / 1000;

  return (
    <div className={`bar ${paused ? 'paused' : ''}`}>
      <span className="bar-dot" />
      <span className="bar-time">{formatTime(Math.max(0, shown))}</span>
      {paused && <span className="bar-state">Pausado</span>}
      <button className="bar-btn stop" onClick={() => window.zinc.requestStop()} title="Parar gravação">
        <Icon name="stop" /> Parar
      </button>
      <button className="bar-btn ghost" onClick={togglePause} title={paused ? 'Retomar' : 'Pausar'}>
        <Icon name={paused ? 'play' : 'pause'} />
      </button>
      <button className="bar-btn ghost" onClick={() => window.zinc.requestRestart()} title="Recomeçar gravação">
        <Icon name="restart" />
      </button>
      <button className="bar-btn ghost" onClick={() => window.zinc.toggleNotes()} title="Notas do apresentador">
        <Icon name="notes" />
      </button>
      <button className="bar-btn ghost" onClick={() => window.zinc.requestCancel()} title="Descartar">
        <Icon name="trash" />
      </button>
    </div>
  );
}

/** Speaker notes: a floating notepad (left out of the recording) with an optional prompter scroll. */
export function Notes() {
  const [text, setText] = useState(() => localStorage.getItem('zinc.notes') ?? '');
  const [speed, setSpeed] = useState(0);
  const [opacity, setOpacity] = useState(0.92);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem('zinc.notes', text);
    } catch {
      /* storage unavailable */
    }
  }, [text]);

  useEffect(() => {
    if (!speed) return;
    let last = performance.now();
    let id = 0;
    const tick = (now: number) => {
      if (ref.current) ref.current.scrollTop += ((now - last) / 1000) * speed * 18;
      last = now;
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [speed]);

  return (
    <div className="notes" style={{ opacity }}>
      <div className="notes-head">
        <Icon name="notes" size={14} />
        <strong>Notas</strong>
        <span className="transport-fill" />
        <label className="notes-ctl" title="Velocidade do teleprompter">
          <Icon name="play" size={11} />
          <input type="range" min={0} max={5} step={0.5} value={speed} style={{ '--pct': `${(speed / 5) * 100}%` } as React.CSSProperties} onChange={(e) => setSpeed(+e.target.value)} />
        </label>
        <label className="notes-ctl" title="Opacidade">
          <input type="range" min={0.3} max={1} step={0.05} value={opacity} style={{ '--pct': `${((opacity - 0.3) / 0.7) * 100}%` } as React.CSSProperties} onChange={(e) => setOpacity(+e.target.value)} />
        </label>
        <button className="icon-btn" onClick={() => window.close()} title="Fechar">
          <Icon name="close" size={12} />
        </button>
      </div>
      <textarea
        ref={ref}
        value={text}
        placeholder="Escreva suas notas aqui. Esta janela não aparece no vídeo."
        onChange={(e) => setText(e.target.value)}
      />
    </div>
  );
}

/** Dims the screen around the area being recorded. Click-through. */
export function Dim({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <div className="dim">
      <div className="dim-hole" style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }} />
    </div>
  );
}
