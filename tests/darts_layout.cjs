const shim = require('./shim.cjs');
const T = shim.load('darts.js', '{ layout, plan, rarity, weekFor }', (sb) => {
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
// The popup draws the board as a 5x5 grid keyed by row,col: two picks on the same cell
// would silently drop one of them.
const cells = p.picks.map((x) => `${x.row},${x.col}`);
eq(new Set(cells).size, 6, 'every pick lands on its own cell of the 5x5 board');
eq(p.picks.every((x) => x.row >= 1 && x.row <= 5 && x.col >= 1 && x.col <= 5), true,
  'rows and columns stay inside the 5x5 board');
eq(p.extraReady, false, 'the extra is not ready yet');
const all = [11, 3, 1, 8, 4, 0];
eq(T.plan(SEED, WEEK, all).extraReady, true, 'covering the 6 slots makes the extra ready');
eq(T.plan(SEED, WEEK, all, true).extraReady, false, 'a claimed extra is not offered again');
const WEEKS = [
  { id: 33, startDate: '2027-05-31', items: [1], extraItem: 2 },
  { id: 1, startDate: '2026-10-19', items: [3], extraItem: 4 },
  { id: 1006, startTs: 1796014800, items: [5], extraItem: 6 },
];
eq(T.weekFor(WEEKS, 1796016420).id, 1006, 'a future startDate never wins the current week');
eq(T.weekFor([WEEKS[0], WEEKS[1]], 1796016420).id, 1, 'startDate alone is parsed');
process.exitCode = bad ? 1 : 0;
