// The failure this pins: a dialog opens, the gather time is not picked, and the collector
// keeps clicking bubbles. Those clicks land inside the open dialog, a second dialog opens
// behind the first and the screen ends up black with nothing assigned. So while a dialog
// is open (or a click may still open one) no new bubble may be clicked.
const shim = require('./shim.cjs');
const { base, rect, resBubble } = require('./frames.cjs');

const W = 1600, H = 900;
let bubbleClicks = 0;
let dialogClicks = 0;
let dialogOpen = false;

function bubbles() {
  const { d } = base(W, H, 41);
  resBubble(d, W, 260, 220, 64, 68, 'gold');
  resBubble(d, W, 620, 220, 64, 68, 'wood');
  resBubble(d, W, 980, 300, 64, 68, 'stone');
  return { w: W, h: H, data: d };
}

function dialog() {
  const { d } = base(W, H, 42);
  [[420, 380], [620, 380], [420, 460], [620, 460]].forEach(([x, y]) => {
    rect(d, W, x, y, 100, 30, 250, 250, 250);
  });
  return { w: W, h: H, data: d };
}

const T = shim.load('resources.js',
  '{ CFG, __cycle(){ running = true; return cycle(++loopToken); }, dbg: () => ({ lastError }) }',
  (sb) => {
    sb.KeyboardEvent = class { constructor(t, o) { Object.assign(this, o); this.type = t; } };
    sb.document.activeElement = null;
    sb.document.body = { dispatchEvent: () => true };
    sb.__SRToolkit = {
      show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png',
      captureClean() {
        shim.CUR = dialogOpen ? dialog() : bubbles();
        return Promise.resolve({ dataUrl: 'shot' });
      },
      input: {
        moveTo: async () => {},
        drag: async () => true,
        click: async () => {
          if (dialogOpen) { dialogClicks++; return true; }  // inside the dialog: ignored
          bubbleClicks++; dialogOpen = true;
          return true;
        },
        get position() { return { x: 800, y: 450 }; },
      },
    };
  });

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

Object.assign(T.CFG, {
  captureMinMs: 0, cycMin: 20, cycMax: 20, gapMin: 0, gapMax: 0, selMin: 0, selMax: 0,
  pairBeatMin: 0, pairBeatMax: 0, jitter: 0, option: 1, batch: 4, pairMax: 1,
});

(async () => {
  const r = await T.__cycle();
  assert(typeof r === 'number', 'the cycle returns the assignments it made');
  assert(bubbleClicks === 1, `only one bubble is clicked while the dialog is stuck (${bubbleClicks})`);
  assert(/cannot pick the gather time/.test(T.dbg().lastError),
    `it reports the failure instead of looping (${T.dbg().lastError})`);
})();
