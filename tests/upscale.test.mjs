// node --test tests/upscale.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const u = require('../plugin/upscale.js');
const { frameRule, sameShape } = require('../plugin/crop-frame.js');
const { harmonize } = require('../plugin/color-match.js');

const rules = { codex: [frameRule('codex'), 1254], chatgpt: [frameRule('chatgpt'), 1254], flow: [frameRule('flow', { flowShapes: true }), 2048] };
const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });

test('tiles cover the area, overlap, stay on the canvas and share one shape', () => {
  for (const [name, [rule, answerSide]] of Object.entries(rules)) {
    for (const most of [4, 9]) for (const [doc, area] of [
      [{ width: 4000, height: 4000 }, box(0, 0, 4000, 4000)], [{ width: 6000, height: 4000 }, box(700, 300, 3000, 2600)],
      [{ width: 6000, height: 4000 }, box(100, 900, 5200, 900)], [{ width: 3000, height: 5000 }, box(900, 100, 800, 4500)],
      [{ width: 5000, height: 1300 }, box(0, 0, 5000, 1300)],
    ]) {
      const plan = u.planTiles({ doc, area, rule, answerSide, starred: name === 'flow', most });
      assert.equal(plan.tiles.length, plan.columns * plan.rows);
      assert.ok(plan.tiles.length >= 2 && plan.tiles.length <= most);
      assert.ok(plan.enlarged < plan.single, name + ' gains detail');
      const at = (column, row) => plan.tiles[row * plan.columns + column];
      const first = plan.tiles[0], last = plan.tiles.at(-1);
      assert.ok(first.left <= area.left && first.top <= area.top && last.right >= area.right && last.bottom >= area.bottom);
      for (const tile of plan.tiles) {
        assert.ok(tile.left >= 0 && tile.top >= 0 && tile.right <= doc.width && tile.bottom <= doc.height);
        assert.ok(sameShape({ width: tile.right - tile.left, height: tile.bottom - tile.top }, first && { width: first.right - first.left, height: first.bottom - first.top }));
      }
      for (let row = 0; row < plan.rows; row++) for (let column = 1; column < plan.columns; column++) assert.ok(at(column - 1, row).right - at(column, row).left > 50);
      for (let column = 0; column < plan.columns; column++) for (let row = 1; row < plan.rows; row++) assert.ok(at(column, row - 1).bottom - at(column, row).top > 50);
    }
  }
});

test('a large square takes four tiles, a long strip a single line, a small area is not worth it', () => {
  const [rule, answerSide] = rules.codex;
  const doc = { width: 6000, height: 6000 };
  const square = u.planTiles({ doc, area: box(1000, 1000, 2200, 2200), rule, answerSide });
  assert.deepEqual([square.columns, square.rows], [2, 2]);
  assert.ok(square.enlarged <= 1.05 && square.single > 1.7);
  assert.equal(u.planTiles({ doc, area: box(500, 1000, 4000, 700), rule, answerSide }).rows, 1);
  assert.ok(u.planTiles({ doc, area: box(1000, 1000, 900, 900), rule, answerSide }).single < u.worthwhile);
});

function scene(width, height) {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 3;
    const shape = Math.hypot(x - width * 0.45, y - height * 0.55) < width * 0.2 ? 60 : 0;
    const detail = 18 * Math.sin(x / 5 + y / 17) + 12 * Math.sin(y / 7);
    rgb[at] = 70 + 60 * x / width + shape + detail; rgb[at + 1] = 90 + 50 * y / height + detail; rgb[at + 2] = 120 - shape / 2 + detail;
  }
  return rgb;
}
const meanError = (a, b) => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length;

test('tiles with their own color cast and small shift come back as one even picture', () => {
  const doc = { width: 900, height: 900 };
  const full = box(0, 0, 900, 900);
  const original = scene(900, 900);
  const plan = u.planTiles({ doc, area: full, rule: rules.codex[0], answerSide: 400 });
  assert.equal(plan.tiles.length, 4);
  let worst = 0;
  const pictures = plan.tiles.map((tile, index) => {
    const width = tile.right - tile.left, height = tile.bottom - tile.top;
    const clean = u.cut(original, 3, full, tile);
    const drawn = new Uint8Array(clean.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
      const from = (Math.min(height - 1, y + index % 2 * 2) * width + Math.min(width - 1, x + (index > 1 ? 3 : 0))) * 3 + c;
      drawn[(y * width + x) * 3 + c] = Math.max(0, Math.min(255, clean[from] * (0.88 + 0.06 * index) + [14, -9, 4, -12][index] * (c - 1)));
    }
    worst = Math.max(worst, meanError(drawn, clean));
    const { rgba, report } = harmonize({ width, height, coverage: new Uint8Array(width * height), rendered: { data: drawn, components: 3 },
      original: { data: clean, components: 3 }, options: { align: true, colorMatch: true } });
    assert.ok(!report.misaligned);
    const rgb = new Uint8Array(width * height * 3), flags = new Uint8Array(width * height);
    for (let i = 0; i < flags.length; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgba[i * 4 + c];
    u.lockTones(rgb, clean, width, height);
    return { ...tile, rgb, flags };
  });
  const joined = u.joinTiles(plan, pictures);
  assert.deepEqual([joined.left, joined.top, joined.right, joined.bottom], [0, 0, 900, 900]);
  const error = meanError(joined.rgb, original);
  assert.ok(worst > 8 && error < 3, 'error ' + worst.toFixed(1) + ' -> ' + error.toFixed(1));
});

test('the tone lock removes a cast and keeps detail', () => {
  const original = new Uint8Array(200 * 200 * 3).fill(120);
  const rgb = Uint8Array.from(original, (_, index) => 100 + (Math.floor(index / 3) % 2 ? 20 : -20));
  u.lockTones(rgb, original, 200, 200);
  assert.ok(Math.abs(rgb.reduce((sum, value) => sum + value, 0) / rgb.length - 120) < 1);
  assert.ok(Math.abs(rgb[303] - rgb[300]) >= 39);
});

test('the seam goes around Flow\'s star when a neighbour covers it', () => {
  const picture = (left, value) => ({ ...box(left, 0, 400, 400), rgb: new Uint8Array(400 * 400 * 3).fill(value), flags: new Uint8Array(400 * 400) });
  const a = picture(0, 100), b = picture(300, 104);
  for (let y = 312; y < 352; y++) for (let x = 312; x < 352; x++) a.flags[y * 400 + x] = u.star;
  const joined = u.joinTiles({ columns: 2, rows: 1 }, [a, b]);
  assert.equal(joined.right, 700);
  assert.ok(joined.flags.every(flag => flag === u.good));
});

test('an answer of another shape is found where it lies, another picture is not', () => {
  const width = 900, height = 1100;
  const original = { data: new Uint8Array(width * height * 3), components: 3, width, height };
  const shade = (x, y) => 120 + 45 * Math.sin(x / 23 + Math.sin(y / 41) * 2) + 40 * Math.cos(y / 19 + x / 67) + ((x * 7 + y * 3) % 211 < 40 ? 30 : 0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) original.data.fill(shade(x, y), (y * width + x) * 3, (y * width + x) * 3 + 3);
  const draw = (box, across, down, pick = shade) => {
    const data = new Uint8Array(across * down * 3);
    for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
      data.fill(pick(box.left + (x + 0.5) * (box.right - box.left) / across, box.top + (y + 0.5) * (box.bottom - box.top) / down), (y * across + x) * 3, (y * across + x) * 3 + 3);
    }
    return { data, components: 3, width: across, height: down };
  };
  const frame = box(200, 30, 540, 1000);
  for (const real of [frame, box(170, 30, 602, 1000), box(200, 70, 540, 900), box(200, 30, 540, 1090)]) { // squeezed, wider view, cut off, drawn on below
    const found = u.fitAnswer(draw(real, 580, 964), original, frame);
    assert.ok(found, 'found');
    for (const side of ['left', 'top', 'right', 'bottom']) assert.ok(Math.abs(found[side] - real[side]) <= 4, side + ' ' + found[side] + ' / ' + real[side]);
  }
  assert.equal(u.fitAnswer(draw(frame, 580, 964, (x, y) => 120 + 60 * Math.sin((x + 2 * y) / 31)), original, frame), null);
});

test('tiles for Codex are near 2:3 as long as the canvas has the surroundings', () => {
  const plan = u.planTiles({ doc: { width: 7087, height: 4843 }, area: box(3543, 2890, 3544, 1953), rule: rules.codex[0], answerSide: 1254 });
  const shape = plan.frame.width / plan.frame.height;
  assert.ok(Math.max(shape, 1 / shape) < 1.52, 'shape ' + shape);
  assert.ok(plan.enlarged < 1.45);
});

test('a tile that shows something else is told apart, plain sky is not judged', () => {
  const original = scene(500, 500);
  const softer = original.map((value, index) => (value + original[Math.min(original.length - 1, index + 3)]) / 2 * 0.9 + 8);
  assert.ok(u.likeness(softer, original, 500, 500) > 0.8);
  assert.ok(u.likeness(original.map((_, index) => 120 + 60 * Math.sin(Math.floor(index / 1500) / 9)), original, 500, 500) < u.surelyFits);
  assert.equal(u.likeness(original, new Uint8Array(500 * 500 * 3).fill(200), 500, 500), null);
});

test('saving takes at most four pictures, sharpest up to nine and only as many as show', () => {
  const doc = { width: 7087, height: 4843 };
  const count = (area, most, [rule, answerSide] = rules.codex) => {
    const plan = u.planTiles({ doc, area, rule, answerSide, most });
    return [plan.tiles.length, plan.enlarged <= u.enough];
  };
  const { saving, sharpest } = u.tileLimits;
  assert.deepEqual([saving, sharpest], [4, 9]);
  assert.deepEqual(count(box(3543, 2890, 3544, 1953), sharpest), [6, true]);
  assert.equal(count(box(3543, 2890, 3544, 1953), saving)[1], false);
  assert.deepEqual(count(box(500, 500, 3100, 3100), sharpest), [9, true]);
  assert.deepEqual(count(box(500, 500, 2100, 2100), sharpest), count(box(500, 500, 2100, 2100), saving));
});

test('nine tiles are joined into the picture they were cut from', () => {
  const full = box(0, 0, 900, 900), original = scene(900, 900);
  const plan = u.planTiles({ doc: { width: 900, height: 900 }, area: full, rule: rules.codex[0], answerSide: 370, most: 9 });
  assert.deepEqual([plan.columns, plan.rows], [3, 3]);
  const joined = u.joinTiles(plan, plan.tiles.map(tile => {
    const rgb = u.cut(original, 3, full, tile);
    return { ...tile, rgb, flags: new Uint8Array(rgb.length / 3) };
  }));
  assert.deepEqual(joined.rgb, original);
});

test('a nearly square tile for Codex is made square, and none is between that and 1.4:1', () => {
  const doc = { width: 7087, height: 4843 };
  const plan = u.planTiles({ doc, area: box(0, 1203, 3545, 3640), rule: rules.codex[0], answerSide: 1254 });
  assert.equal(plan.frame.width, plan.frame.height);
  for (let width = 1600; width <= 3600; width += 100) for (const most of [4, 9]) {
    const { frame } = u.planTiles({ doc, area: box(1500, 900, width, 2400), rule: rules.codex[0], answerSide: 1254, most });
    const shape = Math.max(frame.width / frame.height, frame.height / frame.width);
    assert.ok(shape === 1 || shape > 1.39, width + ': ' + shape);
  }
});

test('a small part the model redrew goes back to the original, a large one refuses the tile', () => {
  const original = scene(600, 600);
  const redraw = share => {
    const rgb = original.slice(), flags = new Uint8Array(360000);
    for (let y = Math.round(600 * (1 - share)); y < 600; y++) for (let x = 0; x < 600; x++) rgb.fill(128 + 60 * Math.sin((x + 2 * y) / 9), (y * 600 + x) * 3, (y * 600 + x) * 3 + 3);
    return { rgb, flags, share: u.restoreRedrawn(rgb, original, 600, 600, flags) };
  };
  const same = redraw(0);
  assert.equal(same.share, 0);
  assert.deepEqual(same.rgb, original);
  const little = redraw(0.05);
  assert.ok(little.share > 0 && little.share <= u.mostRedrawn, String(little.share));
  assert.deepEqual(little.rgb.slice(-1800), original.slice(-1800));
  assert.equal(little.flags.at(-1), u.missing);
  assert.ok(redraw(0.4).share > u.mostRedrawn);
});
