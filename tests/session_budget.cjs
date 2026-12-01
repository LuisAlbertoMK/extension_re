// A session must last what it says: "2 h" is two hours with the anti-detection breaks
// inside the budget, and "4 h" must not stop after a couple of blocks. Both modules are
// driven here with millisecond-sized numbers so the whole session fits in a test.
const shim = require('./shim.cjs');
const { base, rect, resBubble } = require('./frames.cjs');

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// Polls until the module stops itself, so the measured duration is the session, not the
// test's own wait.
async function untilStopped(dbg, limit) {
  const t0 = Date.now();
  while (dbg().running && Date.now() - t0 < limit) await wait(25);
  return Date.now() - t0;
}

// --- resources --------------------------------------------------------------
async function resources() {
  const W = 800, H = 600;
  let resState = null;
  // An empty map keeps each cycle to a single scan: the dialog poll after a bubble click
  // would keep one cycle busy for seconds and hide a deadline that fires on the next tick.
  const frame = () => ({ w: W, h: H, data: base(W, H, 21).d });
  const R = shim.load('resources.js',
    '{ CFG, start, stop, planBlocks, dbg: () => ({ running, status, sessionEndsAt, totalEndsAt }) }',
    (sb) => {
      sb.__SRToolkit = {
        show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png',
        captureClean() { shim.CUR = frame(); return Promise.resolve({ dataUrl: 'shot' }); },
        input: { moveTo: async () => {}, click: async () => true, drag: async () => true,
          get position() { return { x: 400, y: 300 }; } },
      };
    });

  Object.assign(R.CFG, {
    totalMs: 4000, blockMs: 1500, breakMinMs: 300, breakMaxMs: 300, minBlockMs: 200,
    captureMinMs: 0, cycMin: 20, cycMax: 20, gapMin: 0, gapMax: 0, selMin: 0, selMax: 0,
    batch: 99, batchMin: 0, batchMax: 0, jitter: 0, frameEnabled: false,
  });

  assert(R.planBlocks({ totalMs: 7200000, blockMs: 2100000, breakMinMs: 180000, breakMaxMs: 420000 }) === 3,
    '2 h fits three 35 min blocks with their breaks');

  const t0 = Date.now();
  R.start();
  const ran = await untilStopped(R.dbg, 9000);
  const d = R.dbg();
  R.stop();
  assert(d.running === false, `the session stops by itself (running: ${d.running})`);
  assert(/session complete/.test(d.status), `it reports why (${d.status})`);
  assert(ran >= 3900 && ran <= 5600, `it runs the whole budget, breaks included (${ran} ms of 4000)`);
}

// --- meat -------------------------------------------------------------------
async function meat() {
  const W = 800, H = 600;
  const M = shim.load('meat.js',
    '{ CFG: CONFIG, start, stop, dbg: () => ({ running, stopReason, sessionEndsAt, totalEndsAt, roundNo }) }',
    (sb) => {
      sb.__SRToolkit = {
        show() {}, register() {}, hasOverlay: () => false, captureFormat: 'png',
        captureClean() {
          const { d } = base(W, H, 31);
          rect(d, W, 200, 200, 46, 48, 40, 38, 36);
          rect(d, W, 202, 202, 42, 44, 248, 248, 248);
          rect(d, W, 210, 210, 22, 22, 198, 48, 44);
          shim.CUR = { w: W, h: H, data: d };
          return Promise.resolve({ dataUrl: 'shot' });
        },
        input: { moveTo: async () => {}, click: async () => true, drag: async () => true,
          get position() { return { x: 400, y: 300 }; } },
      };
    });

  Object.assign(M.CFG, {
    totalMs: 3000, sessionMinMs: 600, sessionMaxMs: 600, roundDurationsMs: [],
    roundPauseMinMs: 200, roundPauseMaxMs: 200, minRoundMs: 100,
    startDelayMin: 0, startDelayMax: 0, minDelay: 20, maxDelay: 20,
    clickDelayMin: 0, clickDelayMax: 0, preClickDelayMin: 0, preClickDelayMax: 0,
    distractionChance: 0, runPauseChance: 0, skipCycleChance: 0,
    moveMinMs: 0, moveMaxMs: 1, collectMode: 'click', clickRatioMin: 1, clickRatioMax: 1,
  });

  const t0 = Date.now();
  M.start();
  const ran = await untilStopped(M.dbg, 9000);
  const d = M.dbg();
  M.stop();
  assert(d.running === false, `meat stops at the deadline (running: ${d.running})`);
  assert(/session complete/.test(d.stopReason), `meat reports the reason (${d.stopReason})`);
  assert(ran >= 2900 && ran <= 4600, `meat fills the budget across rounds (${ran} ms of 3000)`);
  assert(d.roundNo > 1, `it ran more than one round inside the budget (round ${d.roundNo})`);
}

(async () => { await resources(); await meat(); })();
