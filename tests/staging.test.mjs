// node --test tests/staging.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { addLayer } from '../picture.mjs';
import { readStaging } from '../scenes.mjs';
const { fitFigures, sceneBand } = createRequire(import.meta.url)('../indesign/draw-plan.js');

const area = { width: 811, height: 575, bleed: 8.5 };
const zones = [{ page: 'trai', left: 48, right: 343, top: 48, bottom: 273 }, { page: 'phai', left: 468, right: 763, top: 48, bottom: 324 }];
const person = { name: 'Visakha', pose: 'standing', left: 200, right: 300, top: 200, bottom: 950 };

test('people get smaller until they stand in the free part', () => {
  const [one] = fitFigures([person], area, zones, 'khong');
  assert.ok(one.top >= sceneBand(area, zones, 'khong').top);
  assert.ok(one.right - one.left < 81 * 0.7); // narrower as well
  const foot = zones.map(zone => ({ ...zone, top: 380, bottom: 500 }));
  assert.ok(fitFigures([person], area, foot, 'khong')[0].bottom <= sceneBand(area, foot, 'khong').bottom);
});

test('beside text that flows around it, the large figure may rise higher than the others', () => {
  const both = zones.map(zone => ({ ...zone, bottom: 273 }));
  const tall = { ...person, left: 820, right: 980 };
  const [beside, other] = fitFigures([tall, person], area, both, 'phai');
  const [plain] = fitFigures([tall], area, both, 'khong');
  assert.ok(beside.top < plain.top);
  assert.ok(other.top >= 273);
  const [near] = fitFigures([{ ...person, left: 620, right: 700 }], area, both, 'phai'); // next to the large one
  assert.ok(near.top > 400, 'below the text that got longer');
});

test('boxes that can not be people are left out', () => {
  const { figures } = readStaging(JSON.stringify({ picture: 'x', light: '', changed: '', figures: [person, { ...person, right: 100 }, { ...person, pose: 'bay' }] }));
  assert.equal(figures.length, 1);
  assert.throws(() => readStaging('{}'), /bố cục/);
});

test('a PSD with a saved selection takes a layer and keeps the selection', () => {
  const u16 = value => Buffer.from([value >> 8, value & 255]);
  const u32 = value => Buffer.from([value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255]);
  const [width, height] = [40, 30];
  const head = Buffer.concat([Buffer.from('8BPS'), u16(1), Buffer.alloc(6), u16(4), u32(height), u32(width), u16(8), u16(3), u32(0), u32(0)]);
  const info = Buffer.concat([u16(0), Buffer.alloc(2)]); // layer part without layers yet
  const mask = Buffer.from(Array.from({ length: width * height }, (_, i) => (i % 7 ? 0 : 255)));
  const psd = Buffer.concat([head, u32(4 + info.length + 4), u32(info.length), info, u32(0), u16(0), Buffer.alloc(3 * width * height, 9), mask]);
  const image = { width, height, data: Buffer.alloc(3 * width * height, 77) };
  const once = addLayer(psd, image, 'Một');
  const twice = addLayer(once, image, 'Hai'); // now read from the packed form
  assert.equal(once.readUInt16BE(12), 4);
  const tail = bytes => { // the last channel, unpacked
    const at = 34 + 4 + bytes.readUInt32BE(34);
    let row = at + 2 + 2 * height * 4;
    for (let y = 0; y < 3 * height; y++) row += bytes.readUInt16BE(at + 2 + 2 * y);
    const out = [];
    while (row < bytes.length) { const n = bytes.readInt8(row++); if (n < 0) { out.push(...Array(1 - n).fill(bytes[row++])); } else { out.push(...bytes.subarray(row, row + n + 1)); row += n + 1; } }
    return Buffer.from(out);
  };
  assert.deepEqual(tail(once), mask);
  assert.deepEqual(tail(twice), mask);
});
