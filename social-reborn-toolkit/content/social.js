// social.js: dialog guard + "help everyone" helper.
//  * Guard: every ~10 s looks for a blocking dialog with an "Aceptar" button (level up,
//    rewards) and accepts it. The other modules are paused while it does.
//  * Help: every few minutes opens the bottom panel with the little arrow, and only if
//    the Social icon carries a red counter opens it, presses "Ayudar a todos" when it is
//    enabled, closes the dialog and puts the panel back as it found it.
// While either runs, every capture and cursor call from the other modules waits
// (window.__SRToolkit.pause / resume) and continues afterwards.
(() => {
  'use strict';
  if (window.__srSocialLoaded) return;
  window.__srSocialLoaded = true;

  const CFG = {
    guardMinMs: 8000, guardMaxMs: 13000,
    helpMinMs: 10 * 60 * 1000, helpMaxMs: 10 * 60 * 1000,
    firstHelpMinMs: 20000, firstHelpMaxMs: 45000,
    retryMinMs: 40000, retryMaxMs: 70000,
    settleMs: 1500,          // time for in-flight actions of the other modules to reach the gate
    captureMinMs: 650,       // Chrome allows ~2 captures per second
  };

  const rand = (a, b) => a + Math.random() * (b - a);
  const gap = (a, b) => (window.__SRToolkit?.humanGap ? window.__SRToolkit.humanGap(a, b) : rand(a, b));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const hasCanvas = () => !!document.querySelector('canvas');

  let running = false, busy = false, status = 'idle', lastError = null;
  let guardTimer = null, helpTimer = null, nextHelpAt = 0;
  const stats = { accepted: 0, checks: 0, helped: 0, noRequests: 0 };

  function loadImg(url) {
    return new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('screenshot decode failed'));
      i.src = url;
    });
  }

  let canvas = null, ctx = null, lastShotAt = 0;
  async function shot() {
    const hud = window.__SRToolkit;
    if (!hud || !hud.raw) throw new Error('toolkit not loaded');
    const wait = lastShotAt + CFG.captureMinMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastShotAt = Date.now();
    const r = await hud.raw.captureClean({ format: 'png', bypassPause: true });
    if (!r || r.error) throw new Error((r && r.error) || 'capture returned nothing');
    const img = await loadImg(r.dataUrl);
    if (!canvas) { canvas = document.createElement('canvas'); ctx = canvas.getContext('2d', { willReadFrequently: true }); }
    canvas.width = img.width; canvas.height = img.height;
    ctx.drawImage(img, 0, 0);
    const W = img.width, H = img.height;
    return { d: ctx.getImageData(0, 0, W, H).data, W, H, s: W / innerWidth };
  }

  // Screenshot pixel -> page pixel, with a little jitter, through the raw (ungated) cursor.
  async function clickAt(p, s, jitter = 3) {
    const input = window.__SRToolkit?.raw?.input;
    if (!input) return false;
    const x = Math.round(p.x / s.s + rand(-jitter, jitter));
    const y = Math.round(p.y / s.s + rand(-jitter, jitter));
    const from = input.position || { x: innerWidth / 2, y: innerHeight / 2 };
    const dist = Math.hypot(x - from.x, y - from.y);
    await input.moveTo(x, y, Math.min(600, Math.max(150, Math.round(dist * (0.35 + Math.random() * 0.3)))));
    await sleep(gap(90, 260));
    return input.click(x, y);
  }

  // Everything that moves the cursor runs paused: the collectors wait at their next
  // capture or click and carry on when it is over.
  async function exclusive(fn, urgent = false) {
    if (busy) return false;
    busy = true;
    const hud = window.__SRToolkit;
    // Never pause a collector between clicking a bubble and choosing its time: wait for
    // that window to close (the resources module flags it), up to 30 s.
    for (let i = 0; i < 100 && Date.now() < (window.__srCriticalUntil || 0); i++) await sleep(300);
    // The help check is not urgent: it waits for the long gap between resource rounds
    // (a cycle takes about a minute, the gap 5+ min) so it never competes with the
    // dialogs of the resources module. Only the level-up guard may cut in (urgent).
    if (!urgent) {
      for (let i = 0; i < 400 && window.__srResActive; i++) await sleep(500);
      if (window.__srResActive) { busy = false; return false; }
    }
    hud?.pause();
    try {
      await sleep(CFG.settleMs);
      return await fn();
    } finally {
      hud?.resume();
      busy = false;
    }
  }

  // --------------------------------------------------------------- guard
  async function acceptDialog() {
    const D = window.__SRDetect;
    for (let i = 0; i < 4 && running; i++) {
      const s = await shot();
      const b = D.findAceptar(s.d, s.W, s.H);
      if (!b) return i > 0;
      await clickAt(b, s, 4);
      stats.accepted += i === 0 ? 1 : 0;
      await sleep(gap(1000, 1500));
    }
    return true;
  }

  async function guardTick() {
    if (busy) return;
    const D = window.__SRDetect;
    const s = await shot();
    if (!D.findAceptar(s.d, s.W, s.H)) return;
    status = 'accepting dialog';
    await exclusive(acceptDialog, true);
    status = 'running';
  }

  // ---------------------------------------------------------------- help
  async function closePanel() {
    const D = window.__SRDetect;
    const s = await shot();
    const a = D.findArrow(s.d, s.W, s.H);
    if (a && a.state === 'open') { await clickAt(a, s, 2); await sleep(gap(500, 900)); }
  }

  async function helpFlow() {
    const D = window.__SRDetect;
    stats.checks++;
    let s = await shot();

    // some other dialog is open (a gather-time dialog of the collectors, say): not now
    if (D.hasModal(s.d, s.W, s.H)) {
      if (D.findAceptar(s.d, s.W, s.H)) { await acceptDialog(); s = await shot(); }
      if (D.hasModal(s.d, s.W, s.H)) { status = 'dialog open, retrying soon'; return false; }
    }

    const arrow = D.findArrow(s.d, s.W, s.H);
    if (!arrow) { status = 'panel arrow not found'; return false; }
    let opened = false;
    if (arrow.state === 'closed') {
      await clickAt(arrow, s, 2);
      opened = true;
      await sleep(gap(900, 1400));
      s = await shot();
    }

    const soc = D.findSocial(s.d, s.W, s.H);
    if (!soc) { status = 'social icon not found'; if (opened) await closePanel(); return false; }
    if (!soc.badge) {
      stats.noRequests++;
      status = 'no help requests';
      if (opened) await closePanel();
      return true;
    }

    await clickAt(soc, s, 4);
    let dlg = null;
    for (let i = 0; i < 6; i++) {
      await sleep(550);
      s = await shot();
      if (D.hasModal(s.d, s.W, s.H) && D.findCloseX(s.d, s.W, s.H)) { dlg = s; break; }
    }
    if (!dlg) { status = 'social dialog did not open'; if (opened) await closePanel(); return false; }

    const btn = D.findHelpAll(s.d, s.W, s.H);
    if (btn) {
      await clickAt(btn, s, 5);
      stats.helped++;
      status = 'helped everyone';
      await sleep(gap(1100, 1700));
      s = await shot();
    } else {
      status = 'nothing to help with';
    }

    // close the dialog with its red X; a reward animation may take a moment to settle
    for (let i = 0; i < 3; i++) {
      const x = D.findCloseX(s.d, s.W, s.H);
      if (!x) break;
      await clickAt(x, s, 3);
      await sleep(gap(700, 1100));
      s = await shot();
      if (!D.hasModal(s.d, s.W, s.H)) break;
    }
    if (opened) await closePanel();
    return true;
  }

  // ------------------------------------------------------------ scheduling
  function scheduleGuard(ms) {
    clearTimeout(guardTimer);
    guardTimer = setTimeout(async () => {
      if (!running) return;
      try { await guardTick(); lastError = null; } catch (e) { lastError = String((e && e.message) || e); }
      if (running) scheduleGuard(gap(CFG.guardMinMs, CFG.guardMaxMs));
    }, ms);
  }

  function scheduleHelp(ms) {
    clearTimeout(helpTimer);
    nextHelpAt = Date.now() + ms;
    helpTimer = setTimeout(async () => {
      if (!running) return;
      let ok = false;
      try {
        ok = await exclusive(helpFlow);
        lastError = null;
      } catch (e) { lastError = String((e && e.message) || e); }
      if (running) scheduleHelp(ok ? gap(CFG.helpMinMs, CFG.helpMaxMs) : gap(CFG.retryMinMs, CFG.retryMaxMs));
    }, ms);
  }

  function start() {
    if (running) return;
    if (!window.__SRDetect || !window.__SRToolkit?.raw) { lastError = 'toolkit not loaded'; return; }
    running = true; status = 'running'; lastError = null;
    window.__SRToolkit?.show(true);
    scheduleGuard(rand(3000, 6000));
    scheduleHelp(rand(CFG.firstHelpMinMs, CFG.firstHelpMaxMs));
  }

  function stop(msg) {
    running = false;
    clearTimeout(guardTimer); clearTimeout(helpTimer);
    status = msg || 'idle';
  }

  chrome.runtime.onMessage.addListener((m, sender, send) => {
    if (!hasCanvas()) return;
    switch (m.type) {
      case 'SOC_STATUS':
        send({ running, status, error: lastError, stats: { ...stats }, nextHelpAt });
        break;
      case 'SOC_TOGGLE':
        running ? stop() : start();
        send({ running });
        break;
      case 'STOP_ALL':
        stop('stopped (hotkey)');
        break;
    }
  });

  window.__SRToolkit?.register({
    id: 'soc',
    label: 'Social',
    getStatus() {
      const base = `${stats.accepted} accepted · ${stats.helped} helped`;
      return { running, text: status === 'idle' || status === 'running' ? base : `${base} · ${status}` };
    },
    toggle() { running ? stop() : start(); },
  });

  // Autostart only if the user ticked it: 3-7 min after the game appears.
  chrome.storage.local.get(['socAutoStart'], ({ socAutoStart }) => {
    if (!socAutoStart) return;
    let tries = 0;
    const arm = () => {
      if (hasCanvas()) {
        const wait = () => { if (running) return; if (window.__srOwner || !window.__srTurn?.('soc')) setTimeout(wait, 5000); else start(); };
        setTimeout(wait, 3 * 60000 + Math.random() * 4 * 60000);
      } else if (++tries < 60) setTimeout(arm, 500);
    };
    arm();
  });
})();
