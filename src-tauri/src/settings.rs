//! App settings the Rust side acts on (folders, login item, shortcuts, encoders), kept in
//! settings.json in the data folder. Same file format as the Electron version.

use once_cell::sync::OnceCell;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub launch_at_login: bool,
    /// What a launch (or a second launch while running) shows: "toolbar" or "projects".
    pub open_on_launch: String,
    /// Where new projects go; None is the default folder in the data folder.
    pub projects_dir: Option<String>,
    /// Folders projects were saved to before the last change, so they still show up.
    pub past_project_dirs: Vec<String>,
    pub show_recording_bar: bool,
    /// Folder the export dialog opens in; None is the Videos folder.
    pub export_dir: Option<String>,
    pub show_quick_export: bool,
    pub always_keep_quick_project: bool,
    pub hardware_encoding: bool,
    pub gpu_acceleration: bool,
    pub shortcuts: BTreeMap<String, String>,
}

pub fn default_shortcuts() -> BTreeMap<String, String> {
    [("toolbar", "Alt+Shift+R"), ("stop", "Alt+Shift+S"), ("pause", "Alt+Shift+P"), ("cancel", "Alt+Shift+X")]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            launch_at_login: false,
            open_on_launch: "toolbar".into(),
            projects_dir: None,
            past_project_dirs: vec![],
            show_recording_bar: true,
            export_dir: None,
            show_quick_export: true,
            always_keep_quick_project: false,
            hardware_encoding: true,
            gpu_acceleration: true,
            shortcuts: default_shortcuts(),
        }
    }
}

static FILE: OnceCell<PathBuf> = OnceCell::new();
static CURRENT: OnceCell<Mutex<Settings>> = OnceCell::new();

pub fn init(file: PathBuf) {
    let _ = FILE.set(file);
}

fn load() -> Settings {
    let mut s: Settings = FILE
        .get()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let mut shortcuts = default_shortcuts();
    shortcuts.extend(s.shortcuts.clone());
    s.shortcuts = shortcuts;
    s
}

pub fn get() -> Settings {
    CURRENT.get_or_init(|| Mutex::new(load())).lock().clone()
}

/// Merges a JSON patch (camelCase keys, as the renderer sends it) and saves.
pub fn patch(patch: &Value) -> Settings {
    let cell = CURRENT.get_or_init(|| Mutex::new(load()));
    let mut cur = cell.lock();
    let mut value = serde_json::to_value(&*cur).unwrap();
    if let (Some(obj), Some(p)) = (value.as_object_mut(), patch.as_object()) {
        for (k, v) in p {
            obj.insert(k.clone(), v.clone());
        }
    }
    if let Ok(next) = serde_json::from_value::<Settings>(value) {
        *cur = next;
    }
    if let Some(f) = FILE.get() {
        if let Err(e) = std::fs::write(f, serde_json::to_string_pretty(&*cur).unwrap()) {
            log::error!("não foi possível salvar as configurações: {e}");
        }
    }
    cur.clone()
}
