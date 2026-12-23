# OMA-LMS

Logitech Media Server (LMS) 전용 플레이어. OneMoreApp 시리즈. Rust + Tauri.
A dedicated Logitech Media Server player (OneMoreApp). Rust + Tauri.

## 화면 / Screen

```
[서버 주소        ] [연결] [플레이어 선택 ▾]        [테마 ▾] [언어 ▾]
┌ 플레이리스트 ─┐ ┌ 재생목록 ─────────┐ ┌ Queue ────────────┐
│ 저장된 목록   │ │ 고른 목록의 곡들  │ │ 플레이어 큐       │
│ (클릭=곡보기) │ │ (더블클릭=재생)   │ │ (클릭=그 곡 재생) │
└───────────────┘ └───────────────────┘ └───────────────────┘
[앨범사진] 곡명 / 가수·앨범   ⏮ ▶ ⏭   진행바 0:42 / 3:07   🔊 볼륨
```

- **플레이리스트** (왼쪽): LMS에 저장된 목록 이름들.
- **재생목록** (가운데): 고른 플레이리스트 안의 곡들 (미리보기).
- **Queue** (오른쪽): 선택한 플레이어의 재생 큐. 불러오면 재생목록과 같은 곡·같은 순서.
- Playlists (left, saved lists) / Track list (center, songs of the chosen
  playlist) / Queue (right, the selected player's queue — same songs, same order).

## 사용 / Use

1. LMS 주소 입력 (예: `192.168.1.10:9000`, 포트 생략 시 9000) → **연결** 버튼.
   자동 연결은 하지 않습니다. No auto-connect: press Connect.
2. 플레이어 선택 — 모든 명령은 선택한 플레이어에만 갑니다.
3. 플레이리스트 클릭 = 곡 보기, **불러와 재생** 또는 더블클릭 = 플레이어에 불러와 재생.
4. 재생/일시정지/다음/이전/볼륨/진행바 이동, 앨범사진 표시.
   진행표시는 1초마다 status 폴링으로 맞춥니다.

LMS JSON-RPC (`POST /jsonrpc.js`, `slim.request`) 사용. 비밀번호/토큰은 저장하지 않습니다.
Plain HTTP only in v1 (typical LAN LMS). No password/token is stored or sent.

## 빌드 / Build

```bash
./build-appimage.sh --install-deps --install
```

설정: `~/.local/share/omalms/settings.json` (서버 주소·테마·언어·선택 플레이어).
테마 10종, 영어 기본 / 한국어 전환 저장. 하단 버전 표시 `omalms-v4 · v0.4.0`.

## v1 상태 / Status

- 코어(JSON-RPC 요청 생성·응답 파싱)는 목 데이터 단위 테스트 통과.
- 실제 LMS 서버·플레이어 연결은 아직 확인 전입니다 (PC에서 확인 필요).
- Core parsing is unit-tested with mock LMS payloads; a real LMS
  server/player connection has not been verified yet.

## v2 (2026-12-23) — progress / status

- Common progress/status card (pastel caramel): Connect shows real steps (players 1/2, playlists 2/2) with %, playlist track loading and Load & Play show start/done/failed cards, and settings-save errors notify instead of being swallowed.
- Bottom of the window shows `omalms-v4 · v0.4.0`.

## v4 (2026-12-24) — 긴급 복구 / emergency restore

분리본 v1~v3은 원본 BuffloMusic v40의 LMS 코드 대부분이 빠져 접속이 안 됐습니다.
v4는 원본 `servers.rs` LMS 부분(약 2,200줄)을 `src-tauri/src/lms.rs`로 그대로 가져왔습니다.

- 주소: IP만 넣으면 `http://IP:9000`, `/material`·`/default`·`/index.html`·`/jsonrpc.js`·쿼리 제거,
  https·리다이렉트·(LMS 인증 켠 경우만) ID/PW Basic 인증은 curl 폴백, 9090(CLI 포트) 경고.
- 플레이리스트 5경로 탐색: 서버조회(tags:ux)·플레이어조회·플레이리스트 폴더 파일 직접읽기
  (.m3u 등)·즐겨찾기·음악폴더 워크. 곡 수도 같이 표시하고, 못 찾으면 진단 문구를 보여줍니다.
- 라이브러리(페이지)·장르·폴더·즐겨찾기, 플레이리스트 생성/삭제/이름변경/곡 추가·제거,
  플레이리스트 폴더·라이브러리 다시 스캔.
- 플레이어 자동 선택(연결+켜짐 우선) 또는 직접 선택, 재생 전 전원 켜기.
  재생은 재생목록 전체를 Queue로 보내 같은 곡·같은 순서를 유지합니다.
- 정지·셔플·반복(한 곡/전체)·Queue 순서 이동 추가. 진행표시는 1초 가벼운 status 폴링.
- 내장 서버는 LMS와 무관합니다. 원본 내장 서버는 Tocata(Subsonic)와 VuIO(DLNA)이고,
  LMS는 외부 Lyrion 서버에 붙는 클라이언트입니다. 이 앱 안에 LMS 서버는 없습니다.
- 하단 버전 표시 `omalms-v4 · v0.4.0`. 실제 LMS 접속·재생은 PC 확인 전입니다.
