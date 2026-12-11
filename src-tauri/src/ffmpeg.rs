//! Running the bundled ffmpeg.

use once_cell::sync::OnceCell;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

static FFMPEG: OnceCell<PathBuf> = OnceCell::new();

/// Set once at startup: resources/ffmpeg.exe when installed, vendor/ffmpeg.exe in development.
pub fn init(path: PathBuf) {
    let _ = FFMPEG.set(path);
}

pub fn path() -> PathBuf {
    FFMPEG.get().cloned().unwrap_or_else(|| PathBuf::from("ffmpeg.exe"))
}

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn command(args: &[String]) -> Command {
    let mut cmd = Command::new(path());
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn time_re() -> &'static Regex {
    static RE: OnceCell<Regex> = OnceCell::new();
    RE.get_or_init(|| Regex::new(r"time=(\d+):(\d+):(\d+\.\d+)").unwrap())
}

/// Runs ffmpeg with `-hide_banner -y`, reporting the encoded position in seconds.
/// Resolves with the tail of the log, or fails with it.
pub async fn run(args: Vec<String>, mut on_progress: impl FnMut(f64) + Send) -> Result<String, String> {
    let mut full = vec!["-hide_banner".to_string(), "-y".to_string()];
    full.extend(args);
    let mut child = command(&full).spawn().map_err(|e| format!("não foi possível abrir o ffmpeg: {e}"))?;
    let mut stderr = child.stderr.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let drain = tokio::spawn(async move {
        let mut sink = Vec::new();
        let _ = stdout.read_to_end(&mut sink).await;
    });
    let mut log = String::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = stderr.read(&mut buf).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        let s = String::from_utf8_lossy(&buf[..n]);
        if let Some(c) = time_re().captures_iter(&s).last() {
            let secs = c[1].parse::<f64>().unwrap_or(0.0) * 3600.0 + c[2].parse::<f64>().unwrap_or(0.0) * 60.0 + c[3].parse::<f64>().unwrap_or(0.0);
            on_progress(secs);
        }
        log.push_str(&s);
        if log.len() > 16000 {
            log = log[log.len() - 8000..].to_string();
            while !log.is_char_boundary(0) {
                log.remove(0);
            }
        }
    }
    let _ = drain.await;
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if status.success() {
        Ok(log)
    } else {
        Err(format!("ffmpeg saiu com código {}\n{log}", status.code().unwrap_or(-1)))
    }
}

pub async fn run_quiet(args: Vec<String>) -> Result<String, String> {
    run(args, |_| {}).await
}

/// Runs ffmpeg (no -y) and returns exit code plus stdout and stderr together, for probes.
pub async fn probe_run(args: &[&str]) -> (i32, String) {
    let mut full = vec!["-hide_banner".to_string()];
    full.extend(args.iter().map(|s| s.to_string()));
    // A probe never hangs the app: dropping the future kills ffmpeg (kill_on_drop).
    let out = tokio::time::timeout(std::time::Duration::from_secs(10), command(&full).output()).await;
    match out.unwrap_or_else(|_| Err(std::io::Error::other("ffmpeg não respondeu"))) {
        Ok(out) => (
            out.status.code().unwrap_or(-1),
            format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)),
        ),
        Err(_) => (-1, String::new()),
    }
}

pub struct MediaInfo {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
}

/// Duration and size of a media file, read from ffmpeg's banner.
pub async fn probe(file: &Path) -> MediaInfo {
    let log = run_quiet(vec!["-i".into(), file.to_string_lossy().into(), "-f".into(), "null".into(), "-t".into(), "0".into(), "-".into()])
        .await
        .unwrap_or_else(|e| e);
    let d = Regex::new(r"Duration: (\d+):(\d+):(\d+\.\d+)").unwrap().captures(&log);
    let s = Regex::new(r"Video: [^\n]*?(\d{2,5})x(\d{2,5})").unwrap().captures(&log);
    MediaInfo {
        duration: d
            .map(|c| c[1].parse::<f64>().unwrap() * 3600.0 + c[2].parse::<f64>().unwrap() * 60.0 + c[3].parse::<f64>().unwrap())
            .unwrap_or(0.0),
        width: s.as_ref().map(|c| c[1].parse().unwrap()).unwrap_or(1920),
        height: s.as_ref().map(|c| c[2].parse().unwrap()).unwrap_or(1080),
    }
}
