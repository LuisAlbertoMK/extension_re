// Pins the requested meat-collection policy: every detected icon is collected, 20% faster
// than the original pacing, and three out of four cycles sweep (drag) instead of clicking
// one by one. Guards against a later edit quietly restoring the anti-bot run skips.
const shim = require('./shim.cjs');

const T = shim.load('meat.js', '{ CONFIG }', (sb) => {
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false };
});

const C = T.CONFIG;

function assert(cond, msg) {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) process.exitCode = 1;
}

assert(C.collectMode === 'mixed', `drags by default and clicks the rest (mode: ${C.collectMode})`);
// 85% drag / 15% click: the drift band averages 0.85, so the split holds across a session
// without being the same constant every cycle.
const dragShare = (C.mixedDragChanceMin + C.mixedDragChanceMax) / 2;
assert(Math.abs(dragShare - 0.85) < 0.03,
  `most cycles sweep (drag share ~${dragShare.toFixed(2)})`);
assert(C.skipCycleChance === 0, `never skips a run (skipCycleChance: ${C.skipCycleChance})`);
assert(C.clickRatioMin === 1 && C.clickRatioMax === 1,
  `clicks every detected icon (ratio: ${C.clickRatioMin}-${C.clickRatioMax})`);

// 20% faster than the old 1200-2500 ms pause and 90-700 ms travel.
assert(C.clickDelayMin === 600 && C.clickDelayMax === 1300,
  `click pause is 20% shorter (${C.clickDelayMin}-${C.clickDelayMax} ms)`);
assert(C.moveMinMs === 60 && C.moveMaxMs === 400,
  `cursor travel is 20% shorter (${C.moveMinMs}-${C.moveMaxMs} ms)`);
