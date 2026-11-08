import { useEffect, useRef, useState } from 'react';
import { loadQuickOptions, QUICK_KEY, type ExportOptions } from './exporter';
import { Icon } from './icons';

const FORMAT_LABEL = { mp4: 'MP4', hevc: 'MP4 (HEVC)', gif: 'GIF' } as const;
const QUALITY_LABEL = { studio: 'Estúdio', social: 'Redes sociais', web: 'Web' } as const;

/** One line describing what "Salvar" and "Copiar" will produce. */
export function exportSummary(o: ExportOptions) {
  const parts: string[] = [FORMAT_LABEL[o.format]];
  if (o.format !== 'gif') parts.push(o.height === 2160 ? '4K' : `${o.height}p`, `${o.fps} fps`);
  parts.push(QUALITY_LABEL[o.quality]);
  return parts.join(' · ');
}

type Job = { kind: 'save' | 'copy'; stage: string; progress: number };
type Result = { text: string; out?: string; error?: boolean };

/**
 * Mini player shown in the bottom-left corner after a recording (left out of captures).
 * Hovering it offers save, copy, edit and delete; the export runs in the editor, which
 * is already loaded behind it in the hidden main window.
 */
export function QuickExport({ projectId }: { projectId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [muted, setMuted] = useState(true);
  const [played, setPlayed] = useState(0);
  const [opts, setOpts] = useState<ExportOptions>(loadQuickOptions);
  const [alwaysKeep, setAlwaysKeep] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [ask, setAsk] = useState<'close' | 'delete' | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let u: string | null = null;
    window.zinc.loadProject(projectId).then(({ project, video, mime }) => {
      u = URL.createObjectURL(new Blob([video], { type: mime }));
      setUrl(u);
      setName(project.name);
    });
    window.zinc.getSettings().then((s) => setAlwaysKeep(s.settings.alwaysKeepQuickProject));
    const offs = [
      window.zinc.onSettingsChanged((s) => setAlwaysKeep(s.settings.alwaysKeepQuickProject)),
      window.zinc.onQuickProgress((p) => setJob((j) => j && { ...j, ...p })),
      window.zinc.onQuickDone((r) => {
        setJob((j) => {
          if (r.error) setResult({ text: r.error, error: true });
          else if (!r.out) setResult({ text: 'Exportação cancelada.' });
          else if (j?.kind === 'copy' || r.copied) setResult({ text: 'Vídeo copiado. Cole onde quiser.' });
          else setResult({ text: 'Vídeo salvo.', out: r.out });
          return null;
        });
      }),
    ];
    const onStorage = (e: StorageEvent) => (e.key === QUICK_KEY || e.key === null) && setOpts(loadQuickOptions());
    window.addEventListener('storage', onStorage);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener('storage', onStorage);
      if (u) URL.revokeObjectURL(u);
    };
  }, [projectId]);

  useEffect(() => {
    if (!result || result.error) return;
    const id = setTimeout(() => setResult(null), 4000);
    return () => clearTimeout(id);
  }, [result]);

  async function run(kind: 'save' | 'copy') {
    setResult(null);
    const current = loadQuickOptions();
    setOpts(current);
    const out = await window.zinc.quickExport(projectId, name, kind, current);
    if (out) setJob({ kind, stage: 'Preparando', progress: 0 });
  }

  function close() {
    if (job) return;
    if (alwaysKeep) window.zinc.quickClose(projectId, true);
    else setAsk('close');
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (ask) setAsk(null);
      else close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const busy = !!job || !!ask;

  return (
    <div className={`quick ${busy ? 'busy' : ''}`}>
      {url && (
        <video
          ref={videoRef}
          className="quick-video"
          src={url}
          autoPlay
          loop
          muted={muted}
          playsInline
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            setPlayed(v.duration ? v.currentTime / v.duration : 0);
          }}
        />
      )}

      {/* macOS-style close light: red dot, the × only shows when hovering it. */}
      <button className="quick-close" title="Fechar (Esc)" aria-label="Fechar" onClick={close} disabled={!!job}>
        <svg width="6" height="6" viewBox="0 0 6 6" aria-hidden>
          <path d="M1 1l4 4M5 1L1 5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      </button>

      {!busy && !result && (
        <div className="quick-actions">
          <button onClick={() => run('save')}>
            <Icon name="import" size={13} /> Salvar…
          </button>
          <button onClick={() => run('copy')}>
            <Icon name="copy" size={13} /> Copiar
          </button>
          <button onClick={() => setAsk('delete')}>
            <Icon name="trash" size={13} /> Excluir
          </button>
          <button onClick={() => window.zinc.quickEdit()}>
            <Icon name="edit" size={13} /> Editar
          </button>
        </div>
      )}

      {job && (
        <div className="quick-panel">
          <strong>{job.kind === 'copy' ? 'Preparando para copiar…' : 'Exportando…'}</strong>
          <div className="quick-progress">
            <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </div>
          <span className="muted small">
            {job.stage} · {Math.round(job.progress * 100)}%
          </span>
          <button className="btn ghost small" onClick={() => window.zinc.quickCancel()}>
            Cancelar
          </button>
        </div>
      )}

      {ask && (
        <div className="quick-panel">
          <strong>{ask === 'delete' ? 'Excluir esta gravação?' : 'Manter o projeto?'}</strong>
          <span className="muted small">
            {ask === 'delete' ? 'Ela vai para a Lixeira do Windows.' : 'Ele fica na lista de projetos para você editar depois.'}
          </span>
          <div className="quick-row">
            {ask === 'delete' ? (
              <button className="btn ghost small" onClick={() => setAsk(null)}>
                Cancelar
              </button>
            ) : (
              <button className="btn primary small" onClick={() => window.zinc.quickClose(projectId, true)}>
                Manter
              </button>
            )}
            <button className="btn small danger" onClick={() => window.zinc.quickClose(projectId, false)}>
              Excluir
            </button>
          </div>
        </div>
      )}

      {result && !busy && (
        <div className="quick-panel">
          <strong className={result.error ? 'quick-error' : ''}>{result.text}</strong>
          <div className="quick-row">
            {result.out && (
              <button className="btn subtle small" onClick={() => window.zinc.reveal(result.out!)}>
                <Icon name="folder" size={13} /> Mostrar na pasta
              </button>
            )}
            <button className="btn ghost small" onClick={() => setResult(null)}>
              OK
            </button>
          </div>
        </div>
      )}

      <div className="quick-foot">
        <span className="quick-summary">Vai exportar {exportSummary(opts)}</span>
        <button className="quick-icon" title={muted ? 'Ouvir o áudio' : 'Silenciar'} onClick={() => setMuted((m) => !m)}>
          <Icon name={muted ? 'speaker-off' : 'speaker'} size={14} />
        </button>
        <button className="quick-icon" title="Configurações de exportação" onClick={() => window.zinc.openSettings('export')}>
          <Icon name="settings" size={14} />
        </button>
      </div>
      <div className="quick-played" style={{ width: `${played * 100}%` }} />
    </div>
  );
}
