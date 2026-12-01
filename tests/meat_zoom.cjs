// The game canvas scales with the window, so the same bubble is smaller at a smaller
// viewport and bigger when zoomed in. The card is the bounding box (45x47 measured at
// 1318 px wide), so the detector has to accept everything from a zoomed-out 30 px card up
// to the 50 px ceiling.
const shim = require('./shim.cjs');
const { base, card, rect } = require('./frames.cjs');

let clicks = 0;
const T = shim.load(
  'meat.js',
  '{ collectCycle, CONFIG, stats, setRunning(v){ running = v; }, setDeadline(ms){ sessionEndsAt = Date.now() + ms; } }',
  (sb) => {
    sb.__SRToolkit = {
      show() {}, register() {}, hasOverlay: () => false,
      captureClean: () => Promise.resolve({ dataUrl: 'x' }),
      input: {
        moveTo: async () => {},
        drag: async () => true,
        click: async () => { clicks++; return true; },
        get position() { return { x: 800, y: 450 }; },
      },
    };
  }
);

Object.assign(T.CONFIG, {
  clickDelayMin: 0, clickDelayMax: 0, distractionChance: 0, runPauseChance: 0,
  preClickDelayMin: 0, preClickDelayMax: 0, skipCycleChance: 0,
  clickRatioMin: 1, clickRatioMax: 1, moveMinMs: 0, moveMaxMs: 1, collectMode: 'click',
});

// A card scaled like the game does: the red icon is about 45% of the card.
function bubbleAt(d, w, x, y, size) {
  card(d, w, x, y, size, size + 2);
  const n = Math.max(10, Math.round(size * 0.45));
  rect(d, w, x + ((size - n) >> 1), y + ((size + 2 - n) >> 1), n, n, 198, 48, 44);
}

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

(async () => {
  const w = 1600, h = 900;
  const { d } = base(w, h, 11);
  const sizes = [46, 38, 30, 50];
  sizes.forEach((s, k) => bubbleAt(d, w, 100 + k * 160, 200, s));
  shim.CUR = { w, h, data: d };

  clicks = 0;
  T.setRunning(true); T.setDeadline(60000);
  await T.collectCycle();
  assert(clicks === sizes.length, `every scaled card is collected (${clicks}/${sizes.length} at sizes ${sizes.join(',')})`);

  // A blob far below the smallest card is still noise.
  const noise = base(w, h, 12);
  rect(noise.d, w, 300, 300, 8, 8, 198, 48, 44);
  shim.CUR = { w, h, data: noise.d };
  clicks = 0;
  T.setRunning(true); T.setDeadline(60000);
  await T.collectCycle();
  assert(clicks === 0, `an 8 px red blob is not a bubble (${clicks})`);
})();
