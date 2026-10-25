import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bar, Dim, Notes } from './Bar';
import { Countdown } from './Countdown';
import { Editor } from './Editor';
import { Home } from './Home';
import { Overlay } from './Overlay';
import { record } from './recorder';
import { Toolbar } from './Toolbar';
import './styles.css';

function App() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ saving: boolean; error: string | null }>({ saving: false, error: null });

  // Recordings are requested by the floating toolbar and run here, in the hidden main window.
  useEffect(
    () =>
      window.zinc.onRecordStart(async (cfg) => {
        setStatus({ saving: true, error: null });
        try {
          const project = await record(cfg);
          if (project) setProjectId(project.id);
          setStatus({ saving: false, error: null });
        } catch (err) {
          setStatus({ saving: false, error: err instanceof Error ? err.message : String(err) });
        }
      }),
    [],
  );

  return (
    <>
      {/* Keyed by project so a recording made with the editor open starts from fresh state
          instead of inheriting (and saving over the new project) the previous project's edits. */}
      {projectId ? <Editor key={projectId} projectId={projectId} onClose={() => setProjectId(null)} /> : <Home onOpen={setProjectId} error={status.error} />}
      {status.saving && (
        <div className="overlay">
          <div className="saving">Preparando editor…</div>
        </div>
      )}
    </>
  );
}

// Each window loads the same bundle; the hash says which surface it is.
const [route, ...params] = location.hash.slice(1).split(':');
document.body.classList.toggle('is-floating', route !== '');

function Root() {
  switch (route) {
    case 'bar':
      return <Bar />;
    case 'notes':
      return <Notes />;
    case 'dim':
      return <Dim x={+params[0]} y={+params[1]} w={+params[2]} h={+params[3]} />;
    case 'toolbar':
      return <Toolbar />;
    case 'overlay':
      return <Overlay mode={params[0] as 'screen' | 'area'} displayId={params[1]} />;
    case 'countdown':
      return <Countdown seconds={Number(params[0])} />;
    default:
      return <App />;
  }
}

createRoot(document.getElementById('root')!).render(<Root />);
