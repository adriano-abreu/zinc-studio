/**
 * The window picked for a window recording. Windows Graphics Capture records just that
 * window's surface, so the tracked pointer is re-expressed relative to the window's
 * on-screen frame, sampled as it moves. All rects here are physical pixels.
 */

export type Rect = { x: number; y: number; w: number; h: number };

const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const SW_RESTORE = 9;

type Api = {
  IsWindow: (hwnd: bigint) => boolean;
  IsIconic: (hwnd: bigint) => boolean;
  ShowWindow: (hwnd: bigint, cmd: number) => boolean;
  SetForegroundWindow: (hwnd: bigint) => boolean;
  GetClientRect: (hwnd: bigint, out: Record<string, number>) => boolean;
  ClientToScreen: (hwnd: bigint, pt: Record<string, number>) => boolean;
  DwmGetWindowAttribute: (hwnd: bigint, attr: number, out: Record<string, number>, size: number) => number;
};

let api: Api | null | undefined;
function load(): Api | null {
  if (api !== undefined) return api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dwmapi = koffi.load('dwmapi.dll');
    koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
    koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
    api = {
      IsWindow: user32.func('bool __stdcall IsWindow(uintptr_t hwnd)'),
      IsIconic: user32.func('bool __stdcall IsIconic(uintptr_t hwnd)'),
      ShowWindow: user32.func('bool __stdcall ShowWindow(uintptr_t hwnd, int cmd)'),
      SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(uintptr_t hwnd)'),
      GetClientRect: user32.func('bool __stdcall GetClientRect(uintptr_t hwnd, _Out_ RECT *out)'),
      ClientToScreen: user32.func('bool __stdcall ClientToScreen(uintptr_t hwnd, _Inout_ POINT *pt)'),
      DwmGetWindowAttribute: dwmapi.func('int32_t __stdcall DwmGetWindowAttribute(uintptr_t hwnd, uint32_t attr, _Out_ RECT *out, uint32_t size)'),
    };
  } catch (err) {
    console.error('koffi indisponível, a gravação de janela não terá zoom', err);
    api = null;
  }
  return api;
}

/** The HWND inside a desktopCapturer id ("window:<hwnd>:0"), or null for screens. */
export function hwndOf(sourceId: string): bigint | null {
  const m = /^window:(\d+):/.exec(sourceId);
  return m ? BigInt(m[1]) : null;
}

/** The visible frame of the window (without the drop shadow), or null once it is gone. */
export function windowRect(hwnd: bigint): Rect | null {
  const a = load();
  if (!a || !a.IsWindow(hwnd)) return null;
  const r = { left: 0, top: 0, right: 0, bottom: 0 };
  if (a.DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, r, 16) !== 0) return null;
  return { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top };
}

/** The window's content area, without title bar and borders, or null once it is gone. */
export function clientRect(hwnd: bigint): Rect | null {
  const a = load();
  if (!a || !a.IsWindow(hwnd)) return null;
  const r = { left: 0, top: 0, right: 0, bottom: 0 };
  const p = { x: 0, y: 0 };
  if (!a.GetClientRect(hwnd, r) || !a.ClientToScreen(hwnd, p)) return null;
  return { x: p.x, y: p.y, w: r.right - r.left, h: r.bottom - r.top };
}

/**
 * Which part of the window a capture of `size` shows. Windows Graphics Capture usually
 * returns the whole frame, but for some windows (games with their own title bar) only
 * the content area; whichever rect matches the video size is the one to follow.
 */
export function capturedRect(hwnd: bigint, size: { w: number; h: number }): { rect: (hwnd: bigint) => Rect | null; at: Rect } | null {
  const near = (r: Rect) => Math.abs(r.w - size.w) <= 2 && Math.abs(r.h - size.h) <= 2;
  const frame = windowRect(hwnd);
  const client = clientRect(hwnd);
  if (client && !(frame && near(frame)) && near(client)) return { rect: clientRect, at: client };
  return frame ? { rect: windowRect, at: frame } : null;
}

/** Un-minimize the window and bring it to the front, so the recording starts on it. */
export function focusWindow(hwnd: bigint) {
  const a = load();
  if (!a || !a.IsWindow(hwnd)) return;
  if (a.IsIconic(hwnd)) a.ShowWindow(hwnd, SW_RESTORE);
  a.SetForegroundWindow(hwnd);
}
