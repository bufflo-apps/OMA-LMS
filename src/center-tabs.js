// BuffloPlayer v0.39.0 — 가운데 라이브러리/재생목록 탭 스위칭 + 오른쪽 재생 앨범사진
(() => {
'use strict';
const el = id => document.getElementById(id);
let centerTab = 'library';   // 'library' | 'playlist'
window.__bpCenterTab = () => centerTab;

function markTabs() {
  document.querySelectorAll('#center-tabs [data-center-tab]').forEach(b =>
    b.classList.toggle('on', b.dataset.centerTab === centerTab));
}
function server() { return window.__bpServer || 'local'; }
// v0.8.0 전환 안 되던 원인: 왼쪽 메뉴를 눌러 가운데가 플레이어 화면(tab-player)으로
// 바뀐 뒤에도, 서버가 tocata라는 이유로 숨은 서버 화면(tab-server)의 보기만 바꿨다.
// 그래서 라이브러리/재생목록을 눌러도 눈에 보이는 가운데가 그대로였다.
// 이제 지금 보이는 가운데 화면 기준으로 전환한다.
function playerVisible() {
  const tp = el('tab-player');
  return !!(tp && tp.classList.contains('on'));
}

function showLocalLibrary() {
  if (window.showBuffloTab) window.showBuffloTab('player');
  const now = el('view-now'), lib = el('view-lib');
  if (now) now.hidden = true;
  if (lib) lib.hidden = false;
  clearAllFilters();
  viewName = 'Tracks';
  if (window.__playerSetCenter) window.__playerSetCenter('list', 'all');
  render();
  if (window.__bpRefreshGenres) window.__bpRefreshGenres(false);
}
function showLocalPlaylist() {
  if (window.showBuffloTab) window.showBuffloTab('player');
  const now = el('view-now'), lib = el('view-lib');
  if (now) now.hidden = true;
  if (lib) lib.hidden = false;
  const names = Object.keys(state.playlists || {});
  if (!pl || pl === '★ 즐겨찾기' || !names.includes(pl)) {
    pl = names.length ? names[0] : '(재생목록 없음)';
  }
  genre = ''; albumKey = ''; artistKey = ''; dirKey = '';
  viewName = pl;
  const so = el('sort'); if (so && names.includes(pl)) so.value = 'order';
  if (window.__playerSetCenter) window.__playerSetCenter('list', 'all');
  render();
  // v0.32.0: 재생목록이 없거나 비어 있어도 오른쪽 Queue를 가운데와 맞춘다.
  if (window.__bpSyncQueueToPlaylist)
    window.__bpSyncQueueToPlaylist();
  const c = el('count');
  if (!names.length) {
    if (c) c.textContent = '재생목록이 없어요 — 곡 행 우클릭 [플레이리스트에 추가]로 만드세요. (스마트리스트·동적리스트·유사곡 메뉴로도 만들 수 있어요)';
  } else if (c && !(state.playlists[pl] || []).length) {
    c.textContent = '재생목록 "' + pl + '"에 곡이 없어요 — 라이브러리에서 곡을 골라 추가하세요.';
  }
}
async function showServerPlaylist() {
  if (window.showBuffloTab) window.showBuffloTab('server');
  if (window.__showSvView) window.__showSvView('playlists');
  // 이미 불러온 재생목록 곡이 있으면 그대로, 없으면 첫 재생목록을 불러온다
  const loaded = window.__bpSvPlTrackCount && window.__bpSvPlTrackCount() > 0;
  const curPl = window.__bpSvCurrentPl && window.__bpSvCurrentPl();
  if (loaded && curPl) {
    // v0.26.0: 이미 불러온 곡이 있어도 가운데를 다시 그린다. 예전에는
    // 여기서 그냥 돌아가서, 숨은 채 0 크기로 만들어진 그리드면
    // 가운데 재생목록이 빈 칸으로만 보였다 (LMS에서 특히).
    if (window.__bpRenderServerPlaylists) window.__bpRenderServerPlaylists();
    if (window.__bpLoadPlaylists) window.__bpLoadPlaylists().catch(() => {});
    if (window.__bpRenderSvPlaylist) window.__bpRenderSvPlaylist();
    if (window.__bpSyncSvPlaylistQueue) window.__bpSyncSvPlaylistQueue();
    if (window.refreshGridSizes) setTimeout(window.refreshGridSizes, 60);
    return;
  }
  try {
    // v0.26.0: 왼쪽에서 고른 재생목록이 있으면 그 곡부터 다시 불러온다.
    // 예전에는 곡이 비어 있으면 무조건 첫 재생목록을 불러와서, 고른
    // 재생목록과 가운데가 어긋나거나 빈 칸으로 남을 수 있었다.
    if (curPl && curPl.id && window.__bpLoadPlaylistTracks) {
      const n = await window.__bpLoadPlaylistTracks(curPl.id, curPl.name || '');
      if (n > 0 || centerTab !== 'playlist') return;
    }
    let rows = window.__bpLoadPlaylists ? await window.__bpLoadPlaylists() : [];
    if (centerTab !== 'playlist') return;
    // v0.27.0: 목록이 비어 오면 한 번 더 불러온다 (탭 진입 직후 요청이
    // 몰릴 때 빈 응답이 오면 가운데가 빈 칸으로 남았다).
    if ((!rows || !rows.length) && window.__bpLoadPlaylists) {
      await new Promise(r => setTimeout(r, 900));
      if (centerTab !== 'playlist') return;
      rows = await window.__bpLoadPlaylists();
      if (centerTab !== 'playlist') return;
    }
    if (window.__bpRenderServerPlaylists) window.__bpRenderServerPlaylists();
    if (rows && rows.length && window.__bpLoadPlaylistTracks) {
      const first = rows[0];
      const id = first.id || first.playlistId || first.name || first.title || '';
      const name = first.name || first.title || '';
      if (id) await window.__bpLoadPlaylistTracks(id, name);
    } else {
      const t = el('sv-pl-title');
      if (t) t.textContent = '📃 재생목록 없음 — 라이브러리에서 곡 우클릭 [플레이리스트에 추가]로 만드세요';
      const box = el('sv-pl-tracks');
      if (box) box.innerHTML = '<p class="hint">재생목록이 없어요.</p>';
      if (window.__bpClearSvPlaylistQueue) window.__bpClearSvPlaylistQueue();
    }
  } catch (e) {
    const t = el('sv-pl-title');
    if (t) t.textContent = '📃 재생목록을 못 불러왔어요 — ⚙ 설정에서 연결을 확인하세요';
  }
}
function showServerLibrary() {
  if (window.showBuffloTab) window.showBuffloTab('server');
  if (window.__showSvView) window.__showSvView('library');
  if (server() === 'vuio') {
    // DLNA 라이브러리는 Sonic과 같은 서버 리스트. 곡이 없으면 DLNA 연결부터.
    if (window.__bpSvRowCount && window.__bpSvRowCount() === 0 &&
        window.__bpVuioEnsure) window.__bpVuioEnsure();
    return;
  }
  if (window.__bpSvRowCount && window.__bpSvRowCount() === 0) {
    const lib = el('sv-library');
    if (lib) lib.click();
  }
}
function setCenterTab(tab, keepFilters) {
  centerTab = tab === 'playlist' ? 'playlist' : 'library';
  markTabs();
  const srv = server();
  if (srv === 'vuio') {
    // DLNA: 라이브러리=Sonic과 같은 DLNA 곡 리스트, 재생목록=로컬 플레이리스트
    if (centerTab === 'playlist') showLocalPlaylist();
    else showServerLibrary();
  // v0.24.0: LMS·Sonic 탭에서는 가운데 재생목록도 그 서버 재생목록이다.
  // 예전에는 왼쪽 메뉴를 눌러 플레이어 화면이 보이는 상태면 LMS 탭이어도
  // 로컬 재생목록을 열어, LMS 재생목록이 안 나오는 것처럼 보였다.
  } else if (srv === 'local') {
    if (centerTab === 'playlist') showLocalPlaylist();
    else if (keepFilters) {
      if (window.showBuffloTab) window.showBuffloTab('player');
      const now = el('view-now'), lib = el('view-lib');
      if (now) now.hidden = true;
      if (lib) lib.hidden = false;
      render();
    } else showLocalLibrary();
  } else {
    if (centerTab === 'playlist') showServerPlaylist();
    else showServerLibrary();
  }
  if (window.refreshGridSizes) setTimeout(window.refreshGridSizes, 60);
}
window.__bpSetCenterTab = setCenterTab;

document.querySelectorAll('#center-tabs [data-center-tab]').forEach(b =>
  b.onclick = () => setCenterTab(b.dataset.centerTab));

// 왼쪽 플레이리스트를 고르면 가운데 탭도 재생목록으로, 전체 곡이면 라이브러리로 맞춘다
const plsBox = el('pls');
if (plsBox) plsBox.addEventListener('click', () => {
  setTimeout(() => {
    if (server() === 'local') {
      centerTab = (pl && pl !== '★ 즐겨찾기') ? 'playlist' : 'library';
      markTabs();
    } else if (server() !== 'vuio') {
      centerTab = 'playlist';
      markTabs();
      if (window.__showSvView) window.__showSvView('playlists');
    } else {
      // 플레이어 화면에서 왼쪽 재생목록을 골랐으면 가운데 탭도 재생목록으로 맞춘다
      centerTab = (typeof pl !== 'undefined' && pl && pl !== '★ 즐겨찾기') ? 'playlist' : 'library';
      markTabs();
    }
  }, 80);
}, true);

// 서버 탭을 바꾸면 가운데 탭은 라이브러리부터 (서버별 화면 새로 만들기와 맞춤)
document.querySelectorAll('#server-tabs [data-main-tab], #sonic-sub [data-server-tab]').forEach(b =>
  b.addEventListener('click', () => {
    centerTab = 'library';
    markTabs();
    setTimeout(() => {
      const srv = server();
      if (srv !== 'local') showServerLibrary();
    }, 120);
  }));

// ---------- 오른쪽 재생중 앨범사진: 시작할 때도 나오게 ----------
function topTrack() {
  try {
    if (typeof tracks !== 'undefined' && cur >= 0 && tracks[cur]) return tracks[cur];
    const q = (typeof state !== 'undefined' && state.queue) || [];
    if (!q.length) return null;
    const pos = window.__bpQueuePos ? window.__bpQueuePos() : 0;
    const path = q[Math.min(Math.max(pos, 0), q.length - 1)];
    if (!path) return null;
    return window.__bpQueueTrack ? window.__bpQueueTrack(path) : { path };
  } catch (e) { return null; }
}
function ensureRightCover() {
  const img = el('q-cover');
  if (!img) return;
  const t = topTrack();
  if (!t || !t.path) return;
  const has = img.getAttribute('src') && img.naturalWidth > 0;
  if (has && img.dataset.coverPath === t.path) return;
  if (img.dataset.coverPath !== t.path) {
    img.dataset.coverPath = t.path;
    img.dataset.coverRetried = '0';
    delete img.dataset.coverBound;
    img.removeAttribute('src');
  }
  if (window.renderQueueSide) renderQueueSide();
  // renderQueueSide가 표지를 붙였어도 실패 상태면 한 번 더 강제 재시도
  if ((!img.getAttribute('src') || img.naturalWidth === 0) && window.bindCover) {
    delete img.dataset.coverBound;
    window.bindCover(img, t.path);
  }
  // 선택 곡 상세 사진도 같은 곡이면 같이 맞춘다
  const td = el('td-cover');
  const tdTitle = el('td-title');
  if (td && tdTitle && t.title && tdTitle.textContent === t.title &&
      (!td.getAttribute('src') || td.naturalWidth === 0) && window.bindCover) {
    delete td.dataset.coverBound;
    window.bindCover(td, t.path);
  }
}
window.__bpEnsureRightCover = ensureRightCover;
// 시작 직후: 상태 복원·스캔·서버 자동연결이 끝나는 시점마다 다시 확인
[300, 800, 1500, 3000, 6000, 10000].forEach(ms => setTimeout(ensureRightCover, ms));
setInterval(ensureRightCover, 2500);
const audioEl = el('audio');
if (audioEl) {
  audioEl.addEventListener('play', () => setTimeout(ensureRightCover, 60));
  audioEl.addEventListener('loadeddata', () => setTimeout(ensureRightCover, 60));
}
document.addEventListener('bp-playing', () => setTimeout(ensureRightCover, 60));
markTabs();
})();
