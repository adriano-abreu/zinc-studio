/**
 * A short mouse-click sound, synthesized (a filtered noise tick plus a low body), so the
 * same sound plays in the preview and gets mixed into the export.
 */
let noise: AudioBuffer | null = null;

export function playClick(ctx: AudioContext, dest: AudioNode, volume: number) {
  if (volume <= 0) return;
  if (!noise || noise.sampleRate !== ctx.sampleRate) {
    noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.03), ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 4);
  }
  const t = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.value = volume * 0.9;
  out.connect(dest);

  const tick = ctx.createBufferSource();
  tick.buffer = noise;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 3200;
  band.Q.value = 0.9;
  tick.connect(band).connect(out);
  tick.start(t);

  const body = ctx.createOscillator();
  body.frequency.setValueAtTime(180, t);
  body.frequency.exponentialRampToValueAtTime(70, t + 0.04);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.5, t);
  env.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  body.connect(env).connect(out);
  body.start(t);
  body.stop(t + 0.06);
}

/** Clicks whose time falls in (from, to], for firing sounds as playback passes them. */
export function clicksBetween<T extends { t: number }>(clicks: T[], from: number, to: number): T[] {
  if (to <= from || to - from > 0.5) return [];
  return clicks.filter((c) => c.t > from && c.t <= to);
}
