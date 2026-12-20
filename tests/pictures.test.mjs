// node --test tests/pictures.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { isPlaceholder, sampleRows, detailOf, judge } = require('../indesign/pictures.js');
const { placeholderPsd } = require('../indesign/psd.js');
const { book } = require('../indesign/book.js');

// Rows whose spectrum falls like that of a drawing, enlarged by "scale".
function drawing(scale, width = 2048, count = 30) {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  return Array.from({ length: count }, () => {
    const waves = Array.from({ length: 400 }, (_, i) => ({ f: 0.48 * (i + 1) / 400 / scale, p: 6.283 * random(), a: 60 / (i + 8) }));
    return Uint8Array.from({ length: width }, (_, x) => 128 + waves.reduce((sum, w) => sum + w.a * Math.sin(6.28318 * w.f * x + w.p), 0));
  });
}

test('an enlarged picture is told from one at its own size', () => {
  assert.ok(detailOf(drawing(1)) > 0.85);
  assert.ok(Math.abs(detailOf(drawing(2)) - 0.5) < 0.15);
  assert.ok(detailOf(drawing(3)) < 0.45);
  assert.equal(detailOf(Array.from({ length: 30 }, () => new Uint8Array(2048).fill(200))), null);
});

test('our own placeholder is recognised, and its packed rows read back', () => {
  const bytes = placeholderPsd({ width: 600, height: 200, dpi: 300, background: [1, 2, 3], rectangles: [{ left: 100, top: 0, right: 400, bottom: 200, color: [9, 8, 7] }] });
  assert.ok(isPlaceholder(bytes));
  const rows = sampleRows(bytes);
  assert.equal(rows.length, 192);
  assert.deepEqual([rows[0][99], rows[0][100], rows[0][399], rows[0][400], rows[191][599]], [2, 8, 8, 2, 2]);
  assert.ok(!isPlaceholder(new Uint8Array(100)));
  assert.equal(sampleRows(new Uint8Array(100)), null);
});

test('judge', () => {
  const kind = more => judge({ status: 'NORMAL', ppi: 300, widthPt: 827.7, placeholder: false, detail: 1, ...more }, book.print);
  assert.equal(kind({}).kind, 'good');
  assert.equal(kind({ detail: null }).measured, false);
  assert.equal(kind({ detail: 0.8 }).kind, 'good');
  assert.equal(kind({ ppi: 299.7 }).kind, 'good');
  assert.equal(kind({ placeholder: true }).kind, 'empty');
  assert.equal(kind({ status: 'LINK_MISSING' }).kind, 'missing');
  assert.equal(kind({ status: 'LINK_OUT_OF_DATE' }).kind, 'stale');
  assert.match(kind({ ppi: 178 }).text, /178 dpi: rộng 2046 px, cần 3449 px/);
  assert.equal(kind({ detail: 0.45 }).kind, 'soft');
  assert.equal(kind({ ppi: 616, detail: 0.45 }).kind, 'good'); // enlarged, yet enough for print
});
