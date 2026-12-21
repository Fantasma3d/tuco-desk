// Tuco Desk para PC: janela sem bordas (WebView2) + ícone na bandeja.
// O app sobe o servidor Node (server/index.js, que vai junto no instalador), mostra a página
// http://localhost:8770/desk.html na janela e reinicia o servidor se ele cair.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const PORT: u16 = 8770;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

struct Server {
    child: Mutex<Option<Child>>,
    quitting: AtomicBool,
    external: AtomicBool, // já havia um servidor rodando (não é nosso)
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn data_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir());
    let d = base.join("TucoDesk");
    let _ = std::fs::create_dir_all(&d);
    d
}

// tira o prefixo \\?\ que o Windows põe nos caminhos (o Node não gosta dele)
fn plain(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s).to_string())
}

fn port_open() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

fn wait_port(open: bool, max: Duration) -> bool {
    let t = Instant::now();
    while t.elapsed() < max {
        if port_open() == open {
            return true;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    false
}

// POST pequeno no servidor local (sem biblioteca de HTTP)
fn post_local(path: &str, body: &str) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
    let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else { return false };
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: localhost:{PORT}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    if s.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 64];
    matches!(s.read(&mut buf), Ok(n) if n > 0)
}

fn find_node() -> Option<PathBuf> {
    if let Ok(out) = hidden(Command::new("where").arg("node")).output() {
        if let Some(line) = String::from_utf8_lossy(&out.stdout).lines().next() {
            let p = PathBuf::from(line.trim());
            if p.exists() {
                return Some(p);
            }
        }
    }
    let mut c = vec![];
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(v) = std::env::var(var) {
            c.push(PathBuf::from(v).join("nodejs").join("node.exe"));
        }
    }
    if let Ok(v) = std::env::var("LOCALAPPDATA") {
        c.push(PathBuf::from(v).join("Programs").join("nodejs").join("node.exe"));
    }
    c.into_iter().find(|p| p.exists())
}

// a versão antiga (bandeja em PowerShell) segura a porta: fecha ela e o servidor dela
fn stop_old_tray() {
    let ps = "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -match 'tray\\\\tray\\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }";
    let _ = hidden(Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", ps])).status();
    post_local("/api/local/quit", "{}");
    wait_port(false, Duration::from_secs(6));
}

// primeira vez: inicia com o Windows pelo registro e apaga o atalho antigo (que abria a bandeja em PowerShell)
fn first_run() {
    let flag = data_dir().join("app-configurado");
    if flag.exists() {
        return;
    }
    if let Ok(exe) = std::env::current_exe() {
        let cmd = format!("\"{}\" --hidden", plain(&exe).display());
        let _ = hidden(Command::new("reg.exe").args(["add", RUN_KEY, "/v", "TucoDesk", "/t", "REG_SZ", "/d", &cmd, "/f"])).status();
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let lnk = PathBuf::from(appdata).join(r"Microsoft\Windows\Start Menu\Programs\Startup\Tuco Desk.lnk");
        let _ = std::fs::remove_file(lnk);
    }
    let _ = std::fs::write(flag, "1");
}

fn spawn_server(app: &AppHandle) -> Result<Child, String> {
    let node = find_node().ok_or("O Node.js não foi encontrado. Instale a versão LTS em nodejs.org e abra o Tuco Desk de novo.")?;
    let res = plain(&app.path().resource_dir().map_err(|e| e.to_string())?);
    let script = res.join("server").join("index.js");
    if !script.exists() {
        return Err(format!("Arquivos do servidor não encontrados em {}", res.display()));
    }
    let log = data_dir().join("servidor.log");
    if std::fs::metadata(&log).map(|m| m.len() > 1_000_000).unwrap_or(false) {
        let _ = std::fs::remove_file(&log);
    }
    let exe = std::env::current_exe().map(|p| plain(&p)).unwrap_or_default();
    hidden(Command::new(node).arg(&script))
        .current_dir(&res)
        .env("TUCO_LOG", &log)
        .env("TUCO_APP_EXE", exe)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Não consegui iniciar o servidor: {e}"))
}

fn show_error(win: &WebviewWindow, msg: &str) {
    let js = format!("window.showError && window.showError({})", serde_json_string(msg));
    let _ = win.eval(&js);
}

fn serde_json_string(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn quit(app: &AppHandle) {
    let st = app.state::<Arc<Server>>();
    st.quitting.store(true, Ordering::SeqCst);
    if !st.external.load(Ordering::SeqCst) {
        // pede para o servidor fechar sozinho (ele fecha os ajudantes: PowerShell, nvidia-smi)
        post_local("/api/local/quit", "{}");
        if let Some(mut c) = st.child.lock().unwrap().take() {
            let t = Instant::now();
            while t.elapsed() < Duration::from_secs(3) {
                if let Ok(Some(_)) = c.try_wait() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            let _ = c.kill();
        }
    }
    app.exit(0);
}

fn main() {
    let start_hidden = std::env::args().any(|a| a == "--hidden");
    let server = Arc::new(Server { child: Mutex::new(None), quitting: AtomicBool::new(false), external: AtomicBool::new(false) });

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .manage(server.clone())
        .setup(move |app| {
            let handle = app.handle().clone();

            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Tuco Desk")
                .inner_size(1180.0, 780.0)
                .min_inner_size(820.0, 560.0)
                .decorations(false)
                .shadow(true)
                .center()
                .background_color(tauri::window::Color(11, 12, 22, 255))
                .visible(!start_hidden)
                .build()?;
            {
                let w = win.clone();
                win.on_window_event(move |e| match e {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close(); // fechar = esconder na bandeja
                        let _ = w.hide();
                    }
                    // minimizar (Win+Seta para baixo, barra de tarefas) também vai para a bandeja
                    WindowEvent::Resized(_) => {
                        if w.is_minimized().unwrap_or(false) {
                            let _ = w.hide();
                            let _ = w.unminimize();
                        }
                    }
                    _ => {}
                });
            }

            // bandeja
            let open = MenuItem::with_id(app, "open", "Abrir o Tuco Desk", true, None::<&str>)?;
            let restart = MenuItem::with_id(app, "restart", "Reiniciar servidor", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let exit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &restart, &sep, &exit])?;
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().cloned().expect("ícone"))
                .tooltip("Tuco Desk")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, ev| match ev.id().as_ref() {
                    "open" => show_main(app),
                    "restart" => {
                        let app = app.clone();
                        std::thread::spawn(move || {
                            // o vigia abaixo sobe o servidor de novo
                            if !post_local("/api/local/cmd", "{\"op\":\"restart\"}") {
                                if let Some(c) = app.state::<Arc<Server>>().child.lock().unwrap().as_mut() {
                                    let _ = c.kill();
                                }
                            }
                        });
                    }
                    "quit" => quit(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            // servidor + vigia
            std::thread::spawn(move || {
                first_run();
                let st = handle.state::<Arc<Server>>().inner().clone();
                if port_open() {
                    stop_old_tray();
                    if port_open() {
                        st.external.store(true, Ordering::SeqCst);
                    }
                }
                let mut shown = false;
                let mut fails = 0u32;
                loop {
                    if st.quitting.load(Ordering::SeqCst) {
                        break;
                    }
                    if st.external.load(Ordering::SeqCst) && !port_open() {
                        st.external.store(false, Ordering::SeqCst); // o servidor de fora fechou: passa a ser nosso
                    }
                    if !st.external.load(Ordering::SeqCst) {
                        let mut guard = st.child.lock().unwrap();
                        let running = match guard.as_mut() {
                            Some(c) => matches!(c.try_wait(), Ok(None)),
                            None => false,
                        };
                        if !running {
                            *guard = None;
                            drop(guard);
                            if port_open() {
                                // servidor velho ainda fechando
                                wait_port(false, Duration::from_secs(3));
                            }
                            match spawn_server(&handle) {
                                Ok(c) => *st.child.lock().unwrap() = Some(c),
                                Err(msg) => {
                                    if let Some(w) = handle.get_webview_window("main") {
                                        show_error(&w, &msg);
                                        if !shown {
                                            let _ = w.show();
                                        }
                                    }
                                    std::thread::sleep(Duration::from_secs(10));
                                    continue;
                                }
                            }
                        }
                    }
                    if !shown {
                        if wait_port(true, Duration::from_secs(20)) {
                            if let Some(w) = handle.get_webview_window("main") {
                                let url: tauri::Url = format!("http://localhost:{PORT}/desk.html").parse().unwrap();
                                let _ = w.navigate(url);
                            }
                            shown = true;
                        } else {
                            fails += 1;
                            if let Some(w) = handle.get_webview_window("main") {
                                show_error(&w, &format!("O servidor não respondeu. Veja o log em {}", data_dir().join("servidor.log").display()));
                            }
                            if fails > 3 {
                                std::thread::sleep(Duration::from_secs(20));
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_secs(2));
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Tuco Desk")
        .run(|_app, event| {
            // a janela some mas o app continua na bandeja
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}
