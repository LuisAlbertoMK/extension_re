const shim = require('./shim.cjs');
const T = shim.load('darts.js', '{ layout, plan, rarity }', (sb) => {
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false };
  sb.document.querySelector = () => ({ width: 1600, height: 900 });
});
let bad = 0;
const eq = (a, b, m) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log((ok ? 'PASS  ' : 'FAIL  ') + m); if (!ok) { bad++; console.log('  want', JSON.stringify(b)); console.log('  got ', JSON.stringify(a)); } };

const SEED = 1730675272;
const LAY = [5, 2, 5, 1, 4, 4, 4, 5, 3, 5, 3, 0, 2, 4, 4, 3, 4, 2, 3, 4, 5, 5, 2, 5, 5];
const WEEK = { id: 1006, items: [2116, 721, 652, 706, 683, 607], extraItem: 741 };

eq(T.layout(SEED), LAY, 'the seed produces the known 25-balloon layout');
const p = T.plan(SEED, WEEK, []);
eq(p.picks.length, 6, 'one pick per slot');
eq([p.picks[0].balloon, p.picks[0].row, p.picks[0].col], [11, 3, 2], 'rare slot 0 is row 3 col 2');
eq([p.picks[1].balloon, p.picks[1].row, p.picks[1].col], [3, 1, 4], 'rare slot 1 is row 1 col 4');
eq(p.picks.map((x) => x.rarity), ['rare', 'rare', 'uncommon', 'uncommon', 'common', 'common'], 'rarities map to slots');
eq(p.extraReady, false, 'the extra is not ready yet');
const all = [11, 3, 1, 8, 4, 0];
eq(T.plan(SEED, WEEK, all).extraReady, true, 'covering the 6 slots makes the extra ready');
eq(T.plan(SEED, WEEK, all, true).extraReady, false, 'a claimed extra is not offered again');
process.exitCode = bad ? 1 : 0;
