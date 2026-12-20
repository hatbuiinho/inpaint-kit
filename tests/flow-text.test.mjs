// node --test tests/flow-text.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { figureRows } from '../picture.mjs';
import { maskOf, readFigures } from '../figures.mjs';
const { around, flowText, wrapShape } = createRequire(import.meta.url)('../indesign/draw-plan.js');

const area = { width: 811, height: 575, bleed: 8 };
const zone = { page: 'phai', left: 468, right: 763, top: 48, bottom: 220, ink: [0, 0, 0], single: true };
const mask = (...boxes) => { // white boxes [left, top, right, bottom] in points of the spread
  const [width, height] = [827, 591];
  const data = Buffer.alloc(width * height * 3);
  for (const [l, t, r, b] of boxes) for (let y = t + 8; y < b + 8; y++) data.fill(255, 3 * (y * width + l + 8), 3 * (y * width + r + 8));
  return { width, height, data };
};
const flow = (zones, ...boxes) => flowText({ zones, figures: figureRows([mask(...boxes)], area, around(zones)) });

test('nobody near the text: nothing moves', () => {
  assert.deepEqual(flow([zone], [600, 400, 700, 560]), { wraps: [], lower: 0, problems: [] });
});

test('a figure right of the middle of the column: the text runs along its left and never over it', () => {
  const { wraps, problems } = flow([zone], [640, 170, 720, 570]);
  assert.deepEqual(problems, []);
  const edge = wraps.find(one => one.edge?.points.length);
  assert.equal(edge.edge.side, 'right');
  for (const [x, y] of edge.edge.points) if (y > 170) assert.ok(x <= 640 - 8, `${x} ở ${y}`);
  assert.ok(wrapShape(edge.edge, edge.zone, 555).length > 4);
});

test('figures at both edges: the text stands between them', () => {
  const sides = flow([zone], [460, 190, 520, 570], [710, 190, 780, 570]).wraps.filter(one => one.edge).map(one => one.edge.side);
  assert.deepEqual([...new Set(sides)].sort(), ['left', 'right']);
});

test('no room beside the figures is said, and both pages stay level', () => {
  const left = { ...zone, page: 'trai', left: 48, right: 343 };
  const { wraps, problems } = flow([left, zone], [100, 120, 300, 570], [640, 170, 720, 570]);
  assert.match(problems[0], /trang trái/);
  const tops = wraps.filter(one => one.frame).map(one => one.frame.top);
  assert.ok(tops.length === 0 || (tops.length === 2 && tops[0] === tops[1]));
});

test('a mask that covers the whole scene says nothing', () => {
  assert.equal(figureRows([mask([0, 0, 811, 575])], area, around([zone])), null);
});

test('what Codex traced becomes a mask the text keeps clear of', () => {
  const figures = readFigures(JSON.stringify({ figures: [
    { name: 'Visakha', head: [780, 300, 860, 450], outline: [[820, 300], [860, 380], [900, 990], [750, 990], [780, 380]] }, { name: 'hỏng', head: [], outline: [[1, 2]] },
  ] }));
  assert.equal(figures.length, 1);
  const rows = figureRows([maskOf(figures, 827, 591)], area, around([zone]));
  const { wraps, problems } = flowText({ zones: [zone], figures: rows });
  assert.deepEqual(problems, []);
  assert.ok(wraps.some(one => one.edge?.points.length));
  assert.throws(() => readFigures('không phải JSON'), /Codex/);
  assert.deepEqual(readFigures('{"figures":[]}'), []);
});
