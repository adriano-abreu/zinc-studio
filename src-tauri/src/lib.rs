//! Zinc Studio's native side (what Electron's main process did): windows, tray, global
//! shortcuts, native capture, mouse tracking, projects and ffmpeg.

mod capture;
mod control;
mod ffmpeg;
mod loopback;
mod media;
mod settings;
mod tracking;
mod uploads;
mod wallpapers;
mod win;

use capture::{now_ms, Crop, NativeCapture};
use once_cell::sync::OnceCell;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{PageLoadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;

type Res<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

static APP: OnceCell<AppHandle> = OnceCell::new();

fn app() -> &'static AppHandle {
    APP.get().expect("app não iniciado")
}

const ZINC_950: (u8, u8, u8) = (0x09, 0x09, 0x0b);

struct Native {
    capture: Arc<NativeCapture>,
    id: String,
    dir: PathBuf,
    drags_clean: bool,
    loopback: Option<loopback::Loopback>,
    /// Wall-clock ms of the first system-audio sample, once the loopback stopped.
    system_started: Option<f64>,
}

#[derive(Default)]
struct State {
    /// Set by "Sair": until then closing the main window only hides it.
    quitting: bool,
    last_request: Option<RecordRequest>,
    restart_pending: bool,
    native: Option<Native>,
    quick_copy: Option<String>,
    shortcuts_suspended: bool,
    gpu_at_start: bool,
    /// The current recording was started by the CLI: no mini player, no editor popping up.
    cli_quiet: bool,
}

static STATE: once_cell::sync::Lazy<Mutex<State>> = once_cell::sync::Lazy::new(|| Mutex::new(State::default()));

// ---------- paths ----------

fn data_dir() -> PathBuf {
    let d = app().path().data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("Zinc Studio");
    let _ = std::fs::create_dir_all(&d);
    d
}

fn default_projects_dir() -> PathBuf {
    data_dir().join("projects")
}

fn projects_dir() -> PathBuf {
    settings::get().projects_dir.map(PathBuf::from).unwrap_or_else(default_projects_dir)
}

/// Every folder that may hold projects: the current one first, then the ones used before.
fn project_roots() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = vec![];
    for p in [projects_dir(), default_projects_dir()].into_iter().chain(settings::get().past_project_dirs.into_iter().map(PathBuf::from)) {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// A project's folder, wherever it was saved; new ids land in the current projects folder.
fn project_dir(id: &str) -> Res<PathBuf> {
    if id.is_empty() || id.contains(['/', '\\', ':']) || id.contains("..") {
        return Err("id de projeto inválido".into());
    }
    for root in project_roots() {
        let dir = root.join(id);
        if dir.exists() {
            return Ok(dir);
        }
    }
    Ok(projects_dir().join(id))
}

fn videos_dir() -> PathBuf {
    settings::get().export_dir.map(PathBuf::from).unwrap_or_else(|| app().path().video_dir().unwrap_or_else(|_| std::env::temp_dir()))
}

/// Bundled resources: next to the installed exe, or in the repo while developing.
fn resource(rel: &str) -> PathBuf {
    if let Ok(dir) = app().path().resource_dir() {
        let p = dir.join(rel);
        if p.exists() {
            return p;
        }
    }
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    match rel {
        "ffmpeg.exe" => repo.join("vendor").join("ffmpeg.exe"),
        "wallpapers" => repo.join("assets").join("wallpapers"),
        other => repo.join(other),
    }
}

fn library_root() -> PathBuf {
    resource("wallpapers")
}

fn folders_file() -> PathBuf {
    data_dir().join("wallpaper-folders.json")
}

// ---------- windows ----------

fn browser_args() -> String {
    let mut args = String::from(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required \
         --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows",
    );
    if !STATE.lock().gpu_at_start {
        args.push_str(" --disable-gpu");
    }
    args
}

fn url(hash: &str) -> WebviewUrl {
    WebviewUrl::App(if hash.is_empty() { "index.html".into() } else { format!("index.html#{hash}").into() })
}

fn window(label: &str) -> Option<WebviewWindow> {
    app().get_webview_window(label)
}

fn hwnd_of(w: &WebviewWindow) -> Option<u64> {
    w.hwnd().ok().map(|h| h.0 as usize as u64)
}

fn emit_to<S: serde::Serialize + Clone>(label: &str, event: &str, payload: S) {
    let _ = app().emit_to(label, event, payload);
}

fn close(label: &str) {
    if let Some(w) = window(label) {
        let _ = w.destroy();
    }
}

fn allow_media(_: tauri::Webview, kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone | PermissionKind::Camera => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
    }
}

struct Float {
    focusable: bool,
    resizable: bool,
    /// Show and focus (the toolbar) instead of showing without activation.
    focus: bool,
}

/// Frameless, transparent, always-on-top window that never shows up in recordings.
/// `rect` is in physical pixels.
fn floating(label: &str, rect: win::Rect, hash: &str, opts: Float) -> Option<WebviewWindow> {
    close(label);
    let protect = std::env::var("ZINC_NO_PROTECT").is_err();
    let owner = label.to_string();
    let focus = opts.focus;
    let w = WebviewWindowBuilder::new(app(), label, url(hash))
        .title("Zinc Studio")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(opts.resizable)
        .always_on_top(true)
        .skip_taskbar(true)
        .focusable(opts.focusable)
        .focused(false)
        .visible(false)
        .content_protected(protect)
        .additional_browser_args(&browser_args())
        .on_permission_request(allow_media)
        .on_page_load(move |w, p| {
            if p.event() != PageLoadEvent::Finished {
                return;
            }
            if focus {
                let _ = w.show();
                let _ = w.set_focus();
            } else if let Some(h) = hwnd_of(&w) {
                win::show_inactive(h);
            }
            // Keep the toolbar above the pickers so the user can switch mode or cancel.
            if owner.starts_with("overlay") {
                if let Some(h) = window("toolbar").as_ref().and_then(hwnd_of) {
                    win::raise_topmost(h);
                }
            }
        })
        .build()
        .map_err(|e| log::error!("janela {label}: {e}"))
        .ok()?;
    let _ = w.set_position(PhysicalPosition::new(rect.x, rect.y));
    let _ = w.set_size(PhysicalSize::new(rect.w as u32, rect.h as u32));
    Some(w)
}

/// A DIP-sized rect placed by `place` on display `d`, in physical pixels.
fn sized(d: &win::Display, w: f64, h: f64) -> (i32, i32) {
    ((w * d.scale).round() as i32, (h * d.scale).round() as i32)
}

fn build_main() {
    let w = WebviewWindowBuilder::new(app(), "main", url(""))
        .title("Zinc Studio")
        .inner_size(1360.0, 860.0)
        .min_inner_size(1024.0, 680.0)
        .decorations(false)
        .background_color(tauri::window::Color(ZINC_950.0, ZINC_950.1, ZINC_950.2, 255))
        .visible(false)
        .center()
        .additional_browser_args(&browser_args())
        .on_permission_request(allow_media)
        .build();
    match w {
        Ok(w) => {
            let handle = w.clone();
            w.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    if !STATE.lock().quitting {
                        api.prevent_close();
                        let _ = handle.hide();
                    }
                }
            });
        }
        Err(e) => log::error!("janela principal: {e}"),
    }
}

fn show_main() {
    if let Some(w) = window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn hide_main() {
    if let Some(w) = window("main") {
        let _ = w.hide();
    }
}

const TOOLBAR_WIDTH: f64 = 920.0;
const TOOLBAR_HEIGHT: f64 = 84.0;

fn open_toolbar() {
    if let Some(w) = window("toolbar") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    hide_main();
    let d = win::display_near_cursor();
    let (w, h) = sized(&d, TOOLBAR_WIDTH, TOOLBAR_HEIGHT);
    let gap = (16.0 * d.scale) as i32;
    let rect = win::Rect { x: d.work.x + (d.work.w - w) / 2, y: d.work.y + d.work.h - h - gap, w, h };
    floating("toolbar", rect, "toolbar", Float { focusable: true, resizable: false, focus: true });
}

fn overlay_labels() -> Vec<String> {
    app().webview_windows().into_keys().filter(|l| l.starts_with("overlay")).collect()
}

fn close_overlays() {
    for l in overlay_labels() {
        close(&l);
    }
}

fn close_toolbar(show: bool) {
    close_overlays();
    close("toolbar");
    if show {
        show_main();
    }
}

fn open_pickers(mode: &str) {
    close_overlays();
    for (i, d) in win::displays().iter().enumerate() {
        floating(&format!("overlay-{i}"), d.bounds, &format!("overlay:{mode}:{}", d.id), Float { focusable: true, resizable: false, focus: false });
    }
}

fn toggle_notes() {
    if window("notes").is_some() {
        close("notes");
        return;
    }
    let d = win::display_near_cursor();
    let (w, h) = sized(&d, 380.0, 300.0);
    let m = (20.0 * d.scale) as i32;
    let rect = win::Rect { x: d.work.x + d.work.w - w - m, y: d.work.y + m, w, h };
    floating("notes", rect, "notes", Float { focusable: true, resizable: true, focus: false });
}

/// Darken everything around the area being recorded, so it is clear what is in the shot.
fn show_dim(d: &win::Display, c: &Crop) {
    if let Some(w) = floating("dim", d.bounds, &format!("dim:{}:{}:{}:{}", c.x, c.y, c.w, c.h), Float { focusable: false, resizable: false, focus: false }) {
        let _ = w.set_ignore_cursor_events(true);
    }
}

fn show_bar(d: &win::Display) {
    let (w, h) = sized(d, 400.0, 56.0);
    let gap = (24.0 * d.scale) as i32;
    let rect = win::Rect { x: d.work.x + (d.work.w - w) / 2, y: d.work.y + d.work.h - h - gap, w, h };
    floating("bar", rect, "bar", Float { focusable: true, resizable: false, focus: false });
}

async fn show_countdown(d: &win::Display, seconds: u32) {
    if seconds == 0 {
        return;
    }
    let (w, h) = sized(d, 220.0, 220.0);
    let rect = win::Rect { x: d.bounds.x + (d.bounds.w - w) / 2, y: d.bounds.y + (d.bounds.h - h) / 2, w, h };
    if let Some(win) = floating("countdown", rect, &format!("countdown:{seconds}"), Float { focusable: false, resizable: false, focus: false }) {
        let _ = win.set_ignore_cursor_events(true);
    }
    tokio::time::sleep(Duration::from_millis(seconds as u64 * 1000 + 300)).await;
    close("countdown");
}

fn open_quick_export(project_id: &str) {
    let d = win::display_near_cursor();
    let (w, h) = sized(&d, 384.0, 216.0);
    let m = (20.0 * d.scale) as i32;
    let rect = win::Rect { x: d.work.x + m, y: d.work.y + d.work.h - h - m, w, h };
    floating("quick", rect, &format!("quick:{project_id}"), Float { focusable: true, resizable: false, focus: false });
}

fn open_settings(tab: Option<String>) {
    let tab = tab.unwrap_or_else(|| "general".into());
    if let Some(w) = window("settings") {
        emit_to("settings", "settings:tab", tab);
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let w = WebviewWindowBuilder::new(app(), "settings", url(&format!("settings:{tab}")))
        .title("Configurações")
        .inner_size(780.0, 620.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .center()
        .background_color(tauri::window::Color(ZINC_950.0, ZINC_950.1, ZINC_950.2, 255))
        .additional_browser_args(&browser_args())
        .build();
    if let Ok(w) = w {
        w.on_window_event(|e| {
            if let WindowEvent::Destroyed = e {
                let mut s = STATE.lock();
                if s.shortcuts_suspended {
                    s.shortcuts_suspended = false;
                    drop(s);
                    apply_shortcuts();
                }
            }
        });
    }
}

fn show_on_launch() {
    if settings::get().open_on_launch == "projects" {
        close_toolbar(true);
    } else {
        open_toolbar();
    }
}

// ---------- recording ----------

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct RecordRequest {
    kind: String,
    source_id: Option<String>,
    display_id: Option<String>,
    crop: Option<Crop>,
    mic_id: String,
    camera_id: Option<String>,
    system_audio: bool,
    countdown: u32,
    highlight_area: bool,
    camera_height: Option<u32>,
}

async fn begin_recording(req: RecordRequest) {
    STATE.lock().last_request = Some(req.clone());
    let mut display = req.display_id.as_deref().map(win::display_by_id).unwrap_or_else(win::primary_display);
    let hwnd = if req.kind == "window" { req.source_id.as_deref().and_then(win::hwnd_of) } else { None };
    if req.kind == "window" {
        // Countdown, bar and tracking go to the monitor the window is on.
        display = match hwnd.and_then(win::window_rect) {
            Some(r) => win::display_at(r.x + r.w / 2, r.y + r.h / 2),
            None => win::display_near_cursor(),
        };
    }
    let screen_source = format!("screen:{}:0", display.id);
    let source_id = if req.kind == "window" { req.source_id.clone().unwrap_or_default() } else { screen_source.clone() };
    close_overlays();
    if let Some(t) = window("toolbar") {
        let _ = t.hide();
    }
    if let Some(h) = hwnd {
        win::focus_window(h);
    }
    if req.kind == "area" && req.highlight_area {
        if let Some(c) = &req.crop {
            show_dim(&display, c);
        }
    }
    show_countdown(&display, req.countdown).await;
    emit_to(
        "main",
        "record:start",
        json!({
            "kind": req.kind,
            "sourceId": source_id,
            "screenSourceId": screen_source,
            "displayId": display.id,
            "crop": req.crop,
            "micId": req.mic_id,
            "cameraId": req.camera_id.clone().unwrap_or_default(),
            "cameraHeight": req.camera_height.unwrap_or(1080),
            "systemAudio": req.system_audio,
            "size": { "width": display.bounds.w, "height": display.bounds.h },
        }),
    );
}

fn set_paused(paused: bool) {
    tracking::set_paused(paused);
    update_tray();
}

/// The bar keeps its own clock, so it pauses itself when it is up.
fn toggle_pause() {
    if !tracking::is_active() {
        return;
    }
    if window("bar").is_some() {
        emit_to("bar", "bar:toggle-pause", ());
    } else {
        set_paused(!tracking::is_paused());
    }
}

fn request_stop() {
    emit_to("main", "recording:stop", ());
}

fn request_cancel() {
    emit_to("main", "recording:cancel", ());
}

// ---------- shortcuts and tray ----------

/// "new recording" while idle, the recording controls only while recording, so they never
/// steal those keys from other apps the rest of the time.
fn apply_shortcuts() {
    let gs = app().global_shortcut();
    let _ = gs.unregister_all();
    if STATE.lock().shortcuts_suspended {
        return;
    }
    let ids: &[&str] = if tracking::is_active() { &["stop", "pause", "cancel"] } else { &["toolbar"] };
    let all = settings::get().shortcuts;
    for id in ids {
        let Some(acc) = all.get(*id).filter(|a| !a.is_empty()) else { continue };
        let id = id.to_string();
        let res = gs.on_shortcut(acc.as_str(), move |_, _, e| {
            if e.state != ShortcutState::Pressed {
                return;
            }
            match id.as_str() {
                "toolbar" => open_toolbar(),
                "stop" => request_stop(),
                "pause" => toggle_pause(),
                "cancel" => request_cancel(),
                _ => {}
            }
        });
        if let Err(e) = res {
            log::warn!("atalho {acc}: {e}");
        }
    }
}

/// Whether a shortcut can be registered: free, ours already, or taken by another program.
fn shortcut_status(acc: &str) -> &'static str {
    if acc.is_empty() {
        return "ok";
    }
    let Ok(sc) = acc.parse::<Shortcut>() else { return "invalid" };
    let gs = app().global_shortcut();
    if gs.is_registered(sc) {
        return "ok";
    }
    match gs.register(sc) {
        Ok(()) => {
            let _ = gs.unregister(sc);
            "ok"
        }
        Err(_) => "taken",
    }
}

fn update_tray() {
    let Some(tray) = app().tray_by_id("tray") else { return };
    let a = app();
    let build = || -> tauri::Result<Menu<tauri::Wry>> {
        let sep = PredefinedMenuItem::separator(a)?;
        let quit = MenuItem::with_id(a, "quit", "Sair", true, None::<&str>)?;
        if tracking::is_active() {
            let stop = MenuItem::with_id(a, "stop", "Parar gravação", true, None::<&str>)?;
            let pause = MenuItem::with_id(a, "pause", if tracking::is_paused() { "Retomar" } else { "Pausar" }, true, None::<&str>)?;
            let cancel = MenuItem::with_id(a, "cancel", "Descartar gravação", true, None::<&str>)?;
            Menu::with_items(a, &[&stop, &pause, &cancel, &sep, &quit])
        } else {
            let new = MenuItem::with_id(a, "new", "Nova gravação", true, None::<&str>)?;
            let projects = MenuItem::with_id(a, "projects", "Projetos", true, None::<&str>)?;
            let settings = MenuItem::with_id(a, "settings", "Configurações…", true, None::<&str>)?;
            Menu::with_items(a, &[&new, &projects, &settings, &sep, &quit])
        }
    };
    if let Ok(menu) = build() {
        let _ = tray.set_menu(Some(menu));
    }
    let _ = tray.set_tooltip(Some(if tracking::is_active() { "Zinc Studio: gravando (clique para parar)" } else { "Zinc Studio" }));
}

fn quit() {
    STATE.lock().quitting = true;
    app().exit(0);
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut b = TrayIconBuilder::with_id("tray").tooltip("Zinc Studio").show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.on_menu_event(|_, e| match e.id().as_ref() {
        "quit" => quit(),
        "stop" => request_stop(),
        "pause" => toggle_pause(),
        "cancel" => request_cancel(),
        "new" => open_toolbar(),
        "projects" => close_toolbar(true),
        "settings" => open_settings(None),
        _ => {}
    })
    .on_tray_icon_event(|_, e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
            // While recording (possibly without the control bar), a click stops it.
            if tracking::is_active() {
                request_stop();
            } else {
                open_toolbar();
            }
        }
    })
    .build(app)?;
    update_tray();
    Ok(())
}

// ---------- commands: capture toolbar and recording ----------

#[tauri::command]
async fn list_sources() -> Res<Vec<win::Source>> {
    tauri::async_runtime::spawn_blocking(win::list_sources).await.map_err(err)
}

#[tauri::command]
async fn main_hide() {
    hide_main();
}

#[tauri::command]
async fn toolbar_open() {
    open_toolbar();
}

/// X on the toolbar tucks the app into the tray; "Projetos" swaps to the main window.
#[tauri::command]
async fn toolbar_close() {
    close_toolbar(false);
}

#[tauri::command]
async fn projects_show() {
    close_toolbar(true);
}

/// Popovers grow the toolbar window upwards, keeping its bottom edge in place.
#[tauri::command]
async fn toolbar_resize(height: f64) {
    let Some(w) = window("toolbar") else { return };
    let (Ok(pos), Ok(size), Ok(scale)) = (w.outer_position(), w.outer_size(), w.scale_factor()) else { return };
    let h = (height * scale).round() as i32;
    let _ = w.set_position(PhysicalPosition::new(pos.x, pos.y + size.height as i32 - h));
    let _ = w.set_size(PhysicalSize::new(size.width, h as u32));
}

#[tauri::command]
async fn pick_start(mode: String) {
    open_pickers(&mode);
}

#[tauri::command]
async fn pick_cancel() {
    close_overlays();
    emit_to("toolbar", "pick:cancelled", ());
    if let Some(w) = window("toolbar") {
        let _ = w.set_focus();
    }
}

#[tauri::command]
async fn record_begin(req: RecordRequest) {
    begin_recording(req).await;
}

#[tauri::command]
async fn display_info(id: String) -> Value {
    let all = win::displays();
    let d = all.iter().find(|d| d.id == id).cloned().unwrap_or_else(win::primary_display);
    json!({ "name": win::monitor_name(&d.id), "count": all.len(), "width": d.bounds.w, "height": d.bounds.h, "primary": d.primary })
}

#[tauri::command]
async fn recording_started(display_id: String, started_at: f64) {
    let d = win::display_by_id(&display_id);
    tracking::start(d.clone(), started_at);
    control::publish("recording-started", json!({ "displayId": display_id, "startedAt": started_at }));
    if settings::get().show_recording_bar {
        show_bar(&d);
    }
    apply_shortcuts();
    update_tray();
}

#[tauri::command]
async fn recording_request_stop() {
    request_stop();
}

#[tauri::command]
async fn recording_request_cancel() {
    request_cancel();
}

/// Restart = discard what was recorded so far and run the same recording again.
#[tauri::command]
async fn recording_request_restart() {
    STATE.lock().restart_pending = true;
    request_cancel();
}

/// Paused stretches keep recording; they are logged and start out cut in the editor.
#[tauri::command]
async fn recording_pause(paused: bool) {
    set_paused(paused);
}

#[tauri::command]
async fn recording_finished() -> Value {
    let data = tracking::stop();
    apply_shortcuts();
    update_tray();
    close("bar");
    close("dim");
    let (restart, req) = {
        let mut s = STATE.lock();
        let r = (s.restart_pending, s.last_request.clone());
        s.restart_pending = false;
        r
    };
    match (restart, req) {
        (true, Some(mut req)) => {
            req.countdown = req.countdown.max(3);
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(300)).await;
                begin_recording(req).await;
            });
        }
        // With the mini player on, the main window stays hidden until "Editar".
        _ => close_toolbar(!settings::get().show_quick_export && !STATE.lock().cli_quiet),
    }
    data
}

#[tauri::command]
async fn notes_toggle() {
    toggle_notes();
}

// ---------- commands: native capture ----------

#[tauri::command]
async fn native_start(display_id: String, crop: Option<Crop>, window_source_id: Option<String>, system_audio: Option<bool>) -> Res<Option<Value>> {
    let display = win::display_by_id(&display_id);
    let hwnd = window_source_id.as_deref().and_then(win::hwnd_of);
    let rect = hwnd.and_then(win::window_rect);
    // Without the window's frame the pointer cannot be placed.
    if window_source_id.is_some() && rect.is_none() {
        return Err("a janela escolhida não está mais aberta".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let dir = project_dir(&id)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let out = dir.join("screen.mp4");
    // Closing the recorded window ends the recording like the stop button.
    let started = capture::start(capture::StartOptions { display: &display, crop, hwnd, out: &out }, request_stop).await;
    let capture = match started {
        Ok(Some(c)) => c,
        Ok(None) => {
            let _ = std::fs::remove_dir_all(&dir);
            control::publish("recording-error", json!({ "message": "monitor não encontrado para a captura nativa" }));
            return Err("monitor não encontrado para a captura nativa".into());
        }
        Err(e) => {
            log::error!("{e}");
            let _ = std::fs::remove_dir_all(&dir);
            let msg = e.lines().next().unwrap_or("captura nativa falhou").to_string();
            control::publish("recording-error", json!({ "message": msg }));
            return Err(msg);
        }
    };
    let window_track = match (hwnd, rect) {
        (Some(h), Some(r)) => win::captured_rect(h, capture.size.unwrap_or((r.w, r.h))).map(|(kind, at)| {
            let (w, hh) = capture.size.unwrap_or((at.w, at.h));
            tracking::WindowTrack { hwnd: h, kind, x: at.x, y: at.y, w, h: hh }
        }),
        _ => None,
    };
    tracking::set_window(window_track);
    let loopback = if system_audio.unwrap_or(false) {
        loopback::start(dir.join("system.wav")).map_err(|e| log::error!("áudio do sistema indisponível: {e}")).ok()
    } else {
        None
    };
    let started_at = capture.started_at;
    let drags_clean = tracking::hide_cursor_while_moving();
    STATE.lock().native = Some(Native { capture: Arc::new(capture), id, dir, drags_clean, loopback, system_started: None });
    Ok(Some(json!({ "startedAt": started_at })))
}

/// Stops the grab and the system audio; the capture stays around for save or discard.
async fn stop_native() -> Option<Arc<NativeCapture>> {
    tracking::stop_cursor_hiding();
    let (capture, lb) = {
        let mut s = STATE.lock();
        let n = s.native.as_mut()?;
        (n.capture.clone(), n.loopback.take())
    };
    capture.stop().await;
    if let Some(lb) = lb {
        let started = tauri::async_runtime::spawn_blocking(move || lb.finish()).await.ok().flatten();
        if let Some(n) = STATE.lock().native.as_mut() {
            n.system_started = started;
        }
    }
    Some(capture)
}

#[tauri::command]
async fn native_stop() {
    stop_native().await;
}

#[tauri::command]
async fn native_discard() {
    stop_native().await;
    let n = STATE.lock().native.take();
    if let Some(n) = n {
        let _ = tokio::fs::remove_dir_all(&n.dir).await;
        control::publish("recording-discarded", json!({ "id": n.id }));
    }
}

/// The recorder gave up before or while recording (microphone refused, capture failed).
#[tauri::command]
async fn recording_failed(message: String) {
    STATE.lock().cli_quiet = false;
    control::publish("recording-error", json!({ "message": message }));
}

/// The main window registered its listeners: the CLI can start recordings and exports.
#[tauri::command]
async fn main_ready() {
    control::set_ready();
}

/// The webcam track is recorded by MediaRecorder; a stream copy makes it seekable.
async fn save_webcam(dir: &Path, webcam: Option<PathBuf>) -> Res<()> {
    let Some(src) = webcam else { return Ok(()) };
    let raw = dir.join("webcam-raw.webm");
    move_file(&src, &raw)?;
    ffmpeg::run_quiet(vec!["-i".into(), path_s(&raw), "-c".into(), "copy".into(), path_s(&dir.join("webcam.webm"))]).await?;
    let _ = std::fs::remove_file(raw);
    Ok(())
}

fn move_file(from: &Path, to: &Path) -> Res<()> {
    if std::fs::rename(from, to).is_err() {
        std::fs::copy(from, to).map_err(err)?;
        let _ = std::fs::remove_file(from);
    }
    Ok(())
}

fn path_s(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

/// Thumbnail + project.json for a freshly recorded video.
async fn finish_project(id: &str, video_file: &str, meta: Value) -> Res<Value> {
    let dir = project_dir(id)?;
    let thumb = dir.join("thumb.jpg");
    let vf = match meta.get("crop").filter(|c| !c.is_null()) {
        Some(c) => format!(
            "crop=iw*{}:ih*{}:iw*{}:ih*{},scale=480:-2",
            c["w"].as_f64().unwrap_or(1.0),
            c["h"].as_f64().unwrap_or(1.0),
            c["x"].as_f64().unwrap_or(0.0),
            c["y"].as_f64().unwrap_or(0.0)
        ),
        None => "scale=480:-2".into(),
    };
    let made = ffmpeg::run_quiet(
        ["-ss", "0.5", "-i", &path_s(&dir.join(video_file)), "-frames:v", "1", "-vf", &vf, "-q:v", "4", &path_s(&thumb)].iter().map(|s| s.to_string()).collect(),
    )
    .await;
    // A very short clip has no frame at 0.5 s: no thumbnail.
    let thumbnail = made.ok().and_then(|_| std::fs::read(&thumb).ok()).map(|b| {
        use base64::Engine;
        format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b))
    });
    let mut project = Map::new();
    project.insert("id".into(), json!(id));
    project.insert("createdAt".into(), json!(now_ms() as u64));
    project.insert("edits".into(), Value::Null);
    if let Some(t) = thumbnail {
        project.insert("thumbnail".into(), json!(t));
    }
    project.insert("videoFile".into(), json!(video_file));
    if let Value::Object(m) = meta {
        project.extend(m);
    }
    let project = Value::Object(project);
    std::fs::write(dir.join("project.json"), serde_json::to_string(&project).unwrap()).map_err(err)?;
    Ok(project)
}

#[tauri::command]
async fn native_save(audio: Option<String>, audio_offset: f64, meta: Value, webcam: Option<String>) -> Res<Value> {
    let saved = native_save_inner(audio, audio_offset, meta, webcam).await;
    match &saved {
        Ok(p) => control::publish("recording-saved", p.clone()),
        Err(e) => control::publish("recording-error", json!({ "message": e })),
    }
    saved
}

async fn native_save_inner(audio: Option<String>, audio_offset: f64, meta: Value, webcam: Option<String>) -> Res<Value> {
    let audio = uploads::take(&audio);
    let webcam = uploads::take(&webcam);
    let n = STATE.lock().native.take().ok_or("nenhuma captura nativa em andamento")?;
    save_webcam(&n.dir, webcam).await?;
    let screen = n.dir.join("screen.mp4");
    let video = n.dir.join("video.mp4");
    let system = n.system_started.map(|at| (n.dir.join("system.wav"), ((at - n.capture.started_at) / 1000.0).max(0.0)));
    let mic = audio.map(|src| {
        let f = n.dir.join("audio.webm");
        let _ = move_file(&src, &f);
        (f, audio_offset.max(0.0))
    });
    let tracks: Vec<(PathBuf, f64)> = mic.into_iter().chain(system).collect();
    if tracks.is_empty() {
        // The capture is a fragmented MP4; a stream copy turns it into a regular, seekable one.
        let args = ["-i", &path_s(&screen), "-c", "copy", "-movflags", "+faststart", &path_s(&video)];
        ffmpeg::run_quiet(args.iter().map(|s| s.to_string()).collect()).await?;
        let _ = std::fs::remove_file(&screen);
    } else {
        // Each track started a moment after the first grabbed frame; delay it into place.
        let mut args = vec!["-i".to_string(), path_s(&screen)];
        let mut filter = vec![];
        for (i, (file, offset)) in tracks.iter().enumerate() {
            args.extend(["-i".into(), path_s(file)]);
            let ms = (offset * 1000.0).round() as i64;
            filter.push(format!("[{}:a]aresample=48000,adelay={ms}:all=1[a{i}]", i + 1));
        }
        let out = if tracks.len() > 1 {
            let ins: String = (0..tracks.len()).map(|i| format!("[a{i}]")).collect();
            filter.push(format!("{ins}amix=inputs={}:duration=longest:normalize=0[aout]", tracks.len()));
            "[aout]".to_string()
        } else {
            "[a0]".to_string()
        };
        args.extend(["-filter_complex".into(), filter.join(";"), "-map".into(), "0:v".into(), "-map".into(), out]);
        args.extend(["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart"].iter().map(|s| s.to_string()));
        args.push(path_s(&video));
        ffmpeg::run_quiet(args).await?;
        for (f, _) in &tracks {
            let _ = std::fs::remove_file(f);
        }
        let _ = std::fs::remove_file(&screen);
    }
    let mut meta = meta;
    if let Value::Object(m) = &mut meta {
        m.insert("dragsClean".into(), json!(n.drags_clean));
    }
    finish_project(&n.id, "video.mp4", meta).await
}

// ---------- commands: projects ----------

fn read_json(file: &Path) -> Res<Value> {
    serde_json::from_str(&std::fs::read_to_string(file).map_err(err)?).map_err(err)
}

#[tauri::command]
async fn project_import(window: WebviewWindow) -> Res<Option<Value>> {
    let picked = app()
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Criar projeto a partir de vídeo")
        .add_filter("Vídeos", &["mp4", "webm", "mov", "mkv", "avi", "m4v"])
        .blocking_pick_file();
    let Some(src) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let id = uuid::Uuid::new_v4().to_string();
    let dir = project_dir(&id)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let result = async {
        let file = if ext == "webm" { "video.webm" } else { "video.mp4" };
        if matches!(ext.as_str(), "mp4" | "webm" | "m4v") {
            std::fs::copy(&src, dir.join(file)).map_err(err)?;
        } else {
            // Other containers may hold codecs WebView2 cannot play; normalize to H.264.
            let args = ["-i", &path_s(&src), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", &path_s(&dir.join(file))];
            ffmpeg::run_quiet(args.iter().map(|s| s.to_string()).collect()).await?;
        }
        let info = ffmpeg::probe(&dir.join(file)).await;
        let name = src.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        finish_project(
            &id,
            file,
            json!({
                "name": name, "duration": info.duration, "tracked": false, "cursor": [], "clicks": [], "crop": null,
                "display": { "width": info.width, "height": info.height, "scaleFactor": 1 },
            }),
        )
        .await
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    result.map(Some)
}

#[tauri::command]
async fn project_list() -> Res<Vec<Value>> {
    let _ = std::fs::create_dir_all(projects_dir());
    let mut list = vec![];
    let mut seen = std::collections::HashSet::new();
    for root in project_roots() {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        for e in entries.flatten() {
            let id = e.file_name().to_string_lossy().to_string();
            if seen.contains(&id) {
                continue;
            }
            // Incomplete project folders, or not a project at all, are skipped.
            let Ok(p) = read_json(&e.path().join("project.json")) else { continue };
            seen.insert(id);
            list.push(json!({ "id": p["id"], "name": p["name"], "createdAt": p["createdAt"], "duration": p["duration"], "thumbnail": p["thumbnail"] }));
        }
    }
    list.sort_by(|a, b| b["createdAt"].as_f64().unwrap_or(0.0).total_cmp(&a["createdAt"].as_f64().unwrap_or(0.0)));
    Ok(list)
}

/// Wallpaper images are resolved on load instead of being stored in the project, so
/// project.json stays a few kilobytes even with a 5K wallpaper picked.
fn hydrate_wallpaper(mut project: Value) -> Value {
    let Some(edits) = project.get_mut("edits").and_then(|e| e.as_object_mut()) else { return project };
    let custom = edits.get("background").and_then(|b| b.as_str()) == Some("custom");
    let wallpaper = edits.get("bgWallpaper").and_then(|b| b.as_str()).map(String::from);
    let has_image = edits.get("customBackground").map(|c| !c.is_null()).unwrap_or(false);
    if let (true, Some(wp), false) = (custom, wallpaper, has_image) {
        match wallpapers::image_for_project(&library_root(), &wp) {
            Ok(img) => {
                edits.insert("customBackground".into(), json!(img));
            }
            Err(_) => {
                // The wallpaper was moved or deleted: keep the project, plain background.
                edits.insert("background".into(), json!("zinc"));
                edits.insert("customBackground".into(), Value::Null);
            }
        }
    }
    project
}

#[tauri::command]
async fn project_load(id: String) -> Res<Value> {
    let dir = project_dir(&id)?;
    let project = read_json(&dir.join("project.json"))?;
    let project = tauri::async_runtime::spawn_blocking(move || hydrate_wallpaper(project)).await.map_err(err)?;
    let file = project["videoFile"].as_str().unwrap_or("video.webm").to_string();
    let mime = if file.ends_with(".mp4") { "video/mp4" } else { "video/webm" };
    Ok(json!({ "project": project, "videoFile": file, "mime": mime }))
}

/// Waveform of a project's video or music, computed here so the webview never decodes it whole.
#[tauri::command]
async fn project_peaks(id: String, name: String, buckets: Option<usize>) -> Res<Option<Vec<f32>>> {
    let base = Path::new(&name).file_name().ok_or("arquivo inválido")?.to_owned();
    Ok(media::peaks(&project_dir(&id)?.join(base), buckets.unwrap_or(4000).clamp(1, 20_000)).await)
}

/// Media a project uses (its video, webcam, background music), read back by file name.
#[tauri::command]
async fn project_read_file(id: String, name: String) -> Res<tauri::ipc::Response> {
    let base = Path::new(&name).file_name().ok_or("arquivo inválido")?.to_owned();
    let data = tokio::fs::read(project_dir(&id)?.join(base)).await.map_err(err)?;
    Ok(tauri::ipc::Response::new(data))
}

#[tauri::command]
async fn project_update(id: String, patch: Value) -> Res<()> {
    let file = project_dir(&id)?.join("project.json");
    let mut project = read_json(&file)?;
    let mut patch = patch;
    // The image behind a wallpaper is reloaded from the wallpaper itself, so it is not written out.
    if let Some(edits) = patch.get_mut("edits").and_then(|e| e.as_object_mut()) {
        let has_wp = edits.get("bgWallpaper").map(|v| v.as_str().is_some_and(|s| !s.is_empty())).unwrap_or(false);
        if has_wp {
            edits.insert("customBackground".into(), Value::Null);
        }
    }
    if let (Some(p), Value::Object(m)) = (project.as_object_mut(), patch) {
        p.extend(m);
    }
    std::fs::write(file, serde_json::to_string(&project).unwrap()).map_err(err)
}

/// Recycle Bin rather than a hard delete, so a stray click can be undone.
#[tauri::command]
async fn project_delete(id: String) -> Res<()> {
    let dir = project_dir(&id)?;
    tauri::async_runtime::spawn_blocking(move || trash::delete(dir)).await.map_err(err)?.map_err(err)
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let target = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &target)?;
        } else {
            std::fs::copy(e.path(), target)?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn project_duplicate(id: String) -> Res<()> {
    let copy = uuid::Uuid::new_v4().to_string();
    let (from, to) = (project_dir(&id)?, project_dir(&copy)?);
    let to2 = to.clone();
    tauri::async_runtime::spawn_blocking(move || copy_dir(&from, &to2)).await.map_err(err)?.map_err(err)?;
    let file = to.join("project.json");
    let mut p = read_json(&file)?;
    let name = format!("{} (cópia)", p["name"].as_str().unwrap_or(""));
    p["id"] = json!(copy);
    p["name"] = json!(name);
    p["createdAt"] = json!(now_ms() as u64);
    std::fs::write(file, serde_json::to_string(&p).unwrap()).map_err(err)
}

#[tauri::command]
async fn project_folder(id: String) -> Res<()> {
    app().opener().open_path(path_s(&project_dir(&id)?), None::<&str>).map_err(err)
}

#[tauri::command]
async fn project_attach(window: WebviewWindow, id: String) -> Res<Option<Value>> {
    let picked = app()
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Escolher música de fundo")
        .add_filter("Áudio", &["mp3", "wav", "m4a", "aac", "ogg", "flac"])
        .blocking_pick_file();
    let Some(src) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let ext = src.extension().map(|e| format!(".{}", e.to_string_lossy().to_lowercase())).unwrap_or_default();
    let file = format!("music-{}{ext}", &uuid::Uuid::new_v4().to_string()[..8]);
    std::fs::copy(&src, project_dir(&id)?.join(&file)).map_err(err)?;
    Ok(Some(json!({ "file": file, "name": src.file_name().map(|n| n.to_string_lossy().to_string()) })))
}

// ---------- commands: export ----------

fn ext_for(format: &str) -> &'static str {
    if format == "gif" {
        "gif"
    } else {
        "mp4"
    }
}

fn save_dialog(window: &WebviewWindow, default: PathBuf, ext: &str) -> Option<String> {
    let mut d = app().dialog().file().set_parent(window);
    if let Some(dir) = default.parent() {
        d = d.set_directory(dir);
    }
    if let Some(name) = default.file_name() {
        d = d.set_file_name(name.to_string_lossy());
    }
    d = if ext == "gif" { d.add_filter("GIF", &["gif"]) } else if ext == "png" { d.add_filter("PNG", &["png"]) } else { d.add_filter("MP4", &["mp4"]) };
    d.blocking_save_file().and_then(|p| p.into_path().ok()).map(|p| path_s(&p))
}

#[tauri::command]
async fn export_choose(window: WebviewWindow, name: String, format: String) -> Option<String> {
    let ext = ext_for(&format);
    if let Ok(p) = std::env::var("ZINC_EXPORT_PATH") {
        return Some(format!("{p}.{ext}"));
    }
    save_dialog(&window, videos_dir().join(format!("{name}.{ext}")), ext)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Music {
    file: String,
    volume: f64,
    fade: bool,
    /// Where the song sits in the edited video, in seconds, and how far into it it begins.
    #[serde(default)]
    start: f64,
    #[serde(default)]
    end: Option<f64>,
    #[serde(default)]
    offset: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncodeOptions {
    fps: f64,
    duration: f64,
    quality: String,
    gif_loop: bool,
    volume: f64,
    noise_reduction: bool,
    normalize_audio: bool,
    music: Option<Music>,
    format: String,
}

#[tauri::command]
async fn export_encode(window: WebviewWindow, webm: String, out: String, project_id: String, opts: EncodeOptions) -> Res<String> {
    let tmp = uploads::take(&Some(webm)).ok_or("exportação sem vídeo")?;
    let label = window.label().to_string();
    let duration = opts.duration.max(0.001);
    let progress = move |s: f64| emit_to(&label, "export:progress", (s / duration).min(1.0));
    let tmp_s = path_s(&tmp);
    let result = async {
        if out.to_lowercase().ends_with(".gif") {
            let (h, fps) = match opts.quality.as_str() {
                "studio" => (720, 24.0),
                "social" => (540, 20.0),
                _ => (360, 12.0),
            };
            let vf = format!(
                "fps={},scale=-2:'min({h},ih)':flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a",
                opts.fps.min(fps)
            );
            let args = ["-i", &tmp_s, "-vf", &vf, "-loop", if opts.gif_loop { "0" } else { "-1" }, &out];
            ffmpeg::run(args.iter().map(|s| s.to_string()).collect(), progress).await?;
            return Ok(());
        }
        // Audio: the recording's own track (volume, noise reduction, leveling) plus optional music.
        let mut voice = vec![format!("volume={:.2}", opts.volume)];
        if opts.noise_reduction {
            voice.extend(["afftdn=nf=-25".into(), "highpass=f=80".into()]);
        }
        // loudnorm upsamples to 192 kHz internally; bring it back to 48 kHz.
        if opts.normalize_audio {
            voice.extend(["loudnorm=I=-16:TP=-1.5:LRA=11".into(), "aresample=48000".into()]);
        }
        let mut args: Vec<String> = vec!["-i".into(), tmp_s.clone()];
        let mut filter = format!("[0:a]{}[voice]", voice.join(","));
        let mut audio_out = "[voice]".to_string();
        if let Some(m) = &opts.music {
            let file = Path::new(&m.file).file_name().ok_or("música inválida")?;
            args.extend(["-stream_loop".into(), "-1".into(), "-i".into(), path_s(&project_dir(&project_id)?.join(file))]);
            // The song plays from `offset` for as long as its block lasts, placed at `start`.
            let end = m.end.unwrap_or(opts.duration).min(opts.duration);
            let len = (end - m.start).max(0.05);
            let mut music = vec![
                format!("atrim=start={:.3}:duration={len:.3}", m.offset.max(0.0)),
                "asetpts=PTS-STARTPTS".into(),
                format!("volume={:.2}", m.volume),
            ];
            if m.fade {
                let fin = (len / 4.0).min(1.0);
                let fout = (len / 3.0).min(2.0);
                music.extend([format!("afade=t=in:d={fin:.3}"), format!("afade=t=out:st={:.3}:d={fout:.3}", len - fout)]);
            }
            if m.start > 0.0 {
                music.push(format!("adelay={}:all=1", (m.start * 1000.0).round() as i64));
            }
            filter += &format!(";[1:a]{}[music];[voice][music]amix=inputs=2:duration=first:normalize=0[mix]", music.join(","));
            audio_out = "[mix]".into();
        }
        let crf = match opts.quality.as_str() {
            "studio" => 16,
            "social" => 20,
            _ => 26,
        };
        let video: Vec<String> = if opts.format == "hevc" {
            ["-c:v", "libx265", "-preset", "medium", "-crf", &(crf + 4).to_string(), "-tag:v", "hvc1"].iter().map(|s| s.to_string()).collect()
        } else {
            ["-c:v", "libx264", "-preset", "medium", "-crf", &crf.to_string()].iter().map(|s| s.to_string()).collect()
        };
        args.extend(["-filter_complex".into(), filter, "-map".into(), "0:v".into(), "-map".into(), audio_out]);
        args.extend(video);
        args.extend(["-pix_fmt".into(), "yuv420p".into(), "-r".into(), opts.fps.to_string(), "-c:a".into(), "aac".into()]);
        args.extend(["-b:a".into(), if opts.quality == "web" { "128k".into() } else { "192k".into() }, "-movflags".into(), "+faststart".into(), out.clone()]);
        ffmpeg::run(args, progress).await?;
        Ok::<(), String>(())
    }
    .await;
    let _ = std::fs::remove_file(&tmp);
    result.map(|_| out)
}

fn decode_data_url(data_url: &str) -> Res<Vec<u8>> {
    use base64::Engine;
    let b64 = data_url.split_once(',').map(|(_, b)| b).ok_or("imagem inválida")?;
    base64::engine::general_purpose::STANDARD.decode(b64).map_err(err)
}

#[tauri::command]
async fn image_save(window: WebviewWindow, name: String, data_url: String) -> Res<Option<String>> {
    let pics = app().path().picture_dir().unwrap_or_else(|_| std::env::temp_dir());
    let Some(path) = save_dialog(&window, pics.join(format!("{name}.png")), "png") else { return Ok(None) };
    std::fs::write(&path, decode_data_url(&data_url)?).map_err(err)?;
    Ok(Some(path))
}

#[tauri::command]
async fn image_copy(data_url: String) -> Res<()> {
    let bytes = decode_data_url(&data_url)?;
    let img = image::load_from_memory(&bytes).map_err(err)?.to_rgba8();
    let (w, h) = img.dimensions();
    tauri::async_runtime::spawn_blocking(move || {
        arboard::Clipboard::new()
            .and_then(|mut c| c.set_image(arboard::ImageData { width: w as usize, height: h as usize, bytes: img.into_raw().into() }))
            .map_err(err)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
async fn shell_reveal(path: String) -> Res<()> {
    app().opener().reveal_item_in_dir(path).map_err(err)
}

// ---------- commands: wallpapers ----------

#[tauri::command]
async fn wallpapers_list() -> Res<Vec<wallpapers::Group>> {
    let (lib, folders) = (library_root(), folders_file());
    tauri::async_runtime::spawn_blocking(move || wallpapers::list(&lib, &folders)).await.map_err(err)
}

#[tauri::command]
async fn wallpapers_add_folder(window: WebviewWindow) {
    let picked = app().dialog().file().set_parent(&window).set_title("Escolher pasta de wallpapers").blocking_pick_folder();
    let Some(dir) = picked.and_then(|p| p.into_path().ok()) else { return };
    let dir = path_s(&dir);
    let mut folders = wallpapers::folders(&folders_file());
    if !folders.contains(&dir) {
        folders.push(dir);
        wallpapers::save_folders(&folders_file(), &folders);
    }
}

#[tauri::command]
async fn wallpapers_remove_folder(dir: String) {
    let folders: Vec<String> = wallpapers::folders(&folders_file()).into_iter().filter(|f| *f != dir).collect();
    wallpapers::save_folders(&folders_file(), &folders);
}

#[tauri::command]
async fn wallpapers_load(file: String) -> Res<String> {
    let lib = library_root();
    tauri::async_runtime::spawn_blocking(move || wallpapers::image(&lib, &file)).await.map_err(err)?
}

// ---------- commands: settings ----------

fn settings_state() -> Value {
    let s = settings::get();
    let status: Map<String, Value> = s.shortcuts.iter().map(|(id, acc)| (id.clone(), json!(shortcut_status(acc)))).collect();
    json!({
        "settings": s,
        "defaults": { "projectsDir": path_s(&default_projects_dir()), "exportDir": path_s(&app().path().video_dir().unwrap_or_default()) },
        "version": app().package_info().version.to_string(),
        "isDev": cfg!(debug_assertions),
        // GPU acceleration only changes on the next launch.
        "restartNeeded": s.gpu_acceleration != STATE.lock().gpu_at_start,
        "shortcutStatus": status,
    })
}

fn broadcast_settings() -> Value {
    let state = settings_state();
    let _ = app().emit("settings:changed", state.clone());
    state
}

fn apply_login_item() {
    // A dev run would register the debug binary.
    if cfg!(debug_assertions) {
        return;
    }
    use tauri_plugin_autostart::ManagerExt;
    let a = app().autolaunch();
    let _ = if settings::get().launch_at_login { a.enable() } else { a.disable() };
}

/// Change the projects folder, keeping the old one listed so its projects do not vanish.
fn set_projects_dir(dir: Option<String>) {
    let old = path_s(&projects_dir());
    let default = path_s(&default_projects_dir());
    let next = dir.filter(|d| Path::new(d) != Path::new(&default));
    let target = next.clone().unwrap_or_else(|| default.clone());
    let mut past = settings::get().past_project_dirs;
    if !past.contains(&old) {
        past.push(old);
    }
    past.retain(|d| *d != target && *d != default);
    settings::patch(&json!({ "projectsDir": next, "pastProjectDirs": past }));
}

#[tauri::command]
async fn settings_open(tab: Option<String>) {
    open_settings(tab);
}

#[tauri::command]
async fn settings_get() -> Value {
    settings_state()
}

#[tauri::command]
async fn settings_set(patch: Value) -> Value {
    let mut patch = patch;
    if let Some(m) = patch.as_object_mut() {
        m.remove("projectsDir");
        m.remove("pastProjectDirs");
    }
    let next = settings::patch(&patch);
    let has = |k: &str| patch.get(k).is_some();
    if has("launchAtLogin") {
        apply_login_item();
    }
    if has("hardwareEncoding") {
        capture::set_hardware_encoding(next.hardware_encoding);
    }
    if has("shortcuts") {
        apply_shortcuts();
    }
    broadcast_settings()
}

#[tauri::command]
async fn settings_choose_dir(window: WebviewWindow, kind: String) -> Value {
    let projects = kind == "projects";
    let start = if projects { projects_dir() } else { videos_dir() };
    let picked = app()
        .dialog()
        .file()
        .set_parent(&window)
        .set_title(if projects { "Salvar novos projetos em" } else { "Exportar vídeos para" })
        .set_directory(start)
        .blocking_pick_folder();
    let Some(dir) = picked.and_then(|p| p.into_path().ok()) else { return settings_state() };
    if projects {
        set_projects_dir(Some(path_s(&dir)));
    } else {
        settings::patch(&json!({ "exportDir": path_s(&dir) }));
    }
    broadcast_settings()
}

#[tauri::command]
async fn settings_default_dir(kind: String) -> Value {
    if kind == "projects" {
        set_projects_dir(None);
    } else {
        settings::patch(&json!({ "exportDir": null }));
    }
    broadcast_settings()
}

#[tauri::command]
async fn settings_open_dir(kind: String) -> Res<()> {
    let dir = match kind.as_str() {
        "projects" => projects_dir(),
        "export" => videos_dir(),
        _ => data_dir(),
    };
    std::fs::create_dir_all(&dir).map_err(err)?;
    app().opener().open_path(path_s(&dir), None::<&str>).map_err(err)
}

#[tauri::command]
async fn settings_reset() -> Value {
    set_projects_dir(None);
    let past = settings::get().past_project_dirs;
    let mut defaults = serde_json::to_value(settings::Settings::default()).unwrap();
    defaults["pastProjectDirs"] = json!(past);
    settings::patch(&defaults);
    apply_login_item();
    capture::set_hardware_encoding(settings::get().hardware_encoding);
    apply_shortcuts();
    broadcast_settings()
}

async fn diagnostics() -> String {
    use sysinfo::System;
    let mut sys = System::new();
    sys.refresh_cpu_all();
    sys.refresh_memory();
    let displays: Vec<String> = win::displays()
        .iter()
        .map(|d| {
            let name = win::monitor_name(&d.id).unwrap_or_else(|| d.id.clone());
            format!("  {} · {}×{} a {}%{}", name, d.bounds.w, d.bounds.h, (d.scale * 100.0).round(), if d.primary { " (principal)" } else { "" })
        })
        .collect();
    let ffmpeg = ffmpeg::path();
    let s = settings::get();
    let mut lines = vec![
        format!("Zinc Studio {}{}", app().package_info().version, if cfg!(debug_assertions) { " (desenvolvimento)" } else { "" }),
        format!("Tauri {} · WebView2 {}", tauri::VERSION, tauri::webview_version().unwrap_or_else(|_| "?".into())),
        format!("Sistema: {}", System::long_os_version().unwrap_or_default()),
        format!("CPU: {} × {}", sys.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_else(|| "?".into()), sys.cpus().len()),
        format!("Memória: {:.1} GB", sys.total_memory() as f64 / 1024f64.powi(3)),
        format!("Aceleração da interface: {}", if STATE.lock().gpu_at_start { "ligada" } else { "desligada" }),
        format!("Encoder da gravação: {}{}", capture::encoder_in_use().await, if s.hardware_encoding { "" } else { " (hardware desligado nas configurações)" }),
        format!("ffmpeg: {}{}", path_s(&ffmpeg), if ffmpeg.exists() { "" } else { " (não encontrado)" }),
        "Telas:".into(),
    ];
    lines.extend(displays);
    lines.join("\n")
}

#[tauri::command]
async fn settings_diagnostics() -> Res<String> {
    let text = diagnostics().await;
    let t = text.clone();
    tauri::async_runtime::spawn_blocking(move || arboard::Clipboard::new().and_then(|mut c| c.set_text(t)).map_err(err)).await.map_err(err)??;
    Ok(text)
}

#[tauri::command]
async fn settings_relaunch() {
    STATE.lock().quitting = true;
    app().restart();
}

#[tauri::command]
async fn shortcuts_suspend(on: bool) -> Value {
    STATE.lock().shortcuts_suspended = on;
    apply_shortcuts();
    if on {
        Value::Null
    } else {
        settings_state()["shortcutStatus"].clone()
    }
}

// ---------- commands: mini player with quick export ----------

/// Puts a file on the clipboard the way Explorer does, so chats paste it as an attachment.
async fn copy_file_to_clipboard(file: &str) -> Res<()> {
    let mut cmd = tokio::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", &format!("Set-Clipboard -LiteralPath '{}'", file.replace('\'', "''"))]);
    #[cfg(windows)]
    cmd.creation_flags(ffmpeg::CREATE_NO_WINDOW);
    let status = cmd.status().await.map_err(err)?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Set-Clipboard saiu com código {}", status.code().unwrap_or(-1)))
    }
}

/// The recorder (main window) has saved the project: show the mini player.
#[tauri::command]
async fn project_recorded(id: Option<String>) {
    if std::mem::take(&mut STATE.lock().cli_quiet) {
        return;
    }
    if !settings::get().show_quick_export {
        return;
    }
    if let Some(id) = id {
        open_quick_export(&id);
    }
}

/// The export itself runs in the editor, which is already loaded (hidden) in the main window.
#[tauri::command]
async fn quick_export(window: WebviewWindow, project_id: String, name: String, kind: String, opts: Value) -> Res<Option<String>> {
    let ext = ext_for(opts["format"].as_str().unwrap_or("mp4"));
    let safe: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) { '-' } else { c }).collect();
    let safe = if safe.trim().is_empty() { "Zinc Studio".to_string() } else { safe };
    let out = if kind == "copy" {
        let dir = std::env::temp_dir().join("Zinc Studio").join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).map_err(err)?;
        let out = path_s(&dir.join(format!("{safe}.{ext}")));
        STATE.lock().quick_copy = Some(out.clone());
        out
    } else {
        let Some(out) = save_dialog(&window, videos_dir().join(format!("{safe}.{ext}")), ext) else { return Ok(None) };
        STATE.lock().quick_copy = None;
        out
    };
    emit_to("main", "quick:run", json!({ "projectId": project_id, "out": out, "opts": opts }));
    Ok(Some(out))
}

#[tauri::command]
async fn quick_cancel() {
    emit_to("main", "quick:cancel", ());
}

#[tauri::command]
async fn quick_report(kind: String, data: Value) {
    control::publish(if kind == "progress" { "export-progress" } else { "export-done" }, data.clone());
    if kind == "progress" {
        emit_to("quick", "quick:progress", data);
        return;
    }
    let mut result = data.clone();
    let out = data["out"].as_str().map(String::from);
    let copy = STATE.lock().quick_copy.clone();
    if let (Some(out), Some(copy)) = (out, copy) {
        if out == copy {
            match copy_file_to_clipboard(&out).await {
                Ok(()) => result["copied"] = json!(true),
                Err(e) => result["error"] = json!(format!("Exportado, mas não deu para copiar: {e}")),
            }
        }
    }
    emit_to("quick", "quick:done", result);
}

#[tauri::command]
async fn quick_edit() {
    close("quick");
    show_main();
}

#[tauri::command]
async fn quick_close(project_id: String, keep: bool) {
    close("quick");
    // The editor unmounts first, so its debounced save cannot write into the trashed folder.
    if !keep {
        emit_to("main", "project:discard", project_id);
    }
}

// ---------- lifecycle ----------

pub fn run() {
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
    // --background: started by the `zinc` CLI, stays in the tray.
    let launched_at_login = std::env::args().any(|a| a == "--login" || a == "--background");
    tauri::Builder::default()
        // Launching again while running brings the app back.
        .plugin(tauri_plugin_single_instance::init(|_, argv, _| {
            if !argv.iter().any(|a| a == "--background") {
                show_on_launch();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--login"])))
        // Project media streamed from disk with byte ranges (see media.rs).
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, |_ctx, req, responder| {
            std::thread::spawn(move || responder.respond(media::serve(&req, |id| project_dir(id).ok())));
        })
        .setup(move |a| {
            let _ = APP.set(a.handle().clone());
            settings::init(data_dir().join("settings.json"));
            let s = settings::get();
            STATE.lock().gpu_at_start = s.gpu_acceleration;
            capture::set_hardware_encoding(s.hardware_encoding);
            ffmpeg::init(resource("ffmpeg.exe"));
            tracking::init_cursor_hiding(data_dir().join("cursor-hidden"));
            build_main();
            create_tray(a.handle())?;
            apply_shortcuts();
            if let Ok(tab) = std::env::var("ZINC_SETTINGS") {
                open_settings(Some(tab));
            } else if !launched_at_login {
                show_on_launch();
            }
            tauri::async_runtime::spawn(capture::warm_up());
            control::start();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            uploads::begin_stream,
            uploads::write_stream_chunk,
            uploads::abort_stream,
            list_sources,
            main_hide,
            toolbar_open,
            toolbar_close,
            projects_show,
            toolbar_resize,
            pick_start,
            pick_cancel,
            record_begin,
            display_info,
            recording_started,
            recording_request_stop,
            recording_request_cancel,
            recording_request_restart,
            recording_pause,
            recording_finished,
            notes_toggle,
            native_start,
            native_stop,
            native_discard,
            native_save,
            project_import,
            project_list,
            project_load,
            project_read_file,
            project_peaks,
            project_update,
            project_delete,
            project_duplicate,
            project_folder,
            project_attach,
            export_choose,
            export_encode,
            image_save,
            image_copy,
            shell_reveal,
            wallpapers_list,
            wallpapers_add_folder,
            wallpapers_remove_folder,
            wallpapers_load,
            settings_open,
            settings_get,
            settings_set,
            settings_choose_dir,
            settings_default_dir,
            settings_open_dir,
            settings_reset,
            settings_diagnostics,
            settings_relaunch,
            shortcuts_suspend,
            project_recorded,
            quick_export,
            quick_cancel,
            quick_report,
            quick_edit,
            quick_close,
            recording_failed,
            main_ready,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Zinc Studio")
        .run(|_, e| match e {
            // The app lives in the tray, so closing windows never quits it on its own.
            tauri::RunEvent::ExitRequested { code: None, api, .. } if !STATE.lock().quitting => api.prevent_exit(),
            tauri::RunEvent::Exit => {
                tracking::stop_cursor_hiding();
                control::stop();
            }
            _ => {}
        });
}
