const shim = require('./shim.cjs');
const T = shim.load('qa.js', '{ safeUrl, clip, enable, disable, status, clear, sample, report, push }', (sb) => {
  sb.URL = URL;
  sb.navigator = { userAgent: 'qa-test' };
  sb.location = { href: 'https://empires.socialreborn.com/client?token=secret#frag' };
  sb.document.body = { appendChild() {}, removeChild() {} };
  sb.chrome.runtime.getManifest = () => ({ version: '2.22.0' });
  sb.__SRToolkit = {
    modules: [{ id: 'res', debug: () => ({ scan: { found: 3 } }) }],
    captureStats: { errors: 2 },
    register() {},
  };
});

let bad = 0;
const ok = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) bad++; };
const eq = (a, b, m) => {
  const same = JSON.stringify(a) === JSON.stringify(b);
  ok(same, m);
  if (!same) { console.log('  want', JSON.stringify(b)); console.log('  got ', JSON.stringify(a)); }
};

eq(T.safeUrl('https://x.test/a/b?token=1#frag'), 'https://x.test/a/b', 'safeUrl drops the query string and fragment');
ok(T.clip('abcdef', 3) === 'abc…', 'clip caps a long string');

const s0 = T.status();
ok(s0.on === false && s0.events === 0, 'the recorder starts off and empty');

T.enable();
T.push('test', { a: 1 });
T.push('big', 'x'.repeat(5000));
const s1 = T.status();
ok(s1.on === true && s1.events >= 2, 'enable starts recording events');
eq(s1.counts.test, 1, 'counts are grouped by kind');

const sample = T.sample();
eq(sample.mods.res.scan.found, 3, 'sample reads a module debug snapshot without a capture');
eq(sample.capture.errors, 2, 'sample includes the capture error count');

T.report().then((r) => {
  eq(r.format, 'sr-qa/v1', 'the report has a versioned format');
  eq(r.version, '2.22.0', 'the report carries the manifest version');
  eq(r.url, 'https://empires.socialreborn.com/client', 'the report strips the query token');
  eq(r.darts, null, 'the report tolerates a missing darts module');
  ok(r.events.some((e) => e.data && e.data.truncated), 'an oversized event is truncated instead of stored whole');

  T.disable();
  ok(T.status().on === false, 'disable stops the recorder');
  console.log(bad ? `${bad} failed` : 'all passed');
  process.exit(bad ? 1 : 0);
}).catch((e) => {
  console.log('FAIL  report threw:', e && e.message);
  process.exit(1);
});
