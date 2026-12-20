// node --test tests/draw-batch.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fitArea, readPng, toPng, writePng } from '../picture.mjs';
const { wanted, pool, turns } = createRequire(import.meta.url)('../indesign/draw-batch.js');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const flat = (width, height) => ({ width, height, data: Buffer.alloc(width * height * 3, 120) });

test('spreads are drawn side by side, never more than the limit, and one failure stops nothing', async () => {
  let now = 0;
  let most = 0;
  const { results, rest } = await pool([1, 2, 3, 4, 5, 6], 3, async item => {
    most = Math.max(most, ++now);
    await pause(10);
    now--;
    if (item === 2) throw new Error('hỏng');
    return item * 10;
  });
  assert.equal(most, 3);
  assert.equal(results.length, 6);
  assert.deepEqual(results.filter(one => one.error).map(one => one.item), [2]);
  assert.deepEqual(rest, []);
});

test('signed out, or cancelled: what has not started stays undrawn', async () => {
  const out = await pool([1, 2, 3, 4], 1, async item => { if (item === 2) throw Object.assign(new Error('chưa đăng nhập'), { stop: true }); });
  assert.deepEqual(out.rest, [3, 4]);
  assert.match(out.stopped.message, /đăng nhập/);
  let cancelled = false;
  const { rest } = await pool([1, 2, 3], 1, async () => { cancelled = true; }, () => cancelled);
  assert.deepEqual(rest, [2, 3]);
});

test('work on InDesign goes one after the other, also after an error', async () => {
  const inTurn = turns();
  const log = [];
  const work = (name, fails) => inTurn(async () => { log.push(name + '+'); await pause(5); log.push(name + '-'); if (fails) throw new Error(name); });
  await Promise.allSettled([work('a', true), work('b'), work('c')]);
  assert.deepEqual(log, ['a+', 'a-', 'b+', 'b-', 'c+', 'c-']);
});

test('spreads that have pictures are not ticked by themselves', () => {
  const record = { recheck: false, options: [], finals: [] };
  assert.ok(wanted(record, 'sheet') && wanted(record, 'final'));
  assert.ok(!wanted({ ...record, options: [1] }, 'sheet') && wanted({ ...record, options: [1] }, 'final'));
  assert.ok(!wanted({ ...record, finals: [1] }, 'final') && !wanted({ ...record, recheck: true }, 'final'));
});

test('a 4:3 picture is cut to the spread, one that fits stays as it is', () => {
  const area = { width: 800, height: 575, bleed: 8 };
  const { width, height } = fitArea(flat(1200, 900), area);
  assert.equal(width, 1200);
  assert.ok(Math.abs(width / height - 816 / 591) < 0.002);
  const good = flat(816, 591);
  assert.equal(fitArea(good, area), good);
});

test('a JPEG from Flow becomes a PNG', { skip: process.platform !== 'darwin' }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'ttpq-test-'));
  try {
    const png = writePng(flat(40, 30));
    assert.equal(await toPng(png, folder), png);
    await writeFile(join(folder, 'a.png'), png);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', join(folder, 'a.png'), '--out', join(folder, 'a.jpg')], { stdio: 'ignore' });
    const back = readPng(await toPng(await readFile(join(folder, 'a.jpg')), folder));
    assert.deepEqual([back.width, back.height], [40, 30]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
