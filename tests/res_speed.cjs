// How long one detection takes at the real viewport, and how much the extra size
// profiles cost. This is a budget check, not a golden: it fails only if a capture becomes
// so slow that the dialog handling (which scans several times per assignment) suffers.
const shim = require('./shim.cjs');
const { base, resBubble } = require('./frames.cjs');

const W = 1318, H = 687;

function frame() {
  const { d } = base(W, H, 77);
  const spots = [[200, 180], [420, 180], [640, 180], [860, 180], [1080, 180], [300, 360], [520, 360], [760, 360]];
  spots.forEach(([x, y], i) => resBubble(d, W, x, y, 45, 47, ['gold', 'wood', 'stone'][i % 3]));
  return { width: W, height: H, _data: d };
}

const T = shim.load('resources.js', '{ detect, CFG }', (sb) => {
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png' };
});

const f = frame();
// Warm up once (JIT, typed arrays).
T.detect(f);
const runs = 10;
const t0 = process.hrtime.bigint();
let found = 0;
for (let i = 0; i < runs; i++) found = T.detect(f).items.length;
const ms = Number(process.hrtime.bigint() - t0) / 1e6 / runs;

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

console.log(`      ${ms.toFixed(1)} ms per detection (${found} bubbles found)`);
assert(found >= 6, `the detector still finds the bubbles (${found})`);
assert(ms < 60, `a detection stays under 60 ms (${ms.toFixed(1)} ms)`);
