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
