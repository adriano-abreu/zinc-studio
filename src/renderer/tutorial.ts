import type { Layout } from './render';
import { segmentAt } from './segments';
import type { ClickSample, Edits, Step, Tutorial } from './types';

/**
 * Tutorial mode. Every animation here is a pure function of the source time `t`. No wall
 * clock, no randomness, so the preview and the export draw exactly the same frames.
 */

export const DEFAULT_TUTORIAL: Tutorial = {
  enabled: true,
  steps: [],
  selector: true,
  dim: 0.5,
  caption: true,
  popSound: true,
  popVolume: 0.5,
};

const ACCENT = '#2f6bff';
const ACCENT_RGB = '47,107,255';
const FONT = `'Segoe UI Variable Display', 'Segoe UI', sans-serif`;

/** The selector and caption come in this long before the click, so the step plays in before the action. */
const STEP_LEAD = 0.7;
/** How long the selector and caption stay after the click. */
const STEP_HOLD = 1.6;
/** Clicks closer than this belong to the same step (double clicks, quick retries). */
const STEP_MERGE = 0.8;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const seg = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const eio = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const eout = (x: number) => 1 - (1 - x) ** 3;
const eback = (x: number) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2;

// ---------- steps ----------

/** One step per click, merging clicks that land in quick succession. */
export function autoSteps(clicks: ClickSample[], duration: number): Step[] {
  const steps: Step[] = [];
  const sorted = clicks.filter((c) => c.x >= 0 && c.x <= 1 && c.y >= 0 && c.y <= 1 && c.t < duration - 0.3).sort((a, b) => a.t - b.t);
  for (const c of sorted) {
    const last = steps[steps.length - 1];
    if (last && c.t - last.t < STEP_MERGE) continue;
    const w = 0.14;
    const h = 0.08;
    steps.push({
      id: crypto.randomUUID(),
      t: c.t,
      box: { x: Math.min(1 - w, Math.max(0, c.x - w / 2)), y: Math.min(1 - h, Math.max(0, c.y - h / 2)), w, h },
      caption: '',
    });
  }
  return steps;
}

/** Steps that show up: switched on and inside a kept segment, in time order. */
export function activeSteps(edits: Edits): Step[] {
  const tu = edits.tutorial;
  if (!tu?.enabled) return [];
  return tu.steps.filter((s) => !s.disabled && segmentAt(edits.segments, s.t)).sort((a, b) => a.t - b.t);
}

export const stepCaption = (s: Step, index: number) => s.caption.trim() || `Passo ${index + 1}`;

// ---------- selector and caption ----------

type Window = { step: Step; index: number; from: number; to: number };

/** When each step's selector and caption are on screen, in source time. */
export function stepWindows(edits: Edits): Window[] {
  const steps = activeSteps(edits);
  return steps.map((step, index) => {
    const next = steps[index + 1];
    const from = step.t - STEP_LEAD;
    const to = Math.min(step.t + STEP_HOLD, next ? next.t - STEP_LEAD : Infinity);
    return { step, index, from, to };
  });
}

/** Moments a step's selector or caption pops up, as cues for `clicksBetween`. */
export function popCues(edits: Edits): { t: number }[] {
  const tu = edits.tutorial;
  // Steps created before the option existed have it unset, which counts as on.
  if (!tu?.enabled || tu.popSound === false || !(tu.selector || tu.caption)) return [];
  return stepWindows(edits).map((w) => ({ t: w.from }));
}

/**
 * The selector: the rest of the video dims and an accent outline draws itself around
 * what is about to be clicked. Drawn inside the scene, so it follows the camera.
 */
export function drawSelector(ctx: CanvasRenderingContext2D, L: Layout, edits: Edits, t: number, camScale: number) {
  const tu = edits.tutorial;
  if (!tu?.enabled || !tu.selector) return;
  for (const w of stepWindows(edits)) {
    if (t < w.from || t > w.to) continue;
    const k = clamp01(Math.min((t - w.from) / 0.3, (w.to - t) / 0.3));
    if (k <= 0) continue;
    const b = w.step.box;
    const pad = L.unit * 0.006;
    const x = L.ix + b.x * L.iw - pad;
    const y = L.iy + b.y * L.ih - pad;
    const bw = b.w * L.iw + pad * 2;
    const bh = b.h * L.ih + pad * 2;
    const r = Math.min(bw, bh) * 0.18;

    ctx.save();
    if (tu.dim > 0) {
      ctx.beginPath();
      ctx.rect(L.ix, L.iy, L.iw, L.ih);
      ctx.roundRect(x, y, bw, bh, r);
      ctx.fillStyle = `rgba(0,0,0,${0.85 * tu.dim * k})`;
      ctx.fill('evenodd');
    }
    // The outline traces itself around the target, then stays until the step ends.
    const prog = eio(seg(t, w.step.t - 0.6, w.step.t - 0.1));
    if (prog > 0) {
      const perim = 2 * (bw + bh) - (8 - 2 * Math.PI) * r;
      const lw = (L.unit * 0.004) / camScale;
      ctx.beginPath();
      ctx.roundRect(x, y, bw, bh, r);
      ctx.setLineDash([perim * prog, perim]);
      ctx.lineCap = 'round';
      ctx.lineWidth = lw * 3.2;
      ctx.strokeStyle = `rgba(${ACCENT_RGB},${0.25 * k})`;
      ctx.stroke();
      ctx.lineWidth = lw;
      ctx.strokeStyle = `rgba(120,170,255,${k})`;
      ctx.shadowColor = `rgba(${ACCENT_RGB},${0.8 * k})`;
      ctx.shadowBlur = lw * 4 * camScale;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** A pill at the bottom that grows out of a numbered circle and types in the step's caption. */
export function drawCaption(ctx: CanvasRenderingContext2D, W: number, H: number, edits: Edits, t: number) {
  const tu = edits.tutorial;
  if (!tu?.enabled || !tu.caption) return;
  const unit = Math.min(W, H);
  for (const w of stepWindows(edits)) {
    if (t < w.from || t > w.to) continue;
    const u = t - w.from;
    const fade = clamp01((w.to - t) / 0.3);
    const grow = eback(seg(u, 0, 0.25));
    const p = eio(seg(u, 0.05, 0.5));
    if (grow <= 0 || fade <= 0) continue;
    const text = stepCaption(w.step, w.index);
    const num = String(w.index + 1).padStart(2, '0');
    const fs = unit * 0.028;
    const h = unit * 0.06;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.font = `500 ${fs}px ${FONT}`;
    const full = h + unit * 0.012 + ctx.measureText(text).width + unit * 0.03;
    const wcur = h + (full - h) * p;
    const x0 = W / 2 - wcur / 2;
    const cy = H - unit * 0.075;
    const hh = (h / 2) * grow;
    ctx.beginPath();
    ctx.roundRect(x0, cy - hh, wcur, hh * 2, hh);
    ctx.fillStyle = 'rgba(15,18,28,0.72)';
    ctx.fill();
    ctx.lineWidth = Math.max(1, unit * 0.0015);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.stroke();
    const rr = (h / 2 - unit * 0.006) * grow;
    const ccx = x0 + h / 2;
    ctx.beginPath();
    ctx.arc(ccx, cy, Math.max(0, rr), 0, Math.PI * 2);
    ctx.fillStyle = ACCENT;
    ctx.fill();
    ctx.textBaseline = 'middle';
    if (grow > 0.6) {
      ctx.font = `750 ${fs * 0.78}px ${FONT}`;
      ctx.fillStyle = `rgba(255,255,255,${seg(grow, 0.6, 1)})`;
      ctx.fillText(num, ccx - ctx.measureText(num).width / 2, cy + fs * 0.03);
    }
    ctx.font = `500 ${fs}px ${FONT}`;
    let tx = x0 + h + unit * 0.006;
    [...text].forEach((ch, i) => {
      const a = seg(u, 0.35 + i * 0.012, 0.65 + i * 0.012);
      const cw = ctx.measureText(ch).width;
      if (a > 0 && tx + cw < x0 + wcur) {
        ctx.fillStyle = `rgba(255,255,255,${a})`;
        ctx.fillText(ch, tx, cy + fs * 0.03 + (1 - eout(a)) * fs * 0.45);
      }
      tx += cw;
    });
    ctx.restore();
  }
}
