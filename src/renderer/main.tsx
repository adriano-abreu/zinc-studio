import './bridge';
import { useEffect, useState } from 'react';
import type { QuickRequest } from './types';
import { createRoot } from 'react-dom/client';
import { Bar, Dim, Notes } from './Bar';
import { Countdown } from './Countdown';
import { Editor } from './Editor';
import { Home } from './Home';
import { Overlay } from './Overlay';
import { QuickExport } from './QuickExport';
import { record } from './recorder';
import { Settings } from './Settings';
import { Toolbar } from './Toolbar';
import './styles.css';

function App() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ saving: boolean; error: string | null }>({ saving: false, error: null });
  const [quick, setQuick] = useState<QuickRequest | null>(null);

  // Recordings are requested by the floating toolbar and run here, in the hidden main window.
  useEffect(
    () =>
      window.zinc.onRecordStart(async (cfg) => {
        setStatus({ saving: true, error: null });
        try {
          const project = await record(cfg);
          if (project) setProjectId(project.id);
          setStatus({ saving: false, error: null });
          // Opens the mini player (Settings → Export), with the editor loading behind it.
          window.zinc.projectRecorded(project?.id ?? null);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          setStatus({ saving: false, error: message });
          window.zinc.recordingFailed(message);
          window.zinc.showProjects();
        }
      }),
    [],
  );

  useEffect(() => {
    const offs = [
      // The mini player exports the project already open; the CLI may name any project.
      window.zinc.onQuickRun((req) => {
        setProjectId(req.projectId);
        setQuick(req);
      }),
      window.zinc.onOpenProject(setProjectId),
      // "Excluir" in the mini player: close the editor first, then move the folder to the Recycle Bin.
      window.zinc.onProjectDiscard(async (id) => {
        setProjectId((cur) => (cur === id ? null : cur));
        await new Promise((r) => setTimeout(r, 100));
        await window.zinc.deleteProject(id).catch(() => {});
      }),
    ];
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        window.zinc.openSettings();
      }
    };
    window.addEventListener('keydown', onKey);
    // Listeners are registered (in order, over the same IPC): the CLI may drive this window now.
    window.zinc.mainReady();
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <>
      {/* Keyed by project so a recording made with the editor open starts from fresh state
          instead of inheriting (and saving over the new project) the previous project's edits. */}
      {projectId ? <Editor
          key={projectId}
          projectId={projectId}
          onClose={() => setProjectId(null)}
          quickExport={quick?.projectId === projectId ? quick : null}
          onQuickHandled={() => setQuick(null)}
        /> : <Home onOpen={setProjectId} error={status.error} />}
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
// Settings is an ordinary window; every other route is a transparent floating one.
document.body.classList.toggle('is-floating', route !== '' && route !== 'settings');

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
    case 'settings':
      return <Settings initialTab={params[0]} />;
    case 'quick':
      return <QuickExport projectId={params[0]} />;
    default:
      return <App />;
  }
}

createRoot(document.getElementById('root')!).render(<Root />);
