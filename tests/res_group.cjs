// Overlay hint for the two kinds of meat. A crop (cultivo) sits on a light, tilled field;
// a mill (molino) sits on a darker building. The collector still decides with the game's
// dialog, so this label is only a pre-click guess; the test pins the pixel rule.
const shim = require('./shim.cjs');
const { base, rect, resBubble } = require('./frames.cjs');

const W = 1600, H = 900;
const BUB = { x: 400, y: 250, w: 64, h: 68 };

function frame(withField) {
  const { d } = base(W, H, 31);
  if (withField) rect(d, W, 381, 320, 102, 80, 200, 170, 120); // tilled soil under the card
  resBubble(d, W, BUB.x, BUB.y, BUB.w, BUB.h, 'meat');
  return { w: W, h: H, data: d };
}

const T = shim.load('resources.js', '{ detect }', () => {});
const assert = (cond, msg) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + msg);
  if (!cond) process.exitCode = 1;
};

const crop = T.detect({ width: W, height: H, _data: frame(true).data });
const cropMeat = crop.items.find(i => i.type === 'meat');
assert(!!cropMeat && cropMeat.group === 'crop', `meat over a tilled field is labelled as a crop (${cropMeat && cropMeat.group})`);

const mill = T.detect({ width: W, height: H, _data: frame(false).data });
const millMeat = mill.items.find(i => i.type === 'meat');
assert(!!millMeat && millMeat.group === 'mill', `meat over a building is labelled as a mill (${millMeat && millMeat.group})`);
