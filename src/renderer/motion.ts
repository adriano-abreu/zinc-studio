import type { ClickSample, CursorMotion, CursorSample, Edits, MotionPreset, Zoom } from './types';

/**
 * Motion engine: the drawn cursor and the camera (scale + focus point).
 *
 * Both are driven by damped springs (mass / stiffness / damping) that are simulated once
 * over the whole timeline and then sampled. Because the simulation is deterministic,
 * scrubbing, preview and export always show the exact same motion.
 */

export type CameraFrame = { s: number; x: number; y: number };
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

/** Cursor position at time t, linearly interpolated between samples. */
export function cursorAt(cursor: CursorSample[], t: number): { x: number; y: number } {
  if (!cursor.length) return { x: 0.5, y: 0.5 };
  let lo = 0;
  let hi = cursor.length - 1;
  if (t <= cursor[0].t) return cursor[0];
  if (t >= cursor[hi].t) return cursor[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cursor[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = cursor[lo];
  const b = cursor[hi];
  const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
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

function zoomAt(zooms: Zoom[], t: number): Zoom | null {
  for (const z of zooms) if (t >= z.start && t < z.end) return z;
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

    if (z !== activeZoom) {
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

    [s, vs] = step(sp, s, vs, targetScale, SIM_DT);
    [x, vx] = step(sp, x, vx, tx, SIM_DT);
    [y, vy] = step(sp, y, vy, ty, SIM_DT);

    if (i % every === 0) frames.push({ s, x, y });
  }
  return frames;
}

export function cameraAt(frames: CameraFrame[], t: number): CameraFrame {
  if (!frames.length) return { s: 1, x: 0.5, y: 0.5 };
  const f = t / SAMPLE_DT;
  const i = Math.max(0, Math.min(frames.length - 1, Math.floor(f)));
  const j = Math.min(frames.length - 1, i + 1);
  const k = Math.min(1, Math.max(0, f - i));
  const a = frames[i];
  const b = frames[j];
  return { s: a.s + (b.s - a.s) * k, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}
