import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportVideo, type ExportOptions } from './exporter';
import { formatTime } from './format';
import { Icon } from './icons';
import { autoZooms, DEFAULT_ZOOM, simulateCamera, smoothCursor } from './motion';
import { BACKGROUNDS, drawFrame, outputSize } from './render';
import { editedTime, keptLength, migrateEdits, segmentAt, segmentFrom, sourceTime, splitAt } from './segments';
import { MAX_SCALE, Timeline } from './Timeline';
import type { Edits, Project, Zoom } from './types';

const SKIP = 5;

function defaultEdits(p: Project, duration: number): Edits {
  return {
    segments: [{ id: crypto.randomUUID(), start: 0, end: duration }],
    zooms: p.tracked ? autoZooms(p.clicks, duration) : [],
    background: 'zinc',
    customBackground: null,
    padding: 0.07,
    radius: 18,
    shadow: 0.8,
    aspect: '16:9',
    motion: 'smooth',
    clickRipple: true,
    clickPunch: false,
    cursorMotion: 'smooth',
    cursorSize: 1,
  };
}

export function Editor({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [edits, setEdits] = useState<Edits | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedZoom, setSelectedZoom] = useState<string | null>(null);
  const [selectedSegment, setSelectedSegment] = useState<string | null>(null);
  const [tlScale, setTlScale] = useState(1);
  const [exporting, setExporting] = useState<{ stage: string; progress: number } | null>(null);
  const [exportDone, setExportDone] = useState<string | null>(null);
  const [showExport, setShowExport] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  // ---------- load ----------
  useEffect(() => {
    let url: string | null = null;
    window.zinc.loadProject(projectId).then(({ project, video, mime }) => {
      url = URL.createObjectURL(new Blob([video], { type: mime }));
      setProject(project);
      setVideoUrl(url);
    });
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [projectId]);

  const onMeta = () => {
    const v = videoRef.current!;
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : project!.duration;
    setDuration(d);
    setEdits((e) => e ?? (project!.edits ? migrateEdits(project!.edits, d) : defaultEdits(project!, d)));
  };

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
    setSelectedZoom(null);
    setSelectedSegment(null);
    setHistoryTick((n) => n + 1);
  };
  const undo = () => travel('past');
  const redo = () => travel('future');

  // Persist edits (debounced).
  useEffect(() => {
    if (!edits || !project) return;
    const id = setTimeout(() => window.zinc.updateProject(project.id, { edits }), 400);
    return () => clearTimeout(id);
  }, [edits, project]);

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
  const pointer = useMemo(() => {
    if (!edits || !project?.cursorHidden || edits.cursorSize <= 0) return null;
    return smoothCursor(project.cursor, edits.cursorMotion);
  }, [edits?.cursorMotion, edits?.cursorSize, project]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- drawing ----------
  /** Draw the current video frame. Pass the frame's own timestamp when known so the
   *  camera matches exactly what the frame shows. */
  const draw = useCallback((frameTime?: number) => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || !edits || !project) return;
    const ctx = canvas.getContext('2d')!;
    drawFrame({
      ctx,
      W: canvas.width,
      H: canvas.height,
      video,
      t: frameTime ?? video.currentTime,
      edits,
      camera,
      clicks: project.clicks,
      image: imageRef.current,
      crop: project.crop,
      pointer,
    });
  }, [edits, project, camera, pointer]);

  // Fit the canvas to the stage at device resolution.
  useEffect(() => {
    if (!edits) return;
    const stage = stageRef.current!;
    const fit = () => {
      const { W, H } = outputSize(edits.aspect, 1000);
      const a = W / H;
      const r = stage.getBoundingClientRect();
      let w = r.width - 48;
      let h = w / a;
      if (h > r.height - 48) {
        h = r.height - 48;
        w = h * a;
      }
      const c = canvasRef.current!;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      c.width = Math.round(w * devicePixelRatio);
      c.height = Math.round(h * devicePixelRatio);
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [edits?.aspect, draw]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => draw(), [draw]);

  // Playback loop: draw once per decoded video frame using that frame's media time
  // (video.currentTime follows the audio clock and drifts against the picture, which
  // made the camera wobble relative to the cursor). Cut ranges are jumped over.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playing || !edits) return;
    let id = 0;
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      const t = meta.mediaTime;
      const seg = segmentFrom(edits.segments, t);
      if (!seg) {
        v.pause();
        setPlaying(false);
        setTime(Math.min(t, duration));
        return;
      }
      if (t < seg.start - 1e-3) v.currentTime = seg.start;
      else {
        setTime(t);
        draw(t);
      }
      id = v.requestVideoFrameCallback(onFrame);
    };
    id = v.requestVideoFrameCallback(onFrame);
    const ended = () => setPlaying(false);
    v.addEventListener('ended', ended);
    return () => {
      v.cancelVideoFrameCallback(id);
      v.removeEventListener('ended', ended);
    };
  }, [playing, draw, edits, duration]);

  const seek = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v) return;
      const clamped = Math.min(Math.max(0, t), duration);
      v.currentTime = clamped;
      setTime(clamped);
    },
    [duration],
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !edits) return;
    if (playing) {
      v.pause();
      setPlaying(false);
    } else {
      // Start from the playhead, or from the next kept segment when it sits in a cut.
      const segs = edits.segments;
      const here = segmentAt(segs, v.currentTime);
      if (!here || here.end - v.currentTime < 0.05) v.currentTime = (segmentFrom(segs, v.currentTime + 0.05) ?? segs[0]).start;
      v.play();
      setPlaying(true);
    }
  }, [playing, edits]);

  // Keyboard: space = play, delete = remove selected zoom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Before the input check: focus often stays on a slider after dragging it.
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        if (e.key.toLowerCase() === 'y' || e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        skip((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? SKIP : 1));
      } else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) {
        cut();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedZoom) {
        setEdits((ed) => ed && { ...ed, zooms: ed.zooms.filter((z) => z.id !== selectedZoom) });
        setSelectedZoom(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedSegment) {
        removeSegment(selectedSegment);
      } else if ((e.key === '=' || e.key === '+' || e.key === '-') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setTlScale((s) => Math.min(MAX_SCALE, Math.max(1, e.key === '-' ? s / 1.5 : s * 1.5)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- edits helpers ----------
  const set = <K extends keyof Edits>(k: K, v: Edits[K]) => setEdits((e) => e && { ...e, [k]: v });
  const updateZoom = (id: string, patch: Partial<Zoom>) =>
    setEdits((e) => e && { ...e, zooms: e.zooms.map((z) => (z.id === id ? { ...z, ...patch } : z)) });

  const addZoomAt = (t: number) => {
    if (!edits) return;
    const start = Math.max(0, t - 0.2);
    const end = Math.min(duration, start + 2.5);
    if (edits.zooms.some((z) => start < z.end && end > z.start)) return;
    const z: Zoom = { id: crypto.randomUUID(), start, end, scale: DEFAULT_ZOOM, follow: project!.tracked, x: 0.5, y: 0.5 };
    set('zooms', [...edits.zooms, z].sort((a, b) => a.start - b.start));
    setSelectedZoom(z.id);
  };

  const zoom = edits?.zooms.find((z) => z.id === selectedZoom) ?? null;

  // Skips move through the edited video, so cut ranges are stepped over.
  const skip = (dt: number) => {
    const v = videoRef.current;
    if (!v || !edits) return;
    const e = Math.min(keptLength(edits.segments) - 0.01, Math.max(0, editedTime(edits.segments, v.currentTime) + dt));
    seek(sourceTime(edits.segments, e));
  };

  /** Scissors: split the clip under the playhead. */
  const cut = () => {
    if (!edits) return;
    const t = videoRef.current?.currentTime ?? time;
    const next = splitAt(edits.segments, t);
    if (!next) return;
    set('segments', next);
    setSelectedSegment(next.find((s) => s.start === t)?.id ?? null);
    setSelectedZoom(null);
  };

  const removeSegment = (id: string) => {
    if (!edits || edits.segments.length < 2) return;
    const next = edits.segments.filter((s) => s.id !== id);
    set('segments', next);
    setSelectedSegment(null);
    // Land the playhead on the seam where the pieces now join.
    seek(sourceTime(next, editedTime(next, videoRef.current?.currentTime ?? time)));
  };

  const canCut = !!edits && !!splitAt(edits.segments, time);

  async function runExport(opts: ExportOptions) {
    if (!project || !edits || !videoUrl) return;
    const out = await window.zinc.chooseExport(project.name.replace(/[\\/:*?"<>|]/g, '-'), opts.format);
    if (!out) return;
    setShowExport(false);
    videoRef.current?.pause();
    setPlaying(false);
    setExportDone(null);
    try {
      const path = await exportVideo({
        videoUrl,
        out,
        opts,
        edits,
        camera,
        clicks: project.clicks,
        image: imageRef.current,
        crop: project.crop ?? null,
        pointer,
        onProgress: (stage, progress) => setExporting({ stage, progress }),
      });
      setExportDone(path);
    } catch (err) {
      alert(`Falha ao exportar: ${err instanceof Error ? err.message : err}`);
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="editor">
      <header className="titlebar">
        <button className="btn ghost" onClick={onClose}>
          <Icon name="back" /> Projetos
        </button>
        <div className="title-center">{project?.name}</div>
        <button className="btn primary" disabled={!edits} onClick={() => setShowExport(true)}>
          <Icon name="export" /> Exportar
        </button>
      </header>

      <div className="editor-body">
        <div className="stage" ref={stageRef}>
          <canvas ref={canvasRef} onClick={togglePlay} />
          {videoUrl && (
            <video
              ref={videoRef}
              src={videoUrl}
              className="hidden-video"
              onLoadedMetadata={onMeta}
              onLoadedData={() => draw()}
              onSeeked={() => draw()}
              playsInline
            />
          )}
        </div>

        {edits && (
          <aside className="inspector">
            <Section title="Fundo">
              <div className="swatches">
                {BACKGROUNDS.map((b) => (
                  <button
                    key={b.id}
                    title={b.label}
                    className={`swatch ${edits.background === b.id ? 'on' : ''}`}
                    style={{ background: b.css }}
                    onClick={() => set('background', b.id)}
                  />
                ))}
                <label className={`swatch upload ${edits.background === 'custom' ? 'on' : ''}`} title="Imagem própria"
                  style={edits.customBackground ? { backgroundImage: `url(${edits.customBackground})` } : undefined}>
                  {!edits.customBackground && <Icon name="image" />}
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => setEdits((ed) => ed && { ...ed, background: 'custom', customBackground: r.result as string });
                      r.readAsDataURL(f);
                    }}
                  />
                </label>
              </div>
            </Section>

            <Section title="Moldura">
              <Slider label="Margem" value={edits.padding} min={0} max={0.2} step={0.005} onChange={(v) => set('padding', v)} format={(v) => `${Math.round(v * 500)}`} />
              <Slider label="Cantos" value={edits.radius} min={0} max={48} step={1} onChange={(v) => set('radius', v)} format={(v) => `${v}`} />
              <Slider label="Sombra" value={edits.shadow} min={0} max={1} step={0.05} onChange={(v) => set('shadow', v)} format={(v) => `${Math.round(v * 100)}%`} />
              <div className="row">
                <span className="label">Proporção</span>
                <div className="segmented small">
                  {(['16:9', '4:3', '1:1', '9:16'] as const).map((a) => (
                    <button key={a} className={edits.aspect === a ? 'on' : ''} onClick={() => set('aspect', a)}>{a}</button>
                  ))}
                </div>
              </div>
            </Section>

            {project?.cursorHidden && (
              <Section title="Cursor">
                <div className="row">
                  <span className="label">Animação</span>
                  <div className="segmented small">
                    {([['smooth', 'Suave'], ['medium', 'Médio'], ['rapid', 'Rápido'], ['none', 'Nenhum']] as const).map(([k, l]) => (
                      <button key={k} className={edits.cursorMotion === k ? 'on' : ''} onClick={() => set('cursorMotion', k)}>{l}</button>
                    ))}
                  </div>
                </div>
                <Slider label="Tamanho" value={edits.cursorSize} min={0} max={3} step={0.05} onChange={(v) => set('cursorSize', v)} format={(v) => (v ? `${v.toFixed(1)}×` : 'oculto')} />
              </Section>
            )}

            <Section title="Movimento">
              <div className="row">
                <span className="label">Câmera</span>
                <div className="segmented small">
                  {([['slow', 'Lenta'], ['smooth', 'Suave'], ['snappy', 'Focada']] as const).map(([k, l]) => (
                    <button key={k} className={edits.motion === k ? 'on' : ''} onClick={() => set('motion', k)}>{l}</button>
                  ))}
                </div>
              </div>
              <Toggle label="Onda nos cliques" checked={edits.clickRipple} onChange={(v) => set('clickRipple', v)} />
              <Toggle label="Pulso de zoom no clique" checked={edits.clickPunch} onChange={(v) => set('clickPunch', v)} />
              {project?.tracked && (
                <button className="btn subtle full" onClick={() => set('zooms', autoZooms(project.clicks, duration))}>
                  <Icon name="sparkle" /> Gerar zooms pelos cliques
                </button>
              )}
            </Section>

            <Section title="Zoom selecionado">
              {zoom ? (
                <>
                  <Slider label="Intensidade" value={zoom.scale} min={1.1} max={3.5} step={0.05} onChange={(v) => updateZoom(zoom.id, { scale: v })} format={(v) => `${v.toFixed(2)}×`} />
                  {project?.tracked && <Toggle label="Seguir o mouse" checked={zoom.follow} onChange={(v) => updateZoom(zoom.id, { follow: v })} />}
                  {!zoom.follow && (
                    <>
                      <Slider label="Foco X" value={zoom.x} min={0} max={1} step={0.01} onChange={(v) => updateZoom(zoom.id, { x: v })} format={(v) => `${Math.round(v * 100)}%`} />
                      <Slider label="Foco Y" value={zoom.y} min={0} max={1} step={0.01} onChange={(v) => updateZoom(zoom.id, { y: v })} format={(v) => `${Math.round(v * 100)}%`} />
                    </>
                  )}
                  <button className="btn subtle full danger" onClick={() => { set('zooms', edits.zooms.filter((z) => z.id !== zoom.id)); setSelectedZoom(null); }}>
                    <Icon name="trash" /> Remover zoom
                  </button>
                </>
              ) : (
                <p className="muted small">Clique num bloco de zoom na timeline. Dê dois cliques na faixa de zoom para criar um novo.</p>
              )}
            </Section>
          </aside>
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
            {selectedSegment && edits.segments.length > 1 && (
              <button className="btn ghost small danger" onClick={() => removeSegment(selectedSegment)} title="Excluir trecho (Delete)">
                <Icon name="trash" /> Excluir trecho
              </button>
            )}
            <button className="btn ghost small" onClick={() => addZoomAt(time)}>
              <Icon name="zoom" /> Zoom aqui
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
            selectedZoom={selectedZoom}
            selectedSegment={selectedSegment}
            onScale={setTlScale}
            onSeek={seek}
            onSegments={(segments) => set('segments', segments)}
            onSelectSegment={setSelectedSegment}
            onZooms={(zooms) => set('zooms', zooms)}
            onSelectZoom={setSelectedZoom}
            onAddZoom={addZoomAt}
          />
        </footer>
      )}

      {showExport && <ExportDialog onCancel={() => setShowExport(false)} onExport={runExport} />}

      {exporting && (
        <div className="overlay">
          <div className="export-progress">
            <strong>{exporting.stage}</strong>
            <div className="progress"><div style={{ width: `${Math.round(exporting.progress * 100)}%` }} /></div>
            <span className="muted">{Math.round(exporting.progress * 100)}%</span>
          </div>
        </div>
      )}

      {exportDone && (
        <div className="toast">
          Exportado.
          <button className="btn ghost small" onClick={() => window.zinc.reveal(exportDone)}>
            <Icon name="folder" /> Mostrar na pasta
          </button>
          <button className="icon-btn" onClick={() => setExportDone(null)}>×</button>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Slider(props: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  const pct = ((props.value - props.min) / (props.max - props.min)) * 100;
  return (
    <label className="slider">
      <span className="label">{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        style={{ '--pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => props.onChange(+e.target.value)}
      />
      <span className="value">{props.format(props.value)}</span>
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle row">
      <span className="label">{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" />
    </label>
  );
}

function ExportDialog({ onCancel, onExport }: { onCancel: () => void; onExport: (o: ExportOptions) => void }) {
  const [opts, setOpts] = useState<ExportOptions>({ format: 'mp4', height: 1080, fps: 60 });
  return (
    <div className="overlay" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Exportar</h2>
        <div className="row">
          <span className="label">Formato</span>
          <div className="segmented small">
            {(['mp4', 'gif'] as const).map((f) => (
              <button key={f} className={opts.format === f ? 'on' : ''} onClick={() => setOpts({ ...opts, format: f })}>{f.toUpperCase()}</button>
            ))}
          </div>
        </div>
        <div className="row">
          <span className="label">Resolução</span>
          <div className="segmented small">
            {[720, 1080, 1440, 2160].map((h) => (
              <button key={h} className={opts.height === h ? 'on' : ''} onClick={() => setOpts({ ...opts, height: h })}>{h === 2160 ? '4K' : `${h}p`}</button>
            ))}
          </div>
        </div>
        <div className="row">
          <span className="label">Quadros</span>
          <div className="segmented small">
            {[30, 60].map((f) => (
              <button key={f} className={opts.fps === f ? 'on' : ''} onClick={() => setOpts({ ...opts, fps: f })}>{f} fps</button>
            ))}
          </div>
        </div>
        <p className="muted small">A renderização acontece em tempo real, então leva o mesmo tempo que o vídeo.</p>
        <div className="dialog-actions">
          <button className="btn ghost" onClick={onCancel}>Cancelar</button>
          <button className="btn primary" onClick={() => onExport(opts)}><Icon name="export" /> Exportar</button>
        </div>
      </div>
    </div>
  );
}
