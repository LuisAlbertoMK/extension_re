// Crop vs mill is decided by the game itself, not by the icon colour: both show the meat
// icon, but a crop (cultivo) only needs the click and the bubble disappears, while a mill
// (molino) opens the gather-time dialog. The collector must count the crop, never try to
// choose a time on it, and keep assigning the mills.
const shim = require('./shim.cjs');
const { base, rect, resBubble } = require('./frames.cjs');

const W = 1600, H = 900;
const CROP = { x: 400, y: 250, w: 64, h: 68 };
const MILL = { x: 1000, y: 250, w: 64, h: 68 };
// Detection reports the bubble centre, so comparison uses the centre too.
const CROP_C = { x: CROP.x + CROP.w / 2, y: CROP.y + CROP.h / 2 };
const MILL_C = { x: MILL.x + MILL.w / 2, y: MILL.y + MILL.h / 2 };
let cropAlive = true, millAlive = true;
let dialogPending = false, dialogClicks = 0, bubbleClicks = 0;

function scene() {
  const { d } = base(W, H, 21);
  if (cropAlive) resBubble(d, W, CROP.x, CROP.y, CROP.w, CROP.h, 'meat');
  if (millAlive) resBubble(d, W, MILL.x, MILL.y, MILL.w, MILL.h, 'gold');
  return { w: W, h: H, data: d };
}

function dialog() {
  const { d } = base(W, H, 22);
  [[420, 380], [620, 380], [420, 460], [620, 460]].forEach(([x, y]) => {
    rect(d, W, x, y, 100, 30, 250, 250, 250);
  });
  return { w: W, h: H, data: d };
}

const T = shim.load('resources.js', '{ start, stop, CFG, stats, detect }', (sb) => {
  sb.chrome.runtime.onMessage.addListener = () => {};
  sb.__SRToolkit = {
    show() {}, register() {}, hasOverlay: () => false,
    captureClean() {
      shim.CUR = dialogPending ? dialog() : scene();
      return Promise.resolve({ dataUrl: 'shot' });
    },
    input: {
      moveTo: async () => {},
      click: async (x, y) => {
        // A button inside the dialog sits below y=360 in this fixture.
        if (y > 360) { dialogPending = false; dialogClicks++; return true; }
        const near = (b) => Math.hypot(b.x - x, b.y - y) <= 40;
        if (cropAlive && near(CROP_C)) { cropAlive = false; bubbleClicks++; return true; }
        if (millAlive && near(MILL_C)) { millAlive = false; dialogPending = true; bubbleClicks++; return true; }
        bubbleClicks++;
        return true;
      },
      get position() { return { x: 800, y: 450 }; },
    },
  };
});

Object.assign(T.CFG, {
  cycMin: 20, cycMax: 20, gapMin: 0, gapMax: 0, selMin: 0, selMax: 0,
  captureMinMs: 0,
});

const wait = (ms) => new Promise(r => setTimeout(r, ms));
const assert = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) process.exitCode = 1;
};

(async () => {
  // Both are meat resources on screen, so the detector must see the two bubbles.
  const found = T.detect({ width: W, height: H, _data: scene().data });
  assert(found.items.length === 2, `the crop and the mill are both detected (${found.items.length})`);

  T.start();
  await wait(9000);
  T.stop();
  await wait(200);

  assert(T.stats.meat >= 1, `the crop bubble is clicked (${T.stats.meat} meat)`);
  assert(T.stats.crop === 1, `the crop is counted as a crop, not a timed assignment (${T.stats.crop})`);
  assert(T.stats.mill === 1, `the mill still gets its gather time (${T.stats.mill})`);
  assert(dialogClicks === 1, `only the mill opens the dialog (${dialogClicks} dialog clicks)`);
  assert(bubbleClicks === 2, `exactly two bubbles are clicked, no retry loop (${bubbleClicks})`);
})();
