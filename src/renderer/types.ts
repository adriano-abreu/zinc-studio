export type CursorSample = { t: number; x: number; y: number };
export type ClickSample = { t: number; x: number; y: number; button: number };

export type Zoom = {
  id: string;
  start: number;
  end: number;
  scale: number;
  /** Follow the cursor, or stay locked on a fixed point. */
  follow: boolean;
  x: number;
  y: number;
};

export type MotionPreset = 'smooth' | 'snappy' | 'slow';
export type CursorMotion = 'smooth' | 'medium' | 'rapid' | 'none';

/** A kept range of the source video. Everything between segments is cut. */
export type Segment = { id: string; start: number; end: number };

export type Edits = {
  segments: Segment[];
  zooms: Zoom[];
  background: string;
  customBackground: string | null;
  padding: number;
  radius: number;
  shadow: number;
  aspect: '16:9' | '4:3' | '1:1' | '9:16';
  motion: MotionPreset;
  clickRipple: boolean;
  clickPunch: boolean;
  /** Only for recordings without the system cursor, where the editor draws it. */
  cursorMotion: CursorMotion;
  cursorSize: number;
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
  display: { width: number; height: number; scaleFactor: number };
  /** Area recordings: the region of the captured display, normalized 0..1. */
  crop?: Crop | null;
  /** The system cursor is not in the video; the editor draws its own. */
  cursorHidden?: boolean;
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
  systemAudio: boolean;
  countdown: number;
};

export type RecordStart = {
  kind: RecordRequest['kind'];
  sourceId: string;
  displayId: string;
  crop: Crop | null;
  micId: string;
  systemAudio: boolean;
  size: { width: number; height: number };
};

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
      displayInfo(id: string): Promise<{ index: number; count: number; width: number; height: number; primary: boolean }>;
      recordingStarted(displayId: string, startedAt: number): Promise<void>;
      recordingFinished(): Promise<{ cursor: CursorSample[]; clicks: ClickSample[]; display: Project['display'] }>;
      requestStop(): void;
      requestCancel(): void;
      onStop(fn: () => void): () => void;
      onCancel(fn: () => void): () => void;
      nativeStart(displayId: string, crop: Crop | null): Promise<{ startedAt: number } | null>;
      nativeStop(): Promise<void>;
      nativeDiscard(): Promise<void>;
      nativeSave(audio: ArrayBuffer | null, audioOffset: number, meta: Partial<Project>): Promise<Project>;
      saveProject(webm: ArrayBuffer, meta: Partial<Project>): Promise<Project>;
      listProjects(): Promise<ProjectSummary[]>;
      loadProject(id: string): Promise<{ project: Project; video: ArrayBuffer; mime: string }>;
      updateProject(id: string, patch: Partial<Project>): Promise<void>;
      deleteProject(id: string): Promise<void>;
      chooseExport(name: string, format: 'mp4' | 'gif'): Promise<string | null>;
      encodeExport(webm: ArrayBuffer, out: string, opts: { fps: number; duration: number }): Promise<string>;
      onExportProgress(fn: (p: number) => void): () => void;
      reveal(p: string): Promise<void>;
    };
  }
}
