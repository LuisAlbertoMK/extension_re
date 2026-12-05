// content/qa.js — diagnostic recorder for real (online) clients.
// Read-only: it never intercepts network traffic, never reads cookies, and never uploads
// anything. It keeps a bounded timeline of what the extension saw and did plus periodic
// module snapshots, and exports one JSON report the user can attach to a bug. It is OFF
// by default; the popup starts it, so a normal session is never recorded.
(() => {
  'use strict';
  if (window.__SRQA) return;

  const MAX_EVENTS = 800;
  const SAMPLE_MS = 5000;
  const isTop = (() => { try { return window.top === window; } catch { return false; } })();

  let on = false, seq = 0, t0 = 0, dropped = 0, timer = null;
  const events = [];
  const counts = {};

  // Query strings and fragments can carry a session token; keep origin + path only.
  function safeUrl(u) {
    try { const x = new URL(u); return x.origin + x.pathname; }
    catch { return String(u || '').split(/[?#]/)[0]; }
  }

  function clip(v, n = 400) {
    let s;
    try { s = typeof v === 'string' ? v : JSON.stringify(v); } catch { s = String(v); }
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function push(kind, data) {
    if (!on) { dropped++; return false; }
    counts[kind] = (counts[kind] || 0) + 1;
    let d = data === undefined ? null : data, json = null;
    try { json = JSON.stringify(d); } catch { /* circular: keep the reference, capped below */ }
    if (json && json.length > 2000) d = { truncated: true, preview: json.slice(0, 500) };
    events.push({ t: Date.now() - t0, seq: seq++, kind, data: d });
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    return true;
  }

  // Reads only what the modules already expose (their registered debug/status). No
  // clicks, no captures, no messages: a snapshot must never change game state.
  function modulesSnapshot() {
    const tk = window.__SRToolkit, out = {};
    const list = (tk && tk.modules) || [];
    for (const m of list) {
      if (!m || !m.id) continue;
      try { out[m.id] = m.debug ? m.debug() : (m.getStatus ? m.getStatus() : null); }
      catch (e) { out[m.id] = { error: clip(e && e.message || e) }; }
    }
    return out;
  }

  function sample() {
    return {
      mods: modulesSnapshot(),
      capture: (window.__SRToolkit && window.__SRToolkit.captureStats)
        ? { ...window.__SRToolkit.captureStats } : null,
      viewport: typeof innerWidth !== 'undefined' ? [innerWidth, innerHeight, window.devicePixelRatio || 1] : null,
      hidden: document.hidden === true,
    };
  }

  function tick() { if (on) push('sample', sample()); }

  function status() {
    return {
      on, events: events.length, dropped, startedAt: t0 || null,
      elapsedMs: t0 ? Date.now() - t0 : 0, counts: { ...counts },
    };
  }

  function clear() {
    events.length = 0;
    for (const k of Object.keys(counts)) delete counts[k];
    dropped = 0; seq = 0;
    return status();
  }

  function enable() {
    if (on) return status();
    on = true; t0 = Date.now(); seq = 0; dropped = 0;
    clear();
    on = true;
    push('start', sample());
    timer = setInterval(tick, SAMPLE_MS);
    return status();
  }

  function disable() {
    if (!on) return status();
    push('stop', null);
    on = false;
    if (timer) { clearInterval(timer); timer = null; }
    return status();
  }

  function recordError(e) {
    const msg = e && (e.message || (e.reason && (e.reason.message || e.reason)) || e);
    push('error', {
      message: clip(msg, 400),
      source: e && e.filename ? safeUrl(e.filename) : null,
      line: (e && e.lineno) || null,
    });
  }

  function version() { try { return chrome.runtime.getManifest().version; } catch { return null; } }

  async function report() {
    let darts = null;
    try { darts = (window.__SRDarts && window.__SRDarts.info) ? await window.__SRDarts.info() : null; }
    catch (e) { darts = { error: clip(e && e.message || e) }; }
    return {
      format: 'sr-qa/v1',
      at: new Date().toISOString(),
      version: version(),
      url: typeof location !== 'undefined' ? safeUrl(location.href) : '',
      viewport: typeof innerWidth !== 'undefined' ? [innerWidth, innerHeight, window.devicePixelRatio || 1] : null,
      ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      status: status(),
      darts,
      events: events.slice(),
    };
  }

  function download(obj) {
    const text = JSON.stringify(obj, null, 2);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sr-qa-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function exportReport() { const r = await report(); download(r); return r; }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('error', recordError);
    window.addEventListener('unhandledrejection', recordError);
  }

  if (isTop && chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((m, s, send) => {
      switch (m && m.type) {
        case 'QA_STATUS': send(status()); break;
        case 'QA_TOGGLE': on ? disable() : enable(); send(status()); break;
        case 'QA_ENABLE': enable(); send(status()); break;
        case 'QA_DISABLE': disable(); send(status()); break;
        case 'QA_CLEAR': clear(); send(status()); break;
        case 'QA_EXPORT':
          exportReport()
            .then((r) => send({ ok: true, events: r.events.length }))
            .catch((e) => send({ ok: false, error: clip(e && e.message || e) }));
          return true;
      }
    });
  }

  window.__SRToolkit?.register({
    id: 'qa',
    label: 'QA',
    getStatus() { return { running: on, text: on ? `rec · ${events.length} ev` : 'off' }; },
    debug() { return status(); },
  });

  window.__SRQA = { push, enable, disable, status, clear, sample, report, export: exportReport, recordError };
})();
