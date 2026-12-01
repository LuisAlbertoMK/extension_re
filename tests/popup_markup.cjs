// Structural check of popup.html: balanced block elements and every id unique. A stray
// </div> silently re-parents the rest of the popup, which looks like "the extension broke".
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'social-reborn-toolkit', 'popup.html'), 'utf8');

const VOID = new Set(['meta', 'input', 'br', 'hr', 'img', 'link']);
const stack = [];
let bad = null;
const tagRe = /<\/?([a-z0-9]+)([^>]*)>/gi;
let m;
while ((m = tagRe.exec(html))) {
  const name = m[1].toLowerCase();
  if (VOID.has(name)) continue;
  const closing = m[0][1] === '/';
  if (!closing) { stack.push(name); continue; }
  const open = stack.pop();
  if (open !== name) { bad = `${name} closes but ${open} was open`; break; }
}
if (!bad && stack.length) bad = `unclosed: ${stack.join(' > ')}`;

const ids = [...html.matchAll(/id="([^"]+)"/g)].map(x => x[1]);
const dup = ids.filter((v, i) => ids.indexOf(v) !== i);

function assert(c, msg) {
  console.log((c ? 'PASS  ' : 'FAIL  ') + msg);
  if (!c) process.exitCode = 1;
}
assert(!bad, `the markup is balanced (${bad || 'ok'})`);
assert(dup.length === 0, `ids are unique (${dup.join(', ') || 'ok'})`);
