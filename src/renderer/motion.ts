import type { ClickSample, CursorMotion, CursorSample, Edits, MotionPreset, Zoom } from './types';

/**
 * Motion engine: the drawn cursor and the camera (scale + focus point).
 *
 * Both are driven by damped springs (mass / stiffness / damping) that are simulated once
 * over the whole timeline and then sampled. Because the simulation is deterministic,
 * scrubbing, preview and export always show the exact same motion.
 */

/** `r` turns the picture in perspective (radians around its vertical axis); positive brings the left side closer. */
export type CameraFrame = { s: number; x: number; y: number; r: number };
type Spring = { mass: number; stiffness: number; damping: number };

const SIM_DT = 1 / 240;
const SAMPLE_DT = 1 / 120;
const PUNCH_LEN = 0.6;
const PUNCH_AMOUNT = 0.025;
const FOLLOW_SOFTNESS = 0.03; // width of the dead-zone edge, in normalized units
const FOLLOW_RATE = 5; // 1/s: how fast the target closes the gap past the dead zone
const LOOKAHEAD = 0.25; // s: the recording is complete, so the camera may anticipate

// Auto zooms: each click opens a range from just before it to a while after; ranges that
// overlap or sit close together become one zoom, so a burst of clicks is one steady shot.
const ZOOM_BEFORE = 0.3;
const ZOOM_AFTER = 2.5;
const ZOOM_FILL_GAP = 2.5;
const ZOOM_IGNORE_TAIL = 1; // clicks this close to the end do not zoom
const ZOOM_END_MARGIN = 0.8; // and zooms are released this long before the end
export const DEFAULT_ZOOM = 2;
/** How far a tilted zoom turns the picture. */
const TILT = (22 * Math.PI) / 180;

// Camera springs. "smooth" barely settles past critical damping (no overshoot);
// "snappy" settles faster with a hint of follow-through.
const CAMERA: Record<MotionPreset, Spring> = {
  smooth: { mass: 3, stiffness: 170, damping: 50 },
  snappy: { mass: 2.25, stiffness: 250, damping: 40 },
  slow: { mass: 3, stiffness: 110, damping: 42 },
};

// Cursor springs: how lazily the drawn cursor glides after the real one.
const CURSOR: Record<Exclude<CursorMotion, 'none'>, Spring> = {
  smooth: { mass: 3, stiffness: 470, damping: 70 },
  medium: { mass: 3, stiffness: 340, damping: 60 },
  rapid: { mass: 1, stiffness: 530, damping: 40 },
};

/** One semi-implicit Euler step of a damped spring pulling `x` towards `target`. */
function step(sp: Spring, x: number, v: number, target: number, dt: number): [number, number] {
  const a = (sp.stiffness * (target - x) - sp.damping * v) / sp.mass;
  v += a * dt;
  return [x + v * dt, v];
}

/** Cursor position (and opacity) at time t, linearly interpolated between samples. */
export function cursorAt(cursor: CursorSample[], t: number): { x: number; y: number; a: number } {
  if (!cursor.length) return { x: 0.5, y: 0.5, a: 1 };
  let lo = 0;
  let hi = cursor.length - 1;
  if (t <= cursor[0].t) return { ...cursor[0], a: cursor[0].a ?? 1 };
  if (t >= cursor[hi].t) return { ...cursor[hi], a: cursor[hi].a ?? 1 };
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cursor[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = cursor[lo];
  const b = cursor[hi];
  const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
  const aa = a.a ?? 1;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, a: aa + ((b.a ?? 1) - aa) * k };
}

const SHAKE = 0.0025; // normalized; ~5 px on a 1080p screen
const IDLE_FADE = 0.35;
const LOOP_LEN = 1.2;

/** Hold the cursor still through movements smaller than a few pixels (hand tremor). */
export function removeShakes(raw: CursorSample[], clicks: ClickSample[]): CursorSample[] {
  if (raw.length < 2) return raw;
  const clickTimes = clicks.map((c) => c.t);
  const out: CursorSample[] = [];
  let hold = raw[0];
  for (const p of raw) {
    // Never move a click off its target: let the path through right around clicks.
    const nearClick = clickTimes.some((t) => Math.abs(t - p.t) < 0.08);
    if (nearClick || Math.hypot(p.x - hold.x, p.y - hold.y) > SHAKE) hold = p;
    out.push({ t: p.t, x: hold.x, y: hold.y });
  }
  return out;
}

/**
 * Finishing touches on the drawn cursor path: fade it out while it sits still, and glide
 * it back to where it started at the end so the video loops seamlessly.
 */
export function finishCursor(
  path: CursorSample[],
  raw: CursorSample[],
  opts: { hideIdle: boolean; idleDelay: number; loop: boolean; duration: number },
): CursorSample[] {
  if (!path.length) return path;
  let out = path;
  if (opts.hideIdle && raw.length > 1) {
    // Time of the last real movement at or before each sample.
    const moves: number[] = [raw[0].t];
    for (let i = 1; i < raw.length; i++) {
      if (Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y) > SHAKE * 0.5) moves.push(raw[i].t);
    }
    let m = 0;
    out = out.map((p) => {
      while (m + 1 < moves.length && moves[m + 1] <= p.t) m++;
      const next = moves[m + 1] ?? Infinity;
      const idle = p.t - moves[m] - opts.idleDelay;
      // Fade out after the delay, and back in a moment before the next movement.
      const fade = Math.min(1, Math.max(0, idle / IDLE_FADE));
      const back = Math.min(1, Math.max(0, (next - p.t) / IDLE_FADE));
      return { ...p, a: 1 - Math.min(fade, back) };
    });
  }
  if (opts.loop) {
    const first = out[0];
    const from = opts.duration - LOOP_LEN;
    out = out.map((p) => {
      if (p.t < from) return p;
      const k = Math.min(1, (p.t - from) / LOOP_LEN);
      const e = k * k * (3 - 2 * k);
      return { ...p, x: p.x + (first.x - p.x) * e, y: p.y + (first.y - p.y) * e, a: Math.max(p.a ?? 1, e) };
    });
  }
  return out;
}

/**
 * The cursor as drawn by the editor: the recorded path run through a spring, so hand
 * jitter and abrupt stops turn into a glide. A spring trails a moving target by
 * damping/stiffness seconds, so it chases the path that far ahead in time: the drawn
 * cursor stays on top of the real one (and lands on clicks) instead of lagging.
 */
export function smoothCursor(raw: CursorSample[], motion: CursorMotion): CursorSample[] {
  if (motion === 'none' || raw.length < 2) return raw;
  const sp = CURSOR[motion];
  const lead = sp.damping / sp.stiffness;
  const end = raw[raw.length - 1].t;
  const out: CursorSample[] = [];
  let { x, y } = raw[0];
  let vx = 0;
  let vy = 0;
  const every = Math.round(SAMPLE_DT / SIM_DT);
  for (let i = 0; i * SIM_DT <= end; i++) {
    const t = i * SIM_DT;
    const p = cursorAt(raw, t + lead);
    [x, vx] = step(sp, x, vx, p.x, SIM_DT);
    [y, vy] = step(sp, y, vy, p.y, SIM_DT);
    if (i % every === 0) out.push({ t, x, y });
  }
  return out;
}

/**
 * Soft dead zone: the target drifts towards the cursor at a speed proportional to how
 * far the cursor is past the dead zone. Inside it the speed is ~0; the transition is a
 * softplus curve instead of a hard edge, so the camera never "catches" abruptly.
 */
function softFollow(target: number, cursor: number, dead: number, dt: number): number {
  const d = cursor - target;
  const over = Math.abs(d) - dead;
  const soft = Math.log1p(Math.exp(over / FOLLOW_SOFTNESS)) * FOLLOW_SOFTNESS; // softplus(over)
  return target + Math.sign(d) * Math.min(Math.abs(d), soft * FOLLOW_RATE * dt);
}

/** Build zoom ranges around the clicks, merging the ones that are close together. */
export function autoZooms(clicks: ClickSample[], duration: number, scale = DEFAULT_ZOOM): Zoom[] {
  const sorted = clicks
    .filter((c) => c.x >= 0 && c.x <= 1 && c.y >= 0 && c.y <= 1 && c.t < duration - ZOOM_IGNORE_TAIL)
    .sort((a, b) => a.t - b.t);
  const zooms: Zoom[] = [];
  for (const c of sorted) {
    const start = Math.max(0, c.t - ZOOM_BEFORE);
    const end = Math.min(duration - ZOOM_END_MARGIN, c.t + ZOOM_AFTER);
    if (end <= start) continue;
    const last = zooms[zooms.length - 1];
    if (last && start <= last.end + ZOOM_FILL_GAP) last.end = Math.max(last.end, end);
    else zooms.push({ id: crypto.randomUUID(), start, end, scale, follow: true, x: c.x, y: c.y });
  }
  return zooms;
}

/** The active zoom at t. Loupe zooms never move the camera, so they are skipped by default. */
export function zoomAt(zooms: Zoom[], t: number, kind: 'camera' | 'loupe' = 'camera'): Zoom | null {
  for (const z of zooms) if (!z.disabled && (z.kind ?? 'camera') === kind && t >= z.start && t < z.end) return z;
  return null;
}

/**
 * Simulate the camera. Focus is in normalized video space (0..1); scale is 1 = no zoom.
 * While zoomed and following, the camera tracks the drawn (smoothed) cursor through a
 * dead zone: it only re-targets when the cursor drifts near the edge of the shot.
 */
export function simulateCamera(
  edits: Pick<Edits, 'zooms' | 'motion' | 'clickPunch'>,
  rawCursor: CursorSample[],
  clicks: ClickSample[],
  duration: number,
): CameraFrame[] {
  const sp = CAMERA[edits.motion];
  const cursor = smoothCursor(rawCursor, 'smooth');
  const frames: CameraFrame[] = [];

  let s = 1;
  let vs = 0;
  let x = 0.5;
  let y = 0.5;
  let vx = 0;
  let vy = 0;
  let r = 0;
  let vr = 0;
  let tx = 0.5;
  let ty = 0.5;
  let activeZoom: Zoom | null = null;
  let nextClick = 0;
  const sortedClicks = [...clicks].sort((a, b) => a.t - b.t);

  const steps = Math.ceil(duration / SIM_DT) + 1;
  const every = Math.round(SAMPLE_DT / SIM_DT);

  for (let i = 0; i < steps; i++) {
    const t = i * SIM_DT;
    const z = zoomAt(edits.zooms, t);

    let snap = false;
    if (z !== activeZoom) {
      // Instant zooms cut straight in and out instead of animating.
      snap = !!(z?.instant || activeZoom?.instant);
      activeZoom = z;
      if (z) {
        // Entering a zoom: aim at where the action is.
        const p = z.follow ? cursorAt(cursor, z.start + ZOOM_BEFORE) : z;
        tx = p.x;
        ty = p.y;
      } else {
        tx = 0.5;
        ty = 0.5;
      }
    }

    // Optional "punch" on each click while zoomed: a short half-sine bump on the scale
    // target. The spring filters it, so velocity stays continuous (no kick).
    while (nextClick < sortedClicks.length && sortedClicks[nextClick].t <= t) nextClick++;
    let bump = 0;
    if (edits.clickPunch && z) {
      for (let c = nextClick - 1; c >= 0; c--) {
        const age = t - sortedClicks[c].t;
        if (age > PUNCH_LEN) break;
        bump += PUNCH_AMOUNT * Math.sin((Math.PI * age) / PUNCH_LEN);
      }
    }
    const targetScale = (z ? z.scale : 1) * (1 + bump);
    const targetRoll = z?.tilt === 'left' ? TILT : z?.tilt === 'right' ? -TILT : 0;

    if (z && z.follow) {
      // Follow a point slightly ahead in time: the camera starts moving as the hand does.
      const c = cursorAt(cursor, t + LOOKAHEAD * 0.5);
      // Dead zone: a share of the visible half-extent at the *target* scale.
      const dead = (0.5 / targetScale) * 0.35;
      tx = softFollow(tx, c.x, dead, SIM_DT);
      ty = softFollow(ty, c.y, dead, SIM_DT);
      // Safety net for fast flicks: never let the cursor get close to the frame edge.
      const limit = (0.5 / targetScale) * 0.8;
      if (Math.abs(c.x - tx) > limit) tx = c.x - Math.sign(c.x - tx) * limit;
      if (Math.abs(c.y - ty) > limit) ty = c.y - Math.sign(c.y - ty) * limit;
    }

    if (snap) {
      [s, x, y, r, vs, vx, vy, vr] = [targetScale, tx, ty, targetRoll, 0, 0, 0, 0];
    } else {
      [s, vs] = step(sp, s, vs, targetScale, SIM_DT);
      [x, vx] = step(sp, x, vx, tx, SIM_DT);
      [y, vy] = step(sp, y, vy, ty, SIM_DT);
      [r, vr] = step(sp, r, vr, targetRoll, SIM_DT);
    }

    if (i % every === 0) frames.push({ s, x, y, r });
  }
  return frames;
}

export function cameraAt(frames: CameraFrame[], t: number): CameraFrame {
  if (!frames.length) return { s: 1, x: 0.5, y: 0.5, r: 0 };
  const f = t / SAMPLE_DT;
  const i = Math.max(0, Math.min(frames.length - 1, Math.floor(f)));
  const j = Math.min(frames.length - 1, i + 1);
  const k = Math.min(1, Math.max(0, f - i));
  const a = frames[i];
  const b = frames[j];
  return { s: a.s + (b.s - a.s) * k, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, r: a.r + (b.r - a.r) * k };
}
