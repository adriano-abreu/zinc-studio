import { contextBridge, ipcRenderer } from 'electron';

const on = (channel: string, fn: (...args: any[]) => void) => {
  const listener = (_e: unknown, ...args: any[]) => fn(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('zinc', {
  listSources: () => ipcRenderer.invoke('sources:list'),
  prepareCapture: (sourceId: string, systemAudio: boolean) => ipcRenderer.invoke('capture:prepare', sourceId, systemAudio),
  hideMain: () => ipcRenderer.invoke('main:hide'),
  openToolbar: () => ipcRenderer.invoke('toolbar:open'),
  showProjects: () => ipcRenderer.invoke('projects:show'),
  closeToolbar: () => ipcRenderer.invoke('toolbar:close'),
  resizeToolbar: (height: number) => ipcRenderer.invoke('toolbar:resize', height),
  startPick: (mode: 'screen' | 'area') => ipcRenderer.invoke('pick:start', mode),
  cancelPick: () => ipcRenderer.invoke('pick:cancel'),
  onPickCancelled: (fn: () => void) => on('pick:cancelled', fn),
  beginRecording: (req: unknown) => ipcRenderer.invoke('record:begin', req),
  onRecordStart: (fn: (cfg: unknown) => void) => on('record:start', fn),
  displayInfo: (id: string) => ipcRenderer.invoke('display:info', id),
  recordingStarted:(displayId: string, startedAt: number) => ipcRenderer.invoke('recording:started', displayId, startedAt),
  recordingFinished: () => ipcRenderer.invoke('recording:finished'),
  requestStop: () => ipcRenderer.send('recording:request-stop'),
  requestCancel: () => ipcRenderer.send('recording:request-cancel'),
  requestRestart: () => ipcRenderer.send('recording:request-restart'),
  setPaused: (paused: boolean) => ipcRenderer.send('recording:pause', paused),
  onStop: (fn: () => void) => on('recording:stop', fn),
  onCancel: (fn: () => void) => on('recording:cancel', fn),
  toggleNotes: () => ipcRenderer.invoke('notes:toggle'),

  nativeStart: (displayId: string, crop: unknown, windowSourceId?: string) => ipcRenderer.invoke('native:start', displayId, crop, windowSourceId),
  nativeStop: () => ipcRenderer.invoke('native:stop'),
  nativeDiscard: () => ipcRenderer.invoke('native:discard'),
  nativeSave: (audio: ArrayBuffer | null, audioOffset: number, meta: unknown, webcam: ArrayBuffer | null) =>
    ipcRenderer.invoke('native:save', audio, audioOffset, meta, webcam),

  saveProject: (webm: ArrayBuffer, meta: unknown, webcam: ArrayBuffer | null) => ipcRenderer.invoke('project:save', webm, meta, webcam),
  importVideo: () => ipcRenderer.invoke('project:import'),
  listProjects: () => ipcRenderer.invoke('project:list'),
  loadProject: (id: string) => ipcRenderer.invoke('project:load', id),
  readProjectFile: (id: string, name: string) => ipcRenderer.invoke('project:read-file', id, name),
  attachFile: (id: string) => ipcRenderer.invoke('project:attach', id),
  updateProject: (id: string, patch: unknown) => ipcRenderer.invoke('project:update', id, patch),
  duplicateProject: (id: string) => ipcRenderer.invoke('project:duplicate', id),
  deleteProject: (id: string) => ipcRenderer.invoke('project:delete', id),
  showProjectFolder: (id: string) => ipcRenderer.invoke('project:folder', id),

  chooseExport: (name: string, format: string) => ipcRenderer.invoke('export:choose', name, format),
  encodeExport: (webm: ArrayBuffer, out: string, projectId: string, opts: unknown) => ipcRenderer.invoke('export:encode', webm, out, projectId, opts),
  onExportProgress: (fn: (p: number) => void) => on('export:progress', fn),
  saveImage: (name: string, dataUrl: string) => ipcRenderer.invoke('image:save', name, dataUrl),
  copyImage: (dataUrl: string) => ipcRenderer.invoke('image:copy', dataUrl),
  reveal: (p: string) => ipcRenderer.invoke('shell:reveal', p),

  listWallpapers: () => ipcRenderer.invoke('wallpapers:list'),
  addWallpaperFolder: () => ipcRenderer.invoke('wallpapers:add-folder'),
  removeWallpaperFolder: (dir: string) => ipcRenderer.invoke('wallpapers:remove-folder', dir),
  loadWallpaper: (file: string) => ipcRenderer.invoke('wallpapers:load', file),

  openSettings: (tab?: string) => ipcRenderer.invoke('settings:open', tab),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
  chooseSettingsDir: (kind: 'projects' | 'export') => ipcRenderer.invoke('settings:choose-dir', kind),
  defaultSettingsDir: (kind: 'projects' | 'export') => ipcRenderer.invoke('settings:default-dir', kind),
  openSettingsDir: (kind: 'projects' | 'export' | 'data') => ipcRenderer.invoke('settings:open-dir', kind),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  copyDiagnostics: () => ipcRenderer.invoke('settings:diagnostics'),
  relaunch: () => ipcRenderer.invoke('settings:relaunch'),
  suspendShortcuts: (on: boolean) => ipcRenderer.invoke('shortcuts:suspend', on),
  onSettingsChanged: (fn: (state: unknown) => void) => on('settings:changed', fn),
  onSettingsTab: (fn: (tab: string) => void) => on('settings:tab', fn),
  onBarTogglePause: (fn: () => void) => on('bar:toggle-pause', fn),

  projectRecorded: (id: string | null) => ipcRenderer.invoke('project:recorded', id),
  quickExport: (projectId: string, name: string, kind: 'save' | 'copy', opts: unknown) => ipcRenderer.invoke('quick:export', projectId, name, kind, opts),
  quickCancel: () => ipcRenderer.send('quick:cancel'),
  quickEdit: () => ipcRenderer.invoke('quick:edit'),
  quickClose: (projectId: string, keep: boolean) => ipcRenderer.invoke('quick:close', projectId, keep),
  onQuickProgress: (fn: (p: unknown) => void) => on('quick:progress', fn),
  onQuickDone: (fn: (r: unknown) => void) => on('quick:done', fn),
  onQuickRun: (fn: (req: unknown) => void) => on('quick:run', fn),
  onQuickCancel: (fn: () => void) => on('quick:cancel', fn),
  onProjectDiscard: (fn: (id: string) => void) => on('project:discard', fn),
  quickReport: (kind: 'progress' | 'done', data: unknown) => ipcRenderer.send(`quick:${kind}`, data),
});
