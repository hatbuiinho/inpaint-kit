// node --test tests/draw.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cover, cutSheet, toShape, obstacles, readPng, writePng, addLayer, mergedPicture, changedPages, pageView } from '../picture.mjs';
import { readPrompt, readScenes, scenesPrompt } from '../scenes.mjs';
const require = createRequire(import.meta.url);
const { allowedWraps, profileFor, laterProfile, doubtOf, pickReferences, fitText, wrapShape, sheetPrompt, finalPrompt, namedIn, diagramPage, bindingsOf, reflow, fitFigures, chapterSheetPrompt } = require('../indesign/draw-plan.js');
const { placeholderPsd } = require('../indesign/psd.js');

const area = { width: 800, height: 575, bleed: 8 };
const zone = { page: 'phai', left: 460, right: 760, top: 48, bottom: 226, ink: [255, 255, 255] };
const picture = (width, height, color) => {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(color(x, y), 3 * (y * width + x));
  return { width, height, data };
};
const night = [20, 28, 60];
// A light figure at the right edge of the right page, from y = 130 pt down.
const withFigure = picture(816, 591, (x, y) => (x > 650 && y > 138 ? [230, 170, 90] : night));

test('PNG comes back as it was written', () => {
  const image = picture(40, 30, (x, y) => [x * 6, y * 8, (x * y) % 256]);
  assert.deepEqual(readPng(writePng(image)), image);
});

test('the large view has the size of the cut page and the text over the picture', () => {
  const image = { width: 120, height: 70, data: Buffer.alloc(120 * 70 * 3, 200) };
  const text = { width: 50, height: 25, data: Buffer.alloc(50 * 25 * 3), alpha: Buffer.alloc(50 * 25) };
  for (let y = 0; y < 25; y++) text.alpha.fill(255, y * 50, y * 50 + 25); // black on the left half
  const view = pageView(image, text, { width: 100, height: 50, bleed: 10 }, 200);
  assert.deepEqual([view.width, view.height], [200, 100]);
  assert.deepEqual([view.data[3 * (50 * 200 + 40)], view.data[3 * (50 * 200 + 160)]], [0, 200]);
});

test('the transparency of a PNG is read', () => { // 2 × 1 pixels, alpha 0 and 255
  const { alpha } = readPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADElEQVR4nGNggID/AAEIAQBNGY85AAAAAElFTkSuQmCC', 'base64'));
  assert.deepEqual([...alpha], [0, 255]);
});

test('a sheet is cut at its white gaps, also when they are off the middle', () => {
  const sheet = picture(420, 300, (x, y) => (Math.abs(x - 216) < 5 || Math.abs(y - 145) < 5 ? [255, 255, 255] : [x > 216 ? 200 : 20, y > 145 ? 200 : 20, 60]));
  const panels = cutSheet(sheet);
  assert.equal(panels.length, 4);
  assert.deepEqual(panels.map(({ data }) => [data[0], data[1]]), [[20, 20], [200, 20], [20, 200], [200, 200]]);
  for (const { data } of panels) assert.ok(!data.includes(255));
});

test('a sheet with much higher panels above is cut at its gap, and the sky goes before the feet', () => {
  const sheet = picture(420, 300, (x, y) => (Math.abs(x - 210) < 3 || Math.abs(y - 186) < 3 ? [255, 255, 255] : y > 186 ? [0, 0, 200] : y > 110 && x % 8 < 4 ? [90, 20, 0] : [200, 180, 0]));
  const panels = cutSheet(sheet);
  assert.ok(panels.slice(0, 2).every(({ height, data, doubtful }) => height > 176 && !doubtful && data.every((value, index) => index % 3 < 2 || value === 0)), 'nothing of the blue ones below');
  const shaped = toShape(panels[0], area);
  assert.ok(Math.abs(shaped.width / shaped.height - 816 / 591) < 0.02);
  assert.deepEqual(shaped.data.subarray(-30), panels[0].data.subarray(-30)); // the lower end is all there
  assert.ok(cutSheet(picture(420, 300, () => [80, 80, 80])).every(({ doubtful }) => doubtful));
});

test('a pale sky below the gap is neither cut off nor taken for the gap', () => {
  const sheet = picture(400, 300, (x, y) => (Math.abs(x - 200) < 3 || Math.abs(y - 160) < 3 ? [255, 255, 255] : (y < 160 ? y < 60 : y < 230) ? [248, 242, 232] : [90, 60, 30]));
  assert.deepEqual(cutSheet(sheet).map(({ height }) => height), [156, 156, 135, 135]);
});

test('text runs along a figure and keeps its distance', () => {
  const found = obstacles(withFigure, area, [zone]);
  const { wraps, problems } = fitText({ zones: [zone], wrap: 'phai', found, canMove: true });
  assert.deepEqual(problems, []);
  const { edge } = wraps[0];
  const y = edge.points[0][1];
  assert.ok(y > 100 && y < 130, 'starts a little above the head: ' + y);
  const [x] = edge.points[Math.floor(edge.points.length / 2)];
  assert.ok(x > 620 && x < 635, 'about 11 pt from the figure at 643: ' + x);
  assert.deepEqual(wrapShape(edge, zone, 550).at(-1), [774, 550]);
});

test('a sketch that comes too high is lowered, a finished picture never', () => {
  const found = obstacles(withFigure, area, [zone]);
  assert.ok(fitText({ zones: [zone], wrap: 'khong', found, canMove: true }).lower > 90);
  const finished = fitText({ zones: [zone], wrap: 'khong', found, canMove: false });
  assert.equal(finished.lower, 0);
  assert.equal(finished.wraps.length, 1);
});

test('something across the whole column is reported', () => {
  const found = obstacles(picture(816, 591, (x, y) => (y > 150 ? [240, 240, 240] : night)), area, [zone]);
  assert.match(fitText({ zones: [zone], wrap: 'khong', found, canMove: false }).problems[0], /trang phải/);
});

test('text flows around a figure only where there is enough text and room', () => {
  assert.deepEqual(allowedWraps([{ ...zone, page: 'trai' }, zone]), ['trai', 'phai', 'hai-ben', 'giua']);
  assert.deepEqual(allowedWraps([{ ...zone, bottom: 110 }]), []);
  assert.deepEqual(allowedWraps([{ ...zone, bottom: 420 }]), []);
});

test('profiles are found by the name, not by the title', () => {
  const files = ['Bà Matika — Bà mẹ Matika.png', 'Moggallana — Ngài Mục Kiền Liên.png', 'Nhóm gia nhân nhà Visakha.png', 'Pavina — Tỳ kheo Pavina.png', 'Pavina — tiền kiếp thứ 10.png', 'Punna Vaddhana.png', 'Visakha.png', 'Bác Nalini.png'];
  assert.equal(profileFor('tôn giả Maha Moggallana', files), files[1]);
  assert.equal(profileFor('bà Visakha', files), 'Visakha.png');
  assert.equal(profileFor('ông Punna', files), 'Punna Vaddhana.png');
  assert.equal(profileFor('tỳ kheo Pavina', files), files[3]);
  assert.equal(profileFor('bác Nalini', files), 'Bác Nalini.png');
  assert.equal(profileFor('tôn giả Godatta', files), '');
  const others = ['Thị vệ trẻ.png', 'Đức Phật — Thế Tôn (ngồi thiền).png', 'Đức Phật — Thế Tôn (đi đứng).png', 'Punna Vaddhana.png', 'Bác Nalini.png'];
  for (const name of ['Thị nữ', 'Tỳ kheo ni trẻ Uppalavanna', 'em út']) assert.equal(profileFor(name, others), '', name);
  assert.equal(doubtOf('bác Nalini', 'Bác Nalini.png', others), '');
  assert.match(doubtOf('Punna', 'Punna Vaddhana.png', others), /một phần/);
  const dropped = { character: 'Punna', refused: 'Punna Vaddhana.png' };
  assert.equal(laterProfile(dropped, ['Punna Vaddhana.png', 'Punna Sena.png']), '', 'no other guess');
  assert.equal(laterProfile(dropped, ['Punna Vaddhana.png', 'Punna.png']), 'Punna.png', 'the right one, added later');
  assert.equal(laterProfile({ character: 'Punna' }, ['Punna Vaddhana.png']), 'Punna Vaddhana.png');
  assert.match(doubtOf('Đức Phật', others[1], others), /2 ảnh cùng tên/);
  assert.match(doubtOf('Thị nữ', 'Thị vệ trẻ.png', others), /không khớp/);
});

test('four references at most: the sketch, then people, then the rest', () => {
  const people = ['a', 'b', ''].map(path => ({ character: 'x' + path, path }));
  const { used, dropped } = pickReferences({ path: 's', role: 'composition' }, people, [{ path: 'c', role: 'style' }, { path: 'd', role: '' }]);
  assert.deepEqual(used.map(one => one.path), ['s', 'a', 'b', 'c']);
  assert.deepEqual(dropped.map(one => one.path), ['d']);
});

test('the longest sheet prompt stays below the limit of the Connector', () => {
  const ideas = Array(4).fill({ picture: 'x'.repeat(900), light: 'l'.repeat(300), wrap: 'phai' });
  const text = sheetPrompt({ area, zones: [{ ...zone, page: 'trai' }, zone], dark: true, scene: 's'.repeat(700), ideas, style: 'y'.repeat(9000), bindings: 'z'.repeat(700), mood: 'm'.repeat(300) });
  assert.ok(text.length < 12_000, String(text.length));
  assert.ok(diagramPage(area, [zone], 'phai', true).shapes.length >= 4);
});

test('nobody is planned into the fold of the book, and the painter is shown where it is', () => {
  const wide = { width: 810, height: 575, bleed: 8.5 };
  const text = [{ ...zone, page: 'trai', left: 48, right: 343, bottom: 200 }, { ...zone, left: 468, right: 763, bottom: 200 }];
  const person = { name: 'Nalini', pose: 'standing', top: 500, bottom: 900 };
  const at = (more, wrap = 'khong') => fitFigures([{ ...person, ...more }], wide, text, wrap)[0];
  assert.ok(at({ left: 420, right: 495 }).right <= 405 - 41);
  assert.ok(at({ left: 495, right: 600 }).left >= 405 + 41);
  const near = at({ left: 60, right: 490, bottom: 1500 });
  assert.ok(near.right <= 405 - 41 && near.left > -40, 'not pushed off the page');
  const free = at({ left: 100, right: 200 });
  assert.ok(free.right < 165, 'who is clear of it stays');
  const large = at({ left: 300, right: 560, bottom: 1500 }, 'giua');
  assert.ok(large.right > 405 && large.right <= 405 + 29, 'a shoulder may pass over it, not more');
  const two = [{ ...person, left: 303, right: 551, top: 400, bottom: 1660 }, { ...person, name: 'Đạo sĩ', left: 500, right: 822, top: 500, bottom: 1430 }];
  const [one, other] = fitFigures(two, wide, text, 'giua');
  assert.ok(one.right <= 405 - 41 && other.left >= 405 + 41, 'two people have the fold between them');
  const colorAt = (shapes, x, y) => shapes.filter(({ left, right, top, bottom }) => x > left && x < right && y > top && y < bottom).pop().color;
  const orange = [236, 150, 60];
  const beside = diagramPage(wide, text, 'giua', false, [{ ...person, left: 200, right: 440, top: 300, bottom: 1600 }]).shapes;
  assert.notDeepEqual(colorAt(beside, 405, 300), orange, 'the fold lies over the place of the figure');
  assert.deepEqual([beside.filter(({ color }) => color[0] === 236).length, diagramPage(wide, text, 'giua', false, two).shapes.filter(({ color }) => color[0] === 236).length], [1, 2]);
  const strips = diagramPage(wide, text, 'khong', false).shapes.filter(({ left, right }) => left === 405 - 28 && right === 405 + 28);
  assert.equal(strips.length, 1);
  const idea = { picture: 'x'.repeat(4000), light: '', wrap: 'giua', figures: Array.from({ length: 8 }, (_, index) => ({ ...person, left: 100 + 90 * index, right: 160 + 90 * index })) };
  const sheet = chapterSheetPrompt({ area: wide, panels: Array(4).fill({ zones: text, dark: false, idea }), style: 's'.repeat(3000), bindings: 'b'.repeat(1200), mood: 'm'.repeat(400) });
  assert.ok(sheet.length < 12_000, String(sheet.length));
  assert.match(sheet, /Nalini \(left page, at \d+% of the width\)/);
  const told = chapterSheetPrompt({ area: wide, panels: [{ zones: text, dark: false, idea: { picture: 'Farther back, just right of center, Nalini smiles.', light: '', wrap: 'khong' } }], style: '', bindings: '' });
  assert.match(told, /Farther back, on the right page, well away from the middle, Nalini/);
});

test('ideas need to be four and keep to what was allowed', () => {
  const idea = { title: 'a', why: 'b', picture: 'c', light: 'd', characters: ['Nalini', 'ai đó'], wrap: 'giua' };
  const { ideas } = readScenes(JSON.stringify({ scene: 's', ideas: Array(4).fill(idea) }), { characters: ['Nalini'], wrap: ['phai'] });
  assert.deepEqual(ideas[0].characters, ['Nalini']);
  assert.equal(ideas[0].wrap, 'khong');
  assert.throws(() => readScenes(JSON.stringify({ ideas: [idea] }), { characters: [], wrap: [] }), /4 phương án/);
});

test('layers are added to a placeholder and then on top of each other', () => {
  const flat = Buffer.from(placeholderPsd({ width: 60, height: 40, dpi: 300, background: [1, 2, 3], rectangles: [] }));
  const one = addLayer(flat, picture(60, 40, (x, y) => [x, y, 9]), 'Một');
  const two = addLayer(one, picture(60, 40, () => [7, 7, 7]), 'Hai');
  const info = 26 + 4 + 4 + 28 + 8;
  assert.equal(one.readInt16BE(info), 2);
  assert.equal(two.readInt16BE(info), 3);
});

test('people are found in a prompt by their own name', () => {
  const people = ['tôn giả Godatta', 'Nalini', 'ông Punna'].map(character => ({ character }));
  assert.deepEqual(namedIn('Cận cảnh tay GODATTA, bác Nalini đứng xa. Ông lão không có mặt.', people), ['tôn giả Godatta', 'Nalini']);
  assert.deepEqual(namedIn('Cận cảnh đôi bàn tay', people), []);
});

test('the own prompt reaches the AI and the painter unchanged', () => {
  const prompt = 'Bóng đôi tay trên đất nứt';
  const payload = { passage: 'a', description: 'b', characters: [], wrap: ['trai'], zone: '', dark: false, prompt };
  assert.ok(scenesPrompt(payload).includes(prompt));
  assert.ok(!scenesPrompt({ ...payload, prompt: '' }).includes('editors_prompt'));
  const text = finalPrompt({ area, zones: [zone], dark: false, sketch: false, story: 'x'.repeat(5000), idea: { picture: prompt, light: '', wrap: 'khong', problems: [] }, style: 's', bindings: '' });
  assert.ok(text.includes(prompt) && !/approved colour sketch|Light:|undefined/.test(text) && text.length < 5000);
  assert.equal(readPrompt(JSON.stringify({ prompt: ' p ', characters: ['ai đó'], wrap: 'giua' }), { characters: [], wrap: ['trai'] }).wrap, 'khong');
});

test('the merged picture of a PSD is read, and an empty one is refused', () => {
  const flat = Buffer.from(placeholderPsd({ width: 60, height: 40, dpi: 300, background: [1, 2, 3], rectangles: [] }));
  const image = picture(60, 40, (x, y) => [x * 4, y > 20 ? 200 : 7, (x * y) % 256]);
  const psd = addLayer(flat, image, 'Một');
  assert.deepEqual(mergedPicture(psd), image);
  // As Photoshop saves it without "Maximize Compatibility": version info with the flag at 0.
  const at = 26 + 4 + psd.readUInt32BE(26);
  const info = Buffer.concat([Buffer.from('8BIM'), Buffer.from([4, 33, 0, 0, 0, 0, 0, 6]), Buffer.from([0, 0, 0, 1, 0, 0])]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(psd.readUInt32BE(at) + info.length);
  assert.throws(() => mergedPicture(Buffer.concat([psd.subarray(0, at), length, info, psd.subarray(at + 4)])), /Compatibility/);
});

test('only the pages with a change near their text are named', () => {
  const boxes = [{ page: 'trai', left: 40, right: 340, top: 34, bottom: 280 }, { page: 'phai', left: 450, right: 770, top: 34, bottom: 280 }];
  const paint = (left, top) => picture(816, 591, (x, y) => (x > left && x < left + 40 && y > top && y < top + 40 ? [255, 0, 0] : withFigure.data.subarray(3 * (y * 816 + x), 3 * (y * 816 + x) + 3)));
  assert.deepEqual(changedPages(withFigure, withFigure, area, boxes), { pages: [], any: false });
  assert.deepEqual(changedPages(withFigure, paint(100, 100), area, boxes), { pages: ['trai'], any: true });
  assert.deepEqual(changedPages(withFigure, paint(600, 100), area, boxes), { pages: ['phai'], any: true });
  assert.deepEqual(changedPages(withFigure, paint(100, 450), area, boxes), { pages: [], any: true });
});

test('a picture is found unchanged in its PSD, whose shape differs by a hair', () => {
  const drawn = picture(1484, 1060, (x, y) => [(x >> 1) % 2 ? 230 : 30, (y >> 1) % 2 ? 200 : 40, 90]); // fine lines all over
  const flat = Buffer.from(placeholderPsd({ width: 1725, height: 1235, dpi: 150, background: [1, 2, 3], rectangles: [] }));
  const merged = mergedPicture(addLayer(flat, cover(drawn, 1725, 1235), 'Một'));
  assert.deepEqual(changedPages(drawn, merged, { width: 811, height: 575, bleed: 8.5 }, []), { pages: [], any: false });
});

test('people told in words take no room among the references, the Buddha comes first', () => {
  const people = [{ character: 'Nalini', path: 'n', rank: 'phu', look: 'ngoài 50 tuổi' }, { character: 'Visakha', path: 'v' }, { character: 'Đức Thế Tôn', path: 'b' }, { character: 'Punna', path: '', look: 'áo trắng' }];
  const { used, described } = pickReferences({ path: 's', role: 'composition' }, people, []);
  assert.deepEqual(used.map(one => one.path), ['s', 'b', 'v']);
  assert.deepEqual(described.map(one => one.character), ['Nalini', 'Punna']);
  const text = bindingsOf(used, described);
  assert.match(text, /"Đức Thế Tôn" is the person in Reference 2/);
  assert.match(text, /"Nalini": ngoài 50 tuổi/);
  assert.equal(bindingsOf([{ path: 's' }]), '');
  assert.ok(bindingsOf([], Array(20).fill({ character: 'x', look: 'y'.repeat(300) })).length < 2200);
  const payload = { passage: 'a', description: 'b', characters: ['Nalini'], wrap: [], zone: '', dark: false };
  assert.match(scenesPrompt({ ...payload, looks: [{ name: 'Nalini', look: 'ngoài 50 tuổi' }] }), /Nalini: ngoài 50 tuổi/);
  assert.ok(!scenesPrompt(payload).includes('<looks>'));
});

test('the text of one page runs anew, the other page keeps its own', () => {
  const left = { page: 'trai', left: 40, right: 340, top: 48, bottom: 226, ink: [0, 0, 0], single: true };
  const zones = [left, { ...zone, single: true }];
  const rows = Array.from({ length: 541 }, (_, y) => (y > 100 ? [[0, 90]] : []));
  const figures = [{ page: 'trai', rows }, { page: 'phai', rows: rows.map(() => []) }];
  const found = zones.map(({ page }) => ({ page, worst: 9, rows: Array(541).fill(null) }));
  const kept = { page: 'phai', zone, edge: { side: 'right', points: [[700, 100]], blocked: null } };
  const old = { wraps: [kept, { ...kept, page: 'trai' }], problems: ['Hình nằm dưới chữ ở trang trái.', 'Nền dưới chữ ở trang phải còn rối, chữ có thể khó đọc.'] };
  const next = reflow({ zones, figures, found, wrap: 'khong', pages: ['trai'], old });
  assert.equal(next.wraps.filter(one => one.page === 'phai')[0], kept);
  const own = next.wraps.filter(one => one.page === 'trai');
  assert.equal(own.length, 1);
  assert.equal(own[0].edge.side, 'left');
  assert.deepEqual(next.problems, [old.problems[1]]);
  // The other page stands a line higher: this one does too.
  const raised = { page: 'phai', zone, edge: null, frame: { top: zone.top - 14, left: 460, right: 760 } };
  const level = reflow({ zones, figures, found, wrap: 'khong', pages: ['trai'], old: { wraps: [raised], problems: [] } });
  assert.equal(level.wraps.find(one => one.page === 'trai' && one.frame).frame.top, left.top - 14);
});

test('a template with a large figure finds room beside long text and tells the AI', async () => {
  const { besideFigure } = require('../indesign/draw-plan.js');
  const zones = (height, late) => ['trai', 'phai'].map(page => ({ page, left: page === 'trai' ? 48 : 464, right: page === 'trai' ? 347 : 763, top: 48, bottom: 48 + height, ...(late ? { late } : {}) }));
  assert.deepEqual(allowedWraps(zones(350)), [], 'an ordinary page has no room for it');
  assert.ok(allowedWraps(zones(350, true)).includes('giua'));
  const { start, bottom } = besideFigure(zones(350, true)[0]);
  assert.ok(start > 200 && start < 260 && bottom <= 536);
  assert.deepEqual(allowedWraps(zones(440, true)), []);
  const { scenesPrompt } = await import('../scenes.mjs');
  const payload = { passage: 'a', description: 'b', characters: ['A'], wrap: ['giua'], zone: 'z', dark: false, prompt: 'p' };
  assert.match(scenesPrompt({ ...payload, lead: 'giua' }, true), /<page_template>[\s\S]*wrap is giua/);
  assert.doesNotMatch(scenesPrompt(payload, true), /page_template/);
});
