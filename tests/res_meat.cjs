// Meat is part of the resource collection. The user's taxonomy: crops = meat, and
// resources = meat + wood + gold + stone, so a meat bubble is a target like any other
// resource building instead of being ignored and left to the meat module.
const shim = require('./shim.cjs');
const { base, resBubble } = require('./frames.cjs');

const W = 1318, H = 687;

function scene() {
  const { d } = base(W, H, 21);
  resBubble(d, W, 150, 150, 46, 48, 'meat');
  resBubble(d, W, 250, 150, 46, 48, 'wood');
  resBubble(d, W, 350, 150, 46, 48, 'gold');
  resBubble(d, W, 450, 150, 46, 48, 'stone');
  return { width: W, height: H, _data: d };
}

const T = shim.load('resources.js', '{ detect, CFG }', (sb) => {
  sb.innerWidth = W; sb.innerHeight = H;
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false };
});

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

const r = T.detect(scene());
// Bubble centres: x + 23, y + 24.
const near = (cx) => r.items.find(i => Math.abs(i.x - cx) < 20 && Math.abs(i.y - 174) < 40);
assert(!!near(173) && near(173).type === 'meat', `a meat bubble is detected, not ignored (${near(173) && near(173).type})`);
assert(!!near(273) && near(273).type === 'wood', `wood is still detected (${near(273) && near(273).type})`);
assert(!!near(373) && near(373).type === 'gold', `gold is still detected (${near(373) && near(373).type})`);
assert(!!near(473) && near(473).type === 'stone', `stone is still detected (${near(473) && near(473).type})`);
assert(r.items.length === 4, `all four resource types are found (${r.items.length})`);
