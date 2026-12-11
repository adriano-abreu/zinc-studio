/** The pointer Windows showed: "hand", "text", or a macOS cursor name (see tracking.rs). */
export type CursorShape =
  | 'hand'
  | 'text'
  | 'resizeleftright'
  | 'resizeupdown'
  | 'resizenorthwestsoutheast'
  | 'resizenortheastsouthwest'
  | 'move'
  | 'notallowed'
  | 'beachball'
  | 'busybutclickable'
  | 'crosshair'
  | 'help';
export type CursorSample = {
  t: number;
  x: number;
  y: number;
  /** Opacity, when the cursor fades out while idle. */
  a?: number;
  /** The pointer Windows showed (recorded); absent for the arrow. */
  c?: CursorShape;
};
/** A mouse press; `up` is when it was released (recordings made before 0.3.2 lack it). */
export type ClickSample = { t: number; x: number; y: number; button: number; up?: number };
/** A key press during the recording; `label` is the whole combo, like "Ctrl + Shift + P". */
export type KeySample = { t: number; label: string; modifier: boolean };

export type Zoom = {
  id: string;
  start: number;
  end: number;
  scale: number;
  /** Follow the cursor, or stay locked on a fixed point. */
  follow: boolean;
  x: number;
  y: number;
  /** "camera" zooms the whole shot; "loupe" shows a round magnifier over it. */
  kind?: 'camera' | 'loupe';
  /** Jump straight in and out, without the spring animation. */
  instant?: boolean;
  /** Turn the shot in perspective while zoomed in: the named side comes closer and grows (camera zooms only). */
  tilt?: 'left' | 'right';
  disabled?: boolean;
};

export type MotionPreset = 'smooth' | 'snappy' | 'slow';
export type CursorMotion = 'smooth' | 'medium' | 'rapid' | 'none';
export type ClickEffect = 'ripple' | 'circle' | 'none';
export type CursorStyle = 'arrow' | 'arrow-dark' | 'dot';
export type Aspect = 'auto' | '16:9' | '4:3' | '1:1' | '4:5' | '3:4' | '9:16' | 'custom';
export type Corner = 'tl' | 'tr' | 'bl' | 'br';

/** A kept range of the source video. Everything between segments is cut. */
export type Segment = {
  id: string;
  start: number;
  end: number;
  /** Playback speed of this piece (1 = as recorded). */
  speed?: number;
  /** 0..1 */
  volume?: number;
  hideCursor?: boolean;
  /** Draw the recorded cursor path as is, without smoothing. */
  rawCursor?: boolean;
};

/** A rectangle over the video (normalized 0..1) shown for a time range. */
export type Mask = {
  id: string;
  start: number;
  end: number;
  /** "blur" hides what is under it; "highlight" dims everything else. */
  kind: 'blur' | 'highlight';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Blur amount, or how dark the rest of the screen gets (0..1). */
  strength: number;
  disabled?: boolean;
};

export type Music = {
  file: string;
  name: string;
  volume: number;
  fade: boolean;
  /** Where the music starts and stops in the edited video, in seconds; unset `end` runs to the end. */
  start?: number;
  end?: number;
  /** How far into the song it begins: the part trimmed off its front. */
  offset?: number;
};

/** One step of a tutorial: a click (or a quick burst of them) and the text that explains it. */
export type Step = {
  id: string;
  /** Source time of the click. */
  t: number;
  /** What the selector outlines, normalized over the video. */
  box: { x: number; y: number; w: number; h: number };
  /** Pill shown at the bottom during the step; empty shows "Passo N". */
  caption: string;
  disabled?: boolean;
};

/** Tutorial mode: a selector around what is clicked and a caption for each step. */
export type Tutorial = {
  enabled: boolean;
  steps: Step[];
  selector: boolean;
  /** How dark the rest of the screen gets around the selector (0..1). */
  dim: number;
  caption: boolean;
  /** A pop when each step's selector and caption appear. */
  popSound?: boolean;
  popVolume?: number;
};

export type CameraLook = {
  visible: boolean;
  corner: Corner;
  /** Share of the shorter canvas side. */
  size: number;
  shape: 'circle' | 'rounded' | 'square';
  mirror: boolean;
  shrinkOnZoom: boolean;
};

/** A shelf of wallpapers: the app's bundled library, the system's own, or a folder the user added. */
export type WallpaperGroup = {
  id: string;
  name: string;
  /** null for the bundled library and the system's wallpapers, which cannot be removed. */
  dir: string | null;
  kind: 'library' | 'system' | 'folder';
  items: { file: string; name: string; thumb: string }[];
};

/** The animated "silk" shader background. */
export type SilkLook = {
  /** Base, middle and highlight. */
  colors: [string, string, string];
  scale: number;
  /** Shader time per second of the edited video. */
  speed: number;
  seed: number;
};

/** Everything about how the video looks, as opposed to what is in it (cuts, zooms, masks). */
export type Look = {
  /** A preset id, or "custom" (image), "color", "gradient" or "silk" (animated shader). */
  background: string;
  customBackground: string | null;
  /** Path of the wallpaper `customBackground` was loaded from, so the gallery can show it selected. */
  bgWallpaper: string | null;
  bgColor: string;
  bgGradient: [string, string];
  bgAngle: number;
  /** Blur of an image background, in px at 1080p. */
  bgBlur: number;
  silk: SilkLook;
  padding: number;
  radius: number;
  shadow: number;
  shadowAngle: number;
  shadowDistance: number;
  shadowBlur: number;
  /** Border around the screen, share of the shorter side. */
  inset: number;
  insetColor: string;
  insetOpacity: number;
  aspect: Aspect;
  customAspect: [number, number];
  motion: MotionPreset;
  motionBlur: boolean;
  clickEffect: ClickEffect;
  clickPunch: boolean;
  clickSound: boolean;
  clickVolume: number;
  /** A whoosh each time a zoom starts. */
  zoomSound: boolean;
  zoomVolume: number;
  /** Only for recordings without the system cursor, where the editor draws it. */
  cursorMotion: CursorMotion;
  cursorSize: number;
  cursorStyle: CursorStyle;
  /** "set/pointer-n" from cursors.ts, or "zinc" for the built-in drawing in `cursorStyle`. */
  cursorPointer: string;
  hideIdleCursor: boolean;
  idleDelay: number;
  loopCursor: boolean;
  removeShakes: boolean;
  cursorTilt: boolean;
  showKeys: boolean;
  keysSingle: boolean;
  keysSize: number;
  brightness: number;
  contrast: number;
  saturation: number;
  volume: number;
  noiseReduction: boolean;
  normalizeAudio: boolean;
  camera: CameraLook;
};

export type Edits = Look & {
  segments: Segment[];
  zooms: Zoom[];
  masks: Mask[];
  music: Music | null;
  tutorial?: Tutorial;
};

export type Project = {
  id: string;
  name: string;
  createdAt: number;
  duration: number;
  thumbnail?: string;
  tracked: boolean;
  cursor: CursorSample[];
  clicks: ClickSample[];
  keys?: KeySample[];
  /** Ranges (in seconds) during which the recording was paused; they start out cut. */
  pauses?: [number, number][];
  display: { width: number; height: number; scaleFactor: number };
  /** Area recordings: the region of the captured display, normalized 0..1. */
  crop?: Crop | null;
  /** The system cursor is not in the video; the editor draws its own. */
  cursorHidden?: boolean;
  /** The system pointer was blanked while windows moved, so drags need no cleanup. */
  dragsClean?: boolean;
  /** Webcam recorded next to the screen; `offset` is when it started, in video time. */
  webcam?: { file: string; offset: number } | null;
  edits: Edits | null;
};

export type ProjectSummary = Pick<Project, 'id' | 'name' | 'createdAt' | 'duration' | 'thumbnail'>;

export type Source = {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  displayId: string;
  thumbnail: string;
  icon: string | null;
  size: { width: number; height: number } | null;
};

export type Crop = { x: number; y: number; w: number; h: number };

export type RecordRequest = {
  kind: 'screen' | 'window' | 'area';
  sourceId?: string;
  displayId?: string;
  crop?: Crop;
  micId: string;
  cameraId: string;
  systemAudio: boolean;
  countdown: number;
  highlightArea: boolean;
  cameraHeight?: number;
};

export type RecordStart = {
  kind: RecordRequest['kind'];
  sourceId: string;
  /** The display the recording is on; system audio is taken from it. */
  screenSourceId: string;
  displayId: string;
  crop: Crop | null;
  micId: string;
  cameraId: string;
  /** Max webcam height, from Settings → Recording. */
  cameraHeight: number;
  systemAudio: boolean;
  size: { width: number; height: number };
};

/** A quick export handed from the mini player to the editor in the (hidden) main window. */
export type QuickRequest = { projectId: string; out: string; opts: import('./exporter').ExportOptions };

export type ShortcutId = 'toolbar' | 'stop' | 'pause' | 'cancel';

/** Settings kept by the main process (src/main/settings.ts). */
export type AppSettings = {
  launchAtLogin: boolean;
  openOnLaunch: 'toolbar' | 'projects';
  projectsDir: string | null;
  pastProjectDirs: string[];
  showRecordingBar: boolean;
  exportDir: string | null;
  showQuickExport: boolean;
  alwaysKeepQuickProject: boolean;
  hardwareEncoding: boolean;
  gpuAcceleration: boolean;
  shortcuts: Record<ShortcutId, string>;
};

export type SettingsState = {
  settings: AppSettings;
  defaults: { projectsDir: string; exportDir: string };
  version: string;
  isDev: boolean;
  restartNeeded: boolean;
  shortcutStatus: Record<ShortcutId, 'ok' | 'taken' | 'invalid'>;
};

export type ExportFormat = 'mp4' | 'hevc' | 'gif';
export type EncodeOptions = {
  format: ExportFormat;
  fps: number;
  duration: number;
  quality: 'studio' | 'social' | 'web';
  gifLoop: boolean;
  volume: number;
  noiseReduction: boolean;
  normalizeAudio: boolean;
  /** Times in the edited video; the song loops from its start if it runs out. */
  music: { file: string; volume: number; fade: boolean; start: number; end: number; offset: number } | null;
};

type Tracking = { cursor: CursorSample[]; clicks: ClickSample[]; keys: KeySample[]; pauses: [number, number][]; display: Project['display'] };

declare global {
  interface Window {
    zinc: {
      listSources(): Promise<Source[]>;
      prepareCapture(sourceId: string, systemAudio: boolean): Promise<void>;
      hideMain(): Promise<void>;
      openToolbar(): Promise<void>;
      showProjects(): Promise<void>;
      closeToolbar(): Promise<void>;
      resizeToolbar(height: number): Promise<void>;
      startPick(mode: 'screen' | 'area'): Promise<void>;
      cancelPick(): Promise<void>;
      onPickCancelled(fn: () => void): () => void;
      beginRecording(req: RecordRequest): Promise<void>;
      onRecordStart(fn: (cfg: RecordStart) => void): () => void;
      displayInfo(id: string): Promise<{ name: string | null; count: number; width: number; height: number; primary: boolean }>;
      recordingStarted(displayId: string, startedAt: number): Promise<void>;
      recordingFinished(): Promise<Tracking>;
      requestStop(): void;
      requestCancel(): void;
      requestRestart(): void;
      setPaused(paused: boolean): void;
      onStop(fn: () => void): () => void;
      onCancel(fn: () => void): () => void;
      toggleNotes(): Promise<void>;
      nativeStart(displayId: string, crop: Crop | null, windowSourceId?: string, systemAudio?: boolean): Promise<{ startedAt: number } | null>;
      nativeStop(): Promise<void>;
      nativeDiscard(): Promise<void>;
      /** audio and webcam are disk-stream tokens (see beginStream). */
      nativeSave(audio: string | null, audioOffset: number, meta: Partial<Project>, webcam: string | null): Promise<Project>;
      /** A temp file in the main process that MediaRecorder chunks are appended to; returns its token. */
      beginStream(): Promise<string>;
      writeStreamChunk(token: string, chunk: ArrayBuffer): Promise<void>;
      abortStream(token: string): Promise<void>;
      /** webm and webcam are disk-stream tokens (see beginStream). */
      saveProject(webm: string, meta: Partial<Project>, webcam: string | null): Promise<Project>;
      importVideo(): Promise<Project | null>;
      listProjects(): Promise<ProjectSummary[]>;
      loadProject(id: string): Promise<{ project: Project; videoFile: string }>;
      readProjectFile(id: string, name: string): Promise<ArrayBuffer>;
      /** A zinc-media:// URL that streams a project file from disk (seekable, never loaded whole). */
      mediaUrl(id: string, name: string): string;
      /** Normalized audio peaks of a project file, or null when it has no audio. */
      audioPeaks(id: string, name: string, buckets?: number): Promise<number[] | null>;
      attachFile(id: string): Promise<{ file: string; name: string } | null>;
      updateProject(id: string, patch: Partial<Project>): Promise<void>;
      duplicateProject(id: string): Promise<void>;
      deleteProject(id: string): Promise<void>;
      showProjectFolder(id: string): Promise<void>;
      chooseExport(name: string, format: ExportFormat): Promise<string | null>;
      encodeExport(token: string, out: string, projectId: string, opts: EncodeOptions): Promise<string>;
      onExportProgress(fn: (p: number) => void): () => void;
      saveImage(name: string, dataUrl: string): Promise<string | null>;
      copyImage(dataUrl: string): Promise<void>;
      reveal(p: string): Promise<void>;
      listWallpapers(): Promise<WallpaperGroup[]>;
      addWallpaperFolder(): Promise<void>;
      removeWallpaperFolder(dir: string): Promise<void>;
      loadWallpaper(file: string): Promise<string>;
      openSettings(tab?: string): Promise<void>;
      getSettings(): Promise<SettingsState>;
      setSettings(patch: Partial<AppSettings>): Promise<SettingsState>;
      chooseSettingsDir(kind: 'projects' | 'export'): Promise<SettingsState>;
      defaultSettingsDir(kind: 'projects' | 'export'): Promise<SettingsState>;
      openSettingsDir(kind: 'projects' | 'export' | 'data'): Promise<void>;
      resetSettings(): Promise<SettingsState>;
      copyDiagnostics(): Promise<string>;
      relaunch(): Promise<void>;
      suspendShortcuts(on: boolean): Promise<SettingsState['shortcutStatus'] | null>;
      onSettingsChanged(fn: (state: SettingsState) => void): () => void;
      onSettingsTab(fn: (tab: string) => void): () => void;
      onBarTogglePause(fn: () => void): () => void;

      projectRecorded(id: string | null): Promise<void>;
      quickExport(projectId: string, name: string, kind: 'save' | 'copy', opts: unknown): Promise<string | null>;
      quickCancel(): void;
      quickEdit(): Promise<void>;
      quickClose(projectId: string, keep: boolean): Promise<void>;
      onQuickProgress(fn: (p: { stage: string; progress: number }) => void): () => void;
      onQuickDone(fn: (r: { out: string | null; error?: string; copied?: boolean }) => void): () => void;
      onQuickRun(fn: (req: QuickRequest) => void): () => void;
      onQuickCancel(fn: () => void): () => void;
      onProjectDiscard(fn: (id: string) => void): () => void;
      quickReport(kind: 'progress' | 'done', data: unknown): void;
      mainReady(): void;
      recordingFailed(message: string): void;
      onOpenProject(fn: (id: string) => void): () => void;
      beginStream(): Promise<string>;
      writeStreamChunk(token: string, data: ArrayBuffer): Promise<void>;
      abortStream(token: string): Promise<void>;
    };
  }
}
