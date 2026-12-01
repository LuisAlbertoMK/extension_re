// Two things the real frame (sr-res-2026-12-01T15-20-26) exposed:
//  - a building whose bubble shows "Zz" is IDLE, not stone: it must still be clicked
//    (assigning a worker is the point) but labelled correctly;
//  - a card cut by the wall leaves a smaller box that still passes the colour test, and
//    that inflated 12 buildings into 14 detections.
const shim = require('./shim.cjs');
const { base, rect, card } = require('./frames.cjs');

const W = 1318, H = 687;

function scene() {
  const { d } = base(W, H, 33);
  // Three solid stone cards (the reference) and one idle card with a thin "Zz" glyph.
  const solid = [[200, 200], [300, 200], [400, 200]];
  solid.forEach(([x, y]) => {
    card(d, W, x, y, 46, 48);
    rect(d, W, x + 12, y + 13, 22, 22, 150, 150, 150);
  });
  card(d, W, 500, 200, 46, 48);
  // "Zz": two thin light-grey strokes, nothing solid in the middle.
  rect(d, W, 512, 218, 6, 3, 200, 200, 200);
  rect(d, W, 518, 224, 6, 3, 200, 200, 200);
  rect(d, W, 528, 232, 8, 3, 205, 205, 205);
  // A fragment of a card cut by the wall: half the size, still a white card with a blob.
  card(d, W, 600, 200, 22, 20);
  rect(d, W, 604, 204, 12, 12, 150, 150, 150);
  return { width: W, height: H, _data: d };
}

const T = shim.load('resources.js', '{ detect, CFG }', (sb) => {
  sb.innerWidth = W; sb.innerHeight = H;
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png' };
});

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

const r = T.detect(scene());
const near = (x) => r.items.find(i => Math.abs(i.x - x) < 20 && Math.abs(i.y - 200) < 40);
assert(!!near(223) && near(223).type === 'stone', `a solid stone card is stone (${near(223) && near(223).type})`);
assert(!!near(523) && near(523).type === 'idle', `an idle card is labelled idle (${near(523) && near(523).type})`);
assert(!r.items.some(i => Math.abs(i.x - 611) < 30 && i.w < 30), 'a card fragment is not a bubble');
assert(r.items.length === 4, `four cards, four bubbles (${r.items.length})`);
