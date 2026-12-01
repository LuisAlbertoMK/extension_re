// Guards the popup against a broken id: a typo in $('x') throws at load and the whole
// control surface goes dead, which looks exactly like "the extension is not installed".
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'social-reborn-toolkit');
const html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');

function assert(c, m) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + m);
  if (!c) process.exitCode = 1;
}

const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
const statics = [...new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]))];
const missing = statics.filter(id => !ids.has(id));
assert(missing.length === 0, `every id the popup reads exists in the markup (${missing.join(', ') || 'all present'})`);

// paint() builds its ids from the module prefix, so they cannot be checked statically.
const prefixIds = [...js.matchAll(/\$\(prefix \+ '([^']+)'\)/g)].map(m => m[1]);
const badPrefix = [];
for (const p of ['meat', 'wood', 'res', 'soc']) for (const s of prefixIds) if (!ids.has(p + s)) badPrefix.push(p + s);
// Social has no session clock and no calibration button, so those ids are legitimately absent.
const realBad = badPrefix.filter(x => x !== 'socLeft' && x !== 'socCal');
assert(realBad.length === 0, `every per-module id exists (${realBad.join(', ') || 'all present'})`);

// The remaining-time shot: the popup must actually show min:ss somewhere.
assert(/fmtLeft/.test(js) && /leftMs/.test(js), 'the popup formats the remaining time as min:ss');
assert(/woodMaxQueue/.test(js) && /id="woodQueue"/.test(html), 'the trees-marked-ahead setting is wired');
