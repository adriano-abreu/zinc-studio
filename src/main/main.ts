import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  Tray,
  type Display,
} from 'electron';
import { spawn } from 'node:child_process';
import { startNativeCapture, warmUpCapture, type NativeCapture } from './capture';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const isDev = !app.isPackaged;
const ZINC_950 = '#09090b';

let mainWindow: BrowserWindow | null = null;
let barWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
/** Set by "Sair": until then closing the main window only hides it, since it hosts the recorder. */
let quitting = false;

// ---------- paths ----------

const projectsDir = () => path.join(app.getPath('userData'), 'projects');
const projectDir = (id: string) => path.join(projectsDir(), id);

function ffmpegPath(): string {
  // ffmpeg-static is unpacked from the asar in the installed build.
  const p: string = require('ffmpeg-static');
  return p.replace('app.asar', 'app.asar.unpacked');
}

function runFfmpeg(args: string[], onProgress?: (seconds: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), ['-hide_banner', '-y', ...args], { windowsHide: true });
    let log = '';
    proc.stderr.on('data', (d: Buffer) => {
      const s = d.toString();
      log = (log + s).slice(-4000);
      const m = s.match(/time=(\d+):(\d+):(\d+\.\d+)/);
      if (m && onProgress) onProgress(+m[1] * 3600 + +m[2] * 60 + +m[3]);
    });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg saiu com código ${code}\n${log}`))));
  });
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
function floatingWindow(bounds: Electron.Rectangle, hash: string, opts: { focusable?: boolean } = {}) {
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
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

function showBar(display: Display) {
  const width = 260;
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

const TOOLBAR_WIDTH = 760;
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
  systemAudio: boolean;
  countdown: number;
};

async function beginRecording(req: RecordRequest) {
  const displays = screen.getAllDisplays();
  let display = displays.find((d) => String(d.id) === req.displayId) ?? screen.getPrimaryDisplay();
  let sourceId = req.sourceId;
  if (req.kind !== 'window') {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    sourceId = (sources.find((s) => s.display_id === String(display.id)) ?? sources[0]).id;
  } else {
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  }
  closeOverlays();
  toolbarWindow?.hide();
  await showCountdown(display, req.countdown);
  mainWindow?.webContents.send('record:start', {
    kind: req.kind,
    sourceId,
    displayId: String(display.id),
    crop: req.crop ?? null,
    micId: req.micId,
    systemAudio: req.systemAudio,
    size: { width: display.bounds.width * display.scaleFactor, height: display.bounds.height * display.scaleFactor },
  });
}

// ---------- mouse tracking ----------

type CursorSample = { t: number; x: number; y: number };
type ClickSample = { t: number; x: number; y: number; button: number };

const tracking = {
  active: false,
  startedAt: 0,
  display: null as Display | null,
  cursor: [] as CursorSample[],
  clicks: [] as ClickSample[],
  timer: null as NodeJS.Timeout | null,
};

let uiohook: any = null;
function getHook() {
  if (uiohook) return uiohook;
  try {
    uiohook = require('uiohook-napi').uIOhook;
    uiohook.on('mousedown', (e: { x: number; y: number; button: number }) => {
      if (!tracking.active || !tracking.display) return;
      // uiohook reports physical pixels; convert to DIP before normalising.
      const dip = screen.screenToDipPoint({ x: e.x, y: e.y });
      const n = normalise(dip, tracking.display);
      tracking.clicks.push({ t: (Date.now() - tracking.startedAt) / 1000, ...n, button: e.button });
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

function startTracking(displayId: string, startedAt: number) {
  const display = screen.getAllDisplays().find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay();
  Object.assign(tracking, { active: true, startedAt, display, cursor: [], clicks: [] });
  getHook();
  tracking.timer = setInterval(() => {
    const p = screen.getCursorScreenPoint();
    tracking.cursor.push({ t: (Date.now() - startedAt) / 1000, ...normalise(p, display) });
  }, 1000 / 60);
}

function stopTracking() {
  tracking.active = false;
  if (tracking.timer) clearInterval(tracking.timer);
  tracking.timer = null;
  const d = tracking.display ?? screen.getPrimaryDisplay();
  return {
    cursor: tracking.cursor,
    clicks: tracking.clicks,
    display: { width: d.bounds.width, height: d.bounds.height, scaleFactor: d.scaleFactor },
  };
}

// ---------- capture ----------

type Crop = { x: number; y: number; w: number; h: number };

let pendingCapture: { sourceId: string; systemAudio: boolean } | null = null;
let nativeCapture: { capture: NativeCapture; id: string; dir: string } | null = null;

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
    showBar(tracking.display!);
  });

  // Bar asks to stop; main window owns the MediaRecorder.
  ipcMain.on('recording:request-stop', () => mainWindow?.webContents.send('recording:stop'));
  ipcMain.on('recording:request-cancel', () => mainWindow?.webContents.send('recording:cancel'));

  ipcMain.handle('recording:finished', () => {
    const data = stopTracking();
    barWindow?.close();
    closeToolbar(true);
    return data;
  });

  ipcMain.handle('project:save', async (_e, webm: ArrayBuffer, meta: Record<string, unknown>) => {
    const id = randomUUID();
    const dir = projectDir(id);
    await fs.mkdir(dir, { recursive: true });
    const raw = path.join(dir, 'raw.webm');
    await fs.writeFile(raw, Buffer.from(webm));
    // MediaRecorder output has no duration/cues; a stream copy fixes seeking.
    await runFfmpeg(['-i', raw, '-c', 'copy', path.join(dir, 'video.webm')]);
    await fs.rm(raw);
    return finishProject(id, 'video.webm', meta);
  });

  // ---- native capture (screen/area without the system cursor) ----
  ipcMain.handle('native:start', async (_e, displayId: string, crop: Crop | null) => {
    const display = screen.getAllDisplays().find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay();
    const id = randomUUID();
    const dir = projectDir(id);
    await fs.mkdir(dir, { recursive: true });
    try {
      const capture = await startNativeCapture({
        ffmpeg: ffmpegPath(),
        display,
        primary: display.id === screen.getPrimaryDisplay().id,
        crop,
        out: path.join(dir, 'screen.mp4'),
      });
      if (!capture) throw new Error('monitor não encontrado no Desktop Duplication');
      nativeCapture = { capture, id, dir };
      return { startedAt: capture.startedAt };
    } catch (err) {
      console.error(err);
      await fs.rm(dir, { recursive: true, force: true });
      return null; // the renderer falls back to Chromium capture
    }
  });

  ipcMain.handle('native:stop', async () => {
    await nativeCapture?.capture.stop();
  });

  ipcMain.handle('native:discard', async () => {
    if (!nativeCapture) return;
    await nativeCapture.capture.stop();
    await fs.rm(nativeCapture.dir, { recursive: true, force: true });
    nativeCapture = null;
  });

  ipcMain.handle('native:save', async (_e, audio: ArrayBuffer | null, audioOffset: number, meta: Record<string, unknown>) => {
    if (!nativeCapture) throw new Error('nenhuma captura nativa em andamento');
    const { id, dir } = nativeCapture;
    nativeCapture = null;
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
    return finishProject(id, 'video.mp4', meta);
  });

  ipcMain.handle('project:list', async () => {
    await fs.mkdir(projectsDir(), { recursive: true });
    const ids = await fs.readdir(projectsDir());
    const list = [];
    for (const id of ids) {
      try {
        const p = JSON.parse(await fs.readFile(path.join(projectDir(id), 'project.json'), 'utf8'));
        list.push({ id: p.id, name: p.name, createdAt: p.createdAt, duration: p.duration, thumbnail: p.thumbnail });
      } catch {
        /* incomplete project folder */
      }
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  });

  ipcMain.handle('project:load', async (_e, id: string) => {
    const dir = projectDir(id);
    const project = JSON.parse(await fs.readFile(path.join(dir, 'project.json'), 'utf8'));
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
    const project = { ...JSON.parse(await fs.readFile(file, 'utf8')), ...patch };
    await fs.writeFile(file, JSON.stringify(project));
  });

  ipcMain.handle('project:delete', async (_e, id: string) => {
    // Recycle Bin rather than a hard delete, so a stray click can be undone.
    await shell.trashItem(projectDir(id));
  });

  ipcMain.handle('export:choose', async (e, suggested: string, format: 'mp4' | 'gif') => {
    if (isDev && process.env.ZINC_EXPORT_PATH) return `${process.env.ZINC_EXPORT_PATH}.${format}`;
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const res = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('videos'), `${suggested}.${format}`),
      filters: [format === 'gif' ? { name: 'GIF', extensions: ['gif'] } : { name: 'MP4', extensions: ['mp4'] }],
    });
    return res.canceled ? null : res.filePath;
  });

  ipcMain.handle('export:encode', async (e, webm: ArrayBuffer, out: string, opts: { fps: number; duration: number }) => {
    const tmp = path.join(app.getPath('temp'), `zinc-export-${randomUUID()}.webm`);
    await fs.writeFile(tmp, Buffer.from(webm));
    const progress = (s: number) => e.sender.send('export:progress', Math.min(1, s / opts.duration));
    try {
      if (out.endsWith('.gif')) {
        await runFfmpeg(
          ['-i', tmp, '-vf', `fps=${Math.min(opts.fps, 20)},scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`, out],
          progress,
        );
      } else {
        await runFfmpeg(
          ['-i', tmp, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(opts.fps),
            '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out],
          progress,
        );
      }
    } finally {
      await fs.rm(tmp, { force: true });
    }
    return out;
  });

  ipcMain.handle('shell:reveal', (_e, p: string) => shell.showItemInFolder(p));
}

// ---------- lifecycle ----------

function createTray() {
  tray = new Tray(path.join(__dirname, '../../build/icon.png'));
  tray.setToolTip('Zinc Studio');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Nova gravação', click: () => openToolbar() },
      { label: 'Projetos', click: () => closeToolbar(true) },
      { type: 'separator' },
      {
        label: 'Sair',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', () => openToolbar());
}

// Dev runs skip the lock so they can start next to an installed copy.
if (!isDev && !app.requestSingleInstanceLock()) app.quit();
else {
  // Launching again while running brings the toolbar back.
  app.on('second-instance', () => openToolbar());

  app.whenReady().then(() => {
    setupDisplayMedia();
    registerIpc();
    createMainWindow();
    createTray();
    if (!(isDev && process.env.ZINC_SNAPSHOT)) openToolbar();
    warmUpCapture(ffmpegPath()).catch((err) => console.error('warm-up da captura falhou', err));
  });
}

// The app lives in the tray, so closing windows never quits it on its own.
app.on('window-all-closed', () => {});

app.on('before-quit', () => {
  quitting = true;
  try {
    uiohook?.stop();
  } catch {
    /* already stopped */
  }
});

if (isDev) process.on('unhandledRejection', (r) => console.error(r));
