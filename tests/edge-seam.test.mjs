// node --test tests/edge-seam.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { moveEdge, gridCut } = require('../plugin/edge-seam.js');
const { harmonize } = require('../plugin/color-match.js');

const box = (w, h, l, t, r, b) => {
  const out = new Uint8Array(w * h);
  for (let y = t; y < b; y++) out.fill(255, y * w + l, y * w + r);
  return out;
};
const map = (w, h, at) => Float32Array.from({ length: w * h }, (_, i) => at(i % w, Math.floor(i / w)));
const run = (coverage, w, h, difference, more = {}) => moveEdge({ coverage, width: w, height: h, difference, dw: w, dh: h, factor: 1, ...more });

test('gridCut is as cheap as the best of all cuts', () => {
  let seed = 7;
  const random = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n);
  for (let round = 0; round < 150; round++) {
    const w = 4, h = 3, n = w * h;
    const make = () => Int32Array.from({ length: n }, () => random(12));
    const source = make(), sink = make();
    const right = make().map((v, i) => (i % w === w - 1 ? 0 : v)), down = make().map((v, i) => (i >= n - w ? 0 : v));
    const cost = side => {
      let total = 0;
      for (let i = 0; i < n; i++) {
        total += side(i) ? source[i] : sink[i];
        if (i % w < w - 1 && side(i) !== side(i + 1)) total += right[i];
        if (i < n - w && side(i) !== side(i + w)) total += down[i];
      }
      return total;
    };
    let best = Infinity;
    for (let bits = 0; bits < 1 << n; bits++) best = Math.min(best, cost(i => (bits >> i) & 1));
    const cut = gridCut(w, h, new Uint8Array(n).fill(1), source.slice(), sink.slice(), right.slice(), down.slice());
    assert.equal(cost(i => cut[i]), best);
  }
});

test('the edge leaves a changed strip for the quiet place inside it', () => {
  const coverage = box(200, 200, 40, 40, 160, 160);
  const before = coverage.slice();
  // Changed across the left edge, quiet from 6 px inside.
  const result = run(coverage, 200, 200, map(200, 200, (x, y) => (x >= 30 && x < 46) || (x > 80 && x < 120 && y > 80 && y < 120) ? 60 : 0));
  assert.ok(result && result.after < result.before);
  assert.equal(coverage[100 * 200 + 42], 0);
  assert.equal(coverage[100 * 200 + 100], 255);
  assert.equal(coverage[100 * 200 + 158], 255, 'the quiet side stays');
  assert.ok(coverage.every((value, i) => value <= before[i]), 'never grows');
});

test('an edit that fills a tight selection is not cut along a quiet stripe', () => {
  const coverage = box(200, 200, 40, 40, 160, 160);
  const before = coverage.slice();
  run(coverage, 200, 200, map(200, 200, (x, y) => x >= 40 && x < 160 && y >= 40 && y < 160 && !(x >= 48 && x < 54) ? 100 : 0));
  assert.deepEqual(coverage, before);
});

test('equal pictures, feathered, thin and full selections keep their mask', () => {
  const same = map(200, 200, () => 0), noisy = map(200, 200, x => (x < 46 ? 60 : 0));
  const feathered = Uint8Array.from({ length: 40000 }, (_, i) => {
    const x = i % 200, y = Math.floor(i / 200);
    return Math.max(0, Math.min(255, Math.round(255 * (Math.min(x - 30, 170 - x, y - 30, 170 - y) / 20))));
  });
  for (const [coverage, difference] of [
    [box(200, 200, 40, 40, 160, 160), same], [feathered, noisy],
    [box(200, 200, 40, 40, 50, 160), noisy], [new Uint8Array(40000).fill(255), noisy], [new Uint8Array(40000), noisy],
  ]) {
    const before = coverage.slice();
    assert.equal(run(coverage, 200, 200, difference), null);
    assert.deepEqual(coverage, before);
  }
});

test('harmonize uses the option, and leaves the mask alone without it', () => {
  const w = 600, h = 600;
  const original = new Uint8Array(w * h * 3).fill(180), rendered = original.slice();
  for (let y = 280; y < 320; y++) for (let x = 100; x < 172; x++) original.fill(40, (y * w + x) * 3, (y * w + x) * 3 + 3);
  for (let y = 250; y < 290; y++) for (let x = 100; x < 172; x++) rendered.fill(40, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const go = smartEdge => {
    const coverage = box(w, h, 160, 160, 440, 440);
    const { report } = harmonize({ width: w, height: h, coverage, original: { data: original, components: 3 }, rendered: { data: rendered, components: 3 }, options: { colorMatch: true, smartEdge } });
    return { coverage, report };
  };
  assert.deepEqual(go(false).coverage, box(w, h, 160, 160, 440, 440));
  const { coverage, report } = go(true);
  assert.ok(report.edge.after < report.edge.before);
  assert.equal(coverage[300 * w + 164], 0);
  assert.equal(coverage[300 * w + 300], 255);
});
