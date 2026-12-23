// BuffloPlayer v0.5.0 — 모든 리스트를 ag-grid(로컬 번들, 네트워크 없음)로 렌더링
// 깨지던 원인: 열 너비 고정 없는 <table>이라 긴 제목·앨범명이 칸을 밀어내고,
// 행 span에 display:block이 없어 말줄임이 안 먹어 큐/아티스트/장르/플레이리스트 행이 겹쳤다.
(() => {
'use strict';
const el = id => document.getElementById(id);
const gesc = s => String(s == null ? '' : s).replace(/[&<>"]/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const grids = {};           // name -> api
const gridHosts = {};       // name -> host element (폭 측정용)
const gridContextHandlers = {}; // name -> 우클릭 핸들러 (최신 핸들러로 교체)
// v0.10.0 우클릭 팝업 즉시: ag-grid의 onCellContextMenu만 기다리면
// 오른쪽 버튼을 눌렀다 떼는 시점/그리드 내부 처리에 따라 늦거나 안 뜰 수 있다.
// 그래서 호스트에서 mousedown(오른쪽 버튼)을 캡처 단계로 직접 잡아
// 누르는 순간 바로 메뉴를 띄우고, 뒤이어 오는 contextmenu는 막는다.
function attachInstantContextMenu(name, host) {
  if (!host || host.dataset.bpCtx) return;
  host.dataset.bpCtx = '1';
  const resolve = e => {
    const row = e.target && e.target.closest ? e.target.closest('.ag-row') : null;
    if (!row) return null;
    const idx = parseInt(row.getAttribute('row-index'), 10);
    const api = grids[name];
    if (!api || isNaN(idx)) return null;
    let node = null;
    try { node = api.getDisplayedRowAtIndex && api.getDisplayedRowAtIndex(idx); } catch (err) {}
    if (!node && api.forEachNode) api.forEachNode(n => { if (n.rowIndex === idx) node = n; });
    return node && node.data ? { data: node.data, event: e } : null;
  };
  host.addEventListener('mousedown', e => {
    if (e.button !== 2) return;
    const hit = resolve(e);
    if (!hit || !gridContextHandlers[name]) return;
    if (window.__bpHideHover) window.__bpHideHover();
    e.preventDefault(); e.stopPropagation();
    gridContextHandlers[name](hit);
  }, true);
  host.addEventListener('contextmenu', e => {
    if (resolve(e)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}
const sigs = {};            // name -> 마지막 데이터 서명 (같은 데이터면 행 재생성 안 함)
const coverCache = {};
let browseKind = 'albums';
let trackSyncing = false;

function gridTheme() {
  if (!window.agGrid || !agGrid.themeQuartz) return undefined;
  // v12 공통 테마 8종과 같은 색 (기본 카페 카라멜)
  const THEMES = {
    'deep-navy': { backgroundColor:'#151526', foregroundColor:'#f3ead7', headerBackgroundColor:'#1d1d33', headerTextColor:'#a8a2ba', borderColor:'#2b2b47', oddRowBackgroundColor:'#121222', accentColor:'#8ea2ff', rowHoverColor:'#23233d', selectedRowBackgroundColor:'#2a2a4d' },
    'onyx-green': { backgroundColor:'#121212', foregroundColor:'#ffffff', headerBackgroundColor:'#1f1f1f', headerTextColor:'#b3b3b3', borderColor:'#2a2a2a', oddRowBackgroundColor:'#181818', accentColor:'#1ed760', rowHoverColor:'#232323', selectedRowBackgroundColor:'#2a2a2a' },
    'dark-green': { backgroundColor:'#0c1210', foregroundColor:'#e6f2ea', headerBackgroundColor:'#122019', headerTextColor:'#93b3a1', borderColor:'#1f3a2d', oddRowBackgroundColor:'#0a1510', accentColor:'#35d07f', rowHoverColor:'#173d28', selectedRowBackgroundColor:'#173d28' },
    navy: { backgroundColor:'#0d1526', foregroundColor:'#e8eefc', headerBackgroundColor:'#14203a', headerTextColor:'#93a5c9', borderColor:'#24365c', oddRowBackgroundColor:'#0a1222', accentColor:'#8fb0ec', rowHoverColor:'#1b2a47', selectedRowBackgroundColor:'#1b2a47' },
    'dark-gray': { backgroundColor:'#1a1c1f', foregroundColor:'#eceff3', headerBackgroundColor:'#22252a', headerTextColor:'#a3abb6', borderColor:'#34383f', oddRowBackgroundColor:'#15171a', accentColor:'#c2cad6', rowHoverColor:'#2c313a', selectedRowBackgroundColor:'#2c313a' },
    caramel: { backgroundColor:'#fffaf0', foregroundColor:'#43301f', headerBackgroundColor:'#fbf3e2', headerTextColor:'#7a5c3e', borderColor:'#d8c3a5', oddRowBackgroundColor:'#f7ead2', accentColor:'#b7793c', rowHoverColor:'#f0dcba', selectedRowBackgroundColor:'#f0dcba' },
    'light-gray': { backgroundColor:'#f7f7f8', foregroundColor:'#2b2e33', headerBackgroundColor:'#eff0f2', headerTextColor:'#666c75', borderColor:'#c9ccd1', oddRowBackgroundColor:'#eceef0', accentColor:'#6b7280', rowHoverColor:'#dde1e6', selectedRowBackgroundColor:'#dde1e6' },
    slate: { backgroundColor:'#f7f9fc', foregroundColor:'#26313f', headerBackgroundColor:'#edf1f6', headerTextColor:'#647488', borderColor:'#c2cedd', oddRowBackgroundColor:'#e6edf5', accentColor:'#4a6a8a', rowHoverColor:'#d7e2ee', selectedRowBackgroundColor:'#d7e2ee' }
  };
  const p = THEMES[document.documentElement.dataset.theme] || THEMES.caramel;
  return agGrid.themeQuartz.withParams(Object.assign({ fontSize: 13, rowHeight: 44, headerHeight: 32 }, p));
}
function makeGrid(name, hostId, options) {
  const host = el(hostId);
  if (options && options.onCellContextMenu)
    gridContextHandlers[name] = options.onCellContextMenu;
  if (grids[name]) { attachInstantContextMenu(name, host); attachHover(name, host); return grids[name]; }
  if (!host || !window.agGrid || !agGrid.createGrid) return null;
  gridHosts[name] = host;
  try {
    const opts = Object.assign({}, options);
    delete opts.onCellContextMenu; // 위 attachInstantContextMenu가 대신 즉시 띄운다
    grids[name] = agGrid.createGrid(host, Object.assign({
      theme: gridTheme(), rowData: [], animateRows: false,
      preventDefaultOnContextMenu: true,
      defaultColDef: { sortable: true, filter: true, resizable: true, cellDataType: false,
        suppressHeaderMenuButton: false },
      overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">목록이 비어 있어요</span>'
    }, opts));
    attachInstantContextMenu(name, host);
    attachHover(name, host);
    return grids[name];
  } catch (e) { console.warn('ag-grid 초기화 실패: ' + name, e); return null; }
}
function setRows(name, api, rows, sig) {
  if (!api) return;
  if (sigs[name] === sig) { try { api.refreshCells({ force: true }); } catch (e) {} return; }
  sigs[name] = sig;
  api.setGridOption('rowData', rows);
}
window.clearTrackGridFilters = function () {
  const api = grids.track; if (!api) return;
  try { api.setFilterModel(null); } catch (e) {}
  try { api.onFilterChanged(); } catch (e) {}
};
window.refreshGridSizes = function () {
  // v0.10.0: 가운데 리스트를 확장/축소해도 깨지지 않게 한다.
  // - 폭은 center가 아니라 실제 그리드 호스트 폭으로 잰다 (패딩·도구줄 차이 때문).
  // - 숨은 그리드는 건드리지 않는다 (0 크기로 sizeColumnsToFit하면 열이 굳는다).
  // - 좁아지면 크기·재생 → 트랙 → 장르/연도 → 앨범 순으로 보조 열부터 숨기고,
  //   제목·가수·작업은 끝까지 남긴다. Bufflo 4단은 장르/연도를 더 좁을 때까지 유지한다.
  // - sizeColumnsToFit은 가운데 곡 리스트(track/서버)에만 한다.
  //   왼쪽·Queue 그리드까지 맞추면 고정 열이 찌그러진다.
  Object.entries(grids).forEach(([name, api]) => {
    const host = gridHosts[name];
    const cw = host ? host.clientWidth : 0;
    if (!cw || cw < 40) return;               // 숨었거나 아직 크기 없음
    const centerList = name === 'track' || name.startsWith('sv-');
    try {
      // v0.15.0: 리스트 열은 앨범사진·가수·곡·연도·장르만이라 숨길 보조 열이 없다.
      if (centerList) api.sizeColumnsToFit();
    } catch (e) {}
  });
};
// 창 크기·레이아웃 변경으로 가운데/오른쪽 폭이 바뀌면 비율에 맞춰 다시 맞춘다.
let __bpResizeT = 0;
const __bpOnResize = () => {
  clearTimeout(__bpResizeT);
  __bpResizeT = setTimeout(() => { if (window.refreshGridSizes) window.refreshGridSizes(); }, 60);
};
window.addEventListener('resize', __bpOnResize);
if (window.ResizeObserver) {
  const ro = new ResizeObserver(__bpOnResize);
  ['center', 'queue-panel', 'side', 'track-grid', 'album-grid'].forEach(id => { const n = el(id); if (n) ro.observe(n); });
}
// 테마 바뀌면 모든 그리드 테마도 따라감
new MutationObserver(() => {
  const th = gridTheme();
  if (th) Object.values(grids).forEach(api => { try { api.setGridOption('theme', th); } catch (e) {} });
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

let coverActive = 0; const coverQueue = [];
function coverSlot() {
  return new Promise(res => {
    const run = () => { if (coverActive < 4) { coverActive++; res(); } else coverQueue.push(run); };
    run();
  });
}
function loadCover(path, img) { window.bindCover(img, path); }
// v0.15.0 연도 헤더 클릭 정렬: 연도 없는 곡은 오름/내림 모두 뒤로
const yearComparator = (a, b, na, nb, isDescending) => {
  const ya = +a || 0, yb = +b || 0;
  if (!ya && !yb) return 0;
  if (!ya) return isDescending ? -1 : 1;
  if (!yb) return isDescending ? 1 : -1;
  return ya - yb;
};
// v0.15.0 마우스오버 곡/앨범 정보 팝업: 마우스를 따라다니고 화면 밖으로 나가지 않으며
// 우클릭 메뉴가 열리면 숨긴다. 가운데 리스트·서버 리스트·Queue 행에 붙는다.
let hoverEl = null, hoverKey = '';
function hideHover() { if (hoverEl) hoverEl.hidden = true; hoverKey = ''; }
window.__bpHideHover = hideHover;
function hoverInfo(name, data) {
  if (!data) return null;
  if (name === 'track') return data;
  if (name.startsWith('sv-')) {
    const r = data._orig || {};
    // v0.2.0: 표지는 행이 만들어질 때 찍힌 서버(_slot/_svKind) 것으로.
    // 지금 탭(window.__bpServer)으로 판단하면 탭을 옮긴 뒤 옛 행 표지가 다른 서버로 간다.
    const slot = data._slot != null ? data._slot
      : ({ tocata: 0, gonic: 1, lms: 2, vuio: 3 }[window.__bpServer] ?? 0);
    const kind = data._svKind || (slot === 1 ? 'gonic' : slot === 2 ? 'lms' : slot === 3 ? 'dlna' : 'navidrome');
    return { title: data.title, artist: data.artist, album: data.album,
      genre: data.genre, year: data.year, duration: data._duration,
      track_no: r.track || r.trackNumber || '', size: r.size || 0,
      path: 'svref://' + slot + '/' + kind + '/' + encodeURIComponent(svIdSafe(r)) };
  }
  if (name === 'queue') return data.track || null;
  return null;
}
function showHover(info, x, y, key) {
  if (!hoverEl) {
    hoverEl = document.createElement('div');
    hoverEl.id = 'bp-hover-card';
    hoverEl.hidden = true;
    document.body.appendChild(hoverEl);
  }
  if (key !== hoverKey) {
    hoverKey = key;
    const dur = +info.duration || 0;
    const rows = [
      ['곡', info.title], ['가수', info.artist], ['앨범', info.album],
      ['연도', info.year || ''], ['장르', info.genre],
      ['길이', dur ? fmt(dur) : ''],
      ['트랙', info.track_no || ''],
      ['크기', info.size ? mb(info.size) : '']
    ].filter(r => r[1] !== '' && r[1] != null);
    hoverEl.innerHTML = '<div class="bp-hover-cover"><span>♫</span><img alt=""></div>' +
      '<div class="bp-hover-info"><b class="bp-hover-title">' +
      gesc(info.title || '(제목 없음)') + '</b>' +
      rows.slice(1).map(r => '<div class="bp-hover-row"><span>' + gesc(r[0]) +
        '</span><em>' + gesc(String(r[1])) + '</em></div>').join('') + '</div>';
    const coverImg = hoverEl.querySelector('.bp-hover-cover img');
    if (coverImg && info.path && window.bindCover) window.bindCover(coverImg, info.path);
    else if (coverImg) coverImg.remove();
  }
  hoverEl.hidden = false;
  const w = hoverEl.offsetWidth || 280, h = hoverEl.offsetHeight || 160;
  let left = x + 18, top = y + 18;
  if (left + w > innerWidth - 8) left = x - w - 14;
  if (top + h > innerHeight - 8) top = y - h - 14;
  hoverEl.style.left = Math.max(8, left) + 'px';
  hoverEl.style.top = Math.max(8, top) + 'px';
}
function attachHover(name, host) {
  if (!host || host.dataset.bpHover) return;
  host.dataset.bpHover = '1';
  host.addEventListener('mousemove', e => {
    if (menuEl) { hideHover(); return; }        // 우클릭 메뉴가 열려 있으면 숨김
    const row = e.target && e.target.closest ? e.target.closest('.ag-row') : null;
    if (!row) { hideHover(); return; }
    const idx = parseInt(row.getAttribute('row-index'), 10);
    const api = grids[name];
    if (!api || isNaN(idx)) { hideHover(); return; }
    let node = null;
    try { node = api.getDisplayedRowAtIndex && api.getDisplayedRowAtIndex(idx); } catch (err) {}
    if (!node && api.forEachNode) api.forEachNode(n => { if (n.rowIndex === idx) node = n; });
    const info = node && hoverInfo(name, node.data);
    if (!info || !(info.title || info.artist)) { hideHover(); return; }
    showHover(info, e.clientX, e.clientY,
      name + ':' + idx + ':' + (info.path || info.title || ''));
  }, { passive: true });
  host.addEventListener('mouseleave', hideHover);
  host.addEventListener('mousedown', e => { if (e.button === 2) hideHover(); }, true);
  host.addEventListener('wheel', hideHover, { passive: true });
}
function coverCell(size, onPlay) {
  return p => {
    const w = document.createElement('span');
    w.className = 'grid-cover-wrap' + (onPlay ? ' cover-play' : '');
    w.textContent = '♫';
    const img = document.createElement('img');
    img.className = 'grid-cover'; img.alt = '';
    img.style.width = img.style.height = size + 'px';
    const path = p.data && (p.data.path || (p.data.track && p.data.track.path));
    if (path) loadCover(path, img);
    w.appendChild(img);
    if (onPlay) {
      w.title = '클릭하면 재생';
      w.onclick = e => { e.stopPropagation(); e.preventDefault(); onPlay(p.data); };
    }
    return w;
  };
}
function btn(label, title, fn, cls) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = label; b.title = title || label;
  b.className = 'grid-btn' + (cls ? ' ' + cls : '');
  b.onclick = e => { e.stopPropagation(); fn(e); };
  return b;
}
function actionWrap(buttons) {
  const s = document.createElement('span');
  s.className = 'grid-actions';
  buttons.forEach(b => s.appendChild(b));
  return s;
}
const isFav = path => typeof state !== 'undefined' && state.favorites.includes(path);
function toggleFav(path) {
  state.favorites = isFav(path) ? state.favorites.filter(x => x !== path) : [...state.favorites, path];
  save(); render();
  if (window.renderQueueGrid) window.renderQueueGrid();
}

// ---------- 가운데 곡 리스트 (Tracks/앨범 곡/플레이리스트/장르/아티스트/즐겨찾기/많이·최근 들음) ----------
function playFromList(t) {
  // v0.20.0: 어느 목록에서 재생하든 Queue를 지금 보이는 목록 순서로 맞춘다.
  // 그래야 오른쪽 다음곡 10곡이 지금 곡 다음 곡들로 바로 업데이트된다.
  if (window.__bpSyncQueueToPlaylist && typeof view !== 'undefined' && view.length) {
    const viewIndex = view.indexOf(t);
    if (viewIndex >= 0) window.__bpSyncQueueToPlaylist(t.path, viewIndex);
  }
  playTrack(t);
}
window.__bpPlayFromList = playFromList;
// v0.19.0: 리스트 장르 열은 최대 2개까지만 (예: Folk, Country).
// 전체 장르는 마우스오버 팝업에서 그대로 보여준다 (원본 값은 안 바꿈).
function genreShort(v) {
  const gs = [...new Set(String(v || '').split(/[;,]/).map(g => g.trim()).filter(Boolean))];
  return gs.slice(0, 2).join(', ');
}
window.__bpGenreShort = genreShort;
function trackColumns() {
  // v0.15.0: 앨범사진·가수·곡·연도·장르만 표시한다. 앨범명·길이·크기·트랙·재생버튼·
  // 작업버튼 열은 없애고, 그 정보는 마우스오버 팝업으로 본다. 재생은 앨범사진 클릭.
  // v0.20.0: 앨범사진 앞 체크박스를 다시 살린다. 행 클릭(Ctrl/Shift) 다중선택도 그대로.
  return [
    { headerName: '앨범사진', width: 62, minWidth: 58, maxWidth: 66, pinned: 'left',
      sortable: false, filter: false, cellClass: 'grid-cover-cell',
      cellRenderer: coverCell(42, d => playFromList(d)) },
    { field: 'artist', headerName: '가수', minWidth: 120, flex: 1.1,
      cellClass: 'grid-artist-cell' },
    { field: 'title', headerName: '곡', minWidth: 180, flex: 2.4,
      cellClass: 'grid-title-cell' },
    { field: 'year', headerName: '연도', width: 82, minWidth: 72, maxWidth: 92,
      comparator: yearComparator, valueFormatter: p => p.value || '' },
    { field: 'genre', headerName: '장르', minWidth: 110, flex: 0.9,
      cellClass: 'grid-genre-cell', valueFormatter: p => genreShort(p.value) }
  ];
}
function ensureTrackGrid() {
  return makeGrid('track', 'track-grid', {
    columnDefs: trackColumns(), rowHeight: 44, headerHeight: 32, // v0.36.0 Zip v25 사이즈
    // v0.20.0: 앨범사진 앞 체크박스 + 클릭 다중선택 (Ctrl/Shift). 선택곡 바·저장 흐름은 그대로.
    rowSelection: { mode: 'multiRow', checkboxes: true, headerCheckbox: true,
      enableClickSelection: true, selectAll: 'filtered' },
    // v0.20.0: 체크박스는 앨범사진 앞 별도 열 (v0.15.0 방식 그대로 복원)
    selectionColumnDef: { width: 38, minWidth: 38, maxWidth: 42, pinned: 'left', resizable: false, sortable: false },
    getRowId: p => p.data.path,
    getRowClass: p => (typeof tracks !== 'undefined' && tracks[cur] === p.data) ? 'grid-now' : '',
    overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">곡이 없어요 — 음악 폴더를 스캔하세요.</span>',
    onSelectionChanged: () => {
      if (trackSyncing || !grids.track) return;
      const sel = new Set(grids.track.getSelectedRows().map(t => t.path));
      view.forEach(t => { if (sel.has(t.path)) selected.add(t.path); else selected.delete(t.path); });
      const c = el('count');
      if (c) c.textContent = view.length + '곡 · 선택 ' + selected.size +
        (tracks.length !== view.length ? ' · 전체 ' + tracks.length + '곡' : '');
      if (selected.size) {
        document.body.classList.add('multi');
        const pill = el('pill-multi'); if (pill) pill.classList.add('on');
      }
    },
    onRowClicked: e => { if (!e.data) return; if (window.showTrackDetail) showTrackDetail(e.data); if (e.event && e.event.detail === 1 && e.column && e.column.getColId() === 'title') playFromList(e.data); },
    onRowDoubleClicked: e => { if (e.data) { if (window.showTrackDetail) showTrackDetail(e.data); playFromList(e.data); } },
    onCellContextMenu: e => { if (e.data) showTrackMenu(e.data, e.event, true); }
  });
}
let menuEl = null;
function queueAddPath(path) {
  state.queue = state.queue || []; state.queue.push(path); save();
  if (window.renderQueue) renderQueue();
}
function queueAddNextPath(path) {
  // 재생중인 곡 바로 다음에 끼워 넣는다 (Queue가 비었으면 맨 앞)
  state.queue = state.queue || [];
  const curPath = (typeof tracks !== 'undefined' && tracks[cur]) ? tracks[cur].path : '';
  let i = curPath ? state.queue.indexOf(curPath) : -1;
  if (i < 0) i = window.__bpQueuePos ? window.__bpQueuePos() : -1;
  state.queue.splice(i + 1, 0, path); save();
  if (window.renderQueue) renderQueue();
}
function stopPlayback() {
  const b = el('stop');
  if (b) b.click();
  else if (window.BPPlayer) { window.BPPlayer.stop(); }
  if (window.__bpStopServer) window.__bpStopServer();
  if (window.renderQueueSide) renderQueueSide();
}
window.__bpQueueAddPath = queueAddPath;
window.__bpQueueAddNextPath = queueAddNextPath;
window.__bpStopPlayback = stopPlayback;
function showMenuItems(items, ev) {
  if (ev) ev.preventDefault();
  hideHover();
  hideTrackMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'grid-menu';
  items.forEach(item => {
    if (item === '-') { const d = document.createElement('div'); d.className = 'menu-sep'; menuEl.appendChild(d); return; }
    const [label, fn, disabled] = item;
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.disabled = !!disabled;
    b.onclick = () => { hideTrackMenu(); if (fn) fn(); };
    menuEl.appendChild(b);
  });
  document.body.appendChild(menuEl);
  // 누른 자리 바로 옆에, 화면 밖으로 나가면 반대쪽으로 뒤집어 즉시 보인다 (애니메이션 없음)
  const x = ev ? ev.clientX : 100, y = ev ? ev.clientY : 100;
  const mw = menuEl.offsetWidth || 272, mh = menuEl.offsetHeight || 0;
  menuEl.style.left = Math.max(4, Math.min(x + 2, innerWidth - mw - 6)) + 'px';
  menuEl.style.top = (y + mh + 6 > innerHeight
    ? Math.max(4, y - mh - 2) : y + 2) + 'px';
  menuEl.addEventListener('contextmenu', e => e.preventDefault());
  menuEl.addEventListener('mousedown', e => e.stopPropagation());
  setTimeout(() => {
    document.addEventListener('mousedown', function outside(e) {
      if (menuEl && !menuEl.contains(e.target)) {
        hideTrackMenu(); document.removeEventListener('mousedown', outside);
      }
    });
  }, 0);
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape') { hideTrackMenu(); document.removeEventListener('keydown', esc); }
  });
}
window.__bpShowMenu = showMenuItems;
// v0.11.0 우클릭 메뉴 (오른쪽 버튼 누르는 순간 즉시): 지금재생 / 랜덤재생 / 다음재생 / 큐에추가 / 앨범보기 / 아티스트보기 / 유사노래듣기
function showFilteredList(kind, t) {
  // 앨범보기/아티스트보기: 가운데 작은 리스트로 그 앨범/아티스트 곡만 보여준다.
  clearAllFilters();
  if (kind === 'album') { albumKey = (t.album || '') + '\0' + (t.artist || ''); viewName = t.album || '앨범'; }
  else { artistKey = t.artist || ''; viewName = t.artist || '아티스트'; }
  if (window.showBuffloTab) showBuffloTab('player');
  const now = el('view-now'), lib = el('view-lib');
  if (now) now.hidden = true;
  if (lib) lib.hidden = false;
  document.querySelectorAll('#center-tabs [data-center-tab]').forEach(b =>
    b.classList.toggle('on', b.dataset.centerTab === 'library'));
  if (window.__playerSetCenter) window.__playerSetCenter('list', 'all');
  render();
  if (window.refreshGridSizes) setTimeout(window.refreshGridSizes, 60);
}
function similarTracks(base, limit) {
  const score = x => (x.artist && x.artist === base.artist ? 3 : 0)
    + (x.genre && x.genre === base.genre ? 2 : 0)
    + (x.album && x.album === base.album ? 2 : 0)
    + (x.year && base.year && Math.abs((+x.year || 0) - (+base.year || 0)) <= 3 ? 1 : 0);
  return tracks.filter(x => x.path !== base.path)
    .map(x => [score(x), x]).filter(x => x[0] > 0)
    .sort((a, b) => b[0] - a[0]).slice(0, limit || 20).map(x => x[1]);
}
function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function playRandomFrom(t) {
  // v0.11.0 랜덤재생: 우클릭한 곡부터 재생하고, 지금 보이는 목록의 나머지 곡을
  // 무작위 순서로 Queue에 줄 세운다. 목록에 없는 곡(Queue 등)이면 전체 곡 기준.
  const pool = (view && view.length && view.some(x => x.path === t.path)) ? view : tracks;
  const rest = shuffled(pool.filter(x => x.path !== t.path));
  state.queue = [t.path, ...rest.map(x => x.path)]; state.queueSource = null;
  state.queuePos = state.queuePos || {};
  state.queuePos[window.__bpServer || 'local'] = 0;
  save();
  if (window.renderQueue) renderQueue();
  if (window.__bpLog) window.__bpLog('정보', '랜덤재생: ' + (t.title || '') + '부터 ' + state.queue.length + '곡 무작위 순서');
  playTrack(t);
}
window.__bpPlayRandomFrom = playRandomFrom;
function playSimilar(t) {
  // 유사노래듣기: 비슷한 곡을 재생중인 곡 다음에 줄 세우고 첫 곡부터 바로 재생한다.
  const sim = similarTracks(t, 20);
  if (!sim.length) { alert('비슷한 곡이 없어요. 같은 가수·장르·앨범 곡이 목록에 있어야 해요.'); return; }
  state.queue = state.queue || [];
  const curPath = (typeof tracks !== 'undefined' && tracks[cur]) ? tracks[cur].path : '';
  let i = curPath ? state.queue.indexOf(curPath) : -1;
  if (i < 0) i = window.__bpQueuePos ? window.__bpQueuePos() : -1;
  state.queue.splice(i + 1, 0, ...sim.map(x => x.path));
  save();
  if (window.renderQueue) renderQueue();
  playTrack(sim[0]);
}
window.__bpSimilarTracks = similarTracks;
window.__bpShowFilteredList = showFilteredList;
function showTrackMenu(t, ev, fromList) {
  if (!t || !t.path) return;
  const qi = Number.isInteger(t._queueIndex) &&
      (state.queue || [])[t._queueIndex] === t.path
    ? t._queueIndex : (state.queue || []).indexOf(t.path);
  const moveQueue = d => {
    const q = state.queue || []; const i = qi; const j = i + d;
    if (i < 0 || j < 0 || j >= q.length) return;
    [q[i], q[j]] = [q[j], q[i]];
    const saved = (state.queuePos || {})[window.__bpServer || 'local'];
    if (saved === i) state.queuePos[window.__bpServer || 'local'] = j;
    else if (saved === j) state.queuePos[window.__bpServer || 'local'] = i;
    save();
    if (window.__bpQueueChanged) window.__bpQueueChanged();
    if (window.renderQueue) renderQueue();
  };
  const items = [
    ['▶ 지금재생', () => (fromList ? playFromList(t) : playTrack(t))],
    ['🔀 랜덤재생', () => playRandomFrom(t)],
    ['⏭ 다음재생', () => queueAddNextPath(t.path)],
    ['≣ 큐에추가', () => queueAddPath(t.path)],
    ['💿 앨범보기', () => showFilteredList('album', t), !t.album],
    ['🎤 아티스트보기', () => showFilteredList('artist', t), !t.artist],
    ['◎ 유사노래듣기', () => playSimilar(t)],
    '-',
    ['⏹ 정지', () => stopPlayback()],
    ['⬆ Queue에서 위로', () => moveQueue(-1), qi <= 0],
    ['⬇ Queue에서 아래로', () => moveQueue(1), qi < 0 || qi >= (state.queue || []).length - 1],
    ['＋ 플레이리스트에 추가', () => addPathsToPlaylist([t.path])],
    [(isFav(t.path) ? '★ 즐겨찾기 해제' : '☆ 즐겨찾기'), () => toggleFav(t.path)]
  ];
  showMenuItems(items, ev);
}
window.__bpTrackMenu = showTrackMenu;
function hideTrackMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }

let lastSelSig = '';
window.renderTrackGrid = function () {
  const host = el('track-grid');
  if (!host || host.hidden) return false;   // 숨은 그리드는 만들지도, 행을 넣지도 않는다
  const api = ensureTrackGrid();
  if (!api) return false;
  const sig = (window.__viewSig || '') + '|' + view.length + '|' +
    (view[0] ? view[0].path : '') + '|' + (view.length ? view[view.length - 1].path : '');
  setRows('track', api, view, sig);
  const selSig = selected.size + ':' + [...selected].slice(0, 8).join(',');
  if (selSig !== lastSelSig) {
    lastSelSig = selSig;
    trackSyncing = true;
    try {
      api.forEachNode(n => { if (n.data) n.setSelected(selected.has(n.data.path), false, 'api'); });
    } finally { trackSyncing = false; }
  }
  return true;
};

// ---------- 가운데 탐색 그리드 (앨범/아티스트/장르/플레이리스트 목록) ----------
function browseRows(kind) {
  const map = new Map();
  const add = (key, t) => { if (!map.has(key)) map.set(key, []); map.get(key).push(t); };
  if (kind === 'playlists') {
    return Object.keys(state.playlists || {}).sort().map(name => ({
      kind, key: name, name, count: (state.playlists[name] || []).length,
      sub: '', year: '', plays: 0, list: [] }));
  }
  for (const t of (view.length ? view : tracks)) {
    if (kind === 'artists') add(t.artist || '아티스트 없음', t);
    else if (kind === 'genres') add(t.genre || '장르 없음', t);
    else add((t.album || '앨범 없음') + '\0' + (t.artist || ''), t);
  }
  return [...map.entries()].map(([key, list]) => {
    const first = list[0];
    return { kind, key, list,
      name: kind === 'albums' ? (first.album || '앨범 없음') : key,
      sub: kind === 'albums' ? (first.artist || '')
        : kind === 'artists' ? [...new Set(list.map(t => t.album).filter(Boolean))].length + '개 앨범'
        : [...new Set(list.map(t => t.artist).filter(Boolean))].length + '명 아티스트',
      genre: [...new Set(list.flatMap(t => String(t.genre || '').split(/[;,]/).map(g => g.trim()).filter(Boolean)))].slice(0, 2).join(', '),
      year: first.year || '', count: list.length, path: first.path,
      plays: list.reduce((n, t) => n + ((state.playCounts || {})[t.path] || 0), 0) };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
}
function ensureBrowseGrid() {
  return makeGrid('browse', 'browse-grid', {
    rowHeight: 44, headerHeight: 32, getRowId: p => p.data.kind + '\0' + p.data.key,
    columnDefs: [
      { headerName: '', width: 62, pinned: 'left', sortable: false, filter: false,
        cellRenderer: p => p.data.path ? coverCell(42)(p) : '' },
      { field: 'sub', headerName: '가수', minWidth: 140, flex: 1 },
      { field: 'name', headerName: '곡', minWidth: 200, flex: 2 },
      { field: 'year', headerName: '연도', width: 76, minWidth: 70, maxWidth: 88,
        comparator: yearComparator, valueFormatter: p => p.value || '' },
      { field: 'genre', headerName: '장르', width: 170 }
    ],
    onRowClicked: e => { if (e.data) openBrowse(e.data); },
    onRowDoubleClicked: e => { if (e.data) openBrowse(e.data); }
  });
}
function openBrowse(row) {
  clearAllFilters();
  if (row.kind === 'albums') { albumKey = row.key; viewName = row.name; }
  else if (row.kind === 'artists') { artistKey = row.key; viewName = row.name; }
  else if (row.kind === 'genres') { genre = row.key === '장르 없음' ? '' : row.key; viewName = '장르: ' + row.name; }
  else if (row.kind === 'playlists') { pl = row.key; viewName = row.name; }
  if (window.__playerSetCenter) window.__playerSetCenter('list', 'all');
  render();
  if (row.kind === 'playlists' && window.__bpSyncQueueToPlaylist)
    window.__bpSyncQueueToPlaylist();
}
window.renderBrowseGrid = function (kind) {
  // v0.8.0 가운데는 작은 리스트/큰 앨범이미지 2가지뿐이라 탐색 그리드는 그리지 않는다.
  const bh = el('browse-grid'); if (bh) bh.hidden = true;
  return false;
  if (kind) browseKind = kind;
  const host = el('browse-grid');
  if (!host || host.hidden) return false;
  const api = ensureBrowseGrid();
  if (!api) return false;
  const rows = browseRows(browseKind);
  const label = { albums: '앨범', artists: '아티스트', genres: '장르', playlists: '플레이리스트' }[browseKind];
  const c = el('count');
  if (c) c.textContent = rows.length + '개 ' + label + ' · ' + (view.length || tracks.length) + '곡 (행 클릭=곡 리스트)';
  setRows('browse', api, rows,
    browseKind + '|' + (window.__tracksVer||0) + '|' + rows.map(r => r.key + ':' + r.count).join('\n'));
  // 숨겨져 있던 그리드는 다시 보일 때 크기를 잡고 다시 그려야 행이 보인다
  requestAnimationFrame(() => { try { api.sizeColumnsToFit(); api.redrawRows(); api.refreshCells({ force: true }); } catch (e) {} });
  return true;
};
window.setBrowseKind = k => { browseKind = k; };

// ---------- 왼쪽 플레이리스트/장르 목록 ----------
// v0.11.0: 플레이리스트는 1개에 1줄, 앞에 대표곡 표지 아이콘을 둔다.
// 대표곡은 그 플레이리스트 곡 중 무작위로 한 곡을 골라 고정한다(다시 그릴 때마다 바뀌지 않게 캐시).
const plCoverCache = new Map();
function playlistCoverPath(key, paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return '';
  const sig = list.length + '|' + list[0] + '|' + list[list.length - 1];
  const hit = plCoverCache.get(key);
  if (hit && hit.sig === sig && list.includes(hit.path)) return hit.path;
  const path = list[Math.floor(Math.random() * list.length)];
  plCoverCache.set(key, { sig, path });
  return path;
}
window.__bpPlaylistCoverPath = playlistCoverPath;
function sideColumns(withDelete) {
  const cols = [
    { headerName: '', width: 46, minWidth: 46, maxWidth: 50, sortable: false, filter: false,
      cellClass: 'grid-cover-cell pl-cover-cell',
      cellRenderer: p => {
        const w = document.createElement('span');
        w.className = 'grid-cover-wrap pl-cover'; w.textContent = p.data.coverIcon || '♫';
        if (p.data.coverPath) {
          const img = document.createElement('img');
          img.className = 'grid-cover'; img.alt = '';
          loadCover(p.data.coverPath, img);
          w.appendChild(img);
        }
        return w;
      } },
    { field: 'name', headerName: '이름', flex: 1, minWidth: 80, tooltipField: 'name', cellClass: 'pl-name-cell' },
    { field: 'count', headerName: '곡수', width: 48, valueFormatter: p => p.value == null ? '' : p.value }
  ];
  if (withDelete) cols.push({ headerName: '', width: 38, sortable: false, filter: false,
    cellRenderer: p => p.data.deletable
      ? btn('✕', '플레이리스트 삭제', () => {
          if (!confirm('플레이리스트 "' + p.data.key + '"를 삭제할까요? (곡 파일은 지워지지 않아요)')) return;
          delete state.playlists[p.data.key];
          if (state.smart) delete state.smart[p.data.key];
          if (state.dynamicLists) delete state.dynamicLists[p.data.key];
          if (state.dynamic && state.dynamic.name === p.data.key) state.dynamic = {};
          if (pl === p.data.key) pl = null;
          save(); render();
          if (window.__bpRefreshLeftPlaylists) window.__bpRefreshLeftPlaylists();
        }) : '' });
  return cols;
}
function ensureSideGrid(name, hostId, withDelete, onPick) {
  return makeGrid(name, hostId, {
    columnDefs: sideColumns(withDelete), rowHeight: 38, headerHeight: 0,
    suppressCellFocus: true, getRowId: p => p.data.key,
    getRowClass: p => p.data.on ? 'grid-side-on' : '',
    defaultColDef: { sortable: false, filter: false, resizable: false, cellDataType: false },
    onRowClicked: e => { if (e.data) onPick(e.data); },
    // v0.18.0: 플레이리스트 위 우클릭 메뉴
    onCellContextMenu: e => { if (e.data && name === 'side-pls' && window.__bpPlaylistMenu)
      window.__bpPlaylistMenu(e.data, e.event, onPick); }
  });
}
// 왼쪽 플레이리스트(#pls)는 탭마다 주인이 바뀐다(MP3=ag-grid, 서버=버튼 목록).
// 서버 탭이 innerHTML로 지우기 전에 그리드를 파괴해야 MP3로 돌아올 때 다시 만들어진다.
window.__bpDestroySidePlsGrid = function () {
  const api = grids['side-pls'];
  if (api) { try { api.destroy(); } catch (e) {} delete grids['side-pls']; }
  delete sigs['side-pls'];
};
window.renderSideGrids = function (gcount, gs, force) {
  // v0.22.0: 왼쪽 플레이리스트 칸(#pls)의 주인은 탭마다 하나다.
  // MP3·DLNA는 로컬 플레이리스트(전체 곡·즐겨찾기·로컬/스마트/동적),
  // Sonic 내부·외부·LMS는 그 서버 플레이리스트만 나온다.
  // 예전에는 서버 탭에서도 render()/장르 갱신이 이 함수를 불러 로컬
  // 플레이리스트 그리드를 서버 목록 위에 다시 만들어서, 로컬+서버
  // 플레이리스트가 다 합쳐서 나왔다.
  const srvNow = window.__bpServer || 'local';
  const localPlOwner = srvNow === 'local' || srvNow === 'vuio';
  if (!localPlOwner && grids['side-pls']) {
    // 서버 탭에 잘못 만들어진 로컬 그리드만 치운다 (서버 버튼은 남긴다).
    try { grids['side-pls'].destroy(); } catch (e) {}
    delete grids['side-pls']; delete sigs['side-pls'];
  }
  // v0.23.0: 로컬 MP3 재생목록이 비어서 나오던 것.
  // 서버 탭에서 #pls에 서버 플레이리스트 버튼이 들어간 뒤 MP3로 돌아오면,
  // 그 버튼이 남은 칸 안에 ag-grid를 새로 만들어서 그리드가 버튼 아래로
  // 밀리거나 0 크기로 굳어 왼쪽 재생목록이 비어 보였다.
  // 로컬 그리드를 새로 만들 때는 칸을 먼저 비우고, 그리드가 있는데
  // 화면에서 떨어져 나갔으면(루트 없음) 버리고 다시 만든다.
  let sidePlsFresh = false;
  if (localPlOwner) {
    const plsHost = el('pls');
    if (plsHost && grids['side-pls'] &&
        !plsHost.querySelector('.ag-root-wrapper, .ag-root')) {
      try { grids['side-pls'].destroy(); } catch (e) {}
      delete grids['side-pls']; delete sigs['side-pls'];
    }
    if (plsHost && !grids['side-pls']) {
      plsHost.innerHTML = '';
      delete sigs['side-pls'];
      sidePlsFresh = true;
    }
  }
  const plRows = [
    { key: '', name: '전체 곡', count: tracks.length, on: !pl, deletable: false,
      coverPath: playlistCoverPath('__all__', tracks.map(t => t.path)), coverIcon: '♫' },
    { key: '★ 즐겨찾기', name: '즐겨찾기', count: state.favorites.length,
      on: pl === '★ 즐겨찾기', deletable: false,
      coverPath: playlistCoverPath('__fav__', state.favorites), coverIcon: '★' },
    ...Object.keys(state.playlists || {}).map(name => ({
      key: name, name, count: state.playlists[name].length, on: pl === name, deletable: true,
      coverPath: playlistCoverPath(name, state.playlists[name]),
      coverIcon: (state.smart && state.smart[name]) ? '✦'
        : (state.dynamicLists && state.dynamicLists[name]) ? '⚡' : '📃' }))
  ];
  const plApi = localPlOwner ? ensureSideGrid('side-pls', 'pls', true, row => {
    if (!row.key) { clearAllFilters(); viewName = 'Tracks'; if (window.__playerShowLibKeep) window.__playerShowLibKeep(); else render(); return; }
    if (state.smart && state.smart[row.key] && window.__bpOpenSmart) { window.__bpOpenSmart(row.key); return; }
    if (state.dynamicLists && state.dynamicLists[row.key] && window.__bpOpenDynamic) { window.__bpOpenDynamic(row.key); return; }
    clearAllFilters(); pl = row.key;
    viewName = pl || 'All Albums';
    const so = el('sort'); if (so) so.value = 'order';
    if (window.__playerShowLibKeep) window.__playerShowLibKeep(); else render();
    if (window.__bpSyncQueueToPlaylist) window.__bpSyncQueueToPlaylist();
  }) : null;
  if (plApi) {
    // 새로 만든 그리드는 서명이 같아도 행을 반드시 넣는다 (빈 그리드 방지).
    if (sidePlsFresh) delete sigs['side-pls'];
    setRows('side-pls', plApi, plRows,
      plRows.map(r => r.key + ':' + r.count + ':' + (r.on ? 1 : 0) + ':' + (r.coverPath || '')).join('\n'));
    if (sidePlsFresh) requestAnimationFrame(() => {
      try { plApi.sizeColumnsToFit(); plApi.redrawRows(); plApi.refreshCells({ force: true }); } catch (e) {}
    });
  }

  // 장르는 ag-grid를 쓰지 않는다. 숨은 상태에서 만들어지면 0 크기로 굳어
  // 다시 보여도 행이 1개도 안 나왔다. 평범한 버튼 목록이면 항상 보인다.
  const host = el('genres');
  if (host) {
    host.hidden = false;
    const rows = [
      { key: '', name: '전체', count: tracks.length, on: !genre },
      ...(gs || []).map(g => ({ key: g, name: g, count: gcount[g], on: genre === g }))
    ];
    if (!(gs || []).length)
      rows.push({ key: '__none__', name: '장르 없음', count: 0, on: false });
    host.innerHTML = rows.map(r =>
      '<button type="button" class="side-genre-item' + (r.on ? ' on' : '') +
      '" data-genre="' + gesc(r.key) + '" title="' + gesc(r.name) + '">' +
      '<span>' + gesc(r.name) + '</span><em>' + (r.count == null ? '' : r.count) + '</em></button>'
    ).join('');
    if (!host.dataset.bpGenreBound) {
      host.dataset.bpGenreBound = '1';
      host.addEventListener('click', e => {
        const b = e.target.closest('[data-genre]'); if (!b) return;
        if (b.dataset.genre === '__none__') {
          if (window.__bpLoadGenres) window.__bpLoadGenres().catch(() => {});
          return;
        }
        clearAllFilters(); genre = b.dataset.genre;
        viewName = genre ? '장르: ' + genre : 'Tracks';
        const pill = el('pill-genre'); if (pill) pill.classList.toggle('on', !!genre);
        if (window.__playerShowLibKeep) window.__playerShowLibKeep(); else render();
        if (window.__bpRefreshGenres) window.__bpRefreshGenres(true);
      });
    }
  }
  return !!plApi;
};

// ---------- 오른쪽 Queue / Next Tracks ----------
let trackMap = null, trackMapVer = -1;
function findTrack(path) {
  const ver = window.__tracksVer || 0;
  if (!trackMap || trackMapVer !== ver) {
    trackMap = new Map(tracks.map(t => [t.path, t])); trackMapVer = ver;
  }
  return trackMap.get(path);
}
window.findTrackByPath = findTrack;
function queuePos() {
  const q = (typeof state !== 'undefined' && state.queue) || [];
  if (!q.length) return -1;
  const saved = (state.queuePos || {})[window.__bpServer || 'local'];
  // v0.32.0: 같은 곡이 여러 번 있어도 저장된 Queue 자리(occurrence)를 유지한다.
  if (tracks[cur] && Number.isInteger(saved) && q[saved] === tracks[cur].path)
    return saved;
  const i = tracks[cur] ? q.indexOf(tracks[cur].path) : -1;
  if (i >= 0) return i;
  return Math.min(Math.max(Number.isInteger(saved) ? saved : 0, 0), q.length - 1);
}
window.__bpQueuePos = queuePos;
// v0.25.0: 다음곡은 어느 탭이든 2줄(곡 제목 / 가수)로 나온다.
// MP3·UPnP(DLNA)는 가수 태그가 비어 있거나 Queue에 경로·ref만 남아
// 가수 줄이 통째로 사라져 1줄로 보였다. 가수가 비면 제목 앞부분
// ("가수 - 곡명")과 폴더명(…/가수/앨범/파일)에서 채우고, 그래도 없으면
// 앨범·장르를 두 번째 줄에 넣어 2줄을 유지한다.
function nextArtistOf(t, path) {
  if (!t) return '';
  const a = String(t.artist || t.albumArtist || '').trim();
  if (a) return a;
  const parts = String(t.title || '').split(' - ');
  if (parts.length > 1 && parts[0].trim()) return parts[0].trim();
  const p = String(t.origPath || t.path || path || '');
  if (p && !p.startsWith('svref://')) {
    const seg = p.split('/').filter(Boolean);
    const grand = seg.length >= 3 ? seg[seg.length - 3] : '';
    if (grand && !/^(music|음악|downloads|다운로드|home)$/i.test(grand)) return grand;
  }
  return '';
}
function nextSecondLine(t, path) {
  return nextArtistOf(t, path)
    || [t && t.album, t && t.genre].filter(Boolean).join(' · ')
    || (t && t.year ? String(t.year) : '')
    || '가수 정보 없음';
}
window.__bpNextSecondLine = nextSecondLine;
function queueTrack(path) {
  const m = (state.serverTrackMeta && state.serverTrackMeta[path]) || {};
  // v0.19.0: 서버 곡(svref)은 곡 정보가 없으면 내부 id(tr-128 같은 값)를
  // 제목 자리에 보여주지 않는다. 정보는 __bpHealQueueMeta가 서버에서 받아 채운다.
  const fallbackTitle = String(path).startsWith('svref://')
    ? '곡 정보 불러오는 중…'
    : decodeURIComponent(String(path).split('/').pop() || path).replace(/\.[^.]+$/, '');
  const base = findTrack(path) || { path, title: m.title || fallbackTitle,
    artist: m.artist || '', albumArtist: m.albumArtist || '',
    album: m.album || '', genre: m.genre || '', year: m.year || 0,
    duration: m.duration || 0, coverArt: m.coverArt || '', albumId: m.albumId || '',
    origPath: m.path || '' };
  // 원본 곡 객체는 건드리지 않고, 가수만 채운 복사본으로 다음곡 2줄을 맞춘다.
  return { ...base, artist: nextArtistOf(base, path) || base.artist || '' };
}
window.__bpQueueTrack = queueTrack;
function queueRows() {
  // v0.6.0: 상단 큰 사진이 현재/복원된 Queue 곡, 아래에는 다음 곡 10곡만 간결하게
  const q = (typeof state !== 'undefined' && state.queue) || [];
  if (q.length) {
    let pos = queuePos();
    // v0.32.0: 가운데 재생목록을 열었지만 아직 그 곡을 재생하지 않은 경우,
    // 오른쪽 다음곡은 가운데 첫 곡부터 나와야 한다. 예전에는 Queue 위치를
    // 0으로 두고 다음곡을 두 번째 곡부터 보여줘 첫 곡이 빠진 것처럼 보였다.
    const curPath = tracks[cur] ? tracks[cur].path : '';
    if (curPath && !q.includes(curPath)) pos = -1;
    return q.slice(pos + 1, pos + 11).map((path, j) => ({ path, qIndex: pos + 1 + j,
      source: 'queue', track: queueTrack(path) }));
  }
  const t = tracks[cur];
  if (!t || !view.length) return [];
  const i = view.indexOf(t);
  return i < 0 ? [] : view.slice(i + 1, i + 11).map((track, j) =>
    ({ path: track.path, qIndex: i + 1 + j, source: 'view', track }));
}
function ensureQueueGrid() {
  // v0.6.0: 다음 곡 10곡 — 아이콘(표지) · 제목/가수 · 시간만. 번호·즐겨찾기·작업 버튼 없음.
  // 순서 변경·삭제는 행 우클릭 메뉴에서 한다.
  return makeGrid('queue', 'upcoming', {
    rowHeight: 40, headerHeight: 0, suppressCellFocus: true,
    getRowId: p => p.data.source + ':' + p.data.qIndex + ':' + p.data.path,
    getRowClass: p => (tracks[cur] && tracks[cur].path === p.data.path) ? 'grid-now' : '',
    defaultColDef: { sortable: false, filter: false, resizable: false, cellDataType: false },
    columnDefs: [
      { headerName: '앨범사진', width: 52, minWidth: 52, maxWidth: 56, cellClass: 'grid-cover-cell',
        cellRenderer: p => { const w = document.createElement('span');
          w.className = 'grid-cover-wrap next-cover cover-play'; w.textContent = '♫';
          w.title = '클릭하면 재생';
          const img = document.createElement('img'); img.className = 'grid-cover'; img.alt = '';
          if (p.data.path) loadCover(p.data.path, img);
          w.appendChild(img);
          w.onclick = e => { e.stopPropagation(); e.preventDefault();
            state.queuePos = state.queuePos || {};
            state.queuePos[window.__bpServer || 'local'] = p.data.qIndex;
            playTrack(findTrack(p.data.path) || p.data.track || queueTrack(p.data.path)); };
          return w; } },
      // v0.18.0: 다음곡은 원래대로 2줄(곡 제목 / 가수)만. 가운데 리스트 열(연도·장르)을
      // 여기까지 가져오면 좁은 Queue에서 전부 잘려 개판이 된다.
      // v0.25.0: MP3·UPnP(DLNA)도 가수 줄이 비지 않게 nextSecondLine으로 채운다.
      { headerName: '곡', flex: 1, minWidth: 90, cellClass: 'next-two-line-cell',
        cellRenderer: p => { const w = document.createElement('div');
          w.className = 'next-two-line';
          const b = document.createElement('b'); b.textContent = p.data.track.title || '';
          const s = document.createElement('small');
          s.textContent = nextSecondLine(p.data.track, p.data.path);
          w.append(b, s); return w; } },
      { headerName: '시간', width: 52, minWidth: 48, maxWidth: 56, cellClass: 'next-time',
        valueGetter: p => p.data.track.duration || 0,
        valueFormatter: p => p.value ? fmt(p.value) : '' }
    ],
    onRowClicked: e => {
      if (!e.data) return;
      state.queuePos = state.queuePos || {};
      state.queuePos[window.__bpServer || 'local'] = e.data.qIndex;
      playTrack(findTrack(e.data.path) || e.data.track || queueTrack(e.data.path));
    },
    onCellContextMenu: e => {
      if (e.data) {
        const t = findTrack(e.data.path) || e.data.track || queueTrack(e.data.path);
        showTrackMenu({ ...t, _queueIndex: e.data.qIndex }, e.event);
      }
    },
    overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">다음 곡 없음</span>'
  });
}
window.renderQueueGrid = function () {
  const api = ensureQueueGrid();
  if (!api) return false;
  // v0.19.0: Queue에 곡 정보 없는 서버 곡이 있으면 서버에서 받아 채운다
  // (오른쪽 아래에 tr-128 같은 내부 id가 제목으로 나오던 문제).
  if (window.__bpHealQueueMeta) window.__bpHealQueueMeta();
  const rows = queueRows();
  const sig = rows.map(r => r.source + ':' + r.qIndex + ':' + r.path + ':' + ((r.track&&r.track.coverArt)||'') +
    ':' + ((r.track&&r.track.title)||'') + ':' + nextSecondLine(r.track, r.path)).join('\n') + '|tv:' + (window.__tracksVer||0) +
    '|cur:' + (tracks[cur] ? tracks[cur].path : '') + '|pos:' + queuePos() + '|srv:' + (window.__bpServer||'local') + '|fav:' + state.favorites.join(',');
  if (sigs.queue === sig) {
    // v0.20.0: 같은 데이터라도 그리드가 0 크기일 때 만들어져 행이
    // 안 보이는 경우가 있어, 보이는 상태면 한 번 강제로 다시 그린다.
    try {
      const host = el('upcoming');
      if (host && host.clientWidth > 40 && rows.length &&
          api.getDisplayedRowCount && api.getDisplayedRowCount() === 0) {
        api.setGridOption('rowData', rows);
      } else if (api.refreshCells) api.refreshCells({ force: true });
    } catch (e) {}
    return true;
  }
  setRows('queue', api, rows, sig);
  try { requestAnimationFrame(() => { try { api.sizeColumnsToFit(); } catch (e) {} }); } catch (e) {}
  return true;
};

// ---------- 뮤직서버 리스트 (extra.js가 사용) ----------
const svHandlers = {};
const svIdSafe = r => String((r&&(r.id||r.trackId||r.path||r.file))||'');
window.renderServerTrackGrid = function (hostId, rows, kind, handlers) {
  const name = 'sv-' + hostId;
  svHandlers[hostId] = handlers;
  const host = el(hostId);
  if (grids[name] && host && !host.firstChild) { delete grids[name]; delete sigs[name]; }
  const api = makeGrid(name, hostId, {
    rowHeight: 44, headerHeight: 32, // v0.36.0 Zip v25 사이즈 (서버 목록도 동일)
    // v0.20.0: 내부/외부 공통 리스트 — 앨범사진 앞 체크박스 복원.
    // 행 클릭(Ctrl/Shift) 다중선택도 유지하고, 우클릭 메뉴가 선택곡 전체를 저장/큐추가한다.
    rowSelection: { mode: 'multiRow', checkboxes: true, headerCheckbox: true,
      enableClickSelection: true, selectAll: 'filtered' },
    // v0.20.0: 체크박스는 앨범사진 앞 별도 열 (v0.15.0 방식 그대로 복원)
    selectionColumnDef: { width: 38, minWidth: 38, maxWidth: 42, pinned: 'left', resizable: false, sortable: false },
    onSelectionChanged: () => {
      const h = svHandlers[hostId];
      if (h && h.onSelection) h.onSelection(api.getSelectedRows());
    },
    columnDefs: [
      // v0.15.0 서버 리스트도 앨범사진·가수·곡·연도·장르만. 앨범명·길이는 호버 팝업으로,
      // 재생은 앨범사진 클릭, 선택은 앞 체크박스 또는 행 클릭(Ctrl/Shift 다중선택).
      { headerName: '앨범사진', width: 62, minWidth: 58, maxWidth: 66, pinned: 'left',
        sortable: false, filter: false, cellClass: 'grid-cover-cell',
        cellRenderer: p => { const w=document.createElement('span');
          w.className='grid-cover-wrap cover-play'; w.textContent='♫';
          w.title='클릭하면 재생';
          const img=document.createElement('img'); img.className='grid-cover'; img.alt='';
          const r=p.data._orig||{};
          // v0.2.0: 표지는 행이 만들어질 때 찍힌 서버(_slot/_svKind) 것으로 고정한다.
          // 예전에는 렌더 시점의 지금 탭으로 판단해서, 외부서버↔MP3/내부서버를 오가면
          // 같은 행 표지가 다른 서버 주소로 바뀌어 엉켰다. LMS 행도 내부서버로 가던 것을 고쳤다.
          const slot = p.data._slot != null ? p.data._slot
            : ({ tocata: 0, gonic: 1, lms: 2, vuio: 3 }[window.__bpServer] ?? 0);
          const kind = p.data._svKind || (slot === 1 ? 'gonic' : slot === 2 ? 'lms' : slot === 3 ? 'dlna' : 'navidrome');
          const ref='svref://'+slot+'/'+kind+'/'+encodeURIComponent(svIdSafe(r));
          if(window.bindCover) window.bindCover(img, ref); w.appendChild(img);
          w.onclick = e => { e.stopPropagation(); e.preventDefault();
            if (svHandlers[hostId] && svHandlers[hostId].onPlay) svHandlers[hostId].onPlay(p.data); };
          return w; } },
      { headerName: '가수', field: 'artist', minWidth: 120, flex: 1.1, cellClass: 'grid-artist-cell' },
      { headerName: '곡', field: 'title', minWidth: 180, flex: 2.4, cellClass: 'grid-title-cell' },
      { headerName: '연도', field: 'year', width: 82, minWidth: 72, maxWidth: 92,
        comparator: yearComparator, valueFormatter: p => p.value || '' },
      { headerName: '장르', field: 'genre', minWidth: 110, flex: 0.9, cellClass: 'grid-genre-cell',
        valueFormatter: p => genreShort(p.value) }
    ],
    getRowId: p => String(p.data._rowKey),
    // 행 클릭은 선택/탐색용으로 비워두고 재생은 더블클릭 (체크해서 저장하는 흐름과 충돌 방지)
    onRowClicked: e => { if (e.data && e.column && e.column.getColId() === 'title') svHandlers[hostId].onPlay(e.data); },
    onRowDoubleClicked: e => { if (e.data) svHandlers[hostId].onPlay(e.data); },
    onCellContextMenu: e => {
      if (e.data && svHandlers[hostId].onContextMenu) svHandlers[hostId].onContextMenu(e.data, e.event);
    }
  });
  if (!api) return false;
  api.setGridOption('rowData', rows);
  // 표지 셀은 커스텀 렌더러라 행 데이터만 바꾸면 옛 표지가 남을 수 있다. 강제로 다시 그린다.
  try { api.refreshCells({ force: true }); } catch (e) {}
  requestAnimationFrame(() => { try { api.sizeColumnsToFit(); } catch (e) {} });
  return api;
};
const simpleHandlers = {};
window.renderSimpleGrid = function (hostId, rows, columns, onRowClick) {
  const name = 'simple-' + hostId;
  simpleHandlers[hostId] = onRowClick;
  const host = el(hostId);
  if (grids[name] && host && !host.firstChild) { delete grids[name]; delete sigs[name]; }
  const api = makeGrid(name, hostId, {
    rowHeight: 36, headerHeight: 36, columnDefs: columns,
    getRowId: p => String(p.data._rowKey),
    onRowClicked: e => { if (e.data && simpleHandlers[hostId]) simpleHandlers[hostId](e.data, e.event); }
  });
  try { api.setGridOption('columnDefs', columns); } catch (e) {}
  if (!api) return false;
  api.setGridOption('rowData', rows);
  return true;
};
window.gridActionWrap = actionWrap;
window.gridBtn = btn;
})();
