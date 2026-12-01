const shim = require('./shim.cjs');
function load(flags) {
  return shim.load('autostart.js', '{ turn: window.__srTurn, finish: window.__srFinish, plan: window.__srPlan }', (sb) => {
    sb.chrome.storage.local.get = (keys, cb) => cb(flags);
  });
}
let bad = 0;
const eq = (a, b, m) => { const ok = a === b; console.log((ok ? 'PASS  ' : 'FAIL  ') + m); if (!ok) bad++; };

const T = load({ resAutoStart: true, meatAutoStart: true, socAutoStart: true });
eq(JSON.stringify(T.plan), '["res","meat","soc"]', 'the plan is res, meat, social');
eq(T.turn('res'), true, 'resources starts first');
eq(T.turn('meat'), false, 'meat waits for resources');
eq(T.turn('soc'), false, 'social waits for both');
T.finish('res');
eq(T.turn('meat'), true, 'meat starts when resources finishes');
eq(T.turn('soc'), false, 'social still waits');
T.finish('meat');
eq(T.turn('soc'), true, 'social starts when meat finishes');

const M = load({ meatAutoStart: true, socAutoStart: true });
eq(JSON.stringify(M.plan), '["meat","soc"]', 'a disabled module leaves the plan');
eq(M.turn('meat'), true, 'meat starts first when resources is off');
process.exitCode = bad ? 1 : 0;
