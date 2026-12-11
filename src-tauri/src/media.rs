//! Project media served from disk, and audio waveforms computed by ffmpeg.
//!
//! The editor's <video>/<audio> elements point at zinc-media://<id>/<file> (on Windows,
//! http://zinc-media.localhost/<id>/<file>) instead of receiving the whole file over IPC:
//! they ask for byte ranges and only the part being played is read, whatever its length.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tauri::http::{header, Request, Response, StatusCode};
use tokio::io::AsyncReadExt;

pub const SCHEME: &str = "zinc-media";

/// Largest slice handed back for one open-ended range request; the element asks for more.
const MAX_CHUNK: u64 = 4 * 1024 * 1024;

fn mime(file: &Path) -> &'static str {
    match file.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref() {
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg") => "audio/ogg",
        Some("flac") => "audio/flac",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).header("Access-Control-Allow-Origin", "*").body(Vec::new()).unwrap()
}

/// Splits the request path into (project id, file name); only plain names, never `..`.
fn target(req: &Request<Vec<u8>>) -> Option<(String, String)> {
    let path = req.uri().path().trim_start_matches('/');
    let mut parts = path.splitn(2, '/');
    let id = percent_decode(parts.next()?);
    let name = percent_decode(parts.next()?);
    let name = Path::new(&name).file_name()?.to_string_lossy().into_owned();
    let id = Path::new(&id).file_name()?.to_string_lossy().into_owned();
    Some((id, name))
}

/// Answers one zinc-media request; `dir` resolves a project id to its folder.
pub fn serve(req: &Request<Vec<u8>>, dir: impl Fn(&str) -> Option<PathBuf>) -> Response<Vec<u8>> {
    let Some((id, name)) = target(req) else { return status(StatusCode::BAD_REQUEST) };
    let Some(file) = dir(&id).map(|d| d.join(&name)) else { return status(StatusCode::NOT_FOUND) };
    let Ok(mut f) = std::fs::File::open(&file) else { return status(StatusCode::NOT_FOUND) };
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    let range = req.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("bytes=")).map(|v| v.to_string());

    let base = |code: StatusCode| {
        Response::builder()
            .status(code)
            .header("Access-Control-Allow-Origin", "*")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_TYPE, mime(&file))
    };

    let Some(range) = range else {
        let mut body = Vec::with_capacity(size as usize);
        if f.read_to_end(&mut body).is_err() {
            return status(StatusCode::INTERNAL_SERVER_ERROR);
        }
        return base(StatusCode::OK).header(header::CONTENT_LENGTH, size).body(body).unwrap();
    };

    // Only the first range of "a-b", "a-" or "-n" is honored.
    let first = range.split(',').next().unwrap_or("").trim();
    let (a, b) = first.split_once('-').unwrap_or((first, ""));
    let (start, end) = match (a.parse::<u64>().ok(), b.parse::<u64>().ok()) {
        (Some(s), Some(e)) => (s, e.min(size.saturating_sub(1))),
        (Some(s), None) => (s, (s + MAX_CHUNK - 1).min(size.saturating_sub(1))),
        (None, Some(n)) => (size.saturating_sub(n), size.saturating_sub(1)),
        (None, None) => (0, size.saturating_sub(1)),
    };
    if size == 0 || start > end || start >= size {
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header("Access-Control-Allow-Origin", "*")
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .body(Vec::new())
            .unwrap();
    }
    let len = end - start + 1;
    let mut body = vec![0u8; len as usize];
    if f.seek(SeekFrom::Start(start)).is_err() || f.read_exact(&mut body).is_err() {
        return status(StatusCode::INTERNAL_SERVER_ERROR);
    }
    base(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_LENGTH, len)
        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"))
        .body(body)
        .unwrap()
}

/// Peak level of a file's audio in `buckets` slots, normalized to 0..1, or None when it has
/// no (audible) audio. ffmpeg decodes to 8 kHz mono and the samples are folded into small
/// blocks as they stream in, so memory stays flat even for hour-long recordings.
pub async fn peaks(file: &Path, buckets: usize) -> Option<Vec<f32>> {
    let args: Vec<String> = ["-hide_banner", "-v", "error", "-i"]
        .iter()
        .map(|s| s.to_string())
        .chain([file.to_string_lossy().into_owned()])
        .chain(["-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"].iter().map(|s| s.to_string()))
        .collect();
    let mut child = crate::ffmpeg::command(&args).spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let mut stderr = child.stderr.take()?;
    tokio::spawn(async move {
        let mut sink = Vec::new();
        let _ = stderr.read_to_end(&mut sink).await;
    });

    const BLOCK: usize = 16; // 2 ms per block at 8 kHz
    let mut blocks: Vec<f32> = Vec::new();
    let (mut block_max, mut in_block) = (0f32, 0usize);
    let mut carry: Vec<u8> = Vec::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = stdout.read(&mut buf).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        carry.extend_from_slice(&buf[..n]);
        let whole = carry.len() - carry.len() % 4;
        for c in carry[..whole].chunks_exact(4) {
            let v = f32::from_le_bytes([c[0], c[1], c[2], c[3]]).abs();
            if v > block_max {
                block_max = v;
            }
            in_block += 1;
            if in_block == BLOCK {
                blocks.push(block_max);
                block_max = 0.0;
                in_block = 0;
            }
        }
        carry.drain(..whole);
    }
    let _ = child.wait().await;
    if in_block > 0 {
        blocks.push(block_max);
    }
    if blocks.is_empty() || buckets == 0 {
        return None;
    }
    let per = blocks.len() as f64 / buckets as f64;
    let mut out = vec![0f32; buckets];
    let mut max = 0f32;
    for (b, slot) in out.iter_mut().enumerate() {
        let i = (b as f64 * per).floor() as usize;
        let end = blocks.len().min(((b + 1) as f64 * per).floor().max(i as f64 + 1.0) as usize);
        let m = blocks[i.min(blocks.len() - 1)..end.max(i.min(blocks.len() - 1) + 1).min(blocks.len())].iter().cloned().fold(0f32, f32::max);
        *slot = m;
        max = max.max(m);
    }
    if max < 1e-4 {
        return None;
    }
    Some(out.into_iter().map(|v| v / max).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(path: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let mut b = Request::builder().uri(format!("http://zinc-media.localhost{path}"));
        if let Some(r) = range {
            b = b.header(header::RANGE, r);
        }
        b.body(Vec::new()).unwrap()
    }

    #[test]
    fn serves_ranges_and_blocks_traversal() {
        let dir = std::env::temp_dir().join("zinc-media-test");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("video.mp4"), (0..100u8).collect::<Vec<_>>()).unwrap();
        let d = dir.clone();
        let find = move |_: &str| Some(d.clone());

        let full = serve(&req("/abc/video.mp4", None), &find);
        assert_eq!(full.status(), StatusCode::OK);
        assert_eq!(full.body().len(), 100);
        assert_eq!(full.headers()[header::CONTENT_TYPE], "video/mp4");

        let part = serve(&req("/abc/video.mp4", Some("bytes=10-19")), &find);
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(part.body(), &(10..20u8).collect::<Vec<_>>());
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 10-19/100");

        let open = serve(&req("/abc/video.mp4", Some("bytes=90-")), &find);
        assert_eq!(open.body().len(), 10);
        let tail = serve(&req("/abc/video.mp4", Some("bytes=-5")), &find);
        assert_eq!(tail.body(), &(95..100u8).collect::<Vec<_>>());
        assert_eq!(serve(&req("/abc/video.mp4", Some("bytes=200-")), &find).status(), StatusCode::RANGE_NOT_SATISFIABLE);

        // "..%2F" must never leave the project folder.
        let out = serve(&req("/abc/..%2F..%2Fsecret.txt", None), &find);
        assert_eq!(out.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn peaks_of_a_tone_then_silence() {
        let ff = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/debug/ffmpeg.exe");
        if !ff.exists() {
            return;
        }
        crate::ffmpeg::init(ff.clone());
        let file = std::env::temp_dir().join("zinc-peaks-test.wav");
        let ok = std::process::Command::new(&ff)
            .args(["-hide_banner", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-filter_complex", "[1]atrim=0:1[s];[0][s]concat=n=2:v=0:a=1"])
            .arg(&file)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let p = rt.block_on(peaks(&file, 100)).expect("tem áudio");
        assert_eq!(p.len(), 100);
        assert!(p[..45].iter().all(|&v| v > 0.5), "tom no começo");
        assert!(p[55..].iter().all(|&v| v < 0.01), "silêncio no fim");
    }
}
