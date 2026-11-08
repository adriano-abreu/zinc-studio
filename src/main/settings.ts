/**
 * App settings that the main process acts on (folders, login item, shortcuts, encoders).
 * Kept in a JSON file in userData and read synchronously at startup, since some of them
 * (GPU acceleration) must be applied before the app is ready.
 */
import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type ShortcutId = 'toolbar' | 'stop' | 'pause' | 'cancel';

export type Settings = {
  launchAtLogin: boolean;
  /** What a launch (or a second launch while running) shows. */
  openOnLaunch: 'toolbar' | 'projects';
  /** Where new projects go; null is the default folder in userData. */
  projectsDir: string | null;
  /** Folders projects were saved to before the last change, so they still show up. */
  pastProjectDirs: string[];
  showRecordingBar: boolean;
  /** Folder the export dialog opens in; null is the Videos folder. */
  exportDir: string | null;
  /** After recording, show the mini player with quick export instead of the editor. */
  showQuickExport: boolean;
  /** Closing the mini player keeps the project without asking. */
  alwaysKeepQuickProject: boolean;
  hardwareEncoding: boolean;
  gpuAcceleration: boolean;
  shortcuts: Record<ShortcutId, string>;
};

export const DEFAULT_SHORTCUTS: Record<ShortcutId, string> = {
  toolbar: 'Alt+Shift+R',
  stop: 'Alt+Shift+S',
  pause: 'Alt+Shift+P',
  cancel: 'Alt+Shift+X',
};

export const DEFAULT_SETTINGS: Settings = {
  launchAtLogin: false,
  openOnLaunch: 'toolbar',
  projectsDir: null,
  pastProjectDirs: [],
  showRecordingBar: true,
  exportDir: null,
  showQuickExport: true,
  alwaysKeepQuickProject: false,
  hardwareEncoding: true,
  gpuAcceleration: true,
  shortcuts: DEFAULT_SHORTCUTS,
};

const file = () => path.join(app.getPath('userData'), 'settings.json');

let current: Settings | null = null;

export function settings(): Settings {
  if (current) return current;
  try {
    const saved = JSON.parse(readFileSync(file(), 'utf8'));
    current = { ...DEFAULT_SETTINGS, ...saved, shortcuts: { ...DEFAULT_SHORTCUTS, ...saved?.shortcuts } };
  } catch {
    current = { ...DEFAULT_SETTINGS };
  }
  return current!;
}

export function saveSettings(patch: Partial<Settings>): Settings {
  current = { ...settings(), ...patch };
  try {
    writeFileSync(file(), JSON.stringify(current, null, 2));
  } catch (err) {
    console.error('não foi possível salvar as configurações', err);
  }
  return current;
}
