// node --test tests/layout-plan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { checkPlan, keep, leadOf } = require('../indesign/plan.js');
const { book } = require('../indesign/book.js');

// One paragraph per spread, each with the given height of text.
const plan = parts => {
  let next = 0;
  const heights = [];
  const spreads = parts.map(([layout, height]) => {
    if (layout === 'tran-hinh') return { layout, from: 0, to: 0 };
    heights.push({ vi: height, en: height - 20 });
    next++;
    return { layout, from: next, to: next };
  });
  return { spreads, heights };
};
const check = parts => { const { spreads, heights } = plan(parts); return checkPlan(spreads, heights); };
const open = ['mo-chuong', 200];

test('a varied chapter has no remarks', () => {
  assert.deepEqual(check([open, ['canh-rong', 350], ['canh-rong', 350], ['chi-chu', 480], ['nhan-vat', 335], ['tran-hinh'], ['tran-hinh'], ['canh-rong', 350]]), []);
});

test('one template three times in a row gets one remark, on the third spread', () => {
  const problems = check([open, ...Array(5).fill(['canh-rong', 300])]);
  assert.deepEqual(problems.map(problem => problem.index), [3]);
  assert.match(problems[0].text, /2–4 trông gần giống nhau/);
  assert.ok(!problems[0].fatal);
  assert.equal(check([open, ...Array(4).fill(['chi-chu', 480])]).length, 1);
});

test('the same template is no remark when the pictures or the shots differ, or the user keeps it', () => {
  assert.deepEqual(check([open, ['canh-rong', 180], ['canh-rong', 230], ['canh-rong', 297], ['canh-rong', 240]]), []); // 60, 51, 40 and 50%
  const same = [open, ...Array(3).fill(['canh-rong', 300])];
  const shots = (...sizes) => [undefined, ...sizes.map(size => ({ size }))];
  const { spreads, heights } = plan(same);
  assert.deepEqual(checkPlan(spreads, heights, [], shots('can-canh', 'toan-canh', 'can-canh')), []);
  assert.match(checkPlan(spreads, heights, [], shots('can-canh', 'can-canh', 'can-canh'))[0].text, /cùng cỡ cảnh/);
  keep(spreads[3], 'same');
  assert.equal(checkPlan(spreads, heights)[0].kept, true);
  spreads[3].layout = spreads[2].layout = spreads[1].layout = 'nhan-vat';
  assert.equal(checkPlan(spreads, heights)[0].kept, false); // the page is another one now
});

test('text that fits nowhere is wrong, how pages look is only a remark', () => {
  const [wrong] = check([open, ['canh-rong', 420]]);
  assert.equal(wrong.kind, undefined);
  assert.ok(check([open, ...Array(4).fill(['chi-chu', 480])]).every(({ kind, fatal }) => kind && !fatal));
});

test('a figure that the text does not reach gets a remark', () => {
  const kinds = height => check([open, ['nhan-vat', height]]).map(({ kind }) => kind);
  assert.deepEqual([kinds(150), kinds(320)], [['idle'], []]);
});

test('a large figure and a wide card do not go together', () => {
  const spread = { layout: 'nhan-vat', card: 'H01' };
  const lead = (camera, shot) => leadOf(spread, { id: 'H01', camera }, shot);
  assert.deepEqual(['Toàn cảnh rộng, từ trên cao', 'Đặc tả bàn tay + khung cửa xa.', 'Cảnh trung rộng trong chòi', 'Cận trung (từ thắt lưng lên)', ''].map(one => lead(one)),
    ['', '', 'nhan-vat', 'nhan-vat', 'nhan-vat']);
  assert.equal(lead('Toàn cảnh', { own: true, size: 'can-canh' }), 'nhan-vat', 'the user decides');
  assert.equal(lead('Cận', { own: true, size: 'mien-man' }), '');
  assert.equal(leadOf({ layout: 'canh-rong' }, null), '');
  const plan = [{ from: 1, to: 1, layout: 'mo-chuong', scenes: [] }, { from: 2, to: 2, layout: 'nhan-vat', card: 'H01', scenes: [] }];
  const kinds = (camera, height) => checkPlan(plan, [{ vi: 100, en: 100 }, { vi: height, en: height }], [{ id: 'H01', camera, priority: 'B' }]).map(({ kind, wide }) => [kind, wide]);
  assert.deepEqual([kinds('Toàn cảnh', 320), kinds('Toàn cảnh', 400), kinds('Cảnh trung', 320)], [[['small', true]], [['small', false]], []]);
});

test('long text beside a large figure gets a remark: there must be some room to spare', () => {
  const seen = height => check([open, ['nhan-vat', height]]).map(({ kind, wide }) => [kind, wide]);
  assert.deepEqual([seen(335), seen(371), seen(420)], [[], [['tight', true]], [['tight', false]]]);
});

test('a picture under long text is said to be only a strip', () => {
  const kinds = height => check([['mo-chuong-hinh', height]]).map(({ kind }) => kind);
  assert.deepEqual([kinds(150), kinds(250)], [[], ['strip']]);
});

test('four dense spreads in a row get a remark even with different templates', () => {
  const dense = [['chi-chu', 480], ['nhan-vat', 420], ['chu-tren-nen', 470], ['hai-goc', 410]];
  const about = parts => check(parts).filter(({ kind }) => kind !== 'tight');
  const problems = about([open, ...dense]);
  assert.deepEqual(problems.map(problem => problem.index), [4]);
  assert.match(problems[0].text, /dày chữ/);
  assert.deepEqual(about([open, ...dense.slice(0, 2), ['tran-hinh'], ...dense.slice(2)]), []);
});

test('the AI planner knows the same templates as the book', async () => {
  const { layoutIds } = await import('../layout.mjs');
  assert.deepEqual([...layoutIds].sort(), Object.keys(book.layouts).sort());
});
