// Starting the resource collector must not move the camera. The user asked that on a
// page reload the view stays where they left it; only the collection clicks may run.
// The old auto-frame dragged the map in a spiral whenever the view held few bubbles.
const shim = require('./shim.cjs');
const { base, resBubble } = require('./frames.cjs');

let drags = 0, captures = 0;

const T = shim.load('resources.js', '{ start, stop, CFG }', (sb) => {
  const w = 1600, h = 900;
  const { d } = base(w, h, 5);
  resBubble(d, w, 300, 250, 64, 68, 'gold');   // one bubble: old frameMap would pan
  shim.CUR = { w, h, data: d };
  sb.__SRToolkit = {
    show() {}, register() {}, hasOverlay: () => false,
    captureClean() { captures++; return Promise.resolve({ dataUrl: 'x' }); },
    input: {
      moveTo: async () => {},
      click: async () => true,
      drag: async () => { drags++; return true; },
      get position() { return { x: 800, y: 450 }; },
    },
  };
});

T.CFG.captureMinMs = 0;
T.CFG.cycMin = 60000; T.CFG.cycMax = 60000;

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

(async () => {
  T.start();
  await new Promise(r => setTimeout(r, 400));
  T.stop();
  assert(drags === 0, `starting the collector never drags the map (${drags} drags)`);
  assert(captures >= 1, `the collector still runs (${captures} captures)`);
})();
