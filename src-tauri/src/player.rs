// 네이티브 재생 엔진 (v0.13.0)
//
// 예전 재생은 WebKitGTK HTML5 <audio> 하나뿐이라, WebKit이 쓰는
// GStreamer 플러그인(appsink/autoaudiosink/코덱)을 못 찾으면
// NotSupportedError(코드 4)로 Sonic·DLNA·로컬 곡이 전부 안 나왔다.
// 시스템에 플러그인을 몇 번 설치해도 AppImage/release 실행 환경에서
// WebKit이 그걸 못 보는 경우가 있었다.
//
// 그래서 소리는 WebKit/GStreamer를 거치지 않고 네이티브 플레이어로 낸다.
//   1순위 mpv    : IPC 소켓으로 일시정지·탐색·볼륨·위치를 정확히 제어.
//                  주소는 stdin 플레이리스트로 넘겨 비밀번호가 argv(ps)에 안 남는다.
//   2순위 ffplay : 로컬 파일은 경로로, http(s) 주소는 curl(설정 파일 0600,
//                  argv에 비밀 없음)이 받아 stdin 파이프로 넘긴다.
//                  일시정지는 SIGSTOP/SIGCONT, 탐색·볼륨은 재시작으로 한다.
// 둘 다 없으면 화면 쪽이 예전 HTML5 audio로 폴백한다.
use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Session {
    child: Child,
    feeder: Option<Child>,
    backend: String,
    source: String,
    is_url: bool,
    started: Instant,
    seek_offset: f64,
    paused: bool,
    paused_at: Option<Instant>,
    paused_total: Duration,
    duration: f64,
    volume: u32,
    ipc: PathBuf,
    log_file: PathBuf,
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);
static GENERATION: Mutex<u64> = Mutex::new(0);

fn data_dir() -> PathBuf {
    crate::home_dir().join(".local/share/buffloplayer")
}

fn find_bin(name: &str) -> Option<PathBuf> {
    if let Ok(p) = std::env::var(format!("BUFFLO_{}_BIN", name.to_uppercase())) {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(path) = std::env::var("PATH") {
        for d in path.split(':') {
            if !d.is_empty() && !d.contains("/.mount_") {
                dirs.push(PathBuf::from(d));
            }
        }
    }
    // AppImage에서 실행되면 PATH가 마운트 쪽으로 꼬일 수 있어 시스템 경로를 직접 본다.
    for d in ["/usr/bin", "/usr/local/bin", "/bin"] {
        dirs.push(PathBuf::from(d));
    }
    dirs.push(crate::home_dir().join(".local/bin"));
    for d in dirs {
        let p = d.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn backend_name() -> String {
    if find_bin("mpv").is_some() {
        "mpv".into()
    } else if find_bin("ffplay").is_some() {
        "ffplay".into()
    } else {
        String::new()
    }
}

fn kill_child(c: &mut Child) {
    #[cfg(unix)]
    {
        let _ = Command::new("kill")
            .arg("-CONT")
            .arg(c.id().to_string())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = c.kill();
    let _ = c.wait();
}

fn stop_locked(slot: &mut Option<Session>) {
    if let Some(mut s) = slot.take() {
        kill_child(&mut s.child);
        if let Some(mut f) = s.feeder.take() {
            kill_child(&mut f);
        }
        if !s.ipc.as_os_str().is_empty() {
            let _ = fs::remove_file(&s.ipc);
        }
    }
}

fn esc_curl(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

/// ffplay에 http(s) 주소를 넘길 때 쓰는 curl 피더.
/// 주소(비밀번호 포함)는 0600 설정 파일로만 넘기고 argv에는 남기지 않는다.
fn spawn_curl_feeder(url: &str) -> Result<Child, String> {
    let curl = find_bin("curl").ok_or("curl이 없어 ffplay로 스트림을 받을 수 없어요")?;
    let dir = data_dir();
    let _ = fs::create_dir_all(&dir);
    let cfg_path = dir.join(format!(".bufflomusic-curl-{}.cfg", std::process::id()));
    let cfg = format!(
        "silent\nshow-error\nlocation\nfail\nurl = \"{}\"\n",
        esc_curl(url)
    );
    fs::write(&cfg_path, cfg).map_err(|e| format!("curl 설정 파일 생성 실패: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&cfg_path, fs::Permissions::from_mode(0o600));
    }
    let child = Command::new(curl)
        .arg("-K")
        .arg(&cfg_path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("curl 실행 실패: {e}"));
    // curl이 설정 파일을 읽을 시간을 준 뒤 지운다 (읽기 전에 지우면 실패한다).
    let cfg2 = cfg_path.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let _ = fs::remove_file(cfg2);
    });
    child
}

fn spawn_session(
    source: &str,
    duration: f64,
    volume: u32,
    start_secs: f64,
) -> Result<Session, String> {
    let is_url = source.starts_with("http://") || source.starts_with("https://");
    let dir = data_dir();
    let _ = fs::create_dir_all(&dir);
    let log_file = dir.join("player-native.log");
    let log = fs::File::create(&log_file).map_err(|e| format!("재생 로그 생성 실패: {e}"))?;
    let log2 = log.try_clone().map_err(|e| e.to_string())?;
    let volume = volume.min(100);

    if let Some(mpv) = find_bin("mpv") {
        let gen = {
            let mut g = GENERATION.lock().unwrap();
            *g += 1;
            *g
        };
        let ipc = std::env::temp_dir().join(format!(
            "bufflomusic-mpv-{}-{}.sock",
            std::process::id(),
            gen
        ));
        let _ = fs::remove_file(&ipc);
        let mut cmd = Command::new(&mpv);
        cmd.arg("--no-config")
            .arg("--no-video")
            .arg("--no-terminal")
            .arg("--msg-level=all=warn")
            .arg(format!("--input-ipc-server={}", ipc.display()))
            .arg(format!("--volume={volume}"));
        if start_secs > 0.5 {
            cmd.arg(format!("--start={start_secs:.1}"));
        }
        // 주소는 stdin 플레이리스트로: 비밀번호가 argv(ps)에 남지 않는다.
        cmd.arg("--playlist=-")
            .stdin(Stdio::piped())
            .stdout(Stdio::from(log))
            .stderr(Stdio::from(log2));
        let mut child = cmd.spawn().map_err(|e| format!("mpv 실행 실패: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = writeln!(stdin, "{source}");
        }
        return Ok(Session {
            child,
            feeder: None,
            backend: "mpv".into(),
            source: source.to_string(),
            is_url,
            started: Instant::now(),
            seek_offset: start_secs,
            paused: false,
            paused_at: None,
            paused_total: Duration::ZERO,
            duration,
            volume,
            ipc,
            log_file,
        });
    }

    if let Some(ffplay) = find_bin("ffplay") {
        let mut feeder: Option<Child> = None;
        let mut cmd = Command::new(&ffplay);
        cmd.arg("-nodisp")
            .arg("-autoexit")
            .arg("-loglevel")
            .arg("warning")
            .arg("-volume")
            .arg(volume.to_string());
        if start_secs > 0.5 {
            cmd.arg("-ss").arg(format!("{start_secs:.1}"));
        }
        if is_url {
            let mut f = spawn_curl_feeder(source)?;
            let out = f
                .stdout
                .take()
                .ok_or("curl 출력 파이프를 열지 못했어요")?;
            cmd.arg("-i").arg("pipe:0").stdin(Stdio::from(out));
            feeder = Some(f);
        } else {
            cmd.arg("-i").arg(source).stdin(Stdio::null());
        }
        cmd.stdout(Stdio::from(log)).stderr(Stdio::from(log2));
        let child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                if let Some(mut f) = feeder.take() {
                    kill_child(&mut f);
                }
                return Err(format!("ffplay 실행 실패: {e}"));
            }
        };
        return Ok(Session {
            child,
            feeder,
            backend: "ffplay".into(),
            source: source.to_string(),
            is_url,
            started: Instant::now(),
            seek_offset: start_secs,
            paused: false,
            paused_at: None,
            paused_total: Duration::ZERO,
            duration,
            volume,
            ipc: PathBuf::new(),
            log_file,
        });
    }

    Err("네이티브 플레이어(mpv/ffplay)가 없어요".into())
}

fn log_tail(path: &PathBuf) -> String {
    let s = fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = s.lines().filter(|l| !l.trim().is_empty()).collect();
    let tail = lines[lines.len().saturating_sub(6)..].join("\n");
    crate::mask_secrets(&tail)
}

fn estimated_position(s: &Session) -> f64 {
    let mut elapsed = s.started.elapsed();
    elapsed = elapsed.saturating_sub(s.paused_total);
    if let Some(at) = s.paused_at {
        elapsed = elapsed.saturating_sub(at.elapsed());
    }
    let pos = s.seek_offset + elapsed.as_secs_f64();
    if s.duration > 0.0 {
        pos.min(s.duration)
    } else {
        pos
    }
}

#[cfg(unix)]
fn mpv_ipc(ipc: &PathBuf, command_json: &str) -> Option<serde_json::Value> {
    use std::os::unix::net::UnixStream;
    let mut stream = UnixStream::connect(ipc).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
    stream.write_all(command_json.as_bytes()).ok()?;
    stream.write_all(b"\n").ok()?;
    // mpv는 이벤트 줄을 먼저 보낼 수 있어 data/error가 있는 줄을 찾는다.
    let mut buf = String::new();
    let mut chunk = [0u8; 4096];
    for _ in 0..8 {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.push_str(&String::from_utf8_lossy(&chunk[..n]));
                for line in buf.lines() {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                        if v.get("error").is_some() {
                            return Some(v);
                        }
                    }
                }
            }
            Err(_) => break,
        }
    }
    None
}
#[cfg(not(unix))]
fn mpv_ipc(_ipc: &PathBuf, _command_json: &str) -> Option<serde_json::Value> {
    None
}

fn mpv_get(s: &Session, prop: &str) -> Option<f64> {
    let v = mpv_ipc(
        &s.ipc,
        &format!("{{\"command\":[\"get_property\",\"{prop}\"]}}"),
    )?;
    v.get("data").and_then(|d| d.as_f64())
}

fn status_json(
    playing: bool,
    paused: bool,
    ended: bool,
    backend: &str,
    position: f64,
    duration: f64,
    error: &str,
) -> String {
    serde_json::json!({
        "playing": playing,
        "paused": paused,
        "ended": ended,
        "backend": backend,
        "position": position,
        "duration": duration,
        "error": error,
    })
    .to_string()
}

fn play_blocking(
    source: String,
    duration: f64,
    volume: u32,
    start_secs: f64,
) -> Result<String, String> {
    let source = source.trim().to_string();
    if source.is_empty() {
        return Err("재생할 주소가 없어요".into());
    }
    let mut slot = SESSION.lock().unwrap();
    stop_locked(&mut slot);
    let mut session = spawn_session(&source, duration, volume, start_secs)?;
    // 바로 죽으면(코덱/주소/장치 문제) 성공인 척하지 않고 이유를 돌려준다.
    std::thread::sleep(Duration::from_millis(450));
    if let Ok(Some(status)) = session.child.try_wait() {
        let tail = log_tail(&session.log_file);
        let backend = session.backend.clone();
        if let Some(mut f) = session.feeder.take() {
            kill_child(&mut f);
        }
        return Err(format!(
            "{backend} 재생 시작 실패 (종료 코드 {:?}){}",
            status.code(),
            if tail.is_empty() {
                String::new()
            } else {
                format!("\n{tail}")
            }
        ));
    }
    let backend = session.backend.clone();
    *slot = Some(session);
    Ok(status_json(true, false, false, &backend, start_secs, duration, ""))
}

fn status_blocking() -> String {
    let mut slot = SESSION.lock().unwrap();
    let Some(s) = slot.as_mut() else {
        return status_json(false, false, false, &backend_name(), 0.0, 0.0, "");
    };
    match s.child.try_wait() {
        Ok(Some(status)) => {
            let backend = s.backend.clone();
            let duration = s.duration;
            let tail = log_tail(&s.log_file);
            let code = status.code().unwrap_or(-1);
            // 정상 종료(0)면 곡 끝, 아니면 오류로 알린다.
            let error = if code == 0 {
                String::new()
            } else {
                format!(
                    "{backend} 재생이 중간에 끝났어요 (종료 코드 {code}){}",
                    if tail.is_empty() {
                        String::new()
                    } else {
                        format!("\n{tail}")
                    }
                )
            };
            stop_locked(&mut slot);
            status_json(false, false, true, &backend, duration, duration, &error)
        }
        _ => {
            let (position, duration) = if s.backend == "mpv" {
                (
                    mpv_get(s, "time-pos").unwrap_or_else(|| estimated_position(s)),
                    mpv_get(s, "duration").unwrap_or(s.duration),
                )
            } else {
                (estimated_position(s), s.duration)
            };
            if duration > 0.0 {
                s.duration = duration;
            }
            status_json(true, s.paused, false, &s.backend.clone(), position, duration, "")
        }
    }
}

fn signal_child(s: &Session, sig: &str) {
    #[cfg(unix)]
    {
        let _ = Command::new("kill")
            .arg(sig)
            .arg(s.child.id().to_string())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if let Some(f) = &s.feeder {
            let _ = Command::new("kill")
                .arg(sig)
                .arg(f.id().to_string())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = (s, sig);
    }
}

fn pause_blocking(on: bool) -> Result<String, String> {
    let mut slot = SESSION.lock().unwrap();
    let Some(s) = slot.as_mut() else {
        return Ok(status_json(false, false, false, &backend_name(), 0.0, 0.0, ""));
    };
    if s.paused == on {
        return Ok(status_json(true, s.paused, false, &s.backend.clone(), estimated_position(s), s.duration, ""));
    }
    if s.backend == "mpv" {
        let _ = mpv_ipc(
            &s.ipc,
            &format!("{{\"command\":[\"set_property\",\"pause\",{}]}}", on),
        );
    } else {
        signal_child(s, if on { "-STOP" } else { "-CONT" });
    }
    if on {
        s.paused_at = Some(Instant::now());
    } else if let Some(at) = s.paused_at.take() {
        s.paused_total += at.elapsed();
    }
    s.paused = on;
    Ok(status_json(true, s.paused, false, &s.backend.clone(), estimated_position(s), s.duration, ""))
}

fn restart_at(s: Session, secs: f64, volume: u32, keep_paused: bool) -> Result<Session, String> {
    let source = s.source.clone();
    let duration = s.duration;
    let mut old = Some(s);
    stop_locked(&mut old);
    let mut session = spawn_session(&source, duration, volume, secs)?;
    std::thread::sleep(Duration::from_millis(300));
    if let Ok(Some(status)) = session.child.try_wait() {
        let tail = log_tail(&session.log_file);
        if let Some(mut f) = session.feeder.take() {
            kill_child(&mut f);
        }
        return Err(format!(
            "재생 재시작 실패 (종료 코드 {:?}){}",
            status.code(),
            if tail.is_empty() { String::new() } else { format!("\n{tail}") }
        ));
    }
    if keep_paused {
        if session.backend == "mpv" {
            let _ = mpv_ipc(&session.ipc, "{\"command\":[\"set_property\",\"pause\",true]}");
        } else {
            signal_child(&session, "-STOP");
        }
        session.paused = true;
        session.paused_at = Some(Instant::now());
    }
    Ok(session)
}

fn seek_blocking(secs: f64) -> Result<String, String> {
    let mut slot = SESSION.lock().unwrap();
    let Some(s) = slot.as_mut() else {
        return Ok(status_json(false, false, false, &backend_name(), 0.0, 0.0, ""));
    };
    let secs = secs.max(0.0);
    if s.backend == "mpv" {
        let _ = mpv_ipc(
            &s.ipc,
            &format!("{{\"command\":[\"seek\",{secs:.1},\"absolute\"]}}"),
        );
        s.seek_offset = secs;
        s.started = Instant::now();
        s.paused_total = Duration::ZERO;
        if s.paused {
            s.paused_at = Some(Instant::now());
        }
        return Ok(status_json(true, s.paused, false, "mpv", secs, s.duration, ""));
    }
    let old = slot.take().unwrap();
    let paused = old.paused;
    let volume = old.volume;
    let session = restart_at(old, secs, volume, paused)?;
    let backend = session.backend.clone();
    let duration = session.duration;
    *slot = Some(session);
    Ok(status_json(true, paused, false, &backend, secs, duration, ""))
}

fn volume_blocking(volume: u32) -> Result<String, String> {
    let mut slot = SESSION.lock().unwrap();
    let Some(s) = slot.as_mut() else {
        return Ok(status_json(false, false, false, &backend_name(), 0.0, 0.0, ""));
    };
    let volume = volume.min(100);
    if s.backend == "mpv" {
        let _ = mpv_ipc(
            &s.ipc,
            &format!("{{\"command\":[\"set_property\",\"volume\",{volume}]}}"),
        );
        s.volume = volume;
        return Ok(status_json(true, s.paused, false, "mpv", estimated_position(s), s.duration, ""));
    }
    // ffplay는 실행 중 볼륨 변경이 안 돼 현재 위치에서 재시작한다.
    let pos = estimated_position(s);
    let old = slot.take().unwrap();
    let paused = old.paused;
    let session = restart_at(old, pos, volume, paused)?;
    let backend = session.backend.clone();
    let duration = session.duration;
    *slot = Some(session);
    Ok(status_json(true, paused, false, &backend, pos, duration, ""))
}

#[tauri::command]
pub async fn native_player_status() -> String {
    tauri::async_runtime::spawn_blocking(status_blocking)
        .await
        .unwrap_or_else(|_| status_json(false, false, false, "", 0.0, 0.0, ""))
}

#[tauri::command]
pub async fn native_player_backend() -> String {
    serde_json::json!({
        "backend": backend_name(),
        "mpv": find_bin("mpv").map(|p| p.display().to_string()).unwrap_or_default(),
        "ffplay": find_bin("ffplay").map(|p| p.display().to_string()).unwrap_or_default(),
    })
    .to_string()
}

#[tauri::command]
pub async fn native_play(
    source: String,
    duration: f64,
    volume: u32,
    start_secs: f64,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || play_blocking(source, duration, volume, start_secs))
        .await
        .map_err(|e| format!("네이티브 재생 실행 실패: {e}"))?
}

#[tauri::command]
pub async fn native_pause(on: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || pause_blocking(on))
        .await
        .map_err(|e| format!("일시정지 실패: {e}"))?
}

#[tauri::command]
pub async fn native_seek(secs: f64) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || seek_blocking(secs))
        .await
        .map_err(|e| format!("탐색 실패: {e}"))?
}

#[tauri::command]
pub async fn native_volume(volume: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || volume_blocking(volume))
        .await
        .map_err(|e| format!("볼륨 변경 실패: {e}"))?
}

#[tauri::command]
pub async fn native_stop() -> String {
    tauri::async_runtime::spawn_blocking(|| {
        let mut slot = SESSION.lock().unwrap();
        stop_locked(&mut slot);
        status_json(false, false, false, &backend_name(), 0.0, 0.0, "")
    })
    .await
    .unwrap_or_else(|_| status_json(false, false, false, "", 0.0, 0.0, ""))
}
