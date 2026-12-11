/**
 * window.zinc on top of Tauri: the same API the Electron preload exposed, so the React UI
 * did not have to change. Commands live in src-tauri/src/lib.rs; events are delivered to
 * the window they are addressed to.
 *
 * Big payloads (recorded audio, webcam, exports) are streamed in chunks to a temp file while
 * they record and then referenced by a token; project media is read through zinc-media URLs.
 */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

const win = getCurrentWebviewWindow();

const on = <T = unknown>(event: string, fn: (payload: T) => void) => {
  const off = win.listen<T>(event, (e) => fn(e.payload));
  return () => {
    off.then((u) => u());
  };
};

const CHUNK = 8 * 1024 * 1024;

async function writeStreamChunk(token: string, data: ArrayBuffer) {
  for (let i = 0; i < data.byteLength; i += CHUNK) {
    await invoke('write_stream_chunk', data.slice(i, Math.min(i + CHUNK, data.byteLength)), { headers: { token } });
  }
}

const readProjectFile = (id: string, name: string) => invoke<ArrayBuffer>('project_read_file', { id, name });

/**
 * Project media served from disk by the zinc-media protocol (lib.rs), with byte ranges, so
 * the <video> reads only what it plays. WebView2 reaches custom schemes as http://<scheme>.localhost.
 */
const MEDIA_BASE = navigator.userAgent.includes('Windows') ? 'http://zinc-media.localhost' : 'zinc-media://localhost';
const mediaUrl = (id: string, name: string) => `${MEDIA_BASE}/${encodeURIComponent(id)}/${encodeURIComponent(name)}`;

const zinc = {
  listSources: () => invoke('list_sources'),
  // Chromium's capture is gone; the native one is the only path.
  prepareCapture: async () => {},
  hideMain: () => invoke('main_hide'),
  openToolbar: () => invoke('toolbar_open'),
  showProjects: () => invoke('projects_show'),
  closeToolbar: () => invoke('toolbar_close'),
  resizeToolbar: (height: number) => invoke('toolbar_resize', { height }),
  startPick: (mode: 'screen' | 'area') => invoke('pick_start', { mode }),
  cancelPick: () => invoke('pick_cancel'),
  onPickCancelled: (fn: () => void) => on('pick:cancelled', fn),
  beginRecording: (req: unknown) => invoke('record_begin', { req }),
  onRecordStart: (fn: (cfg: any) => void) => on('record:start', fn),
  displayInfo: (id: string) => invoke('display_info', { id }),
  recordingStarted: (displayId: string, startedAt: number) => invoke('recording_started', { displayId, startedAt }),
  recordingFinished: () => invoke('recording_finished'),
  requestStop: () => void invoke('recording_request_stop'),
  requestCancel: () => void invoke('recording_request_cancel'),
  requestRestart: () => void invoke('recording_request_restart'),
  setPaused: (paused: boolean) => void invoke('recording_pause', { paused }),
  onStop: (fn: () => void) => on('recording:stop', fn),
  onCancel: (fn: () => void) => on('recording:cancel', fn),
  toggleNotes: () => invoke('notes_toggle'),

  nativeStart: (displayId: string, crop: unknown, windowSourceId?: string, systemAudio?: boolean) =>
    invoke('native_start', { displayId, crop, windowSourceId: windowSourceId ?? null, systemAudio: !!systemAudio }),
  nativeStop: () => invoke('native_stop'),
  nativeDiscard: () => invoke('native_discard'),
  // audio and webcam are disk-stream tokens: MediaRecorder wrote them to temp files as it ran.
  nativeSave: (audio: string | null, audioOffset: number, meta: unknown, webcam: string | null) =>
    invoke('native_save', { audio, audioOffset, meta, webcam }),

  saveProject: async () => {
    throw new Error('A captura pelo Chromium não existe na versão Tauri.');
  },
  importVideo: () => invoke('project_import'),
  listProjects: () => invoke('project_list'),
  // Only the file name comes back; the <video> streams it through zinc-media (see mediaUrl).
  loadProject: async (id: string) => {
    const r = await invoke<{ project: any; videoFile: string }>('project_load', { id });
    return { project: r.project, videoFile: r.videoFile };
  },
  readProjectFile,
  mediaUrl,
  audioPeaks: (id: string, name: string, buckets?: number) => invoke<number[] | null>('project_peaks', { id, name, buckets: buckets ?? 4000 }),
  attachFile: (id: string) => invoke('project_attach', { id }),
  updateProject: (id: string, patch: unknown) => invoke('project_update', { id, patch }),
  duplicateProject: (id: string) => invoke('project_duplicate', { id }),
  deleteProject: (id: string) => invoke('project_delete', { id }),
  showProjectFolder: (id: string) => invoke('project_folder', { id }),

  chooseExport: (name: string, format: string) => invoke('export_choose', { name, format }),
  // The rendered export was streamed to disk while it recorded; only its token crosses over.
  encodeExport: (token: string, out: string, projectId: string, opts: unknown) => invoke('export_encode', { webm: token, out, projectId, opts }),
  onExportProgress: (fn: (p: number) => void) => on('export:progress', fn),
  saveImage: (name: string, dataUrl: string) => invoke('image_save', { name, dataUrl }),
  copyImage: (dataUrl: string) => invoke('image_copy', { dataUrl }),
  reveal: (path: string) => invoke('shell_reveal', { path }),

  listWallpapers: () => invoke('wallpapers_list'),
  addWallpaperFolder: () => invoke('wallpapers_add_folder'),
  removeWallpaperFolder: (dir: string) => invoke('wallpapers_remove_folder', { dir }),
  loadWallpaper: (file: string) => invoke('wallpapers_load', { file }),

  openSettings: (tab?: string) => invoke('settings_open', { tab: tab ?? null }),
  getSettings: () => invoke('settings_get'),
  setSettings: (patch: unknown) => invoke('settings_set', { patch }),
  chooseSettingsDir: (kind: 'projects' | 'export') => invoke('settings_choose_dir', { kind }),
  defaultSettingsDir: (kind: 'projects' | 'export') => invoke('settings_default_dir', { kind }),
  openSettingsDir: (kind: 'projects' | 'export' | 'data') => invoke('settings_open_dir', { kind }),
  resetSettings: () => invoke('settings_reset'),
  copyDiagnostics: () => invoke('settings_diagnostics'),
  relaunch: () => invoke('settings_relaunch'),
  suspendShortcuts: (on: boolean) => invoke('shortcuts_suspend', { on }),
  onSettingsChanged: (fn: (state: any) => void) => on('settings:changed', fn),
  onSettingsTab: (fn: (tab: string) => void) => on('settings:tab', fn),
  onBarTogglePause: (fn: () => void) => on('bar:toggle-pause', fn),

  projectRecorded: (id: string | null) => invoke('project_recorded', { id }),
  quickExport: (projectId: string, name: string, kind: 'save' | 'copy', opts: unknown) => invoke('quick_export', { projectId, name, kind, opts }),
  quickCancel: () => void invoke('quick_cancel'),
  quickEdit: () => invoke('quick_edit'),
  quickClose: (projectId: string, keep: boolean) => invoke('quick_close', { projectId, keep }),
  onQuickProgress: (fn: (p: any) => void) => on('quick:progress', fn),
  onQuickDone: (fn: (r: any) => void) => on('quick:done', fn),
  onQuickRun: (fn: (req: any) => void) => on('quick:run', fn),
  onQuickCancel: (fn: () => void) => on('quick:cancel', fn),
  onProjectDiscard: (fn: (id: string) => void) => on('project:discard', fn),
  quickReport: (kind: 'progress' | 'done', data: unknown) => void invoke('quick_report', { kind, data }),
  // The `zinc` CLI (control.rs): readiness, failures it should hear about, projects it opens.
  mainReady: () => void invoke('main_ready'),
  recordingFailed: (message: string) => void invoke('recording_failed', { message }),
  onOpenProject: (fn: (id: string) => void) => on('project:open', fn),

  beginStream: () => invoke<string>('begin_stream'),
  writeStreamChunk,
  abortStream: (token: string) => invoke('abort_stream', { token }),
};

(window as any).zinc = zinc;

// ---------- window chrome: dragging and the caption buttons Electron drew for us ----------

/** Surfaces that move their window, as `-webkit-app-region: drag` in styles.css says. */
const DRAG = '.titlebar, .bar, .toolbar, .notes-head, .settings-head';
const NO_DRAG = 'button, input, select, textarea, a, label, [role="button"], .win-controls';

function appRegion(el: Element) {
  const s = getComputedStyle(el);
  return s.getPropertyValue('app-region') || s.getPropertyValue('-webkit-app-region');
}

document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const target = e.target as Element | null;
  if (!target || target.closest(NO_DRAG)) return;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    const region = appRegion(el);
    if (region === 'no-drag') return;
    if (region === 'drag' || el.matches(DRAG)) {
      e.preventDefault();
      if (e.detail === 2 && win.label === 'main') win.toggleMaximize();
      else win.startDragging();
      return;
    }
  }
});

const ICONS = {
  min: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor"/></svg>',
  max: '<svg width="10" height="10" viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor"/></svg>',
  close: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor"/></svg>',
};

function windowControls() {
  if (win.label !== 'main' && win.label !== 'settings') return;
  const bar = document.createElement('div');
  bar.className = 'win-controls';
  const add = (kind: keyof typeof ICONS, title: string, run: () => void) => {
    const b = document.createElement('button');
    b.className = kind;
    b.title = title;
    b.innerHTML = ICONS[kind];
    b.addEventListener('click', run);
    bar.appendChild(b);
  };
  if (win.label === 'main') {
    add('min', 'Minimizar', () => win.minimize());
    add('max', 'Maximizar', () => win.toggleMaximize());
  }
  add('close', 'Fechar', () => win.close());
  document.body.appendChild(bar);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', windowControls);
else windowControls();
