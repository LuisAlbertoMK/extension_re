// The camera is wherever the browser left it after a reload, so the collector frames the
// map itself: one capture decides, a spiral of human-speed drags only runs when the view
// is short of bubbles, and a dialog or an empty neighbourhood never blocks collection.
const shim = require('./shim.cjs');
const { base, resBubble } = require('./frames.cjs');

let frames = [], panCount = 0, drags = [], captures = 0, stopAt = 0;
const T = shim.load(
  'resources.js',
  '{ CFG, frameMap, panBy, centerOn, __frame(){ running = true; return frameMap(++loopToken); }, __stop(){ running = false; loopToken++; } }',
  (sb) => {
    sb.__SRToolkit = {
      show() {}, register() {}, hasOverlay: () => false,
      captureClean: () => {
        captures++;
        if (stopAt && captures >= stopAt) T.__stop();
        return Promise.resolve({ dataUrl: 'x' });
      },
      input: {
        moveTo: async () => {},
        click: async () => true,
        drag: async (pts) => { drags.push(pts); panCount++; setFrame(); return true; },
        get position() { return { x: 800, y: 450 }; },
      },
    };
  }
);

T.CFG.captureMinMs = 0;
T.CFG.panSettleMs = 0;

function frameWith(n) {
  const w = 1600, h = 900;
  const { d } = base(w, h, 5 + n);
  const spots = [[300, 250], [500, 250], [700, 250], [300, 450], [500, 450], [700, 450], [900, 450]];
  spots.slice(0, n).forEach(([x, y]) => resBubble(d, w, x, y, 64, 68, 'gold'));
  return { w, h, data: d };
}

function dialogFrame() {
  const w = 1600, h = 900;
  const { d } = base(w, h, 9);
  for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
    resBubble(d, w, 500 + c * 300, 300 + r * 200, 100, 30, 'gold');
  }
  return { w, h, data: d };
}

// The frame the next capture sees: 1 bubble at the start, more as the map is panned.
function setFrame() {
  frames = [frameWith(1), frameWith(3), frameWith(7)];
  shim.CUR = frames[Math.min(panCount, frames.length - 1)];
}

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

(async () => {
  // 1) A short view is panned until enough bubbles are on screen, then centered.
  panCount = 0; drags = []; captures = 0; stopAt = 0;
  setFrame();
  const ok = await T.__frame();
  assert(ok === true, 'framing succeeds when the bubbles are found');
  assert(panCount === 3, `two steps reach the target and one centers the cluster (${panCount} drags)`);
  const p = drags[0] || [];
  assert(p.length > 3 && p[0].x > p[p.length - 1].x, 'the first step moves the view right (cursor travels left)');
  assert(p[0].y === p[p.length - 1].y, 'a horizontal step has no vertical travel');
  const c0 = drags[2] || [];
  assert(c0.length > 0 && c0[0].x < c0[c0.length - 1].x, 'centering pulls the view back towards the cluster');

  // 2) A view that already has enough bubbles is left alone.
  panCount = 0; drags = []; captures = 0;
  shim.CUR = frameWith(7);
  await T.__frame();
  assert(panCount === 0, `a full view is not panned (${panCount} drags)`);

  // 3) An open dialog is the collector's business, not the framer's.
  panCount = 0; drags = []; captures = 0;
  shim.CUR = dialogFrame();
  const r = await T.__frame();
  assert(panCount === 0, `a dialog blocks every drag (${panCount})`);
  assert(r === false, 'framing reports that it did not frame');

  // 4) A stop that lands mid-framing leaves no drag behind.
  panCount = 0; drags = []; captures = 0; stopAt = 2;
  setFrame();
  const s = await T.__frame();
  assert(panCount <= 1 && s === false, `a stopped chain stops dragging (${panCount} drags)`);
  stopAt = 0;

  // 5) Centering is skipped when the cluster is already near the middle.
  drags = [];
  await T.centerOn([{ x: 800, y: 450 }, { x: 860, y: 470 }]);
  assert(drags.length === 0, `a centered cluster is not moved (${drags.length})`);
  await T.centerOn([{ x: 1400, y: 450 }]);
  assert(drags.length === 1, 'an off-center cluster is pulled back once');
  const c = drags[0] || [];
  assert(c.length > 0 && c[0].x > c[c.length - 1].x, 'a cluster on the right pans the view right');
})();
