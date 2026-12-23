// 표지: 로컬은 cover:// 주소, 서버 곡은 그 서버의 표지 주소.
// v0.2.0 표지 엉킴 수정:
//  - svref://슬롯/종류/곡id의 슬롯·종류를 끝까지 지켜서, 외부서버(gonic) 곡 표지를
//    내부서버(Tocata)나 MP3 로컬 표지로 바꿔 붙이지 않는다.
//  - 행 캐시(__bpServerRowsCache)는 같은 슬롯 것만 본다. 예전에는 전체 캐시를
//    곡 id만으로 뒤져서, id가 겹치는 다른 서버 곡의 coverArt를 가져왔다.
//  - ag-grid가 셀(img)을 다른 행에 재사용해도, 늦게 도착한 옛 표지/재시도가
//    새 행 표지를 덮지 않게 img마다 토큰을 둔다.
(() => {
  let ok = 0, fail = 0, timer = null;
  const report = () => { clearTimeout(timer); timer = setTimeout(() => {
    if (window.BPLog) BPLog.info('앨범표지 로드: 성공 ' + ok + '개, 실패 ' + fail + '개'); }, 1500); };
  const SLOT_NAME = { 0: 'tocata', 1: 'gonic', 2: 'lms', 3: 'vuio' };
  const normBase = (url, fallback) => {
    const norm = window.__bpNormalizeServerUrl;
    return norm ? norm(url || fallback) : (url || fallback).replace(/\/+$/, '');
  };
  // LMS 주소는 포트가 없으면 기본 포트 9000을 붙인다 (Rust lms_base와 같은 규칙).
  const lmsBase = url => {
    let base = normBase(url, 'http://127.0.0.1:9000');
    base = base.replace(/\/(jsonrpc\.js|index\.html|material|default)$/i, '');
    const m = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(base);
    if (m && !/:\d+$/.test(m[1]) && !/^\[[^\]]+\]$/.test(m[1].split('://')[1] || ''))
      base = m[1] + ':9000' + (m[2] || '');
    return base;
  };
  window.__bpLmsBase = lmsBase;
  window.coverUrl = path => {
    if (typeof path === 'string' && path.startsWith('svref://')) {
      const m = /^svref:\/\/(\d+)\/([^/]+)\/(.+)$/.exec(path);
      const slot = m ? m[1] : '';
      const kind = m ? m[2] : '';
      const tid = m ? decodeURIComponent(m[3]) : '';
      let meta = (typeof state !== 'undefined' && state.serverTrackMeta && state.serverTrackMeta[path]) || {};
      if (!meta.coverArt && window.__bpServerRowsCache) {
        // 같은 슬롯(서버)의 행만 본다. 다른 서버 캐시는 id가 겹쳐도 절대 안 본다.
        const rows = window.__bpServerRowsCache[SLOT_NAME[slot]] || [];
        const hit = rows.find(r => String(r.id || r.trackId || '') === tid);
        if (hit) meta = hit;
      }
      if (kind === 'dlna') return meta.coverUrl || '';
      const id = meta.coverArt || meta.coverid || meta.albumId || meta.trackId || tid;
      const cfgs = (typeof state !== 'undefined' && state.serverCfgs) || {};
      if (kind === 'lms') {
        // LMS 표지: /music/<coverid>/cover.jpg (coverid 없으면 곡 id로 시도)
        return lmsBase((cfgs.lms || {}).url) + '/music/' + encodeURIComponent(id) + '/cover.jpg';
      }
      const cfg = kind === 'gonic'
        ? (cfgs.gonic || {})
        : ((typeof state !== 'undefined' && state.server) || {});
      const base = normBase(cfg.url, 'http://127.0.0.1:4224');
      const q = new URLSearchParams({ u: cfg.user || (kind === 'gonic' ? '' : 'admin'), p: cfg.pass || '', v: '1.16.1', c: 'BuffloPlayer', id: id, size: '300' });
      return base + '/rest/getCoverArt.view?' + q.toString();
    }
    return 'cover://localhost/?path=' + encodeURIComponent(path);
  };
  window.bindCover = (img, path) => {
    if (!img || !path) return;
    const url = window.coverUrl(path);
    if (!url) { // DLNA 표지 주소가 없는 곡은 ♫ 자리표시만 (빈 src 재시도 방지)
      img.removeAttribute('src'); img.classList.remove('cover-ok');
      delete img.dataset.coverBound; img.dataset.coverPath = path;
      const p = img.parentElement; if (p) p.classList.remove('has-cover');
      return;
    }
    if (img.dataset.coverBound === url && img.getAttribute('src')) return;
    // 이 img가 지금 보여줘야 할 표지의 토큰. 셀이 다른 행으로 재사용되면
    // 토큰이 바뀌어서, 늦게 도착한 옛 로드/재시도가 새 표지를 덮지 못한다.
    const token = (img.__bpCoverToken = (img.__bpCoverToken || 0) + 1);
    const mine = () => img.__bpCoverToken === token && img.dataset.coverBound === url;
    if (img.dataset.coverUrl !== url) {
      img.dataset.coverUrl = url;
      img.dataset.coverRetried = '0';
      // 다른 곡 표지로 바뀌는 중에는 옛 표지를 먼저 지운다 (엉킨 표지가 잠깐 보이는 것 방지)
      img.removeAttribute('src');
      img.classList.remove('cover-ok');
      const p = img.parentElement; if (p) p.classList.remove('has-cover');
    }
    img.dataset.coverBound = url;
    img.dataset.coverPath = path;
    img.onload = () => {
      if (!mine()) return;
      ok++; img.classList.add('cover-ok'); img.style.display = '';
      const p = img.parentElement; if (p) p.classList.add('has-cover');
      report();
    };
    img.onerror = () => {
      if (!mine()) return;
      fail++; img.removeAttribute('src'); img.classList.remove('cover-ok');
      const p0 = img.parentElement; if (p0) p0.classList.remove('has-cover');
      delete img.dataset.coverBound; report();
      // 시작 직후에는 서버/표지 프로토콜이 아직 준비 안 돼 처음엔 실패할 수 있어 몇 번 다시 시도한다.
      // 단, 그 사이 셀이 다른 곡으로 바뀌었으면(토큰 변경) 재시도하지 않는다.
      const tries = +(img.dataset.coverRetried || 0);
      if (tries < 5) {
        img.dataset.coverRetried = String(tries + 1);
        setTimeout(() => { if (img.__bpCoverToken === token) window.bindCover(img, path); }, 3000 * (tries + 1));
      }
    };
    img.src = url;
  };
})();
