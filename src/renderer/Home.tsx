import { useEffect, useState } from 'react';
import { formatDate, formatTime } from './format';
import { Icon } from './icons';
import type { ProjectSummary } from './types';

export function Home({ onOpen, error }: { onOpen: (id: string) => void; error: string | null }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);

  useEffect(() => {
    window.zinc.listProjects().then(setProjects);
  }, []);

  async function remove(id: string) {
    await window.zinc.deleteProject(id);
    setProjects((p) => p && p.filter((x) => x.id !== id));
  }

  return (
    <div className="home">
      <header className="titlebar">
        <div className="brand">
          <span className="brand-mark" />
          Zinc Studio
        </div>
      </header>

      <main className="home-body">
        <div className="home-head">
          <div>
            <h1>Projetos</h1>
            <span className="muted">{projects ? `${projects.length} gravações` : ' '}</span>
          </div>
          <button className="btn primary record" onClick={() => window.zinc.openToolbar()}>
            <Icon name="record" /> Nova gravação
          </button>
        </div>
        {error && <p className="error">Não foi possível gravar: {error}</p>}

        <div className="project-grid">
          {projects?.map((p) => (
            <div key={p.id} className="project-card" onClick={() => onOpen(p.id)}>
              <div className="project-thumb">{p.thumbnail ? <img src={p.thumbnail} alt="" /> : <Icon name="play" size={22} />}</div>
              <div className="project-meta">
                <strong>{p.name}</strong>
                <span className="muted">
                  {formatDate(p.createdAt)} · {formatTime(p.duration)}
                </span>
              </div>
              <button
                className="icon-btn"
                title="Excluir"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(p.id);
                }}
              >
                <Icon name="trash" />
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
            <span className="muted">Clique em "Nova gravação" para abrir a barra de captura.</span>
          </div>
        )}
      </main>
    </div>
  );
}
