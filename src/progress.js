"use strict";
/* OMA common progress / status card (pastel caramel).
   start(title, current) -> {update(done,total,current), progress(...),
   indeterminate(current,meta), done(msg), fail(msg), addCancel(), close()}
   No fake percent: total<=0 shows an indeterminate bar.
   Done cards auto-close after 6s; failed cards stay until closed. */
(function () {
  if (window.OMAProgress) return;
  function stack() {
    let el = document.getElementById("omaProgressStack");
    if (!el) {
      el = document.createElement("div");
      el.id = "omaProgressStack";
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    while (el.children.length >= 5) el.firstChild.remove();
    return el;
  }
  function start(title, current) {
    const el = document.createElement("div");
    el.className = "omaProgress";
    el.setAttribute("role", "status");
    el.innerHTML =
      '<div class="omaProgressHead"><span class="omaProgressIcon">●</span>' +
      '<span class="omaProgressTitle"></span>' +
      '<button type="button" class="omaProgressClose" title="Close / 닫기">✕</button></div>' +
      '<div class="omaProgressCurrent"></div>' +
      '<div class="omaProgressBar indeterminate"><i></i></div>' +
      '<div class="omaProgressMeta">Working… / 처리 중…</div>' +
      '<button type="button" class="omaProgressCancel" hidden>Cancel / 취소</button>';
    el.querySelector(".omaProgressTitle").textContent = title || "Working… / 처리 중…";
    const curEl = el.querySelector(".omaProgressCurrent");
    const barEl = el.querySelector(".omaProgressBar");
    const fillEl = barEl.querySelector("i");
    const metaEl = el.querySelector(".omaProgressMeta");
    const iconEl = el.querySelector(".omaProgressIcon");
    const cancelEl = el.querySelector(".omaProgressCancel");
    if (current) curEl.textContent = current;
    let timer = null;
    const api = {
      el, onCancel: null,
      update(done, total, currentText) {
        if (currentText != null) curEl.textContent = currentText;
        const d = Number(done) || 0, tot = Number(total) || 0;
        if (tot > 0) {
          const pct = Math.max(0, Math.min(100, Math.round(d / tot * 100)));
          barEl.classList.remove("indeterminate");
          fillEl.style.width = pct + "%";
          metaEl.textContent = d + " / " + tot + " · " + pct + "%";
        } else {
          barEl.classList.add("indeterminate");
          fillEl.style.width = "";
          metaEl.textContent = (d > 0 ? d + " · " : "") + "Working… / 처리 중…";
        }
        return api;
      },
      indeterminate(currentText, metaText) {
        if (currentText != null) curEl.textContent = currentText;
        barEl.classList.add("indeterminate");
        fillEl.style.width = "";
        metaEl.textContent = metaText || "Working… / 처리 중…";
        return api;
      },
      done(msg) {
        el.classList.remove("fail"); el.classList.add("done");
        iconEl.textContent = "✓";
        barEl.classList.remove("indeterminate");
        fillEl.style.width = "100%";
        if (msg) curEl.textContent = msg;
        metaEl.textContent = "Done · 완료";
        api.removeCancel();
        clearTimeout(timer);
        timer = setTimeout(() => el.remove(), 6000);
        return api;
      },
      fail(msg) {
        el.classList.remove("done"); el.classList.add("fail");
        iconEl.textContent = "!";
        barEl.classList.remove("indeterminate");
        fillEl.style.width = "100%";
        if (msg) curEl.textContent = msg;
        metaEl.textContent = "Failed · 실패";
        api.removeCancel();
        clearTimeout(timer);
        return api;
      },
      info(msg) {
        el.classList.add("done");
        iconEl.textContent = "✓";
        barEl.classList.remove("indeterminate");
        fillEl.style.width = "100%";
        if (msg) curEl.textContent = msg;
        metaEl.textContent = "Done · 완료";
        clearTimeout(timer);
        timer = setTimeout(() => el.remove(), 5000);
        return api;
      },
      addCancel(labelOrFn, maybeFn) {
        let label = "Cancel / 취소";
        if (typeof labelOrFn === "function") api.onCancel = labelOrFn;
        else if (labelOrFn) label = labelOrFn;
        if (typeof maybeFn === "function") api.onCancel = maybeFn;
        cancelEl.textContent = label;
        cancelEl.hidden = false;
        cancelEl.disabled = false;
        cancelEl.onclick = () => {
          cancelEl.disabled = true;
          if (api.onCancel) api.onCancel();
        };
        return cancelEl;
      },
      removeCancel() { cancelEl.hidden = true; },
      close() { clearTimeout(timer); el.remove(); },
    };
    api.progress = api.update;
    el.querySelector(".omaProgressClose").onclick = () => api.close();
    stack().appendChild(el);
    return api;
  }
  function toast(msg, kind, title) {
    const job = start(title || (kind === "fail" ? "Failed · 실패" : "Done · 완료"));
    if (kind === "fail") job.fail(msg);
    else if (kind === "info") job.info(msg);
    else job.done(msg);
    return job;
  }
  async function wrap(title, fn, opts) {
    opts = opts || {};
    const job = start(title, opts.current);
    try {
      const result = typeof fn === "function" ? await fn(job) : await fn;
      job.done(typeof opts.done === "function" ? opts.done(result) : opts.done);
      return result;
    } catch (e) {
      job.fail(typeof opts.fail === "function" ? opts.fail(e) : String(e));
      throw e;
    }
  }
  window.OMAProgress = { start, toast, wrap };
})();
