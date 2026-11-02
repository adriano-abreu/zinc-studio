import { cleanFrame, type DragPatch } from './dragfix';
import { cameraAt, cursorAt, zoomAt, type CameraFrame } from './motion';
import { segmentAt } from './segments';
import type { Aspect, ClickSample, Crop, CursorSample, Edits, KeySample, Look } from './types';

export const BACKGROUNDS: { id: string; label: string; css: string }[] = [
  { id: 'zinc', label: 'Zinc', css: 'linear-gradient(135deg, #3f3f46 0%, #18181b 55%, #09090b 100%)' },
  { id: 'graphite', label: 'Grafite', css: 'radial-gradient(120% 120% at 20% 10%, #52525b 0%, #27272a 45%, #09090b 100%)' },
  { id: 'mist', label: 'Névoa', css: 'linear-gradient(160deg, #f4f4f5 0%, #d4d4d8 50%, #a1a1aa 100%)' },
  { id: 'aurora', label: 'Aurora', css: 'linear-gradient(135deg, #0f766e 0%, #1e3a8a 50%, #581c87 100%)' },
  { id: 'sunset', label: 'Pôr do sol', css: 'linear-gradient(135deg, #f97316 0%, #db2777 55%, #7c3aed 100%)' },
  { id: 'ocean', label: 'Oceano', css: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 50%, #1e1b4b 100%)' },
  { id: 'meadow', label: 'Campo', css: 'linear-gradient(135deg, #84cc16 0%, #10b981 50%, #065f46 100%)' },
  { id: 'peach', label: 'Pêssego', css: 'linear-gradient(135deg, #fde68a 0%, #fca5a5 50%, #f9a8d4 100%)' },
  { id: 'dusk', label: 'Crepúsculo', css: 'linear-gradient(160deg, #1e1b4b 0%, #6d28d9 55%, #f472b6 100%)' },
  { id: 'lagoon', label: 'Lagoa', css: 'linear-gradient(135deg, #67e8f9 0%, #3b82f6 50%, #312e81 100%)' },
  { id: 'ember', label: 'Brasa', css: 'radial-gradient(120% 120% at 20% 10%, #fb923c 0%, #b91c1c 50%, #1c1917 100%)' },
  { id: 'mint', label: 'Menta', css: 'linear-gradient(135deg, #ecfccb 0%, #86efac 50%, #14b8a6 100%)' },
  { id: 'ink', label: 'Preto', css: '#000000' },
  { id: 'white', label: 'Branco', css: '#fafafa' },
];

export const ASPECTS: { id: Aspect; label: string; hint: string }[] = [
  { id: 'auto', label: 'Original', hint: 'Mesma proporção da gravação' },
  { id: '16:9', label: '16:9', hint: 'YouTube, apresentações' },
  { id: '4:3', label: '4:3', hint: 'Clássico' },
  { id: '1:1', label: '1:1', hint: 'Feed quadrado' },
  { id: '4:5', label: '4:5', hint: 'Feed do Instagram e Facebook' },
  { id: '3:4', label: '3:4', hint: 'Retrato' },
  { id: '9:16', label: '9:16', hint: 'Reels, TikTok, Stories' },
  { id: 'custom', label: 'Livre', hint: 'Proporção personalizada' },
];

/** Width / height of the output for a look; `source` is the recording's own ratio. */
export function aspectRatio(look: Pick<Look, 'aspect' | 'customAspect' | 'padding'>, source: number): number {
  if (look.aspect === 'auto') return source || 16 / 9;
  if (look.aspect === 'custom') return Math.max(0.2, Math.min(5, look.customAspect[0] / Math.max(1, look.customAspect[1])));
  const [w, h] = look.aspect.split(':').map(Number);
  return w / h;
}

export function outputSize(ratio: number, height: number) {
  if (ratio >= 1) return { W: Math.round((height * ratio) / 2) * 2, H: height };
  return { W: height, H: Math.round(height / ratio / 2) * 2 };
}

// ---------- background ----------

let bgCache: { key: string; canvas: HTMLCanvasElement } | null = null;

function gradientFill(ctx: CanvasRenderingContext2D, W: number, H: number, deg: number, stops: (readonly [string, number])[]) {
  const a = ((deg - 90) * Math.PI) / 180;
  const len = Math.abs(W * Math.cos(a)) + Math.abs(H * Math.sin(a));
  const cx = W / 2;
  const cy = H / 2;
  const g = ctx.createLinearGradient(cx - (Math.cos(a) * len) / 2, cy - (Math.sin(a) * len) / 2, cx + (Math.cos(a) * len) / 2, cy + (Math.sin(a) * len) / 2);
  for (const [c, o] of stops) g.addColorStop(o, c);
  return g;
}

/** The background is static, so it is painted once per size/look and reused every frame. */
function background(W: number, H: number, look: Look, image: HTMLImageElement | null): HTMLCanvasElement {
  const key = [W, H, look.background, look.bgColor, look.bgGradient.join(), look.bgAngle, look.bgBlur, image?.src.length ?? 0, image?.complete].join('|');
  if (bgCache?.key === key) return bgCache.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  if (look.background === 'custom' && image?.complete && image.naturalWidth) {
    // Blur bleeds transparent edges in; overscan the image so the borders stay solid.
    const blur = (look.bgBlur * Math.min(W, H)) / 1080;
    const k = Math.max(W / image.naturalWidth, H / image.naturalHeight) * (blur ? 1.08 : 1);
    const w = image.naturalWidth * k;
    const h = image.naturalHeight * k;
    if (blur) ctx.filter = `blur(${blur}px)`;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    ctx.filter = 'none';
  } else if (look.background === 'color') {
    ctx.fillStyle = look.bgColor;
    ctx.fillRect(0, 0, W, H);
  } else if (look.background === 'gradient') {
    ctx.fillStyle = gradientFill(ctx, W, H, look.bgAngle, [[look.bgGradient[0], 0], [look.bgGradient[1], 1]]);
    ctx.fillRect(0, 0, W, H);
  } else {
    const css = (BACKGROUNDS.find((b) => b.id === look.background) ?? BACKGROUNDS[0]).css;
    if (css.startsWith('#')) {
      ctx.fillStyle = css;
    } else {
      const stops = [...css.matchAll(/(#[0-9a-f]{6})\s+(\d+)%/gi)].map((m) => [m[1], +m[2] / 100] as const);
      if (css.startsWith('radial')) {
        const g = ctx.createRadialGradient(W * 0.2, H * 0.1, 0, W * 0.2, H * 0.1, Math.hypot(W, H));
        for (const [c, o] of stops) g.addColorStop(o, c);
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = gradientFill(ctx, W, H, +(css.match(/(\d+)deg/)?.[1] ?? 135), stops);
      }
    }
    ctx.fillRect(0, 0, W, H);
  }
  bgCache = { key, canvas };
  return canvas;
}

// ---------- layout ----------

export type Layout = {
  unit: number;
  /** Outer frame (inset included). */
  rx: number; ry: number; rw: number; rh: number; radius: number;
  /** The video itself. */
  ix: number; iy: number; iw: number; ih: number; iradius: number;
};

/** Where the framed video sits inside a W×H canvas, before the camera moves. */
export function layout(W: number, H: number, look: Look, vw: number, vh: number): Layout {
  const unit = Math.min(W, H);
  const pad = look.padding * unit;
  const ins = look.inset * unit;
  const k = Math.min((W - pad * 2 - ins * 2) / vw, (H - pad * 2 - ins * 2) / vh);
  const iw = vw * k;
  const ih = vh * k;
  const rw = iw + ins * 2;
  const rh = ih + ins * 2;
  const rx = (W - rw) / 2;
  const ry = (H - rh) / 2;
  const radius = look.radius * (unit / 1080);
  return { unit, rx, ry, rw, rh, radius, ix: rx + ins, iy: ry + ins, iw, ih, iradius: Math.max(0, radius - ins * 0.6) };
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
  /** The same path without smoothing, for segments that turn it off. */
  rawPointer?: CursorSample[] | null;
  keys?: KeySample[];
  webcam?: { video: HTMLVideoElement; offset: number } | null;
  /** Editing a mask or a zoom's focus: show the whole shot, without the camera. */
  flat?: boolean;
  /** Clean patches that paint out the system cursor Windows leaves in window drags. */
  dragPatches?: DragPatch[] | null;
  /** The recorded (unsmoothed) cursor, which the drag patches follow. */
  trackedCursor?: CursorSample[];
};

const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function colorFilter(look: Look) {
  if (look.brightness === 1 && look.contrast === 1 && look.saturation === 1) return '';
  return `brightness(${look.brightness}) contrast(${look.contrast}) saturate(${look.saturation})`;
}

/** Draw one composited frame: background, framed video, camera, effects and overlays. */
export function drawFrame(f: FrameInput) {
  const { ctx, W, H, video, t, edits, camera } = f;
  // Area recordings capture the whole display; only the cropped region is shown.
  const c = f.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const src = {
    x: c.x * (video.videoWidth || 1920),
    y: c.y * (video.videoHeight || 1080),
    w: c.w * (video.videoWidth || 1920),
    h: c.h * (video.videoHeight || 1080),
  };
  const L = layout(W, H, edits, src.w, src.h);
  const cam = f.flat ? { s: 1, x: 0.5, y: 0.5, r: 0 } : cameraAt(camera, t);

  // Motion blur: when the camera moves fast, average a few sub-frames across a short shutter.
  const samples: CameraFrame[] = [cam];
  if (edits.motionBlur && !f.flat) {
    const a = cameraAt(camera, t - 1 / 90);
    const b = cameraAt(camera, t + 1 / 90);
    const moved = Math.abs(b.s - a.s) + Math.hypot(b.x - a.x, b.y - a.y) * cam.s + Math.abs(b.r - a.r);
    if (moved > 0.003) {
      samples.length = 0;
      for (let i = 0; i < 5; i++) samples.push(cameraAt(camera, t + (i / 4 - 0.5) / 45));
    }
  }
  // The video frame, with the system cursor painted out during window drags.
  const frame = f.dragPatches?.length && f.trackedCursor ? cleanFrame(video, t, f.dragPatches, f.trackedCursor, f.crop) : video;
  ctx.save();
  samples.forEach((s, i) => {
    ctx.globalAlpha = 1 / (i + 1);
    if (Math.abs(s.r) < 1e-4) drawScene(f, L, src, s, frame);
    else {
      const flat = sceneCanvas(W, H);
      drawScene({ ...f, ctx: flat }, L, src, s, frame);
      drawTurned(ctx, flat.canvas, W, H, s.r);
    }
  });
  ctx.restore();

  drawWebcam(f, cam.s);
  drawKeys(f, L.unit);
}

let scene: CanvasRenderingContext2D | null = null;

/** An offscreen canvas to draw a turned (perspective) shot on before warping it. */
function sceneCanvas(W: number, H: number): CanvasRenderingContext2D {
  if (!scene || scene.canvas.width !== W || scene.canvas.height !== H) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    scene = c.getContext('2d', { alpha: false })!;
  }
  scene.setTransform(1, 0, 0, 1, 0, 0);
  return scene;
}

/** Distance from the eye to the picture, in canvas widths: smaller means stronger perspective. */
const EYE = 1;

/**
 * Draw `src` as if the picture were turned by `yaw` around its vertical axis (positive:
 * the left side comes closer and grows, the right side recedes). Canvas 2D has no
 * perspective, so the output is painted column by column, each column scaled by its
 * depth; the result is enlarged just enough to still cover the whole canvas.
 */
function drawTurned(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, W: number, H: number, yaw: number) {
  const d = EYE * W;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  // Depth factor of the far edge sets how much to enlarge so the trapezoid fills the canvas.
  const far = d / (d + (W / 2) * Math.abs(sin));
  const k = 1 / (cos * far);
  // Canvas column (relative to the centre, before enlarging) -> picture column.
  const back = (xs: number) => (xs * d) / (d * cos - xs * sin);
  const step = Math.max(2, Math.round(W / 640));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let x = 0; x < W; x += step) {
    const a = back((x - W / 2) / k);
    const b = back((x + step - W / 2) / k);
    const depth = d / (d + ((a + b) / 2) * sin);
    const h = H * depth * k;
    // One extra pixel of overlap keeps seams from showing between columns.
    ctx.drawImage(src, a + W / 2, 0, Math.max(0.5, b - a), H, x, (H - h) / 2, step + 1, h);
  }
  ctx.restore();
}

function drawScene(f: FrameInput, L: Layout, src: { x: number; y: number; w: number; h: number }, cam: CameraFrame, frame: CanvasImageSource) {
  const { ctx, W, H, t, edits } = f;
  const { unit } = L;

  // Camera: scale the whole scene around the focus point, clamped to the canvas.
  const s = Math.max(1, cam.s);
  const fx = L.ix + cam.x * L.iw;
  const fy = L.iy + cam.y * L.ih;
  const viewW = W / s;
  const viewH = H / s;
  const vx = Math.min(Math.max(fx - viewW / 2, 0), W - viewW);
  const vy = Math.min(Math.max(fy - viewH / 2, 0), H - viewH);

  ctx.save();
  ctx.setTransform(s, 0, 0, s, -vx * s, -vy * s);
  ctx.drawImage(background(W, H, edits, f.image), 0, 0);

  if (edits.shadow > 0) {
    const a = (edits.shadowAngle * Math.PI) / 180;
    const d = edits.shadowDistance * unit * edits.shadow;
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${0.55 * edits.shadow})`;
    ctx.shadowBlur = unit * edits.shadowBlur * edits.shadow * s;
    ctx.shadowOffsetX = Math.cos(a) * d * s;
    ctx.shadowOffsetY = Math.sin(a) * d * s;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.roundRect(L.rx, L.ry, L.rw, L.rh, L.radius);
    ctx.fill();
    ctx.restore();
  }

  if (edits.inset > 0) {
    ctx.save();
    ctx.globalAlpha *= edits.insetOpacity;
    ctx.fillStyle = edits.insetColor;
    ctx.beginPath();
    ctx.roundRect(L.rx, L.ry, L.rw, L.rh, L.radius);
    ctx.fill();
    ctx.restore();
  }

  const color = colorFilter(edits);
  const drawVideo = (filter = '') => {
    ctx.filter = [color, filter].filter(Boolean).join(' ') || 'none';
    ctx.drawImage(frame, src.x, src.y, src.w, src.h, L.ix, L.iy, L.iw, L.ih);
    ctx.filter = 'none';
  };

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(L.ix, L.iy, L.iw, L.ih, L.iradius);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  drawVideo();
  drawMasks(f, L, drawVideo);
  drawClicks(f, L, s);
  ctx.restore();

  drawLoupe(f, L, drawVideo);
  drawCursor(f, L);
  ctx.restore();
}

function maskAlpha(t: number, start: number, end: number) {
  return clamp01(Math.min((t - start) / 0.2, (end - t) / 0.2));
}

function drawMasks(f: FrameInput, L: Layout, drawVideo: (filter?: string) => void) {
  const { ctx, t, edits } = f;
  for (const m of edits.masks) {
    if (m.disabled || t < m.start || t >= m.end) continue;
    const a = maskAlpha(t, m.start, m.end);
    const x = L.ix + m.x * L.iw;
    const y = L.iy + m.y * L.ih;
    const w = m.w * L.iw;
    const h = m.h * L.ih;
    const r = Math.min(w, h) * 0.08;
    ctx.save();
    ctx.globalAlpha *= a;
    if (m.kind === 'blur') {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.clip();
      drawVideo(`blur(${Math.max(2, m.strength * L.unit * 0.025)}px)`);
      // A light veil so the blurred area reads as intentionally hidden.
      ctx.fillStyle = 'rgba(24,24,27,0.18)';
      ctx.fillRect(x, y, w, h);
    } else {
      ctx.beginPath();
      ctx.rect(L.ix, L.iy, L.iw, L.ih);
      ctx.roundRect(x, y, w, h, r);
      ctx.fillStyle = `rgba(0,0,0,${0.85 * m.strength})`;
      ctx.fill('evenodd');
    }
    ctx.restore();
  }
}

function drawClicks(f: FrameInput, L: Layout, s: number) {
  const { ctx, t, edits, clicks } = f;
  if (edits.clickEffect === 'none') return;
  const { unit } = L;
  for (const click of clicks) {
    const age = t - click.t;
    const life = edits.clickEffect === 'ripple' ? 0.55 : 0.4;
    if (age < 0 || age > life) continue;
    const p = easeOut(age / life);
    const cx = L.ix + click.x * L.iw;
    const cy = L.iy + click.y * L.ih;
    ctx.beginPath();
    if (edits.clickEffect === 'ripple') {
      const r = (unit * 0.012 + unit * 0.035 * p) / Math.sqrt(s);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(250,250,250,${0.22 * (1 - p)})`;
      ctx.fill();
      ctx.lineWidth = (unit * 0.003) / Math.sqrt(s);
      ctx.strokeStyle = `rgba(250,250,250,${0.75 * (1 - p)})`;
      ctx.stroke();
    } else {
      const r = ((unit * 0.024) * (1 - 0.35 * p)) / Math.sqrt(s);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(9,9,11,${0.32 * (1 - p)})`;
      ctx.fill();
    }
  }
}

/** The cursor position this frame, from the drawn path or else the tracked one. */
function pointerAt(f: FrameInput, t: number) {
  const seg = segmentAt(f.edits.segments, t);
  const path = seg?.rawCursor ? f.rawPointer : f.pointer;
  return path?.length ? cursorAt(path, t) : null;
}

function drawLoupe(f: FrameInput, L: Layout, drawVideo: () => void) {
  const { ctx, t, edits } = f;
  const z = zoomAt(edits.zooms, t, 'loupe');
  if (!z) return;
  const k = easeOut(clamp01(Math.min((t - z.start) / 0.25, (z.end - t) / 0.25)));
  if (k <= 0) return;
  const p = (z.follow && (pointerAt(f, t) ?? (f.rawPointer?.length ? cursorAt(f.rawPointer, t) : null))) || z;
  const cx = L.ix + p.x * L.iw;
  const cy = L.iy + p.y * L.ih;
  const R = L.unit * 0.15 * (0.55 + 0.45 * k);
  ctx.save();
  ctx.globalAlpha *= k;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = L.unit * 0.03;
  ctx.shadowOffsetY = L.unit * 0.008;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.scale(z.scale, z.scale);
  ctx.translate(-cx, -cy);
  drawVideo();
  ctx.restore();
  ctx.save();
  ctx.globalAlpha *= k;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.lineWidth = L.unit * 0.004;
  ctx.strokeStyle = 'rgba(250,250,250,0.9)';
  ctx.stroke();
  ctx.restore();
}

function drawCursor(f: FrameInput, L: Layout) {
  const { ctx, t, edits, clicks } = f;
  if (!f.pointer?.length || edits.cursorSize <= 0) return;
  if (segmentAt(edits.segments, t)?.hideCursor) return;
  const p = pointerAt(f, t);
  if (!p || p.a <= 0.01) return;
  // A quick press-in on each click.
  let press = 1;
  for (const click of clicks) {
    const age = t - click.t;
    if (age >= 0 && age < 0.25) press = Math.min(press, 1 - 0.18 * Math.sin((Math.PI * age) / 0.25));
  }
  let tilt = 0;
  if (edits.cursorTilt) {
    const q = pointerAt(f, t - 0.05) ?? p;
    const vx = (p.x - q.x) / 0.05; // screen widths per second
    tilt = Math.max(-0.4, Math.min(0.4, vx * 0.35));
  }
  const k = (L.ih / 1080) * 1.6 * edits.cursorSize * press;
  ctx.save();
  ctx.globalAlpha *= p.a;
  drawPointer(ctx, L.ix + p.x * L.iw, L.iy + p.y * L.ih, k, edits.cursorStyle, tilt);
  ctx.restore();
}

// macOS-style arrow from OpenScreen (MIT, src/assets/cursors/Cursor=Default.svg), in its
// 32x32 box: a rounded outline and the body inside it. The tip sits near (15.5, 14.4).
const ARROW_OUTLINE = new Path2D('M16.501 13.8601L24.884 22.2611C25.937 23.3171 25.19 25.1191 23.699 25.1191L22.475 25.119L23.6908 28.0067C23.9038 28.5127 23.9068 29.0727 23.6998 29.5817C23.4918 30.0917 23.0978 30.4897 22.5898 30.7027C22.3338 30.8097 22.0658 30.8637 21.7918 30.8637C20.9608 30.8637 20.2158 30.3687 19.8938 29.6027L18.616 26.565L17.784 27.3031C16.703 28.2591 15 27.4921 15 26.0481V14.4811C15 13.6971 15.947 13.3051 16.501 13.8601Z');
const ARROW_BODY = new Path2D('M15.9995 15.1292C15.9995 14.9982 16.1585 14.9322 16.2505 15.0252L24.1585 22.9502C24.5895 23.3822 24.2835 24.1192 23.6735 24.1192L20.9695 24.1177L22.7691 28.3936C22.9961 28.9336 22.7421 29.5546 22.2031 29.7806C21.6621 30.0076 21.0421 29.7546 20.8161 29.2156L18.9985 24.8917L17.1385 26.5392C16.7225 26.9072 16.0806 26.6507 16.0065 26.1274L15.9995 26.0262V15.1292Z');

/** The editor's own cursor, in one of the cursor styles. */
function drawPointer(ctx: CanvasRenderingContext2D, x: number, y: number, k: number, style: Look['cursorStyle'], tilt: number) {
  if (k <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(k, k);
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 3 * k;
  ctx.shadowOffsetY = 1.2 * k;
  if (style === 'dot') {
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250,250,250,0.85)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(9,9,11,0.55)';
    ctx.stroke();
  } else {
    // Scaled up a little so it matches the old 20px-tall arrow, tip on the origin.
    const dark = style === 'arrow-dark';
    ctx.scale(1.15, 1.15);
    ctx.translate(-15.5, -14.4);
    ctx.fillStyle = dark ? '#ffffff' : '#09090b';
    ctx.fill(ARROW_OUTLINE, 'evenodd');
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = dark ? '#09090b' : '#ffffff';
    ctx.fill(ARROW_BODY, 'evenodd');
  }
  ctx.restore();
}

function drawWebcam(f: FrameInput, s: number) {
  const { ctx, W, H, t, edits } = f;
  const cam = f.webcam;
  const look = edits.camera;
  if (!cam || !look.visible || cam.video.readyState < 2 || t < cam.offset) return;
  const unit = Math.min(W, H);
  const shrink = look.shrinkOnZoom ? 1 - 0.4 * clamp01(s - 1) : 1;
  const size = look.size * unit * shrink;
  const margin = unit * 0.04;
  const x = look.corner.endsWith('l') ? margin : W - margin - size;
  const y = look.corner.startsWith('t') ? margin : H - margin - size;
  const r = look.shape === 'circle' ? size / 2 : look.shape === 'rounded' ? size * 0.18 : size * 0.03;
  const vw = cam.video.videoWidth || 1;
  const vh = cam.video.videoHeight || 1;
  const side = Math.min(vw, vh);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = unit * 0.03;
  ctx.shadowOffsetY = unit * 0.01;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, r);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, r);
  ctx.clip();
  if (look.mirror) {
    ctx.translate(x * 2 + size, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(cam.video, (vw - side) / 2, (vh - side) / 2, side, side, x, y, size, size);
  ctx.restore();
}

/** Pressed shortcuts, as a label at the bottom of the frame. */
function drawKeys(f: FrameInput, unit: number) {
  const { ctx, W, H, t, edits } = f;
  if (!edits.showKeys || !f.keys?.length) return;
  let key: KeySample | null = null;
  for (const k of f.keys) {
    if (k.t > t) break;
    if (edits.keysSingle || k.modifier) key = k;
  }
  if (!key) return;
  const age = t - key.t;
  const LIFE = 1.4;
  if (age > LIFE) return;
  const a = clamp01(Math.min(age / 0.08, (LIFE - age) / 0.3));
  const fs = unit * 0.034 * edits.keysSize;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.font = `600 ${fs}px 'Segoe UI Variable Text', 'Segoe UI', sans-serif`;
  const tw = ctx.measureText(key.label).width;
  const pw = tw + fs * 1.4;
  const ph = fs * 1.9;
  const x = (W - pw) / 2;
  const y = H - unit * 0.06 - ph + (1 - easeOut(clamp01(age / 0.15))) * fs * 0.4;
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = fs * 0.6;
  ctx.fillStyle = 'rgba(24,24,27,0.88)';
  ctx.beginPath();
  ctx.roundRect(x, y, pw, ph, ph * 0.3);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = Math.max(1, fs * 0.04);
  ctx.stroke();
  ctx.fillStyle = '#fafafa';
  ctx.textBaseline = 'middle';
  ctx.fillText(key.label, x + fs * 0.7, y + ph / 2 + fs * 0.03);
  ctx.restore();
}
