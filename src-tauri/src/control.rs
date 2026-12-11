//! Control channel for the `zinc` command line, so scripts and AI agents can record, list
//! and export without touching the UI.
//!
//! The app listens on 127.0.0.1 (random port) and writes `control.json` (port, token, pid)
//! to its data folder. Each connection sends one JSON line,
//! `{"token": "...", "cmd": "record.start", "args": {...}}`, and gets back zero or more
//! `{"event": ...}` lines (export progress) followed by one final
//! `{"ok": true, "data": ...}` or `{"ok": false, "error": "..."}` line.

use crate::{capture::Crop, settings, tracking, win, RecordRequest, STATE};
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;

type Res<T> = Result<T, String>;

/// What happens to recordings and exports, as the windows report it to Rust.
static EVENTS: Lazy<broadcast::Sender<Value>> = Lazy::new(|| broadcast::channel(256).0);
/// Set once the main window registered its listeners (record:start, quick:run).
static READY: AtomicBool = AtomicBool::new(false);
static EXPORTING: AtomicBool = AtomicBool::new(false);

pub fn publish(kind: &str, data: Value) {
    let _ = EVENTS.send(json!({ "type": kind, "data": data }));
}

pub fn set_ready() {
    READY.store(true, Ordering::SeqCst);
}

fn control_file() -> PathBuf {
    crate::data_dir().join("control.json")
}

pub fn start() {
    tauri::async_runtime::spawn(async {
        let listener = match TcpListener::bind("127.0.0.1:0").await {
            Ok(l) => l,
            Err(e) => return log::error!("canal da CLI: {e}"),
        };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let token = uuid::Uuid::new_v4().to_string();
        let info = json!({ "port": port, "token": token, "pid": std::process::id(), "version": env!("CARGO_PKG_VERSION") });
        if let Err(e) = std::fs::write(control_file(), info.to_string()) {
            log::error!("control.json: {e}");
        }
        log::info!("canal da CLI em 127.0.0.1:{port}");
        loop {
            let Ok((sock, _)) = listener.accept().await else { continue };
            let token = token.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = serve(sock, &token).await {
                    log::warn!("cliente da CLI: {e}");
                }
            });
        }
    });
}

/// Removes control.json on exit, so the CLI knows the app is gone.
pub fn stop() {
    let file = control_file();
    if let Ok(text) = std::fs::read_to_string(&file) {
        let mine = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["pid"].as_u64()) == Some(std::process::id() as u64);
        if mine {
            let _ = std::fs::remove_file(file);
        }
    }
}

struct Reply {
    sock: tokio::net::tcp::OwnedWriteHalf,
}

impl Reply {
    async fn line(&mut self, v: Value) {
        let mut s = v.to_string();
        s.push('\n');
        let _ = self.sock.write_all(s.as_bytes()).await;
        let _ = self.sock.flush().await;
    }
}

async fn serve(sock: TcpStream, token: &str) -> Res<()> {
    let (read, write) = sock.into_split();
    let mut reply = Reply { sock: write };
    let mut line = String::new();
    BufReader::new(read).read_line(&mut line).await.map_err(|e| e.to_string())?;
    // `zinc` opens and closes a connection just to see whether the app is up.
    if line.trim().is_empty() {
        return Ok(());
    }
    let req: Value = serde_json::from_str(line.trim()).map_err(|e| format!("pedido inválido: {e}"))?;
    if req["token"].as_str() != Some(token) {
        reply.line(json!({ "ok": false, "error": "token inválido" })).await;
        return Ok(());
    }
    let cmd = req["cmd"].as_str().unwrap_or("").to_string();
    let args = req.get("args").cloned().unwrap_or(json!({}));
    let out = run(&cmd, &args, &mut reply).await;
    reply
        .line(match out {
            Ok(data) => json!({ "ok": true, "data": data }),
            Err(error) => json!({ "ok": false, "error": error }),
        })
        .await;
    Ok(())
}

async fn run(cmd: &str, args: &Value, reply: &mut Reply) -> Res<Value> {
    match cmd {
        "status" => Ok(status()),
        "sources" => sources().await,
        "record.start" => record_start(args).await,
        "record.stop" => record_stop().await,
        "record.cancel" => record_cancel().await,
        "record.pause" => record_pause(true),
        "record.resume" => record_pause(false),
        "projects" => projects(args).await,
        "project" => project(args).await,
        "export" => export(args, reply).await,
        "open" => open(args).await,
        "show" => {
            crate::show_main();
            Ok(json!(null))
        }
        "quit" => {
            if busy() {
                return Err("há uma gravação em andamento: use `zinc record stop` ou `zinc record cancel` antes".into());
            }
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_millis(200)).await;
                crate::quit();
            });
            Ok(json!(null))
        }
        "" => Err("comando vazio".into()),
        other => Err(format!("comando desconhecido: {other}")),
    }
}

fn status() -> Value {
    let s = settings::get();
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "pid": std::process::id(),
        "ready": READY.load(Ordering::SeqCst),
        "recording": tracking::is_active(),
        "paused": tracking::is_paused(),
        "exporting": EXPORTING.load(Ordering::SeqCst),
        "projectsDir": crate::projects_dir(),
        "exportDir": crate::videos_dir(),
        "hardwareEncoding": s.hardware_encoding,
    })
}

// ---------- sources ----------

fn display_json(d: &win::Display) -> Value {
    json!({
        "id": d.id,
        "index": d.index,
        "primary": d.primary,
        "name": win::monitor_name(&d.id),
        "x": d.bounds.x, "y": d.bounds.y, "width": d.bounds.w, "height": d.bounds.h,
        "scale": d.scale,
    })
}

fn windows() -> Vec<(u64, String, win::Rect)> {
    win::list_windows()
        .into_iter()
        .filter(|(_, name)| !name.starts_with("Zinc Studio"))
        .filter_map(|(h, name)| {
            let r = win::window_rect(h)?;
            (r.w >= 40 && r.h >= 40).then_some((h, name, r))
        })
        .collect()
}

async fn sources() -> Res<Value> {
    tauri::async_runtime::spawn_blocking(|| {
        let displays: Vec<Value> = win::displays().iter().map(display_json).collect();
        let wins: Vec<Value> = windows()
            .into_iter()
            .map(|(h, title, r)| {
                let d = win::display_at(r.x + r.w / 2, r.y + r.h / 2);
                json!({ "id": format!("window:{h}:0"), "hwnd": h, "title": title, "displayId": d.id, "x": r.x, "y": r.y, "width": r.w, "height": r.h })
            })
            .collect();
        json!({ "displays": displays, "windows": wins })
    })
    .await
    .map_err(|e| e.to_string())
}

/// "DISPLAY1", "display1", "1" (as in `zinc sources`) or the 0-based index.
fn find_display(sel: &str) -> Res<win::Display> {
    let all = win::displays();
    let s = sel.trim();
    if s.eq_ignore_ascii_case("primary") {
        return Ok(win::primary_display());
    }
    if let Some(d) = all.iter().find(|d| d.id.eq_ignore_ascii_case(s) || d.id.eq_ignore_ascii_case(&format!("DISPLAY{s}"))) {
        return Ok(d.clone());
    }
    if let Ok(i) = s.parse::<usize>() {
        if let Some(d) = all.iter().find(|d| d.index == i) {
            return Ok(d.clone());
        }
    }
    let ids: Vec<&str> = all.iter().map(|d| d.id.as_str()).collect();
    Err(format!("monitor \"{sel}\" não encontrado (há: {})", ids.join(", ")))
}

/// A window by HWND or by part of its title (case-insensitive).
fn find_window(sel: &str) -> Res<(u64, String)> {
    let list = windows();
    let s = sel.trim();
    let hwnd = s.strip_prefix("window:").and_then(|r| r.split(':').next()).unwrap_or(s);
    if let Ok(h) = hwnd.parse::<u64>() {
        if let Some((h, t, _)) = list.iter().find(|(x, _, _)| *x == h) {
            return Ok((*h, t.clone()));
        }
    }
    let needle = s.to_lowercase();
    let hits: Vec<_> = list.iter().filter(|(_, t, _)| t.to_lowercase().contains(&needle)).collect();
    match hits.as_slice() {
        [] => Err(format!("nenhuma janela com \"{sel}\" no título (veja `zinc sources`)")),
        [one] => Ok((one.0, one.1.clone())),
        many => {
            // An exact title wins; otherwise the first match (top of the Z order).
            let exact = many.iter().find(|(_, t, _)| t.to_lowercase() == needle).unwrap_or(&many[0]);
            Ok((exact.0, exact.1.clone()))
        }
    }
}

// ---------- recording ----------

fn busy() -> bool {
    tracking::is_active() || STATE.lock().native.is_some()
}

async fn wait_for(rx: &mut broadcast::Receiver<Value>, kinds: &[&str], timeout: Duration) -> Res<Value> {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        let ev = match tokio::time::timeout_at(deadline, rx.recv()).await {
            Err(_) => return Err("tempo esgotado esperando o Zinc Studio".into()),
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(_)) => return Err("canal de eventos fechado".into()),
            Ok(Ok(ev)) => ev,
        };
        let kind = ev["type"].as_str().unwrap_or("");
        if kinds.contains(&kind) {
            return Ok(ev);
        }
    }
}

async fn wait_ready() -> Res<()> {
    for _ in 0..150 {
        if READY.load(Ordering::SeqCst) {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err("a janela principal do Zinc Studio não carregou".into())
}

async fn record_start(args: &Value) -> Res<Value> {
    if busy() {
        return Err("já existe uma gravação em andamento".into());
    }
    wait_ready().await?;
    let str_arg = |k: &str| args.get(k).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);

    let window = match str_arg("window") {
        Some(sel) => Some(tauri::async_runtime::spawn_blocking(move || find_window(&sel)).await.map_err(|e| e.to_string())??),
        None => None,
    };
    let display = match str_arg("display") {
        Some(sel) => find_display(&sel)?,
        None => match &window {
            Some((h, _)) => win::window_rect(*h).map(|r| win::display_at(r.x + r.w / 2, r.y + r.h / 2)).unwrap_or_else(win::primary_display),
            None => win::primary_display(),
        },
    };

    // Area in physical pixels, relative to the display's top-left corner.
    let crop = match args.get("area").filter(|a| !a.is_null()) {
        Some(a) => {
            let n = |k: &str| a.get(k).and_then(|v| v.as_f64()).ok_or(format!("área sem \"{k}\""));
            let (x, y, w, h) = (n("x")?, n("y")?, n("w")?, n("h")?);
            let (dw, dh) = (display.bounds.w as f64, display.bounds.h as f64);
            if w < 16.0 || h < 16.0 || x < 0.0 || y < 0.0 || x + w > dw + 0.5 || y + h > dh + 0.5 {
                return Err(format!("área fora do monitor {} ({}x{})", display.id, display.bounds.w, display.bounds.h));
            }
            Some(Crop { x: x / dw, y: y / dh, w: w / dw, h: h / dh })
        }
        None => None,
    };
    if window.is_some() && crop.is_some() {
        return Err("use --window ou --area, não os dois".into());
    }

    let kind = if window.is_some() { "window" } else if crop.is_some() { "area" } else { "screen" };
    let countdown = args.get("countdown").and_then(|v| v.as_u64()).unwrap_or(0).min(10) as u32;
    let req = RecordRequest {
        kind: kind.into(),
        source_id: window.as_ref().map(|(h, _)| format!("window:{h}:0")),
        display_id: Some(display.id.clone()),
        crop,
        mic_id: str_arg("mic").unwrap_or_default(),
        camera_id: None,
        system_audio: args.get("systemAudio").and_then(|v| v.as_bool()).unwrap_or(false),
        countdown,
        highlight_area: args.get("highlightArea").and_then(|v| v.as_bool()).unwrap_or(false),
        camera_height: None,
    };
    // Unless asked, no mini player and no editor popping up afterwards.
    STATE.lock().cli_quiet = !args.get("showUi").and_then(|v| v.as_bool()).unwrap_or(false);

    let mut rx = EVENTS.subscribe();
    tauri::async_runtime::spawn(crate::begin_recording(req));
    let ev = wait_for(&mut rx, &["recording-started", "recording-error"], Duration::from_secs(countdown as u64 + 30)).await?;
    if ev["type"] == "recording-error" {
        STATE.lock().cli_quiet = false;
        return Err(ev["data"]["message"].as_str().unwrap_or("falha ao iniciar a gravação").to_string());
    }
    Ok(json!({
        "kind": kind,
        "display": display_json(&display),
        "window": window.map(|(h, t)| json!({ "hwnd": h, "title": t })),
        "area": args.get("area"),
        "startedAt": ev["data"]["startedAt"],
    }))
}

async fn record_stop() -> Res<Value> {
    if !tracking::is_active() {
        return Err("nenhuma gravação em andamento".into());
    }
    let mut rx = EVENTS.subscribe();
    crate::request_stop();
    let ev = wait_for(&mut rx, &["recording-saved", "recording-error", "recording-discarded"], Duration::from_secs(30 * 60)).await?;
    match ev["type"].as_str() {
        Some("recording-saved") => summary(&ev["data"]),
        Some("recording-discarded") => Err("a gravação foi descartada".into()),
        _ => Err(ev["data"]["message"].as_str().unwrap_or("falha ao salvar a gravação").to_string()),
    }
}

async fn record_cancel() -> Res<Value> {
    if !tracking::is_active() {
        return Err("nenhuma gravação em andamento".into());
    }
    let mut rx = EVENTS.subscribe();
    crate::request_cancel();
    wait_for(&mut rx, &["recording-discarded", "recording-error"], Duration::from_secs(60)).await?;
    Ok(json!({ "discarded": true }))
}

fn record_pause(paused: bool) -> Res<Value> {
    if !tracking::is_active() {
        return Err("nenhuma gravação em andamento".into());
    }
    if tracking::is_paused() != paused {
        // The bar keeps its own clock, so it pauses itself when it is up.
        if crate::window("bar").is_some() {
            crate::emit_to("bar", "bar:toggle-pause", ());
        } else {
            crate::set_paused(paused);
        }
    }
    Ok(json!({ "paused": paused }))
}

// ---------- projects ----------

fn video_file(p: &Value) -> String {
    p["videoFile"].as_str().unwrap_or("video.mp4").to_string()
}

/// What an agent needs to know about a project, without the thumbnail and tracking data.
fn summary(p: &Value) -> Res<Value> {
    let id = p["id"].as_str().ok_or("projeto sem id")?;
    let dir = crate::project_dir(id)?;
    let len = |k: &str| p[k].as_array().map(|a| a.len()).unwrap_or(0);
    Ok(json!({
        "id": id,
        "name": p["name"],
        "createdAt": p["createdAt"],
        "duration": p["duration"],
        "dir": dir,
        "video": dir.join(video_file(p)),
        "clicks": len("clicks"),
        "keys": len("keys"),
        "pauses": len("pauses"),
        "edited": !p["edits"].is_null(),
        "webcam": !p["webcam"].is_null() && p.get("webcam").is_some(),
    }))
}

async fn resolve_id(args: &Value) -> Res<String> {
    let id = args.get("id").and_then(|v| v.as_str()).unwrap_or("last");
    if id != "last" {
        if !crate::project_dir(id)?.join("project.json").exists() {
            return Err(format!("projeto \"{id}\" não encontrado (veja `zinc projects`)"));
        }
        return Ok(id.to_string());
    }
    let list = crate::project_list().await?;
    list.first().and_then(|p| p["id"].as_str()).map(String::from).ok_or_else(|| "nenhum projeto ainda".into())
}

fn read_project(id: &str) -> Res<Value> {
    crate::read_json(&crate::project_dir(id)?.join("project.json"))
}

async fn projects(args: &Value) -> Res<Value> {
    let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(20) as usize;
    let list = crate::project_list().await?;
    let out: Vec<Value> = list
        .iter()
        .take(limit)
        .filter_map(|p| p["id"].as_str())
        .filter_map(|id| read_project(id).ok())
        .filter_map(|p| summary(&p).ok())
        .collect();
    Ok(json!(out))
}

async fn project(args: &Value) -> Res<Value> {
    let id = resolve_id(args).await?;
    let p = read_project(&id)?;
    let mut s = summary(&p)?;
    if args.get("full").and_then(|v| v.as_bool()).unwrap_or(false) {
        let mut full = p.clone();
        if let Some(m) = full.as_object_mut() {
            m.remove("thumbnail");
        }
        s["project"] = full;
    }
    Ok(s)
}

async fn open(args: &Value) -> Res<Value> {
    wait_ready().await?;
    let id = resolve_id(args).await?;
    crate::emit_to("main", "project:open", id.clone());
    crate::show_main();
    Ok(json!({ "id": id }))
}

// ---------- export ----------

fn unique(path: PathBuf) -> PathBuf {
    if !path.exists() {
        return path;
    }
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let ext = path.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let dir = path.parent().map(PathBuf::from).unwrap_or_default();
    (2..).map(|i| dir.join(format!("{stem} ({i}).{ext}"))).find(|p| !p.exists()).unwrap()
}

async fn export(args: &Value, reply: &mut Reply) -> Res<Value> {
    if busy() {
        return Err("espere a gravação terminar antes de exportar".into());
    }
    if EXPORTING.swap(true, Ordering::SeqCst) {
        return Err("já existe uma exportação em andamento".into());
    }
    let result = export_inner(args, reply).await;
    EXPORTING.store(false, Ordering::SeqCst);
    result
}

async fn export_inner(args: &Value, reply: &mut Reply) -> Res<Value> {
    wait_ready().await?;
    let id = resolve_id(args).await?;
    let project = read_project(&id)?;
    let str_arg = |k: &str, d: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or(d).to_string();
    let format = str_arg("format", "mp4");
    if !["mp4", "hevc", "gif"].contains(&format.as_str()) {
        return Err("formato deve ser mp4, hevc ou gif".into());
    }
    let quality = str_arg("quality", "studio");
    if !["studio", "social", "web"].contains(&quality.as_str()) {
        return Err("qualidade deve ser studio, social ou web".into());
    }
    let height = args.get("height").and_then(|v| v.as_u64()).unwrap_or(1080);
    if ![720, 1080, 1440, 2160].contains(&height) {
        return Err("altura deve ser 720, 1080, 1440 ou 2160".into());
    }
    let fps = args.get("fps").and_then(|v| v.as_u64()).unwrap_or(60);
    if ![24, 30, 60].contains(&fps) {
        return Err("fps deve ser 24, 30 ou 60".into());
    }
    let opts = json!({
        "format": format, "height": height, "fps": fps, "quality": quality,
        "gifLoop": args.get("gifLoop").and_then(|v| v.as_bool()).unwrap_or(true),
    });
    let ext = crate::ext_for(&format);
    let out = match args.get("out").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        Some(o) => {
            let p = PathBuf::from(o);
            if p.extension().is_none() { p.with_extension(ext) } else { p }
        }
        None => {
            let name = project["name"].as_str().unwrap_or("Zinc Studio");
            let safe: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) { '-' } else { c }).collect();
            unique(crate::videos_dir().join(format!("{safe}.{ext}")))
        }
    };
    if !out.is_absolute() {
        return Err("--out precisa ser um caminho absoluto".into());
    }
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let out_s = out.to_string_lossy().to_string();

    STATE.lock().quick_copy = None;
    let mut rx = EVENTS.subscribe();
    crate::emit_to("main", "quick:run", json!({ "projectId": id, "out": out_s, "opts": opts }));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(4 * 3600);
    loop {
        let ev = match tokio::time::timeout_at(deadline, rx.recv()).await {
            Err(_) => return Err("tempo esgotado na exportação".into()),
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(_)) => return Err("canal de eventos fechado".into()),
            Ok(Ok(ev)) => ev,
        };
        match ev["type"].as_str() {
            Some("export-progress") => reply.line(json!({ "event": "progress", "stage": ev["data"]["stage"], "progress": ev["data"]["progress"] })).await,
            Some("export-done") => {
                let d = &ev["data"];
                if let Some(e) = d["error"].as_str() {
                    return Err(format!("falha ao exportar: {e}"));
                }
                return match d["out"].as_str() {
                    Some(path) => Ok(json!({ "id": id, "out": path, "opts": opts })),
                    None => Err("exportação cancelada".into()),
                };
            }
            _ => {}
        }
    }
}
