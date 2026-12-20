import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const load = Module._load;
const plain = file => String(file).replace(/^file:/, '');
Module._load = (name, parent, ...rest) => (name === 'fs' && parent?.filename?.endsWith('volume.js')
  ? { readdir: async file => fs.readdirSync(plain(file)), lstatSync: file => fs.lstatSync(plain(file)), readFileSync: (file, ...more) => fs.readFileSync(plain(file), ...more) } : load(name, parent, ...rest));
const { chapterCode, pictureCode, readCode, chapterInName, findChapters } = require('../indesign/volume.js');
Module._load = load;

test('codes name volume, chapter and picture', () => {
  assert.equal(chapterCode('54', '1'), 'T54_C1');
  assert.equal(pictureCode(chapterCode('54', '1'), 1), 'T54_C1.01');
  assert.equal(pictureCode(chapterCode('5', '12'), 34), 'T05_C12.34');
  assert.equal(chapterCode('54', ''), '');
});

test('codes with letters are still understood', () => {
  const chapters = code => readCode(code)?.chapter;
  assert.deepEqual(['T53_C1', 'T53_C12', 'T53_B', 'T53_C', 'T53_C01', 'abc'].map(chapters), [1, 12, 2, 3, undefined, undefined]);
  assert.deepEqual(['T53_C2.vi.txt', 'T53_B.vi.txt', 'T53_C.vi.txt', 'chuong11.vi.txt', 'T53_C2.01.psd', 'x.txt'].map(chapterInName), [2, 2, 3, 11, 2, 0]);
});

test('a chapter built again under its new code replaces the old one', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ttpq-volume-'));
  for (const [name, code] of [['T53_B_ban-nhap-3', 'T53_B'], ['T53_C2_ban-nhap-1', 'T53_C2'], ['T53_C2_ban-nhap-2', 'T53_C2'], ['T53_A_ban-nhap-1', 'T53_A']]) {
    fs.mkdirSync(path.join(folder, name));
    fs.writeFileSync(path.join(folder, name, code + '.indd'), '');
  }
  const { chapters, missing } = await findChapters(folder, '53');
  assert.deepEqual(chapters.map(one => one.name), ['T53_A_ban-nhap-1', 'T53_C2_ban-nhap-2']);
  assert.deepEqual(missing, []);
});
