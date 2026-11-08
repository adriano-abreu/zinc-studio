import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
  type Display,
} from 'electron';
import { spawn } from 'node:child_process';
import { encoderInUse, setHardwareEncoding, startNativeCapture, warmUpCapture, type NativeCapture } from './capture';
import { hideCursorWhileMoving, initCursorHiding, releaseCursor, stopCursorHiding } from './hidecursor';
import { DEFAULT_SETTINGS, saveSettings, settings, type Settings, type ShortcutId } from './settings';
import { capturedRect, focusWindow, hwndOf, windowRect, type Rect } from './window';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const isDev = !app.isPackaged;
const ZINC_950 = '#09090b';

let mainWindow: BrowserWindow | null = null;
let barWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
/** Set by "Sair": until then closing the main window only hides it, since it hosts the recorder. */
let quitting = false;

// ---------- paths ----------

const defaultProjectsDir = () => path.join(app.getPath('userData'), 'projects');
/** Where new projects are created (Settings → Recording). */
const projectsDir = () => settings().projectsDir ?? defaultProjectsDir();
/** Every folder that may hold projects: the current one first, then the ones used before. */
const projectRoots = () => [...new Set([projectsDir(), defaultProjectsDir(), ...settings().pastProjectDirs])];

/** A project's folder, wherever it was saved; new ids land in the current projects folder. */
function projectDir(id: string) {
  for (const root of projectRoots()) {
    const dir = path.join(root, id);
    if (existsSync(dir)) return dir;
  }
  return path.join(projectsDir(), id);
}

/** The bundled ffmpeg (scripts/fetch-ffmpeg.mjs), which has Windows Graphics Capture;
 *  in development ffmpeg-static is the fallback when it was not fetched yet. */
function ffmpegPath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'ffmpeg.exe');
  const vendored = path.join(app.getAppPath(), 'vendor', 'ffmpeg.exe');
  if (existsSync(vendored)) return vendored;
  return require('ffmpeg-static') as string;
}

function runFfmpeg(args: string[], onProgress?: (seconds: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), ['-hide_banner', '-y', ...args], { windowsHide: true });
    let log = '';
    proc.stderr.on('data', (d: Buffer) => {
      const s = d.toString();
      log = (log + s).slice(-8000);
      const m = s.match(/time=(\d+):(\d+):(\d+\.\d+)/);
      if (m && onProgress) onProgress(+m[1] * 3600 + +m[2] * 60 + +m[3]);
    });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(log) : reject(new Error(`ffmpeg saiu com código ${code}\n${log}`))));
  });
}

/** Duration and size of a media file, read from ffmpeg's banner. */
async function probe(file: string) {
  const log = await runFfmpeg(['-i', file, '-f', 'null', '-t', '0', '-']).catch((e: Error) => e.message);
  const d = log.match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
  const s = log.match(/Video: [^\n]*?(\d{2,5})x(\d{2,5})/);
  return {
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0,
    width: s ? +s[1] : 1920,
    height: s ? +s[2] : 1080,
  };
}

// ---------- windows ----------

function loadRenderer(win: BrowserWindow, hash = '') {
  const file = path.join(__dirname, '../renderer/index.html');
  win.loadFile(file, { hash });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    icon: path.join(__dirname, '../../build/icon.ico'),
    backgroundColor: ZINC_950,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: ZINC_950, symbolColor: '#a1a1aa', height: 40 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
    },
  });
  // The app opens on the floating toolbar; the window only shows for projects and
  // the editor (or for dev snapshots).
  if (isDev && process.env.ZINC_SNAPSHOT) mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    mainWindow?.hide();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    barWindow?.close();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  loadRenderer(mainWindow);
  if (isDev && process.env.ZINC_SNAPSHOT) devSnapshot(mainWindow, process.env.ZINC_SNAPSHOT);
}

/** Dev-only: optionally run a script in the page, then save a screenshot and quit. */
function devSnapshot(win: BrowserWindow, out: string) {
  app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => console.log(`[renderer] ${e.message}`)));
  win.webContents.on('console-message', (e) => console.log(`[renderer] ${e.message}`));
  win.webContents.once('did-finish-load', async () => {
    await new Promise((r) => setTimeout(r, 1500));
    if (process.env.ZINC_SNAPSHOT_JS) {
      await win.webContents.executeJavaScript(process.env.ZINC_SNAPSHOT_JS).catch((err) => console.error(err));
      await new Promise((r) => setTimeout(r, Number(process.env.ZINC_SNAPSHOT_WAIT ?? 2500)));
    }
    if (toolbarWindow) {
      const d = screen.getDisplayMatching(toolbarWindow.getBounds());
      console.log('TOOLBAR_PHYSICAL', JSON.stringify(screen.dipToScreenRect(toolbarWindow, toolbarWindow.getBounds())), d.scaleFactor, 'visible', toolbarWindow.isVisible());
    }
    if (process.env.ZINC_SNAPSHOT_HOLD) await new Promise((r) => setTimeout(r, Number(process.env.ZINC_SNAPSHOT_HOLD)));
    // ZINC_SNAPSHOT_TARGET picks another surface: "toolbar" or "overlay".
    const target =
      process.env.ZINC_SNAPSHOT_TARGET === 'toolbar' ? toolbarWindow
      : process.env.ZINC_SNAPSHOT_TARGET === 'overlay' ? overlayWindows[0]
      : win;
    const img = await (target ?? win).webContents.capturePage();
    await fs.writeFile(out, img.toPNG());
    app.quit();
  });
}

/** Frameless, transparent, always-on-top window that never shows up in recordings. */
function floatingWindow(bounds: Electron.Rectangle, hash: string, opts: { focusable?: boolean; resizable?: boolean } = {}) {
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: opts.resizable ?? false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: opts.focusable ?? true,
    hasShadow: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  // ZINC_NO_PROTECT (dev only) lets OS screenshots see these windows for UI checks.
  win.setContentProtection(!(isDev && process.env.ZINC_NO_PROTECT));
  win.once('ready-to-show', () => win.showInactive());
  loadRenderer(win, hash);
  return win;
}

// ---------- speaker notes and the recorded-area highlight (both left out of the video) ----------

let notesWindow: BrowserWindow | null = null;
let dimWindow: BrowserWindow | null = null;

function toggleNotes() {
  if (notesWindow) {
    notesWindow.close();
    return;
  }
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  notesWindow = floatingWindow(
    { width: 380, height: 300, x: d.workArea.x + d.workArea.width - 400, y: d.workArea.y + 20 },
    'notes',
    { resizable: true },
  );
  notesWindow.on('closed', () => (notesWindow = null));
}

/** Darken everything around the area being recorded, so it is clear what is in the shot. */
function showDim(display: Display, crop: Crop) {
  dimWindow?.close();
  dimWindow = floatingWindow(display.bounds, `dim:${crop.x}:${crop.y}:${crop.w}:${crop.h}`, { focusable: false });
  dimWindow.setIgnoreMouseEvents(true);
  dimWindow.on('closed', () => (dimWindow = null));
}

function showBar(display: Display) {
  const width = 400;
  const height = 56;
  barWindow = floatingWindow(
    {
      width,
      height,
      x: Math.round(display.workArea.x + (display.workArea.width - width) / 2),
      y: display.workArea.y + display.workArea.height - height - 24,
    },
    'bar',
  );
  barWindow.on('closed', () => (barWindow = null));
}

// ---------- capture toolbar, on-screen pickers, countdown ----------

let toolbarWindow: BrowserWindow | null = null;
let overlayWindows: BrowserWindow[] = [];

const TOOLBAR_WIDTH = 920;
const TOOLBAR_HEIGHT = 84;

function openToolbar() {
  if (toolbarWindow) {
    toolbarWindow.show();
    return;
  }
  mainWindow?.hide();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  toolbarWindow = floatingWindow(
    {
      width: TOOLBAR_WIDTH,
      height: TOOLBAR_HEIGHT,
      x: Math.round(d.workArea.x + (d.workArea.width - TOOLBAR_WIDTH) / 2),
      y: d.workArea.y + d.workArea.height - TOOLBAR_HEIGHT - 16,
    },
    'toolbar',
  );
  toolbarWindow.once('ready-to-show', () => toolbarWindow?.focus());
  toolbarWindow.on('closed', () => (toolbarWindow = null));
}

function closeOverlays() {
  overlayWindows.forEach((w) => !w.isDestroyed() && w.close());
  overlayWindows = [];
}

function closeToolbar(showMain: boolean) {
  closeOverlays();
  toolbarWindow?.close();
  toolbarWindow = null;
  if (showMain) {
    mainWindow?.show();
    mainWindow?.focus();
  }
}

function openPickers(mode: 'screen' | 'area') {
  closeOverlays();
  overlayWindows = screen.getAllDisplays().map((d) => {
    const w = floatingWindow(d.bounds, `overlay:${mode}:${d.id}`);
    // Keep the toolbar above the overlays so the user can switch mode or cancel.
    w.setAlwaysOnTop(true, 'pop-up-menu');
    return w;
  });
  toolbarWindow?.moveTop();
}

async function showCountdown(display: Display, seconds: number) {
  if (seconds <= 0) return;
  const size = 220;
  const win = floatingWindow(
    {
      width: size,
      height: size,
      x: Math.round(display.bounds.x + (display.bounds.width - size) / 2),
      y: Math.round(display.bounds.y + (display.bounds.height - size) / 2),
    },
    `countdown:${seconds}`,
    { focusable: false },
  );
  win.setIgnoreMouseEvents(true);
  await new Promise((r) => setTimeout(r, seconds * 1000 + 300));
  win.close();
}

type RecordRequest = {
  kind: 'screen' | 'window' | 'area';
  sourceId?: string;
  displayId?: string;
  crop?: { x: number; y: number; w: number; h: number };
  micId: string;
  cameraId: string;
  systemAudio: boolean;
  countdown: number;
  highlightArea: boolean;
  /** Max webcam height (Settings → Recording). */
  cameraHeight?: number;
};

/** Kept so "restart" can run the same recording again. */
let lastRequest: RecordRequest | null = null;
let restartPending = false;

async function beginRecording(req: RecordRequest) {
  lastRequest = req;
  const displays = screen.getAllDisplays();
  let display = displays.find((d) => String(d.id) === req.displayId) ?? screen.getPrimaryDisplay();
  let sourceId = req.sourceId;
  const hwnd = req.kind === 'window' && sourceId ? hwndOf(sourceId) : null;
  if (req.kind === 'window') {
    // Countdown, bar and system audio go to the monitor the window is on.
    const rect = hwnd ? windowRect(hwnd) : null;
    display = rect
      ? screen.getDisplayMatching(screen.screenToDipRect(null, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }))
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  }
  const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  const screenSourceId = (screens.find((s) => s.display_id === String(display.id)) ?? screens[0]).id;
  if (req.kind !== 'window') sourceId = screenSourceId;
  closeOverlays();
  toolbarWindow?.hide();
  if (hwnd) focusWindow(hwnd);
  if (req.kind === 'area' && req.crop && req.highlightArea) showDim(display, req.crop);
  await showCountdown(display, req.countdown);
  mainWindow?.webContents.send('record:start', {
    kind: req.kind,
    sourceId,
    screenSourceId,
    displayId: String(display.id),
    crop: req.crop ?? null,
    micId: req.micId,
    cameraId: req.cameraId ?? '',
    cameraHeight: req.cameraHeight ?? 1080,
    systemAudio: req.systemAudio,
    size: { width: display.bounds.width * display.scaleFactor, height: display.bounds.height * display.scaleFactor },
  });
}

// ---------- mouse tracking ----------

type CursorSample = { t: number; x: number; y: number };
type ClickSample = { t: number; x: number; y: number; button: number; up?: number };
type KeySample = { t: number; label: string; modifier: boolean };

const tracking = {
  active: false,
  startedAt: 0,
  display: null as Display | null,
  cursor: [] as CursorSample[],
  clicks: [] as ClickSample[],
  keys: [] as KeySample[],
  pauses: [] as [number, number][],
  pausedAt: null as number | null,
  timer: null as NodeJS.Timeout | null,
  /** Window recordings: the captured part of the window and the video size (physical px). */
  window: null as { hwnd: bigint; rect: (hwnd: bigint) => Rect | null; x: number; y: number; w: number; h: number } | null,
};

const elapsed = () => (Date.now() - tracking.startedAt) / 1000;

const KEY_LABELS: Record<string, string> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Backspace: '⌫', Enter: 'Enter',
  Space: 'Espaço', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn', Semicolon: ';', Equal: '=', Comma: ',',
  Minus: '-', Period: '.', Slash: '/', Backquote: '`', BracketLeft: '[', Backslash: '\\', BracketRight: ']', Quote: "'",
};
const MODIFIER_KEYS = /^(Ctrl|Alt|Shift|Meta)(Right)?$/;
let keyNames: Map<number, string> | null = null;

/** "Ctrl + Shift + P" for a uiohook key event; null for a lone modifier. */
function keyLabel(e: { keycode: number; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }) {
  keyNames ??= new Map(Object.entries(require('uiohook-napi').UiohookKey as Record<string, number>).map(([k, v]) => [v, k]));
  const name = keyNames.get(e.keycode);
  if (!name || MODIFIER_KEYS.test(name)) return null;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win'].filter(Boolean) as string[];
  const key = KEY_LABELS[name] ?? name.replace(/^Numpad/, 'Num ');
  return { label: [...mods, key].join(' + '), modifier: e.ctrlKey || e.altKey || e.metaKey };
}

let uiohook: any = null;
function getHook() {
  if (uiohook) return uiohook;
  try {
    uiohook = require('uiohook-napi').uIOhook;
    uiohook.on('mousedown', (e: { x: number; y: number; button: number }) => {
      if (!tracking.active || !tracking.display) return;
      // uiohook reports physical pixels; convert to DIP before normalising.
      const n = tracking.window ? toWindow(e) : normalise(screen.screenToDipPoint({ x: e.x, y: e.y }), tracking.display);
      tracking.clicks.push({ t: elapsed(), ...n, button: e.button });
    });
    // The release closes a press into a drag interval (the editor uses it to clean up
    // the system cursor Windows sometimes leaves in the image while moving a window).
    uiohook.on('mouseup', (e: { button: number }) => {
      if (!tracking.active) return;
      const press = tracking.clicks.findLast((c) => c.button === e.button && c.up === undefined);
      if (press) press.up = elapsed();
      if (e.button === 1) releaseCursor(); // in case a move never reports its end
    });
    uiohook.on('keydown', (e: Parameters<typeof keyLabel>[0]) => {
      if (!tracking.active) return;
      const k = keyLabel(e);
      if (k) tracking.keys.push({ t: elapsed(), ...k });
    });
    uiohook.start();
  } catch (err) {
    console.error('uiohook indisponível, cliques não serão rastreados', err);
    uiohook = null;
  }
  return uiohook;
}

function normalise(p: { x: number; y: number }, d: Display) {
  return {
    x: (p.x - d.bounds.x) / d.bounds.width,
    y: (p.y - d.bounds.y) / d.bounds.height,
  };
}

/**
 * A physical screen point in the recorded window's frame. The window may be moved while
 * recording; the capture keeps its first size, so only the origin follows the window.
 */
function toWindow(p: { x: number; y: number }) {
  const w = tracking.window!;
  return { x: (p.x - w.x) / w.w, y: (p.y - w.y) / w.h };
}

function startTracking(displayId: string, startedAt: number) {
  const display = screen.getAllDisplays().find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay();
  Object.assign(tracking, { active: true, startedAt, display, cursor: [], clicks: [], keys: [], pauses: [], pausedAt: null });
  getHook();
  tracking.timer = setInterval(() => {
    const p = screen.getCursorScreenPoint();
    const w = tracking.window;
    if (w) {
      const rect = w.rect(w.hwnd);
      if (rect) Object.assign(w, { x: rect.x, y: rect.y });
    }
    const n = w ? toWindow(screen.dipToScreenPoint(p)) : normalise(p, display);
    tracking.cursor.push({ t: (Date.now() - startedAt) / 1000, ...n });
  }, 1000 / 60);
}

function stopTracking() {
  tracking.active = false;
  stopCursorHiding();
  if (tracking.timer) clearInterval(tracking.timer);
  tracking.timer = null;
  if (tracking.pausedAt !== null) tracking.pauses.push([tracking.pausedAt, elapsed()]);
  tracking.pausedAt = null;
  const d = tracking.display ?? screen.getPrimaryDisplay();
  const w = tracking.window;
  tracking.window = null;
  return {
    cursor: tracking.cursor,
    clicks: tracking.clicks,
    keys: tracking.keys,
    pauses: tracking.pauses,
    display: w
      ? { width: Math.round(w.w / d.scaleFactor), height: Math.round(w.h / d.scaleFactor), scaleFactor: d.scaleFactor }
      : { width: d.bounds.width, height: d.bounds.height, scaleFactor: d.scaleFactor },
  };
}

// ---------- capture ----------

type Crop = { x: number; y: number; w: number; h: number };

let pendingCapture: { sourceId: string; systemAudio: boolean } | null = null;
let nativeCapture: { capture: NativeCapture; id: string; dir: string; dragsClean: boolean } | null = null;

/** The webcam track is recorded by MediaRecorder; a stream copy makes it seekable. */
async function saveWebcam(dir: string, webcam: ArrayBuffer | null) {
  if (!webcam) return;
  const raw = path.join(dir, 'webcam-raw.webm');
  await fs.writeFile(raw, Buffer.from(webcam));
  await runFfmpeg(['-i', raw, '-c', 'copy', path.join(dir, 'webcam.webm')]);
  await fs.rm(raw);
}

/** Thumbnail + project.json for a freshly recorded video. */
async function finishProject(id: string, videoFile: string, meta: Record<string, unknown>) {
  const dir = projectDir(id);
  let thumbnail: string | undefined;
  try {
    const thumb = path.join(dir, 'thumb.jpg');
    const crop = meta.crop as Crop | null;
    const vf = crop ? `crop=iw*${crop.w}:ih*${crop.h}:iw*${crop.x}:ih*${crop.y},scale=480:-2` : 'scale=480:-2';
    await runFfmpeg(['-ss', '0.5', '-i', path.join(dir, videoFile), '-frames:v', '1', '-vf', vf, '-q:v', '4', thumb]);
    thumbnail = `data:image/jpeg;base64,${(await fs.readFile(thumb)).toString('base64')}`;
  } catch {
    /* very short clip: no thumbnail */
  }
  const project = { id, createdAt: Date.now(), edits: null, thumbnail, videoFile, ...meta };
  await fs.writeFile(path.join(dir, 'project.json'), JSON.stringify(project));
  return project;
}

function setupDisplayMedia() {
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    const source = sources.find((s) => s.id === pendingCapture?.sourceId) ?? sources[0];
    callback(pendingCapture?.systemAudio ? { video: source, audio: 'loopback' } : { video: source });
  });
}

// ---------- IPC ----------

function registerIpc() {
  ipcMain.handle('sources:list', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 480, height: 270 },
      fetchWindowIcons: true,
    });
    const displays = screen.getAllDisplays();
    return sources
      .filter((s) => !s.name.startsWith('Zinc Studio'))
      .map((s) => {
        const display = displays.find((d) => String(d.id) === s.display_id);
        return {
          id: s.id,
          name: s.name,
          kind: s.id.startsWith('screen') ? 'screen' : 'window',
          displayId: s.display_id || String(screen.getPrimaryDisplay().id),
          thumbnail: s.thumbnail.toDataURL(),
          icon: s.appIcon?.toDataURL() ?? null,
          size: display
            ? { width: display.bounds.width * display.scaleFactor, height: display.bounds.height * display.scaleFactor }
            : null,
        };
      });
  });

  ipcMain.handle('capture:prepare', (_e, sourceId: string, systemAudio: boolean) => {
    pendingCapture = { sourceId, systemAudio };
  });

  ipcMain.handle('main:hide', () => mainWindow?.hide());

  ipcMain.handle('toolbar:open', () => openToolbar());
  // X on the toolbar tucks the app into the tray; "Projetos" swaps to the main window.
  ipcMain.handle('toolbar:close', () => closeToolbar(false));
  ipcMain.handle('projects:show', () => closeToolbar(true));
  // Popovers grow the toolbar window upwards, keeping its bottom edge in place.
  ipcMain.handle('toolbar:resize', (_e, height: number) => {
    if (!toolbarWindow) return;
    const b = toolbarWindow.getBounds();
    toolbarWindow.setBounds({ x: b.x, width: b.width, y: b.y + b.height - height, height });
  });
  ipcMain.handle('pick:start', (_e, mode: 'screen' | 'area') => openPickers(mode));
  ipcMain.handle('pick:cancel', () => {
    closeOverlays();
    toolbarWindow?.webContents.send('pick:cancelled');
    toolbarWindow?.focus();
  });
  ipcMain.handle('record:begin', (_e, req: RecordRequest) => beginRecording(req));
  ipcMain.handle('display:info', (_e, id: string) => {
    const displays = screen.getAllDisplays();
    const i = displays.findIndex((d) => String(d.id) === id);
    const d = displays[i] ?? screen.getPrimaryDisplay();
    return {
      index: i + 1,
      count: displays.length,
      width: d.bounds.width * d.scaleFactor,
      height: d.bounds.height * d.scaleFactor,
      primary: d.id === screen.getPrimaryDisplay().id,
    };
  });

  ipcMain.handle('recording:started', (_e, displayId: string, startedAt: number) => {
    startTracking(displayId, startedAt);
    if (settings().showRecordingBar) showBar(tracking.display!);
    applyShortcuts();
    updateTray();
  });

  // Bar asks to stop; main window owns the MediaRecorder.
  ipcMain.on('recording:request-stop', () => mainWindow?.webContents.send('recording:stop'));
  ipcMain.on('recording:request-cancel', () => mainWindow?.webContents.send('recording:cancel'));
  // Restart = discard what was recorded so far and run the same recording again.
  ipcMain.on('recording:request-restart', () => {
    restartPending = true;
    mainWindow?.webContents.send('recording:cancel');
  });
  // Paused stretches keep recording; they are logged and start out cut in the editor.
  ipcMain.on('recording:pause', (_e, paused: boolean) => setPaused(paused));

  ipcMain.handle('recording:finished', () => {
    const data = stopTracking();
    applyShortcuts();
    updateTray();
    barWindow?.close();
    dimWindow?.close();
    if (restartPending && lastRequest) {
      restartPending = false;
      const req = lastRequest;
      setTimeout(() => beginRecording({ ...req, countdown: Math.max(req.countdown, 3) }), 300);
    } else {
      restartPending = false;
      // With the mini player on, the main window stays hidden until "Editar".
      closeToolbar(!settings().showQuickExport);
    }
    return data;
  });

  ipcMain.handle('notes:toggle', () => toggleNotes());

  registerSettingsIpc();
  registerQuickIpc();

  ipcMain.handle('project:save', async (_e, webm: ArrayBuffer, meta: Record<string, unknown>, webcam: ArrayBuffer | null) => {
    const id = randomUUID();
    const dir = projectDir(id);
    await fs.mkdir(dir, { recursive: true });
    const raw = path.join(dir, 'raw.webm');
    await fs.writeFile(raw, Buffer.from(webm));
    // MediaRecorder output has no duration/cues; a stream copy fixes seeking.
    await runFfmpeg(['-i', raw, '-c', 'copy', path.join(dir, 'video.webm')]);
    await fs.rm(raw);
    await saveWebcam(dir, webcam);
    return finishProject(id, 'video.webm', meta);
  });

  ipcMain.handle('project:import', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showOpenDialog(win, {
      title: 'Criar projeto a partir de vídeo',
      properties: ['openFile'],
      filters: [{ name: 'Vídeos', extensions: ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const src = res.filePaths[0];
    const id = randomUUID();
    const dir = projectDir(id);
    await fs.mkdir(dir, { recursive: true });
    const ext = path.extname(src).toLowerCase();
    let file = ext === '.webm' ? 'video.webm' : 'video.mp4';
    try {
      if (ext === '.mp4' || ext === '.webm' || ext === '.m4v') await fs.copyFile(src, path.join(dir, file));
      else {
        // Other containers may hold codecs Chromium cannot play; normalize to H.264.
        file = 'video.mp4';
        await runFfmpeg(['-i', src, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', path.join(dir, file)]);
      }
      const info = await probe(path.join(dir, file));
      return await finishProject(id, file, {
        name: path.basename(src, ext),
        duration: info.duration,
        tracked: false,
        cursor: [],
        clicks: [],
        crop: null,
        display: { width: info.width, height: info.height, scaleFactor: 1 },
      });
    } catch (err) {
      await fs.rm(dir, { recursive: true, force: true });
      throw err;
    }
  });

  // ---- native capture (screen/area/window without the system cursor) ----
  ipcMain.handle('native:start', async (_e, displayId: string, crop: Crop | null, windowSourceId?: string) => {
    const displays = screen.getAllDisplays();
    const display = displays.find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay();
    const hwnd = windowSourceId ? hwndOf(windowSourceId) : null;
    const rect = hwnd ? windowRect(hwnd) : null;
    // Without the window's frame the pointer cannot be placed; Chromium capture takes over.
    if (windowSourceId && !rect) return null;
    const id = randomUUID();
    const dir = projectDir(id);
    await fs.mkdir(dir, { recursive: true });
    try {
      const capture = await startNativeCapture({
        ffmpeg: ffmpegPath(),
        display,
        order: displays.findIndex((d) => d.id === display.id),
        primary: display.id === screen.getPrimaryDisplay().id,
        crop,
        hwnd,
        out: path.join(dir, 'screen.mp4'),
        // Closing the recorded window ends the recording like the stop button.
        onEnd: () => mainWindow?.webContents.send('recording:stop'),
      });
      if (!capture) throw new Error('monitor não encontrado para a captura nativa');
      const part = hwnd && rect ? capturedRect(hwnd, capture.size ?? rect) : null;
      tracking.window = hwnd && part ? { hwnd, rect: part.rect, x: part.at.x, y: part.at.y, ...(capture.size ?? part.at) } : null;
      nativeCapture = { capture, id, dir, dragsClean: hideCursorWhileMoving() };
      return { startedAt: capture.startedAt };
    } catch (err) {
      console.error(err);
      await fs.rm(dir, { recursive: true, force: true });
      return null; // the renderer falls back to Chromium capture
    }
  });

  ipcMain.handle('native:stop', async () => {
    stopCursorHiding();
    await nativeCapture?.capture.stop();
  });

  ipcMain.handle('native:discard', async () => {
    stopCursorHiding();
    if (!nativeCapture) return;
    await nativeCapture.capture.stop();
    await fs.rm(nativeCapture.dir, { recursive: true, force: true });
    nativeCapture = null;
  });

  ipcMain.handle('native:save', async (_e, audio: ArrayBuffer | null, audioOffset: number, meta: Record<string, unknown>, webcam: ArrayBuffer | null) => {
    if (!nativeCapture) throw new Error('nenhuma captura nativa em andamento');
    const { id, dir, dragsClean } = nativeCapture;
    nativeCapture = null;
    await saveWebcam(dir, webcam);
    const screenFile = path.join(dir, 'screen.mp4');
    const video = path.join(dir, 'video.mp4');
    if (audio) {
      const audioFile = path.join(dir, 'audio.webm');
      await fs.writeFile(audioFile, Buffer.from(audio));
      // Audio started a moment after the first grabbed frame; shift it into place.
      await runFfmpeg([
        '-i', screenFile, '-itsoffset', audioOffset.toFixed(3), '-i', audioFile,
        '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', video,
      ]);
      await fs.rm(audioFile);
      await fs.rm(screenFile);
    } else {
      await fs.rename(screenFile, video);
    }
    return finishProject(id, 'video.mp4', { ...meta, dragsClean });
  });

  ipcMain.handle('project:list', async () => {
    await fs.mkdir(projectsDir(), { recursive: true });
    const list = [];
    const seen = new Set<string>();
    for (const root of projectRoots()) {
      const ids = await fs.readdir(root).catch(() => [] as string[]);
      for (const id of ids) {
        if (seen.has(id)) continue;
        try {
          const p = JSON.parse(await fs.readFile(path.join(root, id, 'project.json'), 'utf8'));
          seen.add(id);
          list.push({ id: p.id, name: p.name, createdAt: p.createdAt, duration: p.duration, thumbnail: p.thumbnail });
        } catch {
          /* incomplete project folder, or not a project at all */
        }
      }
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  });

  ipcMain.handle('project:load', async (_e, id: string) => {
    const dir = projectDir(id);
    const project = await hydrateWallpaper(JSON.parse(await fs.readFile(path.join(dir, 'project.json'), 'utf8')));
    const file = project.videoFile ?? 'video.webm';
    const video = await fs.readFile(path.join(dir, file));
    return {
      project,
      video: video.buffer.slice(video.byteOffset, video.byteOffset + video.byteLength),
      mime: file.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
    };
  });

  ipcMain.handle('project:update', async (_e, id: string, patch: Record<string, unknown>) => {
    const file = path.join(projectDir(id), 'project.json');
    const edits = patch.edits as { bgWallpaper?: string | null; customBackground?: string | null } | null | undefined;
    // The image behind a wallpaper is reloaded from the wallpaper itself, so it is not written out.
    if (edits?.bgWallpaper && edits.customBackground) patch = { ...patch, edits: { ...edits, customBackground: null } };
    const project = { ...JSON.parse(await fs.readFile(file, 'utf8')), ...patch };
    await fs.writeFile(file, JSON.stringify(project));
  });

  ipcMain.handle('project:delete', async (_e, id: string) => {
    // Recycle Bin rather than a hard delete, so a stray click can be undone.
    await shell.trashItem(projectDir(id));
  });

  ipcMain.handle('project:duplicate', async (_e, id: string) => {
    const copy = randomUUID();
    await fs.cp(projectDir(id), projectDir(copy), { recursive: true });
    const file = path.join(projectDir(copy), 'project.json');
    const p = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...p, id: copy, name: `${p.name} (cópia)`, createdAt: Date.now() }));
  });

  ipcMain.handle('project:folder', (_e, id: string) => shell.openPath(projectDir(id)));

  // Extra media a project uses (webcam, background music), read back by file name.
  ipcMain.handle('project:read-file', async (_e, id: string, name: string) => {
    const buf = await fs.readFile(path.join(projectDir(id), path.basename(name)));
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  ipcMain.handle('project:attach', async (e, id: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showOpenDialog(win, {
      title: 'Escolher música de fundo',
      properties: ['openFile'],
      filters: [{ name: 'Áudio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const src = res.filePaths[0];
    const file = `music-${randomUUID().slice(0, 8)}${path.extname(src).toLowerCase()}`;
    await fs.copyFile(src, path.join(projectDir(id), file));
    return { file, name: path.basename(src) };
  });

  const EXT = { mp4: 'mp4', hevc: 'mp4', gif: 'gif' } as const;
  ipcMain.handle('export:choose', async (e, suggested: string, format: keyof typeof EXT) => {
    const ext = EXT[format];
    if (isDev && process.env.ZINC_EXPORT_PATH) return `${process.env.ZINC_EXPORT_PATH}.${ext}`;
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showSaveDialog(win, {
      defaultPath: path.join(settings().exportDir ?? app.getPath('videos'), `${suggested}.${ext}`),
      filters: [ext === 'gif' ? { name: 'GIF', extensions: ['gif'] } : { name: 'MP4', extensions: ['mp4'] }],
    });
    return res.canceled ? null : res.filePath;
  });

  type EncodeOptions = {
    fps: number;
    duration: number;
    quality: 'studio' | 'social' | 'web';
    gifLoop: boolean;
    volume: number;
    noiseReduction: boolean;
    normalizeAudio: boolean;
    music: { file: string; volume: number; fade: boolean } | null;
    format: 'mp4' | 'hevc' | 'gif';
  };

  ipcMain.handle('export:encode', async (e, webm: ArrayBuffer, out: string, projectId: string, opts: EncodeOptions) => {
    const tmp = path.join(app.getPath('temp'), `zinc-export-${randomUUID()}.webm`);
    await fs.writeFile(tmp, Buffer.from(webm));
    const progress = (s: number) => e.sender.send('export:progress', Math.min(1, s / opts.duration));
    try {
      if (out.endsWith('.gif')) {
        const gif = { studio: { h: 720, fps: 24 }, social: { h: 540, fps: 20 }, web: { h: 360, fps: 12 } }[opts.quality];
        await runFfmpeg(
          ['-i', tmp, '-vf', `fps=${Math.min(opts.fps, gif.fps)},scale=-2:'min(${gif.h},ih)':flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`,
            '-loop', opts.gifLoop ? '0' : '-1', out],
          progress,
        );
        return out;
      }
      // Audio: the recording's own track (volume, noise reduction, leveling) plus optional music.
      const voice = [`volume=${opts.volume.toFixed(2)}`];
      if (opts.noiseReduction) voice.push('afftdn=nf=-25', 'highpass=f=80');
      // loudnorm upsamples to 192 kHz internally; bring it back to 48 kHz.
      if (opts.normalizeAudio) voice.push('loudnorm=I=-16:TP=-1.5:LRA=11', 'aresample=48000');
      const inputs = ['-i', tmp];
      let filter = `[0:a]${voice.join(',')}[voice]`;
      let audioOut = '[voice]';
      if (opts.music) {
        inputs.push('-stream_loop', '-1', '-i', path.join(projectDir(projectId), path.basename(opts.music.file)));
        const d = opts.duration;
        const music = [`atrim=0:${d.toFixed(3)}`, `volume=${opts.music.volume.toFixed(2)}`];
        if (opts.music.fade) music.push('afade=t=in:d=1', `afade=t=out:st=${Math.max(0, d - 2).toFixed(3)}:d=2`);
        filter += `;[1:a]${music.join(',')}[music];[voice][music]amix=inputs=2:duration=first:normalize=0[mix]`;
        audioOut = '[mix]';
      }
      const crf = { studio: 16, social: 20, web: 26 }[opts.quality];
      const video = opts.format === 'hevc'
        ? ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(crf + 4), '-tag:v', 'hvc1']
        : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf)];
      await runFfmpeg(
        [...inputs, '-filter_complex', filter, '-map', '0:v', '-map', audioOut, ...video, '-pix_fmt', 'yuv420p', '-r', String(opts.fps),
          '-c:a', 'aac', '-b:a', opts.quality === 'web' ? '128k' : '192k', '-movflags', '+faststart', out],
        progress,
      );
    } finally {
      await fs.rm(tmp, { force: true });
    }
    return out;
  });

  ipcMain.handle('image:save', async (e, suggested: string, dataUrl: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('pictures'), `${suggested}.png`),
      filters: [{ name: 'PNG', extensions: ['png'] }],
    });
    if (res.canceled || !res.filePath) return null;
    await fs.writeFile(res.filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
    return res.filePath;
  });

  ipcMain.handle('image:copy', (_e, dataUrl: string) => clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)));

  ipcMain.handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p));

  // The gallery shows the app's own library plus the wallpapers already on this machine
  // (Windows' built-in ones and any folders the user adds).
  ipcMain.handle('wallpapers:list', () => listWallpapers());
  ipcMain.handle('wallpapers:add-folder', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showOpenDialog(win, { title: 'Escolher pasta de wallpapers', properties: ['openDirectory'] });
    if (res.canceled || !res.filePaths[0]) return;
    const folders = await wallpaperFolders();
    if (!folders.includes(res.filePaths[0])) await saveWallpaperFolders([...folders, res.filePaths[0]]);
  });
  ipcMain.handle('wallpapers:remove-folder', async (_e, dir: string) => {
    await saveWallpaperFolders((await wallpaperFolders()).filter((f) => f !== dir));
  });
  ipcMain.handle('wallpapers:load', (_e, file: string) => {
    if (!file.startsWith(LIBRARY) && !knownWallpapers.has(file)) throw new Error('unknown wallpaper');
    return wallpaperImage(file);
  });
}

// ---------- wallpapers ----------

/** `dir` is null for the bundled library and for the system's own wallpapers. */
type WallpaperGroup = {
  id: string;
  name: string;
  dir: string | null;
  kind: 'library' | 'system' | 'folder';
  items: { file: string; name: string; thumb: string }[];
};

const WALLPAPER_EXT = /\.(jpe?g|png|webp|bmp)$/i;
const knownWallpapers = new Set<string>();
const thumbCache = new Map<string, string>();
const foldersFile = () => path.join(app.getPath('userData'), 'wallpaper-folders.json');

/** The wallpapers the app ships with (assets/wallpapers). They live outside the asar so the
 *  images can be read as plain files; extraResources copies them to resources/wallpapers. */
const LIBRARY = 'library:';
const libraryRoot = () => (app.isPackaged ? path.join(process.resourcesPath, 'wallpapers') : path.join(app.getAppPath(), 'assets', 'wallpapers'));

/** "library:Raycast/blossom.jpg" → the file on disk, or null when the id escapes the library. */
function libraryFile(id: string) {
  const root = libraryRoot();
  const file = path.resolve(root, ...id.slice(LIBRARY.length).split('/'));
  return file.startsWith(root + path.sep) ? file : null;
}

/** The background image a wallpaper reference points at, as a data URL the canvas can draw. */
function wallpaperImage(file: string) {
  const src = file.startsWith(LIBRARY) ? libraryFile(file) : file;
  if (!src || !existsSync(src)) throw new Error('wallpaper não encontrado');
  let img = nativeImage.createFromPath(src);
  if (img.isEmpty()) throw new Error('wallpaper ilegível');
  if (img.getSize().width > 3840) img = img.resize({ width: 3840, quality: 'best' });
  return `data:image/jpeg;base64,${img.toJPEG(92).toString('base64')}`;
}

/** The bundled library, one group per category, using the thumbnails next to the originals. */
async function libraryGroups(): Promise<WallpaperGroup[]> {
  const root = libraryRoot();
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const groups: WallpaperGroup[] = [];
  for (const entry of entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name))) {
    const names = (await fs.readdir(path.join(root, entry.name)).catch(() => [])).filter((n) => WALLPAPER_EXT.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) continue;
    groups.push({
      id: `${LIBRARY}${entry.name}`,
      name: entry.name,
      dir: null,
      kind: 'library',
      items: await Promise.all(
        names.map(async (name) => {
          const ref = `${LIBRARY}${entry.name}/${name}`;
          const thumbFile = path.join(root, '.thumbs', entry.name, name.replace(/\.\w+$/, '.jpg'));
          return { file: ref, name: path.parse(name).name, thumb: await thumb(thumbFile, path.join(root, entry.name, name)) };
        }),
      ),
    });
  }
  return groups;
}

/** Wallpaper images are resolved on load instead of being stored in the project, so project.json
 *  stays a few kilobytes even with a 5K wallpaper picked. */
async function hydrateWallpaper<T extends { edits?: { background?: string; bgWallpaper?: string | null; customBackground?: string | null } | null }>(project: T): Promise<T> {
  const edits = project.edits;
  if (edits?.background !== 'custom' || !edits.bgWallpaper || edits.customBackground) return project;
  try {
    return { ...project, edits: { ...edits, customBackground: wallpaperImage(edits.bgWallpaper) } } as T;
  } catch {
    // The wallpaper was moved or deleted: keep the project, fall back to a plain background.
    return { ...project, edits: { ...edits, background: 'zinc', customBackground: null } } as T;
  }
}

async function wallpaperFolders(): Promise<string[]> {
  try {
    return JSON.parse(await fs.readFile(foldersFile(), 'utf8'));
  } catch {
    return [];
  }
}

const saveWallpaperFolders = (folders: string[]) => fs.writeFile(foldersFile(), JSON.stringify(folders));

async function scanImages(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((d) => d.isFile() && WALLPAPER_EXT.test(d.name))
    .map((d) => path.join(d.parentPath, d.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

async function thumbnail(file: string) {
  let thumb = thumbCache.get(file);
  if (!thumb) {
    const img = await nativeImage.createThumbnailFromPath(file, { width: 240, height: 160 }).catch(() => nativeImage.createFromPath(file).resize({ width: 240 }));
    thumb = img.toDataURL();
    thumbCache.set(file, thumb);
  }
  return thumb;
}

/** The gallery's swatch for a wallpaper: a thumbnail built at extraction time, or one scaled on
 *  the fly for folders the user added (those have no `.thumbs` next to them). */
async function thumb(thumbFile: string, source: string) {
  const cached = thumbCache.get(thumbFile);
  if (cached) return cached;
  const prepared = await fs.readFile(thumbFile).catch(() => null);
  const data = prepared
    ? `data:image/jpeg;base64,${prepared.toString('base64')}`
    : await nativeImage.createFromPath(source).resize({ width: 320 }).toDataURL();
  thumbCache.set(thumbFile, data);
  return data;
}

async function listWallpapers(): Promise<WallpaperGroup[]> {
  const web = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Web');
  const sources: { id: string; name: string; dir: string | null; kind: WallpaperGroup['kind']; files: string[] }[] = [
    { id: 'system', name: 'Windows', dir: null, kind: 'system', files: [...(await scanImages(path.join(web, 'Wallpaper'))), ...(await scanImages(path.join(web, 'Screen')))] },
  ];
  for (const dir of await wallpaperFolders()) sources.push({ id: `folder:${dir}`, name: path.basename(dir) || dir, dir, kind: 'folder', files: await scanImages(dir) });
  const scanned = await Promise.all(
    sources.map(async (s) => ({
      id: s.id,
      name: s.name,
      dir: s.dir,
      kind: s.kind,
      items: await Promise.all(
        s.files.map(async (file) => {
          knownWallpapers.add(file);
          return { file, name: path.parse(file).name, thumb: await thumbnail(file) };
        }),
      ),
    })),
  );
  // The bundled library comes first: it is the reason most people open this tab.
  return [...(await libraryGroups()), ...scanned.filter((g) => g.items.length)];
}

// ---------- mini player with quick export, shown after a recording ----------

let quickWindow: BrowserWindow | null = null;

function openQuickExport(projectId: string) {
  quickWindow?.close();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const width = 384;
  const height = 216;
  quickWindow = floatingWindow(
    { width, height, x: d.workArea.x + 20, y: d.workArea.y + d.workArea.height - height - 20 },
    `quick:${projectId}`,
  );
  quickWindow.on('closed', () => (quickWindow = null));
}

/** Puts a file on the clipboard the way Explorer does, so chats and e-mail paste it as an attachment. */
function copyFileToClipboard(file: string) {
  if (process.platform !== 'win32') {
    clipboard.writeText(file);
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Set-Clipboard -LiteralPath '${file.replace(/'/g, "''")}'`], { windowsHide: true });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Set-Clipboard saiu com código ${code}`))));
  });
}

const QUICK_EXT = { mp4: 'mp4', hevc: 'mp4', gif: 'gif' } as const;
let quickCopy: string | null = null;

function registerQuickIpc() {
  // The recorder (main window) has saved the project: show the mini player, or the editor.
  ipcMain.handle('project:recorded', (_e, id: string | null) => {
    if (!settings().showQuickExport) return;
    if (id) openQuickExport(id);
  });

  // The export itself runs in the editor, which is already loaded (hidden) in the main window.
  ipcMain.handle('quick:export', async (_e, projectId: string, name: string, kind: 'save' | 'copy', opts: { format: keyof typeof QUICK_EXT }) => {
    const ext = QUICK_EXT[opts.format] ?? 'mp4';
    const safe = name.replace(/[\\/:*?"<>|]/g, '-') || 'Zinc Studio';
    let out: string;
    if (kind === 'copy') {
      const dir = path.join(app.getPath('temp'), 'Zinc Studio', randomUUID());
      await fs.mkdir(dir, { recursive: true });
      out = path.join(dir, `${safe}.${ext}`);
      quickCopy = out;
    } else {
      const res = await dialog.showSaveDialog(quickWindow ?? mainWindow!, {
        defaultPath: path.join(settings().exportDir ?? app.getPath('videos'), `${safe}.${ext}`),
        filters: [ext === 'gif' ? { name: 'GIF', extensions: ['gif'] } : { name: 'MP4', extensions: ['mp4'] }],
      });
      if (res.canceled || !res.filePath) return null;
      out = res.filePath;
      quickCopy = null;
    }
    mainWindow?.webContents.send('quick:run', { projectId, out, opts });
    return out;
  });
  ipcMain.on('quick:cancel', () => mainWindow?.webContents.send('quick:cancel'));
  ipcMain.on('quick:progress', (_e, p: unknown) => quickWindow?.webContents.send('quick:progress', p));
  ipcMain.on('quick:done', async (_e, r: { out: string | null; error?: string }) => {
    let result: { out: string | null; error?: string; copied?: boolean } = r;
    if (r.out && quickCopy === r.out) {
      result = await copyFileToClipboard(r.out).then(
        () => ({ ...r, copied: true }),
        (err: Error) => ({ ...r, error: `Exportado, mas não deu para copiar: ${err.message}` }),
      );
    }
    quickWindow?.webContents.send('quick:done', result);
  });

  ipcMain.handle('quick:edit', () => {
    quickWindow?.close();
    mainWindow?.show();
    mainWindow?.focus();
  });

  ipcMain.handle('quick:close', async (_e, projectId: string, keep: boolean) => {
    quickWindow?.close();
    // The editor unmounts first, so its debounced save cannot write into the trashed folder.
    if (!keep) mainWindow?.webContents.send('project:discard', projectId);
  });
}

// ---------- settings window, global shortcuts ----------

let settingsWindow: BrowserWindow | null = null;

function openSettings(tab = 'general') {
  if (settingsWindow) {
    settingsWindow.webContents.send('settings:tab', tab);
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 780,
    height: 620,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    title: 'Configurações',
    icon: path.join(__dirname, '../../build/icon.ico'),
    backgroundColor: ZINC_950,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: ZINC_950, symbolColor: '#a1a1aa', height: 40 },
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  settingsWindow.once('ready-to-show', () => settingsWindow?.show());
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    if (shortcutsSuspended) {
      shortcutsSuspended = false;
      applyShortcuts();
    }
  });
  settingsWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  loadRenderer(settingsWindow, `settings:${tab}`);
}

/** Set while the settings window records a new shortcut, so the old one does not fire. */
let shortcutsSuspended = false;

function setPaused(paused: boolean) {
  if (!tracking.active) return;
  if (paused && tracking.pausedAt === null) tracking.pausedAt = elapsed();
  else if (!paused && tracking.pausedAt !== null) {
    tracking.pauses.push([tracking.pausedAt, elapsed()]);
    tracking.pausedAt = null;
  }
  updateTray();
}

/** The bar keeps its own clock, so it pauses itself when it is up. */
function togglePause() {
  if (!tracking.active) return;
  if (barWindow) barWindow.webContents.send('bar:toggle-pause');
  else setPaused(tracking.pausedAt === null);
}

const SHORTCUT_ACTIONS: Record<ShortcutId, () => void> = {
  toolbar: () => openToolbar(),
  stop: () => mainWindow?.webContents.send('recording:stop'),
  pause: () => togglePause(),
  cancel: () => mainWindow?.webContents.send('recording:cancel'),
};

/** Global shortcuts: "new recording" while idle, the recording controls only while recording,
 *  so they never steal those keys from other apps the rest of the time. */
function applyShortcuts() {
  globalShortcut.unregisterAll();
  if (shortcutsSuspended) return;
  const ids: ShortcutId[] = tracking.active ? ['stop', 'pause', 'cancel'] : ['toolbar'];
  for (const id of ids) {
    const acc = settings().shortcuts[id];
    if (!acc) continue;
    try {
      if (!globalShortcut.register(acc, SHORTCUT_ACTIONS[id])) console.warn(`atalho ${acc} já está em uso`);
    } catch (err) {
      console.warn(`atalho inválido: ${acc}`, err);
    }
  }
}

/** Whether a shortcut can be registered: free, ours already, or taken by another program. */
function shortcutStatus(acc: string): 'ok' | 'taken' | 'invalid' {
  if (!acc || globalShortcut.isRegistered(acc)) return 'ok';
  try {
    if (!globalShortcut.register(acc, () => {})) return 'taken';
    globalShortcut.unregister(acc);
    return 'ok';
  } catch {
    return 'invalid';
  }
}

function applyLoginItem() {
  // A dev run would register the bare electron.exe, which opens Electron's default app.
  if (isDev) return;
  app.setLoginItemSettings({ openAtLogin: settings().launchAtLogin, args: ['--login'] });
}

function settingsState() {
  const s = settings();
  return {
    settings: s,
    defaults: { projectsDir: defaultProjectsDir(), exportDir: app.getPath('videos') },
    version: app.getVersion(),
    isDev,
    /** GPU acceleration only changes on the next launch. */
    restartNeeded: s.gpuAcceleration !== app.isHardwareAccelerationEnabled(),
    shortcutStatus: Object.fromEntries(Object.entries(s.shortcuts).map(([id, acc]) => [id, shortcutStatus(acc)])),
  };
}

function broadcastSettings() {
  const state = settingsState();
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('settings:changed', state);
  return state;
}

/** Change the projects folder, keeping the old one listed so its projects do not vanish. */
function setProjectsDir(dir: string | null) {
  const old = projectsDir();
  const next = dir && path.resolve(dir) !== path.resolve(defaultProjectsDir()) ? dir : null;
  const target = next ?? defaultProjectsDir();
  saveSettings({
    projectsDir: next,
    pastProjectDirs: [...new Set([...settings().pastProjectDirs, old])].filter((d) => d !== target && d !== defaultProjectsDir()),
  });
}

async function diagnostics() {
  const gpu = app.getGPUFeatureStatus();
  const displays = screen.getAllDisplays().map((d, i) => {
    const w = Math.round(d.bounds.width * d.scaleFactor);
    const h = Math.round(d.bounds.height * d.scaleFactor);
    return `  ${i + 1}. ${w}×${h} a ${Math.round(d.scaleFactor * 100)}%${d.id === screen.getPrimaryDisplay().id ? ' (principal)' : ''}`;
  });
  const ffmpeg = ffmpegPath();
  const encoder = await encoderInUse(ffmpeg).catch((e: Error) => `erro: ${e.message}`);
  return [
    `Zinc Studio ${app.getVersion()}${isDev ? ' (desenvolvimento)' : ''}`,
    `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
    `Sistema: ${os.version()} ${os.release()} (${os.arch()})`,
    `CPU: ${os.cpus()[0]?.model.trim() ?? '?'} × ${os.cpus().length}`,
    `Memória: ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB`,
    `Aceleração da interface: ${app.isHardwareAccelerationEnabled() ? 'ligada' : 'desligada'}`,
    `GPU: composição ${gpu.gpu_compositing}, decodificação ${gpu.video_decode}, codificação ${gpu.video_encode}`,
    `Encoder da gravação: ${encoder}${settings().hardwareEncoding ? '' : ' (hardware desligado nas configurações)'}`,
    `ffmpeg: ${ffmpeg}${existsSync(ffmpeg) ? '' : ' (não encontrado)'}`,
    `Telas:`,
    ...displays,
  ].join('\n');
}

function registerSettingsIpc() {
  ipcMain.handle('settings:open', (_e, tab?: string) => openSettings(tab));
  ipcMain.handle('settings:get', () => settingsState());

  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => {
    const { projectsDir: _p, pastProjectDirs: _past, ...rest } = patch;
    const next = saveSettings(rest);
    if ('launchAtLogin' in rest) applyLoginItem();
    if ('hardwareEncoding' in rest) setHardwareEncoding(next.hardwareEncoding);
    if ('shortcuts' in rest) applyShortcuts();
    return broadcastSettings();
  });

  ipcMain.handle('settings:choose-dir', async (e, kind: 'projects' | 'export') => {
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showOpenDialog(win, {
      title: kind === 'projects' ? 'Salvar novos projetos em' : 'Exportar vídeos para',
      defaultPath: kind === 'projects' ? projectsDir() : (settings().exportDir ?? app.getPath('videos')),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return settingsState();
    if (kind === 'projects') setProjectsDir(res.filePaths[0]);
    else saveSettings({ exportDir: res.filePaths[0] });
    return broadcastSettings();
  });

  ipcMain.handle('settings:default-dir', (_e, kind: 'projects' | 'export') => {
    if (kind === 'projects') setProjectsDir(null);
    else saveSettings({ exportDir: null });
    return broadcastSettings();
  });

  ipcMain.handle('settings:open-dir', async (_e, kind: 'projects' | 'export' | 'data') => {
    const dir = kind === 'projects' ? projectsDir() : kind === 'export' ? (settings().exportDir ?? app.getPath('videos')) : app.getPath('userData');
    await fs.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });

  ipcMain.handle('settings:reset', () => {
    setProjectsDir(null);
    saveSettings({ ...DEFAULT_SETTINGS, pastProjectDirs: settings().pastProjectDirs });
    applyLoginItem();
    setHardwareEncoding(settings().hardwareEncoding);
    applyShortcuts();
    return broadcastSettings();
  });

  ipcMain.handle('settings:diagnostics', async () => {
    const text = await diagnostics();
    clipboard.writeText(text);
    return text;
  });

  ipcMain.handle('settings:relaunch', () => {
    quitting = true;
    app.relaunch();
    app.quit();
  });

  ipcMain.handle('shortcuts:suspend', (_e, on: boolean) => {
    shortcutsSuspended = on;
    applyShortcuts();
    return on ? null : settingsState().shortcutStatus;
  });
}

// ---------- lifecycle ----------

function createTray() {
  tray = new Tray(path.join(__dirname, '../../build/icon.ico'));
  updateTray();
  // While recording (possibly without the control bar), a click on the tray icon stops it.
  tray.on('click', () => (tracking.active ? mainWindow?.webContents.send('recording:stop') : openToolbar()));
}

/** The tray menu follows the recording state, so it can stand in for the control bar. */
function updateTray() {
  if (!tray) return;
  const quit: Electron.MenuItemConstructorOptions = {
    label: 'Sair',
    click: () => {
      quitting = true;
      app.quit();
    },
  };
  const items: Electron.MenuItemConstructorOptions[] = tracking.active
    ? [
        { label: 'Parar gravação', click: () => mainWindow?.webContents.send('recording:stop') },
        { label: tracking.pausedAt === null ? 'Pausar' : 'Retomar', click: togglePause },
        { label: 'Descartar gravação', click: () => mainWindow?.webContents.send('recording:cancel') },
        { type: 'separator' },
        quit,
      ]
    : [
        { label: 'Nova gravação', click: () => openToolbar() },
        { label: 'Projetos', click: () => closeToolbar(true) },
        { label: 'Configurações…', click: () => openSettings() },
        { type: 'separator' },
        quit,
      ];
  tray.setToolTip(tracking.active ? 'Zinc Studio: gravando (clique para parar)' : 'Zinc Studio');
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

/** Started by Windows at login (Settings → General): stay in the tray until called. */
const launchedAtLogin = process.argv.includes('--login');

function showOnLaunch() {
  if (settings().openOnLaunch === 'projects') closeToolbar(true);
  else openToolbar();
}

// Must happen before "ready"; takes effect on the next launch when changed in Settings.
if (!settings().gpuAcceleration) app.disableHardwareAcceleration();
setHardwareEncoding(settings().hardwareEncoding);

// Dev runs skip the lock so they can start next to an installed copy.
if (!isDev && !app.requestSingleInstanceLock()) app.quit();
else {
  // Launching again while running brings the app back.
  app.on('second-instance', () => showOnLaunch());

  app.whenReady().then(() => {
    setupDisplayMedia();
    initCursorHiding(path.join(app.getPath('userData'), 'cursor-hidden'));
    registerIpc();
    createMainWindow();
    createTray();
    applyShortcuts();
    if (isDev && process.env.ZINC_SETTINGS) openSettings(process.env.ZINC_SETTINGS);
    else if (!(isDev && process.env.ZINC_SNAPSHOT) && !launchedAtLogin) showOnLaunch();
    warmUpCapture(ffmpegPath()).catch((err) => console.error('warm-up da captura falhou', err));
  });
}

// The app lives in the tray, so closing windows never quits it on its own.
app.on('window-all-closed', () => {});

app.on('before-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
  stopCursorHiding();
  try {
    uiohook?.stop();
  } catch {
    /* already stopped */
  }
});

if (isDev) process.on('unhandledRejection', (r) => console.error(r));
