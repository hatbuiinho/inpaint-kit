// node --test tests/chapter.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// In UXP paths start with "file:".
const fs = require('fs');
for (const name of ['lstatSync', 'readFileSync', 'writeFileSync']) {
  const real = fs[name];
  fs[name] = (file, ...rest) => real(typeof file === 'string' ? file.replace(/^file:/, '') : file, ...rest);
}
const realMkdir = fs.mkdir;
fs.mkdir = (file, ...rest) => (rest.length ? realMkdir(file, ...rest) : fs.promises.mkdir(file.replace(/^file:/, '')));
const realReaddir = fs.readdir;
fs.readdir = (file, ...rest) => (rest.length ? realReaddir(file, ...rest) : fs.promises.readdir(file.replace(/^file:/, '')));
const chapters = require('../indesign/chapter.js');

const script = { vi: 'Tựa\nĐoạn một.\n- Lời nói.\nĐoạn ba.\n', en: 'Title\nOne.\n- Speech.\nThree.\n', viName: 'chuong9.vi.txt', enName: 'chuong9.en.txt' };
const spreads = () => [
  { from: 1, to: 1, layout: 'mo-chuong-hinh', dark: 'khong', scenes: [] }, { from: 2, to: 2, layout: 'chi-chu', dark: 'khong', scenes: [] },
  { from: 3, to: 3, layout: 'canh-rong', dark: 'ca-hai', scenes: [{ side: 'ca-hai', description: 'x', characters: [] }] },
];
const content = () => ({ code: 'T53_C9', title: { vi: 'Tựa', en: 'Title' }, script, spreads: spreads(), links: [] });
const folder = () => nodeFs.mkdtempSync(path.join(os.tmpdir(), 'ttpq-chương-'));

test('a chapter folder opens in another place with its scripts and pictures', async () => {
  const one = folder();
  nodeFs.mkdirSync(one + '/hinh');
  await chapters.writeScripts(one, script);
  const plan = content();
  plan.spreads[0].picture = 'T53_C9.01';
  chapters.writeChapter(one, plan);
  const two = folder() + '/Chương gửi';
  nodeFs.cpSync(one, two, { recursive: true });
  nodeFs.rmSync(one, { recursive: true });
  const opened = await chapters.read(two);
  assert.equal(opened.folder, two);
  assert.equal(opened.paths.vi, two + '/kich-ban/chuong9.vi.txt');
  assert.equal(opened.text, script.vi + '\u0000' + script.en);
  assert.equal(opened.plan.spreads[0].picture, 'T53_C9.01');
  assert.ok(!JSON.stringify(opened.plan).includes(one));
});

test('a plan file brings its scripts and never writes over another one', async () => {
  const place = folder();
  const file = place + '/T53_C9-ke-hoach.json';
  const plan = content();
  Object.assign(plan.spreads[0], { picture: 'T53_C9.01', built: 'y', at: 1 });
  nodeFs.writeFileSync(file, chapters.exportPlan(plan));
  nodeFs.writeFileSync(place + '/chuong9.vi.txt', 'của người khác');
  const opened = await chapters.read(file);
  assert.equal(opened.folder, '');
  assert.equal(opened.plan.spreads[0].picture, undefined);
  assert.equal(opened.plan.spreads[0].at, undefined);
  assert.equal(opened.paths.vi, place + '/chuong9-2.vi.txt');
  assert.equal(nodeFs.readFileSync(place + '/chuong9.vi.txt', 'utf-8'), 'của người khác');
  assert.equal(nodeFs.readFileSync(opened.paths.en, 'utf-8'), script.en);
});

test('a script name cannot lead out of the folder', async () => {
  const place = folder();
  const plan = content();
  plan.script = { ...script, viName: '../../x.txt', enName: '/tmp/y.txt' };
  nodeFs.writeFileSync(place + '/a.json', chapters.exportPlan(plan));
  const { paths } = await chapters.read(place + '/a.json');
  assert.deepEqual(paths, { vi: place + '/T53_C9.vi.txt', en: place + '/T53_C9.en.txt' });
});

test('a plan of the first version gets names of pictures and the words of the document', async () => {
  const place = folder();
  nodeFs.mkdirSync(place + '/hinh');
  const { script: none, ...old } = content();
  nodeFs.writeFileSync(place + '/ke-hoach.json', JSON.stringify({ ...old, pictures: [{ name: 'T53_C9.01' }, { name: 'T53_C9.02' }] }));
  const { plan, pairs } = await chapters.read(place, async () => script);
  assert.deepEqual(plan.spreads.map(({ picture }) => picture), ['T53_C9.01', undefined, 'T53_C9.02']);
  assert.equal(plan.spreads[2].built, chapters.signature(plan.spreads[2], pairs));
});

test('a chapter saved by somebody else meanwhile is not written over', () => {
  const place = folder();
  const seen = chapters.writeChapter(place, content());
  assert.notEqual(chapters.writeChapter(place, content(), seen), undefined);
  nodeFs.writeFileSync(place + '/ke-hoach.json', JSON.stringify({ ...content(), savedBy: 'lan', savedAt: 'later' }));
  assert.throws(() => chapters.writeChapter(place, content(), seen), /lan vừa lưu/);
});

test('other files are refused', async () => {
  const place = folder();
  nodeFs.writeFileSync(place + '/a.json', '{"spreads":[{"layout":"constructor"}]}');
  await assert.rejects(chapters.read(place + '/a.json'), /không phải kế hoạch/);
  await assert.rejects(chapters.read(place), /Không thấy ke-hoach.json/);
});

test('paths are relative inside the folder and found again in a copy', () => {
  const place = folder();
  assert.equal(chapters.toRelative('/a/Truyện'.normalize('NFC'), '/a/Truyện/ve/x.png'.normalize('NFD')), 've/x.png');
  assert.equal(chapters.toRelative('/a/b', '/a/bc/x.png'), '/a/bc/x.png');
  nodeFs.mkdirSync(place + '/ve');
  nodeFs.writeFileSync(place + '/ve/x.png', '');
  assert.equal(chapters.toFull(place, '/cũ/ve/x.png'), place + '/ve/x.png');
  assert.equal(chapters.toFull(place, 've/x.png'), place + '/ve/x.png');
  assert.equal(chapters.toFull(place, '/nơi khác/a.png'), '/nơi khác/a.png');
});

test('a spread notices other words, template or ground, not other numbers', () => {
  const pair = text => ({ vi: { text, dialogue: false }, en: { text, dialogue: false } });
  const spread = { from: 2, to: 2, layout: 'canh-rong', dark: 'khong' };
  const built = chapters.signature(spread, [pair('a'), pair('b')]);
  assert.equal(chapters.signature({ ...spread, from: 1, to: 1 }, [pair('b')]), built);
  assert.notEqual(chapters.signature(spread, [pair('a'), pair('c')]), built);
  assert.notEqual(chapters.signature({ ...spread, dark: 'ca-hai' }, [pair('a'), pair('b')]), built);
  assert.deepEqual(chapters.changedParagraphs([pair('a'), pair('b')], [pair('a'), pair('c')]), [2]);
  assert.equal(chapters.changedParagraphs([pair('a')], []), null);
});

test('a chapter just built has no folder "ve": reading its text makes one, several spreads at once', async () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = (name, ...rest) => (name === 'uxp' ? { storage: {} } : load(name, ...rest));
  try {
    const engine = require('../indesign/engine.js');
    const { measureText } = require('../indesign/draw-pages.js');
    engine.host.module = () => ({ indesign: { UserInteractionLevels: {} }, app: { scriptPreferences: {}, open: async () => { throw new Error('mở được tới đây'); } } });
    const chapter = folder();
    const doc = { saveACopy: async file => nodeFs.writeFileSync(file, '') }; // fails without the folder, like InDesign
    const results = await Promise.allSettled(['a', 'b', 'c'].map(name => measureText({ doc, folder: chapter }, name)));
    assert.deepEqual(results.map(({ reason }) => reason.message), Array(3).fill('mở được tới đây'));
    const other = folder() + '/ve';
    await Promise.all([1, 2, 3].map(() => chapters.makeFolder(other)));
    assert.ok(nodeFs.existsSync(other));
  } finally {
    Module._load = load;
  }
});

test('a chapter that is not laid out has its own folder, also before its pages are divided', async () => {
  const place = folder();
  const one = await chapters.newDraft(place, 'T53_C9');
  assert.equal(path.basename(one), 'T53_C9_ban-nhap-1');
  assert.deepEqual(await chapters.writeScripts(one, { ...script, en: '', enName: '' }), { vi: one + '/kich-ban/chuong9.vi.txt', en: '' });
  const work = { book: '/Tập 53', opened: 2 };
  const first = chapters.writeChapter(one, { ...content(), script: { ...script, en: '', enName: '' }, spreads: [], work, unbuilt: true });
  const bare = await chapters.read(one);
  assert.deepEqual([bare.folder, bare.unbuilt, bare.paths.en, bare.plan.spreads.length], [one, true, '', 0]);
  chapters.writeChapter(one, { ...content(), work, unbuilt: true }, first);
  const opened = await chapters.read(one);
  assert.deepEqual([opened.unbuilt, opened.plan.work.opened, nodeFs.readFileSync(opened.paths.en, 'utf-8')], [true, 2, script.en]);
  chapters.writeChapter(one, content()); // laid out
  assert.equal(JSON.parse(nodeFs.readFileSync(one + '/ke-hoach.json', 'utf-8')).unbuilt, undefined);
  assert.ok(!chapters.exportPlan({ ...content(), work }).includes('Tập 53'));
});

test('the chapters at work: the last one first, older drafts behind it, the open one always shown', async () => {
  const place = folder();
  const make = async (code, time, extra = {}) => {
    const one = await chapters.newDraft(place, code);
    nodeFs.mkdirSync(one + '/ve');
    const plan = { ...content(), code, ...extra };
    plan.spreads[0].picture = code + '.01';
    plan.spreads[2].picture = code + '.02';
    chapters.writeChapter(one, plan);
    const file = one + '/ke-hoach.json';
    nodeFs.writeFileSync(file, JSON.stringify({ ...JSON.parse(nodeFs.readFileSync(file)), savedAt: time }));
    return one;
  };
  const old = await make('T53_C1', '2026-12-01');
  const newer = await make('T53_C1', '2026-12-03');
  const two = await make('T53_C2', '2026-12-05', { unbuilt: true });
  nodeFs.writeFileSync(newer + '/ve/T53_C1.01.json', JSON.stringify({ finals: [{ placed: true }] }));
  nodeFs.writeFileSync(newer + '/ve/T53_C1.02.json', JSON.stringify({ options: [{ file: 'x' }], finals: [] }));
  nodeFs.mkdirSync(place + '/Ảnh');
  const list = await chapters.findWork([place, '/không có']);
  assert.deepEqual(list.map(one => [one.folder, one.older.length]), [[two, 0], [newer, 1]]);
  assert.deepEqual([list[1].pictures, list[1].done, list[1].rough, list[0].unbuilt], [2, 1, 1, true]);
  const [, shown] = await chapters.findWork([place], old);
  assert.deepEqual([shown.folder, shown.older.map(one => one.folder)], [old, [newer]]);
});

test('looking at a chapter keeps its time, an edit gives a new one', () => {
  const one = folder();
  const first = chapters.writeChapter(one, { ...content(), work: { opened: 1 } });
  const past = '2026-01-01T00:00:00.000Z';
  const file = one + '/ke-hoach.json';
  nodeFs.writeFileSync(file, nodeFs.readFileSync(file, 'utf-8').replace(first, past));
  assert.equal(chapters.writeChapter(one, { ...content(), work: { opened: 2 } }, past), past);
  assert.equal(JSON.parse(nodeFs.readFileSync(file)).work.opened, 2);
  assert.notEqual(chapters.writeChapter(one, { ...content(), wish: 'mưa' }, past), past);
});
