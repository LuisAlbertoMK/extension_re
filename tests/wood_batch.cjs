// The wood module clicks in bursts: when a scan sees several trees it gives up to three
// orders back to back, so the queue refills before the villagers go idle, and it never
// clicks the same spot twice in one burst or overfills the queue.
const shim = require('./shim.cjs');

let clicks = [], now = 0;
const T = shim.load(
  'wood.js',
  '{ CFG, pickMany, pick }',
  (sb) => {
    sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png' };
  }
);

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

const trees = (n, step = 120) => Array.from({ length: n }, (_, k) => ({ x: 100 + k * step, y: 200, size: 20 }));

// 1) A burst is capped at the configured size, nearest first.
T.CFG.batchSize = 3;
let picks = T.pickMany(trees(12), 3);
assert(picks.length === 3, `three orders per burst (${picks.length})`);

// 2) Two trees too close are never both clicked in the same burst.
const close = [{ x: 100, y: 100 }, { x: 110, y: 105 }, { x: 400, y: 100 }];
picks = T.pickMany(close, 3);
assert(!(picks.some(p => p.x === 100) && picks.some(p => p.x === 110)),
  `two clicks never land on the same sprite (${picks.map(p => p.x).join(',')})`);
assert(picks.length === 2, `the spread trees are still used (${picks.length})`);

// 3) A burst never asks for more than the free queue slots: pickMany gets the cap and
//    the caller narrows it, so a one-slot queue yields one click.
assert(T.pickMany(trees(12), 1).length === 1, 'a single free slot yields a single click');

// 4) With only two trees on screen the burst is two, not three.
picks = T.pickMany(trees(2), 3);
assert(picks.length === 2, `a short map clicks what is there (${picks.length})`);

// 5) Nothing on screen means no clicks.
assert(T.pickMany([], 3).length === 0, 'an empty map yields no orders');

// 6) pick() still returns exactly one tree.
const one = T.pick(trees(5));
assert(one && typeof one.x === 'number', 'pick still returns a single tree');
