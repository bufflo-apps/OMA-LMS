// OMA-LMS v4: LMS(Lyrion Music Server) 전용 플레이어.
// 한 번에 한 소스만 연결한다: LMS 하나, 선택한 플레이어 하나(또는 자동).
// LMS 백엔드는 원본 BuffloMusic v40 servers.rs의 LMS 부분을 가져온
// lms.rs가 전부 담당한다 (async + spawn_blocking 명령 하나).
// 자동 연결/자동 실행 없음: 사용자가 연결 버튼을 눌러야 접속한다.

mod lms;

use omalms_core::Settings;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

struct AppState(Mutex<Settings>);

fn data_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".local/share/omalms")
}

fn settings_path() -> PathBuf {
    data_dir().join("settings.json")
}

fn load_settings() -> Settings {
    let mut s: Settings = std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    s.clamp();
    s
}

fn save_settings_file(s: &Settings) {
    let _ = std::fs::create_dir_all(data_dir());
    if let Ok(t) = serde_json::to_string_pretty(s) {
        let path = settings_path();
        if std::fs::write(&path, t).is_ok() {
            // LMS 인증을 켠 경우에만 쓰는 선택 입력(user/pass)이 들어갈 수
            // 있어 설정 파일은 본인만 읽게 한다. 새 비밀번호를 만드는 게
            // 아니라 원본 통합 앱처럼 기존 LMS 계정을 기억하는 용도다.
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
        }
    }
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state.0.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(state: State<AppState>, mut settings: Settings) -> Settings {
    settings.clamp();
    save_settings_file(&settings);
    *state.0.lock().unwrap() = settings.clone();
    settings
}

pub fn run() {
    let settings = load_settings();
    tauri::Builder::default()
        .manage(AppState(Mutex::new(settings)))
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            lms::lms_server_cmd
        ])
        .run(tauri::generate_context!())
        .expect("error while running OMA-LMS");
}
