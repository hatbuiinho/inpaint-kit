// node --test tests/room.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { lower } from '../picture.mjs';
const require = createRequire(import.meta.url);
const { fitFigures, sceneBand } = require('../indesign/draw-plan.js');

test('somebody cut by the foot of the page stays large', () => {
  const area = { width: 811, height: 575, bleed: 8.5 };
  const zones = [{ page: 'trai', left: 48, right: 343, top: 48, bottom: 260 }, { page: 'phai', left: 468, right: 763, top: 48, bottom: 260 }];
  const [near] = fitFigures([{ name: 'Visakha', pose: 'sitting', left: 200, right: 420, top: 400, bottom: 1300 }], area, zones, 'khong');
  assert.ok(near.cut && near.bottom > area.height && near.top >= sceneBand(area, zones, 'khong').top);
  assert.ok(near.right - near.left > 0.2 * area.width * 0.75);
});

test('a lowered sketch goes on above without the border of the sheet', () => {
  const [width, height] = [20, 100];
  const data = Buffer.alloc(3 * width * height);
  for (let y = 0; y < height; y++) data.fill(y === 0 ? 255 : 40 + (y % 2), 3 * width * y, 3 * width * (y + 1)); // a white line on top
  const { data: out } = lower({ width, height, data }, 10);
  assert.ok(out.every(value => value < 60));
  assert.deepEqual(out.subarray(3 * width * 60, 3 * width * 61), data.subarray(3 * width * 50, 3 * width * 51));
});
