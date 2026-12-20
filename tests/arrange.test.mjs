// node --test tests/arrange.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { checkLayoutRequest, layoutPrompt, readLayout } from '../layout.mjs';
const require = createRequire(import.meta.url);
const { arrange, shareOf } = require('../indesign/arrange.js');
const { checkPlan, ownPage, setLayout, pairUp, cardIds, textHeight } = require('../indesign/plan.js');
const { asPicture } = require('../indesign/storyboard.js');

const chapter = (tall, texts = {}) => ({
  heights: tall.map(height => ({ vi: height, en: height })),
  paragraphs: tall.map((_, index) => ({ text: texts[index + 1] || 'Câu chuyện.', dialogue: String(texts[index + 1] || '').startsWith('“') })),
});
const picture = (card, at, more = {}) => ({ ...asPicture({ id: card, at, from: at, to: at, hero: false }), priority: 'B', ...more });
const ranges = list => list.map(({ from, to, card }) => `${from}-${to}${card ? ' ' + card : ''}`);
const shown = (list, id) => list.find(({ card }) => card === id);

test('the chapter the user complained about: the moment is not squeezed in between two others', () => {
  // Heights of T54 chapter 7, paragraphs 20 to 34, after an opening.
  const one = chapter([200, 74, 57, 40, 40, 40, 40, 176, 40, 142, 176, 57, 125, 74, 23, 74]);
  const pictures = [picture('H05', 2, { priority: 'A', to: 7 }), picture('H06', 8, { priority: 'A' }), picture('H07', 11, { priority: 'A', from: 11, to: 12 }), picture('P04', 13, { priority: 'C', to: 16 })];
  const plan = arrange({ ...one, pictures, together: [{ from: 2, to: 6 }], turns: [{ after: 10, strength: 'manh' }, { after: 12, strength: 'manh' }] });
  assert.deepEqual(checkPlan(plan, one.heights, pictures.map(({ card: id, ...rest }) => ({ id, ...rest }))), [], ranges(plan).join());
  for (const id of ['H05', 'H06', 'H07']) assert.ok(shown(plan, id), id);
  const spread = shown(plan, 'H07');
  assert.ok(!spread.from || (spread.from === 11 && shareOf(spread.layout, textHeight(spread, one.heights)) >= 45));
});

test('every paragraph once and in order, whatever the AI says', () => {
  const one = chapter(Array.from({ length: 60 }, (_, index) => 20 + (index * 37) % 170));
  const plan = arrange({ ...one, pictures: [5, 5, 18, 33, 47].map((at, index) => picture('H' + index, at)), turns: [{ after: 9, strength: 'manh' }] });
  let next = 1;
  for (const { from, to } of plan.filter(spread => spread.from)) { assert.equal(from, next); next = to + 1; }
  assert.equal(next, 61);
  assert.ok(!checkPlan(plan, one.heights).some(({ fatal, text }) => fatal || /template “/.test(text) && /chữ cao/.test(text)));
  assert.deepEqual(plan.filter(({ layout }) => layout.startsWith('mo-chuong')).length, 1);
});

test('speech stays with its introduction, what belongs together is not cut', () => {
  const one = chapter([200, 150, 150, 30, 150, 150, 150], { 4: 'Ngài hỏi:', 5: '“Con đi đâu?”' });
  const plan = arrange({ ...one, together: [{ from: 6, to: 7 }] });
  const ends = plan.map(({ to }) => to);
  assert.ok(!ends.includes(4) && !ends.includes(6), ranges(plan).join());
});

test('a card of priority A always gets a page, one of low priority may go', () => {
  const one = chapter([200, 500, 90, 90]);
  const plan = arrange({ ...one, pictures: [picture('H01', 2, { priority: 'A' }), picture('P01', 2, { priority: 'C' }), picture('H02', 4, { priority: 'A' })] });
  assert.deepEqual([Boolean(shown(plan, 'H01')), Boolean(shown(plan, 'P01')), Boolean(shown(plan, 'H02'))], [true, false, true]);
  assert.equal(shown(plan, 'H01').layout, 'tran-hinh');
});

test('an important moment in one long paragraph gets its own page, by itself or by hand', () => {
  const one = chapter([200, 270, 329, 244, 176]);
  const card = { id: 'H03', priority: 'A', at: 3 };
  const plan = arrange({ ...one, pictures: [picture('H03', 3, { priority: 'A' })] });
  assert.equal(shown(plan, 'H03').layout, 'tran-hinh', ranges(plan).join());
  const byHand = [{ from: 1, to: 1, layout: 'mo-chuong' }, { from: 2, to: 2, layout: 'chi-chu' }, { from: 3, to: 3, layout: 'canh-rong', card: 'H03', scenes: [{ side: 'ca-hai' }], picture: 'T.01', at: 3 }, { from: 4, to: 5, layout: 'chi-chu' }];
  assert.ok(checkPlan(byHand, one.heights, [card]).some(({ index, kind }) => index === 2 && kind === 'narrow'));
  const mended = ownPage(byHand, 2);
  assert.deepEqual(ranges(mended), ['1-1', '2-2', '3-3', '0-0 H03', '4-5']);
  assert.deepEqual([mended[2].picture, mended[2].at, mended[3].picture, mended[3].at], [undefined, 3, 'T.01', undefined]);
  assert.deepEqual(checkPlan(mended, one.heights, [card]), []);
});

test('text runs around a figure only when it is long enough to reach them, and not beside a great moment', () => {
  const plan = (height, more) => arrange({ paragraphs: [{ text: 'a.' }, { text: 'b.' }], heights: [{ vi: 200, en: 200 }, { vi: height, en: height }],
    pictures: [{ at: 2, from: 2, to: 2, weight: 'dang-ve', room: 'vua', layouts: ['nhan-vat', 'canh-rong'], dark: 'khong', scenes: [{ side: 'ca-hai', description: 'x', characters: ['A'] }], ...more }] })
    .find(({ from }) => from === 2).layout;
  assert.equal(plan(150), 'canh-rong', 'the AI asked for a figure, the text is too short');
  assert.equal(plan(300, { layouts: ['canh-rong'] }), 'nhan-vat', 'a low band would be left otherwise');
  assert.notEqual(plan(340, { priority: 'A' }), 'nhan-vat');
  assert.notEqual(plan(371), 'nhan-vat', 'no room to spare beside the figure');
});

test('a page full of text takes a calm ground only beside a picture of the same place', () => {
  const one = chapter([200, 180, 100, 100, 100, 180]);
  const pictures = [picture('H01', 2, { priority: 'A', dark: 'ca-hai' }), picture('H02', 6, { priority: 'A' })];
  const told = { ...one, pictures, together: [{ from: 3, to: 5 }], turns: [{ after: 2, strength: 'manh' }, { after: 5, strength: 'manh' }] };
  const plain = arrange(told);
  const page = plan => plan.find(({ from }) => from === 3);
  assert.deepEqual([page(plain).to, page(plain).layout], [5, 'chi-chu']);
  const calm = arrange({ ...told, grounds: [{ from: 2, to: 5, ground: 'Vách lá trong đêm mưa.' }] });
  assert.deepEqual(ranges(calm), ranges(plain)); // the division stays
  assert.deepEqual([page(calm).layout, page(calm).dark, page(calm).like, page(calm).card, page(calm).scenes[0].characters], ['nen-tinh', 'ca-hai', 'truoc', undefined, []]);
  assert.deepEqual(checkPlan(calm, one.heights), []);
  assert.equal(page(arrange({ ...told, grounds: [{ from: 3, to: 5, ground: 'Vách lá.' }] })).layout, 'chi-chu'); // no picture of that place
  assert.equal(page(arrange({ ...told, grounds: [{ from: 4, to: 6, ground: 'Vách lá.' }] })).layout, 'chi-chu'); // another place on the page too
});

test('a moment never stands on the calm ground, and comes back when the template is changed again', () => {
  const one = chapter([200, 180, 180]);
  const told = { ...picture('H01', 2, { priority: 'A' }), layouts: ['chu-tren-nen', 'nen-tinh'] };
  assert.equal(shown(arrange({ ...one, pictures: [told] }), 'H01').layout, 'canh-rong');
  const spreads = [{ from: 1, to: 1, layout: 'mo-chuong' }, { from: 2, to: 2, layout: 'canh-rong', dark: 'ca-hai', scenes: [] }, { from: 3, to: 3, layout: 'canh-rong', card: 'H02', dark: 'khong', scenes: [{ side: 'ca-hai', description: 'Taru', characters: ['Taru'] }] }];
  const old = structuredClone(spreads[2]);
  setLayout(spreads, 2, 'nen-tinh');
  assert.deepEqual([spreads[2].card, spreads[2].dark, spreads[2].scenes[0].characters], [undefined, 'ca-hai', []]);
  setLayout(spreads, 2, 'canh-rong');
  assert.deepEqual(spreads[2], old);
  setLayout(spreads, 1, 'nen-tinh');
  setLayout(spreads, 2, 'chi-chu');
  assert.ok(checkPlan(spreads, one.heights).some(({ index, text }) => index === 1 && /nền tĩnh/.test(text)));
});

test('two light scenes the AI puts together share a spread, an important one never does', () => {
  const one = chapter([200, 120, 110, 180]);
  const cards = (first = 'C') => [picture('P01', 2, { priority: first }), picture('P02', 3, { priority: 'C' })];
  const pairs = [{ left: 'P01', right: 'P02', side: false, reason: 'Cùng buổi sáng.' }];
  const told = { ...one, turns: [{ after: 3, strength: 'manh' }] };
  const plan = arrange({ ...told, pictures: cards(), pairs });
  const spread = plan.find(({ from }) => from === 2);
  assert.deepEqual([spread.to, spread.layout, spread.card, spread.scenes.map(({ side, card }) => side + card)], [3, 'so-le', undefined, ['traiP01', 'phaiP02']]);
  assert.deepEqual(cardIds(spread), ['P01', 'P02']);
  assert.equal(arrange({ ...told, pictures: cards(), pairs: [{ ...pairs[0], side: true }] }).find(({ from }) => from === 2).layout, 'hai-canh');
  assert.ok(arrange({ ...told, pictures: cards('A'), pairs }).every(({ layout }) => !['so-le', 'hai-canh'].includes(layout)));
});

test('two cards on one spread by hand, and back to one', () => {
  const cards = [{ id: 'P01', at: 2, priority: 'C' }, { id: 'P02', at: 3, priority: 'A' }];
  const spreads = [{ from: 1, to: 1, layout: 'mo-chuong', scenes: [] }, { from: 2, to: 3, layout: 'canh-rong', card: 'P02', dark: 'ca-hai', scenes: [{ side: 'ca-hai', description: 'Hai', characters: ['Taru'] }] }, { from: 0, to: 0, layout: 'tran-hinh', card: 'P01', scenes: [] }];
  pairUp(spreads, 1, 'P01', cards, 'so-le');
  assert.deepEqual([spreads[1].scenes.map(({ side, card, description }) => [side, card, description]), spreads[1].card, spreads[2].card], [[['trai', 'P01', ''], ['phai', 'P02', 'Hai']], undefined, undefined]);
  const { heights } = chapter([200, 100, 100]);
  assert.deepEqual(checkPlan(spreads, heights, cards).map(({ kind }) => kind), ['pair']); // P02 is important
  setLayout(spreads, 1, 'hai-canh');
  assert.deepEqual(cardIds(spreads[1]), ['P01', 'P02']);
  setLayout(spreads, 1, 'chi-chu');
  assert.deepEqual(cardIds(spreads[1]), []);
  setLayout(spreads, 1, 'so-le');
  assert.deepEqual(cardIds(spreads[1]), ['P01', 'P02']);
  setLayout(spreads, 1, 'canh-rong');
  assert.deepEqual([spreads[1].card, spreads[1].scenes.length, spreads[1].scenes[0].card], ['P01', 1, undefined]);
});

test('a pair from the AI keeps the order of the story and to light cards', () => {
  const storyboard = [['P01', 2, 'C'], ['P02', 5, 'B'], ['H01', 6, 'A']].map(([id, at, priority]) => ({ id, at, from: at, to: at, priority, hero: false, title: '', text: '' }));
  const payload = { paragraphs: Array(9).fill({ text: 'x' }), storyboard };
  const read = pairs => readLayout(JSON.stringify({ pictures: [], together: [], turns: [], links: [], pairs }), payload).pairs;
  assert.deepEqual(read([{ left: 'P02', right: 'P01', relation: 'cung-luc', reason: 'r' }]), [{ left: 'P01', right: 'P02', side: true, reason: 'r' }]);
  assert.deepEqual(read([{ left: 'P01', right: 'H01', relation: 'dap-lai', reason: '' }, { left: 'P01', right: 'P01', relation: 'dap-lai', reason: '' }]), []);
});

test('a paragraph longer than a page does not stop the division, a wanted number is sought', () => {
  const long = chapter([200, 700, 90]);
  assert.equal(arrange(long).at(-1).to, 3);
  const one = chapter(Array(40).fill(70));
  const free = arrange(one).length;
  assert.ok(Math.abs(arrange({ ...one, target: free + 3 }).length - (free + 3)) <= 1);
});

test('what the AI tells is checked against the chapter and the storyboard', () => {
  const payload = { paragraphs: Array.from({ length: 12 }, (_, index) => ({ text: 'Đoạn ' + (index + 1), dialogue: false })), storyboard: [{ id: 'H01', at: 3, from: 3, to: 4, priority: 'A', title: 'Một', text: 'x' }, { id: 'H02', at: 8, from: 8, to: 8, priority: 'B', title: 'Hai', text: 'x' }] };
  checkLayoutRequest(payload);
  assert.match(layoutPrompt(payload), /\[12\] Đoạn 12/);
  const scene = side => ({ side, description: 'Sân', characters: [] });
  const base = { weight: 'dang-ve', room: 'vua', alone: false, layouts: ['canh-rong'], reason: 'r', dark: 'khong', scenes: [scene('ca-hai')] };
  const told = readLayout(JSON.stringify({
    keyChapters: [], links: [], keyChapter: true, keyReason: 'k',
    together: [{ from: 2, to: 4 }, { from: 4, to: 6 }, { from: 11, to: 40 }], turns: [{ after: 3, strength: 'manh' }, { after: 7, strength: 'manh' }, { after: 12, strength: 'vua' }],
    pictures: [{ ...base, card: 'H01', at: 4, from: 4, to: 5 }, { ...base, card: 'H01', at: 9, from: 9, to: 9 }, { ...base, card: 'H99', at: 9, from: 9, to: 9 },
      { ...base, card: '', at: 10, from: 11, to: 99, layouts: ['hai-canh'], scenes: [scene('phai'), scene('trai')] }, { ...base, card: '', at: 11, from: 11, to: 11, layouts: ['canh-rong'], scenes: [scene('phai'), scene('trai')] }],
  }), payload);
  assert.deepEqual(told.together, [{ from: 2, to: 4 }]);
  assert.deepEqual(told.turns.map(({ after }) => after), [7]);
  assert.deepEqual(told.pictures.map(({ card, at, from, to, layouts }) => [card, at, from, to, layouts[0]]), [['H01', 4, 4, 5, 'canh-rong'], ['H02', 8, 8, 8, 'canh-rong'], [undefined, 10, 10, 12, 'hai-canh']]);
  assert.throws(() => readLayout('{"spreads":[]}', payload), /Hãy thử lại/);
});
