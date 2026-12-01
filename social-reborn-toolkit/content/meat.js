// content/meat.js - Recolector de carne (corre en el contexto de la pagina del juego)
// Envuelto en IIFE: el modulo de madera comparte este mundo aislado, por lo que
// ninguna variable de nivel superior puede filtrarse entre los dos scripts.
(() => {
  'use strict';

  const CONFIG = {
    // Idle gap between runs. The map refills slower than a full pass takes, so a long
    // skip just leaves items uncollected.
    minDelay: 35000,
    maxDelay: 39000,
    dragMinDelay: 35000,
    dragMaxDelay: 39000,
    // Pause between clicks (ms). Human pace for picking up items one by one, tuned to
    // 80% of the original 1200-2500 so a click-only run is 20% faster.
    clickDelayMin: 600,
    clickDelayMax: 1300,
    // Occasional longer pause, like getting distracted mid-run.
    distractionChance: 0.03,
    distractionMin: 1500,
    distractionMax: 2500,
    // Chance of skipping a whole run, like not noticing the items at all. Set to 0 so
    // every run the map has items, they are all collected.
    skipCycleChance: 0,
    // Idle before the first run of a session: opening the game and collecting on the
    // same tick is not what a person does. Kept short so a broken start is obvious.
    startDelayMin: 2000,
    startDelayMax: 5000,
    // Chance of breaking the optimal path by doubling back to a far item.
    detourChance: 0.15,
    // One longer pause somewhere in a run, so the run length is not a near-constant.
    runPauseChance: 0.1,
    runPauseMin: 2000,
    runPauseMax: 4000,
    // Hard session cap: the collector stops itself after a random 20-30 minutes.
    // Ignored for a round when roundDurationsMs has an entry for it.
    sessionMinMs: 20 * 60 * 1000,
    sessionMaxMs: 30 * 60 * 1000,
    // Whole session, breaks included: 2 h by default. The deadline is absolute, so 4 h
    // really runs 4 h; the rounds are derived from it and the last one is trimmed.
    totalMs: 2 * 60 * 60 * 1000,
    // A round shorter than this is not worth starting after a break.
    minRoundMs: 5 * 60 * 1000,
    // Per-round durations (ms), indexed by round number. Default schedule:
    // 25 min, a 5 min break, then 30 min.
    roundDurationsMs: [25 * 60 * 1000, 30 * 60 * 1000],
    // Rounds: how many sessions run back to back, with a break between them.
    rounds: 2,
    roundPauseMinMs: 3 * 60 * 1000,
    roundPauseMaxMs: 7 * 60 * 1000,
    // Anti-bot: delay before the first click. A range, not a constant: a fixed delay
    // before every single run is its own signature.
    preClickDelayMin: 120,
    preClickDelayMax: 350,
    // Anti-bot: click position jitter (px)
    clickJitter: 3,
    // Cursor travel time bounds (ms). Duration is derived from distance, so a short hop
    // is quick and a long one is slow - never the other way around. Scaled to 80% with
    // the click delay, so a whole click-only run is 20% shorter.
    moveMinMs: 60,
    moveMaxMs: 400,
    // Fraction of the icons on screen clicked per cycle (random inside this range)
    clickRatioMin: 1.0,
    clickRatioMax: 1.0,
    // Hard safety ceiling, so a bad calibration can never fire hundreds of clicks
    maxClicksPerCycle: 60,
    // Thresholds to detect the WHITE BOX of the meat icon
    whiteThreshold: { rMin: 200, gMin: 200, bMin: 200 },
    // Bounding box size of the white box. The measured real bubble is a 45x47 card with a
    // ~22 px red blob; 16 keeps a zoomed-out card detectable without admitting noise.
    minBoxSize: 16,
    // Ceiling for the card: the measured card is 45x47 at 1318 px wide, and 50 covers a
    // slightly closer zoom while still rejecting the bigger white UI panels that a far-in
    // zoom would otherwise turn into fake bubbles.
    maxBoxSize: 50,
    // Minimum red pixels inside the box
    minRedPixelsInside: 300,
    // Maximum red pixels inside the box
    maxRedPixelsInside: 1500,
    // Minimum white pixel ratio on the box border
    minWhiteBorderRatio: 0.3,
    enabled: true,
    // 'drag' sweeps the cursor over every icon with the button held (one gesture);
    // 'click' clicks them one by one. Drag is much faster but only works if the game
    // collects on cursor-over while pressed. 'mixed' is the requested default: drag on
    // three out of four cycles (75%), click one by one on the rest.
    collectMode: 'mixed',
    // Probability that a 'mixed' cycle sweeps instead of clicking one by one. It drifts
    // from the low value to the high one across the session instead of staying fixed,
    // averaging the requested 75% drag / 25% click split.
    mixedDragChanceMin: 0.8,
    mixedDragChanceMax: 0.9,
    // Drag speed in px/ms and the hard duration cap for one gesture.
    dragSpeed: 1.3,
    dragMinMs: 3000,
    dragMaxMs: 5000,
    dragJitter: 5
  };

  // Right-skewed wait, so the schedule is not a rectangle with hard edges. The HUD owns
  // the implementation; without it (hud.js not loaded) this keeps the plain uniform one.
  const gap = (a, b) => (window.__SRToolkit?.humanGap
    ? window.__SRToolkit.humanGap(a, b)
    : a + Math.random() * (b - a));

  // Confidence score (0-100) for a detected icon, based on how close it is to the
  // ideal white box with a red centre. Used by the calibration overlay to colour
  // each detection green / yellow / red.
  function confidence(icon) {
    const borderScore = Math.min(1, icon.borderRatio / 100);
    const redScore = (icon.redInside >= 100 && icon.redInside <= 800) ? 1 : 0.5;
    const aspect = icon.boxW / icon.boxH;
    const aspectScore = (aspect >= 0.8 && aspect <= 1.2) ? 1 : 0.7;
    return Math.round((borderScore * 0.4 + redScore * 0.3 + aspectScore * 0.3) * 100);
  }

  let running = false;
  // One chain at a time: every start/stop bumps the token and a callback carrying an
  // older token is ignored. Without it, a cycle that was still in flight when the user
  // pressed Stop and then Start would reschedule itself next to the new chain, and the
  // module would run at double cadence with no way to stop it.
  let loopToken = 0;
  let cycleBusy = false;
  let lastError = '';      // last capture/scan failure, shown in the popup
  let errStreak = 0;       // consecutive failed cycles; only used to back off, never to stop
  let liveOverlay = false; // calibration mode: keep the detection overlay updated each cycle
  let lastTargets = [];    // last detection, used to repaint after a viewport change
  let sessionEndsAt = 0;   // wall-clock deadline for the current run
  let totalEndsAt = 0;     // wall-clock deadline for the whole session (0 = the rounds rule)
  let sessionStartedAt = 0; // used to drift the drag/click mix across the session
  let roundsLeft = 0;      // extra rounds still to run after the current one
  let breakUntil = 0;      // > now while resting between rounds
  let roundNo = 1;
  let zeroStreak = 0;      // consecutive cycles that detected nothing
  let stopReason = '';
  const stats = { collected: 0, cycles: 0, lastFound: 0 };
  // Last calibration result, so the popup can show how many icons were detected.
  let lastCal = null;
  let nextCollectionTime = null;
  // Consecutive cycles that detected nothing. Used to decide when a lossless re-check
  // of an empty frame is worth its cost.
  let usedDragThisCycle = false; // whether this cycle's burst was a drag sweep

  // Anti-bot: history of clicked positions (last 4 cycles)
  const clickHistory = []; // array of arrays of "x,y" strings
  const MAX_HISTORY = 4;
  // Every detected icon is collected in all three modes (mixed, click, drag). The
  // history holds at most MAX_HISTORY cycles, so a cap above it never skips a target;
  // the skip was dropping respawned icons at the same spot.
  const MAX_REPEATS = MAX_HISTORY + 1;

  // Anti-bot: pause when the tab is not visible
  let isTabVisible = !document.hidden;

  function getCanvasRect() {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return {
      top: r.top, left: r.left,
      width: r.width, height: r.height,
      canvasW: canvas.width, canvasH: canvas.height
    };
  }

  function screenshotToCanvas(sx, sy, canvasRect) {
    // The screenshot is in backing-store pixels, while canvasRect.left/top are CSS
    // pixels. Convert the canvas origin to backing pixels before subtracting, so
    // the mapping stays correct on HiDPI or zoomed displays.
    const scaleX = canvasRect.width / canvasRect.canvasW; // CSS px per backing px
    const scaleY = canvasRect.height / canvasRect.canvasH;
    const leftBacking = canvasRect.left / scaleX;
    const topBacking = canvasRect.top / scaleY;
    return {
      x: Math.round(sx - leftBacking),
      y: Math.round(sy - topBacking)
    };
  }

  // Reused between cycles. A screenshot-sized canvas plus the pixel masks are ~10 MB
  // at 1080p; rebuilding them on every cycle is nothing but GC pressure, and every
  // capture has the same dimensions anyway.
  let scratchCanvas = null;
  let scratchCtx = null;
  let pixelMask = null;   // bit0 white, bit1 red, bit2 visited, bit3 opaque
  let floodQueue = null;

  function ensureScratch(w, h) {
    if (!scratchCanvas) {
      scratchCanvas = document.createElement('canvas');
      scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
      scratchCanvas.width = w;
      scratchCanvas.height = h;
    }
    if (!pixelMask || pixelMask.length !== w * h) {
      pixelMask = new Uint8Array(w * h);
      floodQueue = new Int32Array(w * h);
    }
    return scratchCtx;
  }

  function analyzeScreenshot(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      // Without this handler the promise never settles and the collect loop dies silently.
      img.onerror = () => reject(new Error('screenshot decode failed'));
      img.onload = () => {
        try {
          const w = img.width;
          const h = img.height;
          const ctx = ensureScratch(w, h);
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, w, h).data;

          const mask = pixelMask;
          const total = w * h;

          // One linear pass classifies every pixel into a bitmask. The previous version
          // allocated a {r,g,b,a} object and an "x,y" string per pixel (millions of
          // allocations per cycle) and used Set lookups inside the flood fill.
          const { rMin, gMin, bMin } = CONFIG.whiteThreshold;
          for (let i = 0, p = 0; i < total; i++, p += 4) {
            if (data[p + 3] <= 128) { mask[i] = 0; continue; }
            const r = data[p], g = data[p + 1], b = data[p + 2];
            let f = 8; // opaque
            if (r >= rMin && g >= gMin && b >= bMin) f |= 1;
            if (r >= 150 && g <= 130 && b <= 120 && r > g + 20 && r > b + 20) f |= 2;
            mask[i] = f;
          }

          // STEP 1: find connected white regions (boxes) via 4-neighbour flood fill.
          // Only the bounding box and the pixel count are kept, which is all the checks
          // below need; the old per-pixel region arrays were pure overhead.
          const whiteRegions = [];
          const q = floodQueue;

          for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
              const start = row + x;
              if ((mask[start] & 5) !== 1) continue; // white and not yet visited

              let head = 0, tail = 0;
              q[tail++] = start;
              mask[start] |= 4;
              let size = 0, minX = x, maxX = x, minY = y, maxY = y;

              // Indexed queue instead of Array#shift(): shift() is O(n), which made a
              // large white area quadratic. A typed array also cannot blow the stack.
              while (head < tail) {
                const i = q[head++];
                const px = i % w;
                const py = (i - px) / w;
                size++;
                if (px < minX) minX = px; else if (px > maxX) maxX = px;
                if (py < minY) minY = py; else if (py > maxY) maxY = py;

                if (px > 0) { const n = i - 1; if ((mask[n] & 5) === 1) { mask[n] |= 4; q[tail++] = n; } }
                if (px + 1 < w) { const n = i + 1; if ((mask[n] & 5) === 1) { mask[n] |= 4; q[tail++] = n; } }
                if (py > 0) { const n = i - w; if ((mask[n] & 5) === 1) { mask[n] |= 4; q[tail++] = n; } }
                if (py + 1 < h) { const n = i + w; if ((mask[n] & 5) === 1) { mask[n] |= 4; q[tail++] = n; } }
              }

              whiteRegions.push({ size, minX, minY, maxX, maxY });
            }
          }

          const countRed = (minX, minY, maxX, maxY) => {
            let n = 0;
            const width = maxX - minX + 1;
            for (let py = minY; py <= maxY; py++) {
              for (let i = py * w + minX, end = i + width; i < end; i++) {
                if (mask[i] & 2) n++;
              }
            }
            return n;
          };

          // STEP 2: for each white region, check whether it contains red inside
          const validIcons = [];
          // Why white regions were rejected, so a 0-result calibration says what to tune.
          const rej = { tiny: 0, small: 0, large: 0, aspect: 0, redLow: 0, redHigh: 0, border: 0, dark: 0 };

          for (const region of whiteRegions) {
            const { minX, minY, maxX, maxY } = region;
            const boxW = maxX - minX + 1;
            const boxH = maxY - minY + 1;

            if (boxW < 8 || boxH < 8) { rej.tiny++; continue; }
            if (boxW < CONFIG.minBoxSize || boxH < CONFIG.minBoxSize) { rej.small++; continue; }
            if (boxW > CONFIG.maxBoxSize || boxH > CONFIG.maxBoxSize) { rej.large++; continue; }

            // Aspect ratio (should be roughly square)
            const aspect = boxW / boxH;
            if (aspect < 0.6 || aspect > 1.7) { rej.aspect++; continue; }

            const redInside = countRed(minX, minY, maxX, maxY);
            // The threshold scales with the blob: at the measured 45x47 card it stays 300,
            // and a zoomed-out 30 px card needs ~140 instead of failing. The floor keeps
            // noise from passing as a bubble.
            const minRed = Math.max(60,
              Math.min(CONFIG.minRedPixelsInside, Math.round(boxW * boxH * 0.15)));
            if (redInside < minRed) { rej.redLow++; continue; }
    // The red blob scales with the card, so the ceiling scales too - but only above the
    // calibrated size: a half-filled card is still too red at any size.
    const maxRed = Math.max(CONFIG.maxRedPixelsInside, Math.round(boxW * boxH * 0.5));
            if (redInside > maxRed) { rej.redHigh++; continue; }

            // The bounding box border must be mostly white
            let borderWhite = 0;
            let borderTotal = 0;
            for (let dy = 0; dy < boxH; dy++) {
              for (let dx = 0; dx < boxW; dx++) {
                if (dx > 0 && dx < boxW - 1 && dy > 0 && dy < boxH - 1) continue;
                const m = mask[(minY + dy) * w + minX + dx];
                if (m & 8) {
                  borderTotal++;
                  if (m & 1) borderWhite++;
                }
              }
            }
            const borderRatio = borderTotal > 0 ? borderWhite / borderTotal : 0;
            if (borderRatio < CONFIG.minWhiteBorderRatio) { rej.border++; continue; }

            // A real bubble has a black outline; wall blocks and menu icons do not.
            let darkRing = 0;
            const rx0 = Math.max(0, minX - 3), rx1 = Math.min(w - 1, maxX + 3);
            const ry0 = Math.max(0, minY - 3), ry1 = Math.min(h - 1, maxY + 3);
            for (let py = ry0; py <= ry1; py++) {
              for (let px = rx0; px <= rx1; px++) {
                const o = (py * w + px) * 4;
                if (data[o] < 70 && data[o + 1] < 70 && data[o + 2] < 70) darkRing++;
              }
            }
            if (darkRing < 20) { rej.dark++; continue; }

            const centerX = Math.round((minX + maxX) / 2);
            const centerY = Math.round((minY + maxY) / 2);

            validIcons.push({
              minX, minY, maxX, maxY,
              boxW, boxH,
              redInside,
              borderRatio: Math.round(borderRatio * 100),
              whitePixels: region.size,
              centerX, centerY
            });
          }

          let canvasRect = getCanvasRect();
          if (!canvasRect) {
            resolve({ whiteRegionCount: whiteRegions.length, validCount: validIcons.length, targets: [], error: 'no canvas' });
            return;
          }
          // A canvas whose backing store or CSS box is still 0 makes the scale infinite
          // and silently drops every target. Fall back to the screenshot size (1:1).
          if (!canvasRect.canvasW || !canvasRect.canvasH || !canvasRect.width || !canvasRect.height) {
            canvasRect = {
              top: 0, left: 0, width: w, height: h,
              canvasW: w, canvasH: h
            };
          }

          const targets = validIcons.map(icon => {
          const canvasPos = screenshotToCanvas(icon.centerX, icon.centerY, canvasRect);
          return {
            screenshotX: icon.centerX,
            screenshotY: icon.centerY,
            canvasX: canvasPos.x,
            canvasY: canvasPos.y,
            boxW: icon.boxW,
            boxH: icon.boxH,
            boxSize: `${icon.boxW}x${icon.boxH}`,
            redInside: icon.redInside,
            borderRatio: icon.borderRatio
          };
        });

        const canvasTargets = targets.filter(t =>
          t.canvasX >= 0 && t.canvasX <= canvasRect.canvasW &&
          t.canvasY >= 0 && t.canvasY <= canvasRect.canvasH
        );

          resolve({
            whiteRegionCount: whiteRegions.length,
            validCount: validIcons.length,
            rej,
            screenshot: [w, h],
            targets: canvasTargets
          });
        } catch (e) {
          reject(e);
        }
      };
      img.src = dataUrl;
    });
  }

  // Sample a polyline every `stepPx` so the cursor sweeps smoothly instead of jumping
  // between icons: the game samples the cursor position while the button is held.
  function densify(points, stepPx = 8) {
    if (points.length < 2) return points;
    const out = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / stepPx));
      for (let k = 1; k <= n; k++) {
        out.push({
          x: Math.round(a.x + (b.x - a.x) * k / n),
          y: Math.round(a.y + (b.y - a.y) * k / n),
        });
      }
    }
    return out;
  }

  // Adds a smooth perpendicular wobble that fades at both ends (so the gesture still
  // starts and ends on an icon) plus a few weighted points so the cursor hesitates
  // instead of gliding at constant speed. Both are what makes the sweep stop looking
  // like a mathematical interpolation.
  function humanizePath(points, jitterPx = 5) {
    if (points.length < 3) return points;
    const D = [0];
    for (let i = 1; i < points.length; i++) {
      D.push(D[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
    }
    const total = D[D.length - 1] || 1;
    const phase = Math.random() * Math.PI * 2;
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const t = D[i] / total;
      const taper = Math.sin(t * Math.PI);
      if (i === 0 || i === points.length - 1) {
        out.push({ x: p.x, y: p.y, w: 1 });
        continue;
      }
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const wob = Math.sin(t * total * 0.012 + phase) * jitterPx * taper;
      out.push({
        x: Math.round(p.x - (dy / len) * wob),
        y: Math.round(p.y + (dx / len) * wob),
        w: 1,
      });
    }
    const pauses = 2 + Math.floor(Math.random() * 2);
    for (let k = 0; k < pauses; k++) {
      const at = 2 + Math.floor(Math.random() * Math.max(1, out.length - 4));
      if (out[at]) out[at].w = 4 + Math.random() * 8;
    }
    return out;
  }

  // How often a 'mixed' cycle should sweep. Drifts from the low to the high bound as the
  // session advances, plus a little noise, so the mix is never the same constant.
  function dragChanceNow() {
    const span = sessionEndsAt - sessionStartedAt;
    const t = span > 0 ? Math.min(1, Math.max(0, (Date.now() - sessionStartedAt) / span)) : 0;
    const base = CONFIG.mixedDragChanceMin + (CONFIG.mixedDragChanceMax - CONFIG.mixedDragChanceMin) * t;
    return Math.min(0.9, Math.max(0.1, base + (Math.random() - 0.5) * 0.15));
  }

  async function clickAtCanvasPositions(targets) {
    const done = [];
    const canvas = document.querySelector('canvas');
    if (!canvas) return done;

    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / canvas.width;
    const scaleY = rect.height / canvas.height;

    const input = window.__SRToolkit?.input;
    if (!input) {
      return done;
    }

    // Resolve every target to client coordinates once, with its own jitter.
    const points = targets.map((t) => {
      const jx = Math.round((Math.random() - 0.5) * CONFIG.clickJitter * 2);
      const jy = Math.round((Math.random() - 0.5) * CONFIG.clickJitter * 2);
      return {
        x: Math.round(rect.left + t.canvasX * scaleX) + jx,
        y: Math.round(rect.top + t.canvasY * scaleY) + jy,
        t
      };
    });

    // Visit them by proximity (picking randomly among the 3 nearest) instead of in a
    // random order. Long hops force an impossible cursor speed, which is what makes
    // the hand look robotic; short hops also read as more human than teleporting.
    const ordered = [];
    const pool = [...points];
    let cur = input.position || { x: innerWidth / 2, y: innerHeight / 2 };
    while (pool.length) {
      const ranked = pool
        .map((p, i) => ({ p, i, d: Math.hypot(p.x - cur.x, p.y - cur.y) }))
        .sort((a, b) => a.d - b.d);
      // Usually take one of the 3 nearest; occasionally double back to a far item.
      // An always-optimal route is its own fingerprint.
      const pick = Math.random() < CONFIG.detourChance
        ? ranked[Math.floor(Math.random() * ranked.length)]
        : ranked[Math.floor(Math.random() * Math.min(3, ranked.length))];
      ordered.push(pick.p);
      pool.splice(pick.i, 1);
      cur = { x: pick.p.x, y: pick.p.y };
    }

    // Anti-bot: initial delay before the first click
    await new Promise(resolve => setTimeout(resolve, gap(CONFIG.preClickDelayMin, CONFIG.preClickDelayMax)));

    // 'mixed' alternates between one sweep and a click-by-click run: neither a pure
    // dragger nor a pure clicker, which is closer to how a person actually farms.
    const useDrag = CONFIG.collectMode === 'drag'
      || (CONFIG.collectMode === 'mixed' && Math.random() < dragChanceNow());
    if (useDrag && typeof input.drag === 'function') {      // Route pattern varies per cycle, the same way the click path does: a compact
      // nearest-neighbour tour, a left-to-right sweep, a top-to-bottom sweep, or a
      // straight shuffle. Always sweeping the same way is its own fingerprint.
      const route = ['tour', 'ltr', 'ttb', 'random'][Math.floor(Math.random() * 4)];
      const pts = ordered.map(q => ({ x: q.x, y: q.y }));
      if (route === 'ltr') pts.sort((a, b) => a.x - b.x || a.y - b.y);
      else if (route === 'ttb') pts.sort((a, b) => a.y - b.y || a.x - b.x);
      else if (route === 'random') {
        for (let i = pts.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pts[i], pts[j]] = [pts[j], pts[i]];
        }
      }

      const raw = densify(pts);
      // Arrive at the first icon before pressing: a press that teleports from the last
      // cursor position is both suspicious and may miss a hover-gated pickup.
      const dist0 = Math.hypot(raw[0].x - cur.x, raw[0].y - cur.y);
      await input.moveTo(raw[0].x, raw[0].y, Math.min(500, Math.max(90, Math.round(dist0 * 0.6))));
      let dist = Math.hypot(raw[0].x - cur.x, raw[0].y - cur.y);
      for (let i = 1; i < raw.length; i++) {
        dist += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
      }
      const path = humanizePath(raw, CONFIG.dragJitter);
      const duration = Math.min(
        CONFIG.dragMaxMs,
        Math.max(CONFIG.dragMinMs, Math.round(dist / CONFIG.dragSpeed))
      );
      const ok = await input.drag(path, duration);
      if (ok) {
        stats.collected += ordered.length;
        usedDragThisCycle = true;
        for (const q of ordered) done.push(`${q.t.canvasX},${q.t.canvasY}`);
      }
      return done;
    }

    // One longer pause at a random point in the run, so its total length varies
    // (roughly 40-55 s) instead of being a near-constant ~40 s.
    const pauseAt = Math.random() < CONFIG.runPauseChance
      ? Math.floor(Math.random() * ordered.length)
      : -1;

    for (let i = 0; i < ordered.length; i++) {
      // Stop is asynchronous: without this the burst keeps clicking for up to a minute
      // after the user presses Stop (or the tab is hidden, or the session cap hits).
      if (!running || !isTabVisible || Date.now() >= sessionEndsAt) {
        break;
      }
      const p = ordered[i];
      const t = p.t;

      // Cursor speed is derived from the distance, not from the click interval:
      // ~0.5-0.9 ms per pixel lands around 1100-2000 px/s, inside human range.
      const dist = Math.hypot(p.x - cur.x, p.y - cur.y);
      cur = { x: p.x, y: p.y };
      const travel = Math.round(dist * (0.5 + Math.random() * 0.4));
      const moveMs = Math.min(CONFIG.moveMaxMs, Math.max(CONFIG.moveMinMs, travel));

      const t0 = performance.now();
      await input.moveTo(p.x, p.y, moveMs);

      if (await input.click(p.x, p.y)) {
        stats.collected++;
        done.push(`${t.canvasX},${t.canvasY}`);
      }

      // Pause between clicks, on top of the travel time. Occasional long pause so the
      // timing distribution has the heavy tail a human has, instead of being uniform.
      let pause = gap(CONFIG.clickDelayMin, CONFIG.clickDelayMax);
      if (Math.random() < CONFIG.distractionChance) {
        pause += gap(CONFIG.distractionMin, CONFIG.distractionMax);
      }
      const rest = pause - (performance.now() - t0 - moveMs);
      if (rest > 5) await new Promise(resolve => setTimeout(resolve, rest));

      if (i === pauseAt) {
        const extra = gap(CONFIG.runPauseMin, CONFIG.runPauseMax);
        await new Promise(resolve => setTimeout(resolve, extra));
      }
    }
    return done;
  }

  async function collectCycle() {
    if (!running || !CONFIG.enabled) return;
    if (!isTabVisible) {
      // Silently returning here looked exactly like "the module does nothing".
      lastError = 'paused: the game tab is in the background';
      return;
    }

    // Sometimes a human just does not notice the items. Skip the whole run.
    if (Math.random() < CONFIG.skipCycleChance) {
      return;
    }

    try {
      const response = await capture('jpeg');
      if (!response) {
        lastError = 'capture returned nothing';
        errStreak++;
        return;
      }
      if (response.error) {
        lastError = `capture failed: ${response.error}`;
        errStreak++;
        return;
      }

      let result = await analyzeScreenshot(response.dataUrl);
      errStreak = 0;

      // JPEG's 4:2:0 chroma subsampling softens the thin white border of the icon, so a
      // frame that finds nothing gets a lossless re-check before we call the field empty.
      // Only on the first empty cycle and then every 4th: a genuinely empty map must not
      // pay a PNG capture on every single cycle.
      if (result.targets.length === 0) {
        zeroStreak++;
        // When the user pinned PNG the fast path was already lossless, so a second
        // capture would be the identical image.
        const alreadyLossless = window.__SRToolkit?.captureFormat === 'png';
        if (!alreadyLossless && (zeroStreak === 1 || zeroStreak % 4 === 0)) {
          const lossless = await capture('png');
          if (lossless && !lossless.error) {
            const retry = await analyzeScreenshot(lossless.dataUrl);
            if (retry.targets.length > 0) { result = retry; zeroStreak = 0; }
          }
        }
      } else {
        zeroStreak = 0;
      }

      stats.lastFound = result.targets.length;

      // Keep the calibration view in sync with what was just detected (and never let
      // a stale overlay survive a clear).
      if (liveOverlay && window.__SRToolkit?.hasOverlay('meat')) {
        drawOverlay(result.targets);
      } else {
        liveOverlay = false;
      }


      if (result.targets.length > 0) {
        // Anti-bot: skip positions clicked too many times in a row
        const filteredTargets = result.targets.filter(t => {
          const posKey = `${t.canvasX},${t.canvasY}`;
          let recentCount = 0;
          for (const cycle of clickHistory) {
            if (cycle.includes(posKey)) recentCount++;
          }
          if (recentCount >= MAX_REPEATS) {
            return false;
          }
          return true;
        });

        if (filteredTargets.length === 0) {
          stats.cycles++;
          return;
        }

        // Click a random 85-100% of the icons on screen. Shuffle first so the ones
        // left out vary between cycles instead of always being the bottom rows.
        const pool = [...filteredTargets];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        const ratio = CONFIG.clickRatioMin + Math.random() * (CONFIG.clickRatioMax - CONFIG.clickRatioMin);
        const want = Math.max(1, Math.round(pool.length * ratio));
        const toClick = pool.slice(0, Math.min(want, pool.length, CONFIG.maxClicksPerCycle));


        // Record only the positions that were actually clicked. The burst can abort
        // mid-way (Stop, hidden tab, session cap) and marking the rest as done would
        // block them for the next MAX_HISTORY cycles without ever clicking them.
        const clicked = await clickAtCanvasPositions(toClick);
        if (clicked.length) {
          clickHistory.push(clicked);
          if (clickHistory.length > MAX_HISTORY) clickHistory.shift();
        }
      }

      stats.cycles++;
    } catch (e) {
      // A failed decode or click used to vanish here, leaving the run looking empty.
      lastError = String((e && e.message) || e);
      errStreak++;
    }
  }

  // After a reload the camera sits on the base. Closed loop: find the meat bubbles, and
  // drag the map until their centre sits near the middle of the screen (the vineyards are
  // to the right of the base, so with too few bubbles in view it drags left).
  async function goToVineyards() {
    const input = window.__SRToolkit?.input;
    if (!input || typeof input.drag !== 'function') return;
    for (let i = 0; i < 14; i++) {
      const shot = await capture('jpeg');
      if (!shot || shot.error) return;
      const res = await analyzeScreenshot(shot.dataUrl);
      const t = res.targets;
      let dx = -innerWidth * 0.4, dy = 0;
      if (t.length >= 3) {
        const sx = innerWidth / res.screenshot[0], sy = innerHeight / res.screenshot[1];
        const cx = t.reduce((a, q) => a + q.screenshotX, 0) / t.length * sx;
        const cy = t.reduce((a, q) => a + q.screenshotY, 0) / t.length * sy;
        dx = innerWidth * 0.45 - cx; dy = innerHeight * 0.45 - cy;
        if (t.length >= 8 && Math.hypot(dx, dy) < 100) return;
      }
      const len = Math.hypot(dx, dy), maxLen = innerWidth * 0.45;
      if (len > maxLen) { dx *= maxLen / len; dy *= maxLen / len; }
      const x0 = innerWidth * 0.5 - dx / 2, y0 = innerHeight * 0.5 - dy / 2;
      const raw = densify([{ x: x0, y: y0 }, { x: x0 + dx, y: y0 + dy }]);
      await input.moveTo(raw[0].x, raw[0].y, 400);
      await input.drag(humanizePath(raw, 3), 1000);
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  function start() {
    if (running) return;
    running = true; window.__srOwner = 'meat';
    stopReason = '';
    errStreak = 0;
    zeroStreak = 0;
    usedDragThisCycle = false;
    const my = ++loopToken;
    lastError = '';
    // Round 1 starts now; the schedule (roundDurationsMs) decides each round's length.
    const planned = Array.isArray(CONFIG.roundDurationsMs) ? CONFIG.roundDurationsMs.length : 0;
    roundsLeft = Math.max(0, Math.floor(Math.max(CONFIG.rounds || 1, planned)) - 1);
    // With a total budget the deadline owns the stop, so the round count is open-ended:
    // a 4 h session runs as many rounds as fit instead of the two it used to.
    totalEndsAt = CONFIG.totalMs > 0 ? Date.now() + CONFIG.totalMs : 0;
    if (totalEndsAt) roundsLeft = 9999;
    roundNo = 1; breakUntil = 0;
    beginRound();
    window.__SRToolkit?.show(true);

    if (!isTabVisible) {
      lastError = 'cannot start: the game tab is in the background';
      return;
    }

    // A human opens the game, looks around and collects later - not on the same tick.
    const wait = gap(CONFIG.startDelayMin, CONFIG.startDelayMax);
    nextCollectionTime = Date.now() + wait;
    armTimer(my, wait);
  }

  // Anti-bot: pause/resume based on tab visibility
  document.addEventListener('visibilitychange', () => {
    isTabVisible = !document.hidden;
    if (running) {
      if (isTabVisible) {
        if (!window.__meatTimeout) runLoop(loopToken);
      } else {
        // The countdown is dead while hidden; clear it so the HUD does not keep
        // showing a timer that already expired.
        nextCollectionTime = null;
        if (window.__meatTimeout) {
          clearTimeout(window.__meatTimeout);
          window.__meatTimeout = null;
        }
      }
    }
  });

  // Picks the length of the current round (random between min and max, so min = max
  // gives an exact duration) and restarts the drift clock.
  function beginRound() {
    const plan = CONFIG.roundDurationsMs;
    const fixed = Array.isArray(plan) ? plan[roundNo - 1] : undefined;
    const lo = CONFIG.sessionMinMs, hi = Math.max(lo, CONFIG.sessionMaxMs);
    let len = Number.isFinite(fixed) && fixed > 0
      ? fixed
      : lo + Math.random() * (hi - lo);
    // The last round is trimmed so the session never runs past its budget.
    if (totalEndsAt) len = Math.max(0, Math.min(len, totalEndsAt - Date.now()));
    sessionEndsAt = Date.now() + len;
    sessionStartedAt = Date.now();
  }

  function stop(reason) {
    breakUntil = 0;
    running = false; if (window.__srOwner === 'meat') window.__srOwner = null;
    if (reason === 'session cap reached' || reason === 'session complete') window.__srFinish?.('meat');
    loopToken++; // invalidate any callback that is already queued
    stopReason = reason || '';
    if (window.__meatTimeout) clearTimeout(window.__meatTimeout);
    window.__meatTimeout = null;
    clickHistory.length = 0;
    nextCollectionTime = null;
  }

  // One run at a time: the next one is scheduled only after this one finishes, so a
  // 40 s clicking burst can never overlap with the following cycle.
  async function runLoop(my) {
    if (!running || my !== loopToken) return;
    // A cycle is already in flight: it owns the chain and reschedules when it ends.
    if (cycleBusy) return;
    nextCollectionTime = null; // the countdown is over; the run is starting now
    if (breakUntil && breakUntil > Date.now()) {
      // Woken early (e.g. the tab became visible again): keep resting.
      armTimer(my, breakUntil - Date.now());
      return;
    }
    if (!breakUntil && Date.now() >= sessionEndsAt) {
      const rest = CONFIG.roundPauseMinMs + Math.random() * Math.max(0, CONFIG.roundPauseMaxMs - CONFIG.roundPauseMinMs);
      const room = totalEndsAt ? totalEndsAt - Date.now() : Infinity;
      // A break that leaves no room for a real round is not worth taking: end here.
      if (roundsLeft > 0 && room - rest >= (totalEndsAt ? CONFIG.minRoundMs : 0)) {
        // Round finished: rest, then start the next one. The timer wakes the loop at the
        // end of the break, which begins the new round with the usual start delay.
        roundsLeft--; roundNo++;
        breakUntil = Date.now() + rest;
        nextCollectionTime = null;
        armTimer(my, rest);
        return;
      }
      stop('session complete');
      return;
    }
    if (breakUntil) {
      // Break over: new round, with the same idle start as a fresh session.
      breakUntil = 0;
      beginRound();
      const wait = gap(CONFIG.startDelayMin, CONFIG.startDelayMax);
      nextCollectionTime = Date.now() + wait;
      armTimer(my, wait);
      return;
    }
    cycleBusy = true;
    lastError = '';
    try {
      await collectCycle();
    } finally {
      cycleBusy = false;
    }
    if (!running) return;
    scheduleNext(loopToken);
  }

  function scheduleNext(my) {
    if (!running || my !== loopToken) return;
    // Idle gap after the previous run finished. Drag cycles are slower and more
    // suspicious, so they wait 30-40 s instead of the 6-10 s used after clicks.
    let min = CONFIG.minDelay, max = CONFIG.maxDelay;
    if (usedDragThisCycle) { min = CONFIG.dragMinDelay; max = CONFIG.dragMaxDelay; }
    usedDragThisCycle = false;
    // A failing capture backs off instead of stopping the run: the user owns Stop, and
    // a transient capture hiccup must never end a session on its own.
    // Capped so a capture that never recovers still retries every ~10x the normal gap.
    const delay = gap(min, max) * (1 + Math.min(errStreak, 10));
    nextCollectionTime = Date.now() + delay;
    armTimer(my, delay);
  }

  // Arms the single loop timer, clearing any timer left over from the previous run.
  // A forgotten start-delay timer would otherwise fire during the idle gap and start an
  // extra cycle next to the one already scheduled.
  function armTimer(my, delay) {
    if (window.__meatTimeout) clearTimeout(window.__meatTimeout);
    window.__meatTimeout = setTimeout(() => runLoop(my), delay);
  }

  // Capture with the HUD and overlays hidden. captureVisibleTab photographs the page,
  // so anything of ours on screen ends up inside the screenshot and poisons detection.
  async function capture(format) {
    const hud = window.__SRToolkit;
    return hud
      ? hud.captureClean({ format })
      : chrome.runtime.sendMessage({ type: 'CAPTURE_SCREENSHOT', format });
  }

  // Draws the detection result over the page. The overlay is wiped by every capture,
  // so this must be re-run after each cycle to keep the live view current.
  function drawOverlay(targets) {
    lastTargets = targets;
    const hud = window.__SRToolkit;
    const canvas = document.querySelector('canvas');
    if (!hud || !canvas) return;

    const o = hud.mountOverlay('meat');
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / canvas.width;
    const scaleY = rect.height / canvas.height;

    const g = o.getContext('2d');
    g.clearRect(0, 0, o.width, o.height);
    g.strokeStyle = '#4fc3f7';
    g.lineWidth = 2;
    targets.forEach(t => {
      const x = rect.left + t.canvasX * scaleX;
      const y = rect.top + t.canvasY * scaleY;
      const w = t.boxW * scaleX;
      const h = t.boxH * scaleY;
      // Colour by confidence: green >= 70, yellow >= 40, red < 40
      const conf = confidence(t);
      g.strokeStyle = conf >= 70 ? '#4ade80' : conf >= 40 ? '#fbbf24' : '#f87171';
      g.strokeRect(x - w / 2, y - h / 2, w, h);
      // Click point
      g.fillStyle = '#ff5252';
      g.fillRect(x - 2, y - 2, 4, 4);
    });

    g.fillStyle = 'rgba(0,0,0,.75)';
    g.fillRect(10, 10, 260, 34);
    g.fillStyle = '#4fc3f7';
    g.font = 'bold 15px system-ui, sans-serif';
    g.fillText(`Meat: ${targets.length} icon(s) detected`, 20, 33);
  }

  // Calibration mode: detect once and keep the overlay updated on every cycle.
  // Every failure path throws with a reason: returning 0 silently makes a broken
  // capture look exactly like a screen with no icons on it.
  async function calibrate() {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('no game canvas in this frame');

    // Set before the capture so the verbose diagnostics run for this pass.
    liveOverlay = true;
    // Calibration is a diagnostic, not a hot path: always lossless, even though the
    // normal cycles use the faster JPEG capture.
    const response = await capture('png');
    if (!response) throw new Error('capture returned nothing');
    if (response.error) throw new Error(`capture failed: ${response.error}`);

    const result = await analyzeScreenshot(response.dataUrl);
    drawOverlay(result.targets);
    if (result.targets.length) return result.targets.length;
    // Nothing found: say why instead of a bare 0 (white boxes seen / rejected by reason).
    const r = result.rej || {};
    const parts = Object.entries(r).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(' ');
    return `0 found · ${result.whiteRegionCount} white · ${parts || 'none rejected'}`;
  }

  // Diagnostic dump: lossless frame + analysis JSON (config, reject reasons, targets).
  async function exportFrame() {
    const response = await capture('png');
    if (!response || response.error) throw new Error((response && response.error) || 'capture returned nothing');
    const result = await analyzeScreenshot(response.dataUrl);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const save = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
    save(response.dataUrl, `sr-meat-${stamp}.png`);
    const blob = new Blob([JSON.stringify({ at: stamp, viewport: [innerWidth, innerHeight, devicePixelRatio], cfg: CONFIG, result }, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    save(url, `sr-meat-${stamp}.json`);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return result.targets.length;
  }

  // Deep merge so nested config objects (e.g. whiteThreshold) are not replaced wholesale.
  function applyConfig(patch) {
    for (const [key, value] of Object.entries(patch)) {
      const current = CONFIG[key];
      if (current && typeof current === 'object' && !Array.isArray(current) &&
          value && typeof value === 'object' && !Array.isArray(value)) {
        Object.assign(current, value);
      } else {
        CONFIG[key] = value;
      }
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // Frames without the game canvas must not answer at all: chrome.tabs.sendMessage
    // resolves with the FIRST response, so a canvas-less frame replying {n:0} hides the
    // real calibration result from the frame that owns the game.
    if (!document.querySelector('canvas')) return;
    switch (msg.type) {
      case 'MEAT_STATUS':
        sendResponse({ running, stats, nextCollectionTime, isTabVisible, error: lastError,
          leftMs: running ? Math.max(0, sessionEndsAt - Date.now()) : 0, cal: lastCal,
          cfg: CONFIG, captureErrors: window.__SRToolkit?.captureStats?.errors || 0 });
        break;
      case 'MEAT_TOGGLE':
        running ? stop() : start();
        sendResponse({ running });
        break;
      case 'MEAT_START':
        start();
        sendResponse({ ok: true, running });
        break;
      case 'STOP_ALL':
        stop('stopped (hotkey)');
        break;
      case 'MEAT_STOP':
        stop();
        sendResponse({ ok: true, running });
        break;
      case 'MEAT_CONFIG':
        applyConfig(msg.config || {});
        // Persisted, not just applied: a page reload used to drop every choice back to
        // the defaults, and with autostart on the module then ran with settings the user
        // never picked. The storage write merges so one field cannot wipe the others.
        chrome.storage.local.get(['meatConfig'], ({ meatConfig }) => {
          chrome.storage.local.set({ meatConfig: { ...(meatConfig || {}), ...(msg.config || {}) } });
        });
        sendResponse({ ok: true, cfg: CONFIG });
        break;
      case 'MEAT_CALIBRATE':
        calibrateTracked()
          .then(n => sendResponse({ n }))
          .catch(e => {
            sendResponse({ n: 0, error: String(e) });
          });
        return true;
    }
  });

  // Keeps the last calibration count so the popup can show how many icons were detected,
  // and returns the original value/reason unchanged to the caller.
  const calibrateTracked = () => Promise.resolve(calibrate()).then(
    (n) => { lastCal = typeof n === 'number' ? n : null; return n; },
    (e) => { lastCal = null; throw e; });

  // Register into the shared in-page HUD so both modules are controllable
  // without the toolbar popup (needed in fullscreen).
  window.__SRToolkit?.register({
    id: 'meat',
    label: 'Meat',
    getStatus() {
      const base = `${stats.collected}c · ${stats.cycles}cy`;
      const left = window.__SRToolkit?.fmtLeft;
      if (running) {
        if (breakUntil > Date.now()) {
          const br = left ? left(breakUntil - Date.now()) : `${Math.ceil((breakUntil - Date.now()) / 60000)}m`;
          return { running, text: `${base} · break ${br} · round ${roundNo}` };
        }
        const leftTxt = left ? left(sessionEndsAt - Date.now())
          : `${Math.max(0, Math.ceil((sessionEndsAt - Date.now()) / 60000))}m`;
        if (nextCollectionTime) {
          const secs = Math.max(0, Math.ceil((nextCollectionTime - Date.now()) / 1000));
          return { running, text: `${base} · ${secs}s · ${leftTxt}` };
        }
        return { running, text: `${base} · ${leftTxt} left` };
      }
      return { running, text: stopReason ? `${base} · ${stopReason}` : base };
    },
    toggle() { running ? stop() : start(); },
    calibrate() { return calibrateTracked(); },
    exportFrame() { return exportFrame(); },
    redraw() { if (liveOverlay) drawOverlay(lastTargets); }
  });

  // Autostart only in the frame that owns the game canvas: the manifest injects into
  // every frame, and each one would otherwise run its own capture/click loop.
  chrome.storage.local.get(['meatAutoStart', 'meatConfig'], ({ meatAutoStart, meatConfig }) => {
    // The stored settings must be in place before the module can start, or autostart
    // begins a session with the defaults (e.g. the click mode) the user never chose.
    if (meatConfig && typeof meatConfig === 'object') applyConfig(meatConfig);
    if (!meatAutoStart) return;
    let tries = 0;
    const go = () => { if (running) return; if (window.__srOwner || !window.__srTurn?.('meat')) setTimeout(go, 5000); else { goToVineyards().catch(() => {}).then(() => { if (!running) start(); }); } };
    const arm = () => { if (document.querySelector('canvas')) { const delay = 3 * 60000 + Math.random() * 4 * 60000; setTimeout(go, delay); } else if (++tries < 60) setTimeout(arm, 500); };
    arm();
  });

})();
