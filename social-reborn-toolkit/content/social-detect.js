// social-detect.js: pure pixel detectors for the Social helper and the dialog guard.
// Everything takes RGBA data `d` of a W x H screenshot and returns screenshot pixels.
(() => {
  'use strict';
  if (window.__SRDetect) return;

  const dec = (b64) => {
    const s = atob(b64);
    const a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  };
  let tpl = null;
  function templates() {
    if (tpl) return tpl;
    const T = window.__SRTemplates || {};
    tpl = {};
    for (const k of Object.keys(T)) {
      tpl[k] = { w: T[k].w, h: T[k].h, g: dec(T[k].g), m: T[k].m ? dec(T[k].m) : null };
    }
    return tpl;
  }

  const px = (d, W, x, y) => (y * W + x) * 4;

  // Connected components (4-neighbour) of the pixels where test(r,g,b) is true.
  function comps(d, W, H, test, box) {
    const x0 = Math.max(0, Math.floor(box.x0)), y0 = Math.max(0, Math.floor(box.y0));
    const x1 = Math.min(W, Math.ceil(box.x1)), y1 = Math.min(H, Math.ceil(box.y1));
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return [];
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const out = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (seen[i]) continue;
        const p = ((y + y0) * W + (x + x0)) * 4;
        if (!test(d[p], d[p + 1], d[p + 2])) continue;
        let sp = 0, n = 0, minX = x, maxX = x, minY = y, maxY = y;
        stack[sp++] = i; seen[i] = 1;
        while (sp) {
          const c = stack[--sp];
          const cx = c % w, cy = (c / w) | 0;
          n++;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          const nb = [cx > 0 ? c - 1 : -1, cx < w - 1 ? c + 1 : -1, cy > 0 ? c - w : -1, cy < h - 1 ? c + w : -1];
          for (let k = 0; k < 4; k++) {
            const j = nb[k];
            if (j < 0 || seen[j]) continue;
            const pp = ((((j / w) | 0) + y0) * W + ((j % w) + x0)) * 4;
            if (test(d[pp], d[pp + 1], d[pp + 2])) { seen[j] = 1; stack[sp++] = j; }
          }
        }
        out.push({ x: minX + x0, y: minY + y0, w: maxX - minX + 1, h: maxY - minY + 1, n });
      }
    }
    return out;
  }

  const isCream = (r, g, b) => r >= 235 && g >= 215 && b >= 150 && b <= 225 && r - b >= 25;
  const isLavender = (r, g, b) => r >= 200 && r <= 242 && g >= 200 && g <= 242 && b >= 215 && b <= 252
    && b - r >= 6 && b - r <= 30 && Math.abs(r - g) <= 10;
  const isOrange = (r, g, b) => r >= 170 && g >= 100 && g <= 205 && b <= 130 && r - g >= 38 && r - b >= 70;
  const isRed = (r, g, b) => r >= 170 && g <= 70 && b <= 70;

  // A parchment dialog fills the middle of the screen. Fraction of cream pixels there.
  function creamFraction(d, W, H) {
    const x0 = Math.round(W * 0.3), x1 = Math.round(W * 0.7);
    const y0 = Math.round(H * 0.15), y1 = Math.round(H * 0.85);
    let n = 0, t = 0;
    for (let y = y0; y < y1; y += 3) {
      for (let x = x0; x < x1; x += 3) {
        const p = px(d, W, x, y);
        if (isCream(d[p], d[p + 1], d[p + 2])) n++;
        t++;
      }
    }
    return t ? n / t : 0;
  }
  const hasModal = (d, W, H) => creamFraction(d, W, H) >= 0.15;

  // Pale lavender "Aceptar" button (level-up and reward dialogs).
  function findAceptar(d, W, H) {
    if (!hasModal(d, W, H)) return null;
    const box = { x0: W * 0.25, y0: H * 0.4, x1: W * 0.75, y1: H * 0.97 };
    const c = comps(d, W, H, isLavender, box)
      .filter(o => o.w >= 90 && o.w <= 200 && o.h >= 22 && o.h <= 52 && o.n / (o.w * o.h) >= 0.3);
    if (!c.length) return null;
    c.sort((a, b) => b.n - a.n);
    const o = c[0];
    return { x: o.x + o.w / 2, y: o.y + o.h / 2, w: o.w, h: o.h };
  }

  // Orange "Ayudar a todos" capsule. A disabled one is grey, so it is simply not found.
  function findHelpAll(d, W, H) {
    const box = { x0: W * 0.2, y0: H * 0.1, x1: W * 0.8, y1: H * 0.7 };
    const c = comps(d, W, H, isOrange, box).filter(o => o.w >= 180 && o.h >= 22 && o.h <= 70);
    if (!c.length) return null;
    c.sort((a, b) => b.n - a.n);
    const o = c[0];
    return { x: o.x + o.w / 2, y: o.y + o.h / 2, w: o.w, h: o.h };
  }

  // Red round close button with a white cross, top-right of a dialog.
  function findCloseX(d, W, H) {
    const box = { x0: W * 0.25, y0: 0, x1: W * 0.95, y1: H * 0.5 };
    const c = comps(d, W, H, isRed, box).filter(o =>
      o.w >= 24 && o.w <= 46 && o.h >= 24 && o.h <= 46 && Math.abs(o.w - o.h) <= 5 && o.n >= 350 && o.n <= 1200);
    if (!c.length) return null;
    // the close button is the right-most, highest one
    c.sort((a, b) => (b.x - b.y) - (a.x - a.y));
    const o = c[0];
    return { x: o.x + o.w / 2, y: o.y + o.h / 2 };
  }

  // Normalised cross-correlation of a grayscale template, coarse then fine.
  function gray(d, W, H) {
    const g = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    return g;
  }
  function ncc(g, W, H, t, box, step) {
    const pts = [];
    for (let ty = 0; ty < t.h; ty += 2) {
      for (let tx = 0; tx < t.w; tx += 2) {
        const i = ty * t.w + tx;
        if (!t.m || t.m[i]) pts.push(tx, ty, t.g[i]);
      }
    }
    const n = pts.length / 3;
    let ma = 0;
    for (let i = 0; i < n; i++) ma += pts[i * 3 + 2];
    ma /= n;
    let va = 0;
    for (let i = 0; i < n; i++) { const a = pts[i * 3 + 2] - ma; va += a * a; }
    if (va < 1) return { x: 0, y: 0, score: -1 };
    const sa = Math.sqrt(va);
    const score = (ox, oy) => {
      let mb = 0;
      for (let i = 0; i < n; i++) mb += g[(oy + pts[i * 3 + 1]) * W + ox + pts[i * 3]];
      mb /= n;
      let vb = 0, cv = 0;
      for (let i = 0; i < n; i++) {
        const a = pts[i * 3 + 2] - ma, b = g[(oy + pts[i * 3 + 1]) * W + ox + pts[i * 3]] - mb;
        vb += b * b; cv += a * b;
      }
      return vb < 1 ? -1 : cv / (sa * Math.sqrt(vb));
    };
    const xa = Math.max(0, Math.floor(box.x0)), ya = Math.max(0, Math.floor(box.y0));
    const xb = Math.min(W - t.w, Math.floor(box.x1 - t.w)), yb = Math.min(H - t.h, Math.floor(box.y1 - t.h));
    let best = { x: 0, y: 0, score: -1 };
    for (let y = ya; y <= yb; y += step) {
      for (let x = xa; x <= xb; x += step) {
        const s = score(x, y);
        if (s > best.score) best = { x, y, score: s };
      }
    }
    if (best.score < 0) return best;
    const bx = best.x, by = best.y;
    for (let y = Math.max(ya, by - step); y <= Math.min(yb, by + step); y++) {
      for (let x = Math.max(xa, bx - step); x <= Math.min(xb, bx + step); x++) {
        const s = score(x, y);
        if (s > best.score) best = { x, y, score: s };
      }
    }
    return best;
  }

  // The little tab that shows / hides the bottom panel: arrow up = panel hidden,
  // arrow down = panel shown.
  function findArrow(d, W, H) {
    const T = templates();
    if (!T.arrowUp || !T.arrowDown) return null;
    const g = gray(d, W, H);
    const box = { x0: 0, y0: H - 260, x1: W * 0.6, y1: H };
    const up = ncc(g, W, H, T.arrowUp, box, 2);
    const dn = ncc(g, W, H, T.arrowDown, box, 2);
    const best = up.score >= dn.score ? { ...up, state: 'closed', t: T.arrowUp } : { ...dn, state: 'open', t: T.arrowDown };
    if (best.score < 0.72) return null;
    return { state: best.state, score: best.score, x: best.x + best.t.w / 2, y: best.y + best.t.h / 2 };
  }

  // The Social icon in the bottom panel, and whether a red counter sits on it.
  function findSocial(d, W, H) {
    const T = templates();
    if (!T.social) return null;
    const g = gray(d, W, H);
    const box = { x0: W * 0.3, y0: H - 260, x1: W, y1: H };
    const m = ncc(g, W, H, T.social, box, 2);
    if (m.score < 0.75) return null;
    // badge window: top-right corner of the icon, a bit of slack all round
    const bx = { x0: m.x + 32, y0: Math.max(0, m.y - 6), x1: m.x + T.social.w + 8, y1: m.y + 30 };
    const badge = comps(d, W, H, isRed, bx).filter(o => o.w >= 9 && o.w <= 26 && o.h >= 9 && o.h <= 26 && o.n >= 60);
    return { x: m.x + T.social.w / 2, y: m.y + 30, score: m.score, badge: badge.length > 0 };
  }

  window.__SRDetect = { comps, creamFraction, hasModal, findAceptar, findHelpAll, findCloseX, findArrow, findSocial };
})();
