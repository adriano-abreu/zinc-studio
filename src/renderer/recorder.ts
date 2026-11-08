import type { ClickSample, CursorSample, Project, RecordStart } from './types';

function pickMime() {
  for (const m of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return 'video/webm';
}

/** Re-express display-normalized points in the coordinate space of the cropped area. */
function toCrop<T extends { x: number; y: number }>(points: T[], crop: RecordStart['crop']): T[] {
  if (!crop) return points;
  return points.map((p) => ({ ...p, x: (p.x - crop.x) / crop.w, y: (p.y - crop.y) / crop.h }));
}

const projectName = () => `Gravação ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;

/** System audio (loopback) and/or microphone mixed into one track, or null for none. */
async function openAudio(cfg: RecordStart) {
  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  const streams: MediaStream[] = [];
  if (cfg.systemAudio) {
    // Chromium only hands out loopback audio together with a video track; take a tiny
    // one and drop it. The legacy desktop capturer is used because the newer one waits
    // for the screen to change before delivering anything (up to 5 s on a still screen).
    const display = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'desktop' } },
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: cfg.screenSourceId, maxWidth: 320, maxHeight: 180, maxFrameRate: 1 } },
    } as unknown as MediaStreamConstraints);
    display.getVideoTracks().forEach((t) => t.stop());
    if (display.getAudioTracks().length) {
      audioCtx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(dest);
      streams.push(display);
    }
  }
  if (cfg.micId) {
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: cfg.micId }, echoCancellation: true, noiseSuppression: true },
    });
    audioCtx.createMediaStreamSource(mic).connect(dest);
    streams.push(mic);
  }
  const close = () => {
    streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    audioCtx.close();
  };
  if (!streams.length) {
    close();
    return null;
  }
  return { stream: dest.stream, close };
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
    const chunks: Blob[] = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: shot > 1080 ? 16_000_000 : shot > 720 ? 8_000_000 : 4_000_000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const started = new Promise<number>((resolve) => (rec.onstart = () => resolve(Date.now())));
    const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    rec.start(1000);
    const startedAt = await started;
    return {
      startedAt,
      /** Stop and return the recording, or null when discarding. */
      async finish(keep: boolean) {
        if (rec.state !== 'inactive') rec.stop();
        await stopped;
        stream.getTracks().forEach((t) => t.stop());
        return keep && chunks.length ? new Blob(chunks, { type: 'video/webm' }).arrayBuffer() : null;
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
 * (the editor draws a smoothed one), while audio is recorded here and muxed in afterwards.
 * Resolves undefined when native capture is unavailable, so the caller can fall back.
 */
async function recordNative(cfg: RecordStart): Promise<Project | null | undefined> {
  const audio = await openAudio(cfg);
  const native = await window.zinc.nativeStart(cfg.displayId, cfg.crop, cfg.kind === 'window' ? cfg.sourceId : undefined);
  if (!native) {
    audio?.close();
    return undefined;
  }
  const cam = await openWebcam(cfg.cameraId, cfg.cameraHeight);

  const chunks: Blob[] = [];
  let audioStartedAt = native.startedAt;
  let rec: MediaRecorder | null = null;
  let recStopped: Promise<void> = Promise.resolve();
  if (audio) {
    rec = new MediaRecorder(audio.stream, { mimeType: 'audio/webm;codecs=opus' });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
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
  audio?.close();
  const webcam = (await cam?.finish(!cancelled)) ?? null;
  await grabStopped;
  const tracking = await window.zinc.recordingFinished();
  if (cancelled) return null;

  const audioBuf = chunks.length ? await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer() : null;
  return window.zinc.nativeSave(
    audioBuf,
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
 * window; the floating bar stops or cancels it through IPC. Resolves with the saved
 * project, or null when the recording was discarded.
 */
export async function record(cfg: RecordStart): Promise<Project | null> {
  try {
    const project = await recordNative(cfg);
    if (project !== undefined) return project;
  } catch (err) {
    await window.zinc.nativeDiscard().catch(() => {});
    await window.zinc.recordingFinished();
    throw err;
  }
  let cleanup = () => {};
  try {
    await window.zinc.prepareCapture(cfg.sourceId, cfg.systemAudio);
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 60 }, width: { ideal: cfg.size.width }, height: { ideal: cfg.size.height } },
      audio: cfg.systemAudio,
    });

    // Mix system audio + microphone into a single track (MediaRecorder takes one).
    const audioCtx = new AudioContext();
    const mixDest = audioCtx.createMediaStreamDestination();
    let hasAudio = false;
    if (display.getAudioTracks().length) {
      audioCtx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(mixDest);
      hasAudio = true;
    }
    let mic: MediaStream | null = null;
    if (cfg.micId) {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: cfg.micId }, echoCancellation: true, noiseSuppression: true },
      });
      audioCtx.createMediaStreamSource(mic).connect(mixDest);
      hasAudio = true;
    }
    const stream = new MediaStream([...display.getVideoTracks(), ...(hasAudio ? mixDest.stream.getAudioTracks() : [])]);
    cleanup = () => {
      display.getTracks().forEach((t) => t.stop());
      mic?.getTracks().forEach((t) => t.stop());
      audioCtx.close();
    };

    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream, { mimeType: pickMime(), videoBitsPerSecond: 25_000_000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    let cancelled = false;
    const offStop = window.zinc.onStop(() => rec.state !== 'inactive' && rec.stop());
    const offCancel = window.zinc.onCancel(() => {
      cancelled = true;
      if (rec.state !== 'inactive') rec.stop();
    });
    // The user can also end the capture from Windows' own UI.
    display.getVideoTracks()[0].onended = () => rec.state !== 'inactive' && rec.stop();

    let startedAt = 0;
    const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    rec.onstart = () => {
      startedAt = Date.now();
      window.zinc.recordingStarted(cfg.kind === 'window' ? '' : cfg.displayId, startedAt);
    };
    rec.start(1000);
    const cam = await openWebcam(cfg.cameraId, cfg.cameraHeight);
    await stopped;
    offStop();
    offCancel();

    const duration = (Date.now() - startedAt) / 1000;
    cleanup();
    const webcam = (await cam?.finish(!cancelled)) ?? null;
    const tracking = await window.zinc.recordingFinished();
    if (cancelled) return null;

    const tracked = cfg.kind !== 'window';
    const cursor: CursorSample[] = tracked ? toCrop(tracking.cursor, cfg.crop) : [];
    const clicks: ClickSample[] = tracked ? toCrop(tracking.clicks, cfg.crop) : [];
    const blob = new Blob(chunks, { type: 'video/webm' });
    return await window.zinc.saveProject(
      await blob.arrayBuffer(),
      {
        name: projectName(),
        duration,
        tracked,
        cursor,
        clicks,
        keys: tracking.keys,
        pauses: tracking.pauses,
        crop: cfg.crop,
        display: tracking.display,
        ...(webcam ? webcamMeta(cam, startedAt) : {}),
      },
      webcam,
    );
  } catch (err) {
    cleanup();
    await window.zinc.recordingFinished();
    throw err;
  }
}
