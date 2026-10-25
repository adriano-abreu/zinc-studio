export function formatTime(sec: number, withTenths = false) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  const ss = Math.floor(r).toString().padStart(2, '0');
  return withTenths ? `${m}:${ss}.${Math.floor((r % 1) * 10)}` : `${m}:${ss}`;
}

export function formatDate(ms: number) {
  return new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Short length for timeline labels: "12s", "1m 23s". */
export function formatSpan(sec: number) {
  const s = Math.round(Math.max(0, sec));
  if (s < 60) return `${sec < 10 ? Math.max(0, sec).toFixed(1).replace(/\.0$/, '') : s}s`;
  return `${Math.floor(s / 60)}m ${(s % 60).toString().padStart(2, '0')}s`;
}
