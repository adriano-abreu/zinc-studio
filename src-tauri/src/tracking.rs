//! Mouse, click and key tracking during a recording (low-level Windows hooks), plus
//! blanking the system pointer while windows are dragged.
//!
//! While a window is being moved or resized, Windows draws the pointer into the screen
//! image itself, and no capture API's "leave the cursor out" switch reaches it. So while a
//! cursor-free recording runs, the system pointer is swapped for a blank one for exactly
//! that stretch (the move/size loop). Reloading the cursor scheme undoes the swap; a
//! marker file covers a crash in the middle of a drag, and the next launch restores.

use crate::capture::now_ms;
use crate::win::{self, Display, RectKind};
use once_cell::sync::{Lazy, OnceCell};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Serialize, Clone)]
pub struct CursorSample {
    t: f64,
    x: f64,
    y: f64,
    /// The pointer Windows shows at that moment, when it is not the arrow: "hand" over
    /// links and buttons, "text" over editable text, or a macOS cursor name for the rest
    /// ("resizeleftright", "move", "notallowed", "beachball"...).
    #[serde(skip_serializing_if = "Option::is_none")]
    c: Option<&'static str>,
}

/// The standard Windows pointers and the shape name the editor draws for each.
const SHAPES: [(windows::core::PCWSTR, &str); 12] = [
    (IDC_HAND, "hand"),
    (IDC_IBEAM, "text"),
    (IDC_SIZEWE, "resizeleftright"),
    (IDC_SIZENS, "resizeupdown"),
    (IDC_SIZENWSE, "resizenorthwestsoutheast"),
    (IDC_SIZENESW, "resizenortheastsouthwest"),
    (IDC_SIZEALL, "move"),
    (IDC_NO, "notallowed"),
    (IDC_WAIT, "beachball"),
    (IDC_APPSTARTING, "busybutclickable"),
    (IDC_CROSS, "crosshair"),
    (IDC_HELP, "help"),
];

/// The handles of the shapes above. Apps that ask for a standard pointer (browsers, most
/// UI toolkits) get the shared handle `LoadCursorW` returns.
fn shape_handles() -> Vec<(isize, &'static str)> {
    SHAPES.iter().map(|(id, name)| (system_cursor(*id), *name)).filter(|(h, _)| *h > 0).collect()
}

/// Which standard pointer is on screen (None for the arrow or anything custom).
fn cursor_shape(shapes: &[(isize, &'static str)]) -> Option<&'static str> {
    let mut info = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
    unsafe { GetCursorInfo(&mut info).ok()? };
    let h = info.hCursor.0 as isize;
    if h == 0 {
        return None;
    }
    shapes.iter().find(|(sh, _)| *sh == h).map(|(_, name)| *name)
}

fn system_cursor(id: windows::core::PCWSTR) -> isize {
    unsafe { LoadCursorW(None, id).map(|c| c.0 as isize).unwrap_or(-1) }
}

#[derive(Serialize, Clone)]
pub struct ClickSample {
    t: f64,
    x: f64,
    y: f64,
    button: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    up: Option<f64>,
}

#[derive(Serialize, Clone)]
pub struct KeySample {
    t: f64,
    label: String,
    modifier: bool,
}

/// Window recordings: the captured part of the window, which may move while recording.
#[derive(Clone, Copy)]
pub struct WindowTrack {
    pub hwnd: u64,
    pub kind: RectKind,
    pub x: i32,
    pub y: i32,
    /// The video size; the capture keeps its first size, so only the origin follows.
    pub w: i32,
    pub h: i32,
}

#[derive(Default)]
struct Tracking {
    active: bool,
    started_at: f64,
    display: Option<Display>,
    cursor: Vec<CursorSample>,
    clicks: Vec<ClickSample>,
    keys: Vec<KeySample>,
    pauses: Vec<(f64, f64)>,
    paused_at: Option<f64>,
    window: Option<WindowTrack>,
}

impl Tracking {
    fn elapsed(&self) -> f64 {
        (now_ms() - self.started_at) / 1000.0
    }

    /// A physical screen point, normalised to the recorded display or window.
    fn normalise(&self, x: i32, y: i32) -> Option<(f64, f64)> {
        if let Some(w) = &self.window {
            return Some(((x - w.x) as f64 / w.w as f64, (y - w.y) as f64 / w.h as f64));
        }
        let d = self.display.as_ref()?;
        Some(((x - d.bounds.x) as f64 / d.bounds.w as f64, (y - d.bounds.y) as f64 / d.bounds.h as f64))
    }
}

static TRACK: Lazy<Mutex<Tracking>> = Lazy::new(|| Mutex::new(Tracking::default()));
static GENERATION: AtomicU64 = AtomicU64::new(0);
static HOOK_THREAD: OnceCell<u32> = OnceCell::new();

pub fn is_active() -> bool {
    TRACK.lock().active
}

pub fn is_paused() -> bool {
    TRACK.lock().paused_at.is_some()
}

pub fn set_window(w: Option<WindowTrack>) {
    TRACK.lock().window = w;
}

pub fn start(display: Display, started_at: f64) {
    {
        let mut t = TRACK.lock();
        let window = t.window.take();
        *t = Tracking { active: true, started_at, display: Some(display), window, ..Default::default() };
    }
    ensure_hooks();
    let gen = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        let shapes = shape_handles();
        while GENERATION.load(Ordering::SeqCst) == gen {
            let shape = cursor_shape(&shapes);
            {
                let mut t = TRACK.lock();
                if !t.active {
                    break;
                }
                if let Some(w) = t.window.as_mut() {
                    if let Some(r) = w.kind.read(w.hwnd) {
                        w.x = r.x;
                        w.y = r.y;
                    }
                }
                let (x, y) = win::cursor_pos();
                if let Some((nx, ny)) = t.normalise(x, y) {
                    let time = t.elapsed();
                    t.cursor.push(CursorSample { t: time, x: nx, y: ny, c: shape });
                }
            }
            cursor_safety_check();
            std::thread::sleep(Duration::from_micros(16_667));
        }
    });
}

pub fn set_paused(paused: bool) {
    let mut t = TRACK.lock();
    if !t.active {
        return;
    }
    let now = t.elapsed();
    match (paused, t.paused_at) {
        (true, None) => t.paused_at = Some(now),
        (false, Some(at)) => {
            t.pauses.push((at, now));
            t.paused_at = None;
        }
        _ => {}
    }
}

/// Ends tracking and returns what the renderer stores in the project.
pub fn stop() -> Value {
    stop_cursor_hiding();
    GENERATION.fetch_add(1, Ordering::SeqCst);
    let mut t = TRACK.lock();
    let now = t.elapsed();
    if let Some(at) = t.paused_at.take() {
        t.pauses.push((at, now));
    }
    t.active = false;
    let d = t.display.clone().unwrap_or_else(win::primary_display);
    let display = match t.window.take() {
        Some(w) => json!({ "width": (w.w as f64 / d.scale).round(), "height": (w.h as f64 / d.scale).round(), "scaleFactor": d.scale }),
        None => json!({ "width": (d.bounds.w as f64 / d.scale).round(), "height": (d.bounds.h as f64 / d.scale).round(), "scaleFactor": d.scale }),
    };
    json!({
        "cursor": std::mem::take(&mut t.cursor),
        "clicks": std::mem::take(&mut t.clicks),
        "keys": std::mem::take(&mut t.keys),
        "pauses": std::mem::take(&mut t.pauses).into_iter().map(|(a, b)| [a, b]).collect::<Vec<_>>(),
        "display": display,
    })
}

// ---------- low-level hooks ----------

const WM_WATCH_START: u32 = WM_APP + 1;
const WM_WATCH_STOP: u32 = WM_APP + 2;

fn ensure_hooks() {
    HOOK_THREAD.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || unsafe {
            let module = GetModuleHandleW(None).ok();
            let inst = module.map(|m| windows::Win32::Foundation::HINSTANCE(m.0));
            let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), inst, 0);
            let keys = SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_proc), inst, 0);
            if mouse.is_err() || keys.is_err() {
                log::error!("ganchos de entrada indisponíveis; cliques e teclas não serão rastreados");
            }
            // Makes sure the thread has a message queue before anyone posts to it.
            let mut msg = MSG::default();
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            let _ = tx.send(GetCurrentThreadId());
            let mut watch: Option<HWINEVENTHOOK> = None;
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                match msg.message {
                    WM_WATCH_START => {
                        if watch.is_none() {
                            let h = SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, None, Some(win_event), 0, 0, WINEVENT_OUTOFCONTEXT);
                            if !h.is_invalid() {
                                watch = Some(h);
                            }
                        }
                    }
                    WM_WATCH_STOP => {
                        if let Some(h) = watch.take() {
                            let _ = UnhookWinEvent(h);
                        }
                        restore_cursor();
                    }
                    _ => {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
            }
        });
        rx.recv().unwrap_or(0)
    });
}

fn post(msg: u32) {
    if let Some(&tid) = HOOK_THREAD.get() {
        unsafe {
            let _ = PostThreadMessageW(tid, msg, WPARAM(0), LPARAM(0));
        }
    }
}

unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        // uiohook's numbering, which the editor expects: 1 left, 2 right, 3 middle.
        let down = match msg {
            WM_LBUTTONDOWN => Some(1),
            WM_RBUTTONDOWN => Some(2),
            WM_MBUTTONDOWN => Some(3),
            _ => None,
        };
        let up = match msg {
            WM_LBUTTONUP => Some(1),
            WM_RBUTTONUP => Some(2),
            WM_MBUTTONUP => Some(3),
            _ => None,
        };
        if down.is_some() || up.is_some() {
            if let Some(mut t) = TRACK.try_lock_for(Duration::from_millis(5)) {
                if t.active {
                    let time = t.elapsed();
                    if let Some(button) = down {
                        if let Some((x, y)) = t.normalise(info.pt.x, info.pt.y) {
                            t.clicks.push(ClickSample { t: time, x, y, button, up: None });
                        }
                    }
                    if let Some(button) = up {
                        // The release closes the press into a drag interval.
                        if let Some(press) = t.clicks.iter_mut().rev().find(|c| c.button == button && c.up.is_none()) {
                            press.up = Some(time);
                        }
                    }
                }
            }
            if up == Some(1) {
                restore_cursor(); // in case a move never reports its end
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

unsafe extern "system" fn key_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let msg = wparam.0 as u32;
    if code >= 0 && (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        if let Some(label) = key_name(info.vkCode, info.flags.0 & 1 != 0) {
            let held = |vk: VIRTUAL_KEY| GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000 != 0;
            let (ctrl, alt, shift, meta) = (held(VK_CONTROL), held(VK_MENU) || msg == WM_SYSKEYDOWN, held(VK_SHIFT), held(VK_LWIN) || held(VK_RWIN));
            let mut parts: Vec<&str> = vec![];
            if ctrl {
                parts.push("Ctrl");
            }
            if alt {
                parts.push("Alt");
            }
            if shift {
                parts.push("Shift");
            }
            if meta {
                parts.push("Win");
            }
            let full = parts.into_iter().map(String::from).chain([label]).collect::<Vec<_>>().join(" + ");
            if let Some(mut t) = TRACK.try_lock_for(Duration::from_millis(5)) {
                if t.active {
                    let time = t.elapsed();
                    t.keys.push(KeySample { t: time, label: full, modifier: ctrl || alt || meta });
                }
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

/// The on-screen name of a key; None for a lone modifier.
fn key_name(vk: u32, extended: bool) -> Option<String> {
    let s = |v: &str| Some(v.to_string());
    match vk {
        0x10 | 0x11 | 0x12 | 0xA0..=0xA5 | 0x5B | 0x5C => None,
        0x41..=0x5A | 0x30..=0x39 => Some(char::from_u32(vk).unwrap().to_string()),
        0x60..=0x69 => Some(format!("Num {}", vk - 0x60)),
        0x70..=0x87 => Some(format!("F{}", vk - 0x6F)),
        0x25 => s("←"),
        0x27 => s("→"),
        0x26 => s("↑"),
        0x28 => s("↓"),
        0x1B => s("Esc"),
        0x08 => s("⌫"),
        0x0D => s(if extended { "Num Enter" } else { "Enter" }),
        0x20 => s("Espaço"),
        0x2E => s("Del"),
        0x21 => s("PgUp"),
        0x22 => s("PgDn"),
        0x24 => s("Home"),
        0x23 => s("End"),
        0x2D => s("Insert"),
        0x09 => s("Tab"),
        0x14 => s("CapsLock"),
        0x2C => s("PrintScreen"),
        0xBA => s(";"),
        0xBB => s("="),
        0xBC => s(","),
        0xBD => s("-"),
        0xBE => s("."),
        0xBF => s("/"),
        0xC0 => s("`"),
        0xDB => s("["),
        0xDC => s("\\"),
        0xDD => s("]"),
        0xDE => s("'"),
        0xC1 => s("/"), // ABNT2 "/?"
        0xC2 => s("Num ."),
        0x6A => s("Num *"),
        0x6B => s("Num +"),
        0x6D => s("Num -"),
        0x6E => s("Num ."),
        0x6F => s("Num /"),
        _ => None,
    }
}

// ---------- blank pointer while windows move ----------

static MARKER: OnceCell<PathBuf> = OnceCell::new();
static HIDDEN: AtomicBool = AtomicBool::new(false);
static HIDDEN_AT: AtomicU64 = AtomicU64::new(0);
static WATCHING: AtomicBool = AtomicBool::new(false);
/// A move that never reports its end still gets the pointer back.
const MAX_HIDDEN_MS: u64 = 30_000;
/// Every standard pointer a move or resize may show (arrow, the size arrows, …).
const CURSORS: [u32; 16] = [32512, 32513, 32514, 32515, 32516, 32640, 32641, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651];

unsafe extern "system" fn win_event(_: HWINEVENTHOOK, event: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
    if event == EVENT_SYSTEM_MOVESIZESTART {
        hide_cursor();
    } else if event == EVENT_SYSTEM_MOVESIZEEND {
        restore_cursor();
    }
}

fn hide_cursor() {
    if HIDDEN.swap(true, Ordering::SeqCst) {
        return;
    }
    HIDDEN_AT.store(now_ms() as u64, Ordering::SeqCst);
    if let Some(m) = MARKER.get() {
        let _ = std::fs::write(m, b"");
    }
    unsafe {
        let w = GetSystemMetrics(SM_CXCURSOR).max(1);
        let h = GetSystemMetrics(SM_CYCURSOR).max(1);
        let bytes = (((w + 15) / 16) * 2 * h) as usize; // rows are WORD-aligned
        let and = vec![0xffu8; bytes]; // keep the screen as it is
        let xor = vec![0u8; bytes]; // and change nothing on it
        for id in CURSORS {
            // SetSystemCursor takes ownership of the cursor, so each slot gets its own.
            if let Ok(c) = CreateCursor(None, 0, 0, w, h, and.as_ptr() as _, xor.as_ptr() as _) {
                let _ = SetSystemCursor(c, SYSTEM_CURSOR_ID(id));
            }
        }
    }
}

/// Put the user's pointers back (reloads the cursor scheme from the registry).
pub fn restore_cursor() {
    if !HIDDEN.swap(false, Ordering::SeqCst) {
        return;
    }
    unsafe {
        let _ = SystemParametersInfoW(SPI_SETCURSORS, 0, None, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
    }
    if let Some(m) = MARKER.get() {
        let _ = std::fs::remove_file(m);
    }
}

fn cursor_safety_check() {
    if HIDDEN.load(Ordering::SeqCst) && now_ms() as u64 - HIDDEN_AT.load(Ordering::SeqCst) > MAX_HIDDEN_MS {
        restore_cursor();
    }
}

/// Call once at startup: undoes a swap a crash may have left behind.
pub fn init_cursor_hiding(marker: PathBuf) {
    let stale = marker.exists();
    let _ = MARKER.set(marker);
    if stale {
        HIDDEN.store(true, Ordering::SeqCst);
        restore_cursor();
    }
}

/// Blank the system pointer while windows move or resize, until `stop_cursor_hiding`.
/// Returns whether the watch is on.
pub fn hide_cursor_while_moving() -> bool {
    ensure_hooks();
    if HOOK_THREAD.get().copied().unwrap_or(0) == 0 {
        return false;
    }
    WATCHING.store(true, Ordering::SeqCst);
    post(WM_WATCH_START);
    true
}

pub fn stop_cursor_hiding() {
    if WATCHING.swap(false, Ordering::SeqCst) {
        post(WM_WATCH_STOP);
    }
    restore_cursor();
}
