import type { Zoom } from './types';
import clickUrl from './media/click.wav';
import whooshUrl from './media/whoosh.wav';

/** Recorded sound effects, fetched once and decoded once per audio context. */
const files = new Map<string, Promise<ArrayBuffer>>();
const decoded = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer>>>();

function loadSample(ctx: BaseAudioContext, url: string): Promise<AudioBuffer> {
  let mine = decoded.get(ctx);
  if (!mine) decoded.set(ctx, (mine = new Map()));
  let buf = mine.get(url);
  if (!buf) {
    let data = files.get(url);
    if (!data) files.set(url, (data = fetch(url).then((r) => r.arrayBuffer())));
    // decodeAudioData detaches what it is given, so each context decodes its own copy.
    buf = data.then((d) => ctx.decodeAudioData(d.slice(0)));
    mine.set(url, buf);
  }
  return buf;
}

function playSample(ctx: AudioContext, dest: AudioNode, url: string, volume: number) {
  if (volume <= 0) return;
  loadSample(ctx, url).then((buf) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const out = ctx.createGain();
    out.gain.value = volume;
    src.connect(out).connect(dest);
    src.start();
  });
}

/** Decode the sounds that are switched on ahead of time, so the first one is not late. */
export function loadSounds(ctx: BaseAudioContext, on: { click: boolean; zoom: boolean }) {
  return Promise.all([on.click && loadSample(ctx, clickUrl), on.zoom && loadSample(ctx, whooshUrl)]);
}

/** The mouse-click sound. */
export const playClick = (ctx: AudioContext, dest: AudioNode, volume: number) => playSample(ctx, dest, clickUrl, volume);

/** The "whoosh" for zooming in. */
export const playWhoosh = (ctx: AudioContext, dest: AudioNode, volume: number) => playSample(ctx, dest, whooshUrl, volume);

/**
 * A soft "pop" for a tutorial step's selector and caption appearing: a short sine that
 * bends upward like a bubble, with a tiny tick on the attack. Synthesized, so it needs
 * no file and sounds the same in the preview and the export.
 */
export function playPop(ctx: AudioContext, dest: AudioNode, volume: number) {
  if (volume <= 0) return;
  const t = ctx.currentTime;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(volume * 0.8, t + 0.004);
  out.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
  out.connect(dest);

  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(420, t);
  body.frequency.exponentialRampToValueAtTime(980, t + 0.035);
  body.frequency.exponentialRampToValueAtTime(760, t + 0.11);
  body.connect(out);
  body.start(t);
  body.stop(t + 0.12);

  const tick = ctx.createOscillator();
  tick.type = 'triangle';
  tick.frequency.value = 2600;
  const tickEnv = ctx.createGain();
  tickEnv.gain.setValueAtTime(0.25, t);
  tickEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
  tick.connect(tickEnv).connect(out);
  tick.start(t);
  tick.stop(t + 0.015);
}

/** Clicks whose time falls in (from, to], for firing sounds as playback passes them. */
export function clicksBetween<T extends { t: number }>(clicks: T[], from: number, to: number): T[] {
  if (to <= from || to - from > 0.5) return [];
  return clicks.filter((c) => c.t > from && c.t <= to);
}

/** Moments a zoom begins, as cues for `clicksBetween`. */
export const zoomCues = (zooms: Zoom[]) => zooms.filter((z) => !z.disabled).map((z) => ({ t: z.start }));
