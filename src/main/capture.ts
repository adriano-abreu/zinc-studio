import type { Display } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Native screen capture through ffmpeg. Unlike Chromium's capturer it leaves the system
 * cursor out of the video, so the editor can draw its own smoothed cursor on top.
 *
 * Windows Graphics Capture (gfxcapture, ffmpeg 8+) is preferred: it keeps the cursor out
 * even when Windows draws it in software (large or custom pointer schemes, mixed-DPI
 * monitors). Desktop Duplication (ddagrab) bakes a software cursor into the image, so it
 * is only the fallback for ffmpeg builds without gfxcapture.
 */

type Crop = { x: number; y: number; w: number; h: number };

function run(ffmpeg: string, args: string[]): Promise<{ code: number; log: string }> {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-hide_banner', ...args], { windowsHide: true });
    let log = '';
    // Listings like -filters go to stdout, logs to stderr.
    p.stdout.on('data', (d: Buffer) => (log += d.toString()));
    p.stderr.on('data', (d: Buffer) => (log += d.toString()));
    p.on('error', () => resolve({ code: -1, log }));
    p.on('close', (code) => resolve({ code: code ?? -1, log }));
  });
}

// DXGI output order does not follow Electron's display list; match by physical size,
// preferring index 0 for the primary display when sizes tie.
// Cached as promises so the startup warm-up and a first recording share one probe.
let outputs: Promise<{ idx: number; w: number; h: number }[]> | null = null;

function listOutputs(ffmpeg: string) {
  outputs ??= (async () => {
    const found: { idx: number; w: number; h: number }[] = [];
    for (let idx = 0; idx < 8; idx++) {
      const { log } = await run(ffmpeg, ['-v', 'verbose', '-f', 'lavfi', '-i', `ddagrab=output_idx=${idx}:framerate=5`, '-frames:v', '1', '-f', 'null', '-']);
      const m = log.match(/Opened dxgi output \d+ with dimensions (\d+)x(\d+)/);
      if (!m) break;
      found.push({ idx, w: +m[1], h: +m[2] });
    }
    return found;
  })();
  return outputs;
}

export async function outputFor(ffmpeg: string, display: Display, primary: boolean): Promise<number | null> {
  const w = Math.round(display.bounds.width * display.scaleFactor);
  const h = Math.round(display.bounds.height * display.scaleFactor);
  const list = (await listOutputs(ffmpeg)).filter((o) => Math.abs(o.w - w) <= 2 && Math.abs(o.h - h) <= 2);
  if (!list.length) return null;
  return (primary ? list.find((o) => o.idx === 0) : list.find((o) => o.idx !== 0))?.idx ?? list[0].idx;
}

// gfxcapture numbers monitors in EnumDisplayMonitors order, which is also the order of
// Electron's display list; sizes confirm the match (or pick the monitor when they differ).
let monitors: Promise<{ idx: number; w: number; h: number }[]> | null = null;

function listMonitors(ffmpeg: string) {
  monitors ??= (async () => {
    const found: { idx: number; w: number; h: number }[] = [];
    for (let idx = 0; idx < 8; idx++) {
      const { log } = await run(ffmpeg, ['-v', 'debug', '-f', 'lavfi', '-i', `gfxcapture=monitor_idx=${idx}:max_framerate=5`, '-frames:v', '1', '-f', 'null', '-']);
      const m = log.match(/Capture setup with res (\d+)x(\d+)/);
      if (!m) break;
      found.push({ idx, w: +m[1], h: +m[2] });
    }
    return found;
  })();
  return monitors;
}

async function monitorFor(ffmpeg: string, display: Display, order: number): Promise<number | null> {
  const w = Math.round(display.bounds.width * display.scaleFactor);
  const h = Math.round(display.bounds.height * display.scaleFactor);
  const list = (await listMonitors(ffmpeg)).filter((o) => Math.abs(o.w - w) <= 2 && Math.abs(o.h - h) <= 2);
  if (!list.length) return null;
  return (list.find((o) => o.idx === order) ?? list[0]).idx;
}

// Hardware encoders keep the CPU free while recording; libx264 is the fallback.
let encoder: Promise<string[]> | null = null;
const SOFTWARE_ENCODER = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];
let hardwareEncoding = true;

/** Settings → Advanced: record with libx264 even when a GPU encoder works. */
export function setHardwareEncoding(on: boolean) {
  hardwareEncoding = on;
}

/** The encoder the next recording will use (for the diagnostics report). */
export async function encoderInUse(ffmpeg: string): Promise<string> {
  const args = await pickEncoder(ffmpeg);
  return args[args.indexOf('-c:v') + 1];
}

function pickEncoder(ffmpeg: string): Promise<string[]> {
  if (!hardwareEncoding) return Promise.resolve(SOFTWARE_ENCODER);
  encoder ??= (async () => {
    const candidates: string[][] = [
      ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '19', '-b:v', '0'],
      ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20'],
      ['-c:v', 'h264_qsv', '-global_quality', '20'],
    ];
    for (const c of candidates) {
      const { code } = await run(ffmpeg, ['-f', 'lavfi', '-i', 'color=s=640x360:r=30', '-frames:v', '5', '-pix_fmt', 'nv12', ...c, '-f', 'null', '-']);
      if (code === 0) return c;
    }
    return SOFTWARE_ENCODER;
  })();
  return encoder;
}

let gfx: Promise<boolean> | null = null;

/** Whether this ffmpeg build has Windows Graphics Capture. */
function hasGfxCapture(ffmpeg: string): Promise<boolean> {
  gfx ??= run(ffmpeg, ['-filters']).then(({ log }) => /\bgfxcapture\b/.test(log));
  return gfx;
}

/** Probe monitors and encoders ahead of time so starting a recording is instant. */
export async function warmUpCapture(ffmpeg: string) {
  if (await hasGfxCapture(ffmpeg)) await listMonitors(ffmpeg);
  else await listOutputs(ffmpeg);
  await pickEncoder(ffmpeg);
}

export type NativeCapture = {
  /** Wall-clock ms at which ffmpeg started grabbing frames. */
  startedAt: number;
  /** Size of the grabbed frames, in physical pixels. */
  size: { w: number; h: number } | null;
  stop(): Promise<void>;
};

export async function startNativeCapture(opts: {
  ffmpeg: string;
  display: Display;
  /** Position of the display in Electron's display list. */
  order: number;
  primary: boolean;
  crop: Crop | null;
  /** Record only this window (Windows Graphics Capture) instead of the display. */
  hwnd?: bigint | null;
  out: string;
  /** Called when ffmpeg stops on its own (the recorded window was closed). */
  onEnd?: () => void;
}): Promise<NativeCapture | null> {
  const { ffmpeg, display, crop, out } = opts;
  const W = Math.round(display.bounds.width * display.scaleFactor);
  const H = Math.round(display.bounds.height * display.scaleFactor);
  const even = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
  const area = crop && (() => {
    const x = even(crop.x * W);
    const y = even(crop.y * H);
    return { x, y, w: Math.min(even(crop.w * W), W - x), h: Math.min(even(crop.h * H), H - y) };
  })();

  let grab: string;
  // Windows Graphics Capture only sends frames when the screen changes; -r below
  // repeats frames so the file keeps a constant 60 fps like ddagrab's.
  let cfr: string[] = [];
  const gfxOk = await hasGfxCapture(ffmpeg);
  if (opts.hwnd && !gfxOk) return null;
  const monitor = gfxOk && !opts.hwnd ? await monitorFor(ffmpeg, display, opts.order) : null;
  if (opts.hwnd) {
    // Encoders want even sizes; a resized window keeps the first size (cropped or padded).
    grab = `gfxcapture=hwnd=${opts.hwnd}:capture_cursor=0:max_framerate=60:width=-2:height=-2`;
    cfr = ['-fps_mode', 'cfr', '-r', '60'];
  } else if (monitor !== null) {
    grab = `gfxcapture=monitor_idx=${monitor}:capture_cursor=0:max_framerate=60`;
    if (area) grab += `:crop_left=${area.x}:crop_top=${area.y}:crop_right=${W - area.x - area.w}:crop_bottom=${H - area.y - area.h}`;
    cfr = ['-fps_mode', 'cfr', '-r', '60'];
  } else {
    const idx = await outputFor(ffmpeg, display, opts.primary);
    if (idx === null) return null;
    grab = `ddagrab=output_idx=${idx}:framerate=60:draw_mouse=0`;
    if (area) grab += `:offset_x=${area.x}:offset_y=${area.y}:video_size=${area.w}x${area.h}`;
  }
  const enc = await pickEncoder(ffmpeg);

  const proc: ChildProcess = spawn(
    ffmpeg,
    ['-hide_banner', '-y', '-f', 'lavfi', '-i', grab, '-vf', 'hwdownload,format=bgra,format=nv12', ...cfr, ...enc, '-g', '60', '-an', '-movflags', '+faststart', out],
    { windowsHide: true },
  );
  let log = '';
  const startedAt = await new Promise<number>((resolve, reject) => {
    proc.stderr!.on('data', (d: Buffer) => {
      log = (log + d.toString()).slice(-4000);
      // Printed once the input is open and the first frame was grabbed.
      if (log.includes('Press [q]')) resolve(Date.now());
    });
    proc.on('close', (code) => reject(new Error(`captura nativa falhou (${code})\n${log}`)));
  });
  let stopping = false;
  const m = log.match(/Video: wrapped_avframe, d3d11, (\d+)x(\d+)/);
  const size = m ? { w: +m[1], h: +m[2] } : null;
  const exited = new Promise<void>((resolve) =>
    proc.on('close', () => {
      if (!stopping) opts.onEnd?.();
      resolve();
    }),
  );
  proc.stdin!.on('error', () => {}); // ffmpeg already gone
  return {
    startedAt,
    size,
    async stop() {
      stopping = true;
      if (proc.exitCode !== null) return;
      proc.stdin!.write('q');
      const timer = setTimeout(() => proc.kill(), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}
