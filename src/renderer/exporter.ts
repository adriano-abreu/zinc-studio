import type { CameraFrame } from './motion';
import { drawFrame, outputSize } from './render';
import { keptLength } from './segments';
import type { ClickSample, Crop, CursorSample, Edits } from './types';

export type ExportOptions = { format: 'mp4' | 'gif'; height: number; fps: number };

type Args = {
  videoUrl: string;
  out: string;
  opts: ExportOptions;
  edits: Edits;
  camera: CameraFrame[];
  clicks: ClickSample[];
  image: HTMLImageElement | null;
  crop: Crop | null;
  pointer: CursorSample[] | null;
  onProgress: (stage: string, progress: number) => void;
};

/**
 * Render the composition in real time onto an offscreen canvas, record it (plus the
 * original audio) with MediaRecorder, then hand the result to ffmpeg for MP4/GIF.
 */
export async function exportVideo({ videoUrl, out, opts, edits, camera, clicks, image, crop, pointer, onProgress }: Args): Promise<string> {
  const { W, H } = outputSize(edits.aspect, opts.height);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false })!;

  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = false;
  video.playsInline = true;
  video.className = 'hidden-video';
  document.body.appendChild(video);
  await new Promise((r) => (video.onloadeddata = r));

  // Route audio into the recording only (not the speakers).
  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  audioCtx.createMediaElementSource(video).connect(dest);

  const stream = canvas.captureStream(opts.fps);
  dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));

  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.round(W * H * opts.fps * 0.25) });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

  const length = keptLength(edits.segments);
  // Each frame is drawn with its own media time so the camera lines up with the picture.
  const render = (t: number) => drawFrame({ ctx, W, H, video, t, edits, camera, clicks, image, crop, pointer });

  // Play the kept segments one after another; the recorder is paused across each jump.
  let done = 0;
  for (const [i, seg] of edits.segments.entries()) {
    video.currentTime = seg.start;
    await new Promise((r) => (video.onseeked = r));
    render(seg.start);

    const finished = new Promise<void>((resolve) => {
      const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
        if (meta.mediaTime >= seg.end) {
          video.pause();
          resolve();
          return;
        }
        render(meta.mediaTime);
        onProgress('Renderizando', Math.min(1, (done + meta.mediaTime - seg.start) / length) * 0.8);
        video.requestVideoFrameCallback(onFrame);
      };
      video.requestVideoFrameCallback(onFrame);
      video.onended = () => resolve();
    });

    if (i === 0) rec.start(1000);
    else rec.resume();
    await video.play();
    await finished;
    rec.pause();
    done += seg.end - seg.start;
  }

  const stopped = new Promise((r) => (rec.onstop = r));
  rec.stop();
  await stopped;
  audioCtx.close();
  video.remove();

  onProgress('Codificando', 0.8);
  const off = window.zinc.onExportProgress((p) => onProgress('Codificando', 0.8 + p * 0.2));
  try {
    const webm = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer();
    return await window.zinc.encodeExport(webm, out, { fps: opts.fps, duration: length });
  } finally {
    off();
  }
}
