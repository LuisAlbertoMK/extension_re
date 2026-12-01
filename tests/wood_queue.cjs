// How many trees the wood module may mark ahead. 15 by default, adjustable from the
// popup, and clamped so a typo cannot disable the cap or make it absurd.
const shim = require('./shim.cjs');

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

function load(stored) {
  return shim.load('wood.js', '{ CFG, clampQueue }', (sb) => {
    sb.chrome.storage.local = {
      get: (keys, cb) => {
        const out = {};
        for (const k of [].concat(keys)) if (k in stored) out[k] = stored[k];
        cb(out);
      },
      set: () => {},
    };
  });
}

const d = load({}).CFG;
assert(d.maxQueue === 15, `the default queue holds 15 trees (${d.maxQueue})`);
assert(d.batchSize === 3, `three clicks per burst (${d.batchSize})`);

const T = load({ woodMaxQueue: 20 });
assert(T.CFG.maxQueue === 20, `a stored value is applied at load (${T.CFG.maxQueue})`);

assert(T.clampQueue(0) === 1, `zero is clamped up to 1 (${T.clampQueue(0)})`);
assert(T.clampQueue(999) === 50, `an absurd value is clamped to 50 (${T.clampQueue(999)})`);
assert(T.clampQueue('') === 15, `an empty field falls back to 15 (${T.clampQueue('')})`);
assert(T.clampQueue('12') === 12, `a numeric string is read (${T.clampQueue('12')})`);
assert(T.clampQueue(7.6) === 8, `a fraction is rounded (${T.clampQueue(7.6)})`);
