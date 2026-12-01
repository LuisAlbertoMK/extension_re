// The gather-time grid is a 2x2: 5 min | 1 h on the top row, 4 h | 8 h below. The button
// is picked by position, so an extra white blob in the same row shifts the index and the
// collector commits the wrong duration (a 1 h assignment when 5 min was chosen). With an
// unreadable grid it must refuse instead of guessing.
const shim = require('./shim.cjs');
const { base, rect } = require('./frames.cjs');

const W = 1600, H = 900;

function grid(colsTop, colsBot) {
  const { d } = base(W, H, 61);
  const row = (y, n) => {
    for (let i = 0; i < n; i++) rect(d, W, 420 + i * 200, y, 100, 30, 250, 250, 250);
  };
  row(380, colsTop);
  row(460, colsBot);
  return { width: W, height: H, _data: d };
}

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

const T = shim.load('resources.js', '{ detect, CFG }', (sb) => {
  sb.__SRToolkit = { show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png' };
});

// 1) A clean 2x2 grid maps each option to its own column.
T.CFG.option = 0;
let dlg = T.detect(grid(2, 2)).dialog;
assert(!!dlg && !dlg.ambiguous, 'a clean 2x2 grid is readable');
const left0 = dlg.target && Math.round(dlg.target.x);
T.CFG.option = 1;
dlg = T.detect(grid(2, 2)).dialog;
const right1 = dlg.target && Math.round(dlg.target.x);
assert(left0 < right1, `5 min is the left button and 1 h the right one (${left0} < ${right1})`);

T.CFG.option = 2;
dlg = T.detect(grid(2, 2)).dialog;
assert(dlg.target && Math.round(dlg.target.y) > 400, '4 h is on the bottom row');

// 2) Three buttons in a row: the index no longer means "1 h". Refuse.
T.CFG.option = 1;
dlg = T.detect(grid(3, 2)).dialog;
assert(!!dlg, 'the dialog is still recognised');
assert(dlg.target === null, 'an ambiguous row yields no target');
assert(dlg.ambiguous === true, 'and it is flagged as ambiguous');
assert(JSON.stringify(dlg.cols) === '[3,2]', `the shape is reported (${JSON.stringify(dlg.cols)})`);

// 3) The covered button is the one that would be clicked: refuse.
T.CFG.option = 3;   // bottom-right, the missing one
dlg = T.detect(grid(2, 1)).dialog;
assert(dlg && dlg.target === null && dlg.ambiguous, 'a covered target is refused');
// ...but the same grid is fine when the missing button is not the one being clicked.
T.CFG.option = 2;   // bottom-left, which is present
dlg = T.detect(grid(2, 1)).dialog;
assert(dlg && dlg.target !== null, 'a covered neighbour does not block a present target');
