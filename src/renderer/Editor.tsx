import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { preloadCursors } from './cursors';
import { CommandPalette, ConfirmDialog, ContextMenu, type Command, type ConfirmState, type MenuItem, type MenuState } from './controls';
import { extractDragPatches, type DragPatch } from './dragfix';
import { exportVideo, loadExportOptions, renderStill, saveExportOptions, type ExportOptions } from './exporter';
import { formatTime } from './format';
import { Icon } from './icons';
import { Inspector, type Tab } from './Inspector';
import { loadPresets, lookOf, savePresets, startingLook } from './look';
import { autoZooms, DEFAULT_ZOOM, finishCursor, removeShakes, simulateCamera, smoothCursor } from './motion';
import { aspectRatio, drawFrame, layout, outputSize, type FrameInput, type Layout } from './render';
import { canJoin, editedTime, joinWith, keptLength, migrateEdits, musicSpan, segmentAt, segmentFrom, segmentsAround, sourceTime, splitAt } from './segments';
import { clicksBetween, loadSounds, playClick, playPop, playWhoosh, zoomCues } from './sounds';
import { StageOverlay } from './StageOverlay';
import { loadPrefs } from './prefs';
import { MAX_SCALE, Timeline, type Selection } from './Timeline';
import { autoSteps, DEFAULT_TUTORIAL, popCues } from './tutorial';
import type { Edits, Look, Mask, Project, QuickRequest, Segment, Step, Zoom } from './types';

const SKIP = 5;
const FRAME = 1 / 60;

function defaultEdits(p: Project, duration: number): Edits {
  return {
    ...startingLook(),
    segments: segmentsAround(p.pauses, duration),
    zooms: p.tracked && loadPrefs().autoZoom ? autoZooms(p.clicks, duration) : [],
    masks: [],
    music: null,
  };
}

/** Peak level of a project file's audio in fixed-size buckets, computed by ffmpeg in the main process. */
async function audioPeaks(projectId: string, file: string, buckets = 4000): Promise<Float32Array | null> {
  const peaks = await window.zinc.audioPeaks(projectId, file, buckets).catch(() => null);
  return peaks ? Float32Array.from(peaks) : null;
}

type EditorProps = {
  projectId: string;
  onClose: () => void;
  /** An export asked for by the mini player, run as soon as the project is loaded. */
  quickExport?: QuickRequest | null;
  onQuickHandled?: () => void;
};

export function Editor({ projectId, onClose, quickExport, onQuickHandled }: EditorProps) {
  const [project, setProject] = useState<Project | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [webcamUrl, setWebcamUrl] = useState<string | null>(null);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [musicWave, setMusicWave] = useState<{ peaks: Float32Array | null; duration: number } | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [duration, setDuration] = useState(0);
  const [sourceAspect, setSourceAspect] = useState(16 / 9);
  const [edits, setEdits] = useState<Edits | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState<Tab>('bg');
  const [tlScale, setTlScale] = useState(1);
  const [box, setBox] = useState<Layout | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [notice, setNotice] = useState<ConfirmState>(null);
  const [palette, setPalette] = useState(false);
  const [exporting, setExporting] = useState<{ stage: string; progress: number } | null>(null);
  const [toast, setToast] = useState<{ text: string; path?: string } | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [name, setName] = useState('');
  const [dragPatches, setDragPatches] = useState<DragPatch[] | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const webcamRef = useRef<HTMLVideoElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const exportSignal = useRef({ cancelled: false });
  const audioCtx = useRef<AudioContext | null>(null);
  const lastClickT = useRef(0);

  // Decode the click and zoom sounds ahead of time, so the first one is not late.
  useEffect(() => {
    if (edits?.clickSound || edits?.zoomSound) loadSounds((audioCtx.current ??= new AudioContext()), { click: edits.clickSound, zoom: edits.zoomSound });
  }, [edits?.clickSound, edits?.zoomSound]);

  // ---------- load ----------
  useEffect(() => {
    // Media is streamed from disk (zinc-media://), never loaded whole, so long recordings
    // open as fast as short ones.
    let live = true;
    window.zinc.loadProject(projectId).then(({ project, videoFile }) => {
      if (!live) return;
      setProject(project);
      setName(project.name);
      setVideoUrl(window.zinc.mediaUrl(project.id, videoFile));
      audioPeaks(project.id, videoFile).then((p) => live && setPeaks(p));
      if (project.webcam) setWebcamUrl(window.zinc.mediaUrl(project.id, project.webcam.file));
    });
    return () => {
      live = false;
    };
  }, [projectId]);

  // Clean patches for window drags, where Windows burns its own cursor into the video.
  useEffect(() => {
    if (!project?.cursorHidden || project.dragsClean || !videoUrl) return setDragPatches(null);
    let live = true;
    extractDragPatches(videoUrl, project.clicks, project.cursor, project.crop, project.display.scaleFactor)
      .then((p) => live && setDragPatches(p))
      .catch(() => live && setDragPatches(null));
    return () => {
      live = false;
    };
  }, [project, videoUrl]);

  const onMeta = () => {
    const v = videoRef.current!;
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : project!.duration;
    const c = project!.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    if (v.videoWidth && v.videoHeight) setSourceAspect((v.videoWidth * c.w) / (v.videoHeight * c.h));
    setDuration(d);
    setEdits((e) => e ?? (project!.edits ? migrateEdits(project!.edits, d) : defaultEdits(project!, d)));
  };

  // Background music, loaded from the project folder.
  const musicFile = edits?.music?.file;
  useEffect(() => {
    setMusicWave(null);
    if (!musicFile || !project) return setMusicUrl(null);
    let live = true;
    setMusicUrl(window.zinc.mediaUrl(project.id, musicFile));
    // The timeline draws the song's waveform.
    audioPeaks(project.id, musicFile).then((peaks) => live && setMusicWave((w) => ({ peaks, duration: w?.duration ?? 0 })));
    return () => {
      live = false;
    };
  }, [musicFile, project]);

  // Undo/redo: every change to the edits is a step; changes landing in quick succession
  // (a slider drag, a handle drag) are folded into one.
  const history = useRef({ past: [] as Edits[], future: [] as Edits[], prev: null as Edits | null, at: 0, applying: false });
  const [, setHistoryTick] = useState(0);
  useEffect(() => {
    const h = history.current;
    if (!edits) return;
    if (h.applying) h.applying = false;
    else if (h.prev && h.prev !== edits) {
      const now = performance.now();
      if (now - h.at > 300) {
        h.past.push(h.prev);
        if (h.past.length > 200) h.past.shift();
      }
      h.at = now;
      h.future = [];
      setHistoryTick((n) => n + 1);
    }
    h.prev = edits;
  }, [edits]);

  const travel = (from: 'past' | 'future') => {
    const h = history.current;
    const target = h[from].pop();
    if (!target || !edits) return;
    (from === 'past' ? h.future : h.past).push(edits);
    h.applying = true;
    h.at = 0;
    setEdits(target);
    setSelection(null);
    setHistoryTick((n) => n + 1);
  };
  const undo = () => travel('past');
  const redo = () => travel('future');

  // Persist edits (debounced), and remember the look for "use the last project".
  useEffect(() => {
    if (!edits || !project) return;
    const id = setTimeout(() => {
      window.zinc.updateProject(project.id, { edits });
      savePresets({ ...loadPresets(), last: lookOf(edits) });
    }, 400);
    return () => clearTimeout(id);
  }, [edits, project]);

  // The picked cursor set's images; the preview redraws once they are in.
  useEffect(() => {
    if (edits?.cursorPointer) void preloadCursors(edits.cursorPointer).then(() => draw());
  }, [edits?.cursorPointer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Custom background image.
  useEffect(() => {
    if (!edits?.customBackground) {
      imageRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => draw();
    img.src = edits.customBackground;
    imageRef.current = img;
  }, [edits?.customBackground]); // eslint-disable-line react-hooks/exhaustive-deps

  const camera = useMemo(() => {
    if (!edits || !project || !duration) return [];
    return simulateCamera(edits, project.cursor, project.clicks, duration);
  }, [edits?.zooms, edits?.motion, edits?.clickPunch, project, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // The cursor the editor draws (only when the recording left the system cursor out).
  const cursorOpts = edits && { hideIdle: edits.hideIdleCursor, idleDelay: edits.idleDelay, loop: edits.loopCursor, duration };
  const pointer = useMemo(() => {
    if (!edits || !cursorOpts || !project?.cursorHidden || edits.cursorSize <= 0) return null;
    const raw = edits.removeShakes ? removeShakes(project.cursor, project.clicks) : project.cursor;
    return finishCursor(smoothCursor(raw, edits.cursorMotion), project.cursor, cursorOpts);
  }, [edits?.cursorMotion, edits?.cursorSize, edits?.removeShakes, edits?.hideIdleCursor, edits?.idleDelay, edits?.loopCursor, project, duration]); // eslint-disable-line react-hooks/exhaustive-deps
  const rawPointer = useMemo(() => {
    if (!edits || !cursorOpts || !project?.cursorHidden || !edits.segments.some((s) => s.rawCursor)) return null;
    return finishCursor(project.cursor, project.cursor, cursorOpts);
  }, [edits?.segments, edits?.hideIdleCursor, edits?.idleDelay, edits?.loopCursor, project, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- selection ----------
  const zoom = selection?.kind === 'zoom' ? edits?.zooms.find((z) => z.id === selection.id) ?? null : null;
  const segment = selection?.kind === 'segment' ? edits?.segments.find((s) => s.id === selection.id) ?? null : null;
  const mask = selection?.kind === 'mask' ? edits?.masks.find((m) => m.id === selection.id) ?? null : null;
  const step = selection?.kind === 'step' ? edits?.tutorial?.steps.find((s) => s.id === selection.id) ?? null : null;
  const musicSelected = selection?.kind === 'music' && !!edits?.music;
  // Editing a mask, a step's selector or a fixed zoom focus shows the whole shot, so it can be placed.
  const flat = !!mask || !!step || (!!zoom && !zoom.follow);

  // ---------- drawing ----------
  const frameInput = useCallback(
    (t: number): Omit<FrameInput, 'ctx' | 'W' | 'H'> | null => {
      const video = videoRef.current;
      if (!video || !edits || !project) return null;
      return {
        video,
        t,
        edits,
        camera,
        clicks: project.clicks,
        keys: project.keys,
        image: imageRef.current,
        crop: project.crop,
        pointer,
        rawPointer,
        webcam: webcamRef.current && project.webcam ? { video: webcamRef.current, offset: project.webcam.offset } : null,
        flat,
        dragPatches,
        trackedCursor: project.cursor,
      };
    },
    [edits, project, camera, pointer, rawPointer, flat, webcamUrl, dragPatches], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Draw the current video frame. Pass the frame's own timestamp when known so the
   *  camera matches exactly what the frame shows. */
  const draw = useCallback(
    (frameTime?: number) => {
      const canvas = canvasRef.current;
      const f = frameInput(frameTime ?? videoRef.current?.currentTime ?? 0);
      if (!canvas || !f) return;
      drawFrame({ ...f, ctx: canvas.getContext('2d')!, W: canvas.width, H: canvas.height });
    },
    [frameInput],
  );

  // Fit the canvas to the stage at device resolution.
  const ratio = edits ? aspectRatio(edits, sourceAspect) : 16 / 9;
  useEffect(() => {
    if (!edits) return;
    const stage = stageRef.current!;
    const fit = () => {
      const r = stage.getBoundingClientRect();
      let w = r.width - 48;
      let h = w / ratio;
      if (h > r.height - 48) {
        h = r.height - 48;
        w = h * ratio;
      }
      const c = canvasRef.current!;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      c.width = Math.round(w * devicePixelRatio);
      c.height = Math.round(h * devicePixelRatio);
      const v = videoRef.current;
      const crop = project?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
      setBox(layout(w, h, edits, (v?.videoWidth || 1920) * crop.w, (v?.videoHeight || 1080) * crop.h));
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [ratio, edits?.padding, edits?.inset, draw]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => draw(), [draw]);

  /** Keep the webcam and music in step with the main video at source time t. */
  const syncSide = useCallback(
    (t: number, play: boolean) => {
      const cam = webcamRef.current;
      if (cam && project?.webcam) {
        const want = t - project.webcam.offset;
        if (want < 0 || want > (cam.duration || Infinity)) cam.pause();
        else {
          if (Math.abs(cam.currentTime - want) > 0.15) cam.currentTime = want;
          if (play && cam.paused) cam.play().catch(() => {});
          if (!play && !cam.paused) cam.pause();
        }
      }
      const m = musicRef.current;
      if (m && edits?.music) {
        const e = editedTime(edits.segments, t);
        const span = musicSpan(edits.music, keptLength(edits.segments));
        if (e < span.start || e >= span.end) {
          if (!m.paused) m.pause();
        } else {
          // The song plays from `offset`, looping from its own start if it runs out.
          const pos = span.offset + (e - span.start);
          const want = m.duration ? pos % m.duration : pos;
          m.volume = Math.min(1, edits.music.volume);
          if (Math.abs(m.currentTime - want) > 0.25) m.currentTime = want;
          if (play && m.paused) m.play().catch(() => {});
          if (!play && !m.paused) m.pause();
        }
      }
    },
    [project, edits],
  );

  // Playback loop: draw once per decoded video frame using that frame's media time
  // (video.currentTime follows the audio clock and drifts against the picture, which
  // made the camera wobble relative to the cursor). Cut ranges are jumped over, and
  // each piece plays at its own speed and volume.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playing || !edits) return;
    let id = 0;
    // Where we last jumped over a cut. The frame shown after that seek can sit a few ms
    // before the target, which must not trigger the jump again (it would loop forever).
    let jumpedTo = -1;
    lastClickT.current = v.currentTime;
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      if (v.seeking) {
        id = v.requestVideoFrameCallback(onFrame);
        return;
      }
      let t = meta.mediaTime;
      const ahead = segmentFrom(edits.segments, t);
      if (ahead && ahead.start === jumpedTo && t < ahead.start && ahead.start - t < 0.1) t = ahead.start;
      const seg = segmentFrom(edits.segments, t);
      if (!seg) {
        if (loop) {
          v.currentTime = edits.segments[0].start;
          jumpedTo = edits.segments[0].start;
          lastClickT.current = edits.segments[0].start;
          id = v.requestVideoFrameCallback(onFrame);
          return;
        }
        v.pause();
        setPlaying(false);
        syncSide(t, false);
        setTime(Math.min(t, duration));
        return;
      }
      if (t < seg.start - 1e-3) {
        v.currentTime = seg.start;
        jumpedTo = seg.start;
        lastClickT.current = seg.start;
      } else {
        const rate = seg.speed ?? 1;
        if (v.playbackRate !== rate) v.playbackRate = rate;
        v.volume = Math.min(1, edits.volume * (seg.volume ?? 1));
        if (edits.clickSound && project && t > lastClickT.current) {
          const ctx = (audioCtx.current ??= new AudioContext());
          for (const _ of clicksBetween(project.clicks, lastClickT.current, t)) playClick(ctx, ctx.destination, edits.clickVolume);
        }
        if (edits.zoomSound && t > lastClickT.current) {
          const ctx = (audioCtx.current ??= new AudioContext());
          for (const _ of clicksBetween(zoomCues(edits.zooms), lastClickT.current, t)) playWhoosh(ctx, ctx.destination, edits.zoomVolume);
        }
        const pops = popCues(edits);
        if (pops.length && t > lastClickT.current) {
          const ctx = (audioCtx.current ??= new AudioContext());
          for (const _ of clicksBetween(pops, lastClickT.current, t)) playPop(ctx, ctx.destination, edits.tutorial?.popVolume ?? DEFAULT_TUTORIAL.popVolume!);
        }
        lastClickT.current = t;
        syncSide(t, true);
        setTime(t);
        draw(t);
      }
      id = v.requestVideoFrameCallback(onFrame);
    };
    id = v.requestVideoFrameCallback(onFrame);
    const ended = () => {
      if (loop) {
        v.currentTime = edits.segments[0].start;
        v.play();
      } else setPlaying(false);
    };
    v.addEventListener('ended', ended);
    return () => {
      v.cancelVideoFrameCallback(id);
      v.removeEventListener('ended', ended);
    };
  }, [playing, draw, edits, duration, loop, syncSide, project]);

  const seek = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v) return;
      const clamped = Math.min(Math.max(0, t), duration);
      v.currentTime = clamped;
      setTime(clamped);
      syncSide(clamped, !v.paused);
    },
    [duration, syncSide],
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !edits) return;
    if (playing) {
      v.pause();
      setPlaying(false);
      syncSide(v.currentTime, false);
    } else {
      // Start from the playhead, or from the next kept segment when it sits in a cut.
      const segs = edits.segments;
      const here = segmentAt(segs, v.currentTime);
      if (!here || here.end - v.currentTime < 0.05) v.currentTime = (segmentFrom(segs, v.currentTime + 0.05) ?? segs[0]).start;
      v.play();
      setPlaying(true);
    }
  }, [playing, edits, syncSide]);

  // ---------- edits helpers ----------
  const set = <K extends keyof Edits>(k: K, v: Edits[K]) => setEdits((e) => e && { ...e, [k]: v });
  const setLook = (patch: Partial<Look>) => setEdits((e) => e && { ...e, ...patch });
  const updateZoom = (id: string, patch: Partial<Zoom>) =>
    setEdits((e) => e && { ...e, zooms: e.zooms.map((z) => (z.id === id ? { ...z, ...patch } : z)) });
  const updateMask = (id: string, patch: Partial<Mask>) =>
    setEdits((e) => e && { ...e, masks: e.masks.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  const updateSegment = (id: string, patch: Partial<Segment>) =>
    setEdits((e) => e && { ...e, segments: e.segments.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const updateStep = (id: string, patch: Partial<Step>) =>
    setEdits((e) => e?.tutorial ? { ...e, tutorial: { ...e.tutorial, steps: e.tutorial.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) } } : e);

  /** One step per click. Steps that land on the same click keep the text already written for them. */
  const generateSteps = () => {
    if (!edits || !project) return;
    const old = edits.tutorial?.steps ?? [];
    const steps = autoSteps(project.clicks, duration).map((s) => {
      const same = old.find((o) => Math.abs(o.t - s.t) < 0.3);
      return same ? { ...s, id: same.id, box: same.box, caption: same.caption, disabled: same.disabled } : s;
    });
    set('tutorial', { ...DEFAULT_TUTORIAL, ...edits.tutorial, enabled: true, steps });
    if (!steps.length) setToast({ text: 'Nenhum clique encontrado nesta gravação.' });
  };

  const removeStep = (id: string) => {
    if (!edits?.tutorial) return;
    set('tutorial', { ...edits.tutorial, steps: edits.tutorial.steps.filter((s) => s.id !== id) });
    setSelection(null);
  };

  const selectStep = (s: Step) => {
    setSelection({ kind: 'step', id: s.id });
    seek(s.t);
  };

  const addZoomAt = (t: number) => {
    if (!edits) return;
    const start = Math.max(0, t - 0.2);
    const end = Math.min(duration, start + 2.5);
    if (edits.zooms.some((z) => start < z.end && end > z.start)) return;
    const z: Zoom = { id: crypto.randomUUID(), start, end, scale: DEFAULT_ZOOM, follow: project!.tracked, x: 0.5, y: 0.5 };
    set('zooms', [...edits.zooms, z].sort((a, b) => a.start - b.start));
    setSelection({ kind: 'zoom', id: z.id });
  };

  const addMaskAt = (t: number, kind: Mask['kind'] = 'blur') => {
    if (!edits) return;
    // Start a little early so the mask has faded in by the playhead.
    const m: Mask = { id: crypto.randomUUID(), start: Math.max(0, t - 0.3), end: Math.min(duration, t + 3), kind, x: 0.35, y: 0.35, w: 0.3, h: 0.2, strength: kind === 'blur' ? 0.6 : 0.55 };
    set('masks', [...edits.masks, m].sort((a, b) => a.start - b.start));
    setSelection({ kind: 'mask', id: m.id });
  };

  // Skips move through the edited video, so cut ranges are stepped over.
  const skip = (dt: number) => {
    const v = videoRef.current;
    if (!v || !edits) return;
    const e = Math.min(keptLength(edits.segments) - 0.01, Math.max(0, editedTime(edits.segments, v.currentTime) + dt));
    seek(sourceTime(edits.segments, e));
  };
  const toStart = () => edits && seek(edits.segments[0].start);
  const toEnd = () => edits && seek(edits.segments[edits.segments.length - 1].end - 0.01);

  /** Scissors: split the clip under the playhead. */
  const cut = () => {
    if (!edits) return;
    const t = videoRef.current?.currentTime ?? time;
    const next = splitAt(edits.segments, t);
    if (!next) return;
    set('segments', next);
    const piece = next.find((s) => s.start === t);
    setSelection(piece ? { kind: 'segment', id: piece.id } : null);
  };

  const removeSegment = (id: string) => {
    if (!edits || edits.segments.length < 2) return;
    const next = edits.segments.filter((s) => s.id !== id);
    set('segments', next);
    setSelection(null);
    // Land the playhead on the seam where the pieces now join.
    seek(sourceTime(next, editedTime(next, videoRef.current?.currentTime ?? time)));
  };

  const mergeSegment = (id: string, dir: -1 | 1) => {
    if (!edits) return;
    const next = joinWith(edits.segments, id, dir);
    if (!next) return;
    set('segments', next);
    const i = edits.segments.findIndex((s) => s.id === id);
    const kept = next.find((s) => s.start <= edits.segments[i].start && s.end >= edits.segments[i].end);
    setSelection(kept ? { kind: 'segment', id: kept.id } : null);
  };

  const resetCuts = () => {
    if (!edits) return;
    set('segments', [{ id: crypto.randomUUID(), start: 0, end: duration }]);
    setSelection(null);
  };

  const duplicateZoom = (z: Zoom) => {
    if (!edits) return;
    const len = z.end - z.start;
    // Right after the original, or in the first gap long enough after it.
    let start = z.end;
    for (const o of [...edits.zooms].sort((a, b) => a.start - b.start)) if (o.end > start && o.start < start + len) start = o.end;
    if (start + len > duration) return setToast({ text: 'Não há espaço para duplicar este zoom.' });
    const copy = { ...z, id: crypto.randomUUID(), start, end: start + len };
    set('zooms', [...edits.zooms, copy].sort((a, b) => a.start - b.start));
    setSelection({ kind: 'zoom', id: copy.id });
  };

  const splitZoom = (z: Zoom) => {
    if (!edits) return;
    const at = time > z.start + 0.5 && time < z.end - 0.5 ? time : (z.start + z.end) / 2;
    if (at - z.start < 0.5 || z.end - at < 0.5) return;
    const b = { ...z, id: crypto.randomUUID(), start: at };
    set('zooms', edits.zooms.flatMap((o) => (o.id === z.id ? [{ ...z, end: at }, b] : [o])));
  };

  const removeZoom = (id: string) => {
    if (!edits) return;
    set('zooms', edits.zooms.filter((z) => z.id !== id));
    setSelection(null);
  };

  const duplicateMask = (m: Mask) => {
    if (!edits) return;
    const len = m.end - m.start;
    const start = Math.min(duration - len, m.end);
    const copy = { ...m, id: crypto.randomUUID(), start, end: start + len, x: Math.min(1 - m.w, m.x + 0.03), y: Math.min(1 - m.h, m.y + 0.03) };
    set('masks', [...edits.masks, copy].sort((a, b) => a.start - b.start));
    setSelection({ kind: 'mask', id: copy.id });
  };

  const removeMask = (id: string) => {
    if (!edits) return;
    set('masks', edits.masks.filter((m) => m.id !== id));
    setSelection(null);
  };

  const removeSelected = () => {
    if (musicSelected) {
      set('music', null);
      setSelection(null);
    } else if (zoom) removeZoom(zoom.id);
    else if (mask) removeMask(mask.id);
    else if (step) removeStep(step.id);
    else if (segment) removeSegment(segment.id);
  };

  const attachMusic = async () => {
    if (!project) return;
    const f = await window.zinc.attachFile(project.id);
    if (f) set('music', { file: f.file, name: f.name, volume: 0.25, fade: true });
  };

  const rename = () => {
    if (!project) return;
    const n = name.trim();
    if (!n || n === project.name) return setName(project.name);
    window.zinc.updateProject(project.id, { name: n });
    setProject({ ...project, name: n });
  };

  const canCut = !!edits && !!splitAt(edits.segments, time);
  const safeName = (project?.name ?? 'zinc').replace(/[\\/:*?"<>|]/g, '-');

  // ---------- still frames ----------
  const still = (height = 1080) => {
    const f = frameInput(videoRef.current?.currentTime ?? time);
    return f ? renderStill({ ...f, flat: false }, height, sourceAspect) : null;
  };
  const saveFrame = async () => {
    const png = still(loadExportOptions().height);
    if (!png) return;
    const path = await window.zinc.saveImage(`${safeName} ${formatTime(editedTime(edits!.segments, time)).replace(/:/g, '-')}`, png);
    if (path) setToast({ text: 'Quadro salvo.', path });
  };
  const copyFrame = async () => {
    const png = still();
    if (!png) return;
    await window.zinc.copyImage(png);
    setToast({ text: 'Quadro copiado para a área de transferência.' });
  };

  async function runExport(opts: ExportOptions, quickOut?: string) {
    const quick = !!quickOut;
    if (!project || !edits || !videoUrl) return;
    if (!quick) saveExportOptions(opts);
    const out = quickOut ?? (await window.zinc.chooseExport(safeName, opts.format));
    if (!out) return;
    setShowExport(false);
    videoRef.current?.pause();
    setPlaying(false);
    syncSide(time, false);
    setToast(null);
    exportSignal.current = { cancelled: false };
    try {
      const path = await exportVideo({
        projectId: project.id,
        videoUrl,
        webcamUrl: edits.camera.visible ? webcamUrl : null,
        webcamOffset: project.webcam?.offset ?? 0,
        out,
        opts,
        edits,
        camera,
        clicks: project.clicks,
        keys: project.keys ?? [],
        image: imageRef.current,
        crop: project.crop ?? null,
        pointer,
        rawPointer,
        dragPatches,
        trackedCursor: project.cursor,
        sourceAspect,
        onProgress: (stage, progress) => {
          setExporting({ stage, progress });
          if (quick) window.zinc.quickReport('progress', { stage, progress });
        },
        signal: exportSignal.current,
      });
      if (quick) window.zinc.quickReport('done', { out: path ?? null });
      else setToast(path ? { text: 'Exportado.', path } : { text: 'Exportação cancelada.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (quick) window.zinc.quickReport('done', { out: null, error: message });
      else setNotice({ title: 'Falha ao exportar', message });
    } finally {
      setExporting(null);
    }
  }

  // Quick export from the mini player: waits for the project to finish loading.
  const quickBusy = useRef(false);
  useEffect(() => {
    if (!quickExport || !project || !edits || !videoUrl || quickBusy.current) return;
    quickBusy.current = true;
    onQuickHandled?.();
    runExport(quickExport.opts, quickExport.out).finally(() => (quickBusy.current = false));
  });
  useEffect(() => window.zinc.onQuickCancel(() => (exportSignal.current.cancelled = true)), []);

  // ---------- menus ----------
  const itemMenu = (sel: NonNullable<Selection>): MenuItem[] => {
    if (!edits) return [];
    if (sel.kind === 'music') {
      const m = edits.music;
      if (!m) return [];
      const total = keptLength(edits.segments);
      const span = musicSpan(m, total);
      const at = editedTime(edits.segments, time);
      return [
        { label: 'Começar no cursor', disabled: at >= span.end - 0.5, onClick: () => set('music', { ...m, start: at }) },
        { label: 'Terminar no cursor', disabled: at <= span.start + 0.5, onClick: () => set('music', { ...m, end: at }) },
        'sep',
        { label: 'Ocupar o vídeo inteiro', onClick: () => set('music', { ...m, start: undefined, end: undefined, offset: undefined }) },
        { label: m.fade ? 'Sem entrada e saída suaves' : 'Entrada e saída suaves', onClick: () => set('music', { ...m, fade: !m.fade }) },
        'sep',
        { label: 'Remover música', danger: true, onClick: () => { set('music', null); setSelection(null); } },
      ];
    }
    if (sel.kind === 'zoom') {
      const z = edits.zooms.find((o) => o.id === sel.id);
      if (!z) return [];
      return [
        { label: z.kind === 'loupe' ? 'Mudar para zoom de câmera' : 'Mudar para lupa', onClick: () => updateZoom(z.id, { kind: z.kind === 'loupe' ? 'camera' : 'loupe' }) },
        { label: z.instant ? 'Animar entrada e saída' : 'Sem animação', onClick: () => updateZoom(z.id, { instant: !z.instant }) },
        ...(project?.tracked ? [{ label: z.follow ? 'Fixar num ponto' : 'Seguir o mouse', onClick: () => updateZoom(z.id, { follow: !z.follow }) }] : []),
        { label: z.disabled ? 'Ativar' : 'Desativar', onClick: () => updateZoom(z.id, { disabled: !z.disabled }) },
        'sep',
        { label: 'Usar esta intensidade em todos', onClick: () => set('zooms', edits.zooms.map((o) => ({ ...o, scale: z.scale }))) },
        { label: 'Duplicar', onClick: () => duplicateZoom(z) },
        { label: 'Dividir no cursor', onClick: () => splitZoom(z) },
        'sep',
        { label: 'Remover', danger: true, hint: 'Del', onClick: () => removeZoom(z.id) },
      ];
    }
    if (sel.kind === 'mask') {
      const m = edits.masks.find((o) => o.id === sel.id);
      if (!m) return [];
      return [
        { label: m.kind === 'blur' ? 'Mudar para destaque' : 'Mudar para desfoque', onClick: () => updateMask(m.id, { kind: m.kind === 'blur' ? 'highlight' : 'blur' }) },
        { label: m.disabled ? 'Ativar' : 'Desativar', onClick: () => updateMask(m.id, { disabled: !m.disabled }) },
        { label: 'Duplicar', onClick: () => duplicateMask(m) },
        'sep',
        { label: 'Remover', danger: true, hint: 'Del', onClick: () => removeMask(m.id) },
      ];
    }
    const i = edits.segments.findIndex((s) => s.id === sel.id);
    const s = edits.segments[i];
    if (!s) return [];
    return [
      ...[1, 1.5, 2, 4].map((sp) => ({ label: `Velocidade ${sp}×`, onClick: () => updateSegment(s.id, { speed: sp }) })),
      'sep' as const,
      { label: (s.volume ?? 1) === 0 ? 'Ativar som' : 'Silenciar', onClick: () => updateSegment(s.id, { volume: (s.volume ?? 1) === 0 ? 1 : 0 }) },
      ...(project?.cursorHidden ? [{ label: s.hideCursor ? 'Mostrar cursor' : 'Esconder cursor', onClick: () => updateSegment(s.id, { hideCursor: !s.hideCursor }) }] : []),
      'sep' as const,
      { label: 'Juntar com anterior', disabled: !canJoin(edits.segments, s.id, -1), onClick: () => mergeSegment(s.id, -1) },
      { label: 'Juntar com próximo', disabled: !canJoin(edits.segments, s.id, 1), onClick: () => mergeSegment(s.id, 1) },
      'sep' as const,
      { label: 'Excluir trecho', danger: true, hint: 'Del', disabled: edits.segments.length < 2, onClick: () => removeSegment(s.id) },
    ];
  };

  const projectMenu = (x: number, y: number) =>
    setMenu({
      x,
      y,
      items: [
        { label: 'Paleta de comandos', hint: 'Ctrl+K', onClick: () => setPalette(true) },
        'sep',
        { label: 'Salvar quadro atual como imagem', onClick: saveFrame },
        { label: 'Copiar quadro atual', hint: 'Ctrl+Shift+C', onClick: copyFrame },
        'sep',
        { label: 'Duplicar projeto', onClick: () => project && window.zinc.duplicateProject(project.id).then(() => setToast({ text: 'Projeto duplicado.' })) },
        { label: 'Mostrar pasta do projeto', onClick: () => project && window.zinc.showProjectFolder(project.id) },
        'sep',
        { label: 'Restaurar cortes', onClick: resetCuts },
      ],
    });

  const commands: Command[] = !edits
    ? []
    : [
        { id: 'play', group: 'Reprodução', label: playing ? 'Pausar' : 'Reproduzir', hint: 'Espaço', run: togglePlay },
        { id: 'loop', group: 'Reprodução', label: loop ? 'Desligar repetição' : 'Repetir reprodução', hint: 'L', run: () => setLoop((l) => !l) },
        { id: 'start', group: 'Reprodução', label: 'Ir para o início', hint: 'Home', run: toStart },
        { id: 'end', group: 'Reprodução', label: 'Ir para o fim', hint: 'End', run: toEnd },
        { id: 'cut', group: 'Editar', label: 'Cortar no cursor', hint: 'S', run: cut },
        { id: 'zoom', group: 'Editar', label: 'Adicionar zoom aqui', hint: 'Z', run: () => addZoomAt(time) },
        { id: 'mask', group: 'Editar', label: 'Adicionar máscara de desfoque', hint: 'M', run: () => addMaskAt(time, 'blur') },
        { id: 'highlight', group: 'Editar', label: 'Adicionar destaque', run: () => addMaskAt(time, 'highlight') },
        ...(project?.tracked ? [{ id: 'auto', group: 'Editar', label: 'Gerar zooms pelos cliques', run: () => set('zooms', autoZooms(project.clicks, duration)) }] : []),
        { id: 'zoff', group: 'Editar', label: 'Remover todos os zooms', run: () => set('zooms', []) },
        { id: 'reset', group: 'Editar', label: 'Restaurar cortes', run: resetCuts },
        { id: 'undo', group: 'Editar', label: 'Desfazer', hint: 'Ctrl+Z', run: undo },
        { id: 'redo', group: 'Editar', label: 'Refazer', hint: 'Ctrl+Y', run: redo },
        { id: 'music', group: 'Áudio', label: 'Adicionar música de fundo', run: attachMusic },
        { id: 'keys', group: 'Visual', label: edits.showKeys ? 'Esconder atalhos de teclado' : 'Mostrar atalhos de teclado', run: () => setLook({ showKeys: !edits.showKeys }) },
        { id: 'blur', group: 'Visual', label: edits.motionBlur ? 'Desligar desfoque de movimento' : 'Ligar desfoque de movimento', run: () => setLook({ motionBlur: !edits.motionBlur }) },
        ...(project?.tracked ? [{ id: 'steps', group: 'Tutorial', label: 'Criar passos pelos cliques', run: generateSteps }] : []),
        ...(['tutorial', 'bg', 'frame', 'cursor', 'motion', 'audio', 'keys', 'color', 'presets'] as Tab[]).map((t) => ({
          id: `tab-${t}`,
          group: 'Painel',
          label: { tutorial: 'Tutorial', bg: 'Fundo', frame: 'Moldura', cursor: 'Cursor', motion: 'Zoom e movimento', webcam: 'Câmera', audio: 'Áudio', keys: 'Atalhos de teclado', color: 'Cor', presets: 'Predefinições' }[t],
          run: () => {
            setSelection(null);
            setTab(t);
          },
        })),
        { id: 'export', group: 'Exportar', label: 'Exportar vídeo…', hint: 'Ctrl+E', run: () => setShowExport(true) },
        { id: 'png', group: 'Exportar', label: 'Salvar quadro atual como imagem', run: saveFrame },
        { id: 'copy', group: 'Exportar', label: 'Copiar quadro atual', hint: 'Ctrl+Shift+C', run: copyFrame },
        { id: 'dup', group: 'Projeto', label: 'Duplicar projeto', run: () => project && window.zinc.duplicateProject(project.id).then(() => setToast({ text: 'Projeto duplicado.' })) },
        { id: 'folder', group: 'Projeto', label: 'Mostrar pasta do projeto', run: () => project && window.zinc.showProjectFolder(project.id) },
        { id: 'close', group: 'Projeto', label: 'Voltar aos projetos', run: onClose },
      ];

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // Before the input check: focus often stays on a slider after dragging it.
      if (ctrl && (k === 'z' || k === 'y')) {
        e.preventDefault();
        if (k === 'y' || e.shiftKey) redo();
        else undo();
        return;
      }
      if (ctrl && k === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      if (palette || showExport || exporting) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'range' && (e.target as HTMLInputElement).type !== 'checkbox')) return;
      if (ctrl && k === 'e') {
        e.preventDefault();
        setShowExport(true);
      } else if (ctrl && e.shiftKey && k === 'c') {
        e.preventDefault();
        copyFrame();
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        skip((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? SKIP : 1));
      } else if (e.key === ',' || e.key === '.') {
        seek((videoRef.current?.currentTime ?? time) + (e.key === ',' ? -FRAME : FRAME));
      } else if (e.key === 'Home') toStart();
      else if (e.key === 'End') toEnd();
      else if (k === 's' && !ctrl) cut();
      else if (k === 'z' && !ctrl) addZoomAt(time);
      else if (k === 'm' && !ctrl) addMaskAt(time);
      else if (k === 'l' && !ctrl) setLoop((l) => !l);
      else if (e.key === 'Escape') setSelection(null);
      else if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
      else if ((e.key === '=' || e.key === '+' || e.key === '-') && ctrl) {
        e.preventDefault();
        setTlScale((s) => Math.min(MAX_SCALE, Math.max(1, e.key === '-' ? s / 1.5 : s * 1.5)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });


  return (
    <div className="editor">
      <header className="titlebar">
        <button className="btn ghost" onClick={onClose}>
          <Icon name="back" /> Projetos
        </button>
        <div className="title-center">
          <input
            className="title-input"
            value={name}
            title="Renomear projeto"
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                setName(project?.name ?? '');
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        </div>
        <button className="icon-btn" title="Paleta de comandos (Ctrl+K)" onClick={() => setPalette(true)}>
          <Icon name="command" />
        </button>
        <button className="icon-btn" title="Mais opções" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); projectMenu(r.left, r.bottom + 4); }}>
          <Icon name="more" />
        </button>
        <button className="btn primary" disabled={!edits} onClick={() => setShowExport(true)}>
          <Icon name="export" /> Exportar
        </button>
      </header>

      <div className="editor-body">
        <div className="stage" ref={stageRef} onContextMenu={(e) => { e.preventDefault(); projectMenu(e.clientX, e.clientY); }}>
          <div className="canvas-wrap">
            <canvas ref={canvasRef} onClick={flat ? undefined : togglePlay} />
            {box && flat && edits && (
              <StageOverlay
                box={box}
                mask={mask}
                zoom={zoom}
                step={step}
                onMask={(p) => mask && updateMask(mask.id, p)}
                onZoom={(p) => zoom && updateZoom(zoom.id, p)}
                onStep={(p) => step && updateStep(step.id, p)}
              />
            )}
          </div>
          {videoUrl && (
            <video
              ref={videoRef}
              src={videoUrl}
              crossOrigin="anonymous"
              className="hidden-video"
              onLoadedMetadata={onMeta}
              onLoadedData={() => draw()}
              onSeeked={() => draw()}
              playsInline
            />
          )}
          {webcamUrl && <video ref={webcamRef} src={webcamUrl} crossOrigin="anonymous" className="hidden-video" muted playsInline onSeeked={() => draw()} onLoadedData={() => draw()} />}
          {musicUrl && <audio ref={musicRef} src={musicUrl} crossOrigin="anonymous" loop onLoadedMetadata={(e) => {
            const duration = e.currentTarget.duration;
            setMusicWave((w) => ({ peaks: w?.peaks ?? null, duration }));
          }} />}
        </div>

        {edits && project && (
          <Inspector
            tab={tab}
            onTab={setTab}
            edits={edits}
            project={project}
            set={set}
            setLook={setLook}
            onAutoZooms={() => set('zooms', autoZooms(project.clicks, duration))}
            onAttachMusic={attachMusic}
            musicSelected={musicSelected}
            zoom={zoom}
            segment={segment}
            mask={mask}
            onCloseSelection={() => setSelection(null)}
            zoomActions={{
              update: (p) => zoom && updateZoom(zoom.id, p),
              applyAll: () => zoom && set('zooms', edits.zooms.map((o) => ({ ...o, scale: zoom.scale }))),
              duplicate: () => zoom && duplicateZoom(zoom),
              split: () => zoom && splitZoom(zoom),
              remove: () => zoom && removeZoom(zoom.id),
            }}
            segmentActions={{
              update: (p) => segment && updateSegment(segment.id, p),
              speedAll: () => segment && set('segments', edits.segments.map((s) => ({ ...s, speed: segment.speed ?? 1 }))),
              merge: (dir) => segment && mergeSegment(segment.id, dir),
              remove: () => segment && removeSegment(segment.id),
              canMerge: segment ? [canJoin(edits.segments, segment.id, -1), canJoin(edits.segments, segment.id, 1)] : [false, false],
              canRemove: edits.segments.length > 1,
            }}
            maskActions={{
              update: (p) => mask && updateMask(mask.id, p),
              duplicate: () => mask && duplicateMask(mask),
              remove: () => mask && removeMask(mask.id),
            }}
            step={step}
            stepActions={{
              update: (p) => step && updateStep(step.id, p),
              remove: () => step && removeStep(step.id),
            }}
            onGenerateSteps={generateSteps}
            onSelectStep={selectStep}
          />
        )}
      </div>

      {edits && (
        <footer className="timeline-area">
          <div className="transport">
            <div className="transport-group">
              <button className="icon-btn" onClick={() => skip(-SKIP)} title={`Voltar ${SKIP}s (Shift+←)`}>
                <Icon name="skip-back" size={15} />
              </button>
              <button className="icon-btn big" onClick={togglePlay} title="Reproduzir (espaço)">
                <Icon name={playing ? 'pause' : 'play'} size={18} />
              </button>
              <button className="icon-btn" onClick={() => skip(SKIP)} title={`Avançar ${SKIP}s (Shift+→)`}>
                <Icon name="skip-fwd" size={15} />
              </button>
              <button className={`icon-btn ${loop ? 'on' : ''}`} onClick={() => setLoop((l) => !l)} title="Repetir reprodução (L)">
                <Icon name="loop" size={15} />
              </button>
            </div>
            <span className="time">
              {formatTime(editedTime(edits.segments, time), true)} <span className="muted">/ {formatTime(keptLength(edits.segments), true)}</span>
            </span>
            <span className="transport-sep" />
            <button className="icon-btn" onClick={undo} disabled={!history.current.past.length} title="Desfazer (Ctrl+Z)">
              <Icon name="undo" />
            </button>
            <button className="icon-btn" onClick={redo} disabled={!history.current.future.length} title="Refazer (Ctrl+Y)">
              <Icon name="redo" />
            </button>
            <button className="icon-btn" onClick={cut} disabled={!canCut} title="Cortar no cursor (S)">
              <Icon name="scissors" />
            </button>
            <button className="btn ghost small" onClick={() => addZoomAt(time)} title="Adicionar zoom (Z)">
              <Icon name="zoom" /> Zoom
            </button>
            <button className="btn ghost small" onClick={() => addMaskAt(time)} title="Adicionar máscara (M)">
              <Icon name="mask" /> Máscara
            </button>
            <button className="icon-btn" onClick={copyFrame} title="Copiar quadro atual (Ctrl+Shift+C)">
              <Icon name="frame" />
            </button>
            <span className="transport-fill" />
            <label className="tl-zoom" title="Zoom da timeline (Ctrl + roda do mouse)">
              <Icon name="expand" size={14} />
              <input
                type="range"
                min={0}
                max={Math.log2(MAX_SCALE)}
                step={0.01}
                value={Math.log2(tlScale)}
                style={{ '--pct': `${(Math.log2(tlScale) / Math.log2(MAX_SCALE)) * 100}%` } as React.CSSProperties}
                onChange={(e) => setTlScale(2 ** +e.target.value)}
              />
            </label>
          </div>
          <Timeline
            duration={duration}
            time={time}
            playing={playing}
            scale={tlScale}
            edits={edits}
            clicks={project?.clicks ?? []}
            peaks={peaks}
            musicWave={musicWave && musicWave.duration > 0 ? musicWave : null}
            selection={selection}
            onScale={setTlScale}
            onSeek={seek}
            onSegments={(segments) => set('segments', segments)}
            onZooms={(zooms) => set('zooms', zooms)}
            onMasks={(masks) => set('masks', masks)}
            onMusic={(music) => set('music', music)}
            onSelect={setSelection}
            onAddZoom={addZoomAt}
            onAddMask={(t) => addMaskAt(t)}
            onContext={(sel, x, y) => {
              setSelection(sel);
              setMenu({ x, y, items: itemMenu(sel) });
            }}
          />
        </footer>
      )}

      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      <ConfirmDialog confirm={notice} onClose={() => setNotice(null)} />

      {showExport && edits && (
        <ExportDialog
          ratio={ratio}
          length={keptLength(edits.segments)}
          onCancel={() => setShowExport(false)}
          onExport={runExport}
          onFrame={() => {
            setShowExport(false);
            saveFrame();
          }}
        />
      )}

      {exporting && (
        <div className="overlay">
          <div className="export-progress">
            <strong>{exporting.stage}</strong>
            <div className="progress"><div style={{ width: `${Math.round(exporting.progress * 100)}%` }} /></div>
            <span className="muted">{Math.round(exporting.progress * 100)}%</span>
            <button className="btn ghost small" onClick={() => (exportSignal.current.cancelled = true)}>Cancelar</button>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast">
          {toast.text}
          {toast.path && (
            <button className="btn ghost small" onClick={() => window.zinc.reveal(toast.path!)}>
              <Icon name="folder" /> Mostrar na pasta
            </button>
          )}
          <button className="icon-btn" onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </div>
  );
}

function ExportDialog({ ratio, length, onCancel, onExport, onFrame }: { ratio: number; length: number; onCancel: () => void; onExport: (o: ExportOptions) => void; onFrame: () => void }) {
  const [opts, setOpts] = useState<ExportOptions>(loadExportOptions);
  const set = (p: Partial<ExportOptions>) => setOpts((o) => ({ ...o, ...p }));
  const gif = opts.format === 'gif';
  const { W, H } = outputSize(ratio, opts.height);
  return (
    <div className="overlay" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Exportar</h2>
        <div className="row">
          <span className="label">Formato</span>
          <div className="segmented small">
            {([['mp4', 'MP4'], ['hevc', 'MP4 (HEVC)'], ['gif', 'GIF']] as const).map(([f, l]) => (
              <button key={f} className={opts.format === f ? 'on' : ''} onClick={() => set({ format: f })}>{l}</button>
            ))}
          </div>
        </div>
        <div className="row">
          <span className="label">Qualidade</span>
          <div className="segmented small">
            {([['studio', 'Estúdio'], ['social', 'Redes sociais'], ['web', 'Web']] as const).map(([q, l]) => (
              <button key={q} className={opts.quality === q ? 'on' : ''} onClick={() => set({ quality: q })}>{l}</button>
            ))}
          </div>
        </div>
        {!gif && (
          <>
            <div className="row">
              <span className="label">Resolução</span>
              <div className="segmented small">
                {[720, 1080, 1440, 2160].map((h) => (
                  <button key={h} className={opts.height === h ? 'on' : ''} onClick={() => set({ height: h })}>{h === 2160 ? '4K' : `${h}p`}</button>
                ))}
              </div>
            </div>
            <div className="row">
              <span className="label">Quadros</span>
              <div className="segmented small">
                {[24, 30, 60].map((f) => (
                  <button key={f} className={opts.fps === f ? 'on' : ''} onClick={() => set({ fps: f })}>{f} fps</button>
                ))}
              </div>
            </div>
          </>
        )}
        {gif && (
          <label className="toggle row">
            <span className="label">Repetir em loop</span>
            <input type="checkbox" checked={opts.gifLoop} onChange={(e) => set({ gifLoop: e.target.checked })} />
            <span className="switch" />
          </label>
        )}
        <p className="muted small">
          {gif
            ? `GIF de ${formatTime(length)}; resolução e quadros seguem a qualidade escolhida.`
            : `${W}×${H}, ${formatTime(length)}. ${opts.format === 'hevc' ? 'HEVC gera arquivos menores, mas nem todo programa abre. ' : ''}`}
          {' '}A renderização acontece em tempo real, então leva o mesmo tempo que o vídeo.
        </p>
        <div className="dialog-actions">
          <button className="btn ghost" onClick={onFrame}><Icon name="frame" /> Só o quadro atual</button>
          <span className="transport-fill" />
          <button className="btn ghost" onClick={onCancel}>Cancelar</button>
          <button className="btn primary" onClick={() => onExport(opts)}><Icon name="export" /> Exportar</button>
        </div>
      </div>
    </div>
  );
}
