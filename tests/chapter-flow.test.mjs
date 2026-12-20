// node --test tests/chapter-flow.test.mjs
// Work on a whole chapter and the way to Photoshop, with a pretended Connector, InDesign and panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDirectionRequest, readDirection, sizes as sizeIds, angles as angleIds } from '../direction.mjs';
import { readFaults } from '../check.mjs';
import { addLayer, sketchLayers, mergedPicture, pictureJob, readPng, sketchLayer, writePng } from '../picture.mjs';
import { scenesPrompt } from '../scenes.mjs';
const require = createRequire(import.meta.url);
const Module = require('node:module');
const load = Module._load;
const strip = path => String(path).replace(/^file:/, '');
const uxpFs = {
  ...Object.fromEntries(['readFileSync', 'writeFileSync', 'lstatSync'].map(name => [name, (path, ...rest) => fs[name](strip(path), ...rest)])),
  ...Object.fromEntries(['readdir', 'mkdir', 'unlink'].map(name => [name, path => fs.promises[name](strip(path))])),
};
const root = fs.mkdtempSync(join(tmpdir(), 'ttpq-root-'));
const sent = [];
let replies = {};
const connector = { defaultRoot: () => root, send: async (payload, { files = {}, keep = {} } = {}) => {
  sent.push({ ...payload, files });
  for (const path of Object.values(keep)) fs.writeFileSync(path, 'ảnh');
  for (const path of [payload.output, ...(payload.outputs || [])].filter(Boolean)) fs.writeFileSync(path, 'ảnh');
  const reply = replies[payload.action || payload.type];
  if (reply instanceof Error) throw reply;
  return (typeof reply === 'function' ? reply(payload) : reply) || {};
} };
const zone = { page: 'phai', left: 468, right: 763, top: 48, bottom: 220, ink: [0, 0, 0], single: true };
const area = { width: 811, height: 575, bleed: 8.5 };
const pages = {
  free: async () => {},
  area, psdOf: ({ folder }, name) => `${folder}/hinh/${name}.psd`, chapter: async one => one,
  measureText: async () => ({ zones: [zone], passage: 'Lời truyện.', dark: false, before: '', after: '' }),
  previewText: async (current, name, tries) => tries.map(({ output }) => { fs.writeFileSync(output, 'chữ'); return []; }),
  show: () => '', applyPicture: async () => ({ problems: [], saved: true }),
};
const opened = [];
const uxp = { shell: { openPath: async path => { opened.push(path); return ''; } }, storage: { localFileSystem: {} } };
const engine = { ready: async () => {}, host: {} };
Module._load = (name, ...rest) => (name === 'fs' ? uxpFs : name === './connector.js' ? connector : name === './draw-pages.js' ? pages : name === 'uxp' ? uxp : name === './engine.js' ? engine : load(name, ...rest));
const draw = require('../indesign/draw.js');
const makeView = require('../indesign/draw-view.js');
const { signature } = require('../indesign/chapter.js');
Module._load = load;
const direction = require('../indesign/direction.js');
const { requestOf } = require('../indesign/repair.js');
const { inFours, wanted } = require('../indesign/draw-batch.js');

const empty = { columns: [{ page: 'phai', worst: 9, rows: Array(541).fill(null) }], figures: [{ page: 'phai', rows: Array(541).fill([]) }] };
const staging = { shot: 'Toàn cảnh', wrap: 'khong', picture: 'A wide yard.', light: 'Sun.', changed: '', figures: [] };
function chapter(count) {
  sent.length = 0;
  opened.length = 0;
  replies = { measure: { ...empty, look: false }, cut: ({ outputs }) => ({ panels: outputs.map(one => one && empty) }), 'scene-staging': staging, 'scene-prompt': { prompt: 'AI viết', wrap: 'khong' }, place: { enlarged: 1 } };
  const folder = fs.mkdtempSync(join(tmpdir(), 'ttpq-chapter-'));
  for (const name of ['ve', 'hinh']) fs.mkdirSync(`${folder}/${name}`);
  const records = Array.from({ length: count }, (_, index) => ({ name: 'H' + (index + 1), prompt: index ? `Cảnh ${index + 1}` : '', promptWrap: 'khong', promptUndo: null, finalWish: '', people: [], own: [], ideas: null, sheets: 0, options: [], chosen: -1, finals: [], shown: -1 }));
  const job = record => ({ current: { folder }, record, presets: [], say: () => {}, isCancelled: () => false });
  return { folder, records, job };
}

test('the storyboard: several spreads in one drawing, each waits for its approval', async () => {
  const { folder, records, job } = chapter(3);
  await draw.rough(records.map(job));
  assert.equal(sent.filter(({ type }) => type === 'image').length, 1);
  const { prompt } = sent.find(({ type }) => type === 'image');
  assert.match(prompt, /Bottom left, a page of its own/);
  assert.match(prompt, /Bottom right: not used/);
  const cut = sent.find(({ action }) => action === 'cut');
  assert.equal(cut.outputs[3], null);
  assert.equal(cut.each.length, 4);
  for (const record of records) {
    assert.equal(record.agreed, false);
    assert.equal(record.options.length, 1);
    assert.ok(fs.existsSync(record.options[0].file) && fs.existsSync(record.options[0].text));
    assert.equal(JSON.parse(fs.readFileSync(`${folder}/ve/${record.name}.json`, 'utf8')).agreed, false);
    assert.ok(!wanted(record, 'final'), 'not drawn before it is agreed to');
  }
  assert.equal(records[0].prompt, 'AI viết');
  records[0].agreed = true;
  assert.ok(wanted(records[0], 'final'));
  await draw.complete(job(records[0]));
  const last = sent.filter(({ type }) => type === 'image').at(-1);
  assert.equal(last.files['ref-1.png'], records[0].options[0].file);
});

test('four long scenes still fit into one drawing', async () => {
  const { records, job } = chapter(4);
  replies['scene-staging'] = { ...staging, picture: 'Một cảnh rất dài. '.repeat(90), light: 'Nắng. '.repeat(45) };
  await draw.rough(records.map(job));
  const { prompt } = sent.find(({ type }) => type === 'image');
  assert.ok(prompt.length <= 12_000);
  assert.equal(prompt.match(/Kept free in this panel/g).length, 4);
  assert.deepEqual(inFours([1, 2, 3, 4, 5]), [[1, 2, 3, 4], [5]]);
});

test('the director: what the user set stays, and the words go along when a scene is staged', async () => {
  const { folder, records, job } = chapter(2);
  records[0].direction = { size: 'dac-ta', angle: 'cao', light: 'Trăng', feeling: 'Lặng', own: true };
  const given = { size: 'mien-man', angle: 'thap', light: 'Nắng sớm vàng', feeling: 'Mong manh' };
  replies['chapter-direct'] = { spreads: records.map(({ name }) => ({ id: name, ...given })) };
  const list = records.map(record => ({ record, passage: 'Lời', description: '', dark: false, room: 'no text' }));
  const { count, missing } = await draw.direct({ current: { folder }, list, isCancelled: () => false });
  assert.deepEqual([count, missing], [1, 0]);
  assert.match(sent[0].spreads[0].fixed, /detail/);
  assert.equal(records[0].direction.size, 'dac-ta');
  await draw.rough([job(records[1])]);
  const asked = sent.find(({ type }) => type === 'scene-staging');
  assert.match(asked.direction, /vast shot.*from low/s);
  assert.match(scenesPrompt({ description: '', ...JSON.parse(JSON.stringify(asked)), dark: false }, true), /<chapter_direction>[\s\S]*Nắng sớm vàng/);
});

test('monotony is told by its numbers; the ids are those of the Connector', () => {
  assert.deepEqual(Object.keys(direction.sizes), sizeIds);
  assert.deepEqual(Object.keys(direction.angles), angleIds);
  const at = (number, size, angle) => ({ number, direction: { size, angle } });
  const notes = direction.monotony([at(1, 'toan-canh', 'cao'), at(2, 'toan-canh', 'cao'), at(3, 'toan-canh', 'thap'), at(5, 'can-canh', 'cao')]);
  assert.deepEqual(notes.map(({ number }) => number), [2, 3]);
  assert.equal(direction.monotony([at(1, 'toan-canh', 'cao'), at(2, 'can-canh', 'cao')]).length, 0);
});

test('answers of the director are kept only for spreads that were asked about, once', () => {
  const spreads = ['a', 'b'].map(id => ({ id, passage: 'x', description: '', weight: '', room: '', prompt: '', fixed: '', characters: [] }));
  checkDirectionRequest({ spreads });
  assert.throws(() => checkDirectionRequest({ spreads: [spreads[0], spreads[0]] }));
  const one = { size: 'toan-canh', angle: 'cao', light: '', feeling: '' };
  const reply = readDirection(JSON.stringify({ arc: '', spreads: [{ id: 'a', ...one }, { id: 'a', ...one }, { id: 'z', ...one }, { id: 'b', ...one, size: 'x' }] }), { spreads });
  assert.deepEqual(reply.spreads.map(({ id }) => id), ['a']);
});

test('faults come back as boxes on the spread; a wrong moment has none', () => {
  const box = { left: 0, top: 500, right: 500, bottom: 1000 };
  const { issues, holy } = readFaults(JSON.stringify({ holy: true, faults: [{ kind: 'ban-tay', text: 'Sáu ngón', fix: 'Vẽ lại bàn tay', ...box }, { kind: 'sai-canh', text: 'Sai giờ', fix: '', ...box }, { kind: 'dep-hon', text: 'x', fix: '', ...box }] }), area);
  assert.ok(holy);
  assert.equal(issues.length, 2);
  assert.ok(Math.abs(issues[0].box.right - area.width / 2) <= 1 && issues[0].box.bottom === Math.round(area.height + area.bleed));
  assert.equal(issues[1].box, null);
});

test('to Photoshop: the area, the words, and the text to keep clear of', async () => {
  const { records: [record], job, folder } = chapter(1);
  fs.writeFileSync(`${folder}/ve/H1-dep1.png`, 'x');
  record.finals.push({ file: `${folder}/ve/H1-dep1.png`, text: `${folder}/ve/H1-dep1-chu.png`, title: 'Theo prompt', picture: 'Sân', wrap: 'khong', wraps: [], problems: ['Không đủ chỗ để chữ tránh nhân vật ở trang phải.'], flowed: true, placed: false });
  record.shown = 0;
  replies['picture-check'] = { holy: false, issues: [{ kind: 'ban-tay', text: 'Sáu ngón', fix: 'Vẽ lại bàn tay năm ngón.', box: { left: 100, top: 400, right: 140, bottom: 440 } }] };
  const { issues, seen } = await draw.inspect(job(record));
  assert.ok(seen && issues.length === 2);
  const { psd, fresh, selected } = await draw.repair(job(record), issues[0]);
  assert.ok(fresh && selected && record.finals[0].placed, 'the picture has to be in the PSD first');
  assert.ok(psd.endsWith('/hinh/H1.psd'));
  const request = JSON.parse(fs.readFileSync(root + '/sua-anh.json', 'utf8'));
  assert.ok(request.region.left > 0.5 && request.region.right === 1, 'the right page only');
  assert.match(request.prompt, /Đổi tư thế/);
  assert.match(request.prompt, /chỗ in chữ: giữ nền sáng/);
  assert.equal(request.text.length, 1);
  const hand = requestOf({ name: 'H1', psd, issue: issues[1], zones: [], area, id: 'x', at: 1 });
  assert.equal(hand.prompt, 'Vẽ lại bàn tay năm ngón.');
  assert.ok(hand.region.right < 0.3);
  record.finals[0].edited = `${folder}/ve/H1-dep1-ps1.png`; // changed in Photoshop since
  assert.equal(draw.faultsOf(record.finals[0]).seen, false);
});

test('the Photoshop panel takes a request once, and opens nothing but a picture of a chapter', () => {
  const photoshop = { app: { documents: [] }, constants: {}, core: {} };
  Module._load = (name, ...rest) => (name === 'photoshop' ? photoshop : name === 'uxp' ? uxp : load(name, ...rest));
  const { accept, guidesFor } = require('../plugin/fix-request.js');
  Module._load = load;
  const now = Date.now();
  const request = requestOf({ name: 'H1', psd: '/a/T54_ban-nhap-1/hinh/H1.psd', issue: null, zones: [zone], area, id: '1', at: now });
  assert.equal(accept(request, null, now).id, '1');
  assert.equal(accept(request, '1', now), null);
  assert.equal(accept(request, null, now + 3_600_000), null);
  assert.equal(accept({ ...request, psd: '/Users/x/.ssh/id' }, null, now), null);
  assert.equal(accept(null, null, now), null);
  assert.equal(accept({ ...request, region: { left: 0.5, right: 0.2, top: 0, bottom: 1 } }, null, now).region, null);
  assert.equal(guidesFor(request.text, { width: 3449, height: 2469 }).length, 5);
});

test('a sheet of different pages: every panel is measured with its own text, unused ones are left out', async () => {
  const folder = fs.mkdtempSync(join(tmpdir(), 'ttpq-cut-'));
  fs.mkdirSync(folder + '/ve');
  fs.writeFileSync(folder + '/ke-hoach.json', '{}');
  const sheet = { width: 412, height: 292, data: Buffer.alloc(412 * 292 * 3, 150) };
  for (let y = 0; y < 292; y++) for (let x = 0; x < 412; x++) if ((x >= 200 && x < 212) || (y >= 140 && y < 152)) sheet.data.fill(255, 3 * (y * 412 + x), 3 * (y * 412 + x) + 3);
  fs.writeFileSync(folder + '/ve/to.png', writePng(sheet));
  const column = { ...zone };
  const none = { columns: [], around: [] };
  // Two scenes in their frames, paper around them.
  const flat = (name, color) => fs.promises.writeFile(folder + '/ve/' + name, writePng({ width: 600, height: 300, data: Buffer.from(Array(600 * 300).fill(color).flat()) }));
  await flat('trai.png', [200, 0, 0]);
  await flat('phai.png', [0, 0, 200]);
  const boxes = [{ left: -area.bleed, top: -area.bleed, right: area.width / 2 + 24, bottom: area.height + area.bleed }, { left: area.width / 2 - 24, top: -area.bleed, right: area.width + area.bleed, bottom: area.height + area.bleed }];
  await pictureJob({ action: 'join', area, output: folder + '/ve/ghep.png', parts: [{ input: folder + '/ve/trai.png', box: boxes[0] }, { input: folder + '/ve/phai.png', box: boxes[1] }] });
  const joined = readPng(fs.readFileSync(folder + '/ve/ghep.png'));
  const at = (x, y) => [...joined.data.subarray(3 * (Math.floor(y * joined.height) * joined.width + Math.floor(x * joined.width))).subarray(0, 3)];
  assert.deepEqual([at(0.1, 0.1), at(0.9, 0.9)], [[200, 0, 0], [0, 0, 200]]);
  assert.ok(at(0.5, 0.5)[0] > 90 && at(0.5, 0.5)[2] > 90, 'one melts into the other at the spine');
  // Cut into its pages and joined again it is the same picture.
  const halves = [folder + '/ve/h1.png', folder + '/ve/h2.png'];
  await pictureJob({ action: 'part', area, input: folder + '/ve/ghep.png', outputs: halves, boxes });
  await pictureJob({ action: 'join', area, output: folder + '/ve/ghep2.png', parts: halves.map((input, index) => ({ input, box: boxes[index] })) });
  const twice = readPng(fs.readFileSync(folder + '/ve/ghep2.png'));
  assert.ok(Math.abs(twice.width - joined.width) < 6);
  assert.ok(Math.abs(twice.data[3 * (200 * twice.width + (twice.width >> 1))] - joined.data[3 * (200 * joined.width + (joined.width >> 1))]) < 12);

  const { panels } = await pictureJob({ action: 'cut', area, input: folder + '/ve/to.png', outputs: [folder + '/ve/a.png', folder + '/ve/b.png', null, null], each: [{ columns: [column], around: [] }, none, none, none] });
  assert.deepEqual([panels[0].columns.length, panels[1].columns.length, panels[2]], [1, 0, null]);
  assert.ok(Math.abs(readPng(fs.readFileSync(folder + '/ve/b.png')).width - 194) < 4); // in the shape of the spread
});

test('a sketch in the PSD is replaced by the next picture, unless Photoshop has saved the file', () => {
  const { isSketch, isUntouched, isPlaceholder, sketchLayer: name, judge } = require('../indesign/pictures.js');
  assert.equal(name, sketchLayer);
  const u32 = value => Buffer.from([value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255]);
  const [width, height] = [40, 30];
  const make = resources => { // flat and empty, as the panel makes it
    const head = Buffer.concat([Buffer.from('8BPS'), Buffer.from([0, 1]), Buffer.alloc(6), Buffer.from([0, 3]), u32(height), u32(width), Buffer.from([0, 8, 0, 3]), u32(0), u32(resources), Buffer.alloc(resources), u32(0)]);
    const row = Buffer.from([256 - 39, 200]); // 40 times the same
    const counts = Buffer.concat(Array(3 * height).fill(Buffer.from([0, 2])));
    return Buffer.concat([head, Buffer.from([0, 1]), counts, ...Array(3 * height).fill(row)]);
  };
  const flat = value => ({ width, height, data: Buffer.alloc(3 * width * height, value) });
  const layers = bytes => Math.abs(bytes.readInt16BE(26 + 4 + 4 + bytes.readUInt32BE(30) + 8));
  const empty = make(28);
  assert.ok(isPlaceholder(empty) && isUntouched(empty) && !isSketch(empty));
  const one = addLayer(empty, flat(50), sketchLayer);
  assert.ok(isSketch(one) && isUntouched(one) && layers(one) === 2);
  const two = addLayer(one, flat(60), sketchLayer);
  assert.equal(layers(two), 2);
  const final = addLayer(two, flat(70), 'AI vẽ - A');
  assert.ok(!isSketch(final) && layers(final) === 2);
  assert.equal(mergedPicture(addLayer(make(40), flat(70), 'x')).data[0], 70);
  const worked = addLayer(addLayer(make(40), flat(50), sketchLayer), flat(60), 'AI vẽ - B');
  assert.equal(layers(worked), 3, 'nothing is taken from a file Photoshop has saved');
  // Moved down: the layer keeps every row of the sketch, those below the page too, over a ground of its own.
  const rows = { width, height, data: Buffer.from(Array.from({ length: 3 * width * height }, (_, i) => 10 + Math.floor(i / 3 / width))) };
  const { image, layers: whole } = sketchLayers(rows, width, height, 12);
  const lowered = addLayer(one, image, sketchLayer, whole);
  assert.ok(isSketch(lowered) && isUntouched(lowered) && layers(lowered) === 3);
  assert.deepEqual([whole[1].top, whole[1].image.height, Buffer.compare(whole[1].image.data, rows.data)], [12, height, 0]);
  const seen = mergedPicture(lowered);
  assert.deepEqual([seen.data[3 * 12 * width], seen.data[3 * 29 * width]], [10, 27]);
  const info = 26 + 4 + 4 + 28 + 8 + 2;
  const top = [0, 1].reduce(at => { const next = at + 18 + 6 * 3 + 12; return next + 4 + lowered.readUInt32BE(next); }, info);
  assert.deepEqual([0, 4, 8, 12].map(i => lowered.readInt32BE(top + i)), [12, 0, height + 12, width]);
  assert.equal(layers(addLayer(lowered, flat(70), 'AI vẽ - A')), 2, 'sketch and ground go together');
  assert.equal(judge({ status: 'NORMAL', ppi: 300, widthPt: 800, sketch: true }, { dpi: 300, soft: 200 }).tag, 'PHÁC');
});

test('the note about a picture goes next to the spread, once; other notes and text stay', async () => {
  Module._load = (name, ...rest) => (name === 'fs' ? uxpFs : name === 'uxp' ? uxp : name === './engine.js' ? { ...engine, inPoints: work => work() } : load(name, ...rest));
  const { asideNotes } = require('../indesign/draw-pages.js');
  Module._load = load;
  const frame = (layer, contents, more) => ({ itemLayer: { name: layer, locked: false }, contents, locked: false, geometricBounds: [60, 235, 160, 575], ...more });
  const note = frame('GHI CHU (khong in)', 'T54_C6.01 · Mở chương có hình\rMưa');
  const others = [frame('GHI CHU (khong in)', 'Thầy dặn xem lại'), frame('CHU', 'T54_C6.01 · x'), frame('GHI CHU (khong in)', 'T54_C6.01 · y', { locked: true })];
  const list = [note, ...others];
  const spread = { pages: { length: 2, item: () => ({}) }, textFrames: { length: list.length, item: index => list[index], everyItem: () => ({ getElements: () => list }), [Symbol.iterator]: () => list[Symbol.iterator]() } };
  let saves = 0;
  const doc = { modified: false, save: async () => { saves++; }, rectangles: { itemByName: name => (name === 'T54_C6.01' ? { isValid: true, parentPage: { parent: spread } } : { isValid: false }) } };
  assert.deepEqual(await asideNotes({ doc }, ['T54_C6.01', 'T54_C6.02']), { moved: 1, saved: true });
  const [top, left, bottom, right] = note.geometricBounds;
  assert.ok(right < -8 && Math.round(right - left) === 340 && top === 60 && bottom === 160);
  assert.ok(others.every(one => one.geometricBounds[1] === 235));
  assert.equal((await asideNotes({ doc }, ['T54_C6.01'])).moved, 0);
  assert.equal(saves, 1);
});

// ---- The panel itself, on a page that only remembers what was put on it ----

class Node {
  constructor(tag, className = '', text = '') { Object.assign(this, { tagName: tag, childNodes: [], attributes: {}, style: {}, text, listeners: {}, className }); this.classList = { add: name => { this.className += ' ' + name; } }; }
  appendChild(node) { node.parentNode = this; this.childNodes.push(node); return node; }
  get lastChild() { return this.childNodes.at(-1); }
  set innerHTML(value) { this.childNodes = []; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, work) { this.listeners[name] = work; }
  all() { return [this, ...this.childNodes.flatMap(one => one.all())]; }
  find(text) { return this.all().find(one => one.text.startsWith(text) && !one.disabled); }
}
test('the panel: direct, sketch, agree, draw, check, approve and place a chapter', async () => {
  const { folder } = chapter(0);
  global.document = { activeElement: null };
  const element = (tag, className, text) => new Node(tag, className, text);
  const onPress = (node, work) => { node.press = work; };
  const button = (text, work, { on, disabled } = {}) => { const node = element('div', on ? 'btn on' : 'btn', text); node.press = work; node.disabled = disabled; return node; };
  const pairs = [1, 2].map(n => ({ vi: { text: 'Đoạn ' + n }, en: { text: 'Paragraph ' + n } }));
  const spreads = pairs.map((_, index) => ({ from: index + 1, to: index + 1, layout: 'canh-rong', dark: 'khong', picture: 'H' + (index + 1), scenes: [{ description: 'Sân', characters: [] }] }));
  const state = { chapter: { folder, code: 'T' }, spreads, script: { pairs }, heights: [{ vi: 100, en: 100 }, { vi: 100, en: 100 }] };
  for (const spread of spreads) spread.built = signature(spread, pairs);
  const body = element('div');
  const shownPages = [];
  let last = '';
  let failed = null;
  let work = Promise.resolve();
  let view;
  view = makeView({ element, button, onPress, focusOn: () => {}, fitText: () => {}, openSpread: () => {}, showPages: at => shownPages.push(at), state, openSettings: () => {}, painter: () => ({}), allowCancel: () => {}, isCancelled: () => false, chosenModel: () => ({}),
    run: job => { work = job().catch(error => { failed = error; }); return work; }, say: text => { last = text; }, needConnector: async () => {}, needPainter: async () => 2, render: () => view.chapterPart(body) });
  await view.refresh();
  const press = async text => {
    view.chapterPart(body);
    const node = body.find(text);
    assert.ok(node, `no button "${text}" among: ${body.all().filter(one => one.press).map(one => one.text).join(' | ')}`);
    node.press();
    await work;
    if (failed) throw failed;
  };
  replies['chapter-direct'] = ({ spreads: list }) => ({ spreads: list.map(({ id }) => ({ id, size: 'toan-canh', angle: 'cao', light: 'Nắng', feeling: 'Yên' })) });
  view.chapterPart(body);
  const head = body.all().find(one => one.className.includes('fold') && one.press); // "Đạo diễn cả chương" is a line that opens
  head.press();
  const buttons = () => body.all().filter(one => one.press && one.className.startsWith('btn'));
  view.chapterPart(body);
  buttons().find(one => one.text === 'Đạo diễn cả chương').press();
  await work;
  assert.equal(failed, null);
  assert.match(last, /Đã đạo diễn 2 trang/);
  assert.match(sent.find(({ type }) => type === 'chapter-direct').spreads[0].room, /upper part down to \d+%/);
  view.chapterPart(body);
  assert.ok(body.find('Đôi 1 và 2 cùng toàn cảnh'), 'the repetition is told');

  await press('Phác thô 2 trang · 1 lượt');
  assert.match(last, /Đã xong 2\/2/);
  body.all().filter(one => one.press && one.className.startsWith('option')).at(-1).press();
  assert.deepEqual(shownPages, [1], 'a card leads to its pages in InDesign');
  // To leaf through in InDesign; a PSD saved by Photoshop is left alone.
  const psdWith = resources => { const bytes = Buffer.alloc(200); bytes.write('8BPS'); bytes.writeUInt16BE(1, 4); bytes.writeUInt32BE(resources, 30); return bytes; };
  fs.writeFileSync(folder + '/hinh/H1.psd', psdWith(28));
  fs.writeFileSync(folder + '/hinh/H2.psd', psdWith(100));
  await press('Đặt 2 phác vào PSD để xem');
  assert.match(last, /Đã đặt 1\/2 phác[\s\S]*Đôi 2: PSD có phần bạn đã sửa trong Photoshop/);
  assert.equal(sent.filter(({ action }) => action === 'place').length, 1);
  assert.equal(sent.find(({ action }) => action === 'place').name, sketchLayer);
  sent.length = 0;
  await press('Duyệt 2 trang chữ vừa');
  const untouched = psdWith(28);
  const own = JSON.parse(fs.readFileSync(folder + '/ve/H2.json', 'utf8'));
  assert.ok(!own.options[0].placed);
  const { placeSketch, load: read, isWorkedOn } = require('../indesign/draw.js');
  const asked = read({ folder }, 'H2', [], [], '');
  assert.equal(isWorkedOn({ folder }, 'H2'), true);
  assert.equal(await placeSketch({ current: { folder }, record: asked, say: () => {}, over: true }), '', 'asked for on its own page it goes on top');
  fs.writeFileSync(folder + '/ve/H2.json', JSON.stringify(own));
  fs.writeFileSync(folder + '/hinh/H2.psd', untouched);
  await press('Đặt 1 phác đã duyệt vào PSD'); // the other one is there already
  assert.match(last, /Đã đặt 1\/1 phác/);
  sent.length = 0;
  await press('Chọn 2 trang đã duyệt');
  await press('Vẽ 2 trang · 2 lượt');
  assert.match(last, /Đã xong 2\/2/);
  replies['picture-check'] = { holy: true, issues: [] };
  await press('Kiểm lỗi 2 trang');
  assert.match(last, /Đã kiểm 2\/2 trang, 0 trang/);
  await press('Duyệt in');
  await press('Đặt 1 trang đã duyệt');
  assert.match(last, /Đã đặt 1\/1 trang/);
  assert.equal(sent.filter(({ action }) => action === 'place').length, 1);

  // A change to a storyboard card goes into the prompt, unless the prompt was written by hand.
  const cardOne = { id: 'H01', title: 'Mưa', message: '', moment: 'Mưa đổ', setting: 'Chiều', people: [], camera: 'Ngang tầm', avoid: '', link: '→ H02' };
  state.board = { cards: [cardOne] };
  spreads[0].card = 'H01';
  view.useCard(spreads[0]);
  view.editCard(cardOne, 'camera', 'Từ trên cao');
  view.keepCard(cardOne);
  await new Promise(resolve => setTimeout(resolve, 50)); // written in the background
  assert.match(JSON.parse(fs.readFileSync(folder + '/ve/H1.json', 'utf8')).prompt, /Từ trên cao/);
  assert.equal(view.canUse(spreads[0]), false);

  // The card of the placed spread, with a fault that goes to Photoshop.
  const card = element('div');
  const placed = spreads.find(spread => view.stage(spread) === 'da-dat');
  const openCard = () => { card.childNodes = []; view.focused(card, placed, { title: 'Trang', content: () => {}, scene: null, give: null, open: () => {} }); };
  openCard();
  card.all().find(one => one.text === 'Sửa trong Photoshop').press();
  await work;
  assert.equal(failed, null);
  assert.match(opened[0], /\/hinh\/H\d\.psd$/);
  assert.ok(card.find('Đã duyệt in'));

  // One spread sketched again by itself, with what shall be different; its finished picture stays.
  const pressHere = async text => { card.find(text).press(); await work; if (failed) throw failed; openCard(); };
  const boxes = () => card.all().filter(one => one.attributes['data-key']);
  const record = () => JSON.parse(fs.readFileSync(`${folder}/ve/${placed.picture}.json`, 'utf8'));
  const { finals } = record();
  sent.length = 0;
  await pressHere('Phác lại trang này');
  assert.match(last, /Đã phác xong trang này/);
  assert.equal(sent.filter(({ type }) => type === 'image').length, 1);
  assert.ok(!sent.some(({ action }) => action === 'cut'), 'only this spread, over the whole sheet');
  assert.equal(record().finals.length, finals.length);
  assert.equal(record().agreed, false);
  assert.ok(card.find('Duyệt phác') && !card.find('Đặt vào trang'), 'the new sketch is looked at');
  const wish = boxes().find(one => one.attributes['data-key'].endsWith('|dan-phac'));
  wish.value = 'Lùi máy xa hơn';
  wish.listeners.input();
  wish.listeners.change();
  sent.length = 0;
  await pressHere('Phác lại trang này');
  assert.match(sent.find(({ type }) => type === 'scene-staging').prompt, /quan trọng hơn mọi điều ở trên: Lùi máy xa hơn/);
  assert.equal(new Set(boxes().map(one => one.attributes['data-key'])).size, boxes().length, 'every box has a name of its own');
  await pressHere('Bản đẹp');
  assert.ok(card.find('Sửa trong Photoshop') && !card.find('Duyệt phác'));
});
