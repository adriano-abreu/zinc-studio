import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { loadPrefs, onPrefsChanged, savePrefs, type CapturePrefs } from './prefs';
import type { Source } from './types';

type Mode = 'screen' | 'window' | 'area' | null;
type Popover = 'windows' | 'mic' | 'camera' | 'settings' | null;

const BAR_HEIGHT = 84;
const POPOVER_HEIGHT = { windows: 520, mic: 300, camera: 300, settings: 420 } as const;

/** Floating capture toolbar: pick what to record and the audio inputs. */
export function Toolbar() {
  const [prefs, setPrefs] = useState<CapturePrefs>(loadPrefs);
  const [mode, setMode] = useState<Mode>(null);
  const [popover, setPopover] = useState<Popover>(null);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [windows, setWindows] = useState<Source[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const update = (p: Partial<CapturePrefs>) =>
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      savePrefs(next);
      return next;
    });

  useEffect(() => {
    navigator.mediaDevices.enumerateDevices().then((d) => {
      setMics(d.filter((x) => x.kind === 'audioinput'));
      setCams(d.filter((x) => x.kind === 'videoinput'));
    });
    const off = window.zinc.onPickCancelled(() => setMode(null));
    const offPrefs = onPrefsChanged(setPrefs);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && popover === 'windows' && picked) return record(picked);
      if (e.key !== 'Escape') return;
      if (popover) open(null);
      else if (mode) cancelMode();
      else window.zinc.closeToolbar();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      off();
      offPrefs();
      window.removeEventListener('keydown', onKey);
    };
  });

  function open(p: Popover) {
    setPopover(p);
    window.zinc.resizeToolbar(p ? POPOVER_HEIGHT[p] : BAR_HEIGHT);
  }

  function cancelMode() {
    window.zinc.cancelPick();
    setMode(null);
    open(null);
  }

  function choose(m: Exclude<Mode, null>) {
    if (mode === m) return cancelMode();
    setMode(m);
    if (m === 'window') {
      window.zinc.cancelPick();
      open('windows');
      loadWindows();
    } else {
      open(null);
      window.zinc.startPick(m);
    }
  }

  // A click only selects the window, like OpenScreen's picker; recording waits for "Gravar" or a double-click.
  function loadWindows() {
    setWindows(null);
    setPicked(null);
    window.zinc
      .listSources()
      .then((s) => setWindows(s.filter((x) => x.kind === 'window' && x.name.trim())))
      .catch(() => setWindows([]));
  }

  function record(sourceId: string) {
    window.zinc.beginRecording({ kind: 'window', sourceId, ...prefs });
  }

  const micName = prefs.micId ? mics.find((m) => m.deviceId === prefs.micId)?.label || 'Microfone' : 'Sem microfone';
  const camName = prefs.cameraId ? cams.find((m) => m.deviceId === prefs.cameraId)?.label || 'Câmera' : 'Sem câmera';

  return (
    <div className="toolbar-root">
      {popover === 'windows' && (
        <div className="popover windows-popover">
          <div className="popover-head">
            <strong>Escolha uma janela</strong>
            <span className="muted small">Zoom automático só funciona gravando a tela ou uma área.</span>
          </div>
          {windows === null ? (
            <div className="window-empty">
              <span className="window-spinner" />
              <span className="muted small">Carregando janelas…</span>
            </div>
          ) : !windows.length ? (
            <div className="window-empty">
              <strong>Nenhuma janela encontrada</strong>
              <span className="muted small">Abra a janela que quer gravar e tente de novo.</span>
              <button className="btn small" onClick={loadWindows}>Recarregar</button>
            </div>
          ) : (
            <div className="window-grid">
              {windows.map((w) => (
                <button
                  key={w.id}
                  className={`window-card ${picked === w.id ? 'selected' : ''}`}
                  onClick={() => setPicked(w.id)}
                  onDoubleClick={() => record(w.id)}
                >
                  <div className="window-thumb">
                    <img src={w.thumbnail} alt="" />
                  </div>
                  <div className="window-label">
                    {w.icon ? <img className="window-icon" src={w.icon} alt="" /> : <span className="window-icon fallback" />}
                    <span>{w.name}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
          <div className="window-actions">
            <button className="btn ghost" onClick={cancelMode}>Cancelar</button>
            <button className="btn primary" disabled={!picked} onClick={() => picked && record(picked)}>
              <Icon name="record" size={14} />
              Gravar
            </button>
          </div>
        </div>
      )}

      {popover === 'mic' && (
        <div className="popover menu-popover" style={{ left: 330 }}>
          {[{ deviceId: '', label: 'Sem microfone' } as MediaDeviceInfo, ...mics].map((m) => (
            <button
              key={m.deviceId || 'none'}
              className={`menu-item ${prefs.micId === m.deviceId ? 'on' : ''}`}
              onClick={() => {
                update({ micId: m.deviceId });
                open(null);
              }}
            >
              {m.label || 'Microfone'}
            </button>
          ))}
        </div>
      )}

      {popover === 'camera' && (
        <div className="popover menu-popover" style={{ left: 400 }}>
          {[{ deviceId: '', label: 'Sem câmera' } as MediaDeviceInfo, ...cams].map((m) => (
            <button
              key={m.deviceId || 'none'}
              className={`menu-item ${prefs.cameraId === m.deviceId ? 'on' : ''}`}
              onClick={() => {
                update({ cameraId: m.deviceId });
                open(null);
              }}
            >
              {m.label || 'Câmera'}
            </button>
          ))}
          {!cams.length && <span className="menu-label">Nenhuma câmera encontrada</span>}
        </div>
      )}

      {popover === 'settings' && (
        <div className="popover menu-popover settings-popover" style={{ right: 12 }}>
          <span className="menu-label">Contagem regressiva</span>
          <div className="menu-row">
            {[0, 3, 5, 10].map((s) => (
              <button key={s} className={`menu-chip ${prefs.countdown === s ? 'on' : ''}`} onClick={() => update({ countdown: s })}>
                {s === 0 ? 'Não' : `${s}s`}
              </button>
            ))}
          </div>
          <span className="menu-label">Durante a gravação</span>
          <button className={`menu-item check ${prefs.highlightArea ? 'on' : ''}`} onClick={() => update({ highlightArea: !prefs.highlightArea })}>
            Escurecer fora da área gravada
          </button>
          <button className="menu-item" onClick={() => window.zinc.toggleNotes()}>
            Notas do apresentador…
          </button>
          <span className="menu-hint">As notas e a barra de controle não aparecem no vídeo.</span>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => {
              open(null);
              window.zinc.openSettings('recording');
            }}
          >
            Configurações…
          </button>
        </div>
      )}

      <div className="toolbar">
        <button className="tb-close" title="Fechar (Esc)" onClick={() => window.zinc.closeToolbar()}>
          <Icon name="close" size={14} />
        </button>
        <span className="tb-sep" />
        <ModeButton icon="monitor" label="Tela" active={mode === 'screen'} onClick={() => choose('screen')} />
        <ModeButton icon="window" label="Janela" active={mode === 'window'} onClick={() => choose('window')} />
        <ModeButton icon="area" label="Área" active={mode === 'area'} onClick={() => choose('area')} />
        <span className="tb-sep" />
        <button className={`tb-pill ${popover === 'mic' ? 'open' : ''}`} onClick={() => open(popover === 'mic' ? null : 'mic')}>
          <Icon name={prefs.micId ? 'mic' : 'mic-off'} />
          <span className="tb-pill-text">{micName}</span>
        </button>
        <button className={`tb-pill ${popover === 'camera' ? 'open' : ''} ${prefs.cameraId ? '' : 'off'}`} onClick={() => open(popover === 'camera' ? null : 'camera')}>
          <Icon name={prefs.cameraId ? 'camera' : 'camera-off'} />
          <span className="tb-pill-text">{camName}</span>
        </button>
        <button className={`tb-pill ${prefs.systemAudio ? '' : 'off'}`} onClick={() => update({ systemAudio: !prefs.systemAudio })}>
          <Icon name={prefs.systemAudio ? 'speaker' : 'speaker-off'} />
          <span className="tb-pill-text">{prefs.systemAudio ? 'Áudio do sistema' : 'Sem áudio do sistema'}</span>
        </button>
        <span className="tb-sep" />
        <button className={`tb-icon ${popover === 'settings' ? 'open' : ''}`} title="Opções" onClick={() => open(popover === 'settings' ? null : 'settings')}>
          <Icon name="timer" />
          <span className="tb-badge">{prefs.countdown ? `${prefs.countdown}s` : '–'}</span>
        </button>
        <button className="tb-icon" title="Projetos" onClick={() => window.zinc.showProjects()}>
          <Icon name="folder" />
        </button>
      </div>
    </div>
  );
}

function ModeButton({ icon, label, active, onClick }: { icon: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={`tb-mode ${active ? 'on' : ''}`} onClick={onClick}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
}
