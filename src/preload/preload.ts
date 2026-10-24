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
  onStop: (fn: () => void) => on('recording:stop', fn),
  onCancel: (fn: () => void) => on('recording:cancel', fn),

  nativeStart: (displayId: string, crop: unknown) => ipcRenderer.invoke('native:start', displayId, crop),
  nativeStop: () => ipcRenderer.invoke('native:stop'),
  nativeDiscard: () => ipcRenderer.invoke('native:discard'),
  nativeSave: (audio: ArrayBuffer | null, audioOffset: number, meta: unknown) =>
    ipcRenderer.invoke('native:save', audio, audioOffset, meta),

  saveProject: (webm: ArrayBuffer, meta: unknown) => ipcRenderer.invoke('project:save', webm, meta),
  listProjects: () => ipcRenderer.invoke('project:list'),
  loadProject: (id: string) => ipcRenderer.invoke('project:load', id),
  updateProject: (id: string, patch: unknown) => ipcRenderer.invoke('project:update', id, patch),
  deleteProject: (id: string) => ipcRenderer.invoke('project:delete', id),

  chooseExport: (name: string, format: 'mp4' | 'gif') => ipcRenderer.invoke('export:choose', name, format),
  encodeExport: (webm: ArrayBuffer, out: string, opts: unknown) => ipcRenderer.invoke('export:encode', webm, out, opts),
  onExportProgress: (fn: (p: number) => void) => on('export:progress', fn),
  reveal: (p: string) => ipcRenderer.invoke('shell:reveal', p),
});
