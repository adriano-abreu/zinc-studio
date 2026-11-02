import { useEffect, useState } from 'react';
import { ColorInput, Section, Segmented, Slider, Toggle } from './controls';
import { Icon } from './icons';
import { DEFAULT_LOOK, loadPresets, lookOf, randomColor, randomGradient, savePresets, type Preset } from './look';
import { ASPECTS, BACKGROUNDS } from './render';
import type { Edits, Look, Mask, Project, Segment, WallpaperGroup, Zoom } from './types';

export type Tab = 'bg' | 'frame' | 'cursor' | 'motion' | 'webcam' | 'audio' | 'keys' | 'color' | 'presets';

const TABS: { id: Tab; icon: string; label: string }[] = [
  { id: 'bg', icon: 'image', label: 'Fundo' },
  { id: 'frame', icon: 'window', label: 'Moldura' },
  { id: 'cursor', icon: 'cursor', label: 'Cursor' },
  { id: 'motion', icon: 'zoom', label: 'Zoom' },
  { id: 'webcam', icon: 'camera', label: 'Câmera' },
  { id: 'audio', icon: 'speaker', label: 'Áudio' },
  { id: 'keys', icon: 'keyboard', label: 'Atalhos' },
  { id: 'color', icon: 'palette', label: 'Cor' },
  { id: 'presets', icon: 'preset', label: 'Predefinições' },
];

const pctf = (v: number) => `${Math.round(v * 100)}%`;

type Props = {
  tab: Tab;
  onTab: (t: Tab) => void;
  edits: Edits;
  project: Project;
  set: <K extends keyof Edits>(k: K, v: Edits[K]) => void;
  setLook: (patch: Partial<Look>) => void;
  onAutoZooms: () => void;
  onAttachMusic: () => void;
  zoom: Zoom | null;
  segment: Segment | null;
  mask: Mask | null;
  zoomActions: { update: (p: Partial<Zoom>) => void; applyAll: () => void; duplicate: () => void; split: () => void; remove: () => void };
  segmentActions: { update: (p: Partial<Segment>) => void; speedAll: () => void; merge: (dir: -1 | 1) => void; remove: () => void; canMerge: [boolean, boolean]; canRemove: boolean };
  maskActions: { update: (p: Partial<Mask>) => void; duplicate: () => void; remove: () => void };
  onCloseSelection: () => void;
};

export function Inspector(p: Props) {
  const { edits, project, set, setLook } = p;
  if (p.zoom) return <ZoomPanel {...p} zoom={p.zoom} />;
  if (p.segment) return <SegmentPanel {...p} segment={p.segment} />;
  if (p.mask) return <MaskPanel {...p} mask={p.mask} />;

  const tabs = TABS.filter((t) => t.id !== 'webcam' || project.webcam);
  return (
    <aside className="inspector with-rail">
      <nav className="rail">
        {tabs.map((t) => (
          <button key={t.id} className={`rail-btn ${p.tab === t.id ? 'on' : ''}`} title={t.label} onClick={() => p.onTab(t.id)}>
            <Icon name={t.icon} size={17} />
          </button>
        ))}
      </nav>
      <div className="inspector-body">
        {p.tab === 'bg' && <BackgroundTab edits={edits} set={set} setLook={setLook} />}
        {p.tab === 'frame' && <FrameTab edits={edits} setLook={setLook} />}
        {p.tab === 'cursor' && <CursorTab edits={edits} project={project} setLook={setLook} />}
        {p.tab === 'motion' && <MotionTab edits={edits} project={project} set={set} setLook={setLook} onAutoZooms={p.onAutoZooms} />}
        {p.tab === 'webcam' && project.webcam && <WebcamTab edits={edits} setLook={setLook} />}
        {p.tab === 'audio' && <AudioTab edits={edits} set={set} setLook={setLook} onAttach={p.onAttachMusic} />}
        {p.tab === 'keys' && <KeysTab edits={edits} project={project} setLook={setLook} />}
        {p.tab === 'color' && <ColorTab edits={edits} setLook={setLook} />}
        {p.tab === 'presets' && <PresetsTab edits={edits} setLook={setLook} />}
      </div>
    </aside>
  );
}

type LookProps = { edits: Edits; setLook: (patch: Partial<Look>) => void };

type BgTab = 'wallpaper' | 'gradient' | 'color' | 'image';

const SOLIDS = ['#000000', '#18181b', '#3f3f46', '#a1a1aa', '#fafafa', '#7f1d1d', '#c2410c', '#ca8a04', '#15803d', '#0e7490', '#1d4ed8', '#6d28d9', '#be185d', '#fecaca', '#fde68a', '#bbf7d0', '#bae6fd', '#e9d5ff'];

function bgTabOf(e: Edits): BgTab {
  if (e.background === 'custom') return e.bgWallpaper ? 'wallpaper' : 'image';
  if (e.background === 'color' || BACKGROUNDS.find((b) => b.id === e.background)?.css.startsWith('#')) return 'color';
  return 'gradient';
}

/** Laid out like Screen Studio: one tab per kind of background, each with its own picker, blur underneath. */
function BackgroundTab({ edits, set, setLook }: LookProps & { set: Props['set'] }) {
  const [tab, setTab] = useState<BgTab>(() => bgTabOf(edits));
  const [addFolder, setAddFolder] = useState(0);
  const gradients = BACKGROUNDS.filter((b) => !b.css.startsWith('#'));
  const solids = BACKGROUNDS.filter((b) => b.css.startsWith('#'));
  const userImage = edits.background === 'custom' && !edits.bgWallpaper ? edits.customBackground : null;

  return (
    <>
      <Section
        title="Fundo"
        action={
          tab === 'wallpaper' && (
            <button className="icon-btn" title="Adicionar pasta de wallpapers" onClick={() => setAddFolder((n) => n + 1)}>
              <Icon name="folder" />
            </button>
          )
        }
      >
        <div className="segmented small bg-tabs">
          {([['wallpaper', 'Wallpaper'], ['gradient', 'Gradiente'], ['color', 'Cor'], ['image', 'Imagem']] as const).map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>

        {tab === 'wallpaper' && <Wallpapers edits={edits} setLook={setLook} addFolder={addFolder} />}

        {tab === 'gradient' && (
          <div className="bg-grid">
            {gradients.map((b) => (
              <button key={b.id} title={b.label} className={`swatch ${edits.background === b.id ? 'on' : ''}`} style={{ background: b.css }} onClick={() => set('background', b.id)} />
            ))}
            <button
              title="Gradiente personalizado"
              className={`swatch ${edits.background === 'gradient' ? 'on' : ''}`}
              style={{ background: `linear-gradient(${edits.bgAngle}deg, ${edits.bgGradient[0]}, ${edits.bgGradient[1]})` }}
              onClick={() => set('background', 'gradient')}
            >
              <Icon name="edit" size={14} />
            </button>
          </div>
        )}

        {tab === 'color' && (
          <div className="bg-grid">
            {solids.map((b) => (
              <button key={b.id} title={b.label} className={`swatch ${edits.background === b.id ? 'on' : ''}`} style={{ background: b.css }} onClick={() => set('background', b.id)} />
            ))}
            {SOLIDS.map((c) => (
              <button key={c} title={c} className={`swatch ${edits.background === 'color' && edits.bgColor === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setLook({ background: 'color', bgColor: c })} />
            ))}
          </div>
        )}

        {tab === 'image' && (
          <label className={`bg-drop ${userImage ? 'has-image' : ''}`} style={userImage ? { backgroundImage: `url(${userImage})` } : undefined}>
            {!userImage && (
              <>
                <Icon name="image" size={20} />
                <span>Escolher imagem…</span>
              </>
            )}
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const r = new FileReader();
                r.onload = () => setLook({ background: 'custom', customBackground: r.result as string, bgWallpaper: null });
                r.readAsDataURL(f);
              }}
            />
          </label>
        )}
      </Section>

      {tab === 'gradient' && edits.background === 'gradient' && (
        <Section title="Gradiente personalizado" action={<button className="icon-btn" title="Cores aleatórias" onClick={() => setLook({ bgGradient: randomGradient() })}><Icon name="dice" /></button>}>
          <ColorInput label="Início" value={edits.bgGradient[0]} onChange={(v) => setLook({ bgGradient: [v, edits.bgGradient[1]] })} />
          <ColorInput label="Fim" value={edits.bgGradient[1]} onChange={(v) => setLook({ bgGradient: [edits.bgGradient[0], v] })} />
          <Slider label="Ângulo" value={edits.bgAngle} min={0} max={360} step={5} onChange={(v) => setLook({ bgAngle: v })} format={(v) => `${v}°`} />
        </Section>
      )}
      {tab === 'color' && (
        <Section title="Cor personalizada" action={<button className="icon-btn" title="Cor aleatória" onClick={() => setLook({ background: 'color', bgColor: randomColor() })}><Icon name="dice" /></button>}>
          <ColorInput label="Cor" value={edits.bgColor} onChange={(v) => setLook({ background: 'color', bgColor: v })} />
        </Section>
      )}
      {edits.background === 'custom' && (tab === 'wallpaper' || tab === 'image') && (
        <Section title="Desfoque do fundo">
          <Slider label="Desfoque" value={edits.bgBlur} min={0} max={60} step={1} onChange={(v) => setLook({ bgBlur: v })} format={(v) => `${v}`} />
        </Section>
      )}
    </>
  );
}

// Listing reads and thumbnails every file, so it is done once per session and shared by every editor.
let wallpaperList: Promise<WallpaperGroup[]> | null = null;

/** macOS first, as in Screen Studio; then the rest of the library, the system's own and the user's folders. */
const shelfRank = (g: WallpaperGroup) => (g.name.toLowerCase() === 'macos' ? 0 : g.kind === 'library' ? 1 : g.kind === 'system' ? 2 : 3);

/** Every wallpaper in one scrolling grid, with a small heading per shelf. */
function Wallpapers({ edits, setLook, addFolder }: LookProps & { addFolder: number }) {
  const [groups, setGroups] = useState<WallpaperGroup[] | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const refresh = (force = false) => {
    if (force || !wallpaperList) wallpaperList = window.zinc.listWallpapers();
    wallpaperList.then(setGroups, () => setGroups([]));
  };
  useEffect(() => refresh(), []);
  useEffect(() => {
    if (addFolder) window.zinc.addWallpaperFolder().then(() => refresh(true));
  }, [addFolder]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (file: string) => {
    setLoading(file);
    try {
      setLook({ background: 'custom', customBackground: await window.zinc.loadWallpaper(file), bgWallpaper: file });
    } finally {
      setLoading(null);
    }
  };

  if (!groups) return <div className="hint">Procurando wallpapers…</div>;
  const shelves = [...groups].sort((a, b) => shelfRank(a) - shelfRank(b));
  const selected = edits.background === 'custom' ? edits.bgWallpaper : null;

  return (
    <div className="wallpaper-scroll">
      {shelves.map((g) => (
        <div key={g.id} className="wallpaper-group">
          <div className="wallpaper-head">
            <span>{g.name}</span>
            {g.dir && (
              <button className="icon-btn" title="Remover pasta" onClick={() => window.zinc.removeWallpaperFolder(g.dir!).then(() => refresh(true))}>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
          <div className="bg-grid">
            {g.items.map((w) => (
              <button
                key={w.file}
                title={w.name}
                className={`swatch wallpaper ${selected === w.file ? 'on' : ''} ${loading === w.file ? 'loading' : ''}`}
                style={{ backgroundImage: `url(${w.thumb})` }}
                onClick={() => pick(w.file)}
              />
            ))}
          </div>
        </div>
      ))}
      {!shelves.length && <div className="hint">Nenhum wallpaper encontrado.</div>}
    </div>
  );
}

function FrameTab({ edits, setLook }: LookProps) {
  return (
    <>
      <Section title="Moldura">
        <Slider label="Margem" value={edits.padding} min={0} max={0.2} step={0.005} onChange={(v) => setLook({ padding: v })} format={(v) => `${Math.round(v * 500)}`} />
        <Slider label="Cantos" value={edits.radius} min={0} max={48} step={1} onChange={(v) => setLook({ radius: v })} format={(v) => `${v}`} />
      </Section>
      <Section title="Borda interna">
        <Slider label="Espessura" value={edits.inset} min={0} max={0.03} step={0.001} onChange={(v) => setLook({ inset: v })} format={(v) => `${Math.round(v * 1000)}`} />
        {edits.inset > 0 && (
          <>
            <ColorInput label="Cor" value={edits.insetColor} onChange={(v) => setLook({ insetColor: v })} />
            <Slider label="Opacidade" value={edits.insetOpacity} min={0.05} max={1} step={0.05} onChange={(v) => setLook({ insetOpacity: v })} format={pctf} />
          </>
        )}
      </Section>
      <Section title="Sombra">
        <Slider label="Intensidade" value={edits.shadow} min={0} max={1} step={0.05} onChange={(v) => setLook({ shadow: v })} format={pctf} />
        <Slider label="Ângulo" value={edits.shadowAngle} min={0} max={360} step={5} onChange={(v) => setLook({ shadowAngle: v })} format={(v) => `${v}°`} disabled={!edits.shadow} />
        <Slider label="Distância" value={edits.shadowDistance} min={0} max={0.06} step={0.002} onChange={(v) => setLook({ shadowDistance: v })} format={(v) => `${Math.round(v * 1000)}`} disabled={!edits.shadow} />
        <Slider label="Desfoque" value={edits.shadowBlur} min={0} max={0.15} step={0.005} onChange={(v) => setLook({ shadowBlur: v })} format={(v) => `${Math.round(v * 1000)}`} disabled={!edits.shadow} />
      </Section>
      <Section title="Proporção">
        <div className="aspect-grid">
          {ASPECTS.map((a) => (
            <button key={a.id} className={`aspect ${edits.aspect === a.id ? 'on' : ''}`} title={a.hint} onClick={() => setLook({ aspect: a.id })}>
              {a.label}
            </button>
          ))}
        </div>
        <p className="muted small">{ASPECTS.find((a) => a.id === edits.aspect)?.hint}</p>
        {edits.aspect === 'custom' && (
          <div className="row">
            <span className="label">Largura × altura</span>
            <span className="ratio-inputs">
              <input type="number" min={1} max={64} value={edits.customAspect[0]} onChange={(e) => setLook({ customAspect: [Math.max(1, +e.target.value || 1), edits.customAspect[1]] })} />
              <span className="muted">:</span>
              <input type="number" min={1} max={64} value={edits.customAspect[1]} onChange={(e) => setLook({ customAspect: [edits.customAspect[0], Math.max(1, +e.target.value || 1)] })} />
            </span>
          </div>
        )}
      </Section>
    </>
  );
}

function CursorTab({ edits, project, setLook }: LookProps & { project: Project }) {
  return (
    <>
      {project.cursorHidden ? (
        <Section title="Cursor">
          <Segmented label="Estilo" value={edits.cursorStyle} options={[['arrow', 'Seta'], ['arrow-dark', 'Escura'], ['dot', 'Ponto']] as const} onChange={(v) => setLook({ cursorStyle: v })} />
          <Slider label="Tamanho" value={edits.cursorSize} min={0} max={3} step={0.05} onChange={(v) => setLook({ cursorSize: v })} format={(v) => (v ? `${v.toFixed(1)}×` : 'oculto')} />
          <Segmented label="Animação" value={edits.cursorMotion} options={[['smooth', 'Suave'], ['medium', 'Médio'], ['rapid', 'Rápido'], ['none', 'Nenhum']] as const} onChange={(v) => setLook({ cursorMotion: v })} />
          <Toggle label="Remover tremidas" checked={edits.removeShakes} onChange={(v) => setLook({ removeShakes: v })} hint="Ignora movimentos minúsculos da mão" />
          <Toggle label="Inclinar ao mover" checked={edits.cursorTilt} onChange={(v) => setLook({ cursorTilt: v })} hint="O cursor se inclina em movimentos horizontais rápidos" />
          <Toggle label="Esconder quando parado" checked={edits.hideIdleCursor} onChange={(v) => setLook({ hideIdleCursor: v })} />
          {edits.hideIdleCursor && <Slider label="Depois de" value={edits.idleDelay} min={0.5} max={8} step={0.5} onChange={(v) => setLook({ idleDelay: v })} format={(v) => `${v}s`} />}
          <Toggle label="Voltar ao início no fim" checked={edits.loopCursor} onChange={(v) => setLook({ loopCursor: v })} hint="Perto do fim, o cursor volta à posição inicial (bom para vídeos em loop)" />
        </Section>
      ) : (
        <Section title="Cursor">
          <p className="muted small">Esta gravação já tem o cursor do sistema no vídeo. Grave a tela ou uma área para o editor desenhar um cursor suavizado.</p>
        </Section>
      )}
      <Section title="Cliques">
        <Segmented label="Efeito" value={edits.clickEffect} options={[['ripple', 'Onda'], ['circle', 'Círculo'], ['none', 'Nenhum']] as const} onChange={(v) => setLook({ clickEffect: v })} />
        <Toggle label="Som de clique" checked={edits.clickSound} onChange={(v) => setLook({ clickSound: v })} />
        {edits.clickSound && <Slider label="Volume" value={edits.clickVolume} min={0} max={1} step={0.05} onChange={(v) => setLook({ clickVolume: v })} format={pctf} />}
      </Section>
    </>
  );
}

function MotionTab({ edits, project, set, setLook, onAutoZooms }: LookProps & { project: Project; set: Props['set']; onAutoZooms: () => void }) {
  const any = edits.zooms.length > 0;
  const allOff = any && edits.zooms.every((z) => z.disabled);
  return (
    <>
      <Section title="Animação da câmera">
        <Segmented label="Estilo" value={edits.motion} options={[['slow', 'Lenta'], ['smooth', 'Suave'], ['snappy', 'Ágil']] as const} onChange={(v) => setLook({ motion: v })} />
        <p className="muted small">{{ slow: 'Movimento lento e cinematográfico.', smooth: 'Estabiliza rápido, fácil de acompanhar e ler.', snappy: 'Mais fluido e enérgico, para conteúdo criativo.' }[edits.motion]}</p>
        <Toggle label="Desfoque de movimento" checked={edits.motionBlur} onChange={(v) => setLook({ motionBlur: v })} hint="Aplica um desfoque cinematográfico enquanto a câmera se move" />
        <Toggle label="Pulso de zoom no clique" checked={edits.clickPunch} onChange={(v) => setLook({ clickPunch: v })} />
      </Section>
      <Section title="Zooms">
        {project.tracked && (
          <button className="btn subtle full" onClick={onAutoZooms}>
            <Icon name="sparkle" /> Gerar zooms pelos cliques
          </button>
        )}
        <div className="btn-row">
          <button className="btn subtle small" disabled={!any} onClick={() => set('zooms', edits.zooms.map((z) => ({ ...z, disabled: !allOff })))}>
            <Icon name={allOff ? 'eye' : 'eye-off'} /> {allOff ? 'Ativar todos' : 'Desativar todos'}
          </button>
          <button className="btn subtle small danger" disabled={!any} onClick={() => set('zooms', [])}>
            <Icon name="trash" /> Remover todos
          </button>
        </div>
        <Toggle label="Som no zoom" checked={edits.zoomSound} onChange={(v) => setLook({ zoomSound: v })} hint="Um whoosh toda vez que um zoom começa" />
        {edits.zoomSound && <Slider label="Volume" value={edits.zoomVolume} min={0} max={1} step={0.05} onChange={(v) => setLook({ zoomVolume: v })} format={pctf} />}
        <p className="muted small">Dê dois cliques na faixa de zoom para criar um. Clique com o botão direito num zoom para mais opções.</p>
      </Section>
    </>
  );
}

function WebcamTab({ edits, setLook }: LookProps) {
  const cam = edits.camera;
  const setCam = (patch: Partial<Look['camera']>) => setLook({ camera: { ...cam, ...patch } });
  return (
    <Section title="Câmera">
      <Toggle label="Mostrar câmera" checked={cam.visible} onChange={(v) => setCam({ visible: v })} />
      <Segmented label="Posição" value={cam.corner} options={[['tl', '↖'], ['tr', '↗'], ['bl', '↙'], ['br', '↘']] as const} onChange={(v) => setCam({ corner: v })} />
      <Slider label="Tamanho" value={cam.size} min={0.1} max={0.5} step={0.01} onChange={(v) => setCam({ size: v })} format={pctf} />
      <Segmented label="Formato" value={cam.shape} options={[['circle', 'Círculo'], ['rounded', 'Arredondado'], ['square', 'Quadrado']] as const} onChange={(v) => setCam({ shape: v })} />
      <Toggle label="Espelhar" checked={cam.mirror} onChange={(v) => setCam({ mirror: v })} />
      <Toggle label="Diminuir durante o zoom" checked={cam.shrinkOnZoom} onChange={(v) => setCam({ shrinkOnZoom: v })} hint="Com zoom, a câmera encolhe para não cobrir a gravação" />
    </Section>
  );
}

function AudioTab({ edits, set, setLook, onAttach }: LookProps & { set: Props['set']; onAttach: () => void }) {
  const m = edits.music;
  return (
    <>
      <Section title="Áudio da gravação">
        <Slider label="Volume" value={edits.volume} min={0} max={2} step={0.05} onChange={(v) => setLook({ volume: v })} format={pctf} />
        <Toggle label="Reduzir ruído" checked={edits.noiseReduction} onChange={(v) => setLook({ noiseReduction: v })} hint="Diminui chiado e ruído de fundo do microfone (aplicado na exportação)" />
        <Toggle label="Nivelar volume" checked={edits.normalizeAudio} onChange={(v) => setLook({ normalizeAudio: v })} hint="Deixa a voz num volume consistente (aplicado na exportação)" />
        <p className="muted small">Volume, redução de ruído e nivelamento são aplicados ao exportar.</p>
      </Section>
      <Section title="Música de fundo">
        {m ? (
          <>
            <div className="row">
              <span className="label ellipsis"><Icon name="music" size={14} /> {m.name}</span>
              <button className="icon-btn" title="Remover música" onClick={() => set('music', null)}><Icon name="trash" /></button>
            </div>
            <Slider label="Volume" value={m.volume} min={0} max={1} step={0.02} onChange={(v) => set('music', { ...m, volume: v })} format={pctf} />
            <Toggle label="Entrada e saída suaves" checked={m.fade} onChange={(v) => set('music', { ...m, fade: v })} />
          </>
        ) : (
          <button className="btn subtle full" onClick={onAttach}>
            <Icon name="music" /> Adicionar música…
          </button>
        )}
        <p className="muted small">A música toca em loop por todo o vídeo editado.</p>
      </Section>
    </>
  );
}

function KeysTab({ edits, project, setLook }: LookProps & { project: Project }) {
  const n = project.keys?.length ?? 0;
  return (
    <Section title="Atalhos de teclado">
      <Toggle label="Mostrar atalhos no vídeo" checked={edits.showKeys} onChange={(v) => setLook({ showKeys: v })} />
      <Toggle label="Incluir teclas sozinhas" checked={edits.keysSingle} onChange={(v) => setLook({ keysSingle: v })} hint="Além de combinações com Ctrl/Alt/Win, mostra teclas simples" />
      <Slider label="Tamanho" value={edits.keysSize} min={0.5} max={2} step={0.05} onChange={(v) => setLook({ keysSize: v })} format={(v) => `${v.toFixed(1)}×`} />
      <p className="muted small">{n ? `${n} teclas registradas nesta gravação.` : 'Nenhuma tecla registrada nesta gravação.'}</p>
    </Section>
  );
}

function ColorTab({ edits, setLook }: LookProps) {
  return (
    <Section title="Correção de cor" action={<button className="btn ghost small" onClick={() => setLook({ brightness: 1, contrast: 1, saturation: 1 })}>Redefinir</button>}>
      <Slider label="Brilho" value={edits.brightness} min={0.5} max={1.5} step={0.01} onChange={(v) => setLook({ brightness: v })} format={pctf} />
      <Slider label="Contraste" value={edits.contrast} min={0.5} max={1.5} step={0.01} onChange={(v) => setLook({ contrast: v })} format={pctf} />
      <Slider label="Saturação" value={edits.saturation} min={0} max={2} step={0.01} onChange={(v) => setLook({ saturation: v })} format={pctf} />
    </Section>
  );
}

function PresetsTab({ edits, setLook }: LookProps) {
  const [store, setStore] = useState(loadPresets);
  const [name, setName] = useState('');
  const update = (s: typeof store) => {
    savePresets(s);
    setStore(s);
  };
  const add = () => {
    const p: Preset = { id: crypto.randomUUID(), name: name.trim() || `Predefinição ${store.presets.length + 1}`, look: lookOf(edits) };
    update({ ...store, presets: [...store.presets, p] });
    setName('');
  };
  return (
    <>
      <Section title="Predefinições">
        <p className="muted small">Guardam fundo, moldura, cursor, câmera, áudio e cor para reaproveitar em outros projetos.</p>
        <div className="row">
          <input className="text-input" placeholder="Nome da predefinição" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button className="btn subtle small" onClick={add}><Icon name="plus" /> Salvar</button>
        </div>
        {store.presets.map((p) => (
          <div key={p.id} className="preset-row">
            <span className="ellipsis">{p.name}</span>
            {store.defaultId === p.id && <em className="clip-badge">padrão</em>}
            <span className="transport-fill" />
            <button className="btn ghost small" onClick={() => setLook({ ...DEFAULT_LOOK, ...p.look })}>Aplicar</button>
            <button className="icon-btn" title="Atualizar com o projeto atual" onClick={() => update({ ...store, presets: store.presets.map((x) => (x.id === p.id ? { ...x, look: lookOf(edits) } : x)) })}>
              <Icon name="restart" />
            </button>
            <button className="icon-btn" title={store.defaultId === p.id ? 'Deixar de ser padrão' : 'Usar como padrão em novos projetos'} onClick={() => update({ ...store, defaultId: store.defaultId === p.id ? null : p.id })}>
              <Icon name="sparkle" />
            </button>
            <button className="icon-btn" title="Remover" onClick={() => update({ ...store, presets: store.presets.filter((x) => x.id !== p.id), defaultId: store.defaultId === p.id ? null : store.defaultId })}>
              <Icon name="trash" />
            </button>
          </div>
        ))}
      </Section>
      <Section title="Novos projetos">
        <Toggle label="Usar o último projeto editado" checked={store.useLast} onChange={(v) => update({ ...store, useLast: v })} hint="Novas gravações começam com o visual do último projeto editado" />
        <button className="btn ghost small" onClick={() => setLook(DEFAULT_LOOK)}>Restaurar visual padrão neste projeto</button>
      </Section>
    </>
  );
}

// ---------- item editors ----------

function PanelHead({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="panel-title">
      <strong>{title}</strong>
      <button className="icon-btn" title="Fechar (Esc)" onClick={onClose}><Icon name="close" size={14} /></button>
    </div>
  );
}

function ZoomPanel({ zoom, project, zoomActions: a, onCloseSelection }: Props & { zoom: Zoom }) {
  return (
    <aside className="inspector">
      <PanelHead title="Zoom" onClose={onCloseSelection} />
      <Section title="Tipo">
        <Segmented value={zoom.kind ?? 'camera'} options={[['camera', 'Câmera'], ['loupe', 'Lupa']] as const} onChange={(v) => a.update({ kind: v })} />
        <p className="muted small">{zoom.kind === 'loupe' ? 'Uma lupa redonda amplia só o ponto de interesse.' : 'A câmera aproxima o vídeo inteiro.'}</p>
        <Slider label="Intensidade" value={zoom.scale} min={1.1} max={zoom.kind === 'loupe' ? 4 : 3.5} step={0.05} onChange={(v) => a.update({ scale: v })} format={(v) => `${v.toFixed(2)}×`} />
        {project.tracked && <Toggle label="Seguir o mouse" checked={zoom.follow} onChange={(v) => a.update({ follow: v })} />}
        {!zoom.follow && <p className="muted small">Clique ou arraste no vídeo para escolher o ponto de foco.</p>}
        {zoom.kind !== 'loupe' && (
          <>
            <Segmented label="Inclinação" value={zoom.tilt ?? 'none'} options={[['left', 'Esquerda'], ['none', 'Reta'], ['right', 'Direita']] as const} onChange={(v) => a.update({ tilt: v === 'none' ? undefined : v })} />
            {zoom.tilt && <p className="muted small">Perspectiva 3D: o lado {zoom.tilt === 'left' ? 'esquerdo' : 'direito'} fica maior e o outro se afasta.</p>}
          </>
        )}
        <Toggle label="Sem animação" checked={!!zoom.instant} onChange={(v) => a.update({ instant: v })} hint="Entra e sai do zoom num corte seco" />
        <Toggle label="Ativo" checked={!zoom.disabled} onChange={(v) => a.update({ disabled: !v })} />
      </Section>
      <Section title="Ações">
        <button className="btn subtle full" onClick={a.applyAll}>Usar esta intensidade em todos os zooms</button>
        <div className="btn-row">
          <button className="btn subtle small" onClick={a.duplicate}><Icon name="copy" /> Duplicar</button>
          <button className="btn subtle small" onClick={a.split}><Icon name="split" /> Dividir</button>
          <button className="btn subtle small danger" onClick={a.remove}><Icon name="trash" /> Remover</button>
        </div>
      </Section>
    </aside>
  );
}

function SegmentPanel({ segment, project, segmentActions: a, onCloseSelection }: Props & { segment: Segment }) {
  const speed = segment.speed ?? 1;
  return (
    <aside className="inspector">
      <PanelHead title="Trecho" onClose={onCloseSelection} />
      <Section title="Velocidade">
        <div className="segmented small wrap">
          {[0.5, 1, 1.5, 2, 3, 4, 8].map((s) => (
            <button key={s} className={speed === s ? 'on' : ''} onClick={() => a.update({ speed: s })}>{s}×</button>
          ))}
        </div>
        <Slider label="Exata" value={speed} min={0.25} max={8} step={0.05} onChange={(v) => a.update({ speed: Math.round(v * 100) / 100 })} format={(v) => `${v.toFixed(2)}×`} />
        <button className="btn subtle full" onClick={a.speedAll}>Usar esta velocidade em todos os trechos</button>
      </Section>
      <Section title="Áudio">
        <Slider label="Volume" value={segment.volume ?? 1} min={0} max={1} step={0.05} onChange={(v) => a.update({ volume: v })} format={pctf} />
      </Section>
      {project.cursorHidden && (
        <Section title="Cursor neste trecho">
          <Toggle label="Esconder cursor" checked={!!segment.hideCursor} onChange={(v) => a.update({ hideCursor: v })} />
          <Toggle label="Sem suavização" checked={!!segment.rawCursor} onChange={(v) => a.update({ rawCursor: v })} hint="Mostra o movimento do mouse exatamente como gravado" />
        </Section>
      )}
      <Section title="Ações">
        <div className="btn-row">
          <button className="btn subtle small" disabled={!a.canMerge[0]} onClick={() => a.merge(-1)}>Juntar com anterior</button>
          <button className="btn subtle small" disabled={!a.canMerge[1]} onClick={() => a.merge(1)}>Juntar com próximo</button>
        </div>
        <button className="btn subtle full danger" disabled={!a.canRemove} onClick={a.remove}><Icon name="trash" /> Excluir trecho</button>
      </Section>
    </aside>
  );
}

function MaskPanel({ mask, maskActions: a, onCloseSelection }: Props & { mask: Mask }) {
  return (
    <aside className="inspector">
      <PanelHead title="Máscara" onClose={onCloseSelection} />
      <Section title="Tipo">
        <Segmented value={mask.kind} options={[['blur', 'Desfoque'], ['highlight', 'Destaque']] as const} onChange={(v) => a.update({ kind: v })} />
        <p className="muted small">{mask.kind === 'blur' ? 'Esconde dados sensíveis: e-mails, senhas, nomes.' : 'Escurece o resto da tela para chamar atenção para esta área.'}</p>
        <Slider label={mask.kind === 'blur' ? 'Desfoque' : 'Escurecer'} value={mask.strength} min={0.1} max={1} step={0.05} onChange={(v) => a.update({ strength: v })} format={pctf} />
        <Toggle label="Ativa" checked={!mask.disabled} onChange={(v) => a.update({ disabled: !v })} />
        <p className="muted small">Arraste o retângulo no vídeo para mover; use os cantos para redimensionar.</p>
      </Section>
      <Section title="Ações">
        <div className="btn-row">
          <button className="btn subtle small" onClick={a.duplicate}><Icon name="copy" /> Duplicar</button>
          <button className="btn subtle small danger" onClick={a.remove}><Icon name="trash" /> Remover</button>
        </div>
      </Section>
    </aside>
  );
}
