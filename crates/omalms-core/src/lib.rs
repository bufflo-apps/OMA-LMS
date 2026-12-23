//! OMA-LMS core: pure Logitech/Lyrion Media Server JSON-RPC logic.
//! No network here — address normalization, request building and
//! response parsing only, unit-tested with mock LMS payloads.
//!
//! v4: these rules mirror the original BuffloMusic v40
//! `servers.rs` LMS code (which the Tauri shell now runs verbatim in
//! `src-tauri/src/lms.rs`): IP-only address gets port 9000, web paths
//! (/material, /default, /index.html, /jsonrpc.js) are stripped,
//! playlists accept every key variant LMS versions use, the player
//! pick prefers connected+powered, covers are /music/<id>/cover.jpg.
//!
//! One source only: LMS. One selected player (or auto-pick).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const VERSION: &str = "0.4.0";
pub const DEFAULT_PORT: u16 = 9000;
/// Original LMS_TAGS from BuffloMusic servers.rs.
/// a=artist c=coverid d=duration e=album_id g=genre j=artwork
/// J=artwork_track_id l=album n=title o=type p=playlist_index
/// r=bitrate t=tracknum u=url y=year f=filesize
pub const TRACK_TAGS: &str = "tags:acdegjJlnoprtuyf";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// e.g. "192.168.0.84" or "http://192.168.0.84:9000" — saved, but
    /// never auto-connected; the user presses Connect.
    pub server_url: String,
    /// Optional, only for an LMS with authentication enabled (original
    /// integrated app behaviour). Empty = nothing is sent. No new
    /// password/token is created by this app.
    pub user: String,
    pub pass: String,
    pub theme: String,
    pub lang: String,
    /// "" = auto (connected + powered first, original lms_pick_player).
    pub selected_player_id: String,
    pub selected_player_name: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            user: String::new(),
            pass: String::new(),
            theme: "caramel".into(),
            lang: "en".into(),
            selected_player_id: String::new(),
            selected_player_name: String::new(),
        }
    }
}

impl Settings {
    pub fn clamp(&mut self) {
        const THEMES: [&str; 10] = [
            "dark-green",
            "navy",
            "dark-gray",
            "caramel",
            "light-gray",
            "slate",
            "black",
            "lavender",
            "clean-white",
            "beige-pink",
        ];
        if !THEMES.contains(&self.theme.as_str()) {
            self.theme = "caramel".into();
        }
        if self.lang != "ko" {
            self.lang = "en".into();
        }
        self.server_url = self.server_url.trim().to_string();
        self.user = self.user.trim().to_string();
    }
}

/// Normalize what the user typed into an LMS base URL, exactly like the
/// original `normalize_base` + `lms_base`:
/// "192.168.0.84" -> "http://192.168.0.84:9000" (IP only gets 9000)
/// "192.168.0.84:9000/material" -> "http://192.168.0.84:9000"
/// "HTTP://host/jsonrpc.js?x=1" -> "http://host:9000"
/// "https://host:9000/" -> "https://host:9000" (https kept; curl path)
/// Returns None for empty input.
pub fn normalize_server_url(input: &str) -> Option<String> {
    let mut u = input.trim().trim_matches('"').trim().to_string();
    if u.is_empty() {
        return None;
    }
    if let Some(i) = u.find(['?', '#']) {
        u.truncate(i);
    }
    if let Some(rest) = u.strip_prefix("//") {
        u = format!("http://{rest}");
    } else if !u.contains("://") {
        u = format!("http://{u}");
    }
    if let Some(i) = u.find("://") {
        u = format!("{}{}", u[..i].to_lowercase(), &u[i..]);
    }
    while u.ends_with('/') {
        u.pop();
    }
    // Web addresses pasted in full: keep only the server part.
    loop {
        let lower = u.to_lowercase();
        let mut stripped = false;
        for suffix in ["/jsonrpc.js", "/index.html", "/material", "/default"] {
            if lower.ends_with(suffix) {
                u.truncate(u.len() - suffix.len());
                while u.ends_with('/') {
                    u.pop();
                }
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }
    // No port -> LMS default 9000 (IP only must not go to port 80).
    if let Some(i) = u.find("://") {
        let after = &u[i + 3..];
        let authority = after.split('/').next().unwrap_or("");
        let has_port = authority
            .rsplit_once(':')
            .map(|(_, p)| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or(false);
        if !authority.is_empty() && !has_port {
            let rest = &after[authority.len()..];
            u = format!("{}://{}:{}{}", &u[..i], authority, DEFAULT_PORT, rest);
        }
    }
    Some(u)
}

/// 9090 is the LMS CLI port, not the web/JSON-RPC port (original UI
/// warning). True when the normalized address uses it.
pub fn is_cli_port(normalized: &str) -> bool {
    normalized.contains(":9090/") || normalized.ends_with(":9090")
}

/// JSON-RPC endpoint for a normalized base.
pub fn jsonrpc_url(normalized_base: &str) -> String {
    format!("{}/jsonrpc.js", normalized_base.trim_end_matches('/'))
}

/// Build one slim.request JSON-RPC body. `player_id` is "" for server
/// level queries and the selected player's id (MAC) for playback.
pub fn build_request(id: u64, player_id: &str, command: &[Value]) -> Value {
    json!({
        "id": id,
        "method": "slim.request",
        "params": [player_id, command],
    })
}

/// Extract `result` from a JSON-RPC response, surfacing LMS errors.
pub fn parse_rpc_result(resp: &Value) -> Result<Value, String> {
    if let Some(err) = resp.get("error") {
        if !err.is_null() {
            let msg = err
                .get("message")
                .and_then(|m| m.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| err.to_string());
            return Err(format!("LMS error: {msg}"));
        }
    }
    resp.get("result")
        .cloned()
        .ok_or_else(|| "LMS response has no result".to_string())
}

fn s(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(t)) => t.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn f(v: &Value, key: &str) -> f64 {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(t)) => t.trim().parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn i(v: &Value, key: &str) -> i64 {
    match v.get(key) {
        Some(Value::Number(n)) => n
            .as_i64()
            .or_else(|| n.as_f64().map(|x| x as i64))
            .unwrap_or(0),
        Some(Value::String(t)) => t.trim().parse::<f64>().map(|x| x as i64).unwrap_or(0),
        _ => 0,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Player {
    pub id: String,
    pub name: String,
    pub model: String,
    pub connected: bool,
    pub power: bool,
    pub is_playing: bool,
}

/// Parse `["players",0,50]` / serverstatus result: players_loop.
pub fn parse_players(result: &Value) -> Vec<Player> {
    result
        .get("players_loop")
        .and_then(|v| v.as_array())
        .map(|rows| {
            rows.iter()
                .map(|r| Player {
                    id: s(r, "playerid"),
                    name: {
                        let n = s(r, "name");
                        if n.is_empty() {
                            s(r, "playerid")
                        } else {
                            n
                        }
                    },
                    model: {
                        let m = s(r, "model");
                        if m.is_empty() {
                            s(r, "modelname")
                        } else {
                            m
                        }
                    },
                    connected: i(r, "connected") != 0,
                    power: i(r, "power") != 0,
                    is_playing: i(r, "isplaying") != 0,
                })
                .filter(|p| !p.id.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Original lms_pick_player: explicit pick by id/name wins; otherwise
/// connected+powered first, then connected, then the first player.
/// (v3 always took the first row, even an offline player.)
pub fn pick_player<'a>(players: &'a [Player], want: &str) -> Option<&'a Player> {
    if !want.is_empty() {
        return players
            .iter()
            .find(|p| p.id.eq_ignore_ascii_case(want) || p.name.eq_ignore_ascii_case(want));
    }
    players
        .iter()
        .find(|p| p.connected && p.power)
        .or_else(|| players.iter().find(|p| p.connected))
        .or_else(|| players.first())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub url: String,
    pub count: Option<usize>,
}

/// Parse playlists_loop accepting every key variant LMS versions use
/// (original lms_parse_playlists): id/playlist_id,
/// playlist/name/title/filename/url, extension stripped, deduped.
pub fn parse_playlists(result: &Value) -> Vec<Playlist> {
    let mut out: Vec<Playlist> = Vec::new();
    let Some(rows) = result.get("playlists_loop").and_then(|v| v.as_array()) else {
        return out;
    };
    for r in rows {
        let mut id = s(r, "id");
        if id.is_empty() {
            id = s(r, "playlist_id");
        }
        let mut name = s(r, "playlist");
        for key in ["name", "title", "filename"] {
            if name.is_empty() {
                name = s(r, key);
            }
        }
        let url = s(r, "url");
        if name.is_empty() {
            let base = url.rsplit('/').next().unwrap_or("");
            name = base.split('?').next().unwrap_or(base).to_string();
        }
        for ext in [".m3u8", ".m3u", ".pls"] {
            if let Some(stripped) = name.strip_suffix(ext) {
                name = stripped.to_string();
            }
        }
        if id.is_empty() {
            id = name.clone();
        }
        if name.is_empty() {
            name = id.clone();
        }
        if id.is_empty() && name.is_empty() {
            continue;
        }
        if out
            .iter()
            .any(|p| p.id == id || p.name.eq_ignore_ascii_case(&name))
        {
            continue;
        }
        out.push(Playlist {
            id,
            name,
            url,
            count: None,
        });
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: String,
    pub year: i64,
    pub duration: f64,
    pub path: String,
    /// coverid, falling back to artwork_track_id (original lms_track).
    pub cover_art: String,
    pub album_id: String,
    pub queue_index: i64,
}

fn parse_track(r: &Value) -> Track {
    let id = s(r, "id");
    let url = s(r, "url");
    let path = if let Some(rest) = url.strip_prefix("file://") {
        rest.to_string()
    } else if url.is_empty() {
        id.clone()
    } else {
        url
    };
    Track {
        title: {
            let t = s(r, "title");
            if t.is_empty() {
                path.rsplit('/').next().unwrap_or("(제목 없음)").to_string()
            } else {
                t
            }
        },
        id,
        artist: s(r, "artist"),
        album: s(r, "album"),
        genre: s(r, "genre"),
        year: i(r, "year"),
        duration: f(r, "duration"),
        path,
        cover_art: {
            let c = s(r, "coverid");
            if c.is_empty() {
                s(r, "artwork_track_id")
            } else {
                c
            }
        },
        album_id: s(r, "album_id"),
        queue_index: if r.get("playlist index").is_some() {
            i(r, "playlist index")
        } else {
            -1
        },
    }
}

pub fn parse_loop_tracks(result: &Value, key: &str) -> Vec<Track> {
    result
        .get(key)
        .and_then(|v| v.as_array())
        .map(|rows| rows.iter().map(parse_track).collect())
        .unwrap_or_default()
}

/// Center column: songs of the chosen saved playlist (재생목록).
pub fn parse_playlist_tracks(result: &Value) -> Vec<Track> {
    parse_loop_tracks(result, "playlisttracks_loop")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlayerStatus {
    pub mode: String,
    pub time: f64,
    pub duration: f64,
    pub volume: i64,
    pub current_index: i64,
    pub queue_len: i64,
    pub shuffle: bool,
    /// 0=off, 1=one track, 2=all (original modes mapping).
    pub repeat: i64,
    pub queue: Vec<Track>,
    pub current: Option<Track>,
}

/// Parse a raw LMS `["status",...]` result.
pub fn parse_status(result: &Value) -> PlayerStatus {
    let queue = parse_loop_tracks(result, "playlist_loop");
    let current_index = if result.get("playlist_cur_index").is_some() {
        i(result, "playlist_cur_index")
    } else {
        -1
    };
    let current = queue
        .iter()
        .find(|t| t.queue_index == current_index)
        .cloned()
        .or_else(|| {
            if current_index >= 0 {
                queue.get(current_index as usize).cloned()
            } else {
                None
            }
        });
    let mut duration = f(result, "duration");
    if duration <= 0.0 {
        if let Some(c) = &current {
            duration = c.duration;
        }
    }
    PlayerStatus {
        mode: {
            let m = s(result, "mode");
            if m.is_empty() {
                "stop".into()
            } else {
                m
            }
        },
        time: f(result, "time"),
        duration,
        volume: i(result, "mixer volume").abs(),
        current_index,
        queue_len: {
            let n = i(result, "playlist_tracks");
            if n > 0 {
                n
            } else {
                queue.len() as i64
            }
        },
        shuffle: i(result, "playlist shuffle") != 0,
        repeat: i(result, "playlist repeat"),
        queue,
        current,
    }
}

// ---- Command builders (original LMS command shapes) ----

pub fn cmd_players() -> Vec<Value> {
    vec![json!("players"), json!(0), json!(50)]
}
pub fn cmd_serverstatus() -> Vec<Value> {
    vec![json!("serverstatus"), json!(0), json!(20)]
}
pub fn cmd_playlists() -> Vec<Value> {
    // tags:ux includes remote playlists (original first attempt).
    vec![json!("playlists"), json!(0), json!(2000), json!("tags:ux")]
}
pub fn cmd_playlist_tracks(playlist_id: &str) -> Vec<Value> {
    vec![
        json!("playlists"),
        json!("tracks"),
        json!(0),
        json!(5000),
        json!(format!("playlist_id:{playlist_id}")),
        json!(TRACK_TAGS),
    ]
}
pub fn cmd_library(offset: i64, limit: i64) -> Vec<Value> {
    vec![
        json!("titles"),
        json!(offset),
        json!(limit),
        json!(TRACK_TAGS),
    ]
}
pub fn cmd_genres() -> Vec<Value> {
    vec![json!("genres"), json!(0), json!(2000)]
}
/// Light status poll: current track only (original lms_status).
/// v3 polled status 0,500 every second and piled requests onto the
/// single-threaded LMS; the full Queue is fetched separately.
pub fn cmd_status() -> Vec<Value> {
    vec![json!("status"), json!("-"), json!(1), json!(TRACK_TAGS)]
}
pub fn cmd_queue() -> Vec<Value> {
    vec![json!("status"), json!(0), json!(5000), json!(TRACK_TAGS)]
}
pub fn cmd_play() -> Vec<Value> {
    vec![json!("play")]
}
pub fn cmd_pause(on: bool) -> Vec<Value> {
    vec![json!("pause"), json!(if on { 1 } else { 0 })]
}
pub fn cmd_stop() -> Vec<Value> {
    vec![json!("stop")]
}
pub fn cmd_next() -> Vec<Value> {
    vec![json!("playlist"), json!("index"), json!("+1")]
}
pub fn cmd_prev() -> Vec<Value> {
    vec![json!("playlist"), json!("index"), json!("-1")]
}
pub fn cmd_jump(index: i64) -> Vec<Value> {
    vec![json!("playlist"), json!("index"), json!(index)]
}
pub fn cmd_volume(volume: i64) -> Vec<Value> {
    vec![json!("mixer"), json!("volume"), json!(volume.clamp(0, 100))]
}
pub fn cmd_seek(seconds: f64) -> Vec<Value> {
    vec![json!("time"), json!(format!("{:.1}", seconds.max(0.0)))]
}
pub fn cmd_power(on: bool) -> Vec<Value> {
    vec![json!("power"), json!(if on { 1 } else { 0 })]
}
pub fn cmd_shuffle(on: bool) -> Vec<Value> {
    vec![
        json!("playlist"),
        json!("shuffle"),
        json!(if on { 1 } else { 0 }),
    ]
}
/// 0=off, 1=one track, 2=all.
pub fn cmd_repeat(value: i64) -> Vec<Value> {
    vec![json!("playlist"), json!("repeat"), json!(value.clamp(0, 2))]
}

/// Album art URL: original cover.js uses /music/<coverid>/cover.jpg
/// (coverid, else track id). v3 invented cover_<size>x<size>.jpg.
pub fn cover_url(server_base: &str, track: &Track) -> String {
    let base = server_base.trim_end_matches('/');
    let id = if !track.cover_art.is_empty() && track.cover_art != "0" {
        &track.cover_art
    } else if !track.id.is_empty() && track.id.chars().all(|c| c.is_ascii_digit()) {
        &track.id
    } else {
        return String::new();
    };
    format!("{base}/music/{id}/cover.jpg")
}

/// "3:07" / "1:02:03" / "--:--" for unknown.
pub fn fmt_time(seconds: f64) -> String {
    if !seconds.is_finite() || seconds < 0.0 {
        return "--:--".into();
    }
    let total = seconds.round() as i64;
    let (h, m, sec) = (total / 3600, (total % 3600) / 60, total % 60);
    if h > 0 {
        format!("{h}:{m:02}:{sec:02}")
    } else {
        format!("{m}:{sec:02}")
    }
}
