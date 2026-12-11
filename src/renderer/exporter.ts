import { streamToDisk } from './diskstream';
import type { DragPatch } from './dragfix';
import { preloadCursors } from './cursors';
import type { CameraFrame } from './motion';
import { aspectRatio, drawFrame, outputSize, type FrameInput } from './render';
import { editedTime, keptLength, musicSpan } from './segments';
import { clicksBetween, loadSounds, playClick, playPop, playWhoosh, zoomCues } from './sounds';
import { DEFAULT_TUTORIAL, popCues } from './tutorial';
import type { ClickSample, Crop, CursorSample, Edits, EncodeOptions, ExportFormat, KeySample } from './types';

export type ExportOptions = { format: ExportFormat; height: number; fps: number; quality: EncodeOptions['quality']; gifLoop: boolean };

export const DEFAULT_EXPORT: ExportOptions = { format: 'mp4', height: 1080, fps: 60, quality: 'studio', gifLoop: true };

/** The export dialog opens with these; Settings → Export edits them, and each export saves its own. */
export const EXPORT_KEY = 'zinc.export';

export function loadExportOptions(): ExportOptions {
  try {
    return { ...DEFAULT_EXPORT, ...JSON.parse(localStorage.getItem(EXPORT_KEY) ?? '{}') };
  } catch {
    return DEFAULT_EXPORT;
  }
}

/** Quick export (mini player after a recording) has its own options, like in Settings → Export. */
export const QUICK_KEY = 'zinc.quickExport';
export const DEFAULT_QUICK: ExportOptions = { format: 'mp4', height: 720, fps: 60, quality: 'social', gifLoop: true };

export function loadQuickOptions(): ExportOptions {
  try {
    return { ...DEFAULT_QUICK, ...JSON.parse(localStorage.getItem(QUICK_KEY) ?? '{}') };
  } catch {
    return DEFAULT_QUICK;
  }
}

export function saveQuickOptions(opts: ExportOptions) {
  try {
    localStorage.setItem(QUICK_KEY, JSON.stringify(opts));
  } catch {
    /* storage unavailable */
  }
}

export function saveExportOptions(opts: ExportOptions) {
  try {
    localStorage.setItem(EXPORT_KEY, JSON.stringify(opts));
  } catch {
    /* storage unavailable */
  }
}

type Args = {
  projectId: string;
  videoUrl: string;
  webcamUrl: string | null;
  webcamOffset: number;
  out: string;
  opts: ExportOptions;
  edits: Edits;
  camera: CameraFrame[];
  clicks: ClickSample[];
  keys: KeySample[];
  image: HTMLImageElement | null;
  crop: Crop | null;
  pointer: CursorSample[] | null;
  rawPointer: CursorSample[] | null;
  dragPatches: DragPatch[] | null;
  trackedCursor: CursorSample[];
  sourceAspect: number;
  onProgress: (stage: string, progress: number) => void;
  signal: { cancelled: boolean };
};

async function mediaElement(url: string, muted: boolean) {
  const v = document.createElement('video');
  // zinc-media is another origin; CORS keeps the canvas (and its captureStream) untainted.
  v.crossOrigin = 'anonymous';
  v.src = url;
  v.muted = muted;
  v.playsInline = true;
  v.className = 'hidden-video';
  document.body.appendChild(v);
  await new Promise((r) => (v.onloadeddata = r));
  return v;
}

/**
 * Render the composition in real time onto an offscreen canvas, record it (plus the
 * original audio) with MediaRecorder, then hand the result to ffmpeg for the final file.
 */
export async function exportVideo(a: Args): Promise<string | null> {
  const { opts, edits } = a;
  const { W, H } = outputSize(aspectRatio(edits, a.sourceAspect), opts.height);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false })!;

  const video = await mediaElement(a.videoUrl, false);
  const webcam = a.webcamUrl ? await mediaElement(a.webcamUrl, true) : null;

  // Route audio into the recording only (not the speakers); a gain node carries the
  // per-segment volume, and click and zoom sounds are mixed in on the same destination.
  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  const gain = audioCtx.createGain();
  audioCtx.createMediaElementSource(video).connect(gain).connect(dest);

  await loadSounds(audioCtx, { click: edits.clickSound, zoom: edits.zoomSound });
  await preloadCursors(edits.cursorPointer);

  const stream = canvas.captureStream(opts.fps);
  dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));

  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.round(W * H * opts.fps * 0.25) });
  // Each second of output goes straight to a temp file in the main process, so memory use
  // stays flat however long the export is.
  const disk = await streamToDisk(rec);

  const length = keptLength(edits.segments);
  const pops = popCues(edits);
  const popVolume = edits.tutorial?.popVolume ?? DEFAULT_TUTORIAL.popVolume!;
  const frame: Omit<FrameInput, 't'> = {
    ctx, W, H, video, edits, camera: a.camera, clicks: a.clicks, keys: a.keys, image: a.image, crop: a.crop,
    pointer: a.pointer, rawPointer: a.rawPointer, dragPatches: a.dragPatches, trackedCursor: a.trackedCursor, webcam: webcam ? { video: webcam, offset: a.webcamOffset } : null,
  };
  // Each frame is drawn with its own media time so the camera lines up with the picture.
  const render = (t: number) => {
    if (webcam) {
      const want = t - a.webcamOffset;
      if (want >= 0) {
        if (webcam.paused && !video.paused) webcam.play();
        if (Math.abs(webcam.currentTime - want) > 0.15) webcam.currentTime = want;
      }
    }
    drawFrame({ ...frame, t });
  };

  const cleanup = () => {
    audioCtx.close();
    video.remove();
    webcam?.remove();
  };

  // Play the kept segments one after another; the recorder is paused across each jump.
  try {
    for (const [i, seg] of edits.segments.entries()) {
      video.currentTime = seg.start;
      video.playbackRate = seg.speed ?? 1;
      gain.gain.value = seg.volume ?? 1;
      await new Promise((r) => (video.onseeked = r));
      if (webcam) {
        webcam.currentTime = Math.max(0, seg.start - a.webcamOffset);
        webcam.playbackRate = seg.speed ?? 1;
      }
      render(seg.start);

      let last = seg.start;
      const finished = new Promise<void>((resolve) => {
        const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
          if (a.signal.cancelled || meta.mediaTime >= seg.end) {
            video.pause();
            resolve();
            return;
          }
          if (edits.clickSound) clicksBetween(a.clicks, last, meta.mediaTime).forEach(() => playClick(audioCtx, dest, edits.clickVolume));
          if (edits.zoomSound) clicksBetween(zoomCues(edits.zooms), last, meta.mediaTime).forEach(() => playWhoosh(audioCtx, dest, edits.zoomVolume));
          clicksBetween(pops, last, meta.mediaTime).forEach(() => playPop(audioCtx, dest, popVolume));
          last = meta.mediaTime;
          render(meta.mediaTime);
          a.onProgress('Renderizando', Math.min(1, editedTime(edits.segments, meta.mediaTime) / length) * 0.8);
          video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
        video.onended = () => resolve();
      });

      if (i === 0) rec.start(1000);
      else rec.resume();
      await video.play();
      await finished;
      webcam?.pause();
      rec.pause();
      if (a.signal.cancelled) break;
    }

    if (rec.state !== 'inactive') {
      const stopped = new Promise((r) => (rec.onstop = r));
      rec.stop();
      await stopped;
    }
  } catch (err) {
    await disk.abort();
    throw err;
  } finally {
    cleanup();
  }
  if (a.signal.cancelled) {
    await disk.abort();
    return null;
  }
  const token = await disk.finish();
  if (!token) throw new Error('a exportação não gerou vídeo');

  a.onProgress('Codificando', 0.8);
  const off = window.zinc.onExportProgress((p) => a.onProgress('Codificando', 0.8 + p * 0.2));
  try {
    return await window.zinc.encodeExport(token, a.out, a.projectId, {
      format: opts.format,
      fps: opts.fps,
      duration: length,
      quality: opts.quality,
      gifLoop: opts.gifLoop,
      volume: edits.volume,
      noiseReduction: edits.noiseReduction,
      normalizeAudio: edits.normalizeAudio,
      music: edits.music ? { file: edits.music.file, volume: edits.music.volume, fade: edits.music.fade, ...musicSpan(edits.music, length) } : null,
    });
  } finally {
    off();
  }
}

/** The current frame alone, at export resolution, as a PNG data URL. */
export function renderStill(frame: Omit<FrameInput, 'ctx' | 'W' | 'H'>, height: number, sourceAspect: number): string {
  const { W, H } = outputSize(aspectRatio(frame.edits, sourceAspect), height);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  drawFrame({ ...frame, ctx: canvas.getContext('2d')!, W, H });
  return canvas.toDataURL('image/png');
}
