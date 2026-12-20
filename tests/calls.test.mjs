// The panel only finds out in InDesign that a module does not hand out what another one calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const folder = new URL('../indesign/', import.meta.url);
const sources = Object.fromEntries(fs.readdirSync(folder).filter(file => file.endsWith('.js')).map(file => [file, fs.readFileSync(new URL(file, folder), 'utf8')]));
const handedOut = source => {
  const list = /module\.exports = \{([\s\S]*?)\};/.exec(source);
  return list && new Set([...list[1].matchAll(/(?:^|,)\s*(\w+)/g)].map(([, name]) => name));
};

test('every function taken from another module is handed out by it', () => {
  const missing = [];
  let checked = 0;
  for (const [file, source] of Object.entries(sources)) {
    const look = (from, name) => {
      const names = sources[from] && handedOut(sources[from]);
      if (!names) return;
      checked += 1;
      if (!names.has(name)) missing.push(`${file}: ${from} ${name}`);
    };
    for (const [, name, from] of source.matchAll(/const (\w+) = require\('\.\/([\w-]+\.js)'\)/g)) {
      for (const [, used] of source.matchAll(new RegExp(`(?<![\\w.'/-])${name}\\.(\\w+)\\(`, 'g'))) look(from, used);
    }
    for (const [, names, from] of source.matchAll(/const \{([^}]*)\} = require\('\.\/([\w-]+\.js)'\)/g)) {
      for (const one of names.split(',')) if (one.trim()) look(from, one.trim().split(':')[0].trim());
    }
  }
  assert.ok(checked > 100, `only ${checked} found`);
  assert.deepEqual([...new Set(missing)], []);
});

// InDesign's item(i) means "the one that is i-th now". Two shapes on one page once broke every later drawing.
test('all shapes the text runs around are taken away, also two on one page', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = (name, ...rest) => (['fs', 'uxp', './engine.js', './chapter.js'].includes(name) ? { storage: {} } : load(name, ...rest));
  let clearWraps;
  try { ({ clearWraps } = require('../indesign/draw-pages.js')); } finally { Module._load = load; }
  const collection = names => {
    const live = [...names];
    const get = index => { if (index >= live.length) throw new Error('Object is invalid'); return live[index]; };
    return { live, get length() { return live.length; }, item: index => ({ get name() { return get(index); }, remove() { get(index); live.splice(index, 1); } }) };
  };
  const pageOf = (...names) => ({ textFrames: collection([]), polygons: collection(names), ovals: collection([]) });
  const [left, right] = [pageOf('Đường chữ ôm hình', 'của người dùng', 'Đường chữ ôm hình'), pageOf('Đường chữ ôm hình', 'Đường chữ ôm hình')];
  clearWraps({ left, right });
  assert.deepEqual([left.polygons.live, right.polygons.live], [['của người dùng'], []]);
});
