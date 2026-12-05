// popup.js — minimal control surface for the modules of this branch.
const $ = (id) => document.getElementById(id);
// Channel label: `main` ships wood + meat; `pruebas` also carries resources.
const CHANNEL = 'pruebas';
$('ver').textContent = `v${chrome.runtime.getManifest().version} (${CHANNEL})`;

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function send(msg) {
  const tab = await activeTab();
  if (!tab) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    return null;
  }
}

// Remaining time as min:ss, the same shape the HUD rows use.
function fmtLeft(ms) {
  if (!ms || ms <= 0) return '';
  const t = Math.round(ms / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

// The four gather-time buttons, in the order the dialog shows them.
const GATHER = ['5 min', '1 h', '4 h', '8 h'];

function paint(prefix, res, runningLabel, idleLabel, statsText) {
  const dot = $(prefix + 'Dot');
  const btn = $(prefix + 'Toggle');
  const stats = $(prefix + 'Stats');
  const left = $(prefix + 'Left');
  const cal = $(prefix + 'Cal');

  if (!res) {
    dot.className = 'dot';
    btn.textContent = idleLabel;
    btn.className = 'toggle';
    stats.textContent = 'no connection';
    if (left) left.textContent = '';
    return false;
  }

  dot.className = 'dot ' + (res.running ? ' on' : '');
  btn.textContent = res.running ? runningLabel : idleLabel;
  btn.className = 'toggle' + (res.running ? ' on' : '');
  stats.textContent = statsText(res);
  // The count found by the last calibration stays on the button: it is the number the
  // user needs to compare against what is actually on screen.
  if (cal) cal.textContent = res.cal == null ? '🎯 calibrate' : `🎯 ${res.cal}`;
  if (left) left.textContent = res.running ? fmtLeft(res.leftMs) : '';
  return true;
}

let meatCalibration = null;
let meatNote = null; // transient calibration result or failure reason
// Transient calibration results / failure reasons, per module.
const notes = {};
// A longer-lived note in the footer (the "Calibrate all" summary), so the 1 s repaint
// does not wipe it before it can be read.
let footNote = null;
const noted = (k) => (notes[k] && Date.now() < notes[k].until ? notes[k].text : null);
// Chrome allows ~2 captures/second; a high count here means the loops are polling too fast.
const capErr = (r) => (r && r.captureErrors ? ` · ${r.captureErrors} capture errors` : '');
function calNote(k, r, unit) {
  if (!r) notes[k] = { text: 'no answer from the tab (reload the game page)', until: Date.now() + 8000 };
  else if (r.error) notes[k] = { text: String(r.error).replace(/^Error:\s*/, ''), until: Date.now() + 12000 };
  else notes[k] = { text: `calibrated: ${r.n} ${unit}`, until: Date.now() + 6500 };
}
// Until the user touches the select, every refresh copies the module's value into it.
let resOptionTouched = false;
let meatModeFilled = false;

async function refresh() {
  const [meat, wood, res, soc, qa] = await Promise.all([
    send({ type: 'MEAT_STATUS' }),
    send({ type: 'WOOD_STATUS' }),
    send({ type: 'RES_STATUS' }),
    send({ type: 'SOC_STATUS' }),
    send({ type: 'QA_STATUS' })
  ]);

  const meatOk = paint('meat', meat, 'Stop', 'Start', (r) => {
    if (meatNote && Date.now() < meatNote.until) return meatNote.text;
    if (meatCalibration !== null) return `calibrated: ${meatCalibration} icon(s)`;
    if (r.error) return String(r.error);
    const base = `${r.stats.collected} clicks · ${r.stats.cycles} cycles${capErr(r)}`;
    if (r.running && r.nextCollectionTime) {
      const secs = Math.max(0, Math.ceil((r.nextCollectionTime - Date.now()) / 1000));
      return `${base} · next ${secs}s`;
    }
    if (r.running && r.isTabVisible === false) return `${base} · hidden tab`;
    return base;
  });

  const woodOk = paint('wood', wood, 'Stop', 'Start', (r) => {
    const n = noted('wood');
    if (n) return n;
    if (r.error) return String(r.error);
    return `${r.stats.clicked} marks · ${r.stats.found} seen${capErr(r)}`;
  });

  const resOk = paint('res', res, 'Stop', 'Start', (r) => {
    const n = noted('res');
    if (n) return n;
    if (r.error) return String(r.error);
    const s = r.stats;
    const round = r.batch ? ` · ${r.round}/${r.batch}` : '';
    // The duration that will actually be assigned, next to the counter: the popup showing
    // one value while the dialog gets another is what this makes visible.
    const time = r.cfg && GATHER[r.cfg.option] ? ` · ${GATHER[r.cfg.option]}` : '';
    if (r.nextRoundAt && r.nextRoundAt > Date.now()) {
      const min = Math.max(1, Math.ceil((r.nextRoundAt - Date.now()) / 60000));
      return `${s.chosen} timed${round}${time} · next round in ${min}m${capErr(r)}`;
    }
    // Taxonomy: crops (cultivos) only collect; mills (molinos) open the gather-time
    // dialog. Resources is the superset (meat + wood + gold + stone).
    const res = s.meat + s.wood + s.gold + s.stone + (s.dark || 0);
    const crop = s.crop || 0, mill = s.mill || 0;
    return `${res} res · 🌾${crop} crop · ${mill} timed · 🪵${s.wood} 🪙${s.gold} 🪨${s.stone}${round}${time}${capErr(r)}`;
  });

  const socOk = paint('soc', soc, 'Stop', 'Start', (r) => {
    if (r.error) return String(r.error);
    const base = `${r.stats.accepted} accepted · ${r.stats.helped} helped`;
    if (r.running && r.nextHelpAt && r.nextHelpAt > Date.now()) {
      const min = Math.max(1, Math.ceil((r.nextHelpAt - Date.now()) / 60000));
      return `${base} · next check ${min}m`;
    }
    return r.status && r.status !== 'idle' && r.status !== 'running' ? `${base} · ${r.status}` : base;
  });

  if (res && res.dragTest) {
    const d = res.dragTest, el = $('resDragResult');
    if (el && el.textContent !== 'drag…') {
      el.textContent = d.ok === false
        ? String(d.reason || d.error || 'failed')
        : `${d.dialog ? 'dialog' : 'no dialog'} · ${d.vanished || 0} gone · ${d.ms}ms${d.fast ? ' ✓ <10s' : ''}`;
    }
  }

  if (res && res.cfg && res.cfg.option !== undefined && !resOptionTouched) {
    // Follow the module instead of a one-time fill: a select that shows 5 min while the
    // content script still holds 1 h is exactly how the wrong duration gets assigned.
    $('resOption').value = String(res.cfg.option);
  }

  // Never fight the user's typing: the 1 s repaint would reset the field mid-edit.
  if (res && res.cfg && res.cfg.totalMs && document.activeElement !== $('res_hours')) {
    $('res_hours').value = res.cfg.totalMs / 3600000;
  }

  if (meat && !meatModeFilled) {
    $('meatMode').value = meat.cfg.collectMode || 'click';
    meatModeFilled = true;
  }

  if (qa) {
    const dot = $('qaDot'), btn = $('qaToggle');
    dot.className = 'dot' + (qa.on ? ' on' : '');
    btn.textContent = qa.on ? 'Stop' : 'Start';
    btn.classList.toggle('on', !!qa.on);
    $('qaStats').textContent = qa.on
      ? `rec · ${qa.events} ev · ${Math.round((qa.elapsedMs || 0) / 1000)}s`
      : 'off';
  }

  $('foot').textContent = (footNote && Date.now() < footNote.until)
    ? footNote.text
    : (meatOk || woodOk || resOk || socOk
      ? 'Ctrl+Shift+Y toggles the HUD in fullscreen'
      : 'open the game tab and reload the page');
}

$('meatToggle').addEventListener('click', async () => {
  await send({ type: 'MEAT_TOGGLE' });
  refresh();
});

$('woodToggle').addEventListener('click', async () => {
  await send({ type: 'WOOD_TOGGLE' });
  refresh();
});

$('socToggle').addEventListener('click', async () => {
  await send({ type: 'SOC_TOGGLE' });
  refresh();
});

$('resToggle').addEventListener('click', async () => {
  await send({ type: 'RES_TOGGLE' });
  refresh();
});

// QA recorder: off by default, so a normal session never keeps a timeline. The export
// happens inside the game tab (a blob download) and nothing is uploaded anywhere.
$('qaToggle').addEventListener('click', async () => {
  await send({ type: 'QA_TOGGLE' });
  refresh();
});
$('qaExport').addEventListener('click', async () => {
  $('qaStats').textContent = 'exporting…';
  const r = await send({ type: 'QA_EXPORT' });
  if (!r) $('qaStats').textContent = 'no answer (reload the game page)';
  else if (r.ok) $('qaStats').textContent = `exported ${r.events} events`;
  else $('qaStats').textContent = String(r.error || 'export failed');
});

// BETA: one manual drag that starts on a resource, to test the "zZ" fast-assignment
// claim on a real client. It refuses while the collector runs.
$('resDragTest').addEventListener('click', async () => {
  const out = $('resDragResult');
  out.textContent = 'drag…';
  const r = await send({ type: 'RES_DRAG_TEST' });
  if (!r) { out.textContent = 'no answer (reload)'; return; }
  if (!r.ok) { out.textContent = String(r.reason || r.error || 'failed'); return; }
  out.textContent = `${r.dialog ? 'dialog' : 'no dialog'} · ${r.vanished || 0} gone · ${r.ms}ms${r.fast ? ' ✓ <10s' : ''}`;
});

$('meatCal').addEventListener('click', async () => {
  const r = await send({ type: 'MEAT_CALIBRATE' });
  // A silent "nothing happened" is the worst outcome: distinguish "the tab never
  // answered" from "the capture failed" from "the screen has no icons on it".
  if (!r) {
    meatNote = { text: 'no answer from the tab (reload the game page)', until: Date.now() + 8000 };
  } else if (r.error) {
    meatNote = { text: String(r.error).replace(/^Error:\s*/, ''), until: Date.now() + 12000 };
    meatCalibration = null; // never let a stale count outlive the failure message
  } else if (typeof r.n === 'string') {
    meatNote = { text: r.n, until: Date.now() + 12000 };
    meatCalibration = null;
  } else {
    meatNote = null;
    meatCalibration = r.n;
    setTimeout(() => { meatCalibration = null; }, 6500);
  }
  refresh();
});

$('woodCal').addEventListener('click', async () => {
  calNote('wood', await send({ type: 'WOOD_CALIBRATE' }), 'tree(s)');
  refresh();
});

$('resCal').addEventListener('click', async () => {
  calNote('res', await send({ type: 'RES_CALIBRATE' }), 'bubble(s)');
  refresh();
});

// Gather-time choice for the resource bubbles. Without this the module kept its
// default (0 = 5 min) no matter what the popup showed.
$('resOption').addEventListener('change', async (e) => {
  resOptionTouched = true;
  await send({ type: 'RES_CONFIG', config: { option: Number(e.target.value) } });
});

// Session length: 2 h by default, breaks included.
$('res_hours').addEventListener('change', async (e) => {
  const h = Math.max(0.5, Math.min(24, Number(e.target.value) || 2));
  e.target.value = h;
  await send({ type: 'RES_CONFIG', config: { totalMs: Math.round(h * 3600000) } });
});

$('meatApply').addEventListener('click', async () => {
  const cfg = {};
  ['minDelay','maxDelay','dragMinDelay','dragMaxDelay','clickDelayMin','clickDelayMax'].forEach(k => {
    const v = Number($('meat_' + k).value);
    if (Number.isFinite(v) && v >= 0) cfg[k] = v;
  });
  const m = (id) => Number($(id).value) * 60000;
  const sMin = m('meat_sessMin'), sMax = m('meat_sessMax'), rounds = Math.floor(Number($('meat_rounds').value));
  if (sMin > 0) { cfg.sessionMinMs = sMin; cfg.sessionMaxMs = sMax >= sMin ? sMax : sMin; }
  if (rounds >= 1) cfg.rounds = Math.min(rounds, 10);
  const pMin = m('meat_pauseMin'), pMax = m('meat_pauseMax');
  if ($('meat_pauseMin').value !== '' && pMin >= 0) { cfg.roundPauseMinMs = pMin; cfg.roundPauseMaxMs = pMax >= pMin ? pMax : pMin; }
  // Whole session, breaks included: 2 h by default, 4 h really runs 4 h.
  const totalH = Number($('meat_totalH').value);
  if (Number.isFinite(totalH) && totalH > 0) cfg.totalMs = Math.round(totalH * 3600000);
  // Only touch the stored plan when the preset selector changed: a plain Apply must
  // not wipe the 25/30 schedule with the flat round range.
  if (planTouched) cfg.roundDurationsMs = (pendingRoundPlan || []).map(min => min * 60000);
  if (Object.keys(cfg).length) await send({ type: 'MEAT_CONFIG', config: cfg });
  refresh();
});

// Presets fill the session fields; Apply sends them. `plan` is the exact per-round
// duration in minutes, so 25 + 5 + 30 stays 25 and 30 instead of a random range.
const SESSION_PRESETS = {
  def: { fields: [20, 30, 1, 5, 7] },
  c45: { fields: [45, 45, 1, 5, 7] },
  r2: { fields: [25, 30, 2, 5, 5], plan: [25, 30] }
};
let pendingRoundPlan = null;
let planTouched = false;
$('meatSession').addEventListener('change', (e) => {
  const p = SESSION_PRESETS[e.target.value];
  planTouched = true;
  if (!p) { pendingRoundPlan = null; return; }
  pendingRoundPlan = p.plan || null;
  ['meat_sessMin', 'meat_sessMax', 'meat_rounds', 'meat_pauseMin', 'meat_pauseMax'].forEach((id, i) => { $(id).value = p.fields[i]; });
  $('meatApply').click();
});

$('meatAdv').addEventListener('toggle', async () => {
  // Fill the advanced fields once, the first time the section is opened.
  if (!$('meatAdv').open || $('meat_minDelay').value) return;
  const r = await send({ type: 'MEAT_STATUS' });
  if (!r || !r.cfg) return;
  const c = r.cfg;
  $('meat_minDelay').value = c.minDelay;
  $('meat_maxDelay').value = c.maxDelay;
  $('meat_dragMinDelay').value = c.dragMinDelay;
  $('meat_dragMaxDelay').value = c.dragMaxDelay;
  $('meat_clickDelayMin').value = c.clickDelayMin;
  $('meat_clickDelayMax').value = c.clickDelayMax;
  $('meat_sessMin').value = Math.round(c.sessionMinMs / 60000);
  $('meat_sessMax').value = Math.round(c.sessionMaxMs / 60000);
  $('meat_rounds').value = c.rounds || 1;
  $('meat_pauseMin').value = Math.round((c.roundPauseMinMs ?? 300000) / 60000);
  $('meat_pauseMax').value = Math.round((c.roundPauseMaxMs ?? 420000) / 60000);
  $('meat_totalH').value = (c.totalMs ?? 7200000) / 3600000;
});

$('meatMode').addEventListener('change', async (e) => {
  await send({ type: 'MEAT_CONFIG', config: { collectMode: e.target.value } });
});

// Input mode: 'debugger' (trusted CDP events + Chrome's debugging infobar) or
// 'synthetic' (no debugger at all, but isTrusted:false).
const inputBtn = $('inputMode');

function paintInputMode(mode) {
  inputBtn.textContent = mode === 'synthetic' ? 'Input: synthetic' : 'Input: debugger';
}

chrome.storage.local.get(['inputMode'], ({ inputMode }) => paintInputMode(inputMode || 'synthetic'));

inputBtn.addEventListener('click', async () => {
  const { inputMode } = await chrome.storage.local.get(['inputMode']);
  const cur = inputMode || 'synthetic';
  const next = cur === 'synthetic' ? 'debugger' : 'synthetic';
  await chrome.storage.local.set({ inputMode: next });
  paintInputMode(next);
});

$('stopAll').addEventListener('click', async () => {
  await send({ type: 'STOP_ALL' });
  refresh();
});

// One pass over the three detectors: after a reload or a zoom change this is the answer
// to "is the calibration still right?" without opening three separate buttons.
$('calAll').addEventListener('click', async () => {
  const btn = $('calAll');
  btn.textContent = '🎯 calibrating...';
  const rows = [];
  for (const [name, msg, unit] of [
    ['meat', { type: 'MEAT_CALIBRATE' }, 'icon'],
    ['wood', { type: 'WOOD_CALIBRATE' }, 'tree'],
    ['res', { type: 'RES_CALIBRATE' }, 'bubble'],
  ]) {
    const r = await send(msg);
    if (!r) rows.push(`${name}: no answer (reload the page)`);
    else if (r.error) rows.push(`${name}: ${String(r.error).replace(/^Error:\s*/, '')}`);
    else rows.push(`${name}: ${r.n} ${unit}(s)`);
  }
  $('foot').textContent = rows.join(' · ');
  footNote = { text: rows.join(' · '), until: Date.now() + 20000 };
  btn.textContent = '🎯 Calibrate all';
  refresh();
});

$('hudToggle').addEventListener('click', async () => {
  await send({ type: 'HUD_TOGGLE' });
});

// Capture encoding: 'jpeg' is ~10x faster to encode but lossy (4:2:0 chroma
// subsampling softens the thin white border the meat detector looks for). 'png' is
// lossless. Both modules retry with PNG when a fast capture finds nothing, so this
// only needs to be pinned to PNG if detections look unreliable. The resource-bubble
// detector always uses PNG: its white threshold (243) is too tight for JPEG.
const formatBtn = $('captureFormat');

function paintCaptureFormat(fmt) {
  formatBtn.textContent = fmt === 'png' ? 'Capture: lossless (PNG)' : 'Capture: fast (JPEG)';
}

chrome.storage.local.get(['captureFormat'], ({ captureFormat }) => paintCaptureFormat(captureFormat || 'jpeg'));

formatBtn.addEventListener('click', async () => {
  const { captureFormat } = await chrome.storage.local.get(['captureFormat']);
  const next = (captureFormat || 'jpeg') === 'jpeg' ? 'png' : 'jpeg';
  await chrome.storage.local.set({ captureFormat: next });
  paintCaptureFormat(next);
});

// Autostart: the content scripts read these keys when the page loads, and until now
// there was no way to change them without editing the extension's storage by hand.
const AUTOSTART = { meatAuto: 'meatAutoStart', woodAuto: 'woodAutoStart', resAuto: 'resAutoStart', socAuto: 'socAutoStart' };

chrome.storage.local.get(Object.values(AUTOSTART), (saved) => {
  for (const [id, key] of Object.entries(AUTOSTART)) $(id).checked = !!saved[key];
});

for (const [id, key] of Object.entries(AUTOSTART)) {
  $(id).addEventListener('change', (e) => chrome.storage.local.set({ [key]: e.target.checked }));
}

chrome.storage.local.get(['woodAutoPan'], ({ woodAutoPan }) => { $('woodPan').checked = woodAutoPan !== false; });
$('woodPan').addEventListener('change', (e) => chrome.storage.local.set({ woodAutoPan: e.target.checked }));

// How many trees may be marked ahead. Persisted so a reload keeps the choice, and sent
// as a live config patch so the running module picks it up without a page reload.
const woodQueue = $('woodQueue');
const clampQueue = (v) => {
  if (v === '' || v == null) return 15;
  const n = Number(v);
  if (!Number.isFinite(n)) return 15;
  return Math.max(1, Math.min(50, Math.round(n)));
};
chrome.storage.local.get(['woodMaxQueue'], ({ woodMaxQueue }) => {
  woodQueue.value = clampQueue(woodMaxQueue ?? 15);
});
woodQueue.addEventListener('change', async () => {
  const v = clampQueue(woodQueue.value);
  woodQueue.value = v;
  await chrome.storage.local.set({ woodMaxQueue: v });
  await send({ type: 'WOOD_CONFIG', config: { maxQueue: v } });
});

setInterval(refresh, 1000);
refresh();

// Darts is read-only and its board is weekly: fetched once per popup open, not on the
// 1 s refresh (that would hammer the API).
(async () => {
  const list = $('dartsList');
  if (!list) return;
  const r = await send({ type: 'DARTS_INFO' });
  if (!r) { list.textContent = 'abrí el juego y recargá la pestaña'; return; }
  if (r.error) { list.textContent = r.error; return; }
  // The board is a 5x5 grid, so it is drawn as one: reading "3,2 · 1,4 · 2,4" off a list
  // and then hunting row 3 col 2 on screen is exactly the step that gets mis-clicked.
  const cells = new Map();
  for (const p of r.picks) cells.set(`${p.row},${p.col}`, p);
  const html = [];
  for (let row = 1; row <= 5; row++) {
    for (let col = 1; col <= 5; col++) {
      const p = cells.get(`${row},${col}`);
      const cls = p ? `dcell ${p.rarity}${p.done ? ' done' : ''}` : 'dcell';
      const label = p ? (p.rarity === 'rare' ? '★' : p.rarity === 'uncommon' ? '◆' : '•') : '';
      html.push(`<div class="${cls}" title="${p ? `${p.item} · ${p.rarity}` : 'no pick'}">${label}</div>`);
    }
  }
  list.innerHTML = `<div class="dgrid">${html.join('')}</div>` +
    `<div class="dlegend">★ raro · ◆ poco común · • común · verde = ya gastado<br>` +
    `extra ${r.extraItem}${r.extraReady ? ' · listo para cobrar' : ''}</div>`;
})();
