// What the real frame (sr-res-2026-12-01T15-20-26) exposed, after the user counted
// exactly 12 resource buildings:
//  - a card cut by the wall leaves a smaller box that still passes the colour test, and
//    that inflated 12 buildings into 14 detections -> a fragment is not a bubble;
//  - a mine draws a solid DARK icon in the middle (it IS a resource and must be clicked),
//    while a card with no icon at all ("Zz") is idle and must be detected but NOT clicked.
const shim = require('./shim.cjs');
const { base, rect, card } = require('./frames.cjs');

const W = 1318, H = 687;

function scene() {
  const { d } = base(W, H, 33);
  // Three solid stone cards (the reference) with a grey blob in the middle.
  [[150, 150], [250, 150], [350, 150]].forEach(([x, y]) => {
    card(d, W, x, y, 46, 48);
    rect(d, W, x + 12, y + 13, 22, 22, 150, 150, 150);
  });
  // A mine: a solid DARK icon in the middle. Same shape as the real 284-298 dark px.
  card(d, W, 450, 150, 46, 48);
  rect(d, W, 462, 163, 22, 22, 18, 18, 18);
  // Idle: a thin light-grey "Zz" glyph, nothing solid in the middle.
  card(d, W, 550, 150, 46, 48);
  rect(d, W, 562, 168, 6, 3, 200, 200, 200);
  rect(d, W, 568, 174, 6, 3, 200, 200, 200);
  rect(d, W, 578, 182, 8, 3, 205, 205, 205);
  // A fragment of a card cut by the wall: half the size, still a white card with a blob.
  card(d, W, 650, 150, 22, 20);
  rect(d, W, 654, 154, 12, 12, 150, 150, 150);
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
const near = (x) => r.items.find(i => Math.abs(i.x - x) < 20 && Math.abs(i.y - 174) < 40);
assert(!!near(173) && near(173).type === 'stone', `a solid grey card is stone (${near(173) && near(173).type})`);
assert(!!near(473) && near(473).type === 'dark', `a solid dark icon is a mine, not idle (${near(473) && near(473).type})`);
assert(!!near(573) && near(573).type === 'idle', `a card with no icon is idle (${near(573) && near(573).type})`);
assert(!r.items.some(i => Math.abs(i.x - 661) < 30 && i.w < 30), 'a card fragment is not a bubble');
assert(r.items.length === 5, `five real cards, five bubbles (${r.items.length})`);
