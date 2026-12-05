// content/resources.js — Resource Collector: detects white bubbles over buildings and
// classifies the resource by the colour inside (meat / wood / gold / stone), then picks
// the gather duration in the "choose time" dialog.
// Wrapped in an IIFE: the other modules share this isolated world, so no top-level
// bindings may leak between them.
(() => {
  'use strict';

  const CFG = {
    cycMin: 3500, cycMax: 5500,        // ms entre ciclos (5-7s tras la ultima asignacion)
    whiteMin: 243,                       // umbral de "blanco" de la burbuja
    // Real frames measure 45x47 at a 1318 px viewport; the canvas scales with the window,
    // so the same bubble is ~55 px at 1600. This range is the default profile.
    wMin: 36, wMax: 58, hMin: 34, hMax: 60, // tamaño burbuja (px de screenshot)
    minPx: 40,                           // píxeles mínimos del color del recurso
    mTop: 0.09, mBottom: 0.14, mLeft: 0.07, mRight: 0.08, // zonas UI excluidas (fracción)
    // The floating resource counter at the bottom center (meat/wood/gold/stone) looks
    // like a row of bubbles. Exclude its band so it is never a false 17th detection.
    barTop: 0.70, barBottom: 0.95, barLeft: 0.33, barRight: 0.67,
    jitter: 5, gapMin: 200, gapMax: 480, // jitter y pausa entre clicks (ms)
    // The game takes the first click as a selection and opens the shared "choose time"
    // dialog with the second one, so two buildings are assigned by a single dialog. 1
    // disables it and goes back to one bubble per dialog.
    // Pairing is OFF by default: the game opens the dialog on the FIRST click, so a second
    // click lands inside the dialog and the assignment never happens. Set it to 2 only if
    // clicking two buildings really does raise a single shared dialog.
    pairMax: 1,
    pairBeatMin: 120, pairBeatMax: 260, // pause between the two clicks of a pair
    // A round is over after this many assignments: the map stops handing out bubbles
    // until the workers finish, so scanning is pointless until then.
    batch: 16,
    batchMin: 5 * 60 * 1000 + 20000, batchMax: 6 * 60 * 1000,
    option: 0,                           // 0=5min(arriba-izq) 1=1h 2=4h 3=8h
    // Wait before picking the gather time. Kept short: the dialog is on screen the whole
    // time and a long wait risks it closing on its own.
    btnWMin: 60, btnWMax: 160, btnHMin: 12, btnHMax: 40, // botón "Elegir" (px)
    // Hard session cap, same anti-bot model as the meat and wood modules.
    // Whole session, breaks included: 2 h by default. The deadline is absolute, so
    // setting 4 h really runs 4 h instead of a couple of blocks and a stop.
    totalMs: 2 * 60 * 60 * 1000,
    blocks: 2, blockMs: 35 * 60 * 1000,
    // A block shorter than this is not worth starting: the session just ends.
    minBlockMs: 5 * 60 * 1000,
    breakMinMs: 3 * 60 * 1000, breakMaxMs: 7 * 60 * 1000,
    sessionMinMs: 20 * 60 * 1000,
    sessionMaxMs: 30 * 60 * 1000,
    // captureVisibleTab allows ~2 calls/second and fails above that. Every capture waits
    // for this floor: the dialog polls used to ask for 2.8-3.3/s, so part of the captures
    // failed and the cycle aborted mid-dialog (the "half the bubbles work" symptom).
    captureMinMs: 520,
    // Detector fast path: when the default size profile finds this many bubbles, the
    // other zoom profiles are skipped. The camera is never framed or panned on its own.
    frameTarget: 6
  };

  let running = false, timer = null, status = 'idle';
  // Assignments in the current round, and how long the next wake-up should wait. The
  // round counter is what decides between "look again in 5 s" and "everyone is working,
  // come back in 6 minutes".
  let roundCount = 0, pendingWait = 0, nextRoundAt = 0;
  // One chain at a time: every start/stop bumps the token and a callback carrying an
  // older token is ignored. Without it, a scan that was still in flight when the user
  // pressed Stop and then Start would reschedule itself next to the new chain.
  let loopToken = 0, tickBusy = false;
  let errStreak = 0;      // consecutive cycles that threw (capture/decode failures)
  let assignFails = 0;    // consecutive cycles that queued buildings but assigned none
  let lastError = '';                    // last capture/scan failure, shown in the popup
  let sessionEndsAt = 0, block = 1, carry = null;
  // Absolute end of the whole session and how many blocks fit in it.
  let totalEndsAt = 0, blockCount = 1;
  let liveOverlay = false;               // calibration mode: keep the overlay updated
  let lastResult = { items: [], dialog: null, rejects: [] };
  let lastDragTest = null;   // last beta drag probe, so the popup can show it after closing
  const stats = { meat: 0, wood: 0, gold: 0, stone: 0, idle: 0, cycles: 0, found: 0, chosen: 0, crop: 0, mill: 0, paired: 0, round: 0 };
  // Meat bubbles seen to disappear without a gather-time dialog. That is the game's own
  // rule: a crop (cultivo) only needs the click, while a mill (molino) opens the dialog.
  // Remembering the position lets later cycles collect crops without waiting 1.5 s for a
  // dialog that will never appear.
  const cropAt = [];
  // Last calibration result, so the popup can show how many bubbles were detected.
  let lastCal = null;

  const rand = (a, b) => a + Math.random() * (b - a);
  // The four gather-time buttons, in the order the dialog shows them. The overlay labels
  // the one it will click with this name.
  const OPTION_LABEL = ['5 min', '1 h', '4 h', '8 h'];
  // Right-skewed wait for the schedule; the HUD owns it so the three modules share one
  // distribution. Falls back to plain uniform when the HUD is not loaded.
  const gap = (a, b) => (window.__SRToolkit?.humanGap
    ? window.__SRToolkit.humanGap(a, b)
    : rand(a, b));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const hasCanvas = () => !!document.querySelector('canvas');

  function loadImg(url) {
    return new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      // Without this the promise never settles and the scan loop dies silently.
      i.onerror = () => reject(new Error('screenshot decode failed'));
      i.src = url;
    });
  }

  // Reused between scans: three full-frame masks plus a queue is ~15 MB at 1080p, and
  // the detector runs every 25-40 s.
  let scratchCanvas = null, scratchCtx = null;
  let whiteMask = null, thinA = null, thinB = null, seenMask = null, floodQueue = null;

  function ensureScratch(W, H) {
    if (!scratchCanvas) {
      scratchCanvas = document.createElement('canvas');
      scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (scratchCanvas.width !== W || scratchCanvas.height !== H) {
      scratchCanvas.width = W;
      scratchCanvas.height = H;
    }
    if (!whiteMask || whiteMask.length !== W * H) {
      whiteMask = new Uint8Array(W * H);
      thinA = new Uint8Array(W * H);
      thinB = new Uint8Array(W * H);
      seenMask = new Uint8Array(W * H);
      floodQueue = new Int32Array(W * H);
    }
    return scratchCtx;
  }

  function classify(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255, d = mx - mn;
    const sat = mx ? d / mx : 0;
    if (sat < 0.18) return (v >= 0.4 && v <= 0.95) ? 'stone' : (v < 0.2 ? 'idle' : null);
    if (sat < 0.3 || v < 0.4) return null;
    let h;
    if (d === 0) return null;
    if (mx === r) h = 60 * (((g - b) / d + 6) % 6);
    else if (mx === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h <= 13 || h >= 340) return v >= 0.55 ? 'meat' : null;
    if (h >= 33 && h <= 62) return 'gold';
    if (h > 13 && h < 33) return v <= 0.86 ? 'wood' : null;
    return null;
  }

  const RING_MIN = 120;
  function detect(img) {
    const W = img.width, H = img.height, s = W / innerWidth;
    const ctx = ensureScratch(W, H);
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, W, H).data;
    const total = W * H;

    // Meat appears both on a crop (cultivo, a field with a villager standing on it) and
    // on a mill (molino, a building with no villager). The icon is identical, so the only
    // pre-click signal is the ground under the card: villagers are the small sprites with
    // blonde hair and skin there. Measured on real frames, the yellow share under the
    // card is 24-31% for crops and 4-13% for mills. This only labels the overlay; the
    // collector decides with the game's dialog, so a wrong guess costs a label, not a click.
    function meatGroup(x0, y0, w, hh) {
      const cx = x0 + w / 2, cy = y0 + hh / 2;
      const bx0 = Math.max(0, Math.round(cx - w * 0.8)), bx1 = Math.min(W, Math.round(cx + w * 0.8));
      const by0 = Math.max(0, Math.round(cy + hh * 0.4)), by1 = Math.min(H, Math.round(cy + hh * 2.2));
      let n = 0, skin = 0, yellow = 0;
      for (let y = by0; y < by1; y++) {
        for (let x = bx0; x < bx1; x++) {
          const p = (y * W + x) * 4, r = d[p], g = d[p + 1], b = d[p + 2];
          n++;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if (r > 170 && g > 130 && b < 120 && g > b + 40) yellow++;
          else if (r > 140 && g > 85 && g < 205 && b > 45 && b < 180 && r > g + 8 && mx - mn > 20) skin++;
        }
      }
      if (!n) return null;
      const yf = yellow / n * 100, sf = skin / n * 100;
      if (yf >= 18 || sf >= 30) return 'crop';
      if (yf <= 14 && sf < 29) return 'mill';
      return null;
    }
    const mx0 = CFG.mLeft * W, mx1 = W - CFG.mRight * W, my0 = CFG.mTop * H, my1 = H - CFG.mBottom * H;

    const { whiteMin } = CFG;
    const white = whiteMask;
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      white[i] = (d[p] >= whiteMin && d[p + 1] >= whiteMin && d[p + 2] >= whiteMin) ? 1 : 0;
    }

    // One pass over the mask thinned E times (E = 0, 1, 2).
    function pass(E, P) {
      let mask = white;
      if (E > 0) {
        // Erosion separates bubbles that touch, so each pass gets a thinner mask.
        // The buffers are reused, hence the explicit clear before each write.
        let src = white;
        for (let k = 0; k < E; k++) {
          const dst = k === 0 ? thinA : thinB;
          dst.fill(0);
          for (let y = 1; y < H - 1; y++) {
            const row = y * W;
            for (let x = 1; x < W - 1; x++) {
              const i = row + x;
              if (src[i] && src[i - 1] && src[i + 1] && src[i - W] && src[i + W]) dst[i] = 1;
            }
          }
          src = dst;
        }
        mask = src;
      }

      const seen = seenMask;
      seen.fill(0);
      const q = floodQueue;
      const items = [], btns = [], frags = [], rejects = [];

      for (let st = 0; st < total; st++) {
        if (!mask[st] || seen[st]) continue;
        let h = 0, t = 0, minX = W, maxX = 0, minY = H, maxY = 0;
        q[t++] = st; seen[st] = 1;
        while (h < t) {
          const i = q[h++], x = i % W, y = (i / W) | 0;
          if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; q[t++] = i - 1; }
          if (x < W - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; q[t++] = i + 1; }
          if (y > 0 && mask[i - W] && !seen[i - W]) { seen[i - W] = 1; q[t++] = i - W; }
          if (y < H - 1 && mask[i + W] && !seen[i + W]) { seen[i + W] = 1; q[t++] = i + W; }
        }
        minX = Math.max(0, minX - E); maxX = Math.min(W - 1, maxX + E);
        minY = Math.max(0, minY - E); maxY = Math.min(H - 1, maxY + E);
        const w = maxX - minX + 1, hh = maxY - minY + 1, fill = t / (w * hh), ratio = hh / w;
        if (E === 0 && w >= CFG.btnWMin && w <= CFG.btnWMax && hh >= CFG.btnHMin && hh <= CFG.btnHMax && fill > 0.5 && ratio < 0.4) {
          btns.push({ x: (minX + w / 2) / s, y: (minY + hh / 2) / s, w: w / s, h: hh / s }); continue;
        }
        if (t >= (E ? 20 : 40) && w <= P.wMax && hh <= P.hMax) frags.push({ minX, maxX, minY, maxY, t });
      }

      // Merge fragments (the icon splits the white background) without exceeding the
      // maximum bubble size.
      frags.sort((a, b) => b.t - a.t); frags.length = Math.min(frags.length, 1500);
      const groups = [], G = 3;
      for (const f of frags) {
        let done = false;
        for (const g of groups) {
          const ox = Math.min(f.maxX, g.maxX) - Math.max(f.minX, g.minX) + 1, oy = Math.min(f.maxY, g.maxY) - Math.max(f.minY, g.minY) + 1;
          const mw = Math.min(f.maxX - f.minX, g.maxX - g.minX) + 1, mh = Math.min(f.maxY - f.minY, g.maxY - g.minY) + 1;
          const gx = Math.max(f.minX - g.maxX, g.minX - f.maxX), gy = Math.max(f.minY - g.maxY, g.minY - f.maxY);
          // close: touching, or aligned (the middle icon separates them) with a gap <= 28px
          if ((gx <= G && gy <= G) || (ox >= 0.6 * mw && gy <= 28) || (oy >= 0.6 * mh && gx <= 28)) {
            const nminX = Math.min(g.minX, f.minX), nmaxX = Math.max(g.maxX, f.maxX),
                  nminY = Math.min(g.minY, f.minY), nmaxY = Math.max(g.maxY, f.maxY);
            if (nmaxX - nminX + 1 <= P.wMax && nmaxY - nminY + 1 <= P.hMax) {
              g.minX = nminX; g.maxX = nmaxX; g.minY = nminY; g.maxY = nmaxY; g.t += f.t; done = true; break;
            }
          }
        }
        if (!done) groups.push({ ...f });
      }

      for (const g of groups) {
        const w = g.maxX - g.minX + 1, hh = g.maxY - g.minY + 1, fill = g.t / (w * hh), ratio = hh / w;
        const cx = g.minX + w / 2, cy = g.minY + hh / 2;
        if (cx < mx0 || cx > mx1 || cy < my0 || cy > my1) continue;
        if (cx >= W * CFG.barLeft && cx <= W * CFG.barRight &&
            cy >= H * CFG.barTop && cy <= H * CFG.barBottom) {
          rejects.push({ x: cx / s, y: cy / s, w: w / s, h: hh / s, why: 'ui bar' });
          continue;
        }
        const rj = why => rejects.push({ x: cx / s, y: cy / s, w: w / s, h: hh / s, why });
        if (w < P.wMin || w > P.wMax || hh < P.hMin || hh > P.hMax) { if (w >= 20 && hh >= 20) rj('size ' + w + 'x' + hh); continue; }
        if (P.ar && (ratio < P.ar[0] || ratio > P.ar[1])) continue;
        if (fill < 0.12 || fill > 0.92 || ratio < 0.8 || ratio > 1.6) { rj('shape ' + fill.toFixed(2) + '/' + ratio.toFixed(1)); continue; }

        // Bubble shape: both top corners (with a 6 px margin) must be white.
        const wh = (x, y) => {
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < W && yy < H && white[yy * W + xx]) return true;
          }
          return false;
        };
        const topOk = wh(g.minX + 6, g.minY + 6) && wh(g.maxX - 6, g.minY + 6);
        const botOk = wh(g.minX + 8, g.maxY - 14) && wh(g.maxX - 8, g.maxY - 14);
        if (!topOk && !botOk) { rj('corners'); continue; }

        // A real bubble is outlined in black all the way round; wall blocks are not.
        let ring = 0;
        for (let k = 1; k <= 4; k++) {
          for (let x = g.minX; x <= g.maxX; x++) for (const y of [g.minY - k, g.maxY + k]) {
            if (y < 0 || y >= H) continue; const p = (y * W + x) * 4;
            if (d[p] < 90 && d[p + 1] < 90 && d[p + 2] < 90) ring++;
          }
          for (let y = g.minY; y <= g.maxY; y++) for (const x of [g.minX - k, g.maxX + k]) {
            if (x < 0 || x >= W) continue; const p = (y * W + x) * 4;
            if (d[p] < 90 && d[p + 1] < 90 && d[p + 2] < 90) ring++;
          }
        }
        if (globalThis.__ringLog) console.log('ring', Math.round(cx), Math.round(cy), ring);
        if (ring < 0.4 * 2 * (w + hh)) { rj('outline ' + ring); continue; }

        const cnt = { meat: 0, wood: 0, gold: 0, stone: 0, idle: 0 };
        for (let y = g.minY; y <= g.maxY; y++) for (let x = g.minX; x <= g.maxX; x++) {
          if (white[y * W + x]) continue;
          const p = (y * W + x) * 4, k = classify(d[p], d[p + 1], d[p + 2]);
          if (k) cnt[k]++;
        }
        let best = null, bn = 0;
        for (const k in cnt) if (k !== 'idle' && cnt[k] > bn) { bn = cnt[k]; best = k; }
        // Meat is a crop (cultivo) and also part of the resource category, so it is
        // collected here like wood, gold and stone instead of being ignored.
        if (bn < CFG.minPx && cnt.idle >= CFG.minPx) { best = 'idle'; bn = cnt.idle; }
        if (P.nMax && bn > P.nMax) continue;
        if (!best || bn < CFG.minPx) { rj('colour ' + JSON.stringify(cnt)); continue; }
        // The resource icon is a solid blob in the middle of the card. Two other things look
        // similar at a glance: an idle building draws a thin "Zz" (a dozen dark pixels) and
        // a mine draws a solid DARK icon (a few hundred). Measuring the dark area tells them
        // apart; guessing from the grey pixels labelled a mine as "idle" and vice versa.
        const midW = Math.max(4, Math.round(w * 0.5)), midH = Math.max(4, Math.round(hh * 0.5));
        const midX = g.minX + ((w - midW) >> 1), midY = g.minY + ((hh - midH) >> 1);
        let midBest = 0, midDark = 0;
        for (let y = midY; y < midY + midH; y++) {
          for (let x = midX; x < midX + midW; x++) {
            if (white[y * W + x]) continue;
            const p = (y * W + x) * 4;
            if (d[p] < 70 && d[p + 1] < 70 && d[p + 2] < 70) { midDark++; continue; }
            if (classify(d[p], d[p + 1], d[p + 2]) === best) midBest++;
          }
        }
        const midArea = midW * midH;
        if (midBest < midArea * 0.25) best = midDark >= midArea * 0.12 ? 'dark' : 'idle';
        items.push({
          type: best, x: cx / s, y: cy / s, w: w / s, h: hh / s, n: bn,
          group: best === 'meat' ? meatGroup(g.minX, g.minY, w, hh) : undefined,
        });
      }
      return { items, btns, rejects };
    }

    let items = [], btns = [], rej = [];
    // The game zoom changes the bubble size (about 67 px zoomed out, 95 px zoomed in), so
    // each size profile is tried and the results are merged.
    // The game zoom changes the bubble size, so neighbouring size profiles are tried and
    // the results merged: default (small/medium), medium (older 1600 px fixtures), zoomed
    // in (~95 px). Real frames at 1318 px land in the default profile at 45x47.
    const profiles = [{ wMin: CFG.wMin, wMax: CFG.wMax, hMin: CFG.hMin, hMax: CFG.hMax },
      { wMin: 24, wMax: 35, hMin: 22, hMax: 37 },
      { wMin: 59, wMax: 86, hMin: 57, hMax: 90 },
      { wMin: 82, wMax: 114, hMin: 84, hMax: 122 }];
    for (const P of profiles) for (const E of [0, 1, 2]) {
      const r = pass(E, P);
      if (E === 0 && P === profiles[0]) btns = r.btns;
      rej.push(...r.rejects);
      for (const it of r.items) if (!items.some(o => Math.hypot(o.x - it.x, o.y - it.y) < it.w * 0.6)) items.push(it);
      // One zoom level has one bubble size: once the default profile finds a full view the
      // other profiles cannot add anything, and nine passes per capture is a lot of work
      // for a dialog that has to answer in a few hundred milliseconds.
      if (P === profiles[0] && E === 2 && items.length >= CFG.frameTarget) {
        rej = rej.filter(r2 => !items.some(o => Math.hypot(o.x - r2.x, o.y - r2.y) < r2.w * 0.6));
        return finishDialog(items, btns, rej);
      }
    }

    // Dialog: a 2x2 grid of "choose" buttons, searched only in the middle of the screen.
    return finishDialog(items, btns, rej);
  }

  // Turns the detected white buttons into the gather-time dialog: which button to click,
  // where its ✕ is, and whether the grid could be read at all. The top bar and the
  // building panel at the bottom contain white blobs of the same size; treating those as
  // buttons fabricated a dialog, which blanks every bubble for that frame
  // (`items: dialog ? [] : items`) and made the collector click a UI panel.
  function finishDialog(items, btns, rej) {
    let dialog = null;
    const grid = btns.filter(b =>
      b.x >= innerWidth * 0.05 && b.x <= innerWidth * 0.95 &&
      b.y >= innerHeight * 0.12 && b.y <= innerHeight * 0.90);
    if (grid.length >= 3) {
      const rows = [];
      for (const b of grid.sort((a, b) => a.y - b.y)) {
        const row = rows.find(r => Math.abs(r.y - b.y) <= 30);
        if (row) row.items.push(b); else rows.push({ y: b.y, items: [b] });
      }
      const dense = rows.filter(r => r.items.length >= 2);
      // A 2x2 dialog whose fourth button is covered by the cursor still counts: three
      // buttons in two adjacent rows are a grid, two buttons in one row are not.
      const topRow = dense[0];
      const botRow = topRow && rows.find(r => r.y > topRow.y && r.y - topRow.y <= 300);
      if (topRow && botRow && topRow.items.length + botRow.items.length >= 3) {
        const top = topRow.items.slice().sort((a, b) => a.x - b.x);
        const bot = botRow.items.slice().sort((a, b) => a.x - b.x);
        const row = CFG.option >= 2 ? bot : top;
        // The mapping is by column, not by index: a row can lose a button under the
        // cursor, so the target is "the button at the left/right column". If that column
        // has no button in the chosen row the grid is unreadable and the click is
        // refused - guessing here commits 1 h when 5 min was asked for.
        const xs = [...top, ...bot].map(b => b.x);
        const colX = CFG.option % 2 === 0 ? Math.min(...xs) : Math.max(...xs);
        const hit = row.filter(b => Math.abs(b.x - colX) <= 60).sort((a, b) => a.x - b.x)[0] || null;
        const clear = !!hit && top.length <= 2 && bot.length <= 2;
        // The dialog's own ✕ sits above-right of the top-right "Elegir" button. A
        // synthetic Escape is untrusted and the game may ignore it, so this is the
        // reliable way to dismiss a dialog whose target click did not take.
        const tr = top[top.length - 1] || top[0];
        const close = tr ? { x: tr.x + tr.w * 1.4, y: tr.y - tr.h * 8.6 } : null;
        dialog = {
          target: clear ? hit : null,
          btns: grid, close, ambiguous: !clear, cols: [top.length, bot.length]
        };
      }
    }
    rej = rej.filter(r => !items.some(o => Math.hypot(o.x - r.x, o.y - r.y) < r.w * 0.6));
    // A real card has one size at one zoom. A box well below the median is a card cut by
    // the wall or the top bar, whose visible fragment still passes the colour test - that
    // is what turned 12 buildings into 14 detections.
    if (items.length >= 4) {
      const areas = items.map(i => i.w * i.h).sort((a, b) => a - b);
      const med = areas[areas.length >> 1];
      const keep = items.filter(i => i.w * i.h >= med * 0.7);
      if (keep.length !== items.length) {
        for (const i of items) if (i.w * i.h < med * 0.7) rej.push({ ...i, why: `fragment ${Math.round(i.w)}x${Math.round(i.h)}` });
        items = keep;
      }
    }
    return { items: dialog ? [] : items, dialog, rejects: rej.slice(0, 40) };
  }

  // The bubble test needs white >= 243, so this module always asks for a lossless PNG
  // capture: JPEG chroma subsampling pushes border pixels below that threshold.
  // Every capture goes through the same rate floor (CFG.captureMinMs). Chrome drops the
  // call that exceeds 2/s, and a dropped capture used to throw out of the dialog poll.
  let lastCaptureAt = 0;

  async function capture() {
    const wait = lastCaptureAt + CFG.captureMinMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCaptureAt = Date.now();
    const hud = window.__SRToolkit;
    return hud
      ? hud.captureClean({ format: 'png' })
      : chrome.runtime.sendMessage({ type: 'CAPTURE_SCREENSHOT', format: 'png' });
  }

  async function scan() {
    const r = await capture();
    if (!r) throw new Error('capture returned nothing');
    if (r.error) throw new Error(`capture failed: ${r.error}`);
    return detect(await loadImg(r.dataUrl));
  }

  async function humanClick(it, alive) {
    const input = window.__SRToolkit?.input;
    if (!input) return false;
    const j = CFG.jitter;
    const x = Math.round(it.x + rand(-j, j));
    const y = Math.round(it.y + rand(-j, j));
    // Travel time from distance, same speed model as the other modules.
    const from = input.position || { x: innerWidth / 2, y: innerHeight / 2 };
    const dist = Math.hypot(x - from.x, y - from.y);
    const moveMs = Math.min(450, Math.max(80, Math.round(dist * (0.3 + Math.random() * 0.3))));
    await input.moveTo(x, y, moveMs);
    // Stop may land while the cursor is still travelling: never click for a dead chain.
    if (alive && !alive()) return false;
    return input.click(x, y);
  }

  // Polls until the gather-time dialog shows up (it can lag after the building click).
  // The capture floor inside capture() is the real speed knob; this only adds a small
  // pause on top so a slow frame is not asked for twice in a row.
  async function waitForDialog(ms, alive) {
    const end = Date.now() + ms;
    while (alive()) {
      let r = null;
      try {
        r = await scan();
      } catch {
        // A dropped capture is not "there is no dialog": keep polling until the window
        // closes instead of aborting the whole cycle and losing the bubble.
      }
      if (r && r.dialog) return r;
      if (Date.now() >= end) return null;
      await sleep(80);
    }
    return null;
  }

  // A dialog that will not close is worse than a missed assignment: every later click
  // lands inside it and the collector keeps hammering the same spot. Escape is the only
  // way out that does not risk committing a duration we did not choose.
  async function closeDialog(dialog, alive) {
    // Escape first: a synthetic key cannot click anything in the game world, so a wrong
    // guess is free. Only a dialog that survives it gets the X computed from the button
    // grid - clicking that coordinate blind could otherwise open another building.
    const ev = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true };
    const pressEscape = () => {
      try {
        const target = document.activeElement || document.body || document;
        target.dispatchEvent(new KeyboardEvent('keydown', ev));
        target.dispatchEvent(new KeyboardEvent('keyup', ev));
      } catch { /* no KeyboardEvent in this frame */ }
    };
    pressEscape();
    const input = window.__SRToolkit?.input;
    const close = dialog && dialog.close;
    if (!close || !input) return;
    let still = await waitForDialog(700, alive || (() => true));
    if (!still) return;
    // A second Escape before the blind click: the first one can be swallowed while the
    // dialog is still animating in, and a stacked dialog is exactly what we are avoiding.
    pressEscape();
    still = await waitForDialog(500, alive || (() => true));
    if (!still) return;
    try { await input.click(Math.round(close.x), Math.round(close.y)); } catch { /* ignore */ }
  }

  // Picks the gather time on the dialog. Only the configured button is ever clicked
  // (re-located on every try): falling back to the OTHER buttons could commit a
  // 1 h / 4 h / 8 h assignment if the dialog is merely slow to close. The caller owns
  // the assignment counter, because one dialog can cover more than one building.
  async function chooseTime(alive, first) {
    for (let attempt = 0; attempt < 3 && alive(); attempt++) {
      const r = attempt === 0 ? ((first && first.dialog) ? first : await waitForDialog(1500, alive)) : await scan();
      if (!r || !r.dialog) {
        if (attempt > 0) return true;   // it closed after our click
        return false;                   // never opened
      }
      if (!r.dialog.target) return false;
      // The dialog slides in: its buttons move while it opens, so a click on the
      // position from the first frame can miss. Let it settle and re-locate.
      await sleep(gap(60, 140));
      const settled = await scan();
      // The dialog vanished while settling: clicking the stale coordinate would land on
      // the map behind it and open ANOTHER dialog, which is how they stacked.
      if (!settled || !settled.dialog) { carry = settled ? { r: settled, t: Date.now() } : null; return true; }
      const target = settled.dialog.target || r.dialog.target;
      if (!target) return false;
      await humanClick(target, alive);
      const end = Date.now() + 1800;
      while (alive() && Date.now() < end) {
        await sleep(60);
        const r2 = await scan();
        if (!r2.dialog) { carry = { r: r2, t: Date.now() }; return true; }
      }
    }
    return false;
  }

  // Single place that records an assignment: the round counter drives the long pause, so
  // it must move together with the number the popup shows.
  function countAssigned(n) {
    stats.chosen += n;
    roundCount += n;
    stats.round = roundCount;
  }

  // How long to wait before looking at the map again. A finished round waits for the
  // workers (6-7 min); anything else keeps the short cycle gap. Resets the round.
  // The map hands out a fixed number of bubbles per round, but that number is not
  // always reachable (a map can have fewer buildings than CFG.batch). An empty tail
  // after at least one assignment means the round is over too, so the collector takes
  // the long pause instead of scanning a dead map every 5-7 s forever.
  function roundWait(mapEmpty) {
    if (roundCount < CFG.batch && !(mapEmpty && roundCount > 0)) return 0;
    roundCount = 0;
    stats.round = 0;
    nextRoundAt = Date.now() + gap(CFG.batchMin, CFG.batchMax);
    return nextRoundAt - Date.now();
  }

  async function cycle(my) {
    // `running` can be true again by the time an old cycle wakes up (Stop + Start), so
    // every wait must also prove this cycle still owns the chain. Without it, a cycle
    // left over from the previous run keeps clicking next to the new one.
    const alive = () => running && my === loopToken;
    stats.cycles++;
    const chosenBefore = stats.chosen;
    let clicked = 0, empty = 0, dialogFails = 0;
    // Bubbles already clicked whose dialog has not appeared yet. The game opens the
    // shared dialog with the SECOND click, so this holds two buildings when pairing is
    // on, and exactly one when the dialog opens on the first click.
    let selected = [];
    // A click whose dialog has not been seen yet. While it is recent, a new bubble is
    // never clicked: a dialog that opens late would receive that click and stack.
    let dialogSuspect = 0;
    const done = new Set();         // "x,y" -> this bubble already got its gather time
    const retried = new Set();      // "x,y" -> bubble already re-clicked once this cycle
    const tries = new Map();        // "x,y" -> clicks that never opened a dialog
    // Match by distance (<= 15 px) to a known bubble, not by grid cell: a center that drifts
    // a few px across a cell border used to read as "vanished" and inflated the count.
    const known = [];
    let pre = null;
    const keyOf = it => {
      const k = known.find(q => Math.hypot(q.x - it.x, q.y - it.y) <= 15);
      if (k) return k.id;
      const id = Math.round(it.x) + ',' + Math.round(it.y);
      known.push({ x: it.x, y: it.y, id, type: it.type });
      return id;
    };

    // One pass at a time: bubbles are clicked one after another and the dialog they open
    // is resolved immediately. No queue is built ahead of time, which is what used to
    // skip bubbles that had not rendered yet when the snapshot was taken.
    for (let iter = 0; iter < 400 && alive(); iter++) {
      status = 'scanning';
      let r;
      if (pre && Date.now() - pre.t < 1500 && pre.t >= (window.__SRToolkit?.lastResumeAt || 0)) { r = pre.r; pre = null; } else { pre = null; r = await scan(); }
      lastResult = r;   // the QA snapshot and the overlay both read the real last scan
      if (iter === 0) stats.found = r.items.length;
      if (liveOverlay) {
        if (window.__SRToolkit?.hasOverlay('res')) drawOverlay(r);
        else liveOverlay = false;   // overlay was cleared from the HUD
      }
      if (r.dialog) {               // the dialog the click (or the pair) just opened
        status = 'assigning times';
        dialogSuspect = 0;
        if (await chooseTime(alive, r)) {
          // One dialog can assign every building selected before it appeared.
          const n = Math.max(1, new Set(selected).size);
          countAssigned(n);
          stats.mill += n;   // this many buildings got a gather time on the dialog
          if (n > 1) stats.paired++;
          for (const k of selected) done.add(k);
          selected = [];
          window.__srCriticalUntil = 0;
          dialogFails = 0;
          // Let the closing animation finish before the next scan; otherwise the next
          // cycle sees the dialog still up and tries to pick a time that is gone.
          await sleep(gap(40, 100));
          pre = carry; carry = null;
        } else if (++dialogFails >= 3) {
          // Give up on this dialog and clear it, so the next cycle starts on a clean map
          // instead of clicking into the same stale window.
          await closeDialog(r.dialog, alive);
          selected = [];
          window.__srCriticalUntil = 0;
          lastError = r.dialog && r.dialog.ambiguous
            ? `dialog grid unreadable (${(r.dialog.cols || []).join('/')} buttons): refusing to guess the duration`
            : 'cannot pick the gather time (check Calibrate)';
          break;
        }
        continue;
      }
      const present = new Set(r.items.map(keyOf));
      // A selected bubble that is gone was assigned even if the dialog did not report
      // success (it may open late or close on its own). Count it here exactly once: the
      // success path clears `selected`, so only an unattributed one reaches this branch.
      const vanished = selected.filter(k => !present.has(k));
      if (vanished.length) {
        // A meat bubble that vanishes with no dialog was a crop: the click already
        // collected it and no gather time is ever chosen. Remember its spot so the
        // next pass does not wait 1.5 s for a dialog that will never open.
        for (const k of vanished) {
          const q = known.find(x => x.id === k);
          if (q && q.type === 'meat') { cropAt.push({ x: q.x, y: q.y }); stats.crop++; }
        }
        countAssigned(vanished.length);
        if (vanished.length > 1) stats.paired++;
        for (const k of vanished) done.add(k);
      }
      selected = selected.filter(k => present.has(k));
      if (!selected.length) window.__srCriticalUntil = 0;
      // No dialog after the click that should have opened it: the game wants a second
      // click on the SAME bubble (the first only selects the building). Re-click it
      // once before dropping the selection, even when other bubbles are available;
      // moving on to a different bubble is why the dialog never opened.
      if (selected.length >= CFG.pairMax && !retried.has(selected[0])) {
        const again = r.items.find(x => keyOf(x) === selected[0]);
        if (again) {
          retried.add(selected[0]);
          await sleep(gap(CFG.pairBeatMin, CFG.pairBeatMax));
          if (await humanClick(again, alive)) { clicked++; const w = await waitForDialog(1500, alive); if (w) pre = { r: w, t: Date.now() }; }
          continue;
        }
      }
      // Two clicks and still no dialog: neither registered, so charge both a try.
      if (selected.length >= CFG.pairMax) {
        for (const k of selected) tries.set(k, (tries.get(k) || 0) + 1);
        selected = [];
      }
      const pool = r.items.filter(x => {
        // An idle card has no resource icon drawn in the middle: it is a building we are
        // not here for, so it is detected (and drawn) but never clicked.
        if (x.type === 'idle') return false;
        const k = keyOf(x);
        return !done.has(k) && !selected.includes(k) && (tries.get(k) || 0) < 2;
      });
      if (!pool.length) {
        // Every bubble left is already selected and no dialog came: the game wants a
        // second click, so re-click the selected one. Without this a single remaining
        // building would never reach the dialog.
        // One retry per bubble, never a loop: the dialog stays open when a click lands
        // inside it, and hammering the same spot is exactly how that happens.
        if (selected.length && !retried.has(selected[0])) {
          const again = r.items.find(x => keyOf(x) === selected[0]);
          if (again) {
            retried.add(selected[0]);
            await sleep(gap(CFG.pairBeatMin, CFG.pairBeatMax));
            if (await humanClick(again, alive)) clicked++;
            { const w = await waitForDialog(1500, alive); if (w) { pre = { r: w, t: Date.now() }; continue; } }
            // Two clicks on the same bubble and still no dialog: charge the attempt so
            // the bubble is dropped after its second failure instead of being retried
            // forever, and start the next scan with a clean selection.
            tries.set(selected[0], (tries.get(selected[0]) || 0) + 1);
            selected = [];
            continue;
          }
        }
        if (++empty >= 3) break;     // nothing left (or the bubbles are still rendering)
        await sleep(400);
        continue;
      }
      empty = 0;
      // A click whose dialog has not shown up yet may still open one: refreshing the scan
      // here is what keeps the next click out of that dialog.
      if (dialogSuspect && Date.now() - dialogSuspect < 3000 && alive()) {
        const chk = await scan();
        if (chk.dialog) { pre = { r: chk, t: Date.now() }; continue; }
      }
      dialogSuspect = 0;
      const it = pool[Math.floor(Math.random() * pool.length)];
      const knownCrop = it.type === 'meat' &&
        cropAt.some(q => Math.hypot(q.x - it.x, q.y - it.y) <= 15);
      // The second click of a pair comes fast: a long pause there is what a human would
      // not do when picking two buildings in a row, and some UIs drop the selection.
      const beat = selected.length ? gap(CFG.pairBeatMin, CFG.pairBeatMax) : gap(CFG.gapMin, CFG.gapMax);
      await sleep(beat);
      if (await humanClick(it, alive)) {
        stats[it.type]++; clicked++; selected.push(keyOf(it));
        if (knownCrop) {
          // A crop only collects: no dialog will open, so the 1.5 s dialog wait is
          // skipped. The next pass still scans before clicking, so a dialog that
          // somehow appears is handled instead of receiving a stray click.
          window.__srCriticalUntil = Date.now() + 2000;
        } else {
          dialogSuspect = Date.now();
          window.__srCriticalUntil = Date.now() + 12000;   // a dialog is about to open: nobody may pause us now
          // The dialog opens within ~0.3-0.6 s of the click that completes the selection.
          // Scanning once and picking the next bubble before it is up lands that next click
          // INSIDE the dialog (it then "assigns" the wrong building), so wait for it here.
          if (selected.length >= CFG.pairMax) {
            const w = await waitForDialog(1500, alive);
            if (w) pre = { r: w, t: Date.now() };
            else if (it.type === 'meat') {
              // No dialog after a meat click: the game just said this is a crop, which
              // only collects. No gather time is chosen and it is not clicked again.
              cropAt.push({ x: it.x, y: it.y });
              stats.crop++;
              done.add(keyOf(it));
              selected = [];
              window.__srCriticalUntil = 0;
            }
          }
        }
      }
    }
    window.__srCriticalUntil = 0;
    if (!alive()) return stats.chosen - chosenBefore;

    // One assignment per bubble happened above; this tail only waits for the collection
    // cycle and lets the next scan start.
    const assigned = stats.chosen - chosenBefore;
    status = assigned ? `assigned ${assigned}` : 'waiting for resources';
    if (clicked && !assigned) assignFails++;
    else if (assigned) assignFails = 0;
    if (!alive()) return assigned;
    const pause = roundWait(empty >= 3);
    if (pause) {
      // The whole map is busy: there is nothing to click until the workers finish, and
      // scanning every few seconds for six minutes only burns captures.
      pendingWait = pause;
      status = `round done (${CFG.batch}), waiting ${Math.round(pause / 60000)} min`;
      return assigned;
    }
    // No sleep here: tick() already waits gap(cycMin, cycMax) before the next cycle, and
    // sleeping in both made the real period twice the configured 5-7 s.
    return assigned;   // tick() reports this in the status line
  }

  // How many work blocks fit in the configured session. With no total (0) the block
  // count is the one the user set; otherwise the breaks are part of the budget.
  function planBlocks(cfg = CFG) {
    if (!(cfg.totalMs > 0)) return Math.max(1, Math.floor(cfg.blocks || 1));
    const per = (cfg.blockMs || 0) + ((cfg.breakMinMs || 0) + (cfg.breakMaxMs || 0)) / 2;
    return per > 0 ? Math.max(1, Math.round(cfg.totalMs / per)) : 1;
  }

  async function tick(my) {
    if (!running || my !== loopToken) return;
    // A scan is already in flight: it owns the chain and reschedules when it ends.
    if (tickBusy) return;
    if (Date.now() >= sessionEndsAt) {
      const room = totalEndsAt ? totalEndsAt - Date.now() : Infinity;
      const br = rand(CFG.breakMinMs, CFG.breakMaxMs);
      const nextLen = Math.min(CFG.blockMs, room - br);
      // A block that would not fit after the break is not started: the session is over.
      // `blockCount` is only the estimate shown in the UI; the deadline above is what
      // decides, so a 4 h session really fills 4 h instead of stopping a block early.
      if (nextLen >= CFG.minBlockMs) {
        block++;
        sessionEndsAt = Date.now() + br + nextLen;
        roundCount = 0; pendingWait = 0; nextRoundAt = 0; stats.round = 0;
        status = `break ${Math.round(br / 60000)} min, then block ${block}/${blockCount}`;
        timer = setTimeout(() => tick(loopToken), br);
        return;
      }
      stop('session complete');
      return;
    }
    tickBusy = true;
    lastError = '';
    try {
      if (document.hidden) status = 'paused (hidden tab)';
      else {
        window.__srResActive = true;   // Social waits for the long idle gap between rounds
        let n;
        try { n = await cycle(my); } finally { window.__srResActive = false; }
        errStreak = 0;
        if (running) status = n ? `collected ${n}` : 'waiting for resources';
      }
    } catch (e) {
      // A failed capture used to vanish here, leaving the module "running" and idle.
      lastError = String((e && e.message) || e);
      errStreak++;
    } finally {
      tickBusy = false;
    }
    if (!running) return;
    // A newer chain took over while this one held the busy flag (Stop + Start during a
    // scan): its first tick returned early, so this stale tail hands the chain back
    // exactly once. Rescheduling unconditionally on `loopToken` instead would let every
    // stale tail spawn its own duplicate chain.
    if (my !== loopToken) {
      if (!timer) timer = setTimeout(() => tick(loopToken), 0);
      return;
    }
    // Never stops on its own: a capture hiccup must not end the session - the user owns
    // Stop. Back off instead, so a failing capture is retried slower, not tighter, and
    // the error stays visible in the HUD/popup.
    // Capped so a capture that never recovers still retries every ~10x the normal gap.
    const backoff = 1 + Math.min(errStreak, 10) + Math.min(assignFails, 10);
    // The round pause is already a human-scale wait, so the error backoff does not stack
    // on top of it: 6-7 minutes is the answer, not 60.
    const delay = pendingWait || gap(CFG.cycMin, CFG.cycMax) * backoff;
    pendingWait = 0;
    // A 6-7 min round pause can overshoot the session cap; wake up at the cap so the
    // module stops on time instead of sleeping past it.
    const untilCap = sessionEndsAt - Date.now();
    timer = setTimeout(() => tick(loopToken), untilCap > 0 && delay > untilCap ? untilCap : delay);
  }

  function start() {
    if (running) return;
    running = true; window.__srOwner = 'res';
    lastError = '';
    errStreak = 0;
    assignFails = 0;
    // A new session starts a new round: carrying the old count over would send it into
    // the 6-minute pause after a handful of assignments.
    roundCount = 0; pendingWait = 0; nextRoundAt = 0; stats.round = 0;
    // Crop positions are screen coordinates, so they only mean something while the camera
    // holds still. A new session re-learns them from the first click instead of carrying a
    // stale map that could label a mill as a crop.
    cropAt.length = 0;
    status = 'starting';
    const my = ++loopToken;
    block = 1;
    blockCount = planBlocks();
    totalEndsAt = CFG.totalMs > 0 ? Date.now() + CFG.totalMs : 0;
    // The first block never runs past the whole-session deadline.
    sessionEndsAt = Date.now() + Math.min(CFG.blockMs, totalEndsAt ? CFG.totalMs : CFG.blockMs);
    window.__SRToolkit?.show(true);
    // No camera framing on start or reload: the view stays where the user left it.
    tick(my);
  }

  function stop(msg) {
    running = false; if (window.__srOwner === 'res') window.__srOwner = null; window.__srResActive = false;
    if (msg === 'session complete') window.__srFinish?.('res');
    loopToken++; // invalidate any scan that is already queued
    clearTimeout(timer);
    timer = null;
    status = msg || 'idle';
    // Deliberately NOT detaching the debugger: detaching hides Chrome's "started
    // debugging this browser" infobar, which resizes the viewport and shifts every
    // coordinate already measured.
  }

  // Draws the detection result, the excluded UI zones and the dialog buttons. Wiped by
  // every capture, so it must be re-run after each cycle while calibration is on.
  function drawOverlay(result) {
    lastResult = result;
    const hud = window.__SRToolkit;
    if (!hud) return;
    const o = hud.mountOverlay('res');
    const g = o.getContext('2d');
    g.clearRect(0, 0, o.width, o.height);

    // Excluded UI zones
    g.strokeStyle = 'rgba(255,0,0,.45)';
    g.lineWidth = 1;
    g.strokeRect(CFG.mLeft * innerWidth, CFG.mTop * innerHeight,
      innerWidth * (1 - CFG.mLeft - CFG.mRight), innerHeight * (1 - CFG.mTop - CFG.mBottom));

    const col = { meat: '#f44', wood: '#a63', gold: '#fc0', stone: '#aaa', dark: '#b7f', idle: '#8cf' };
    // Taxonomy: meat is a crop (cultivo) on a field, but a mill (molino) can also show a
    // meat icon and opens the gather-time dialog. Both are resources. The visual guess
    // from the pixels under the card seeds the label; once the game has answered (a crop
    // never opens a dialog) the learned position wins.
    const groupOf = (t) => {
      if (t.type === 'idle') return 'idle';
      if (t.type !== 'meat') return 'res';
      if (cropAt.some(q => Math.hypot(q.x - t.x, q.y - t.y) <= 15)) return 'crop';
      return t.group === 'crop' || t.group === 'mill' ? t.group : 'meat?';
    };
    // The plate is sized to the text: a fixed 54 px box clipped long tags and every
    // reject reason, so the overlay could not be read at the exact moment it is needed.
    const tag = (x, y, txt, c) => {
      const tw = Math.ceil(g.measureText(txt).width) + 6;
      g.fillStyle = 'rgba(0,0,0,.75)';
      g.fillRect(x, y - 15, tw, 14);
      g.fillStyle = c;
      g.fillText(txt, x + 3, y - 4);
    };

    g.lineWidth = 2;
    g.font = 'bold 13px system-ui, sans-serif';
    result.items.forEach(t => {
      g.strokeStyle = col[t.type];
      g.strokeRect(t.x - t.w / 2, t.y - t.h / 2, t.w, t.h);
      tag(t.x - t.w / 2, t.y - t.h / 2, `${t.type} (${groupOf(t)})`, '#fff');
    });

    g.lineWidth = 1;
    g.setLineDash([4, 3]);
    g.font = '10px system-ui, sans-serif';
    // A frame with 40 rejects painted a wall of labels over the bubbles that were found
    // correctly. Twelve is enough to see WHY something was dropped, and the badge below
    // carries the total.
    const rej = (result.rejects || []).slice(0, 12);
    rej.forEach(t => {
      g.strokeStyle = '#ccc';
      g.strokeRect(t.x - t.w / 2, t.y - t.h / 2, t.w, t.h);
      const tx = t.why.slice(0, 28), tw = g.measureText(tx).width + 4;
      g.fillStyle = 'rgba(0,0,0,.75)';
      g.fillRect(t.x + t.w / 2 + 2, t.y - 6, tw, 12);
      g.fillStyle = '#fff';
      g.fillText(tx, t.x + t.w / 2 + 4, t.y + 4);
    });

    g.setLineDash([]);
    g.lineWidth = 2;
    g.font = 'bold 13px system-ui, sans-serif';
    if (result.dialog) {
      const label = OPTION_LABEL[CFG.option] || `option ${CFG.option}`;
      if (result.dialog.ambiguous) {
        g.strokeStyle = '#f43'; g.lineWidth = 3;
        const bx = Math.min(...result.dialog.btns.map(b => b.x - b.w / 2));
        const by = Math.min(...result.dialog.btns.map(b => b.y - b.h / 2));
        g.strokeRect(bx - 6, by - 6, 300, 200);
        tag(bx, by - 8, `UNREADABLE GRID → will NOT click`, '#f43');
      }
      result.dialog.btns.forEach(b => {
        const isTarget = result.dialog.target === b;
        g.strokeStyle = isTarget ? '#0f0' : '#08f';
        g.strokeRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h);
        // The label is the duration that will be assigned, so a wrong mapping is visible
        // before it is committed instead of showing up as a 1 h timer later.
        tag(b.x - b.w / 2, b.y - b.h / 2, isTarget ? `▶ ${label}` : 'button', isTarget ? '#0f0' : '#8cf');
      });
    }

    // Count badge (offset down so it does not overlap the meat and wood badges). The
    // reject count is what tells a calibration "14 found, 40 dropped" at a glance.
    const why = {};
    for (const r of result.rejects || []) {
      const k = String(r.why).split(' ')[0];
      why[k] = (why[k] || 0) + 1;
    }
    const whyTxt = Object.entries(why).map(([k, v]) => `${k}:${v}`).join(' ');
    // The calibration is where the crop/mill split has to be readable before any click.
    const crops = result.items.filter(t => t.type === 'meat' && groupOf(t) === 'crop').length;
    const mills = result.items.filter(t => t.type === 'meat' && groupOf(t) === 'mill').length;
    const split = (crops || mills) ? ` · ${crops} crop · ${mills} mill` : '';
    g.fillStyle = 'rgba(0,0,0,.75)';
    g.fillRect(10, 90, 380, whyTxt ? 48 : 34);
    g.fillStyle = result.dialog ? '#0f0' : '#4fc3f7';
    g.font = 'bold 15px system-ui, sans-serif';
    g.fillText(
      result.dialog ? 'Res: gather-time dialog' : `Res: ${result.items.length} bubble(s)${split}`,
      20, 113
    );
    if (whyTxt) {
      g.font = '11px system-ui, sans-serif';
      g.fillStyle = '#9aa4b2';
      g.fillText(`dropped ${(result.rejects || []).length}: ${whyTxt.slice(0, 60)}`, 20, 131);
    }
  }

  async function calibrate() {
    liveOverlay = true;
    const result = await scan();
    drawOverlay(result);
    if (result.items.length) return result.items.length;
    // Nothing found: say why (size / shape / corners / colour) instead of a bare 0,
    // so a bad threshold is distinguishable from an empty screen.
    const why = {};
    for (const r of result.rejects || []) {
      const k = String(r.why).split(' ')[0];
      why[k] = (why[k] || 0) + 1;
    }
    const parts = Object.entries(why).map(([k, v]) => `${k}:${v}`).join(' ');
    return `0 found · ${parts || 'no white regions'}`;
  }

  // BETA experiment (manual, one shot, never part of the loop): some players report that,
  // once every resource is "zZ", selecting ONE resource and then dragging from it to the
  // rest assigns the gather times in under 10 s and without a per-building dialog. This
  // mirrors exactly that sequence and reports what the game did, so the claim can be
  // confirmed on a real client instead of guessed. Refused while the collector runs: a
  // drag would fight its clicks.
  async function dragTest() {
    const finish = (out) => { lastDragTest = out; window.__SRQA?.push('res.drag-test-result', out); return out; };
    if (running) return finish({ ok: false, reason: 'stop the collector first' });
    const before = await scan();
    const items = (before.items || []).filter(x => x.type !== 'idle');
    if (!items.length) return finish({ ok: false, reason: 'no resource bubbles detected' });
    const input = window.__SRToolkit?.input;
    if (!input || !input.drag) return finish({ ok: false, reason: 'no input driver' });
    // One anchor and one opposite end, both real cards: the top-left-most and the
    // bottom-right-most bubble, whose rectangle covers the rest of the group.
    const byCorner = (a, b) => (a.x + a.y) - (b.x + b.y);
    const sorted = items.slice().sort(byCorner);
    const start = sorted[0], end = sorted[sorted.length - 1];
    const sx = Math.round(start.x), sy = Math.round(start.y);
    const ex = Math.round(end.x), ey = Math.round(end.y);
    if (Math.abs(ex - sx) < 8 && Math.abs(ey - sy) < 8) {
      return finish({ ok: false, reason: 'the bubbles are too close for a drag' });
    }
    const t0 = Date.now();
    // Phase 1: select ONE resource. The report records whether this click already opened
    // the gather-time dialog; if it did, the drag must not run into it.
    const clickOk = await humanClick(start, () => true);
    let afterClick = null, dialogAfterClick = false;
    for (let i = 0; i < 8; i++) {
      await sleep(120);
      afterClick = await scan();
      dialogAfterClick = !!afterClick.dialog;
      if (dialogAfterClick) break;
    }
    window.__SRQA?.push('res.drag-test-click', { at: [sx, sy], clickOk, dialog: dialogAfterClick });
    if (dialogAfterClick) {
      const resolved = await chooseTime(() => true, afterClick);
      return finish({
        ok: true, phase: 'click-opened-dialog', from: [sx, sy], to: [ex, ey],
        items: items.length, dialog: true, dialogAfterClick: true, resolved,
        dragMs: 0, ms: Date.now() - t0, fast: Date.now() - t0 < 10000,
        afterItems: afterClick.items.length,
        vanished: Math.max(0, items.length - afterClick.items.length),
      });
    }
    // Phase 2: drag from the selected resource to the opposite end, holding the button.
    const dragStart = Date.now();
    const dragOk = await input.drag([
      { x: sx, y: sy, w: 1 },
      { x: Math.round((sx + ex) / 2), y: Math.round((sy + ey) / 2), w: 1 },
      { x: ex, y: ey, w: 1 },
    ], 700);
    const dragMs = Date.now() - dragStart;
    window.__SRQA?.push('res.drag-test', { from: [sx, sy], to: [ex, ey], items: items.length, dragOk });
    let after = null, dialog = false;
    for (let i = 0; i < 14; i++) {
      await sleep(120);
      after = await scan();
      dialog = !!after.dialog;
      if (dialog) break;
    }
    const resolved = dialog ? await chooseTime(() => true, after) : false;
    return finish({
      ok: true, phase: 'select-then-drag', from: [sx, sy], to: [ex, ey], items: items.length,
      before: items.map(i => i.type), dialogAfterClick, dialog, resolved,
      dragMs, ms: Date.now() - t0, fast: Date.now() - t0 < 10000,
      afterItems: after ? after.items.length : null,
      vanished: after ? Math.max(0, items.length - after.items.length) : null,
    });
  }

  chrome.runtime.onMessage.addListener((m, s, send) => {
    if (!hasCanvas()) return;
    switch (m.type) {
      case 'RES_STATUS':
        send({
          running, status, error: lastError, stats: { ...stats }, cfg: CFG, liveOverlay,
          captureErrors: window.__SRToolkit?.captureStats?.errors || 0,
          round: roundCount, batch: CFG.batch, nextRoundAt,
          leftMs: running ? Math.max(0, sessionEndsAt - Date.now()) : 0, cal: lastCal,
          dragTest: lastDragTest,
        });
        break;
      case 'RES_TOGGLE':
        running ? stop() : start();
        send({ running });
        break;
      case 'RES_START':
        start();
        send({ ok: true, running });
        break;
      case 'STOP_ALL':
        stop('stopped (hotkey)');
        break;
      case 'RES_STOP':
        stop();
        send({ ok: true, running });
        break;
      case 'RES_CONFIG':
        Object.assign(CFG, m.config || {});
        // Persisted: the gather time is a game decision, and losing it on reload meant
        // the module assigned 5 min to every building after autostart.
        chrome.storage.local.get(['resConfig'], ({ resConfig }) => {
          chrome.storage.local.set({ resConfig: { ...(resConfig || {}), ...(m.config || {}) } });
        });
        send({ ok: true, cfg: CFG });
        break;
      case 'RES_CALIBRATE':
        calibrateTracked().then(n => send({ n })).catch(e => send({ n: 0, error: String((e && e.message) || e) }));
        return true;
      case 'RES_DRAG_TEST':
        dragTest().then(r => send(r)).catch(e => send({ ok: false, error: String((e && e.message) || e) }));
        return true;
    }
  });

  // Keeps the last calibration count so the popup can show how many bubbles were detected.
  const calibrateTracked = () => Promise.resolve(calibrate()).then(
    (n) => { lastCal = typeof n === 'number' ? n : null; return n; },
    (e) => { lastCal = null; throw e; });

  window.__SRToolkit?.register({
    id: 'res',
    label: 'Res',
    getStatus() {
      const res = stats.meat + stats.wood + stats.gold + stats.stone + stats.dark;
      const base = `${res} res · ${stats.crop} crop · ${stats.mill} timed`;
      if (running) {
        const left = window.__SRToolkit?.fmtLeft
          ? window.__SRToolkit.fmtLeft(sessionEndsAt - Date.now())
          : `${Math.max(0, Math.ceil((sessionEndsAt - Date.now()) / 60000))}m`;
        return { running, text: `${base} · B${block}/${blockCount} · ${left}` };
      }
      return { running, text: status === 'idle' ? base : `${base} · ${status}` };
    },
    toggle() { running ? stop() : start(); },
    // Must return the promise: the HUD shows the count, or the reason it failed.
    calibrate() { return calibrateTracked(); },
    // Diagnostic dump: lossless frame + detections/rejects as JSON, same as meat and
    // wood, so a bad bubble detection can be reproduced offline from the exact pixels.
    async exportFrame() {
      const r = await capture();
      if (!r || r.error) throw new Error((r && r.error) || 'capture returned nothing');
      const result = detect(await loadImg(r.dataUrl));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const save = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
      save(r.dataUrl, `sr-res-${stamp}.png`);
      const blob = new Blob([JSON.stringify({ at: stamp, viewport: [innerWidth, innerHeight, devicePixelRatio], cfg: CFG, result }, null, 1)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      save(url, `sr-res-${stamp}.json`);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return result.items.length;
    },
    redraw() { if (liveOverlay) drawOverlay(lastResult); },
    // QA snapshot (read-only): returns the last scan and counters without taking a capture
    // or clicking, so recording never changes the game.
    debug() {
      const groups = { res: 0, idle: 0, crop: 0, mill: 0, 'meat?': 0 };
      for (const t of lastResult.items || []) {
        const g = t.type === 'meat' ? (t.group || 'meat?') : t.type;
        groups[g] = (groups[g] || 0) + 1;
      }
      return {
        running, status, error: lastError || '', stats: { ...stats }, cal: lastCal,
        round: roundCount, batch: CFG.batch, nextRoundAt,
        dragTest: lastDragTest,
        scan: {
          found: (lastResult.items || []).length,
          dialog: !!lastResult.dialog,
          rejects: (lastResult.rejects || []).slice(0, 20),
          groups,
        },
      };
    },
    // BETA: manual one-shot drag probe. See dragTest() for what it does and why.
    dragTest() { return dragTest(); }
  });

  // Autostart only in the frame that owns the game canvas: the manifest injects into
  // every frame, and each one would otherwise run its own capture/click loop.
  chrome.storage.local.get(['resAutoStart', 'resConfig'], ({ resAutoStart, resConfig }) => {
    // Apply the stored gather time before autostart, or the session begins assigning
    // 5 min to every building regardless of what the user picked.
    if (resConfig && typeof resConfig === 'object') Object.assign(CFG, resConfig);
    if (!resAutoStart) return;
    let tries = 0;
    const go = () => { if (running) return; if (window.__srOwner || !window.__srTurn?.('res')) setTimeout(go, 5000); else start(); };
    const arm = () => { if (hasCanvas()) { const delay = 3 * 60000 + Math.random() * 4 * 60000; status = 'autostart in ' + Math.round(delay / 60000) + ' min'; setTimeout(go, delay); } else if (++tries < 60) setTimeout(arm, 500); };
    arm();
  });

})();
