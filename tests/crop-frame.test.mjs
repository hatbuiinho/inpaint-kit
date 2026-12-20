// node --test tests/crop-frame.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const f = createRequire(import.meta.url)('../plugin/crop-frame.js');

const doc = { width: 6000, height: 4000 };
const free = f.frameRule('codex'), square = f.frameRule('antigravity'), flow = f.frameRule('flow', { flowShapes: true });
const plan = (width, height, rule, more = {}) => f.planFrame({ doc, selection: { width, height }, context: 0.5, rule, answerSide: 1254, ...more });
const shape = ({ frame }) => frame.width / frame.height;

test('a long selection keeps its shape and gets the same surroundings on every side', () => {
  const { frame, crop, context } = plan(2400, 800, free);
  assert.deepEqual(frame, { width: 2880, height: 1280 });
  assert.deepEqual(crop, frame);
  assert.equal(context, 0.2);
});

test('Codex and ChatGPT stop at 3:1 both ways, with real surroundings', () => {
  assert.deepEqual(plan(2400, 300, free).frame, { width: 2880, height: 960 });
  const tall = plan(200, 2400, free);
  assert.deepEqual(tall.frame, { width: 960, height: 2880 });
  assert.deepEqual(tall.crop, tall.frame);
});

test('a small selection keeps all the context asked for, a nearly square one stays square', () => {
  assert.deepEqual(plan(400, 380, free).frame, { width: 600, height: 600 });
  assert.equal(plan(400, 380, free).context, 0.5);
});

test('context gives way to detail only as far as needed', () => {
  const { context, enlarged } = plan(900, 880, free);
  assert.ok(context > 0.2 && context < 0.5);
  assert.ok(enlarged > 0.99 && enlarged <= 1);
});

test('context set below 20% is used as it is, small or large selection', () => {
  for (const context of [0.05, 0.1]) {
    assert.equal(plan(3544, 1902, free, { context }).context, context);
    assert.equal(plan(1000, 500, free, { context }).context, context);
  }
  assert.deepEqual(plan(3544, 1902, free, { context: 0.05 }).frame, { width: 3722, height: 2080 });
  assert.equal(plan(3544, 1902, free, { context: 0.25 }).context, 0.2);
});

test('Flow gets the nearest shape of its menu, upright ones a square for now', () => {
  const wide = plan(3000, 1000, flow, { answerSide: 2048 });
  assert.deepEqual(f.acceptedRatio(flow, wide.frame.width, wide.frame.height), [21, 9]);
  const strip = plan(4500, 200, flow, { answerSide: 2048 });
  assert.deepEqual(f.acceptedRatio(flow, strip.frame.width, strip.frame.height), [4, 1]);
  assert.equal(shape(plan(800, 2000, flow, { answerSide: 2048 })), 1);
  assert.equal(shape(plan(2400, 800, f.frameRule('flow'))), 1); // a Connector that cannot ask for shapes
});

test('bars only when the canvas has no more to give', () => {
  const small = { width: 3000, height: 600 };
  const { frame, crop } = plan(2800, 500, free, { doc: small });
  assert.deepEqual(frame, { width: 3000, height: 1000 });
  assert.deepEqual(crop, { width: 3000, height: 600 });
  const whole = plan(3000, 2500, free, { doc: { width: 3000, height: 2500 } }); // nearly square, no room for a square
  assert.deepEqual(whole.frame, { width: 3000, height: 2500 });
});

test('Flow takes a shape the canvas can fill before a nearer one with bars', () => {
  const { frame, crop } = plan(3600, 400, flow, { doc: { width: 3840, height: 2160 }, answerSide: 2048 });
  assert.deepEqual(f.acceptedRatio(flow, frame.width, frame.height), [21, 9]);
  assert.deepEqual(crop, frame);
});

test('every plan holds the selection and has an allowed shape', () => {
  let seed = 5;
  const random = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, 1 + (seed >> 8) % n);
  for (let round = 0; round < 4000; round++) {
    const canvas = { width: 40 + random(9000), height: 40 + random(9000) };
    const selection = { width: random(canvas.width), height: random(canvas.height) };
    for (const rule of [free, square, flow]) {
      const { frame, crop, context } = f.planFrame({ doc: canvas, selection, context: 0.05 + random(145) / 100, rule, answerSide: 1254 });
      assert.ok(crop.width >= selection.width && crop.height >= selection.height);
      assert.ok(crop.width <= frame.width && crop.height <= frame.height && crop.width <= canvas.width && crop.height <= canvas.height);
      assert.ok(f.acceptedRatio(rule, frame.width, frame.height), JSON.stringify({ canvas, selection, frame }));
      assert.ok(context >= 0.04);
    }
  }
});

test('sizes sent and expected match what was measured', () => {
  const p = plan(2400, 300, free);
  assert.deepEqual(f.sentSize(p, 1254), { outerWidth: 2172, outerHeight: 724, width: 2172, height: 724 });
  assert.deepEqual(f.answerSize(2880, 960, 1254), { width: 2172, height: 724 });
  assert.ok(f.sameShape({ width: 2170, height: 725 }, p.frame));
  assert.ok(f.sameShape({ width: 1584, height: 672 }, { width: 2100, height: 900 }));
  assert.ok(!f.sameShape({ width: 801, height: 1962 }, { width: 960, height: 2880 }));
  assert.ok(!f.sameShape({ width: 1254, height: 1254 }, p.frame));
});

test('a frame made for one model is known to suit another or not', () => {
  assert.equal(f.acceptedRatio(square, 2880, 960), null);
  assert.equal(f.acceptedRatio(free, 4096, 1024), null);
  assert.equal(f.acceptedRatio(flow, 2880, 1280)?.join(), undefined);
  assert.deepEqual(f.acceptedRatio(flow, 1000, 1000), [1, 1]);
});

test('padding keeps the picture in place and carries its edge into the bars', () => {
  const rgb = Uint8Array.from({ length: 4 * 2 * 3 }, (_, i) => i);
  const { bytes, left, top } = f.padPixels(rgb, 4, 2, 4, 8, 1);
  assert.deepEqual([left, top], [0, 3]);
  assert.deepEqual(bytes.slice(3 * 4 * 3, 5 * 4 * 3), rgb);
  assert.deepEqual(bytes.slice(2 * 4 * 3, 3 * 4 * 3), rgb.slice(0, 12));
  assert.equal(f.padPixels(rgb, 4, 2, 4, 2, 1).bytes, rgb);
});

test('Flow\'s star is noticed only when the edit covers it', () => {
  const size = { width: 400, height: 100 };
  const coverage = new Uint8Array(400 * 100);
  coverage[50 * 400 + 200] = 255;
  assert.equal(f.touchesWatermark({ coverage, crop: size, frame: size }), false);
  coverage[83 * 400 + 383] = 255;
  assert.equal(f.touchesWatermark({ coverage, crop: size, frame: size }), true);
});
