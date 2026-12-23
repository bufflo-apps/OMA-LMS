use omalms_core::*;
use serde_json::json;

#[test]
fn normalize_ip_only_gets_9000() {
    // The headline original rule: IP only -> port 9000, not 80.
    assert_eq!(
        normalize_server_url("192.168.0.84").unwrap(),
        "http://192.168.0.84:9000"
    );
    assert_eq!(
        normalize_server_url("192.168.0.84:9000/").unwrap(),
        "http://192.168.0.84:9000"
    );
    assert_eq!(
        normalize_server_url("lms.local").unwrap(),
        "http://lms.local:9000"
    );
    assert!(normalize_server_url("  ").is_none());
}

#[test]
fn normalize_strips_web_paths_and_query() {
    // v3 kept /material, so POST went to /material/jsonrpc.js -> 404.
    for input in [
        "192.168.0.84:9000/material",
        "http://192.168.0.84:9000/default/",
        "http://192.168.0.84:9000/index.html",
        "http://192.168.0.84:9000/jsonrpc.js",
        "http://192.168.0.84:9000/?player=aa",
        "\"192.168.0.84\"",
        "//192.168.0.84",
        "HTTP://192.168.0.84",
    ] {
        assert_eq!(
            normalize_server_url(input).unwrap(),
            "http://192.168.0.84:9000",
            "input: {input}"
        );
    }
    // https and custom ports / subpaths are kept (curl fallback path).
    assert_eq!(
        normalize_server_url("https://host:9000/").unwrap(),
        "https://host:9000"
    );
    assert_eq!(
        normalize_server_url("host:9001/lms").unwrap(),
        "http://host:9001/lms"
    );
    assert_eq!(
        jsonrpc_url("http://192.168.0.84:9000"),
        "http://192.168.0.84:9000/jsonrpc.js"
    );
    assert!(is_cli_port("http://192.168.0.84:9090"));
    assert!(!is_cli_port("http://192.168.0.84:9000"));
}

#[test]
fn request_shape() {
    let r = build_request(1, "aa:bb:cc:dd:ee:ff", &cmd_next());
    assert_eq!(r["method"], "slim.request");
    assert_eq!(r["params"][0], "aa:bb:cc:dd:ee:ff");
    assert_eq!(r["params"][1], json!(["playlist", "index", "+1"]));
    let r = build_request(1, "", &cmd_players());
    assert_eq!(r["params"][0], "");
    assert_eq!(
        cmd_playlists(),
        vec![json!("playlists"), json!(0), json!(2000), json!("tags:ux")]
    );
    // Light status poll = current track only, not the whole queue.
    assert_eq!(cmd_status()[1], json!("-"));
    assert_eq!(cmd_status()[2], json!(1));
    assert_eq!(cmd_queue()[2], json!(5000));
}

#[test]
fn rpc_error_surfaces() {
    let resp = json!({"id":1,"error":{"code":-1,"message":"no player"}});
    assert!(parse_rpc_result(&resp).unwrap_err().contains("no player"));
    let ok = json!({"id":1,"result":{"count":2}});
    assert_eq!(parse_rpc_result(&ok).unwrap()["count"], 2);
}

#[test]
fn parse_players_and_pick() {
    let result = json!({"players_loop":[
        {"playerid":"aa:01","name":"Offline","model":"squeezelite","connected":0,"power":0},
        {"playerid":"aa:02","name":"Kitchen","modelname":"SqueezeLite","connected":1,"power":0},
        {"playerid":"aa:03","name":"Living","connected":1,"power":1,"isplaying":1}
    ]});
    let players = parse_players(&result);
    assert_eq!(players.len(), 3);
    assert_eq!(players[1].model, "SqueezeLite");
    // Auto-pick: connected+powered, not simply the first row (v3 bug).
    assert_eq!(pick_player(&players, "").unwrap().id, "aa:03");
    assert_eq!(pick_player(&players, "kitchen").unwrap().id, "aa:02");
    assert_eq!(pick_player(&players, "AA:01").unwrap().id, "aa:01");
    assert!(pick_player(&players, "nope").is_none());
}

#[test]
fn parse_playlists_key_variants() {
    let result = json!({"playlists_loop":[
        {"id":"123","playlist":"Morning Mix","url":"file:///music/morning.m3u"},
        {"playlist_id":"124","name":"Evening"},
        {"id":"125","filename":"/music/Playlists/Drive.m3u8"},
        {"id":"123","playlist":"Morning Mix"},
        {"url":"file:///music/Calm.pls"}
    ]});
    let pls = parse_playlists(&result);
    assert_eq!(pls.len(), 4);
    assert_eq!(pls[0].name, "Morning Mix");
    assert_eq!(pls[1].id, "124");
    assert_eq!(pls[2].name, "/music/Playlists/Drive"); // original keeps filename as-is
    assert_eq!(pls[3].name, "Calm");
}

#[test]
fn parse_tracks_and_status() {
    let tracks = parse_playlist_tracks(&json!({"playlisttracks_loop":[
        {"id":"10","title":"Song A","artist":"Artist A","album":"Album A","genre":"Rock","year":"2020","duration":187.5,"coverid":"99","url":"file:///music/a.flac"},
        {"id":"11","title":"","duration":"200","artwork_track_id":"77","url":"file:///music/B Song.flac"}
    ]}));
    assert_eq!(tracks[0].genre, "Rock");
    assert_eq!(tracks[0].cover_art, "99");
    assert_eq!(tracks[0].path, "/music/a.flac");
    assert_eq!(tracks[1].title, "B Song.flac");
    assert_eq!(tracks[1].cover_art, "77");

    let st = parse_status(&json!({
    "mode":"play","time":42.3,"duration":187.5,"mixer volume":-55,
    "playlist_cur_index":"1","playlist_tracks":3,
    "playlist shuffle":1,"playlist repeat":2,
    "playlist_loop":[
        {"playlist index":0,"id":"10","title":"Song A","duration":180},
        {"playlist index":1,"id":"11","title":"Song B","duration":187.5},
        {"playlist index":2,"id":"12","title":"Song C","duration":200}
    ]}));
    assert_eq!(st.volume, 55);
    assert!(st.shuffle);
    assert_eq!(st.repeat, 2);
    assert_eq!(st.current.as_ref().unwrap().title, "Song B");
    assert_eq!(st.queue.len(), 3);
}

#[test]
fn commands_and_cover() {
    assert_eq!(cmd_pause(true), vec![json!("pause"), json!(1)]);
    assert_eq!(cmd_volume(150)[2], json!(100));
    assert_eq!(cmd_seek(12.34)[1], json!("12.3"));
    assert_eq!(cmd_repeat(9)[2], json!(2));
    assert_eq!(TRACK_TAGS, "tags:acdegjJlnoprtuyf");

    let mut t = Track {
        id: "11".into(),
        title: "B".into(),
        artist: "".into(),
        album: "".into(),
        genre: "".into(),
        year: 0,
        duration: 0.0,
        path: "".into(),
        cover_art: "98".into(),
        album_id: "".into(),
        queue_index: 1,
    };
    // Original cover path, not v3's invented cover_200x200.jpg.
    assert_eq!(
        cover_url("http://h:9000/", &t),
        "http://h:9000/music/98/cover.jpg"
    );
    t.cover_art = "0".into();
    assert_eq!(
        cover_url("http://h:9000", &t),
        "http://h:9000/music/11/cover.jpg"
    );
    t.id = "/music/x.flac".into();
    assert_eq!(cover_url("http://h:9000", &t), "");
    assert_eq!(fmt_time(187.4), "3:07");
    assert_eq!(fmt_time(-1.0), "--:--");
}

#[test]
fn settings_clamp() {
    let mut s = Settings {
        theme: "nope".into(),
        lang: "fr".into(),
        ..Default::default()
    };
    s.clamp();
    assert_eq!(s.theme, "caramel");
    assert_eq!(s.lang, "en");
    assert_eq!(VERSION, "0.4.0");
}
