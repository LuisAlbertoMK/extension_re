// The wood walk must follow the trees instead of sweeping blindly: the trees grow outside
// the light-green field, so a serpentine that turns on a fixed schedule spends most pans
// crossing empty grass. After each pan the count is compared and the walk keeps the
// direction that gained trees.
const shim = require('./shim.cjs');

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

let sig = 0;
const T = shim.load('wood.js',
  '{ CFG, resolvePan, dbg: () => ({ nextAxis, panDirX, panDirY }), ' +
  'setPan: (before, axis, s) => { pan = { sig: s, axis, before }; }, ' +
  'setSig: (s) => { lastSig = s; } }',
  (sb) => {
    sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png' };
  });

// A helper that simulates one pan: the map moves (different signature) and the new scan
// holds `after` trees.
function pan(axis, before, after, moved = true) {
  T.setSig([sig]);
  T.setPan(before, axis, [sig]);
  sig += moved ? 50 : 0;   // edgeDiff is 4, so +50 is a clear move
  T.setSig([sig]);
  T.resolvePan(Array.from({ length: after }, (_, k) => ({ x: k, y: 0 })));
  return T.dbg();
}

// 1) Trees gained: keep walking the same axis and direction.
let d = pan('x', 2, 6);
assert(d.nextAxis === 'x' && d.panDirX === 1, `a gain keeps the same direction (${JSON.stringify(d)})`);

// 2) Nothing gained: try the other axis, keeping the direction.
d = pan('x', 6, 6);
assert(d.nextAxis === 'y' && d.panDirX === 1, `no gain switches the axis (${JSON.stringify(d)})`);

// 3) Fewer trees: same, switch axis.
d = pan('y', 8, 3);
assert(d.nextAxis === 'x', `losing trees also switches the axis (${JSON.stringify(d)})`);

// 4) The map did not move (edge): flip that axis and turn.
d = pan('x', 4, 4, false);
assert(d.panDirX === -1 && d.nextAxis === 'y', `an edge flips the direction (${JSON.stringify(d)})`);

// 5) A flipped axis crossing an edge flips the other one too.
d = pan('y', 4, 4, false);
assert(d.panDirY === -1 && d.nextAxis === 'x', `the vertical edge flips too (${JSON.stringify(d)})`);

// 6) No pan in flight: resolving is a no-op.
const before = JSON.stringify(T.dbg());
T.resolvePan([]);
assert(JSON.stringify(T.dbg()) === before, 'resolving without a pan changes nothing');
