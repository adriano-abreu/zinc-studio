import { existsSync, rmSync, writeFileSync } from 'node:fs';

/**
 * While a window is being moved or resized, Windows draws the pointer into the screen
 * image itself, and no capture API's "leave the cursor out" switch reaches it. So while
 * a cursor-free recording runs, the system pointer is swapped for a blank one for exactly
 * that stretch (the move/size loop), and the editor draws its own pointer as usual.
 *
 * The swap is not saved anywhere: reloading the cursor scheme from the registry undoes
 * it. A marker file covers a crash in the middle of a drag; the next launch restores.
 */

const EVENT_SYSTEM_MOVESIZESTART = 0x000a;
const EVENT_SYSTEM_MOVESIZEEND = 0x000b;
const WINEVENT_OUTOFCONTEXT = 0;
const SPI_SETCURSORS = 0x0057;
const SM_CXCURSOR = 13;
const SM_CYCURSOR = 14;
/** Every standard pointer a move or resize may show (arrow, the size arrows, …). */
const CURSORS = [32512, 32513, 32514, 32515, 32516, 32640, 32641, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651];
/** A move that never reports its end still gets the pointer back. */
const MAX_HIDDEN_MS = 30_000;

type Api = {
  SetWinEventHook: (min: number, max: number, mod: null, proc: unknown, pid: number, tid: number, flags: number) => unknown;
  UnhookWinEvent: (hook: unknown) => boolean;
  CreateCursor: (inst: null, x: number, y: number, w: number, h: number, and: Uint8Array, xor: Uint8Array) => unknown;
  SetSystemCursor: (cursor: unknown, id: number) => boolean;
  SystemParametersInfoW: (action: number, param: number, pv: null, ini: number) => boolean;
  GetSystemMetrics: (index: number) => number;
  koffi: any;
  procType: unknown;
};

let api: Api | null | undefined;
function load(): Api | null {
  if (api !== undefined) return api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const procType = koffi.proto('void __stdcall WinEventProc(void *hook, uint32_t event, void *hwnd, int32_t obj, int32_t child, uint32_t thread, uint32_t time)');
    api = {
      koffi,
      procType,
      SetWinEventHook: user32.func('void * __stdcall SetWinEventHook(uint32_t min, uint32_t max, void *mod, WinEventProc *proc, uint32_t pid, uint32_t tid, uint32_t flags)'),
      UnhookWinEvent: user32.func('bool __stdcall UnhookWinEvent(void *hook)'),
      CreateCursor: user32.func('void * __stdcall CreateCursor(void *inst, int x, int y, int w, int h, const uint8_t *and, const uint8_t *xor)'),
      SetSystemCursor: user32.func('bool __stdcall SetSystemCursor(void *cursor, uint32_t id)'),
      SystemParametersInfoW: user32.func('bool __stdcall SystemParametersInfoW(uint32_t action, uint32_t param, void *pv, uint32_t ini)'),
      GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int index)'),
    };
  } catch (err) {
    console.error('koffi indisponível, o cursor do sistema pode aparecer ao arrastar janelas', err);
    api = null;
  }
  return api;
}

let marker = '';
let hidden = false;
let safety: NodeJS.Timeout | null = null;

function hide(a: Api) {
  if (hidden) return;
  const w = a.GetSystemMetrics(SM_CXCURSOR) || 32;
  const h = a.GetSystemMetrics(SM_CYCURSOR) || 32;
  const bytes = (Math.ceil(w / 16) * 2) * h; // rows are WORD-aligned
  const and = new Uint8Array(bytes).fill(0xff); // keep the screen as it is
  const xor = new Uint8Array(bytes); // and change nothing on it
  hidden = true;
  try {
    writeFileSync(marker, '');
  } catch {
    /* restoring on the next launch is a nicety */
  }
  // SetSystemCursor takes ownership of the cursor, so each slot gets its own.
  for (const id of CURSORS) a.SetSystemCursor(a.CreateCursor(null, 0, 0, w, h, and, xor), id);
  safety = setTimeout(() => restore(), MAX_HIDDEN_MS);
}

/** Put the user's pointers back (reloads the cursor scheme from the registry). */
export function releaseCursor() {
  restore();
}

function restore() {
  if (safety) clearTimeout(safety);
  safety = null;
  if (!hidden) return;
  hidden = false;
  load()?.SystemParametersInfoW(SPI_SETCURSORS, 0, null, 0);
  rmSync(marker, { force: true });
}

/** Call once at startup: undoes a swap a crash may have left behind. */
export function initCursorHiding(markerPath: string) {
  marker = markerPath;
  if (process.platform !== 'win32' || !existsSync(marker)) return;
  hidden = true;
  restore();
}

let stopWatch: (() => void) | null = null;

/** Blank the system pointer while windows move or resize, until stopCursorHiding runs.
 *  Returns whether the watch is on (false where it cannot run). */
export function hideCursorWhileMoving(): boolean {
  stopWatch?.();
  const a = process.platform === 'win32' ? load() : null;
  if (!a) return false;
  const proc = a.koffi.register((_hook: unknown, event: number) => {
    if (event === EVENT_SYSTEM_MOVESIZESTART) hide(a);
    else if (event === EVENT_SYSTEM_MOVESIZEEND) restore();
  }, a.koffi.pointer(a.procType));
  // Out-of-context hooks are delivered through this thread's message loop (Electron's).
  const hook = a.SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, null, proc, 0, 0, WINEVENT_OUTOFCONTEXT);
  if (!hook) {
    a.koffi.unregister(proc);
    return false;
  }
  const stop = () => {
    if (stopWatch !== stop) return;
    stopWatch = null;
    a.UnhookWinEvent(hook);
    a.koffi.unregister(proc);
    restore();
  };
  stopWatch = stop;
  return true;
}

/** Stop watching and restore the pointer (recording over, or the app quitting). */
export function stopCursorHiding() {
  stopWatch?.();
  restore();
}
