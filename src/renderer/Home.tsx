import { useEffect, useMemo, useState } from 'react';
import { ConfirmDialog, ContextMenu, type ConfirmState, type MenuState } from './controls';
import { formatDate, formatTime } from './format';
import { Icon } from './icons';
import type { ProjectSummary } from './types';

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function Home({ onOpen, error }: { onOpen: (id: string) => void; error: string | null }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [importing, setImporting] = useState(false);

  const refresh = () => window.zinc.listProjects().then(setProjects);
  useEffect(() => {
    refresh();
  }, []);

  function remove(p: ProjectSummary) {
    setConfirm({
      title: 'Excluir projeto?',
      message: `"${p.name}" será excluído permanentemente. Isso não pode ser desfeito.`,
      confirmLabel: 'Excluir',
      danger: true,
      onConfirm: async () => {
        await window.zinc.deleteProject(p.id);
        setProjects((list) => list && list.filter((x) => x.id !== p.id));
      },
    });
  }

  async function importVideo() {
    setImporting(true);
    try {
      const p = await window.zinc.importVideo();
      if (p) onOpen(p.id);
    } catch (err) {
      setConfirm({ title: 'Não foi possível importar', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setImporting(false);
    }
  }

  async function commitRename() {
    if (!renaming) return;
    const name = renaming.name.trim();
    setRenaming(null);
    if (!name) return;
    await window.zinc.updateProject(renaming.id, { name });
    setProjects((p) => p && p.map((x) => (x.id === renaming.id ? { ...x, name } : x)));
  }

  const openMenu = (p: ProjectSummary, x: number, y: number) =>
    setMenu({
      x,
      y,
      items: [
        { label: 'Abrir', onClick: () => onOpen(p.id) },
        { label: 'Renomear', onClick: () => setRenaming({ id: p.id, name: p.name }) },
        { label: 'Duplicar', onClick: () => window.zinc.duplicateProject(p.id).then(refresh) },
        { label: 'Mostrar na pasta', onClick: () => window.zinc.showProjectFolder(p.id) },
        'sep',
        { label: 'Excluir', danger: true, onClick: () => remove(p) },
      ],
    });

  const shown = useMemo(() => {
    const q = fold(query.trim());
    return projects?.filter((p) => !q || fold(p.name).includes(q)) ?? null;
  }, [projects, query]);

  return (
    <div className="home">
      <header className="titlebar">
        <div className="brand">
          <span className="brand-mark" />
          Zinc Studio
        </div>
        <span className="transport-fill" />
        <button className="icon-btn" title="Configurações (Ctrl+,)" onClick={() => window.zinc.openSettings()}>
          <Icon name="settings" />
        </button>
      </header>

      <main className="home-body">
        <div className="home-head">
          <div>
            <h1>Projetos</h1>
            <span className="muted">{projects ? `${projects.length} gravações` : ' '}</span>
          </div>
          <div className="home-actions">
            {!!projects?.length && (
              <label className="search-input">
                <Icon name="search" size={14} />
                <input placeholder="Buscar projetos" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
            <button className="btn subtle" disabled={importing} onClick={importVideo} title="Criar um projeto a partir de um vídeo existente">
              <Icon name="import" /> {importing ? 'Importando…' : 'Importar vídeo'}
            </button>
            <button className="btn primary record" onClick={() => window.zinc.openToolbar()}>
              <Icon name="record" /> Nova gravação
            </button>
          </div>
        </div>
        {error && <p className="error">Não foi possível gravar: {error}</p>}

        <div className="project-grid">
          {shown?.map((p) => (
            <div
              key={p.id}
              className="project-card"
              onClick={() => renaming?.id !== p.id && onOpen(p.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(p, e.clientX, e.clientY);
              }}
            >
              <div className="project-thumb">{p.thumbnail ? <img src={p.thumbnail} alt="" /> : <Icon name="play" size={22} />}</div>
              <div className="project-meta">
                {renaming?.id === p.id ? (
                  <input
                    className="text-input"
                    autoFocus
                    value={renaming.name}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <strong>{p.name}</strong>
                )}
                <span className="muted">
                  {formatDate(p.createdAt)} · {formatTime(p.duration)}
                </span>
              </div>
              <button
                className="icon-btn"
                title="Mais opções"
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  openMenu(p, r.left, r.bottom + 4);
                }}
              >
                <Icon name="more" />
              </button>
            </div>
          ))}
        </div>

        {projects?.length === 0 && (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name="record" size={22} />
            </div>
            <strong>Nenhuma gravação ainda</strong>
            <span className="muted">Clique em "Nova gravação" para abrir a barra de captura, ou importe um vídeo.</span>
          </div>
        )}
        {!!projects?.length && shown?.length === 0 && <p className="muted">Nenhum projeto com "{query}".</p>}
      </main>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
