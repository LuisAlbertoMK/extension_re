// One bubble size per zoom level, and the detector must find every one of them: the
// early exit added for speed only applies when the DEFAULT profile already filled the
// view, so a zoomed in or zoomed out screen has to fall through the other profiles.
const shim = require('./shim.cjs');
const { base, resBubble } = require('./frames.cjs');

const W = 1318, H = 687;

function frame(size) {
  const { d } = base(W, H, 91);
  const spots = [[200, 180], [420, 180], [640, 180], [860, 180], [1080, 180], [300, 380], [520, 380], [760, 380]];
  spots.forEach(([x, y], i) => resBubble(d, W, x, y, size, size + 2, ['gold', 'wood', 'stone'][i % 3]));
  return { width: W, height: H, _data: d };
}

const T = shim.load('resources.js', '{ detect, CFG }', (sb) => {
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png' };
});

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

// The measured real size, plus one step either side of the default profile.
for (const [label, size] of [['default (45 px)', 45], ['zoomed out (30 px)', 30], ['zoomed in (68 px)', 68], ['far in (95 px)', 95]]) {
  const n = T.detect(frame(size)).items.length;
  assert(n >= 6, `${label}: ${n} bubbles found`);
}
