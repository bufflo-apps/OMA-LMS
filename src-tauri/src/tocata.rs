// Tocata (OpenSubsonic music server, GPL-3.0) sidecar
// Source: https://github.com/ogarcia/tocata  Release: https://github.com/ogarcia/tocata/releases/tag/0.2.0
use std::fs;
use std::io::Write;
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

static CHILD: Mutex<Option<Child>> = Mutex::new(None);
// v0.21.0: 내부서버 시작/종료를 Rust 쪽에서도 한 줄로 세운다.
// 화면(JS) 쪽 줄만으로는 부족했다. 시작이 도는 중에 종료가 다른
// 스레드에서 실행되면 방금 켠 서버가 죽어, 내부↔외부를 오갈 때
// 연결 거부가 됐다 됐다 했다. 내부 호출(시작 안의 정리 종료)은
// 잠금 없는 *_inner를 써서 자기 자신과 부딪히지 않는다.
static TOCATA_LOCK: Mutex<()> = Mutex::new(());

fn data_dir() -> PathBuf {
    crate::home_dir().join(".local/share/buffloplayer/tocata")
}
fn android_native_binary() -> Option<PathBuf> {
    // Android 10+는 쓰기 가능한 앱 폴더의 파일 실행을 막는다(W^X).
    // 그래서 ARM64 Tocata를 APK의 jniLibs/arm64-v8a/libtocata.so로 넣고,
    // 설치 때 풀린 네이티브 라이브러리 폴더에서 그대로 실행한다.
    // 그 폴더는 /proc/self/maps에 적힌 앱 .so 경로의 형제로 찾는다.
    if let Ok(maps) = fs::read_to_string("/proc/self/maps") {
        for line in maps.lines() {
            if let Some(path) = line.split_whitespace().last() {
                if path.contains("/lib/") && path.ends_with(".so") {
                    if let Some(dir) = PathBuf::from(path).parent() {
                        let cand = dir.join("libtocata.so");
                        if cand.is_file() { return Some(cand); }
                    }
                }
            }
        }
    }
    for cand in [
        "/data/data/com.bufflo.buffloplayer/lib/libtocata.so",
        "/data/user/0/com.bufflo.buffloplayer/lib/libtocata.so",
    ] {
        let p = PathBuf::from(cand);
        if p.is_file() { return Some(p); }
    }
    None
}
fn expected_arch() -> &'static str {
    if cfg!(target_arch = "aarch64") { "arm64" }
    else if cfg!(target_arch = "x86_64") { "x86_64" }
    else { std::env::consts::ARCH }
}
fn binary_matches_arch(p: &PathBuf) -> bool {
    // ELF e_machine으로 실제 아키텍처를 확인한다. 이름만 믿으면 PC에서
    // ARM64를 실행해 Exec 형식 오류(os error 8)가 난다(v30 버그).
    use std::io::Read;
    let mut head = [0u8; 20];
    let Ok(mut f) = fs::File::open(p) else { return false };
    if f.read_exact(&mut head).is_err() { return false; }
    if &head[0..4] != b"\x7fELF" { return false; }
    let machine = u16::from_le_bytes([head[18], head[19]]);
    match expected_arch() {
        "x86_64" => machine == 62,   // EM_X86_64
        "arm64" => machine == 183,   // EM_AARCH64
        _ => true,
    }
}
fn find_binary() -> Option<PathBuf> {
    #[cfg(target_os = "android")]
    if let Some(p) = android_native_binary() {
        if binary_matches_arch(&p) { return Some(p); }
    }
    if let Ok(p) = std::env::var("BUFFLO_TOCATA_BIN") {
        let p = PathBuf::from(p);
        if p.is_file() && binary_matches_arch(&p) { return Some(p); }
    }
    // AppImage: exe is $APPDIR/usr/bin/BuffloPlayer, Tauri resources live under
    // $APPDIR/usr/lib/BuffloPlayer/resources/ (older layouts: usr/resources/).
    let mut bases: Vec<PathBuf> = Vec::new();
    // cargo run / dev build: CARGO_MANIFEST_DIR is baked in at compile time and
    // points at src-tauri/ in the source tree, where tocata/tocata lives.
    // This works even when CARGO_TARGET_DIR is outside the source tree, so the
    // exe-ancestor walk below never reaches the project folder.
    bases.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")));
    if let Some(parent) = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent() {
        bases.push(parent.to_path_buf());
    }
    if let Ok(cwd) = std::env::current_dir() {
        let mut d = Some(cwd);
        for _ in 0..6 { if let Some(x)=d { bases.push(x.clone()); d=x.parent().map(|p|p.to_path_buf()); } }
    }
    if let Ok(appdir) = std::env::var("APPDIR") { bases.push(PathBuf::from(appdir)); }
    if let Ok(exe) = std::env::current_exe() {
        let mut d = exe.parent().map(|p| p.to_path_buf());
        for _ in 0..6 { if let Some(x)=d { bases.push(x.clone()); d=x.parent().map(|p|p.to_path_buf()); } }
    }
    bases.push(PathBuf::from("."));
    // 아키텍처별로 맞는 파일만 후보에 넣는다.
    // PC(x86_64)는 tocata/tocata, Android(ARM64)는 tocata/tocata-arm64.
    let rels: &[&str] = if cfg!(target_arch = "aarch64") {
        &[
            "tocata/tocata-arm64", "tocata/libtocata.so",
            "resources/tocata/tocata-arm64", "libtocata.so",
            "src-tauri/tocata/tocata-arm64", "../src-tauri/tocata/tocata-arm64",
            "buffloplayer/src-tauri/tocata/tocata-arm64",
        ]
    } else {
        &[
            "tocata/tocata", "tocata",
            "resources/tocata/tocata", "resources/tocata",
            "lib/BuffloPlayer/resources/tocata/tocata", "lib/BuffloPlayer/resources/tocata",
            "usr/lib/BuffloPlayer/resources/tocata/tocata", "usr/lib/BuffloPlayer/resources/tocata",
            "lib/BuffloMusic/resources/tocata/tocata", "lib/BuffloMusic/resources/tocata",
            "usr/lib/BuffloMusic/resources/tocata/tocata", "usr/lib/BuffloMusic/resources/tocata",
            "usr/resources/tocata/tocata", "usr/bin/tocata",
            "src-tauri/tocata/tocata", "../src-tauri/tocata/tocata",
            "buffloplayer/src-tauri/tocata/tocata", "bufflomusic/src-tauri/tocata/tocata",
        ]
    };
    for b in &bases {
        for r in rels {
            let p = b.join(r);
            if p.is_file() && binary_matches_arch(&p) { return Some(p); }
        }
    }
    None
}
fn runnable_binary() -> Option<PathBuf> {
    // Android: 네이티브 라이브러리 폴더에서 그대로 실행해야 한다(복사본은 실행 불가).
    #[cfg(target_os = "android")]
    return find_binary();
    // Copy out of the AppImage mount (may be noexec / vanish on exit) and chmod +x.
    let src = find_binary()?;
    // 아키텍처별 복사본 이름을 나눈다. 옛 tocata-bin에 ARM64가 복사돼 있어도
    // PC에서는 다시 쓰지 않는다.
    let dst = data_dir().join(format!("tocata-bin-{}", expected_arch()));
    let _ = fs::create_dir_all(data_dir());
    let need = !dst.is_file() || !binary_matches_arch(&dst) || match (fs::metadata(&src), fs::metadata(&dst)) {
        (Ok(a), Ok(b)) => a.len() != b.len(),
        _ => true,
    };
    if need && fs::copy(&src, &dst).is_err() { return Some(src); }
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = fs::set_permissions(&dst, fs::Permissions::from_mode(0o755)); }
    if dst.is_file() { Some(dst) } else { Some(src) }
}
fn running() -> bool {
    let mut g = CHILD.lock().unwrap();
    match g.as_mut() {
        Some(c) => match c.try_wait() { Ok(None) => true, _ => { *g = None; false } },
        None => false,
    }
}
fn strip_ansi(s: &str) -> String {
    let mut out = String::new();
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            // ESC [ ... final byte (@-~)
            let it = chars.by_ref();
            if it.next() == Some('[') {
                for d in it { if ('@'..='~').contains(&d) { break; } }
            }
        } else { out.push(c); }
    }
    out
}
fn password_file() -> PathBuf { data_dir().join("admin-password.txt") }
fn stored_password() -> String {
    fs::read_to_string(password_file()).map(|s| s.trim().to_string()).unwrap_or_default()
}
fn save_password(pw: &str) {
    if pw.is_empty() { return; }
    let _ = fs::create_dir_all(data_dir());
    if fs::write(password_file(), pw).is_ok() {
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = fs::set_permissions(password_file(), fs::Permissions::from_mode(0o600)); }
    }
}
fn log_password() -> String {
    let log = data_dir().join("tocata.log");
    if let Ok(s) = fs::read_to_string(log) {
        // v0.14.0: 마지막 시작 표시 뒤의 초기 비밀번호만 쓴다. DB를 백업하고
        // 새로 만든 뒤 새 비밀번호가 찍히기 전에 옛 로그의 초기 비밀번호를
        // 읽어 저장해 버리면, 그 옛 값으로 계속 접속이 거부됐다.
        let tail = match s.rfind("===== BuffloPlayer Tocata start =====") {
            Some(i) => &s[i..],
            None => &s[..],
        };
        for line in tail.lines().rev() {
            let line = strip_ansi(line);
            if let Some(i) = line.find("initial password for 'admin':") {
                let pw = line[i + "initial password for 'admin':".len()..].trim()
                    .split_whitespace().next().unwrap_or("").trim_matches(|c| c=='"' || c=='\'');
                if !pw.is_empty() { return pw.to_string(); }
            }
        }
    }
    String::new()
}
fn embedded_password_file() -> PathBuf { data_dir().join("embedded-password.txt") }
fn embedded_password() -> String {
    fs::read_to_string(embedded_password_file()).map(|s| s.trim().to_string()).unwrap_or_default()
}
fn ensure_embedded_password() -> String {
    let pw = embedded_password();
    if !pw.is_empty() { return pw; }
    let mut buf = [0u8; 12];
    let filled = fs::File::open("/dev/urandom")
        .and_then(|mut f| std::io::Read::read_exact(&mut f, &mut buf))
        .is_ok();
    if !filled {
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
            ^ ((std::process::id() as u128) << 64);
        buf.copy_from_slice(&seed.to_le_bytes()[..12]);
    }
    let pw: String = buf.iter().map(|b| format!("{b:02x}")).collect();
    let _ = fs::create_dir_all(data_dir());
    if fs::write(embedded_password_file(), &pw).is_ok() {
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = fs::set_permissions(embedded_password_file(), fs::Permissions::from_mode(0o600)); }
    }
    pw
}
fn initial_password() -> String {
    let pw = stored_password();
    if !pw.is_empty() { return pw; }
    let pw = log_password();
    if !pw.is_empty() { save_password(&pw); }
    pw
}
#[derive(PartialEq)]
enum PingState { Ok, AuthFail, NoResponse }

fn ping_with(pw: &str) -> PingState {
    // 비밀번호 인증으로 ping이 실제로 통과하는지 확인한다.
    // Tocata는 토큰 인증을 거부하므로(오류 42) p= 방식만 쓴다.
    use std::io::{Read, Write};
    if pw.is_empty() { return PingState::NoResponse; }
    let Ok(mut s) = TcpStream::connect_timeout(&"127.0.0.1:4224".parse().unwrap(),
        std::time::Duration::from_millis(500)) else { return PingState::NoResponse };
    let _ = s.set_read_timeout(Some(std::time::Duration::from_secs(3)));
    let enc = |v: &str| v.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect::<String>();
    let req = format!("GET /rest/ping.view?u=admin&p={}&v=1.16.1&c=BuffloPlayer&f=json HTTP/1.1\r\nHost: 127.0.0.1:4224\r\nConnection: close\r\n\r\n", enc(pw));
    if s.write_all(req.as_bytes()).is_err() { return PingState::NoResponse; }
    let mut body = String::new();
    let _ = s.read_to_string(&mut body);
    if body.contains("\"status\":\"ok\"") || body.contains("\"status\": \"ok\"") {
        return PingState::Ok;
    }
    // v0.10.0: 서버는 응답하는데 인증만 실패하는 경우를 구분한다.
    // 관리 패널에서 비밀번호를 바꾸면 저장된 옛 비밀번호로는 계속 접속이
    // 거부됐는데, 예전 코드는 이유를 모르고 재시작만 반복했다.
    let lower = body.to_lowercase();
    if lower.contains(" 401") || lower.contains("\"code\":40") || lower.contains("\"code\": 40")
        || lower.contains("wrong username or password") || lower.contains("invalid credentials") {
        return PingState::AuthFail;
    }
    PingState::NoResponse
}
fn ping_ok() -> bool { ping_with(&initial_password()) == PingState::Ok }
fn log_tail(lines: usize) -> String {
    let text = fs::read_to_string(data_dir().join("tocata.log")).unwrap_or_default();
    let clean = strip_ansi(&text);
    let all: Vec<&str> = clean.lines().filter(|l| !l.trim().is_empty()).collect();
    let start = all.len().saturating_sub(lines);
    all[start..].join("\n")
}
fn folder_file() -> PathBuf { data_dir().join("library-folder.txt") }
fn saved_folder() -> String {
    fs::read_to_string(folder_file()).map(|s| s.trim().to_string()).unwrap_or_default()
}
fn port_open() -> bool {
    TcpStream::connect_timeout(&"127.0.0.1:4224".parse().unwrap(),
        std::time::Duration::from_millis(300)).is_ok()
}
fn backup_db_without_password() -> Option<String> { backup_db(false) }
fn backup_db(force: bool) -> Option<String> {
    // 비밀번호를 잃거나 틀린 옛 DB: 지우지 않고 이름만 바꿔 백업한 뒤 새로 만든다.
    // 음악 파일은 건드리지 않고, 새 DB가 음악 폴더를 다시 스캔한다.
    let data = data_dir();
    let db = data.join("tocata.db");
    if !db.is_file() || (!force && !initial_password().is_empty()) { return None; }
    if force {
        let _ = fs::remove_file(password_file());
        // 옛 로그의 초기 비밀번호를 다시 읽지 않게 로그도 같이 치워 둔다.
        let stamp0 = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = fs::rename(data.join("tocata.log"),
            data.join(format!("tocata.log.bak-{stamp0}")));
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut backup = String::new();
    for suffix in ["", "-wal", "-shm"] {
        let src = data.join(format!("tocata.db{suffix}"));
        if src.is_file() {
            let dst = data.join(format!("tocata.db.bak-{stamp}{suffix}"));
            if fs::rename(&src, &dst).is_ok() && suffix.is_empty() {
                backup = dst.display().to_string();
            }
        }
    }
    if backup.is_empty() { None } else { Some(backup) }
}


fn listener_pids() -> Vec<u32> {
    // 4224 포트를 듣고 있는 프로세스 PID를 /proc에서 찾는다 (Linux/Android).
    // 옛 BuffloPlayer 창이 남긴 Tocata가 포트를 잡고 있으면 새 폴더로
    // 다시 켤 수 없어 연결 오류가 계속 났다(v37 로그).
    let mut inodes: Vec<String> = Vec::new();
    for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
        if let Ok(s) = fs::read_to_string(table) {
            for line in s.lines().skip(1) {
                let f: Vec<&str> = line.split_whitespace().collect();
                // local_address = IP:PORT(hex), st=0A(LISTEN), inode는 10번째 칸
                if f.len() > 9 && f[3] == "0A" && f[1].rsplit(':').next() == Some("1080") {
                    inodes.push(f[9].to_string());
                }
            }
        }
    }
    if inodes.is_empty() { return Vec::new(); }
    let mut pids = Vec::new();
    let own = std::process::id();
    if let Ok(entries) = fs::read_dir("/proc") {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(pid) = name.parse::<u32>() else { continue };
            if pid == own { continue; }
            // Tocata 프로세스만 건드린다 (다른 프로그램이면 죽이지 않음)
            let cmd = fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
            let cmd = String::from_utf8_lossy(&cmd).to_lowercase();
            let exe = fs::read_link(format!("/proc/{pid}/exe"))
                .map(|x| x.display().to_string().to_lowercase()).unwrap_or_default();
            if !cmd.contains("tocata") && !exe.contains("tocata") { continue; }
            if let Ok(fds) = fs::read_dir(format!("/proc/{pid}/fd")) {
                for fd in fds.flatten() {
                    if let Ok(target) = fs::read_link(fd.path()) {
                        let t = target.display().to_string();
                        if inodes.iter().any(|i| t == format!("socket:[{i}]")) {
                            pids.push(pid);
                            break;
                        }
                    }
                }
            }
        }
    }
    pids
}
fn kill_pid(pid: u32, force: bool) {
    #[cfg(unix)]
    {
        let sig = if force { "-KILL" } else { "-TERM" };
        let _ = Command::new("kill").arg(sig).arg(pid.to_string())
            .stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(not(unix))]
    { let _ = (pid, force); }
}
fn stop_orphan_tocata() -> bool {
    // 옛 창이 남긴 Tocata를 종료하고 포트가 비는지 확인한다.
    let pids = listener_pids();
    if pids.is_empty() { return !port_open(); }
    for pid in &pids { kill_pid(*pid, false); }
    for _ in 0..30 {
        if !port_open() { return true; }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    for pid in &pids { kill_pid(*pid, true); }
    for _ in 0..20 {
        if !port_open() { return true; }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    !port_open()
}

#[tauri::command]
pub async fn tocata_status() -> String {
    tauri::async_runtime::spawn_blocking(tocata_status_blocking)
        .await
        .unwrap_or_else(|_| "{\"running\":false}".to_string())
}

fn tocata_status_blocking() -> String {
    let embedded_running = crate::embedded::running();
    let pw = if embedded_running {
        embedded_password()
    } else {
        let pw = initial_password();
        if pw.is_empty() { embedded_password() } else { pw }
    };
    serde_json::json!({
        "running": running() || embedded_running || port_open(),
        "engine": if embedded_running { "embedded-rust" }
                  else if cfg!(target_os = "android") { "tocata-arm64" }
                  else { "tocata" },
        "scanning": crate::embedded::scanning(),
        "url": "http://127.0.0.1:4224",
        "binary": find_binary().map(|p| p.display().to_string()).unwrap_or_default(),
        "dataDir": data_dir().display().to_string(),
        "adminUser": "admin",
        "adminPassword": pw,
        "passwordKnown": !pw.is_empty(),
        "platform": if cfg!(target_os = "android") { "android" } else { "desktop" },
        "embeddedSupported": true,
        "binaryArch": expected_arch(),
        "source": "https://github.com/ogarcia/tocata",
        "license": "GPL-3.0"
    }).to_string()
}

#[tauri::command]
pub async fn tocata_start(music_folder: String, admin_password: Option<String>) -> Result<String, String> {
    // v0.10.0: 시작 대기(최대 60초 sleep·ping 반복)가 비동기 런타임을
    // 막아 다른 명령까지 멈추던 것을 블로킹 스레드로 분리한다.
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = TOCATA_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        tocata_start_inner(&music_folder, admin_password.as_deref().unwrap_or(""))
    }).await.map_err(|e| format!("내부서버 시작 실패: {e}"))?
}

fn tocata_start_inner(music_folder: &str, admin_password: &str) -> Result<String, String> {
    let folder = music_folder.trim().to_string();
    let supplied_pw = admin_password.trim().to_string();
    if folder.is_empty() {
        return Err("음악 폴더를 먼저 고르세요. 홈 전체가 아니라 음악이 들어 있는 폴더만 고르면 돼요.".into());
    }
    if !PathBuf::from(&folder).is_dir() {
        return Err(format!("음악 폴더를 찾을 수 없어요: {folder}"));
    }
    // Android: 앱 안 Rust 내장 서버(embedded.rs)가 기본이다.
    // PC용 Tocata 바이너리는 ARM에서 못 돌고, ARM64 Tocata는 Rust 서버가
    // 시작에 실패했을 때만 폴백으로 쓴다.
    #[cfg(target_os = "android")]
    {
        if crate::embedded::running() {
            let pw = ensure_embedded_password();
            crate::embedded::start(&folder, &data_dir(), &pw)?;
            crate::embedded::wait_ready(std::time::Duration::from_secs(180));
            return Ok(tocata_status_blocking());
        }
        if !running() && !port_open() {
            let pw = ensure_embedded_password();
            match crate::embedded::start(&folder, &data_dir(), &pw) {
                Ok(()) => {
                    crate::embedded::wait_ready(std::time::Duration::from_secs(180));
                    return Ok(tocata_status_blocking());
                }
                Err(e) => {
                    crate::append_log_line(&format!("[내장서버] Rust 서버 시작 실패, ARM64 Tocata로 폴백: {e}"));
                }
            }
        }
    }
    // 설정창에 새 비밀번호를 적어 줬고 그게 맞으면 저장해 둔다.
    // (관리 패널에서 비밀번호를 바꾼 뒤 설정창에 적어 주는 복구 경로)
    if port_open() && !supplied_pw.is_empty() && ping_with(&supplied_pw) == PingState::Ok {
        save_password(&supplied_pw);
    }
    // 이미 켜져 있고 비밀번호도 알고 ping까지 통과하고 폴더도 같으면 그대로 쓴다.
    if (running() || port_open()) && !initial_password().is_empty() && ping_ok()
        && saved_folder() == folder {
        return Ok(tocata_status_blocking());
    }
    // 서버는 응답하는데 인증만 실패하면 저장된 비밀번호가 틀린 것이다.
    let mut auth_failed = port_open() && ping_with(&initial_password()) == PingState::AuthFail;
    // 폴더가 바뀌었거나 비밀번호를 모르거나 ping이 안 되면, 옛 Tocata를
    // 여기서 종료하고 새 폴더로 다시 켠다. 옛 창이 남긴 프로세스가
    // 4224를 잡고 있어도 "옛 창을 닫으세요" 오류로 끝내지 않는다.
    if running() || crate::embedded::running() {
        let _ = tocata_stop_inner();
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    if port_open() && !stop_orphan_tocata() {
        // 못 죽였어도 Tocata가 응답하면 재사용해 연결 오류를 막는다.
        if ping_ok() {
            let _ = fs::write(folder_file(), &folder);
            return Ok(tocata_status_blocking());
        }
        return Err("4224 포트를 다른 프로그램이 쓰고 있어요. 그 프로그램을 종료한 뒤 다시 시작하세요.".into());
    }
    if auth_failed {
        crate::append_log_line("[내장서버] 저장된 비밀번호로 인증이 안 돼 옛 DB를 백업하고 새로 만듭니다");
    }
    let mut backup = if auth_failed {
        backup_db(true)
    } else {
        backup_db_without_password()
    };
    // v0.18.0: 인증 실패로 DB를 새로 만드는 경우와, 탭 전환 직후 옛
    // 프로세스가 포트/DB를 놓는 중이라 시작하자마자 죽는 경우까지
    // 포함해 최대 세 번 시도한다. 예전에는 시작하자마자 죽으면 바로
    // 실패로 끝나서 연결 거부만 남았다.
    let mut auth_retried = false;
    for attempt in 0..3 {
        let bin = runnable_binary().ok_or(if cfg!(target_os = "android") { "Android용 Tocata(libtocata.so)를 APK에서 찾을 수 없어요. build-android.sh로 다시 빌드하세요." } else { "Tocata 바이너리를 찾을 수 없어요" })?;
        let data = data_dir();
        fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        // 로그를 지우지 않는다: 초기 비밀번호가 한 번만 찍히기 때문이다.
        let mut log = fs::OpenOptions::new().create(true).append(true)
            .open(data.join("tocata.log")).map_err(|e| e.to_string())?;
        let _ = writeln!(log, "===== BuffloPlayer Tocata start =====");
        let log2 = log.try_clone().map_err(|e| e.to_string())?;
        let child = Command::new(&bin)
            .env("TOCATA_DATA_DIR", &data)
            .env("TOCATA_PORT", "4224")
            .env("TOCATA_LIBRARY_PATHS", &folder)
            .env("HOME", crate::home_dir())
            .env("TMPDIR", &data)
            .stdout(Stdio::from(log))
            .stderr(Stdio::from(log2))
            .spawn().map_err(|e| format!("Tocata 시작 실패: {e}"))?;
        *CHILD.lock().unwrap() = Some(child);
        let _ = fs::write(folder_file(), &folder);
        // 계정이 만들어지고 ping 인증까지 통과할 때까지 기다린다 (최대 약 60초).
        let mut state = PingState::NoResponse;
        for tick in 0..240 {
            // 입력한 비밀번호가 맞으면 그걸 저장하고 통과로 본다.
            if !supplied_pw.is_empty() && ping_with(&supplied_pw) == PingState::Ok {
                save_password(&supplied_pw);
                state = PingState::Ok;
                break;
            }
            state = ping_with(&initial_password());
            if state == PingState::Ok { break; }
            if state == PingState::AuthFail && !auth_retried && tick >= 40 {
                // 10초 넘게 인증만 실패하면 저장된 비밀번호가 틀린 것이다.
                // (새 DB 계정이 만들어지는 중에는 옛 비밀번호로 잠깐 실패할 수 있다)
                break;
            }
            if !running() && !port_open() {
                // 시작하자마자 죽음: 옛 프로세스가 포트/DB 잠금을 놓는
                // 중일 수 있다. 잠깐 기다렸다 정리하고 다시 켠다.
                state = PingState::NoResponse;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        if state == PingState::Ok {
            let mut status: serde_json::Value =
                serde_json::from_str(&tocata_status_blocking()).unwrap_or_default();
            if let Some(b) = backup { status["dbBackup"] = serde_json::json!(b); }
            return Ok(status.to_string());
        }
        if state == PingState::AuthFail && !auth_retried {
            // 저장된 비밀번호가 틀렸다(관리 패널에서 바꾼 경우 등).
            // 옛 DB는 백업해 두고 새로 만들어 자동 비밀번호로 다시 연결한다.
            auth_failed = true;
            auth_retried = true;
            let _ = tocata_stop_inner();
            backup = backup_db(true).or(backup);
            continue;
        }
        if attempt < 2 {
            crate::append_log_line("[내장서버] 시작이 안 돼 정리하고 다시 켭니다");
            let _ = tocata_stop_inner();
            std::thread::sleep(std::time::Duration::from_millis(1000));
            continue;
        }
        return Err(format!(
            "Tocata는 켜졌지만 연결 확인(ping)이 안 됐어요.\n--- Tocata 로그 마지막 부분 ---\n{}",
            log_tail(12)
        ));
    }
    Err("내부서버 연결에 실패했어요. 로그 버튼에서 마지막 줄을 확인하세요.".into())
}

#[tauri::command]
pub async fn tocata_stop() -> String {
    tauri::async_runtime::spawn_blocking(|| {
        let _guard = TOCATA_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        tocata_stop_inner()
    })
        .await
        .unwrap_or_else(|_| "{\"running\":false}".to_string())
}

fn tocata_stop_inner() -> String {
    crate::embedded::stop();
    let mut g = CHILD.lock().unwrap();
    if let Some(mut c) = g.take() {
        // v0.18.0: 바로 강제 종료(SIGKILL)하면 DB 잠금/포트가 늦게 풀려
        // 다음 시작이 시작하자마자 죽을 수 있다. 먼저 부드럽게 끄고
        // 최대 2초 기다린 뒤에만 강제 종료한다.
        kill_pid(c.id(), false);
        let mut exited = false;
        for _ in 0..20 {
            match c.try_wait() {
                Ok(Some(_)) => { exited = true; break; }
                _ => std::thread::sleep(std::time::Duration::from_millis(100)),
            }
        }
        if !exited { let _ = c.kill(); }
        let _ = c.wait();
    }
    drop(g);
    // 옛 창이 남긴 Tocata도 같이 정리한다 (다음 시작 때 포트 충돌 방지)
    if port_open() { let _ = stop_orphan_tocata(); }
    tocata_status_blocking()
}


#[tauri::command]
pub fn tocata_open_web() -> Result<String, String> {
    // 내부서버(토카타) 관리 패널은 http://127.0.0.1:4224/ 에 있다.
    // 설정팝업 iframe이 막힐 때를 위한 외부 브라우저 폴백.
    if !port_open() {
        return Err("내부서버가 꺼져 있어요. 먼저 [서버 시작]을 누르세요.".into());
    }
    let url = "http://127.0.0.1:4224/".to_string();
    Command::new("xdg-open").arg(&url).spawn().map_err(|e| e.to_string())?;
    Ok(url)
}
