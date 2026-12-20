// The templates added after volume 53 was read again: which page the scene, the text and the large figure get.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readLayout } from '../layout.mjs';
const require = createRequire(import.meta.url);
const { book } = require('../indesign/book.js');
const { figuresOf, leadSide, leadOf, setLayout, scenesOf } = require('../indesign/plan.js');
const { signature } = require('../indesign/chapter.js');
const { pairPages, pairDiagram, pagePrompt, pairPrompt } = require('../indesign/draw-plan.js');

const area = { width: 2 * book.page.width, height: book.page.height, bleed: book.page.bleed };
const zone = (page, top, bottom) => ({ page, left: page === 'trai' ? 48 : 467, right: page === 'trai' ? 343 : 762, top, bottom });
const free = (sides, page) => pagePrompt({ area, ...sides[page], idea: 'X', style: 's', bindings: '' }).match(/Kept free.*/)[0];

test('a scene above its text keeps the lower part free, on whichever page it is', () => {
  const left = pairPages(area, [zone('trai', 215, 500), zone('phai', 48, 340)], { high: book.layouts['so-le'].high });
  assert.match(free(left, 'trai'), /whole lower/);
  assert.match(free(left, 'phai'), /whole upper/);
  const right = pairPages(area, [zone('trai', 48, 340), zone('phai', 215, 500)], { high: book.layouts['so-le-nguoc'].high });
  assert.match(free(right, 'trai'), /whole upper/);
  assert.match(free(right, 'phai'), /whole lower/);
  const low = pairPages(area, [zone('trai', 330, 530), zone('phai', 330, 540)], { high: book.layouts['hai-canh-duoi'].high });
  assert.match(free(low, 'trai') + free(low, 'phai'), /whole lower[\s\S]*whole lower/);
});

test('two scenes with a large person: only the chosen page has one, the diagram marks the place', () => {
  const zones = [zone('trai', 48, 410), zone('phai', 48, 420)];
  const sides = pairPages(area, zones, { lead: 'trai' });
  assert.deepEqual([sides.trai.wrap, sides.phai.wrap], ['trai', 'khong']);
  assert.match(free(sides, 'trai'), /one large figure stands[\s\S]*main person of this scene/);
  assert.doesNotMatch(free(sides, 'phai'), /large figure/);
  const orange = lead => pairDiagram(area, pairPages(area, zones, { lead }), false).shapes.filter(({ color }) => color.join() === '236,150,60');
  assert.deepEqual([orange('trai').length, orange('phai').length, orange('hai-ben').length, orange('').length], [1, 1, 2, 0]);
  assert.ok(orange('phai')[0].left > area.width / 2 && orange('trai')[0].right < area.width / 2);
  const both = pairPrompt({ area, zones: [sides.trai.zone, sides.phai.zone], wraps: ['trai', 'khong'], ideas: ['A', 'B'], style: 's', bindings: '' });
  assert.equal(both.match(/one large figure stands/g).length, 1);
});

test('the page of the large person is the one chosen, and counts as a change of the page', () => {
  const pairs = [{ vi: { text: 'a' }, en: { text: 'b' } }];
  const spread = { from: 1, to: 1, layout: 'mot-goc', dark: 'khong', scenes: [], card: 'P01' };
  assert.deepEqual([leadSide(spread), leadOf(spread), figuresOf(spread).length], ['trai', 'trai', 1]);
  const before = signature(spread, pairs);
  spread.lead = 'phai';
  assert.notEqual(signature(spread, pairs), before);
  assert.ok(figuresOf(spread)[0].left > book.page.width);
  assert.equal(leadOf(spread, { id: 'P01', camera: 'Toàn cảnh' }), '');
  const pair = { layout: 'hai-canh-lon', scenes: [{ side: 'trai', characters: ['A'] }, { side: 'phai', characters: ['A', 'B', 'C'] }] };
  assert.deepEqual([leadSide(pair), leadOf(pair)], ['trai', '']);
  assert.equal(figuresOf({ ...pair, lead: 'hai-ben' }).length, 2);
  const spreads = [{ layout: 'mo-chuong' }, { ...pair, from: 1, to: 1, lead: 'hai-ben', dark: 'khong' }];
  setLayout(spreads, 1, 'mot-goc'); // knows one corner only
  assert.equal(spreads[1].lead, undefined);
});

test('three small scenes are gone from the choices but an old plan still opens', () => {
  assert.equal(book.layouts['ghep-canh'].old, true);
  const scene = side => ({ side, description: side, characters: [] });
  const spreads = [{ layout: 'mo-chuong' }, { from: 2, to: 2, layout: 'ghep-canh', dark: 'khong', scenes: ['trai', 'giua', 'phai'].map(scene) }];
  assert.equal(scenesOf(spreads[1]).length, 3);
  setLayout(spreads, 1, 'canh-rong');
  assert.deepEqual(spreads[1].scenes.map(({ side, description }) => [side, description]), [['ca-hai', 'trai giua phai']]);
  const told = readLayout(JSON.stringify({ together: [], turns: [], pictures: [{ at: 2, from: 2, to: 2, layouts: ['ghep-canh', 'hai-canh-lon', 'mot-goc', 'canh-lon'], scenes: [scene('ca-hai')] }] }), { paragraphs: [{ text: 'a' }, { text: 'b' }] });
  assert.deepEqual(told.pictures[0].layouts, ['canh-lon']); // the new ones are chosen by hand
});
