// BuffloMusic v0.13.0 — 네이티브 재생 (WebKit/GStreamer 우회)
//
// 예전에는 HTML5 <audio> 하나뿐이라 WebKitGTK가 GStreamer 플러그인을
// 못 찾으면 Sonic 곡이 NotSupportedError(코드 4)로 안 나왔다.
// 이제 소리는 Rust 쪽 네이티브 플레이어(mpv → ffplay)로 내고,
// <audio>는 네이티브 플레이어가 없을 때만 쓰는 폴백이다.
// 위치·길이·곡 끝은 0.5초마다 native_player_status로 받아 화면에 반영한다.
(function () {
  const invoke = () => window.__TAURI__.core.invoke;
  const el = id => document.getElementById(id);
  const fmt = s => (!isFinite(s) || s < 0) ? '0:00'
    : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  const BP = {
    backend: '',          // 'mpv' | 'ffplay' | '' (없으면 HTML5 폴백)
    backendChecked: false,
    active: false,        // 네이티브로 재생 중(일시정지 포함)
    paused: false,
    src: '',
    position: 0,
    duration: 0,
    volume: 80,
    pollTimer: null,
    volTimer: null,
    generation: 0,        // 곡 전환 경합 방지
  };
  window.BPPlayer = BP;

  function logLine(kind, msg) {
    if (window.__bpLog) window.__bpLog(kind, msg);
  }
  function setPlayIcon() {
    const ic = el('play-ic') || el('play');
    if (ic) ic.textContent = (BP.active && !BP.paused) ? '⏸' : '▶';
  }
  function paintTime() {
    const seek = el('seek'), tc = el('time-cur'), td = el('time-dur');
    if (seek && BP.duration > 0 && document.activeElement !== seek)
      seek.value = Math.min(1000, BP.position / BP.duration * 1000);
    if (tc) tc.textContent = fmt(BP.position);
    if (td) td.textContent = fmt(BP.duration);
  }

  async function ensureBackend() {
    if (BP.backendChecked) return BP.backend;
    BP.backendChecked = true;
    try {
      const r = JSON.parse(await invoke()('native_player_backend'));
      BP.backend = r.backend || '';
      logLine('정보', BP.backend
        ? '네이티브 재생 엔진: ' + BP.backend + ' (GStreamer 안 씀)'
        : '네이티브 플레이어(mpv/ffplay) 없음 — HTML5 audio(GStreamer)로 재생해요. mpv 설치를 권해요.');
    } catch (e) {
      BP.backend = '';
    }
    return BP.backend;
  }
  BP.ensureBackend = ensureBackend;

  function stopPolling() {
    if (BP.pollTimer) { clearInterval(BP.pollTimer); BP.pollTimer = null; }
  }
  function startPolling(gen) {
    stopPolling();
    BP.pollTimer = setInterval(async () => {
      if (gen !== BP.generation || !BP.active) { stopPolling(); return; }
      let st;
      try { st = JSON.parse(await invoke()('native_player_status')); }
      catch (e) { return; }
      if (gen !== BP.generation) return;
      if (st.ended) {
        BP.active = false; BP.paused = false; stopPolling(); setPlayIcon();
        if (st.error) {
          logLine('오류', st.error);
          const ns = el('now-sub');
          if (ns) ns.textContent = '재생 실패: ' + st.error;
        }
        // 곡 끝: 기존 onended 로직(반복/다음 곡)을 그대로 탄다.
        if (window.__bpOnTrackEnded) window.__bpOnTrackEnded();
        return;
      }
      if (st.playing) {
        BP.paused = !!st.paused;
        if (st.position >= 0) BP.position = st.position;
        if (st.duration > 0) BP.duration = st.duration;
        paintTime();
      }
    }, 500);
  }

  // source: http(s) 주소 또는 로컬 파일 경로. durationHint: 초(모르면 0)
  // 네이티브가 없거나 시작에 실패하면 HTML5 audio로 폴백하고,
  // 폴백까지 실패하면 오류를 던진다.
  BP.play = async function (source, durationHint, fallbackSource) {
    const gen = ++BP.generation;
    const audio = el('audio');
    BP.src = source;
    BP.position = 0;
    BP.duration = durationHint || 0;
    BP.volume = +(el('vol') ? el('vol').value : 80);
    await ensureBackend();
    if (BP.backend) {
      try {
        // HTML5 쪽이 같이 소리 내지 않게 멈춘다.
        if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
        const r = JSON.parse(await invoke()('native_play', {
          source, duration: BP.duration, volume: BP.volume, startSecs: 0,
        }));
        if (gen !== BP.generation) return;
        BP.active = true; BP.paused = false;
        if (r.duration > 0) BP.duration = r.duration;
        setPlayIcon(); paintTime(); startPolling(gen);
        document.dispatchEvent(new CustomEvent('bp-playing'));
        return;
      } catch (e) {
        logLine('오류', '네이티브 재생 실패, HTML5로 폴백: ' + e);
        BP.active = false;
        // 다음 곡부터는 폴백이 빠르도록 백엔드를 비우지 않는다.
        // (일시 오류일 수 있어 곡마다 다시 시도한다.)
      }
    }
    if (!audio) throw new Error('재생할 수 없어요 (mpv/ffplay 없음)');
    audio.src = fallbackSource || source;
    await audio.play();
    BP.active = false; BP.paused = false;
    setPlayIcon();
    document.dispatchEvent(new CustomEvent('bp-playing'));
  };

  BP.pause = async function () {
    if (BP.active) {
      BP.paused = true; setPlayIcon();
      try { await invoke()('native_pause', { on: true }); } catch (e) {}
    } else {
      const audio = el('audio'); if (audio) audio.pause();
    }
  };
  BP.resume = async function () {
    if (BP.active) {
      BP.paused = false; setPlayIcon();
      try { await invoke()('native_pause', { on: false }); } catch (e) {}
    } else {
      const audio = el('audio'); if (audio) await audio.play();
    }
  };
  BP.toggle = async function () {
    if (BP.active) return BP.paused ? BP.resume() : BP.pause();
    const audio = el('audio');
    if (audio && audio.src) return audio.paused ? BP.resume() : BP.pause();
    return null; // 재생할 곡이 없음 — 호출 쪽이 첫 곡을 튼다
  };
  BP.stop = async function () {
    BP.generation++;
    BP.active = false; BP.paused = false; BP.position = 0;
    stopPolling(); setPlayIcon(); paintTime();
    const audio = el('audio');
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    try { await invoke()('native_stop'); } catch (e) {}
  };
  BP.seekRatio = async function (ratio) {
    if (BP.active && BP.duration > 0) {
      const secs = ratio * BP.duration;
      BP.position = secs; paintTime();
      try { await invoke()('native_seek', { secs }); } catch (e) { logLine('오류', '탐색 실패: ' + e); }
    } else {
      const audio = el('audio');
      if (audio && audio.duration) audio.currentTime = ratio * audio.duration;
    }
  };
  BP.setVolume = function (v) {
    BP.volume = v;
    const audio = el('audio');
    if (audio) audio.volume = v / 100;
    if (!BP.active) return;
    // ffplay는 볼륨 변경 시 재시작이라 슬라이더를 놓을 때까지 모아 보낸다.
    clearTimeout(BP.volTimer);
    BP.volTimer = setTimeout(() => {
      invoke()('native_volume', { volume: Math.round(v) }).catch(() => {});
    }, BP.backend === 'mpv' ? 60 : 450);
  };
  BP.isPlaying = function () {
    if (BP.active) return !BP.paused;
    const audio = el('audio');
    return !!(audio && audio.src && !audio.paused);
  };
  BP.hasSource = function () {
    if (BP.active || BP.src) return true;
    const audio = el('audio');
    return !!(audio && audio.src);
  };

  // 시작할 때 백엔드를 한 번 확인해 로그에 남긴다.
  if (window.__TAURI__) ensureBackend();
})();
