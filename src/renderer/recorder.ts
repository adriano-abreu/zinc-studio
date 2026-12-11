import { streamToDisk } from './diskstream';
import type { Project, RecordStart } from './types';

/** Re-express display-normalized points in the coordinate space of the cropped area. */
function toCrop<T extends { x: number; y: number }>(points: T[], crop: RecordStart['crop']): T[] {
  if (!crop) return points;
  return points.map((p) => ({ ...p, x: (p.x - crop.x) / crop.w, y: (p.y - crop.y) / crop.h }));
}

const projectName = () => `Gravação ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;

/** The microphone, or null for none. System audio is recorded natively (WASAPI loopback). */
async function openMic(cfg: RecordStart) {
  if (!cfg.micId) return null;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: { exact: cfg.micId }, echoCancellation: true, noiseSuppression: true },
  });
  return { stream, close: () => stream.getTracks().forEach((t) => t.stop()) };
}

/** The webcam, recorded on its own next to the screen; null when none was chosen. */
async function openWebcam(cameraId: string, maxHeight: number) {
  if (!cameraId) return null;
  try {
    // "ideal" at the max resolution: the camera picks its closest mode, never above it.
    const height = maxHeight || 1080;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: { exact: cameraId },
        width: { ideal: Math.round((height * 16) / 9), max: Math.round((height * 16) / 9) },
        height: { ideal: height, max: height },
        frameRate: { ideal: 30 },
      },
    });
    const shot = stream.getVideoTracks()[0]?.getSettings().height ?? height;
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: shot > 1080 ? 16_000_000 : shot > 720 ? 8_000_000 : 4_000_000 });
    // Chunks go to a temp file as they arrive; a long webcam take never sits in memory.
    const disk = await streamToDisk(rec);
    const started = new Promise<number>((resolve) => (rec.onstart = () => resolve(Date.now())));
    const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    rec.start(1000);
    const startedAt = await started;
    return {
      startedAt,
      /** Stop and return the recording's disk-stream token, or null when discarding. */
      async finish(keep: boolean): Promise<string | null> {
        if (rec.state !== 'inactive') rec.stop();
        await stopped;
        stream.getTracks().forEach((t) => t.stop());
        if (keep) return disk.finish();
        await disk.abort();
        return null;
      },
    };
  } catch (err) {
    console.error('webcam indisponível', err);
    return null;
  }
}

const webcamMeta = (cam: { startedAt: number } | null, videoStartedAt: number) =>
  cam ? { webcam: { file: 'webcam.webm', offset: (cam.startedAt - videoStartedAt) / 1000 } } : {};

/**
 * Screen, area and window recordings: ffmpeg grabs the video without the system cursor
 * (the editor draws a smoothed one) and Rust records the system audio; the microphone and
 * webcam are recorded here and everything is muxed together afterwards.
 */
async function recordNative(cfg: RecordStart): Promise<Project | null> {
  const mic = await openMic(cfg);
  let native: { startedAt: number } | null;
  try {
    native = await window.zinc.nativeStart(cfg.displayId, cfg.crop, cfg.kind === 'window' ? cfg.sourceId : undefined, cfg.systemAudio);
  } catch (err) {
    mic?.close();
    throw err;
  }
  if (!native) {
    mic?.close();
    throw new Error('Não foi possível iniciar a captura de tela.');
  }
  const cam = await openWebcam(cfg.cameraId, cfg.cameraHeight);

  let audioStartedAt = native.startedAt;
  let rec: MediaRecorder | null = null;
  let audioDisk: Awaited<ReturnType<typeof streamToDisk>> | null = null;
  let recStopped: Promise<void> = Promise.resolve();
  if (mic) {
    rec = new MediaRecorder(mic.stream, { mimeType: 'audio/webm;codecs=opus' });
    audioDisk = await streamToDisk(rec);
    recStopped = new Promise((resolve) => (rec!.onstop = () => resolve()));
    const started = new Promise<void>((resolve) => (rec!.onstart = () => resolve()));
    rec.start(1000);
    await started;
    audioStartedAt = Date.now();
  }
  await window.zinc.recordingStarted(cfg.displayId, native.startedAt);

  let cancelled = false;
  await new Promise<void>((resolve) => {
    const offStop = window.zinc.onStop(done);
    const offCancel = window.zinc.onCancel(() => {
      cancelled = true;
      done();
    });
    function done() {
      offStop();
      offCancel();
      resolve();
    }
  });

  const duration = (Date.now() - native.startedAt) / 1000;
  // ffmpeg must stop grabbing before recordingFinished brings the main window back,
  // or the editor opening ends up in the last frames of the video.
  const grabStopped = cancelled ? window.zinc.nativeDiscard() : window.zinc.nativeStop();
  if (rec && rec.state !== 'inactive') rec.stop();
  await recStopped;
  mic?.close();
  const webcam = (await cam?.finish(!cancelled)) ?? null;
  await grabStopped;
  const tracking = await window.zinc.recordingFinished();
  if (cancelled) {
    await audioDisk?.abort();
    return null;
  }

  const audioToken = (await audioDisk?.finish()) ?? null;
  return window.zinc.nativeSave(
    audioToken,
    (audioStartedAt - native.startedAt) / 1000,
    {
      name: projectName(),
      duration,
      tracked: true,
      cursorHidden: true,
      cursor: toCrop(tracking.cursor, cfg.crop),
      clicks: toCrop(tracking.clicks, cfg.crop),
      keys: tracking.keys,
      pauses: tracking.pauses,
      // The area was cropped at capture time already.
      crop: null,
      display: tracking.display,
      ...(webcam ? webcamMeta(cam, native.startedAt) : {}),
    },
    webcam,
  );
}

/**
 * Runs one recording requested by the capture toolbar. Lives in the (hidden) main
 * window; the floating bar stops or cancels it through the Rust side. Resolves with the
 * saved project, or null when the recording was discarded.
 */
export async function record(cfg: RecordStart): Promise<Project | null> {
  try {
    return await recordNative(cfg);
  } catch (err) {
    await window.zinc.nativeDiscard().catch(() => {});
    await window.zinc.recordingFinished().catch(() => {});
    throw err;
  }
}
