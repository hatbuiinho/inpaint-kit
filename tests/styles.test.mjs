import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const root = mkdtempSync(join(tmpdir(), 'styles-'));
const strip = path => String(path).replace(/^file:/, '');
const uxpFs = {
  readFileSync: (path, ...rest) => fs.readFileSync(strip(path), ...rest), writeFileSync: (path, ...rest) => fs.writeFileSync(strip(path), ...rest),
  lstatSync: path => fs.lstatSync(strip(path)), mkdir: (path, ...rest) => fs.promises.mkdir(strip(path), ...rest), readdir: path => fs.promises.readdir(strip(path)),
};
const kept = new Map();
const load = Module._load;
Module._load = (name, parent, ...rest) => {
  if (/\/plugin\/presets\.js$/.test(parent?.filename ?? '') && name === './settings-file.js') {
    return { get: key => kept.get(key) ?? null, readShared: async file => JSON.parse(readFileSync(join(root, file), 'utf8')),
      set: (key, value) => { kept.set(key, value); writeFileSync(join(root, 'settings.json'), JSON.stringify({ version: 1, values: Object.fromEntries(kept) })); } };
  }
  return name === 'fs' && /\/indesign\//.test(parent?.filename ?? '') ? uxpFs : name === 'uxp' ? { storage: {}, shell: {} }
    : name === './connector.js' ? { defaultRoot: () => root } : load(name, parent, ...rest);
};
const styles = require('../indesign/styles.js');
const photoshop = require('../plugin/presets.js');

test('a preset travels between the two panels, the one saved last counts', async () => {
  assert.ok(styles.read().list.length, 'there is always a style');
  const id = photoshop.save('', 'Blend', 'from Photoshop');
  kept.set('ttpq.preset', id);
  photoshop.save(id, 'Blend', 'from Photoshop');
  assert.equal(styles.read().usual, id);
  assert.equal(styles.read().list[0].style, 'from Photoshop');

  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(await styles.save(id, 'Blend', 'from InDesign'), id);
  assert.equal(styles.read().list[0].style, 'from InDesign');
  assert.equal(await photoshop.sync(), true);
  assert.equal(await photoshop.sync(), false);
  assert.equal(photoshop.list().find(one => one.id === id).style, 'from InDesign');

  await new Promise(resolve => setTimeout(resolve, 5));
  photoshop.save(id, 'Blend 2', 'again Photoshop');
  assert.equal(await photoshop.sync(), false);
  assert.equal(styles.read().list[0].name, 'Blend 2');
});

test('a built-in style is copied, not changed, and an empty one is refused', async () => {
  const id = await styles.save('ttpq-novel', 'Của tôi', 'ink');
  assert.notEqual(id, 'ttpq-novel');
  assert.equal(await photoshop.sync(), true);
  assert.ok(photoshop.list().some(one => one.id === id));
  await assert.rejects(styles.save('', ' ', 'x'), /Nhập tên/);
  await assert.rejects(styles.save('', 'x', 'y'.repeat(8001)), /8000/);
});
