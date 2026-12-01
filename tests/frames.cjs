// Deterministic synthetic frames for the detector regression tests.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function base(w, h, seed) {
  const r = rng(seed), d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const n = r() * 26;
    d[i * 4] = 48 + n; d[i * 4 + 1] = 96 + n; d[i * 4 + 2] = 52 + n; d[i * 4 + 3] = 255;
  }
  return { d, r };
}
function rect(d, w, x0, y0, bw, bh, R, G, B) {
  for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) {
    const q = (y * w + x) * 4;
    d[q] = R; d[q + 1] = G; d[q + 2] = B; d[q + 3] = 255;
  }
}

// Real bubbles are a white card with a DARK outline and a coloured icon in the middle.
// Both collectors reject a white card without that outline (meat: darkRing >= 20,
// resources: ring >= 40% of the perimeter), so a faithful fixture must draw it.
// Real frame measured (1318x631): 46x48 card, ~370 red px, ~240 dark px in a 3px box.
function card(d, w, x, y, bw, bh) {
  rect(d, w, x, y, bw, bh, 40, 38, 36);            // dark outline
  rect(d, w, x + 2, y + 2, bw - 4, bh - 4, 248, 248, 248); // white card
}

function meatBubble(d, w, x, y, bw = 46, bh = 48) {
  card(d, w, x, y, bw, bh);
  const n = Math.max(20, Math.round((bw - 4) * 0.5)); // 21px icon -> ~440 red px
  rect(d, w, x + ((bw - n) >> 1), y + ((bh - n) >> 1), n, n, 198, 48, 44);
}

const RES_COLORS = { meat: [220, 40, 40], wood: [150, 95, 45], gold: [220, 190, 40], stone: [150, 150, 150] };

function resBubble(d, w, x, y, bw = 64, bh = 68, type = 'gold') {
  card(d, w, x, y, bw, bh);
  const iw = Math.max(16, Math.round((bw - 4) * 0.42));
  const ih = Math.max(16, Math.round((bh - 4) * 0.42));
  const c = RES_COLORS[type] || RES_COLORS.gold;
  rect(d, w, x + ((bw - iw) >> 1), y + ((bh - ih) >> 1), iw, ih, c[0], c[1], c[2]);
}

module.exports = { rng, base, rect, card, meatBubble, resBubble, RES_COLORS };
