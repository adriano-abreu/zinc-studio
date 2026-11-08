import { useEffect, useState, type ReactNode } from 'react';
import { ConfirmDialog, type ConfirmState } from './controls';
import { loadQuickOptions, QUICK_KEY, saveQuickOptions, type ExportOptions } from './exporter';
import { Icon } from './icons';
import { loadPresets, savePresets } from './look';
import { DEFAULT_PREFS, loadPrefs, onPrefsChanged, savePrefs, type CapturePrefs } from './prefs';
import type { AppSettings, SettingsState, ShortcutId } from './types';

type Tab = 'general' | 'recording' | 'editing' | 'export' | 'shortcuts' | 'advanced';

const TABS: { id: Tab; icon: string; label: string }[] = [
  { id: 'general', icon: 'settings', label: 'Geral' },
  { id: 'recording', icon: 'rec-ring', label: 'Gravação' },
  { id: 'editing', icon: 'edit', label: 'Edição' },
  { id: 'export', icon: 'export', label: 'Exportação' },
  { id: 'shortcuts', icon: 'command', label: 'Atalhos' },
  { id: 'advanced', icon: 'flask', label: 'Avançado' },
];

const isTab = (t: string | undefined): t is Tab => TABS.some((x) => x.id === t);

/** The Settings window: everything that is not part of a single project. */
export function Settings({ initialTab }: { initialTab?: string }) {
  const [tab, setTab] = useState<Tab>(isTab(initialTab) ? initialTab : 'general');
  const [state, setState] = useState<SettingsState | null>(null);
  const [prefs, setPrefsState] = useState<CapturePrefs>(loadPrefs);
  const [presets, setPresetsState] = useState(loadPresets);
  const [exp, setExpState] = useState<ExportOptions>(loadQuickOptions);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Configurações';
    window.zinc.getSettings().then(setState);
    const offs = [
      window.zinc.onSettingsChanged(setState),
      window.zinc.onSettingsTab((t) => isTab(t) && setTab(t)),
      onPrefsChanged(setPrefsState),
    ];
    // Presets and export defaults are also written by the editor in the main window.
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'zinc.presets' || e.key === null) setPresetsState(loadPresets());
      if (e.key === QUICK_KEY || e.key === null) setExpState(loadQuickOptions());
    };
    window.addEventListener('storage', onStorage);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.overlay, .shortcut-input.recording') && window.close();
    window.addEventListener('keydown', onKey);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(id);
  }, [toast]);

  const set = (patch: Partial<AppSettings>) => window.zinc.setSettings(patch).then(setState);
  const setPrefs = (patch: Partial<CapturePrefs>) =>
    setPrefsState((cur) => {
      const next = { ...cur, ...patch };
      savePrefs(next);
      return next;
    });
  const setPresets = (patch: Partial<ReturnType<typeof loadPresets>>) => {
    const next = { ...loadPresets(), ...patch };
    savePresets(next);
    setPresetsState(next);
  };
  const setExp = (patch: Partial<ExportOptions>) =>
    setExpState((cur) => {
      const next = { ...cur, ...patch };
      saveQuickOptions(next);
      return next;
    });

  function reset() {
    setConfirm({
      title: 'Restaurar preferências?',
      message: 'Pastas, atalhos e as opções de gravação, edição e exportação voltam ao padrão. Projetos e predefinições não são apagados.',
      confirmLabel: 'Restaurar',
      danger: true,
      onConfirm: async () => {
        setState(await window.zinc.resetSettings());
        // The microphone, camera and system audio are picked on the toolbar, not here.
        setPrefs({ ...DEFAULT_PREFS, micId: prefs.micId, cameraId: prefs.cameraId, systemAudio: prefs.systemAudio });
        try {
          localStorage.removeItem(QUICK_KEY);
          localStorage.removeItem('zinc.export');
        } catch {
          /* storage unavailable */
        }
        setExpState(loadQuickOptions());
        setPresets({ useLast: false, defaultId: null });
        setToast('Preferências restauradas.');
      },
    });
  }

  const s = state?.settings;

  return (
    <div className="settings">
      <header className="settings-head">
        <nav className="settings-tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
              <Icon name={t.icon} size={18} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </header>

      {state && s && (
        <main className="settings-body" key={tab}>
          {tab === 'general' && (
            <>
              <Row
                title="Iniciar o Zinc Studio com o Windows"
                hint={`Abre em segundo plano, no ícone da bandeja, quando você entra no Windows.${state.isDev ? ' Só vale na versão instalada.' : ''}`}
              >
                <Switch checked={s.launchAtLogin} onChange={(v) => set({ launchAtLogin: v })} />
              </Row>
              <Row title="Ao abrir o Zinc Studio, mostrar" hint="Também vale ao abrir o app de novo enquanto ele já está na bandeja.">
                <Choice
                  value={s.openOnLaunch}
                  options={[
                    ['toolbar', 'Barra de captura'],
                    ['projects', 'Projetos'],
                  ]}
                  onChange={(v) => set({ openOnLaunch: v })}
                />
              </Row>
              <hr />
              <Row title={`Zinc Studio ${state.version}`} hint="Funciona offline, sem conta e sem coleta de dados. Nenhuma gravação, clique ou tecla sai do seu computador.">
                <button className="btn subtle" onClick={() => window.zinc.openSettingsDir('data')}>
                  <Icon name="folder" size={14} /> Pasta de dados
                </button>
              </Row>
              <hr />
              <button className="btn settings-reset" onClick={reset}>
                Restaurar preferências
              </button>
            </>
          )}

          {tab === 'recording' && (
            <>
              <Row
                title="Salvar novos projetos em"
                hint={
                  <>
                    <span className="settings-path" title={s.projectsDir ?? state.defaults.projectsDir}>
                      {s.projectsDir ?? state.defaults.projectsDir}
                    </span>
                    {s.projectsDir || s.pastProjectDirs.length ? <span>Projetos salvos em pastas anteriores continuam na lista.</span> : null}
                  </>
                }
              >
                <div className="settings-actions">
                  {s.projectsDir && (
                    <button className="btn ghost small" onClick={() => window.zinc.defaultSettingsDir('projects').then(setState)}>
                      Usar padrão
                    </button>
                  )}
                  <button className="btn subtle" onClick={() => window.zinc.chooseSettingsDir('projects').then(setState)}>
                    Alterar pasta
                  </button>
                </div>
              </Row>
              <Row title="Destacar a área gravada" hint="Ao gravar uma área, o resto da tela fica levemente escuro. O escurecimento não aparece no vídeo.">
                <Switch checked={prefs.highlightArea} onChange={(v) => setPrefs({ highlightArea: v })} />
              </Row>
              <Row title="Criar zooms automaticamente" hint="O Zinc Studio acompanha seus cliques durante a gravação e cria os zooms sozinho em todo projeto novo.">
                <Switch checked={prefs.autoZoom} onChange={(v) => setPrefs({ autoZoom: v })} />
              </Row>
              <Row
                title="Mostrar a barra de controle"
                hint="Mostra o tempo e os botões de parar, pausar e descartar durante a gravação. Sem ela, use os atalhos ou o ícone na bandeja (um clique para a gravação)."
              >
                <Switch checked={s.showRecordingBar} onChange={(v) => set({ showRecordingBar: v })} />
              </Row>
              <Row title="Contagem regressiva" hint="Tempo entre escolher o que gravar e o início da gravação.">
                <Choice
                  value={prefs.countdown}
                  options={[
                    [0, 'Não'],
                    [3, '3s'],
                    [5, '5s'],
                    [10, '10s'],
                  ]}
                  onChange={(v) => setPrefs({ countdown: v })}
                />
              </Row>
              <Row
                title="Resolução máxima da câmera"
                hint="Até quanto a webcam é gravada, se ela suportar. Mais resolução melhora a imagem, mas pode pesar durante a gravação."
              >
                <Choice
                  value={prefs.cameraHeight}
                  options={[
                    [720, '720p'],
                    [1080, '1080p'],
                    [2160, '4K'],
                  ]}
                  onChange={(v) => setPrefs({ cameraHeight: v })}
                />
              </Row>
            </>
          )}

          {tab === 'editing' && (
            <>
              <Row
                title="Usar o visual do último projeto em novas gravações"
                hint="Novas gravações começam com o fundo, a moldura, o cursor e o movimento do último projeto editado. Tem prioridade sobre a predefinição padrão."
              >
                <Switch checked={presets.useLast} onChange={(v) => setPresets({ useLast: v })} />
              </Row>
              <Row
                title="Predefinição padrão"
                hint={presets.presets.length ? 'O visual com que novos projetos começam.' : 'Salve um visual no painel Predefinições do editor para usá-lo como padrão.'}
              >
                {presets.presets.length ? (
                  <select className="settings-select" value={presets.defaultId ?? ''} onChange={(e) => setPresets({ defaultId: e.target.value || null })}>
                    <option value="">Nenhuma</option>
                    {presets.presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="settings-chip">Nenhuma salva</span>
                )}
              </Row>
              <Row title="Salvamento automático" hint="Cada alteração no editor é salva na hora, no próprio projeto. Não existe botão de salvar, nem trabalho perdido.">
                <span className="settings-chip">Sempre ligado</span>
              </Row>
            </>
          )}

          {tab === 'export' && (
            <>
              <div className="settings-section-head">
                <Icon name="export" size={15} />
                <strong>Configurações de exportação rápida</strong>
              </div>
              <p className="settings-section-hint">Usadas pelo mini player que aparece depois de gravar (Salvar e Copiar).</p>
              <div className="settings-box">
                <Field label="Formato">
                  <Choice
                    value={exp.format === 'gif' ? 'gif' : 'mp4'}
                    options={[
                      ['mp4', 'MP4'],
                      ['gif', 'GIF'],
                    ]}
                    onChange={(v) => setExp({ format: v })}
                  />
                </Field>
                <Field label="Quadros">
                  <select className="settings-select narrow" value={exp.fps} onChange={(e) => setExp({ fps: +e.target.value })} disabled={exp.format === 'gif'}>
                    {[24, 30, 60].map((f) => (
                      <option key={f} value={f}>
                        {f} fps
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Resolução">
                  <Choice
                    value={exp.height >= 2160 ? 2160 : exp.height >= 1080 ? 1080 : 720}
                    options={[
                      [720, '720p'],
                      [1080, '1080p'],
                      [2160, '4K'],
                    ]}
                    onChange={(v) => setExp({ height: v })}
                  />
                </Field>
                <Field label="Compressão">
                  <Choice
                    value={exp.quality}
                    options={[
                      ['studio', 'Estúdio'],
                      ['social', 'Redes sociais'],
                      ['web', 'Web'],
                    ]}
                    onChange={(v) => setExp({ quality: v })}
                  />
                </Field>
                <p className="settings-box-hint">
                  {
                    {
                      studio: 'Estúdio: a melhor qualidade, com arquivos maiores. Bom para guardar ou editar de novo.',
                      social: 'Redes sociais: compressão leve, só aparece olhando de perto. Lembre que as redes comprimem o vídeo outra vez.',
                      web: 'Web: arquivos pequenos para sites e documentação; a compressão fica visível em detalhes finos.',
                    }[exp.quality]
                  }
                  {exp.format === 'gif' && ' No GIF, a resolução e os quadros seguem a compressão escolhida.'}
                </p>
              </div>
              <Row
                title="Mostrar o mini player após gravar"
                hint="Ao terminar, a gravação aparece num mini player no canto da tela, com Salvar, Copiar e Editar. Se desligado, o editor abre direto."
              >
                <Switch checked={s.showQuickExport} onChange={(v) => set({ showQuickExport: v })} />
              </Row>
              <Row
                title="Sempre manter o projeto ao fechar o mini player"
                hint="Se desligado, o Zinc Studio pergunta se você quer manter ou excluir a gravação."
              >
                <Switch checked={s.alwaysKeepQuickProject} onChange={(v) => set({ alwaysKeepQuickProject: v })} />
              </Row>
              <Row
                title="Exportar para"
                hint={
                  <span className="settings-path" title={s.exportDir ?? state.defaults.exportDir}>
                    {s.exportDir ?? state.defaults.exportDir}
                  </span>
                }
              >
                <div className="settings-actions">
                  {s.exportDir && (
                    <button className="btn ghost small" onClick={() => window.zinc.defaultSettingsDir('export').then(setState)}>
                      Usar padrão
                    </button>
                  )}
                  <button className="btn subtle" onClick={() => window.zinc.chooseSettingsDir('export').then(setState)}>
                    Alterar pasta
                  </button>
                </div>
              </Row>
            </>
          )}

          {tab === 'shortcuts' && <ShortcutsTab state={state} set={set} />}

          {tab === 'advanced' && (
            <>
              <Row
                title="Codificação por hardware na gravação"
                hint="Usa o encoder da placa de vídeo (NVENC, AMF ou Quick Sync) para gravar quase sem usar o processador. Desligue se a gravação sair corrompida ou não começar; o encoder por software pesa mais na CPU."
              >
                <Switch checked={s.hardwareEncoding} onChange={(v) => set({ hardwareEncoding: v })} />
              </Row>
              <Row
                title="Aceleração por GPU na interface"
                hint="Desligar pode resolver tela preta ou piscando no editor com alguns drivers, mas deixa a prévia e a exportação mais lentas. Vale a partir da próxima abertura."
              >
                <div className="settings-actions">
                  {state.restartNeeded && (
                    <button className="btn ghost small" onClick={() => window.zinc.relaunch()}>
                      Reiniciar agora
                    </button>
                  )}
                  <Switch checked={s.gpuAcceleration} onChange={(v) => set({ gpuAcceleration: v })} />
                </div>
              </Row>
              <hr />
              <Row
                title="Informações de diagnóstico"
                hint="Copia dados do sistema, da placa de vídeo, das telas e da versão do app, para colar num relato de problema. Nada é enviado."
              >
                <button
                  className="btn subtle"
                  onClick={async () => {
                    await window.zinc.copyDiagnostics();
                    setToast('Diagnóstico copiado para a área de transferência.');
                  }}
                >
                  <Icon name="copy" size={14} /> Copiar diagnóstico
                </button>
              </Row>
            </>
          )}
        </main>
      )}

      {toast && <div className="settings-toast">{toast}</div>}
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

// ---------- shortcuts ----------

const GLOBAL_SHORTCUTS: { id: ShortcutId; title: string; hint: string }[] = [
  { id: 'toolbar', title: 'Nova gravação', hint: 'Abre a barra de captura de qualquer lugar.' },
  { id: 'stop', title: 'Parar gravação', hint: 'Termina e abre o editor.' },
  { id: 'pause', title: 'Pausar ou retomar', hint: 'O trecho pausado já começa cortado no editor.' },
  { id: 'cancel', title: 'Descartar gravação', hint: 'Para e apaga o que foi gravado.' },
];

const EDITOR_SHORTCUTS: [string, string][] = [
  ['Reproduzir ou pausar', 'Space'],
  ['Cortar no cursor', 'S'],
  ['Adicionar zoom', 'Z'],
  ['Adicionar máscara', 'M'],
  ['Repetir reprodução', 'L'],
  ['Voltar ou avançar 1s (5s com Shift)', 'Left / Right'],
  ['Quadro anterior ou seguinte', ', / .'],
  ['Início ou fim', 'Home / End'],
  ['Desfazer', 'Ctrl+Z'],
  ['Refazer', 'Ctrl+Y'],
  ['Paleta de comandos', 'Ctrl+K'],
  ['Exportar', 'Ctrl+E'],
  ['Copiar o quadro atual', 'Ctrl+Shift+C'],
  ['Zoom na timeline', 'Ctrl+= / Ctrl+-'],
];

function ShortcutsTab({ state, set }: { state: SettingsState; set: (p: Partial<AppSettings>) => void }) {
  const shortcuts = state.settings.shortcuts;
  const setOne = (id: ShortcutId, acc: string) => set({ shortcuts: { ...shortcuts, [id]: acc } });
  return (
    <>
      <div className="settings-section-head">
        <Icon name="keyboard" size={15} />
        <strong>Atalhos globais</strong>
      </div>
      <p className="settings-section-hint">Funcionam com o Zinc Studio em segundo plano. Os de gravação só ficam ativos enquanto você grava.</p>
      {GLOBAL_SHORTCUTS.map(({ id, title, hint }) => {
        const acc = shortcuts[id];
        const dup = acc && GLOBAL_SHORTCUTS.some((o) => o.id !== id && shortcuts[o.id] === acc);
        const status = state.shortcutStatus[id];
        const problem = dup ? 'Repetido em outro atalho.' : status === 'taken' ? 'Em uso por outro programa.' : status === 'invalid' ? 'Combinação inválida.' : null;
        return (
          <Row key={id} title={title} hint={problem ? <span className="settings-warn">{problem}</span> : hint}>
            <div className="settings-actions">
              <ShortcutInput value={acc} onChange={(v) => setOne(id, v)} />
              <button className="icon-btn" title="Voltar ao padrão" onClick={() => setOne(id, DEFAULT_SHORTCUTS[id])} disabled={acc === DEFAULT_SHORTCUTS[id]}>
                <Icon name="restore" size={14} />
              </button>
            </div>
          </Row>
        );
      })}
      <hr />
      <div className="settings-section-head">
        <Icon name="edit" size={15} />
        <strong>No editor</strong>
      </div>
      <div className="settings-keys">
        {EDITOR_SHORTCUTS.map(([label, keys]) => (
          <div key={label} className="settings-key">
            <span>{label}</span>
            <Keys acc={keys} />
          </div>
        ))}
      </div>
    </>
  );
}

const DEFAULT_SHORTCUTS: Record<ShortcutId, string> = { toolbar: 'Alt+Shift+R', stop: 'Alt+Shift+S', pause: 'Alt+Shift+P', cancel: 'Alt+Shift+X' };

const KEY_NAMES: Record<string, string> = {
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
};

/** The Electron accelerator name of a physical key, or null for modifiers and unknown keys. */
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`;
  if (/^F\d{1,2}$/.test(code)) return code;
  return KEY_NAMES[code] ?? null;
}

const KEY_LABELS: Record<string, string> = { Super: 'Win', Space: 'Espaço', Up: '↑', Down: '↓', Left: '←', Right: '→' };

function Keys({ acc }: { acc: string }) {
  return (
    <span className="settings-kbds">
      {acc.split(' / ').map((combo, i) => (
        <span key={i} className="settings-kbds">
          {i > 0 && <span className="muted">ou</span>}
          {combo.split(/\+(?!$)/).map((k, j) => (
            <kbd key={j}>{KEY_LABELS[k] ?? k}</kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

/** Click, then press the combination. Esc cancels; Backspace clears. */
function ShortcutInput({ value, onChange }: { value: string; onChange: (acc: string) => void }) {
  const [recording, setRecording] = useState(false);
  const [held, setHeld] = useState('');

  const start = () => {
    setRecording(true);
    setHeld('');
    window.zinc.suspendShortcuts(true);
  };
  const stop = () => {
    setRecording(false);
    window.zinc.suspendShortcuts(false);
  };

  const mods = (e: React.KeyboardEvent) => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean) as string[];

  return (
    <button
      className={`shortcut-input ${recording ? 'recording' : ''}`}
      onClick={() => (recording ? stop() : start())}
      onBlur={() => recording && stop()}
      onKeyUp={(e) => recording && setHeld(mods(e).join('+'))}
      onKeyDown={(e) => {
        if (!recording) return;
        e.preventDefault();
        e.stopPropagation();
        const m = mods(e);
        if (e.key === 'Escape' && !m.length) return stop();
        if ((e.key === 'Backspace' || e.key === 'Delete') && !m.length) {
          onChange('');
          return stop();
        }
        const key = keyName(e.code);
        setHeld(m.join('+'));
        if (!key) return;
        // A plain letter would fire while typing anywhere; function keys may go alone.
        const needsModifier = !/^F\d/.test(key);
        if (needsModifier && !m.some((x) => x !== 'Shift')) return;
        onChange([...m, key].join('+'));
        stop();
      }}
    >
      {recording ? held ? <Keys acc={`${held}+…`} /> : <span className="muted">Pressione as teclas…</span> : value ? <Keys acc={value} /> : <span className="muted">Nenhum</span>}
    </button>
  );
}

// ---------- layout bits ----------

function Row({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-text">
        <strong>{title}</strong>
        {hint && <div className="settings-hint">{hint}</div>}
      </div>
      <div className="settings-control">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="settings-field">
      <span>{label}</span>
      {children}
    </div>
  );
}

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" />
    </label>
  );
}

function Choice<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([v, label]) => (
        <button key={String(v)} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}
