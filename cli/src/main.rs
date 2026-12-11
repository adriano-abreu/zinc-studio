//! `zinc`: the Zinc Studio command line, made for scripts and AI agents.
//!
//! It talks to the running app over the local control channel (src-tauri/src/control.rs),
//! starting the app in the tray when it is not running. Every command prints one JSON
//! object on stdout (`{"ok": true, ...}` or `{"ok": false, "error": ...}`) and exits with
//! 0 or 1; progress goes to stderr.

use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Command, ExitCode, Stdio};
use std::time::{Duration, Instant};

const HELP: &str = r#"zinc: grave a tela com o Zinc Studio pela linha de comando (feito para agentes de IA).

Toda saída em stdout é um único JSON: {"ok": true, ...} ou {"ok": false, "error": "..."}.
Código de saída 0 em sucesso, 1 em erro. Progresso vai para stderr.
O Zinc Studio é aberto na bandeja automaticamente quando não está rodando.

USO
  zinc status                         estado do app (rodando, gravando, pastas)
  zinc sources                        monitores e janelas que podem ser gravados
  zinc record start [ALVO] [OPÇÕES]   começa a gravar e volta na hora
  zinc record stop                    para, salva e mostra o projeto criado
  zinc record pause | resume          pausa/retoma (trechos pausados já saem cortados)
  zinc record cancel                  descarta a gravação em andamento
  zinc record [ALVO] [OPÇÕES] --duration SEG
                                      grava SEG segundos, para e mostra o projeto
  zinc projects [--limit N]           projetos, do mais novo ao mais antigo
  zinc project [ID|last] [--full]     detalhes de um projeto (--full: project.json inteiro)
  zinc export [ID|last] [OPÇÕES]      exporta com zoom automático, cursor e fundo
  zinc open [ID|last]                 abre o projeto no editor
  zinc show | launch | quit           mostra a janela, só inicia o app, encerra o app

ALVO (padrão: monitor principal inteiro)
  --display ID        monitor: DISPLAY1, 1, primary (veja `zinc sources`)
  --window TEXTO      janela pelo HWND ou por parte do título
  --area X,Y,L,A      retângulo em pixels físicos a partir do canto do monitor

OPÇÕES DE GRAVAÇÃO
  --mic [ID]          grava o microfone (sem ID: o padrão do sistema)
  --system-audio      grava o áudio do sistema
  --countdown N       contagem regressiva na tela (0 a 10, padrão 0)
  --highlight-area    escurece o resto da tela ao gravar uma área
  --show-ui           depois de parar, abre o mini player/editor como na gravação manual

OPÇÕES DE EXPORTAÇÃO
  --out CAMINHO       arquivo de saída absoluto (padrão: pasta de vídeos, nome do projeto)
  --format F          mp4 | hevc | gif           (padrão mp4)
  --height H          720 | 1080 | 1440 | 2160   (padrão 1080)
  --fps N             24 | 30 | 60               (padrão 60)
  --quality Q         studio | social | web      (padrão studio)
  --no-loop           GIF toca uma vez só

EXEMPLOS
  zinc record start --window "Visual Studio Code" --mic
  zinc record stop
  zinc export last --out C:\Videos\demo.mp4 --height 1080 --fps 30
  zinc record --area 0,0,1280,720 --duration 15 && zinc export last --format gif --height 720
"#;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = run(&args);
    let (ok, out) = match result {
        Ok(Value::Object(mut m)) => {
            m.insert("ok".into(), json!(true));
            (true, Value::Object(m))
        }
        Ok(v) => (true, json!({ "ok": true, "data": v })),
        Err(e) => (false, json!({ "ok": false, "error": e })),
    };
    // Put "ok" first: easier to read for humans and models alike.
    let mut ordered = Map::new();
    ordered.insert("ok".into(), json!(ok));
    if let Value::Object(m) = out {
        for (k, v) in m {
            if k != "ok" {
                ordered.insert(k, v);
            }
        }
    }
    println!("{}", serde_json::to_string_pretty(&Value::Object(ordered)).unwrap());
    if ok {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

// ---------- arguments ----------

struct Args {
    positional: Vec<String>,
    flags: Map<String, Value>,
}

/// Flags that take no value; every other `--flag` takes the next word.
const SWITCHES: &[&str] = &["system-audio", "highlight-area", "show-ui", "full", "no-loop", "help"];

fn parse(args: &[String]) -> Result<Args, String> {
    let mut positional = vec![];
    let mut flags = Map::new();
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        if let Some(name) = a.strip_prefix("--") {
            let (name, inline) = match name.split_once('=') {
                Some((n, v)) => (n.to_string(), Some(v.to_string())),
                None => (name.to_string(), None),
            };
            if let Some(v) = inline {
                flags.insert(name, json!(v));
            } else if SWITCHES.contains(&name.as_str()) {
                flags.insert(name, json!(true));
            } else if name == "mic" {
                // --mic alone means the default microphone.
                match args.get(i + 1).filter(|n| !n.starts_with("--")) {
                    Some(v) => {
                        flags.insert(name, json!(v));
                        i += 1;
                    }
                    None => {
                        flags.insert(name, json!("default"));
                    }
                }
            } else {
                let v = args.get(i + 1).ok_or(format!("--{name} precisa de um valor"))?;
                flags.insert(name, json!(v));
                i += 1;
            }
        } else if a == "-h" {
            flags.insert("help".into(), json!(true));
        } else {
            positional.push(a.clone());
        }
        i += 1;
    }
    Ok(Args { positional, flags })
}

impl Args {
    fn str(&self, k: &str) -> Option<String> {
        self.flags.get(k).and_then(|v| v.as_str()).map(String::from)
    }
    fn on(&self, k: &str) -> bool {
        self.flags.get(k).and_then(|v| v.as_bool()).unwrap_or(false)
    }
    fn num(&self, k: &str) -> Result<Option<f64>, String> {
        match self.str(k) {
            None => Ok(None),
            Some(s) => s.trim().parse::<f64>().map(Some).map_err(|_| format!("--{k} deve ser um número")),
        }
    }
    fn id(&self, at: usize) -> String {
        self.positional.get(at).cloned().unwrap_or_else(|| "last".into())
    }
}

// ---------- commands ----------

fn run(raw: &[String]) -> Result<Value, String> {
    let a = parse(raw)?;
    let cmd = a.positional.first().map(String::as_str).unwrap_or("help");
    if a.on("help") || cmd == "help" {
        print!("{HELP}");
        std::process::exit(0);
    }
    match cmd {
        "status" => match connect_existing() {
            Some(c) => call(&c, "status", json!({})).map(|mut s| {
                s["running"] = json!(true);
                s
            }),
            None => Ok(json!({ "running": false })),
        },
        "launch" => {
            let c = ensure_app()?;
            call(&c, "status", json!({}))
        }
        "sources" => call(&ensure_app()?, "sources", json!({})),
        "record" => record(&a),
        "projects" => {
            let limit = a.num("limit")?.unwrap_or(20.0) as u64;
            call(&ensure_app()?, "projects", json!({ "limit": limit })).map(|v| json!({ "projects": v }))
        }
        "project" => call(&ensure_app()?, "project", json!({ "id": a.id(1), "full": a.on("full") })),
        "export" => export(&a),
        "open" => call(&ensure_app()?, "open", json!({ "id": a.id(1) })),
        "show" => call(&ensure_app()?, "show", json!({})).map(|_| json!({})),
        "quit" => match connect_existing() {
            Some(c) => call(&c, "quit", json!({})).map(|_| json!({ "quit": true })),
            None => Ok(json!({ "quit": false, "running": false })),
        },
        other => Err(format!("comando desconhecido: {other} (veja `zinc help`)")),
    }
}

fn record_args(a: &Args) -> Result<Value, String> {
    let mut m = Map::new();
    if let Some(d) = a.str("display") {
        m.insert("display".into(), json!(d));
    }
    if let Some(w) = a.str("window") {
        m.insert("window".into(), json!(w));
    }
    if let Some(area) = a.str("area") {
        let n: Vec<f64> = area.split(|c| c == ',' || c == 'x' || c == ' ').filter(|s| !s.is_empty()).map(|s| s.trim().parse::<f64>()).collect::<Result<_, _>>().map_err(|_| "--area deve ser X,Y,LARGURA,ALTURA".to_string())?;
        if n.len() != 4 {
            return Err("--area deve ser X,Y,LARGURA,ALTURA".into());
        }
        m.insert("area".into(), json!({ "x": n[0], "y": n[1], "w": n[2], "h": n[3] }));
    }
    if let Some(mic) = a.str("mic") {
        m.insert("mic".into(), json!(mic));
    }
    m.insert("systemAudio".into(), json!(a.on("system-audio")));
    m.insert("highlightArea".into(), json!(a.on("highlight-area")));
    m.insert("showUi".into(), json!(a.on("show-ui")));
    m.insert("countdown".into(), json!(a.num("countdown")?.unwrap_or(0.0).max(0.0) as u64));
    Ok(Value::Object(m))
}

fn record(a: &Args) -> Result<Value, String> {
    let sub = a.positional.get(1).map(String::as_str);
    match sub {
        Some("stop") => call(&ensure_app()?, "record.stop", json!({})).map(|p| json!({ "project": p })),
        Some("cancel") => call(&ensure_app()?, "record.cancel", json!({})),
        Some("pause") => call(&ensure_app()?, "record.pause", json!({})),
        Some("resume") => call(&ensure_app()?, "record.resume", json!({})),
        Some("start") => {
            let c = ensure_app()?;
            call(&c, "record.start", record_args(a)?).map(|r| json!({ "recording": r, "next": "zinc record stop" }))
        }
        None => {
            let secs = a.num("duration")?.ok_or("use `zinc record start` ou `zinc record --duration SEGUNDOS`")?;
            if !(0.5..=4.0 * 3600.0).contains(&secs) {
                return Err("--duration deve ficar entre 0,5 s e 4 h".into());
            }
            let c = ensure_app()?;
            let started = call(&c, "record.start", record_args(a)?)?;
            eprintln!("gravando por {secs} s…");
            std::thread::sleep(Duration::from_secs_f64(secs));
            let project = call(&c, "record.stop", json!({}))?;
            Ok(json!({ "recording": started, "project": project }))
        }
        Some(other) => Err(format!("subcomando desconhecido: record {other}")),
    }
}

fn export(a: &Args) -> Result<Value, String> {
    let mut m = Map::new();
    m.insert("id".into(), json!(a.id(1)));
    if let Some(out) = a.str("out") {
        let p = PathBuf::from(&out);
        let abs = if p.is_absolute() { p } else { std::env::current_dir().map_err(|e| e.to_string())?.join(p) };
        m.insert("out".into(), json!(abs.to_string_lossy()));
    }
    if let Some(f) = a.str("format") {
        m.insert("format".into(), json!(f.to_lowercase()));
    }
    if let Some(q) = a.str("quality") {
        m.insert("quality".into(), json!(q.to_lowercase()));
    }
    if let Some(h) = a.str("height") {
        let h = match h.to_lowercase().trim_end_matches('p') {
            "4k" => 2160,
            s => s.parse::<u64>().map_err(|_| "--height deve ser 720, 1080, 1440 ou 2160".to_string())?,
        };
        m.insert("height".into(), json!(h));
    }
    if let Some(f) = a.num("fps")? {
        m.insert("fps".into(), json!(f as u64));
    }
    m.insert("gifLoop".into(), json!(!a.on("no-loop")));
    let c = ensure_app()?;
    let mut last = String::new();
    let started = Instant::now();
    let r = call_with(&c, "export", Value::Object(m), |ev| {
        if ev["event"] == "progress" {
            let stage = ev["stage"].as_str().unwrap_or("");
            // Steps of 10%: agents read stderr too, so keep it short.
            let pct = (ev["progress"].as_f64().unwrap_or(0.0) * 10.0).floor() * 10.0;
            let line = format!("{stage} {pct}%");
            if line != last {
                eprintln!("{line}");
                last = line;
            }
        }
    })?;
    let mut r = r;
    r["seconds"] = json!((started.elapsed().as_secs_f64() * 10.0).round() / 10.0);
    Ok(r)
}

// ---------- connection ----------

struct Conn {
    addr: SocketAddr,
    token: String,
}

fn control_file() -> PathBuf {
    let base = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    base.join("Zinc Studio").join("control.json")
}

fn connect_existing() -> Option<Conn> {
    let info: Value = serde_json::from_str(&std::fs::read_to_string(control_file()).ok()?).ok()?;
    let port = info["port"].as_u64()? as u16;
    let conn = Conn { addr: SocketAddr::from(([127, 0, 0, 1], port)), token: info["token"].as_str()?.to_string() };
    TcpStream::connect_timeout(&conn.addr, Duration::from_millis(500)).ok()?;
    Some(conn)
}

/// The installed or freshly built Zinc Studio executable.
fn find_app() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ZINC_STUDIO_EXE").map(PathBuf::from).filter(|p| p.exists()) {
        return Some(p);
    }
    let mut candidates = vec![];
    if let Ok(me) = std::env::current_exe() {
        if let Some(dir) = me.parent() {
            candidates.push(dir.join("zinc-studio.exe"));
            candidates.push(dir.join("Zinc Studio.exe"));
            // Development: cli/target/<profile>/zinc.exe next to src-tauri/target/<profile>/.
            for profile in ["release", "debug"] {
                candidates.push(dir.join("..").join("..").join("..").join("src-tauri").join("target").join(profile).join("zinc-studio.exe"));
            }
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local.join("Zinc Studio").join("zinc-studio.exe"));
        candidates.push(local.join("Programs").join("Zinc Studio").join("zinc-studio.exe"));
    }
    candidates.into_iter().find(|p| p.exists())
}

fn ensure_app() -> Result<Conn, String> {
    if let Some(c) = connect_existing() {
        wait_ready(&c)?;
        return Ok(c);
    }
    let exe = find_app().ok_or("Zinc Studio não encontrado: instale o app ou defina ZINC_STUDIO_EXE com o caminho do zinc-studio.exe")?;
    let _ = std::fs::remove_file(control_file());
    // Detached and without our stdio: otherwise the shell (or the agent) running `zinc` would
    // wait on the app, which keeps living in the tray, before seeing our output end.
    let mut cmd = Command::new(&exe);
    cmd.arg("--background").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Windows hands every inheritable handle to a child, not just its stdio. When an agent
        // captures our output through a pipe, the app would keep that pipe open for as long
        // as it lives in the tray, and the agent would never see `zinc` finish.
        #[link(name = "kernel32")]
        extern "system" {
            fn GetStdHandle(which: u32) -> isize;
            fn SetHandleInformation(handle: isize, mask: u32, flags: u32) -> i32;
        }
        const HANDLE_FLAG_INHERIT: u32 = 1;
        for which in [-10i32 as u32, -11i32 as u32, -12i32 as u32] {
            unsafe {
                let h = GetStdHandle(which);
                if h != 0 && h != -1 {
                    SetHandleInformation(h, HANDLE_FLAG_INHERIT, 0);
                }
            }
        }
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn().map_err(|e| format!("não deu para abrir {}: {e}", exe.display()))?;
    eprintln!("abrindo o Zinc Studio…");
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if let Some(c) = connect_existing() {
            wait_ready(&c)?;
            return Ok(c);
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Err("o Zinc Studio não respondeu em 30 s".into())
}

/// Waits until the main window can take recordings and exports.
fn wait_ready(c: &Conn) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if call(c, "status", json!({}))?["ready"].as_bool().unwrap_or(false) {
            return Ok(());
        }
        if Instant::now() > deadline {
            return Err("a janela principal do Zinc Studio não carregou".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn call(c: &Conn, cmd: &str, args: Value) -> Result<Value, String> {
    call_with(c, cmd, args, |_| {})
}

fn call_with(c: &Conn, cmd: &str, args: Value, mut on_event: impl FnMut(&Value)) -> Result<Value, String> {
    let mut sock = TcpStream::connect_timeout(&c.addr, Duration::from_secs(3)).map_err(|e| format!("sem conexão com o Zinc Studio: {e}"))?;
    let req = json!({ "token": c.token, "cmd": cmd, "args": args });
    sock.write_all(format!("{req}\n").as_bytes()).map_err(|e| e.to_string())?;
    let reader = BufReader::new(sock);
    for line in reader.lines() {
        let line = line.map_err(|e| format!("conexão perdida: {e}"))?;
        if line.trim().is_empty() {
            continue;
        }
        let v: Value = serde_json::from_str(&line).map_err(|e| format!("resposta inválida: {e}"))?;
        if v.get("event").is_some() {
            on_event(&v);
            continue;
        }
        return if v["ok"].as_bool() == Some(true) {
            Ok(v.get("data").cloned().unwrap_or(Value::Null))
        } else {
            Err(v["error"].as_str().unwrap_or("erro desconhecido").to_string())
        };
    }
    Err("o Zinc Studio fechou a conexão sem responder".into())
}
