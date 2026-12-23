// OMA-LMS v6 — Sonic(BuffloMusic v40) 화면·기능 구조 그대로, 접속 대상은 LMS 하나만.
// v2(Sonic v21 복사본)에서 사라졌던 v40 LMS 수정(주소 정규화·플레이어 선택·
// 플레이리스트 5경로·재생목록=Queue 등)을 전부 되살린 병합본이다.
// 스위치하면 화면 전체(왼쪽 플레이리스트·가운데 노래·오른쪽 Queue)를 그 서버 것으로 새로 만든다.
(() => {
'use strict';
const el = id => document.getElementById(id);
const inv = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
const NAMES = { local:'MP3', tocata:'Sonic 내부서버', vuio:'DLNA', lms:'LMS', gonic:'Sonic 외부서버' };
const ALLOWED=['lms']; let current = 'lms';
const mainOf = n => (n === 'tocata' || n === 'gonic') ? 'sonic' : n;
function syncTabUi(name) {
  document.querySelectorAll('#server-tabs [data-main-tab]').forEach(b =>
    b.classList.toggle('on', b.dataset.mainTab === mainOf(name)));
  document.querySelectorAll('#sonic-sub [data-server-tab]').forEach(b =>
    b.classList.toggle('on', b.dataset.serverTab === name));
  const sub = el('sonic-sub');
  if (sub) sub.hidden = mainOf(name) !== 'sonic';
}
document.documentElement.dataset.server = 'lms';
window.__bpServer = 'lms';
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
function cfgs() {
  state.serverCfgs = state.serverCfgs || {};
  for (const k of ['lms', 'gonic']) {
    if (!state.serverCfgs[k] || !state.serverCfgs[k].url) {
      try { const old = JSON.parse(lsGet('buffloplayer-' + k + '-cfg') || '{}');
        if (old.url) state.serverCfgs[k] = old; } catch (e) {}
    }
    state.serverCfgs[k] = state.serverCfgs[k] || { url:'', user:'', pass:'' };
  }
  return state.serverCfgs;
}
function queues() {
  state.queues = state.queues || { local: state.queue || [], tocata:[], vuio:[], lms:[], gonic:[] };
  for (const k of Object.keys(NAMES)) state.queues[k] = state.queues[k] || [];
  return state.queues;
}
function fillPopup() {
  const c = cfgs();
  // v36: 로컬 폴더 칸은 저장된 폴더를 보여준다 (빈 칸/기본값으로 덮지 않음)
  const savedLocal = (state.folder || '').trim() || lsGet('buffloplayer-local-folder');
  if (savedLocal) el('folder').value = savedLocal;
  // 입력 중인 설정값은 덮지 않는다. 연결 실패로 설정창에 돌아왔을 때
  // 방금 입력한 폴더가 옛 저장값으로 되돌아가면 안 된다.
  if (!el('cfg-tocata-folder').value.trim())
    el('cfg-tocata-folder').value = el('tocata-folder').value || lsGet('buffloplayer-tocata-folder');
  el('cfg-tocata-user').value = el('sv-user').value || 'admin';
  // v0.14.0: 비밀번호 칸에 옛 저장값을 채우지 않는다. 채워 두면 관리 패널에서
  // 비밀번호를 바꾼 뒤에도 옛 값이 '입력한 새 비밀번호'로 넘어가 접속이 거부됐다.
  // 비워 두면 자동 설정값을 쓰고, 직접 적었을 때만 그 값을 쓴다.
  if (!el('cfg-tocata-pass').dataset.userTyped) el('cfg-tocata-pass').value = '';
  if (!el('cfg-vuio-folder').value.trim())
    el('cfg-vuio-folder').value = el('vuio-folder').value || lsGet('buffloplayer-vuio-folder');
  else el('vuio-folder').value = el('cfg-vuio-folder').value.trim();
  for (const k of ['lms', 'gonic']) {
    el(k + '-url').value = c[k].url || '';
    el(k + '-user').value = c[k].user || '';
    el(k + '-pass').value = c[k].pass || '';
  }
  fillLmsPlayerSelect(c.lms);
}
// v0.16.0: LMS 플레이어 선택. 예전에는 고르는 화면이 없어서 연결·켜진 첫
// 플레이어로 자동 재생돼 엉뚱한 곳에서 소리가 났다. 고른 플레이어를 저장해
// 모든 LMS 명령에 같이 보낸다.
function fillLmsPlayerSelect(lmsCfg, players) {
  const sel = el('lms-player'); if (!sel) return;
  const saved = (lmsCfg && lmsCfg.player) || '';
  const savedName = (lmsCfg && lmsCfg.playerName) || '';
  sel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = ''; auto.textContent = '자동 (연결·켜진 첫 플레이어)';
  sel.appendChild(auto);
  const list = Array.isArray(players) ? players : [];
  let found = false;
  for (const pl of list) {
    const o = document.createElement('option');
    o.value = pl.id || '';
    o.dataset.name = pl.name || '';
    o.textContent = (pl.name || pl.id || '플레이어')
      + (pl.connected ? '' : ' (연결 안 됨)') + (pl.power ? '' : ' (꺼짐)');
    if (o.value === saved) found = true;
    sel.appendChild(o);
  }
  if (saved && !found) {
    const o = document.createElement('option');
    o.value = saved; o.dataset.name = savedName;
    o.textContent = (savedName || saved) + ' (저장된 선택)';
    sel.appendChild(o);
  }
  sel.value = saved;
}
async function loadLmsPlayers(showStatus) {
  await savePopup();
  const c = cfgs().lms;
  const status = el('lms-status');
  if (!c.url) { if (showStatus) status.textContent = '주소를 먼저 넣어 주세요.'; return false; }
  if (showStatus) status.textContent = '플레이어 목록 불러오는 중… ' + c.url;
  try {
    const r = JSON.parse(await inv('server_cmd', { reqJson: JSON.stringify({
      kind:'lms', url:c.url, user:c.user, pass:c.pass, action:'players', params:{} }) }));
    const players = r.players || [];
    fillLmsPlayerSelect(c, players);
    if (showStatus) status.textContent = players.length
      ? '플레이어 ' + players.length + '대: ' + players.map(p => p.name).join(', ')
        + '. 소리 날 곳을 위에서 골라 주세요.'
      : '⚠ 연결된 플레이어가 없어요 (squeezelite 등 LMS 플레이어 연결 확인).';
    return true;
  } catch (e) {
    if (showStatus) status.textContent = '❌ 플레이어 목록 실패: ' + e;
    return false;
  }
}
// v0.15.0 외부서버 주소 정규화: Rust 쪽과 같은 규칙으로 저장 전에 정리해서
// 입력칸에도 정리된 주소를 보여준다 (http 없음/끝 슬래시//rest 중복/쿼리 제거).
function normalizeServerUrl(raw) {
  let u = String(raw || '').trim().replace(/^"|"$/g, '');
  if (!u) return '';
  u = u.split(/[?#]/)[0];
  if (u.startsWith('//')) u = 'http:' + u;
  else if (!u.includes('://')) u = 'http://' + u;
  u = u.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:/, m => m.toLowerCase());
  u = u.replace(/\/+$/, '');
  for (;;) {
    if (/\/rest$/i.test(u)) { u = u.replace(/\/rest$/i, '').replace(/\/+$/, ''); continue; }
    if (/\/rest\/[^/]+\.view$/i.test(u)) { u = u.replace(/\/rest\/[^/]+\.view$/i, ''); continue; }
    break;
  }
  // LMS 웹 주소(/jsonrpc.js, /material 등)를 붙여 넣어도 서버 주소만 남긴다.
  u = u.replace(/\/(jsonrpc\.js|index\.html|material|default)$/i, '').replace(/\/+$/, '');
  return u;
}
// LMS 주소는 포트가 없으면 기본 포트 9000을 붙인다 (IP만 넣어도 연결되게).
function normalizeLmsUrl(raw) {
  let u = normalizeServerUrl(raw);
  if (!u) return '';
  const m = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(u);
  if (m && !/:\d+$/.test(m[1])) u = m[1] + ':9000' + (m[2] || '');
  return u;
}
window.__bpNormalizeLmsUrl = normalizeLmsUrl;
window.__bpNormalizeServerUrl = normalizeServerUrl;
function folderLabels() {
  const t = el('tocata-folder-label'); if (t) t.textContent = el('tocata-folder').value || '(설정 안 됨)';
  const v = el('vuio-folder-label'); if (v) v.textContent = el('vuio-folder').value || '(설정 안 됨)';
}
async function savePopup() {
  const c = cfgs();
  // v36: 로컬 음악 폴더를 설정 저장과 함께 확실히 저장 (종료 후 재시작 시 이 폴더로 실행)
  const localFolder = el('folder').value.trim();
  if (localFolder) { state.folder = localFolder; window.__bpFolderChosen = true; lsSet('buffloplayer-local-folder', localFolder); }
  el('tocata-folder').value = el('cfg-tocata-folder').value.trim();
  lsSet('buffloplayer-tocata-folder', el('tocata-folder').value);
  el('sv-user').value = el('cfg-tocata-user').value.trim() || 'admin';
  if (el('cfg-tocata-pass').value) el('sv-pass').value = el('cfg-tocata-pass').value;
  el('vuio-folder').value = el('cfg-vuio-folder').value.trim();
  lsSet('buffloplayer-vuio-folder', el('vuio-folder').value);
  for (const k of ['lms', 'gonic']) {
    const prev = c[k] || {};
    c[k] = { url: k === 'lms' ? normalizeLmsUrl(el(k + '-url').value) : normalizeServerUrl(el(k + '-url').value),
      user: el(k + '-user').value.trim(), pass: el(k + '-pass').value };
    // v0.16.0: 고른 LMS 플레이어를 설정 저장 때 지우지 않는다.
    if (k === 'lms') {
      const sel = el('lms-player');
      // 목록을 아직 안 불러왔으면(자동 옵션만 있으면) 저장된 선택을 지우지 않는다.
      const selReady = sel && sel.options.length > 1;
      c[k].player = selReady ? sel.value : (prev.player || '');
      c[k].playerName = selReady && sel.selectedIndex >= 0
        ? (sel.options[sel.selectedIndex].dataset.name || '') : (prev.playerName || '');
    }
    el(k + '-url').value = c[k].url; // 정리된 주소를 그대로 보여준다
    lsSet('buffloplayer-' + k + '-cfg', JSON.stringify(c[k]));
  }
  folderLabels();
  try { if (window.__bpSaveNow) await window.__bpSaveNow(); else if (window.save) await save(true); }
  catch (e) { el('settings-status').textContent = '저장 실패: ' + e; return; }
  el('settings-status').textContent = '저장했어요.' + (localFolder ? ' 로컬 폴더: ' + localFolder : '');
}
// 설정 팝업 탭: Sonic 내부 / Sonic 외부 / DLNA / LMS / MP3·일반(로컬·테마·통계·로그).
const SETTINGS_TABS = ['lms', 'general'];
let settingsTab = 'lms';
function showSettingsTab(tab) {
  if (!SETTINGS_TABS.includes(tab)) tab = 'lms';
  settingsTab = tab;
  document.querySelectorAll('[data-settings-tab]').forEach(b => {
    const on = b.dataset.settingsTab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.cfg-sec').forEach(s => {
    s.style.display = s.dataset.cfgTab === tab ? '' : 'none';
    s.classList.remove('on');
  });
  const modal = document.querySelector('.settings-modal');
  if (modal) modal.scrollTop = 0;
  // DLNA 설정 탭을 열면 상태만 새로 확인한다. 여기서 자동 시작/서버 찾기를 하면
  // Sonic 탭에서 설정만 보는 중에도 DLNA가 연결돼 버린다(한 번에 하나만 연결).
  if (tab === 'dlna' && window.__bpVuioStatus) window.__bpVuioStatus();
  // v0.16.0 추가: LMS 설정 탭을 열면 플레이어 목록을 새로 읽어
  // 나가는 곳 선택지가 최신 상태가 되게 한다.
  if (tab === 'lms' && el('lms-url') && el('lms-url').value.trim()) loadLmsPlayers(false);
}
window.__bpShowSettingsTab = showSettingsTab;
document.querySelectorAll('[data-settings-tab]').forEach(b =>
  b.onclick = () => showSettingsTab(b.dataset.settingsTab));
function openPopup(focus, notice) {
  fillPopup();
  if (window.__bpFillStats) window.__bpFillStats(); // Statistics는 일반 탭에서 본다
  // focus는 서버 이름(tocata/gonic/local)이나 탭 이름 둘 다 받는다.
  const tabOf = { lms:'lms', local:'general', general:'general' };
  showSettingsTab(tabOf[focus] || tabOf[current] || 'lms');
  el('settings-box').hidden = false;
  // 연결 실패로 넘어온 경우 실패 이유를 설정창 안에 그대로 보여준다.
  if (notice) el('settings-status').textContent = notice;
}
window.openSettingsPopup = openPopup;
el('server-settings-btn').onclick = () => openPopup(current);
const sysBtn = el('sys-settings'); if (sysBtn) sysBtn.onclick = () => openPopup(current);
el('settings-close').onclick = async () => { await savePopup(); el('settings-box').hidden = true; };
el('settings-save').onclick = savePopup;
el('settings-box').addEventListener('click', e => {
  if (e.target === el('settings-box')) { savePopup().then(() => { el('settings-box').hidden = true; }); }
});
el('cfg-tocata-pass').addEventListener('input', e => { e.target.dataset.userTyped = e.target.value ? '1' : ''; });
// v0.39.0: 내부서버·DLNA·MP3 폴더 칸은 항상 직접 입력·수정할 수 있다.
// Docker판 shim이 예전에 읽기 전용으로 잠갔던 값도 여기서 풀고, 입력 즉시
// 숨은 칸·라벨·localStorage에 반영한다 (설정 저장을 눌러야만 남지 않게).
for (const [input, hidden, key, label] of [
  ['folder', null, 'buffloplayer-local-folder', null],
  ['cfg-tocata-folder', 'tocata-folder', 'buffloplayer-tocata-folder', 'tocata-folder-label'],
  ['cfg-vuio-folder', 'vuio-folder', 'buffloplayer-vuio-folder', 'vuio-folder-label'],
]) {
  const box = el(input); if (!box) continue;
  box.readOnly = false; box.disabled = false; box.removeAttribute('readonly');
  box.addEventListener('input', () => {
    const v = box.value.trim();
    if (hidden && el(hidden)) el(hidden).value = v;
    if (label && el(label)) el(label).textContent = v || '(설정 안 됨)';
    if (input === 'folder') { state.folder = v; window.__bpFolderChosen = !!v; }
    lsSet(key, v);
  });
}
for (const [btn, input] of [['cfg-tocata-pick','cfg-tocata-folder'], ['cfg-vuio-pick','cfg-vuio-folder']]) {
  el(btn).onclick = async () => {
    const box = el(input);
    box.readOnly = false; box.disabled = false;
    try {
      const picked = await inv('pick_folder', { current: box.value.trim() });
      if (picked) {
        box.value = picked;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        await savePopup();
        el('settings-status').textContent = '폴더를 골라 저장했어요: ' + picked;
      }
    } catch (e) {
      el('settings-status').textContent = e + ' 칸에 경로를 직접 적어 수정할 수 있어요.';
      box.focus(); box.select();
    }
  };
}
async function testExternal(kind) {
  await savePopup();
  const c = cfgs()[kind];
  const status = el(kind + '-status');
  if (!c.url) {
    status.textContent = kind === 'lms'
      ? '주소를 먼저 넣어 주세요. 예: 192.168.0.10 (포트 9000 자동) 또는 http://192.168.0.10:9000'
      : '주소를 먼저 넣어 주세요. 예: http://192.168.0.10:4747';
    return false;
  }
  // LMS는 계정을 켜지 않은 경우가 보통이라 아이디 없이도 연결 테스트가 돼야 한다.
  // 예전에는 아이디가 비면 여기서 막혀서 LMS 연결 자체를 못 했다.
  if (kind !== 'lms' && !c.user) { status.textContent = '아이디를 먼저 넣어 주세요.'; return false; }
  if (kind === 'lms' && /:9090(\/|$)/.test(c.url)) {
    status.textContent = '9090은 LMS CLI 포트예요. 웹 포트는 보통 9000이에요. 주소를 확인하세요: ' + c.url;
    return false;
  }
  status.textContent = '연결 테스트 중… ' + c.url;
  try {
    const r = JSON.parse(await inv('server_cmd', { reqJson: JSON.stringify({
      kind, url:c.url, user:c.user, pass:c.pass, action:'test', params:{} }) }));
    status.textContent = '✅ 연결 성공: ' + (r.message || r.name || r.version || kind) + ' · ' + c.url;
    if (kind === 'lms' && Array.isArray(r.players)) fillLmsPlayerSelect(c, r.players);
    return true;
  } catch (e) {
    status.textContent = '❌ 연결 실패: ' + e;
    return false;
  }
}
for (const kind of ['lms', 'gonic']) {
  el(kind + '-test').onclick = () => testExternal(kind);
}
const lmsPlayersBtn = el('lms-players-refresh');
if (lmsPlayersBtn) lmsPlayersBtn.onclick = () => loadLmsPlayers(true);
const lmsPlayerSel = el('lms-player');
if (lmsPlayerSel) lmsPlayerSel.onchange = async () => {
  await savePopup();
  const c = cfgs().lms;
  el('lms-status').textContent = c.player
    ? '재생할 플레이어: ' + (c.playerName || c.player) + ' — 이제 이 플레이어로만 소리가 나가요.'
    : '재생할 플레이어: 자동 (연결·켜진 첫 플레이어). 엉뚱한 곳에서 소리가 나면 플레이어를 직접 골라 주세요.';
  // v0.16.0 추가: 고른 플레이어의 진행상태를 바로 읽어 화면에 반영한다.
  if (current === 'lms' && window.__bpLmsProgressStart) window.__bpLmsProgressStart();
};
const lmsConnectBtn = el('lms-connect');
if (lmsConnectBtn) lmsConnectBtn.onclick = async () => {
  if (!(await testExternal('lms'))) return;
  el('settings-box').hidden = true;
  showServer('lms');
  // showServer가 곡이 없을 때 이미 라이브러리를 불러온다. 곡이 있을 때만 다시 불러와
  // 같은 라이브러리를 두 번 받는 중복 로드를 없앤다.
  if (window.__bpSvRowCount && window.__bpSvRowCount() > 0) {
    const lib = el('sv-library'); if (lib) lib.click();
  }
};
const gonicConnectBtn = el('gonic-connect');
if (gonicConnectBtn) gonicConnectBtn.onclick = async () => {
  if (!(await testExternal('gonic'))) return;
  el('settings-box').hidden = true;
  showServer('gonic');
  // 이미 곡이 있어도 새 서버 곡으로 다시 불러온다
  const lib = el('sv-library'); if (lib) lib.click();
};
function leftPlaylists(html) {
  // #pls는 MP3 화면에서 ag-grid 호스트다. innerHTML로 지우기 전에 그리드를
  // 제대로 파괴해야 MP3 탭으로 돌아왔을 때 왼쪽 플레이리스트가 다시 만들어진다.
  if (window.__bpDestroySidePlsGrid) window.__bpDestroySidePlsGrid();
  const p = el('pls'); if (p) p.innerHTML = html;
}
// v12: 스마트/동적리스트는 서버 플레이리스트 아래에 같은 이름으로 붙는다.
// 서버 목록을 다시 불러와도(위 innerHTML 교체) 이 함수가 다시 붙여 주고,
// 이미 붙어 있는 이름은 건너뛰어 중복 줄이 생기지 않는다. 클릭하면 조건으로 다시 뽑아 연다.
function appendSmartPlaylists() {
  // v0.22.0: 로컬 스마트/동적리스트를 서버 플레이리스트 아래에 붙이지 않는다.
  // 예전에는 Sonic 내부·외부·LMS 왼쪽 목록 아래에 로컬 스마트/동적이 같이
  // 붙어서 플레이리스트가 다 합쳐서 보였다. 스마트/동적은 MP3·DLNA 왼쪽
  // 목록(로컬 플레이리스트)과 오른쪽 스마트/동적 칸에서 연다.
  return;
  const host = el('pls');
  if (!host || current === 'local' || current === 'vuio') return;
  const items = window.__bpSmartPlaylistNames ? window.__bpSmartPlaylistNames() : [];
  for (const it of items) {
    let exists = null;
    host.querySelectorAll('[data-smart-pl]').forEach(b => {
      if (b.dataset.smartPl === it.name) exists = b;
    });
    if (exists) { // 다시 뽑아 곡수가 바뀌었으면 숫자만 갱신 (줄은 중복으로 안 늘림)
      const cnt = ((typeof state !== 'undefined' && state.playlists && state.playlists[it.name]) || []).length;
      const em = exists.querySelector ? exists.querySelector('.pl-count') : null;
      if (em) em.textContent = cnt || '';
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pl-row smart-pl-row';
    b.dataset.smartPl = it.name;
    b.dataset.smartKind = it.kind;
    const cnt = ((typeof state !== 'undefined' && state.playlists && state.playlists[it.name]) || []).length;
    b.title = it.name + ' · ' + (it.kind === 'dynamic' ? '동적리스트' : '스마트리스트') +
      ' (누르면 조건으로 다시 뽑아요)' + (cnt ? ' · ' + cnt + '곡' : '');
    const cover = document.createElement('span');
    cover.className = 'grid-cover-wrap pl-cover smart-pl-cover';
    cover.textContent = it.kind === 'dynamic' ? '⚡' : '✦';
    const label = document.createElement('span');
    label.className = 'pl-name';
    label.textContent = it.name;
    const em = document.createElement('em');
    em.className = 'pl-count';
    em.textContent = cnt || '';
    b.append(cover, label, em);
    b.onclick = () => {
      if (it.kind === 'dynamic') { if (window.__bpOpenDynamic) window.__bpOpenDynamic(it.name); }
      else if (window.__bpOpenSmart) window.__bpOpenSmart(it.name);
    };
    b.oncontextmenu = e => { e.preventDefault();
      if (window.__bpPlaylistMenu) window.__bpPlaylistMenu(
        { key: it.name, name: it.name, deletable: true }, e, () => b.click()); };
    host.appendChild(b);
  }
}
window.__bpAppendSmartPlaylists = appendSmartPlaylists;
let leftPlGen = 0;
let leftPlLoading = null; // v0.27.0: 같은 탭 목록 불러오기가 겹치면 한 번만
async function renderLeftServerPlaylists(name, attempt) {
  // v0.27.0: 같은 탭에서 여러 번 불리면 먼저 시작한 불러오기를 버리지 않고
  // 그 결과를 같이 쓴다. 예전에는 호출마다 세대(leftPlGen)를 올려서,
  // 탭 진입·장르 갱신·가운데 재생목록 열기가 겹치면 먼저 도착한 응답이
  // 전부 버려지고 왼쪽 목록이 "불러오는 중…"/빈 칸으로 남을 수 있었다.
  if (leftPlLoading && leftPlLoading.name === name && !attempt)
    return leftPlLoading.promise;
  const promise = renderLeftServerPlaylistsOnce(name, attempt);
  if (!attempt) {
    leftPlLoading = { name, promise };
    promise.finally(() => {
      if (leftPlLoading && leftPlLoading.promise === promise) leftPlLoading = null;
    }).catch(() => {});
  }
  return promise;
}
async function renderLeftServerPlaylistsOnce(name, attempt) {
  const gen = ++leftPlGen;
  // v0.18.0: Sonic 내부서버는 켜지는 데 시간이 걸린다. 붙기 전에
  // 플레이리스트를 불러오면 전부 연결 거부 오류가 됐다. 붙은 뒤
  // __bpTocataOnReady가 다시 불러온다.
  if (name === 'tocata' && !window.__bpTocataReadyFlag) {
    leftPlaylists('<div class="hint">내부서버 시작 중… 붙으면 플레이리스트가 나와요.</div>');
    appendSmartPlaylists();
    return;
  }
  if (name === 'vuio') {
    // DLNA 플레이리스트는 로컬 플레이리스트다. Sonic과 같은 왼쪽 목록
    // (전체 곡·즐겨찾기·플레이리스트·스마트/동적)을 그대로 보여준다.
    if (window.render) render();
    return;
  }
  leftPlaylists('<div class="hint">' + NAMES[name] + ' 플레이리스트 불러오는 중…</div>');
  try {
    const rows = await window.__bpLoadPlaylists();
    if (current !== name) return; // v0.27.0: 같은 탭이면 세대와 상관없이 그린다
    if (!rows || !rows.length) {
      // v0.24.0: LMS 탭 진입 직후에는 라이브러리·장르·진행상태 요청이
      // 한꺼번에 몰려 플레이리스트 응답이 비거나 늦을 수 있다.
      // 한 번은 자동으로 다시 불러오고, 그래도 없으면 이유와
      // [다시 불러오기] 버튼을 보여준다 (빈 칸으로 두지 않는다).
      if (!attempt) {
        leftPlaylists('<div class="hint">' + NAMES[name] + ' 플레이리스트 다시 불러오는 중…</div>');
        setTimeout(() => { if (current === name) renderLeftServerPlaylists(name, 1); }, 1200);
        return;
      }
      leftPlaylists('<div class="hint">' + NAMES[name] + ' 플레이리스트가 없어요. '
        + (window.__bpPlDiag ? window.__bpPlDiag + ' ' : '')
        + '서버에 저장된 플레이리스트가 있는지 확인하세요.</div>');
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'pl-row'; retry.textContent = '🔎 플레이리스트 다시 불러오기';
      retry.onclick = () => renderLeftServerPlaylists(name, 0);
      el('pls').appendChild(retry);
      // v0.33.0: 가운데 플레이리스트 목록을 없앴으므로, LMS 폴더 다시
      // 스캔 버튼은 왼쪽 빈 목록 안내에 둔다 (예전에는 가운데에만 있었다).
      if (name === 'lms' && window.__bpRescanPlaylists) {
        const rescan = document.createElement('button');
        rescan.type = 'button'; rescan.className = 'pl-row';
        rescan.textContent = '♻️ 플레이리스트 폴더 다시 스캔';
        rescan.onclick = async () => {
          rescan.disabled = true;
          try { await window.__bpRescanPlaylists(); }
          finally { rescan.disabled = false; }
          if (current === 'lms') renderLeftServerPlaylists('lms', 0);
        };
        el('pls').appendChild(rescan);
      }
      appendSmartPlaylists(); return;
    }
    leftPlaylists('');
    // v0.22.0: 같은 플레이리스트가 두 번 오면 한 줄만 (id 기준, 없으면 이름).
    const seenPl = new Set();
    for (const row of rows) {
      const plKey = String(row.id || row.playlistId || row.name || row.title || '');
      // v0.40.0: 같은 이름 플레이리스트가 DB·파일 두 줄로 오면 한 줄만.
      const plNameKey = 'name:' + String(row.name || row.title || '').toLowerCase();
      if (plKey && seenPl.has(plKey)) continue;
      if (plNameKey.length > 5 && seenPl.has(plNameKey)) continue;
      if (plKey) seenPl.add(plKey);
      if (plNameKey.length > 5) seenPl.add(plNameKey);
      // v0.11.0: 플레이리스트 1개에 1줄, 앞에 대표곡(무작위) 표지 아이콘.
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pl-row';
      const nm = row.name || row.title || '(이름 없음)';
      const cnt = row.songCount ?? row.count ?? row.total;
      b.title = nm + (cnt != null && cnt !== '' ? ' · ' + cnt + '곡' : '');
      const cover = document.createElement('span');
      cover.className = 'grid-cover-wrap pl-cover';
      cover.textContent = '📃';
      const img = document.createElement('img');
      img.className = 'grid-cover'; img.alt = '';
      cover.appendChild(img);
      const label = document.createElement('span');
      label.className = 'pl-name';
      label.textContent = nm;
      b.append(cover, label);
      if (cnt != null && cnt !== '') {
        const em = document.createElement('em');
        em.className = 'pl-count';
        em.textContent = cnt;
        b.appendChild(em);
      }
      if (window.__bpPlaylistRandomCover) {
        window.__bpPlaylistRandomCover(row).then(ref => {
          if (ref && window.bindCover && b.isConnected) window.bindCover(img, ref);
        }).catch(() => {});
      }
      b.oncontextmenu = e => { e.preventDefault();
        if (window.__bpShowMenu) window.__bpShowMenu([
          ['▶ 지금재생', () => b.click()],
          ['📂 열기', () => b.click()],
        ], e); };
      b.onclick = () => {
        if (window.showBuffloTab) window.showBuffloTab('server');
        document.querySelectorAll('#center-tabs [data-center-tab]').forEach(x =>
          x.classList.toggle('on', x.dataset.centerTab === 'playlist'));
        if (window.__showSvView) window.__showSvView('playlists');
        if (el('sv-pl-id')) el('sv-pl-id').value = row.id || '';
        window.__bpLoadPlaylistTracks(row.id || nm, nm);
      };
      el('pls').appendChild(b);
    }
    appendSmartPlaylists();
  } catch (e) {
    if (current === name) { // v0.27.0: 같은 탭 실패는 그대로 보여준다
      // v0.24.0: 실패하면 한 번 자동 재시도하고, 그래도 안 되면
      // 실패 이유를 그대로 보여준다 (예전에는 이유 없이 안 나왔다).
      if (!attempt) {
        leftPlaylists('<div class="hint">' + NAMES[name] + ' 플레이리스트 다시 불러오는 중…</div>');
        setTimeout(() => { if (current === name) renderLeftServerPlaylists(name, 1); }, 1200);
        return;
      }
      const why = String((e && e.message) || e || '').replace(/p=[^&\s]+/g, 'p=***');
      leftPlaylists('<div class="hint">플레이리스트를 못 불러왔어요: ' + why
        + ' ⚙ 설정 팝업에서 ' + NAMES[name] + ' 설정을 확인하세요.</div>');
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'pl-row'; retry.textContent = '🔎 플레이리스트 다시 불러오기';
      retry.onclick = () => renderLeftServerPlaylists(name, 0);
      el('pls').appendChild(retry);
      appendSmartPlaylists();
    }
  }
}
const TITLES = {
  tocata: ['내부서버', '앱을 켜면 내부서버를 실행해 자동으로 접속해요. 폴더·계정은 ⚙ 설정 팝업에서 바꾸세요.'],
  lms: ['LMS', 'LMS 라이브러리예요. 주소·계정은 ⚙ 설정 팝업 LMS 탭에서 바꾸세요. 재생 소리는 LMS에 연결된 플레이어로 나가요.'],
  gonic: ['외부서버', '외부 Subsonic 서버 라이브러리예요. 주소·계정은 ⚙ 설정 팝업에서 바꾸세요. 곡은 이 앱 플레이어로 재생돼요.'],
  vuio: ['DLNA', 'DLNA 서버 폴더예요. 서버·폴더는 2단 디렉토리 열에서 고르고, 곡 리스트는 Sonic과 같아요.']
};
// v0.2.0: 한 번에 하나만 연결한다. 탭을 옮기면 이전 소스 연결을 끊는다.
//  - Sonic 내부(Tocata)·DLNA(VuIO): 내장 서버 프로세스를 끈다. 돌아오면 다시 켠다.
//  - LMS: LMS 플레이어 재생을 일시정지한다 (소리가 LMS 쪽에서 나므로).
//  - 외부서버·MP3: 상시 연결이 없어서, 재생 중이던 소리만 멈춘다.
// Queue·플레이리스트·설정은 소스별로 그대로 저장돼 있어 돌아오면 이어진다.
function disconnectPrev(prev) {
  if (window.BPPlayer) window.BPPlayer.stop();
  const a = el('audio');
  if (a) { a.pause(); a.removeAttribute('src'); a.load(); }
  try { cur = -1; } catch (e) {}
  const ic = el('play-ic'); if (ic) ic.textContent = '▶';
  // 이전 소스의 오류 배너(예: Sonic 내부서버 연결 실패)가 다음 탭 설정 중에
  // 계속 떠 있지 않게 탭을 옮길 때 지운다.
  const banner = el('bp-error-banner'); if (banner) banner.remove();
  const jobs = [];
  if (prev === 'tocata' && window.__bpTocataDisconnect) jobs.push(window.__bpTocataDisconnect());
  if (prev === 'vuio' && window.__bpVuioDisconnect) jobs.push(window.__bpVuioDisconnect());
  if (prev === 'lms') {
    const c = cfgs().lms;
    if (c && c.url) {
      jobs.push(inv('server_cmd', { reqJson: JSON.stringify({
        kind: 'lms', url: c.url, user: c.user, pass: c.pass,
        action: 'pause', params: { on: true, player: c.player || '' } }) }).catch(() => {}));
    }
  }
  return Promise.all(jobs).catch(() => {});
}
window.__bpDisconnectPrev = disconnectPrev;
let switchGen = 0;
function showServer(name) {
  if (!ALLOWED.includes(name)) name = 'lms';
  if (!NAMES[name]) return;
  const prev = current;
  const gen = ++switchGen;
  if (prev !== name) {
    queues()[prev] = state.queue || [];
    if (['tocata','gonic','lms','vuio'].includes(prev) && window.__bpSnapshotSv) window.__bpSnapshotSv();
  }
  current = name;
  window.__bpServer = name;
  document.documentElement.dataset.server = name; // v40: 서버별 배경색 (CSS data-server)
  state.lastServer = name; // 재시작 시 마지막 탭·Queue 상태로 복원
  lsSet('bufflomusic-last-server', name);
  if (mainOf(name) === 'sonic') { state.lastSonic = name; lsSet('bufflomusic-last-sonic', name); }
  syncTabUi(name);
  // v0.22.0: 왼쪽 플레이리스트가 어느 것인지 제목에 적는다 (섞여 보이지 않게).
  const plLabel = el('pls-label');
  if (plLabel) plLabel.textContent = '플레이리스트 · ' +
    (name === 'local' ? '로컬' : name === 'vuio' ? '로컬 (DLNA)' : NAMES[name]);
  state.queue = queues()[name];
  if (window.mergeServerTracks) window.mergeServerTracks();
  folderLabels();
  // v0.8.0: 장르 목록을 서버 모드에서 숨기지 않는다. 숨기면 Bufflo 4단 2단 장르 열이
  // 비어 보이고, ag-grid가 0 크기로 만들어져 다시 보여도 행이 안 나왔다.
  const gt = el('genre-toggle'), gg = el('genres');
  if (gt) gt.hidden = false;
  if (gg) gg.hidden = false;
  setTimeout(() => { if (window.__bpRefreshGenres) window.__bpRefreshGenres(true); }, 80);
  const qh = document.querySelector('#queue-head b');
  if (qh) qh.textContent = '≣ Queue · ' + NAMES[name];
  const dlnaBar = el('dlna-bar'); if (dlnaBar) dlnaBar.hidden = name !== 'vuio';
  if (name === 'local') {
    if (window.__bpDestroySidePlsGrid) window.__bpDestroySidePlsGrid();
    // v0.23.0: 서버 탭 버튼이 남은 칸에 로컬 그리드를 만들면 재생목록이
    // 비어 보였다. MP3로 돌아올 때 왼쪽 칸을 비우고 새로 그리게 한다.
    const plsHost = el('pls'); if (plsHost) plsHost.innerHTML = '';
    if (window.showBuffloTab) window.showBuffloTab('player');
    if (window.clearAllFilters) window.clearAllFilters();
    if (window.render) render();
  } else if (name === 'vuio') {
    // v0.7.0: DLNA도 Sonic과 완전히 같은 가운데 화면을 쓴다.
    // 같은 패널·같은 필터 줄·같은 ag-grid 리스트(앨범사진·가수·곡·연도·장르·
    // 체크박스·우클릭·Queue). DLNA 전용 버튼 목록은 없앴다.
    if (window.showBuffloTab) window.showBuffloTab('server');
    el('panel-vuio').hidden = true;
    el('panel-tocata').hidden = false;
    el('panel-tocata').classList.add('tocata-mode');
    const lt = el('sv-list-title'); if (lt) lt.textContent = 'DLNA 노래';
    el('sv-panel-title').textContent = TITLES.vuio[0];
    el('sv-panel-hint').textContent = TITLES.vuio[1];
    document.querySelectorAll('#side-menu button, #side-lib button').forEach(b => b.classList.remove('on'));
    if (window.__bpRestoreSv) window.__bpRestoreSv('vuio');
    if (window.__showSvView) window.__showSvView('library');
    renderLeftServerPlaylists('vuio');
  } else {
    if (window.showBuffloTab) window.showBuffloTab('server');
    el('panel-vuio').hidden = true;
    el('panel-tocata').hidden = false;
    // v0.16.0: 외부서버도 내부서버와 완전히 같은 화면(tocata-mode)을 쓴다.
    // 예전에는 tocata에만 이 클래스가 붙어 외부에만 제목·설명·목록바·탭줄·선택버튼줄이 보였다.
    // 같은 패널(#panel-tocata)·같은 리스트(sv-lib-results)·같은 우클릭/스크롤 로드를 공유한다.
    el('panel-tocata').classList.toggle('tocata-mode', name === 'tocata' || name === 'gonic' || name === 'lms');
    const lt = el('sv-list-title'); if (lt) lt.textContent = NAMES[name] + ' 노래';
    el('sv-panel-title').textContent = TITLES[name][0];
    el('sv-panel-hint').textContent = TITLES[name][1];
    document.querySelectorAll('#side-menu button, #side-lib button').forEach(b => b.classList.remove('on'));
    if (window.__bpRestoreSv) window.__bpRestoreSv(name);
    if (window.__showSvView) window.__showSvView('library');
    const cfg = name === 'tocata' ? { url:'http://127.0.0.1:4224' } : cfgs()[name];
    if (!cfg.url) {
      const log = el('sv-log');
      if (log) log.textContent = NAMES[name] + ' 주소가 없어요. 오른쪽 위 ⚙ 설정 팝업에서 주소·아이디·비밀번호를 저장하세요.';
      leftPlaylists('<div class="hint">설정 먼저 하세요</div>'); appendSmartPlaylists();
      // v0.15.0: LMS 주소가 없으면 로그에만 적지 말고 설정창 LMS 탭을 연다.
      if (name === 'lms') setTimeout(() => {
        if (current === 'lms' && window.openSettingsPopup)
          window.openSettingsPopup('lms', 'LMS 주소가 없어요. 주소를 적고 [연결하고 목록 열기]를 눌러 주세요.');
      }, 120);
    } else {
      renderLeftServerPlaylists(name);
      // v0.18.0: 내부서버가 아직 안 붙었으면 장르·라이브러리를 지금
      // 불러오지 않는다(연결 거부만 찍힌다). 붙은 뒤 OnReady가 불러온다.
      const tocataWaiting = name === 'tocata' && !window.__bpTocataReadyFlag;
      // v0.16.0: 장르 탭줄이 사라진 대신 2단 장르 열이 그 서버 장르로 채워지게 한다.
      if (!tocataWaiting && window.__bpLoadGenres) setTimeout(() => {
        if (current === name) window.__bpLoadGenres().catch(() => {});
      }, 150);
      // v0.15.0: LMS는 탭을 열 때마다 라이브러리를 새로 불러온다. 예전에는
      // 옛 곡이 남아 있으면 다시 안 불러와서, 연결이 끊긴 상태의 옛
      // 목록만 보이고 재생이 안 되는 것처럼 보였다.
      if (!tocataWaiting && (name === 'lms' || (window.__bpSvRowCount && window.__bpSvRowCount() === 0))) {
        const lib = el('sv-library'); if (lib) lib.click();
      }
    }
  }
  if (window.renderQueue) renderQueue();
  if (window.refreshGridSizes) setTimeout(window.refreshGridSizes, 60);
  if (window.save) save();
  // 화면(현재 탭)을 먼저 바꾼 뒤, 이전 소스 연결이 실제로 끊긴 다음에만
  // 새 소스를 연결한다. 예전에는 ensure가 현재 탭이 바뀌기 전에 불리고
  // disconnect를 기다리지도 않아서, DLNA 설정 중에 Sonic 내부서버의
  // 늦은 연결 실패 메시지가 뜨거나 두 소스가 겹쳐 켜질 수 있었다.
  (async () => {
    if (prev !== name) await disconnectPrev(prev);
    if (gen !== switchGen || current !== name) return;
    if (name === 'tocata' && window.__bpTocataEnsure) window.__bpTocataEnsure();
    if (name === 'local' && window.__bpEnsureLocalScan) window.__bpEnsureLocalScan();
    if (name === 'vuio' && window.__bpVuioEnsure) window.__bpVuioEnsure();
    // v0.16.0 추가: LMS 탭에 들어오면 이미 재생 중이어도 진행표시가
    // 바로 업데이트되게 상태 폴링을 시작한다.
    if (name === 'lms' && cfgs().lms.url && window.__bpLmsProgressStart)
      window.__bpLmsProgressStart();
  })();
}
window.__bpRefreshLeftPlaylists = () => {
  // v0.23.0: 로컬(MP3·DLNA)에서도 왼쪽 재생목록을 다시 그리게 한다.
  // 예전에는 local이면 아무것도 안 해서, 비어 보인 목록이 그대로 남았다.
  if (current === 'local' || current === 'vuio') {
    if (window.__bpRefreshGenres) window.__bpRefreshGenres(true);
    else if (window.render) render();
  } else renderLeftServerPlaylists(current);
};
// v0.18.0: 내부서버가 실제로 붙은 뒤에야 플레이리스트·장르를 불러온다.
window.__bpTocataOnReady = () => {
  if (current !== 'tocata') return;
  renderLeftServerPlaylists('tocata');
  if (window.__bpLoadGenres) setTimeout(() => {
    if (current === 'tocata') window.__bpLoadGenres().catch(() => {});
  }, 150);
};
const newPlBtn = el('newpl');
if (newPlBtn) {
  const localNewPl = newPlBtn.onclick;
  newPlBtn.onclick = async () => {
    if (current === 'local') { if (localNewPl) localNewPl(); return; }
    if (current === 'vuio') { if (localNewPl) localNewPl(); return; }
    // v0.19.0: 서버 새 플레이리스트도 스마트리스트와 같은 디자인 팝업으로.
    const r = window.__bpListDialog ? await window.__bpListDialog({
      title: '📃 새 플레이리스트',
      hint: NAMES[current] + '에 새 플레이리스트를 만들어요.',
      okLabel: '만들기',
      fields: [{ key:'name', label:'플레이리스트 이름', placeholder:'예: 저녁 드라이브' }] }) : null;
    const n = r && r.name;
    if (!n || !n.trim()) return;
    if (el('sv-pl-name')) el('sv-pl-name').value = n.trim();
    const create = el('sv-pl-create');
    if (create) create.click();
    setTimeout(() => renderLeftServerPlaylists(current), 900);
  };
}
window.showServerTab = showServer;
document.querySelectorAll('#server-tabs [data-main-tab]').forEach(b =>
  b.onclick = () => {
    const m = b.dataset.mainTab;
    if (m === 'sonic') {
      const last = lsGet('bufflomusic-last-sonic') || state.lastSonic || 'tocata';
      showServer(last === 'gonic' ? 'gonic' : 'tocata');
    } else showServer(m);
  });
document.querySelectorAll('#sonic-sub [data-server-tab]').forEach(b =>
  b.onclick = () => showServer(b.dataset.serverTab));
// v2 왼쪽 메뉴 클릭: 가운데 화면이 그 메뉴로 업데이트된다 (layout.js showView가 처리).
// 예전에는 여기서 showServer('tocata')로 되돌려 가운데가 안 바뀌었다. 서버/Queue는 그대로 둔다.
document.addEventListener('click', e => {
  if (e.target.closest('#side-lib [data-view], #side-menu [data-view], #top-nav [data-topview]')) {
    document.querySelectorAll('#center-tabs [data-center-tab]').forEach(b =>
      b.classList.toggle('on', b.dataset.centerTab === 'library'));
    if (window.refreshGridSizes) setTimeout(window.refreshGridSizes, 60);
  }
});
setTimeout(() => { cfgs(); queues(); folderLabels();
  // OMA-LMS는 LMS 화면으로만 연다. 저장된 LMS 주소가 있으면 라이브러리를
  // 불러오고, 없으면 설정창 LMS 탭이 열린다 (자동 재생은 안 함).
  showServer('lms');
}, 1200);
})();
