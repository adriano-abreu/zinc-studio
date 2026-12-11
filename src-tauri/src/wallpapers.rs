//! The wallpaper gallery: the bundled library, Windows' own wallpapers and folders the
//! user adds. Projects store only a reference; the image is loaded when needed.

use base64::Engine;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

pub const LIBRARY: &str = "library:";

#[derive(Serialize)]
pub struct Item {
    file: String,
    name: String,
    thumb: String,
}

#[derive(Serialize)]
pub struct Group {
    id: String,
    name: String,
    dir: Option<String>,
    kind: &'static str,
    items: Vec<Item>,
}

static KNOWN: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));
static THUMBS: Lazy<Mutex<HashMap<String, String>>> = Lazy::new(|| Mutex::new(HashMap::new()));

fn is_image(p: &Path) -> bool {
    matches!(p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref(), Some("jpg" | "jpeg" | "png" | "webp" | "bmp"))
}

/// Natural sort ("2" before "10"), case-insensitive.
fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    fn chunks(s: &str) -> Vec<(bool, String)> {
        let mut out: Vec<(bool, String)> = vec![];
        for c in s.to_lowercase().chars() {
            let d = c.is_ascii_digit();
            match out.last_mut() {
                Some((kind, buf)) if *kind == d => buf.push(c),
                _ => out.push((d, c.to_string())),
            }
        }
        out
    }
    let (x, y) = (chunks(a), chunks(b));
    for (p, q) in x.iter().zip(y.iter()) {
        let o = if p.0 && q.0 {
            p.1.parse::<u128>().unwrap_or(0).cmp(&q.1.parse::<u128>().unwrap_or(0))
        } else {
            p.1.cmp(&q.1)
        };
        if o != std::cmp::Ordering::Equal {
            return o;
        }
    }
    x.len().cmp(&y.len())
}

fn stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

fn jpeg_data_url(img: &image::DynamicImage, quality: u8) -> Option<String> {
    let mut buf = Vec::new();
    let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
    img.to_rgb8().write_with_encoder(enc).ok()?;
    Some(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(buf)))
}

/// A swatch: a thumbnail built at extraction time, or one scaled on the fly.
fn thumb(prepared: Option<&Path>, source: &Path) -> String {
    let key = prepared.unwrap_or(source).to_string_lossy().to_string();
    if let Some(t) = THUMBS.lock().get(&key) {
        return t.clone();
    }
    let data = prepared
        .and_then(|p| std::fs::read(p).ok())
        .map(|b| format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
        .or_else(|| image::open(source).ok().and_then(|i| jpeg_data_url(&i.thumbnail(320, 214), 80)))
        .unwrap_or_default();
    THUMBS.lock().insert(key, data.clone());
    data
}

fn scan(dir: &Path) -> Vec<PathBuf> {
    fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else if is_image(&p) {
                out.push(p);
            }
        }
    }
    let mut out = vec![];
    walk(dir, &mut out);
    out.sort_by(|a, b| natural(&a.to_string_lossy(), &b.to_string_lossy()));
    out
}

fn library_groups(root: &Path) -> Vec<Group> {
    let Ok(entries) = std::fs::read_dir(root) else { return vec![] };
    let mut dirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !p.file_name().unwrap().to_string_lossy().starts_with('.'))
        .collect();
    dirs.sort_by(|a, b| natural(&a.to_string_lossy(), &b.to_string_lossy()));
    dirs.into_iter()
        .filter_map(|dir| {
            let cat = dir.file_name()?.to_string_lossy().to_string();
            let mut names: Vec<String> = std::fs::read_dir(&dir)
                .ok()?
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file() && is_image(p))
                .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
                .collect();
            if names.is_empty() {
                return None;
            }
            names.sort_by(|a, b| natural(a, b));
            let items = names
                .into_iter()
                .map(|name| {
                    let source = dir.join(&name);
                    let prepared = root.join(".thumbs").join(&cat).join(Path::new(&name).with_extension("jpg"));
                    Item { file: format!("{LIBRARY}{cat}/{name}"), name: stem(&source), thumb: thumb(prepared.exists().then_some(prepared.as_path()), &source) }
                })
                .collect();
            Some(Group { id: format!("{LIBRARY}{cat}"), name: cat, dir: None, kind: "library", items })
        })
        .collect()
}

pub fn folders(file: &Path) -> Vec<String> {
    std::fs::read_to_string(file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save_folders(file: &Path, folders: &[String]) {
    let _ = std::fs::write(file, serde_json::to_string(folders).unwrap());
}

pub fn list(library: &Path, folders_file: &Path) -> Vec<Group> {
    let web = PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())).join("Web");
    let mut sources: Vec<(String, String, Option<String>, &'static str, Vec<PathBuf>)> = vec![(
        "system".into(),
        "Windows".into(),
        None,
        "system",
        [scan(&web.join("Wallpaper")), scan(&web.join("Screen"))].concat(),
    )];
    for dir in folders(folders_file) {
        let name = Path::new(&dir).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| dir.clone());
        let files = scan(Path::new(&dir));
        sources.push((format!("folder:{dir}"), name, Some(dir), "folder", files));
    }
    // The bundled library comes first: it is the reason most people open this tab.
    let mut groups = library_groups(library);
    for (id, name, dir, kind, files) in sources {
        let items: Vec<Item> = files
            .into_iter()
            .map(|f| {
                let file = f.to_string_lossy().to_string();
                KNOWN.lock().insert(file.clone());
                Item { name: stem(&f), thumb: thumb(None, &f), file }
            })
            .collect();
        if !items.is_empty() {
            groups.push(Group { id, name, dir, kind, items });
        }
    }
    groups
}

/// "library:Raycast/blossom.jpg" → the file on disk, or None when it escapes the library.
fn library_file(library: &Path, id: &str) -> Option<PathBuf> {
    let rel = id.strip_prefix(LIBRARY)?;
    if rel.split('/').any(|p| p == ".." || p.is_empty() || p.contains('\\') || p.contains(':')) {
        return None;
    }
    Some(rel.split('/').fold(library.to_path_buf(), |acc, p| acc.join(p)))
}

/// The image a wallpaper reference points at, as a JPEG data URL the canvas can draw.
pub fn image(library: &Path, file: &str) -> Result<String, String> {
    let src = if file.starts_with(LIBRARY) {
        library_file(library, file).ok_or("wallpaper inválido")?
    } else if KNOWN.lock().contains(file) {
        PathBuf::from(file)
    } else {
        return Err("unknown wallpaper".into());
    };
    if !src.exists() {
        return Err("wallpaper não encontrado".into());
    }
    let mut img = image::open(&src).map_err(|_| "wallpaper ilegível")?;
    if img.width() > 3840 {
        img = img.resize(3840, u32::MAX, image::imageops::FilterType::Lanczos3);
    }
    jpeg_data_url(&img, 92).ok_or_else(|| "wallpaper ilegível".into())
}

/// Same as `image`, but also accepts paths that were listed in an earlier session.
pub fn image_for_project(library: &Path, file: &str) -> Result<String, String> {
    if !file.starts_with(LIBRARY) {
        KNOWN.lock().insert(file.to_string());
    }
    image(library, file)
}
