// Tocata embedded music server (GPL-3.0) — source: https://github.com/ogarcia/tocata
// v0.33.0: 앱을 켜면 저장된 음악 폴더로 내장 서버 시작 → 연결 → 라이브러리까지 자동으로 한 번에
(function () {
  const el = id => document.getElementById(id);
  const inv = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  if (!el('tocata-start')) return;
  if (!['tocata','gonic'].includes(document.documentElement.dataset.server)) return; // OMA-LMS: 내장 Tocata 자동 시작 안 함 (원본 코드는 그대로 둠)
  let ensured = false;
  let starting = false; // v0.21.0: 시작 작업 중복 실행 방지
  // 탭을 옮긴 뒤 늦게 도착한 내부서버 작업이 DLNA 등 다른 탭 화면에
  // 연결 실패 메시지/설정창을 띄우지 않게 하는 세대 번호.
  let tocataGen = 0;
  // v0.18.0: 내부서버 시작/종료를 한 줄로 세운다. 예전에는 탭을 빠르게
  // 오가면 앞선 종료(tocata_stop)가 늦게 실행돼 방금 새로 켠 서버까지
  // 죽여서, Sonic 탭인데 연결 거부만 계속 나왔다.
  let tocataChain = Promise.resolve();
  const enqueue = fn => {
    const run = tocataChain.then(fn, fn);
    tocataChain = run.catch(() => {});
    return run;
  };
  // 서버가 실제로 붙은 뒤에만 플레이리스트·장르·라이브러리를 불러오게
  // 하는 표시. 뜨기 전에 불러오면 전부 연결 거부 오류로 찍혔다.
  window.__bpTocataReadyFlag = false;
  const setReady = on => {
    window.__bpTocataReadyFlag = !!on;
    if (on && window.__bpTocataOnReady) window.__bpTocataOnReady();
  };
  const onTocataTab = gen => gen === tocataGen && (window.__bpServer || 'tocata') === 'tocata';
  const isHomeRoot = p => /^(\/home\/[^/]+|\/Users\/[^/]+|\/|~)\/?$/.test((p || '').trim());
  try {
    const saved = localStorage.getItem('buffloplayer-tocata-folder') || '';
    const local = (document.getElementById('folder') || {}).value || '';
    el('tocata-folder').value = saved || (isHomeRoot(local) ? '' : local);
  } catch (e) {}
  async function status() {
    try {
      const s = JSON.parse(await inv('tocata_status'));
      const engine = s.engine === 'embedded-rust' ? '내부서버(Rust)' : s.engine === 'tocata-arm64' ? '내부서버(ARM64)' : '내부서버';
      el('tocata-status').textContent = s.running
        ? engine + ' 실행 중 · ' + s.url + ' · 관리자 admin' + (s.scanning ? ' · 음악 폴더 스캔 중' : '') + (s.passwordKnown ? ' · 비밀번호 자동 설정됨' : ' · 비밀번호를 몰라요 — [서버 시작]을 누르면 계정을 새로 만들어요')
        : '중지됨 · 음악 폴더를 고르고 [서버 시작]을 누르면 계정 설정과 연결까지 한 번에 돼요';
      return s;
    } catch (e) { el('tocata-status').textContent = '상태 확인 실패: ' + e; return null; }
  }
  function fillConnect(s) {
    if (el('sv-name')) el('sv-name').value = '내부서버';
    if (el('sv-kind')) el('sv-kind').value = 'navidrome';
    if (el('sv-url')) el('sv-url').value = 'http://127.0.0.1:4224';
    if (el('sv-user')) el('sv-user').value = 'admin';
    if (s && s.adminPassword && el('sv-pass')) el('sv-pass').value = s.adminPassword;
  }
  async function connectAndLoad(s, gen) {
    gen = gen == null ? tocataGen : gen;
    // v0.2.0: 시작하는 사이 다른 탭으로 옮겼으면 연결하지 않고 서버를 다시 끈다.
    // 한 번에 하나만 연결되는 규칙이라, 뒤늦게 켜진 내부서버가 남아 있으면 안 된다.
    if (!onTocataTab(gen)) {
      // v0.21.0: 여기서 직접 tocata_stop을 부르면 안 된다. 내부→외부→내부로
      // 빠르게 오간 경우, 이 옛 작업의 종료가 방금 새로 켠 내부서버까지
      // 죽여서 연결 거부가 됐다 됐다 했다. 종료는 disconnect가 줄(enqueue)에
      // 세워 둔 것만 실행되고, 새 시작은 그 뒤에 온다.
      return false;
    }
    fillConnect(s);
    if (el('sv-save')) el('sv-save').click();
    let ok = false;
    // v0.14.0: 시작 직후 연결 거부가 나면 서버가 아직 뜨는 중일 수 있어
    // 상태가 실행 중일 때만 잠깐 기다렸다 최대 3번 다시 연결한다.
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1200));
      if (!onTocataTab(gen)) break;
      if (el('sv-test') && el('sv-test').onclick) ok = await el('sv-test').onclick();
    }
    if (!onTocataTab(gen)) {
      // 연결 테스트 중 DLNA 등으로 옮겼으면 실패 문구/배너를 남기지 않는다.
      const log = el('sv-log'); if (log) log.textContent = '';
      const banner = document.getElementById('bp-error-banner'); if (banner) banner.remove();
      // v0.21.0: 직접 종료 금지 (위와 같은 이유). 종료는 enqueue된 disconnect 몫.
      return false;
    }
    if (ok) {
      el('tocata-status').textContent = '내부서버 연결 완료 · 관리자 admin · 라이브러리를 불러오는 중이에요';
      if (window.__bpLog) window.__bpLog('정보', '내부서버 자동 실행·접속 완료');
      // 붙은 뒤에야 플레이리스트·장르·라이브러리를 불러온다 (연결 거부 방지).
      setReady(true);
      if (el('sv-library')) el('sv-library').click();
      if (window.renderQueue) setTimeout(() => window.renderQueue(), 800);
    } else {
      setReady(false);
      el('tocata-status').textContent = '연결에 실패했어요. 로그 버튼에서 마지막 줄을 확인하세요.';
    }
    return ok;
  }
  async function startAndConnect(gen) {
    gen = gen == null ? tocataGen : gen;
    const cfgFolder = el('cfg-tocata-folder');
    if (cfgFolder && cfgFolder.value.trim()) el('tocata-folder').value = cfgFolder.value.trim();
    const folder = el('tocata-folder').value.trim();
    if (!folder) {
      el('tocata-status').textContent = '음악 폴더를 먼저 고르세요. 홈 전체(/home/사용자)가 아니라 음악이 들어 있는 폴더만 고르면 돼요.';
      // DLNA 등 다른 탭에서 설정 중이면 내부서버 설정창으로 끌고 가지 않는다.
      if (onTocataTab(gen) && window.openSettingsPopup) window.openSettingsPopup('tocata');
      return false;
    }
    if (isHomeRoot(folder) && !confirm('홈 전체(' + folder + ')는 파일이 너무 많아 스캔이 오래 걸려요.\n음악이 들어 있는 폴더만 고르는 게 좋아요.\n그래도 홈 전체로 시작할까요?')) {
      el('tocata-folder').focus(); return false;
    }
    try { localStorage.setItem('buffloplayer-tocata-folder', folder); } catch (e) {}
    el('tocata-status').textContent = '내부서버 시작 중… 계정을 자동으로 설정하고 음악 폴더를 스캔하고 있어요 (곡이 많으면 좀 걸려요)';
    try {
      // v0.10.0: 설정창에 적어 둔 새 비밀번호가 있으면 같이 넘긴다.
      // 관리 패널에서 비밀번호를 바꾼 뒤 여기서 적어 주면 그걸로 연결·저장한다.
      const cfgPass = el('cfg-tocata-pass');
      const s = JSON.parse(await inv('tocata_start', { musicFolder: folder,
        adminPassword: (cfgPass && cfgPass.dataset.userTyped) ? cfgPass.value : '' }));
      if (!onTocataTab(gen)) return false; // v0.21.0: 직접 종료 금지 — 새 서버를 죽일 수 있다
      if (s.dbBackup && window.__bpLog) window.__bpLog('정보', '비밀번호를 잃은 옛 내부서버 DB를 백업하고 새로 만들었어요: ' + s.dbBackup);
      if (!s.passwordKnown) throw new Error('관리자 비밀번호를 받지 못했어요');
      return await connectAndLoad(s, gen);
    } catch (e) {
      setReady(false);
      el('tocata-status').textContent = '시작 실패: ' + e;
      // 다른 탭(DLNA 설정 등)으로 옮긴 뒤의 실패는 배너로 띄우지 않는다.
      if (onTocataTab(gen) && window.__bpLog) window.__bpLog('오류', '내부서버 시작 실패: ' + e);
      return false;
    }
  }
  // v0.18.0: 시작은 종료 뒤에만, 한 번에 하나만 돈다(enqueue).
  // 연결 거부로 끝나면 정리하고 최대 3번까지 다시 켠다. 그래도 안 되면
  // ensured를 풀어서 Sonic 탭을 다시 누르면 처음부터 다시 시도한다.
  // 예전에는 한 번 실패하면 ensured가 남아 탭을 눌러도 다시 안 켜졌다.
  const startOnce = (force) => {
    const gen = tocataGen;
    return enqueue(async () => {
      if (!onTocataTab(gen)) return false;
      // v0.21.0: 이미 붙어 있거나 다른 시작이 도는 중이면 다시 켜지 않는다.
      // 내부↔외부를 오갈 때 시작이 겹쳐 돌면 서로의 서버를 정리하다
      // 연결 거부가 간헐적으로 나왔다.
      if (!force && window.__bpTocataReadyFlag && ensured) return true;
      if (starting) return false;
      starting = true;
      try { return await startWithRetries(gen); }
      finally { starting = false; }
    });
  };
  const startWithRetries = async (gen) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) {
          if (window.__bpLog) window.__bpLog('정보', '내부서버 연결 재시도 ' + attempt + '/2');
          try { await inv('tocata_stop'); } catch (e) {}
          await new Promise(r => setTimeout(r, 1000 * attempt));
          if (!onTocataTab(gen)) return false;
        }
        if (await startAndConnect(gen)) { ensured = true; return true; }
        if (!onTocataTab(gen)) return false;
        // 폴더가 없어서 멈춘 경우는 재시도해도 같으니 바로 끝낸다.
        if (/음악 폴더를 먼저/.test(el('tocata-status').textContent || '')) break;
      }
      ensured = false;
      setReady(false);
      return false;
  };
  el('tocata-start').onclick = () => startOnce(true); // 폴더/비밀번호 바꿔 다시 시작하는 경우
  el('tocata-stop').onclick = () => {
    tocataGen++; ensured = false; setReady(false);
    return enqueue(async () => { try { await inv('tocata_stop'); } catch (e) {} status(); });
  };
  el('tocata-connect').onclick = () => {
    // v0.21.0: 연결 확인도 시작/종료와 같은 줄에 세운다. 줄 밖에서 돌면
    // 종료 중인 서버에 붙었다가 거부되거나, 새 서버를 옛 작업이 건드렸다.
    const gen = tocataGen;
    return enqueue(async () => {
      if (!onTocataTab(gen)) return;
      const s = await status();
      if (!onTocataTab(gen)) return;
      if (!s || !s.running || !s.passwordKnown) { ensured = false; setReady(false); }
      else if (await connectAndLoad(s, gen)) { ensured = true; return; }
      if (!onTocataTab(gen)) return;
      ensured = false; setReady(false);
      // 떠 있는 줄 알았는데 거부되면 새로 켠다 (같은 줄 안에서 이어서)
      if (starting) return;
      starting = true;
      try { if (await startWithRetries(gen)) ensured = true; }
      finally { starting = false; }
    });
  };
  if (el('tocata-folder-pick')) el('tocata-folder-pick').onclick = async () => {
    try {
      const picked = await inv('pick_folder');
      if (picked) {
        if (isHomeRoot(picked)) el('tocata-status').textContent = '홈 전체는 너무 커요. 음악이 들어 있는 폴더만 골라주세요.';
        el('tocata-folder').value = picked;
        try { localStorage.setItem('buffloplayer-tocata-folder', picked); } catch (e) {}
      }
    } catch (e) { el('tocata-status').textContent = e + ' 경로를 직접 적어주세요.'; }
  };
  // BuffloMusic: 내부서버는 Sonic 내부 탭을 열 때만 시작한다.
  // 마지막 탭이 DLNA/MP3/LMS/외부서버면 앱 시작 때 내부서버를 켜지 않는다.
  // v0.2.0: 다른 탭으로 옮기면 내부서버를 끈다 (한 번에 하나만 연결).
  // 다시 Sonic 내부 탭으로 돌아오면 ensured가 풀려 있어 다시 시작·접속한다.
  window.__bpTocataDisconnect = () => {
    tocataGen++; // 진행 중이던 시작/연결 작업의 늦은 결과를 전부 무효로 한다
    ensured = false;
    setReady(false);
    const banner = document.getElementById('bp-error-banner'); if (banner) banner.remove();
    // v0.18.0: 종료도 같은 줄에 세운다. 다음 시작은 이 종료가 끝난 뒤에만
    // 돌아서, 늦은 종료가 새로 켠 서버를 죽이는 일이 없다.
    return enqueue(async () => { try { await inv('tocata_stop'); } catch (e) {} });
  };
  window.__bpTocataEnsure = () => {
    // v0.21.0: ensured만 보고 돌아가지 않는다. 내부→외부→내부 이동 중
    // 실패로 ensured가 남은 채면 다시 안 켜져 연결 거부만 반복됐다.
    if (ensured && (window.__bpTocataReadyFlag || starting)) { status(); return; }
    ensured = true;
    const gen = tocataGen;
    (async () => {
    for (let i = 0; i < 40 && !window.__stateRestored; i++)
      await new Promise(r => setTimeout(r, 250));
    if (!onTocataTab(gen)) { if (gen === tocataGen) ensured = false; return; }
    const s = await status();
    if (!onTocataTab(gen)) { if (gen === tocataGen) ensured = false; return; }
    if (s) fillConnect(s);
    if (!el('tocata-folder').value.trim()) {
      let saved = '';
      try { saved = localStorage.getItem('buffloplayer-tocata-folder') || ''; } catch (e) {}
      const fromState = (typeof state !== 'undefined' && state.folder) || '';
      el('tocata-folder').value = saved || (isHomeRoot(fromState) ? '' : fromState);
    }
    const folder = el('tocata-folder').value.trim();
    if (folder && !isHomeRoot(folder)) { setTimeout(() => startOnce(false), 300); return; }
    ensured = false; // 폴더를 고른 뒤 탭을 다시 누르면 다시 시도하게
    el('tocata-status').textContent = '내부서버 음악 폴더를 먼저 고르세요. 고르고 저장하면 다음부터 Sonic 탭을 열 때 자동으로 실행·접속해요.';
    // 900ms 사이에 DLNA 탭으로 옮겼거나 이미 설정창(DLNA 탭 등)이 열려 있으면
    // 내부서버 설정창으로 바꾸지 않는다.
    if (window.openSettingsPopup) setTimeout(() => {
      const box = el('settings-box');
      if (onTocataTab(gen) && box && box.hidden) window.openSettingsPopup('tocata');
    }, 900);
    })();
  };
  // 마지막 탭이 Sonic 내부였을 때만 시작하자마자 깨운다.
  let lastTab = '';
  try { lastTab = localStorage.getItem('bufflomusic-last-server') || ''; } catch (e) {}
  if (!lastTab || lastTab === 'tocata') window.__bpTocataEnsure();
})();
