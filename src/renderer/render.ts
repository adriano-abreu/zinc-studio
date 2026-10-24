import { cameraAt, type CameraFrame } from './motion';
import { cursorAt } from './motion';
import type { ClickSample, Crop, CursorSample, Edits } from './types';

export const BACKGROUNDS: { id: string; label: string; css: string }[] = [
  { id: 'zinc', label: 'Zinc', css: 'linear-gradient(135deg, #3f3f46 0%, #18181b 55%, #09090b 100%)' },
  { id: 'graphite', label: 'Grafite', css: 'radial-gradient(120% 120% at 20% 10%, #52525b 0%, #27272a 45%, #09090b 100%)' },
  { id: 'mist', label: 'Névoa', css: 'linear-gradient(160deg, #f4f4f5 0%, #d4d4d8 50%, #a1a1aa 100%)' },
  { id: 'aurora', label: 'Aurora', css: 'linear-gradient(135deg, #0f766e 0%, #1e3a8a 50%, #581c87 100%)' },
  { id: 'sunset', label: 'Pôr do sol', css: 'linear-gradient(135deg, #f97316 0%, #db2777 55%, #7c3aed 100%)' },
  { id: 'ocean', label: 'Oceano', css: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 50%, #1e1b4b 100%)' },
  { id: 'meadow', label: 'Campo', css: 'linear-gradient(135deg, #84cc16 0%, #10b981 50%, #065f46 100%)' },
  { id: 'peach', label: 'Pêssego', css: 'linear-gradient(135deg, #fde68a 0%, #fca5a5 50%, #f9a8d4 100%)' },
  { id: 'ink', label: 'Preto', css: '#000000' },
  { id: 'white', label: 'Branco', css: '#fafafa' },
];

export const ASPECTS: Record<Edits['aspect'], number> = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '9:16': 9 / 16 };

/** Paint a CSS-like background description onto the canvas. */
function paintBackground(ctx: CanvasRenderingContext2D, W: number, H: number, edits: Edits, image: HTMLImageElement | null) {
  if (edits.background === 'custom' && image && image.complete && image.naturalWidth) {
    const k = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * k;
    const h = image.naturalHeight * k;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    return;
  }
  const css = (BACKGROUNDS.find((b) => b.id === edits.background) ?? BACKGROUNDS[0]).css;
  if (css.startsWith('#')) {
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  const stops = [...css.matchAll(/(#[0-9a-f]{6})\s+(\d+)%/gi)].map((m) => [m[1], +m[2] / 100] as const);
  let g: CanvasGradient;
  if (css.startsWith('radial')) {
    g = ctx.createRadialGradient(W * 0.2, H * 0.1, 0, W * 0.2, H * 0.1, Math.hypot(W, H));
  } else {
    const deg = +(css.match(/(\d+)deg/)?.[1] ?? 135);
    const a = ((deg - 90) * Math.PI) / 180;
    const len = Math.abs(W * Math.cos(a)) + Math.abs(H * Math.sin(a));
    const cx = W / 2;
    const cy = H / 2;
    g = ctx.createLinearGradient(cx - (Math.cos(a) * len) / 2, cy - (Math.sin(a) * len) / 2, cx + (Math.cos(a) * len) / 2, cy + (Math.sin(a) * len) / 2);
  }
  for (const [c, o] of stops) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

export type FrameInput = {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  video: HTMLVideoElement;
  t: number;
  edits: Edits;
  camera: CameraFrame[];
  clicks: ClickSample[];
  image: HTMLImageElement | null;
  crop?: Crop | null;
  /** Smoothed cursor path to draw; null when the system cursor is in the video. */
  pointer?: CursorSample[] | null;
};

const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);

/** Draw one composited frame: background, framed video, zoom camera and click ripples. */
export function drawFrame({ ctx, W, H, video, t, edits, camera, clicks, image, crop, pointer }: FrameInput) {
  // Area recordings capture the whole display; only the cropped region is shown.
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const sx = c.x * (video.videoWidth || 1920);
  const sy = c.y * (video.videoHeight || 1080);
  const vw = c.w * (video.videoWidth || 1920);
  const vh = c.h * (video.videoHeight || 1080);
  const unit = Math.min(W, H);

  // Layout of the framed video inside the canvas.
  const pad = edits.padding * unit;
  const k = Math.min((W - pad * 2) / vw, (H - pad * 2) / vh);
  const rw = vw * k;
  const rh = vh * k;
  const rx = (W - rw) / 2;
  const ry = (H - rh) / 2;
  const radius = edits.radius * (unit / 1080);

  // Camera: scale the whole scene around the focus point, clamped to the canvas.
  const cam = cameraAt(camera, t);
  const s = Math.max(1, cam.s);
  const fx = rx + cam.x * rw;
  const fy = ry + cam.y * rh;
  const viewW = W / s;
  const viewH = H / s;
  const vx = Math.min(Math.max(fx - viewW / 2, 0), W - viewW);
  const vy = Math.min(Math.max(fy - viewH / 2, 0), H - viewH);

  ctx.save();
  ctx.setTransform(s, 0, 0, s, -vx * s, -vy * s);
  paintBackground(ctx, W, H, edits, image);

  if (edits.shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${0.55 * edits.shadow})`;
    ctx.shadowBlur = unit * 0.06 * edits.shadow;
    ctx.shadowOffsetY = unit * 0.02 * edits.shadow;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, radius);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(rx, ry, rw, rh, radius);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, vw, vh, rx, ry, rw, rh);

  if (edits.clickRipple) {
    for (const click of clicks) {
      const age = t - click.t;
      if (age < 0 || age > 0.55) continue;
      const p = easeOut(age / 0.55);
      const r = (unit * 0.012 + unit * 0.035 * p) / Math.sqrt(s);
      ctx.beginPath();
      ctx.arc(rx + click.x * rw, ry + click.y * rh, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(250,250,250,${0.22 * (1 - p)})`;
      ctx.fill();
      ctx.lineWidth = (unit * 0.003) / Math.sqrt(s);
      ctx.strokeStyle = `rgba(250,250,250,${0.75 * (1 - p)})`;
      ctx.stroke();
    }
  }

  if (pointer?.length) {
    const p = cursorAt(pointer, t);
    // A quick press-in on each click.
    let press = 1;
    for (const click of clicks) {
      const age = t - click.t;
      if (age >= 0 && age < 0.25) press = Math.min(press, 1 - 0.18 * Math.sin((Math.PI * age) / 0.25));
    }
    drawPointer(ctx, rx + p.x * rw, ry + p.y * rh, (rh / 1080) * 1.6 * edits.cursorSize * press);
  }
  ctx.restore();
  ctx.restore();
}

// Classic arrow pointer, tip at the origin, in a 12x20 box.
const ARROW = new Path2D('M0 0 L0 16.5 L4 12.8 L6.9 19.4 L9.6 18.2 L6.8 11.8 L12 11.8 Z');

/** The editor's own cursor: white arrow, dark outline, soft drop shadow. */
function drawPointer(ctx: CanvasRenderingContext2D, x: number, y: number, k: number) {
  if (k <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 3 * k;
  ctx.shadowOffsetY = 1.2 * k;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#09090b';
  ctx.fillStyle = '#ffffff';
  ctx.fill(ARROW);
  ctx.shadowColor = 'transparent';
  ctx.stroke(ARROW);
  ctx.restore();
}

export function outputSize(aspect: Edits['aspect'], height: number) {
  const a = ASPECTS[aspect];
  if (a >= 1) return { W: Math.round((height * a) / 2) * 2, H: height };
  return { W: height, H: Math.round(height / a / 2) * 2 };
}
