import { useEffect, useState } from 'react';

/** Big centered countdown before recording starts (excluded from capture, click-through). */
export function Countdown({ seconds }: { seconds: number }) {
  const [n, setN] = useState(seconds);

  useEffect(() => {
    if (n <= 0) return;
    const id = setTimeout(() => setN(n - 1), 1000);
    return () => clearTimeout(id);
  }, [n]);

  return <div className="countdown-bubble">{n > 0 && <span key={n}>{n}</span>}</div>;
}
