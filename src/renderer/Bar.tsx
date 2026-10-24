import { useEffect, useState } from 'react';
import { formatTime } from './format';
import { Icon } from './icons';

/** Floating control bar shown while recording (excluded from capture). */
export function Bar() {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="bar">
      <span className="bar-dot" />
      <span className="bar-time">{formatTime((now - start) / 1000)}</span>
      <button className="bar-btn stop" onClick={() => window.zinc.requestStop()} title="Parar gravação">
        <Icon name="stop" /> Parar
      </button>
      <button className="bar-btn ghost" onClick={() => window.zinc.requestCancel()} title="Descartar">
        <Icon name="trash" />
      </button>
    </div>
  );
}
