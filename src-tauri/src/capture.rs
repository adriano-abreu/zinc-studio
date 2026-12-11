//! Native screen capture through ffmpeg. It leaves the system cursor out of the video, so
//! the editor can draw its own smoothed cursor on top.
//!
//! Windows Graphics Capture (gfxcapture, ffmpeg 8+) is preferred: it keeps the cursor out
//! even when Windows draws it in software. Desktop Duplication (ddagrab) bakes a software
//! cursor into the image, so it is only the fallback for ffmpeg builds without gfxcapture.

use crate::ffmpeg;
use crate::win::Display;
use regex::Regex;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::ChildStdin;
use tokio::sync::{Mutex, OnceCell};

#[derive(Clone, Copy, Debug, serde::Deserialize, serde::Serialize)]
pub struct Crop {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Copy)]
struct Output {
    idx: usize,
    w: i32,
    h: i32,
}

static OUTPUTS: OnceCell<Vec<Output>> = OnceCell::const_new();
static MONITORS: OnceCell<Vec<Output>> = OnceCell::const_new();
static GFX: OnceCell<bool> = OnceCell::const_new();
static ENCODER: OnceCell<Vec<String>> = OnceCell::const_new();
static HARDWARE: AtomicBool = AtomicBool::new(true);

const SOFTWARE_ENCODER: [&str; 6] = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"];

/// Runs `fut` while nudging the screen to repaint: Windows Graphics Capture only delivers a
/// frame when something changes, and a still screen (a recording started by the CLI, with no
/// toolbar going away) would leave ffmpeg waiting for its first frame forever.
async fn nudged<T>(fut: impl std::future::Future<Output = T>) -> T {
    let nudge = tokio::spawn(async {
        loop {
            crate::win::nudge_repaint();
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
    });
    let out = fut.await;
    nudge.abort();
    out
}

/// DXGI output order does not follow the monitor list; match by physical size.
async fn list_outputs() -> &'static Vec<Output> {
    OUTPUTS
        .get_or_init(|| async {
            let re = Regex::new(r"Opened dxgi output \d+ with dimensions (\d+)x(\d+)").unwrap();
            let mut found = Vec::new();
            for idx in 0..8 {
                let src = format!("ddagrab=output_idx={idx}:framerate=5");
                let (_, log) = ffmpeg::probe_run(&["-v", "verbose", "-f", "lavfi", "-i", &src, "-frames:v", "1", "-f", "null", "-"]).await;
                let Some(m) = re.captures(&log) else { break };
                found.push(Output { idx, w: m[1].parse().unwrap(), h: m[2].parse().unwrap() });
            }
            found
        })
        .await
}

/// gfxcapture numbers monitors in EnumDisplayMonitors order (the order of `win::displays`).
async fn list_monitors() -> &'static Vec<Output> {
    MONITORS
        .get_or_init(|| async {
            let re = Regex::new(r"Capture setup with res (\d+)x(\d+)").unwrap();
            let mut found = Vec::new();
            for idx in 0..8 {
                let src = format!("gfxcapture=monitor_idx={idx}:max_framerate=5");
                let (_, log) = nudged(ffmpeg::probe_run(&["-v", "debug", "-f", "lavfi", "-i", &src, "-frames:v", "1", "-f", "null", "-"])).await;
                let Some(m) = re.captures(&log) else { break };
                found.push(Output { idx, w: m[1].parse().unwrap(), h: m[2].parse().unwrap() });
            }
            found
        })
        .await
}

fn matching(list: &[Output], d: &Display) -> Vec<Output> {
    list.iter().copied().filter(|o| (o.w - d.bounds.w).abs() <= 2 && (o.h - d.bounds.h).abs() <= 2).collect()
}

async fn output_for(d: &Display) -> Option<usize> {
    let list = matching(list_outputs().await, d);
    let pick = if d.primary { list.iter().find(|o| o.idx == 0) } else { list.iter().find(|o| o.idx != 0) };
    pick.or(list.first()).map(|o| o.idx)
}

async fn monitor_for(d: &Display) -> Option<usize> {
    let list = matching(list_monitors().await, d);
    list.iter().find(|o| o.idx == d.index).or(list.first()).map(|o| o.idx)
}

/// Settings → Advanced: record with libx264 even when a GPU encoder works.
pub fn set_hardware_encoding(on: bool) {
    HARDWARE.store(on, Ordering::Relaxed);
}

async fn pick_encoder() -> Vec<String> {
    if !HARDWARE.load(Ordering::Relaxed) {
        return SOFTWARE_ENCODER.iter().map(|s| s.to_string()).collect();
    }
    ENCODER
        .get_or_init(|| async {
            let candidates: [&[&str]; 3] = [
                &["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "19", "-b:v", "0"],
                &["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "18", "-qp_p", "20"],
                &["-c:v", "h264_qsv", "-global_quality", "20"],
            ];
            for c in candidates {
                let mut args = vec!["-f", "lavfi", "-i", "color=s=640x360:r=30", "-frames:v", "5", "-pix_fmt", "nv12"];
                args.extend_from_slice(c);
                args.extend_from_slice(&["-f", "null", "-"]);
                if ffmpeg::probe_run(&args).await.0 == 0 {
                    return c.iter().map(|s| s.to_string()).collect();
                }
            }
            SOFTWARE_ENCODER.iter().map(|s| s.to_string()).collect()
        })
        .await
        .clone()
}

/// The encoder the next recording will use (for the diagnostics report).
pub async fn encoder_in_use() -> String {
    let args = pick_encoder().await;
    let i = args.iter().position(|a| a == "-c:v").unwrap_or(0);
    args.get(i + 1).cloned().unwrap_or_default()
}

async fn has_gfx_capture() -> bool {
    *GFX
        .get_or_init(|| async {
            let (_, log) = ffmpeg::probe_run(&["-filters"]).await;
            Regex::new(r"\bgfxcapture\b").unwrap().is_match(&log)
        })
        .await
}

/// Probe monitors and encoders ahead of time so starting a recording is instant.
pub async fn warm_up() {
    if has_gfx_capture().await {
        list_monitors().await;
    } else {
        list_outputs().await;
    }
    pick_encoder().await;
}

pub fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64
}

pub struct NativeCapture {
    /// Wall-clock ms at which ffmpeg started grabbing frames.
    pub started_at: f64,
    /// Size of the grabbed frames, in physical pixels.
    pub size: Option<(i32, i32)>,
    stdin: Mutex<Option<ChildStdin>>,
    kill: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    stopping: Arc<AtomicBool>,
    done: tokio::sync::watch::Receiver<bool>,
}

impl NativeCapture {
    pub async fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        if *self.done.borrow() {
            return;
        }
        if let Some(mut stdin) = self.stdin.lock().await.take() {
            let _ = stdin.write_all(b"q").await;
            let _ = stdin.flush().await;
            drop(stdin);
        }
        let mut done = self.done.clone();
        // ffmpeg only reads the "q" between frames: on a still screen or window it would sit
        // waiting for one and get killed, leaving an empty file. Repaints keep frames coming.
        let waited = nudged(tokio::time::timeout(std::time::Duration::from_secs(10), async move { done.wait_for(|d| *d).await.map(|_| ()) }))
            .await
            .is_ok();
        if !waited {
            if let Some(k) = self.kill.lock().await.take() {
                let _ = k.send(());
            }
        }
    }
}

pub struct StartOptions<'a> {
    pub display: &'a Display,
    pub crop: Option<Crop>,
    /// Record only this window (Windows Graphics Capture) instead of the display.
    pub hwnd: Option<u64>,
    pub out: &'a Path,
}

/// Starts grabbing; `on_end` runs when ffmpeg stops on its own (the recorded window closed).
pub async fn start(opts: StartOptions<'_>, on_end: impl FnOnce() + Send + 'static) -> Result<Option<NativeCapture>, String> {
    let d = opts.display;
    let (w, h) = (d.bounds.w, d.bounds.h);
    let even = |v: f64| ((v / 2.0).floor() as i32 * 2).max(2);
    let area = opts.crop.map(|c| {
        // A corner at 0 stays at 0; only the size needs at least 2 px.
        let x = even(c.x * w as f64).min(w - 2) * (c.x > 0.0) as i32;
        let y = even(c.y * h as f64).min(h - 2) * (c.y > 0.0) as i32;
        (x, y, even(c.w * w as f64).min(w - x), even(c.h * h as f64).min(h - y))
    });

    let gfx_ok = has_gfx_capture().await;
    if opts.hwnd.is_some() && !gfx_ok {
        return Ok(None);
    }
    let monitor = if gfx_ok && opts.hwnd.is_none() { monitor_for(d).await } else { None };
    // Windows Graphics Capture only sends frames when the screen changes; -r repeats
    // frames so the file keeps a constant 60 fps like ddagrab's.
    let mut cfr: Vec<&str> = vec![];
    let grab = if let Some(hwnd) = opts.hwnd {
        cfr = vec!["-fps_mode", "cfr", "-r", "60"];
        format!("gfxcapture=hwnd={hwnd}:capture_cursor=0:max_framerate=60:width=-2:height=-2")
    } else if let Some(m) = monitor {
        cfr = vec!["-fps_mode", "cfr", "-r", "60"];
        let mut g = format!("gfxcapture=monitor_idx={m}:capture_cursor=0:max_framerate=60");
        if let Some((x, y, aw, ah)) = area {
            g += &format!(":crop_left={x}:crop_top={y}:crop_right={}:crop_bottom={}", w - x - aw, h - y - ah);
        }
        g
    } else {
        let Some(idx) = output_for(d).await else { return Ok(None) };
        let mut g = format!("ddagrab=output_idx={idx}:framerate=60:draw_mouse=0");
        if let Some((x, y, aw, ah)) = area {
            g += &format!(":offset_x={x}:offset_y={y}:video_size={aw}x{ah}");
        }
        g
    };
    let enc = pick_encoder().await;

    let mut args: Vec<String> = ["-hide_banner", "-y", "-f", "lavfi", "-i", &grab, "-vf", "hwdownload,format=bgra,format=nv12"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    args.extend(cfr.iter().map(|s| s.to_string()));
    args.extend(enc);
    // Fragmented MP4: every second is self-contained, so the file stays readable even when
    // ffmpeg does not finish cleanly (killed after the stop timeout, crash, power loss).
    // A plain MP4 only gets its index (moov) at the very end; without it nothing opens.
    // native_save remuxes it into a regular +faststart MP4.
    args.extend(["-g", "60", "-an", "-movflags", "+frag_keyframe+empty_moov+default_base_moof"].iter().map(|s| s.to_string()));
    args.push(opts.out.to_string_lossy().into());

    let mut cmd = ffmpeg::command(&args);
    cmd.stdin(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("não foi possível abrir o ffmpeg: {e}"))?;
    let stdin = child.stdin.take();
    let mut stderr = child.stderr.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    tokio::spawn(async move {
        let mut sink = [0u8; 1024];
        while matches!(stdout.read(&mut sink).await, Ok(n) if n > 0) {}
    });

    // "Press [q]" is printed once the input is open and the first frame was grabbed.
    let mut log = String::new();
    let mut buf = [0u8; 4096];
    let first_frame = nudged(tokio::time::timeout(std::time::Duration::from_secs(20), async {
        loop {
            let n = stderr.read(&mut buf).await.unwrap_or(0);
            if n == 0 {
                return None;
            }
            log.push_str(&String::from_utf8_lossy(&buf[..n]));
            if log.contains("Press [q]") {
                return Some(now_ms());
            }
        }
    }))
    .await;
    let started_at = match first_frame {
        Ok(Some(at)) => at,
        Ok(None) => {
            let _ = child.wait().await;
            return Err(format!("captura nativa falhou\n{log}"));
        }
        Err(_) => {
            let _ = child.kill().await;
            return Err(format!("a captura não recebeu nenhum quadro em 20 s\n{log}"));
        }
    };
    let size = Regex::new(r"Video: wrapped_avframe, d3d11, (\d+)x(\d+)")
        .unwrap()
        .captures(&log)
        .map(|m| (m[1].parse().unwrap(), m[2].parse().unwrap()));

    let (kill_tx, kill_rx) = tokio::sync::oneshot::channel::<()>();
    let stopping = Arc::new(AtomicBool::new(false));
    let (done_tx, done) = tokio::sync::watch::channel(false);
    {
        let (mut child, stopping) = (child, stopping.clone());
        tokio::spawn(async move {
            // Keep draining the log so ffmpeg never blocks on a full pipe.
            tokio::spawn(async move { while matches!(stderr.read(&mut buf).await, Ok(n) if n > 0) {} });
            tokio::select! {
                _ = child.wait() => {}
                _ = kill_rx => { let _ = child.kill().await; }
            }
            let _ = done_tx.send(true);
            if !stopping.load(Ordering::SeqCst) {
                on_end();
            }
        });
    }
    Ok(Some(NativeCapture { started_at, size, stdin: Mutex::new(stdin), kill: Mutex::new(Some(kill_tx)), stopping, done }))
}
