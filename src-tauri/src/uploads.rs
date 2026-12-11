//! Large binary payloads from the renderer (recorded audio, webcam, exports) arrive in
//! chunks into temp files, named by a token; commands then take the file by its token.

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use tauri::ipc::{InvokeBody, Request};

static FILES: Lazy<Mutex<HashMap<String, PathBuf>>> = Lazy::new(|| Mutex::new(HashMap::new()));

fn dir() -> PathBuf {
    let d = std::env::temp_dir().join("Zinc Studio").join("uploads");
    let _ = std::fs::create_dir_all(&d);
    d
}

#[tauri::command]
pub fn begin_stream() -> Result<String, String> {
    let token = uuid::Uuid::new_v4().to_string();
    let file = dir().join(format!("{token}.bin"));
    std::fs::File::create(&file).map_err(|e| e.to_string())?;
    FILES.lock().insert(token.clone(), file);
    Ok(token)
}

#[tauri::command]
pub fn write_stream_chunk(request: Request<'_>) -> Result<(), String> {
    let token = request.headers().get("token").and_then(|v| v.to_str().ok()).ok_or("token ausente")?.to_string();
    let file = FILES.lock().get(&token).cloned().ok_or("token desconhecido")?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("esperava bytes".into()) };
    let mut f = std::fs::OpenOptions::new().append(true).open(file).map_err(|e| e.to_string())?;
    f.write_all(bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn abort_stream(token: String) {
    if let Some(f) = FILES.lock().remove(&token) {
        let _ = std::fs::remove_file(f);
    }
}

/// Hands the uploaded file over to the caller (who moves or deletes it).
pub fn take(token: &Option<String>) -> Option<PathBuf> {
    token.as_ref().and_then(|t| FILES.lock().remove(t))
}
