import type { Display } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';

/**
 * Native screen capture through ffmpeg's Desktop Duplication grabber (ddagrab). Unlike
 * Chromium's capturer it can leave the system cursor out of the video, so the editor
 * can draw its own smoothed cursor on top.
 */

type Crop = { x: number; y: number; w: number; h: number };

function run(ffmpeg: string, args: string[]): Promise<{ code: number; log: string }> {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-hide_banner', ...args], { windowsHide: true });
    let log = '';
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

// Hardware encoders keep the CPU free while recording; libx264 is the fallback.
let encoder: Promise<string[]> | null = null;

function pickEncoder(ffmpeg: string): Promise<string[]> {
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
    return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];
  })();
  return encoder;
}

/** Probe monitors and encoders ahead of time so starting a recording is instant. */
export async function warmUpCapture(ffmpeg: string) {
  await listOutputs(ffmpeg);
  await pickEncoder(ffmpeg);
}

export type NativeCapture = {
  /** Wall-clock ms at which ffmpeg started grabbing frames. */
  startedAt: number;
  stop(): Promise<void>;
};

export async function startNativeCapture(opts: {
  ffmpeg: string;
  display: Display;
  primary: boolean;
  crop: Crop | null;
  out: string;
}): Promise<NativeCapture | null> {
  const { ffmpeg, display, crop, out } = opts;
  const idx = await outputFor(ffmpeg, display, opts.primary);
  if (idx === null) return null;
  const enc = await pickEncoder(ffmpeg);

  const W = Math.round(display.bounds.width * display.scaleFactor);
  const H = Math.round(display.bounds.height * display.scaleFactor);
  let grab = `ddagrab=output_idx=${idx}:framerate=60:draw_mouse=0`;
  if (crop) {
    const even = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
    const x = even(crop.x * W);
    const y = even(crop.y * H);
    const w = Math.min(even(crop.w * W), W - x);
    const h = Math.min(even(crop.h * H), H - y);
    grab += `:offset_x=${x}:offset_y=${y}:video_size=${w}x${h}`;
  }

  const proc: ChildProcess = spawn(
    ffmpeg,
    ['-hide_banner', '-y', '-f', 'lavfi', '-i', grab, '-vf', 'hwdownload,format=bgra,format=nv12', ...enc, '-g', '60', '-an', '-movflags', '+faststart', out],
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
  const exited = new Promise<void>((resolve) => proc.on('close', () => resolve()));
  return {
    startedAt,
    async stop() {
      proc.stdin!.write('q');
      const timer = setTimeout(() => proc.kill(), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}
