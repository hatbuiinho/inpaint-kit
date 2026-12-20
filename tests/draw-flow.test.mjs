// node --test tests/draw-flow.test.mjs
// The steps of draw.js with a pretended Connector and InDesign.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const Module = require('node:module');
const load = Module._load;
const strip = path => String(path).replace(/^file:/, '');
const uxpFs = {
  ...Object.fromEntries(['readFileSync', 'writeFileSync', 'lstatSync'].map(name => [name, (path, ...rest) => fs[name](strip(path), ...rest)])),
  ...Object.fromEntries(['readdir', 'mkdir', 'unlink'].map(name => [name, path => fs.promises[name](strip(path))])),
};
const sent = [];
let replies = {};
const connector = { defaultRoot: () => '/nowhere', send: async (payload, { files = {}, keep = {} } = {}) => {
  sent.push({ ...payload, files });
  for (const path of Object.values(keep)) fs.writeFileSync(path, 'ảnh');
  if (payload.type === 'picture' && payload.output) fs.writeFileSync(payload.output, 'ảnh');
  const reply = replies[payload.action || payload.type];
  if (reply instanceof Error) throw reply;
  return reply || {};
} };
const zone = { page: 'phai', left: 468, right: 763, top: 48, bottom: 220, ink: [0, 0, 0], single: true };
const pages = {
  free: async () => {},
  area: { width: 811, height: 575, bleed: 8.5 }, psdOf: (current, name) => (current && current.psd) || '/x.psd', applied: null,
  measureText: async () => ({ zones: [zone], passage: 'Lời truyện.', dark: false, before: '', after: '' }),
  previewText: async (current, name, tries) => tries.map(() => []),
  applyPicture: async (current, name, wraps) => { pages.applied = wraps; return { problems: [], saved: true }; },
};
Module._load = (name, ...rest) => (name === 'fs' ? uxpFs : name === './connector.js' ? connector : name === './draw-pages.js' ? pages : name === 'uxp' ? {} : load(name, ...rest));
const draw = require('../indesign/draw.js');
Module._load = load;

const clear = Array(541).fill(null);
const person = Array.from({ length: 541 }, (_, y) => (y > 130 ? [[180, 260]] : [])); // right of the middle
function start(more = {}) {
  sent.length = 0;
  replies = { measure: { columns: [{ page: 'phai', worst: 9, rows: clear }], figures: [{ page: 'phai', rows: person }], look: false } };
  const folder = fs.mkdtempSync(join(tmpdir(), 'ttpq-draw-'));
  fs.mkdirSync(folder + '/ve');
  const file = folder + '/ve/H-dep1.png';
  fs.writeFileSync(file, 'cũ');
  const record = { name: 'H', prompt: 'Visakha nắm tay con', promptWrap: 'khong', finalWish: '', people: [], own: [], options: [], chosen: -1, shown: 0,
    finals: [{ file, text: file.replace('.png', '-chu.png'), title: 'Theo prompt', wrap: 'khong', wraps: [], problems: ['Hình nằm dưới chữ ở trang phải.'], placed: false, ...more }] };
  return { current: { folder }, record, presets: [], say: () => {}, isCancelled: () => false };
}

const staged = { shot: 'Toàn cảnh từ trên cao', wrap: 'khong', picture: 'Seen from above, Visakha holds his hand.', light: 'Sun.', changed: '', figures: [] };
test('"Vẽ lại với góc máy khác" tells the same moment in a new shot, without the old picture', async () => {
  const job = start();
  replies['scene-staging'] = staged;
  const [old] = job.record.finals;
  const { shot } = await draw.finish({ ...job, redo: old });
  const image = sent.find(({ type }) => type === 'image');
  assert.equal(shot, staged.shot);
  assert.ok(!Object.values(image.files).includes(old.file));
  assert.match(image.files['ref-1.png'], /-so-do\.png$/);
  assert.match(image.prompt, /Seen from above/);
  assert.equal(job.record.finals.length, 2);
  assert.equal(job.record.finals[0], old);
  assert.ok(job.record.finals[1].flowed);
  await draw.finish({ ...job, redo: job.record.finals[1] }); // knows the shots it must not repeat
  const asked = sent.filter(({ type }) => type === 'scene-staging').at(-1);
  assert.equal(asked.prompt, 'Visakha nắm tay con');
  assert.match(asked.earlier[1], /Toàn cảnh từ trên cao/);
});

test('placing an older picture lets the text flow around people first', async () => {
  const job = start();
  const { flows } = await draw.place(job);
  assert.ok(flows && pages.applied.some(({ edge }) => edge));
  assert.ok(job.record.finals[0].placed);
});

test('Windows: Codex is asked, and when it fails the picture stays and is asked about again', async () => {
  const job = start();
  replies.measure.figures = null;
  replies.measure.look = true;
  replies['scene-staging'] = staged;
  replies['picture-look'] = new Error('out of credits');
  await draw.finish({ ...job, redo: job.record.finals[0] });
  const made = job.record.finals[1];
  assert.equal(made.flowed, false);
  assert.match(made.problems.at(-1), /out of credits/);
  replies['picture-look'] = { figures: [{ page: 'phai', rows: person }] };
  await draw.place(job);
  assert.ok(made.flowed && made.placed && !made.problems.some(text => /credits/.test(text)));
});

test('drawing straight from the prompt: people get places in the free part first, once per text', async () => {
  const job = start();
  replies['scene-staging'] = { picture: 'A wide shot.', light: 'Sun.', changed: '', figures: [{ name: 'Visakha', pose: 'standing', left: 600, right: 700, top: 100, bottom: 950 }] };
  await draw.finish({ ...job, direct: true });
  const diagram = sent.find(({ action }) => action === 'diagram');
  const image = sent.find(({ type }) => type === 'image');
  const shapes = diagram.pages[0].shapes.filter(({ color }) => color[0] === 112);
  assert.equal(shapes.length, 3);
  assert.ok(shapes.every(({ top }) => top > zone.bottom), 'the head stays below the text');
  assert.match(image.prompt, /A wide shot\./);
  assert.match(image.prompt, /1\. Visakha, standing/);
  assert.equal(job.record.prompt, 'Visakha nắm tay con'); // the words of the user stay
  await draw.finish({ ...job, direct: true });
  assert.equal(sent.filter(({ type }) => type === 'scene-staging').length, 1);
});

test('two scenes: each is drawn as a page with its own people, then both are joined once', async () => {
  const job = start();
  const face = job.current.folder + '/taru.png';
  fs.writeFileSync(face, 'ảnh');
  const left = { ...zone, page: 'trai', left: 48, right: 345, top: 260, bottom: 440 };
  const measured = pages.measureText;
  replies.measure = { columns: ['trai', 'phai'].map(page => ({ page, worst: 9, rows: clear })), figures: null, look: false };
  pages.measureText = async () => ({ zones: [left, { ...zone, bottom: 240 }], passage: 'Lời truyện.', dark: false, before: '', after: '' });
  try {
    Object.assign(job, { pair: 'so-le', looks: { Taru: 'bé gái' } });
    Object.assign(job.record, { finals: [], people: [], parts: { trai: draw.newPart({ card: 'P01', prompt: 'Taru nặn trâu', people: [{ character: 'Taru', path: face }] }), phai: draw.newPart({ card: 'P02', prompt: 'Cụ bà rắc bột' }) } });
    await draw.complete(job);
    const images = sent.filter(({ type }) => type === 'image');
    assert.deepEqual(images.map(({ aspectRatio }) => aspectRatio), [[438, 592], [438, 592]]);
    assert.deepEqual(images.map(({ files }) => Object.values(files)), [[face], [job.record.parts.trai.finals[0].file]]); // the second sees the ground it meets
    assert.match(images[0].prompt, /Follow it exactly[^\n]*\nTaru nặn trâu/);
    assert.match(images[0].prompt, /NOT drawn here[^\n]*Cụ bà rắc bột/);
    const joins = () => sent.filter(({ action }) => action === 'join');
    assert.equal(joins().length, 1);
    assert.deepEqual(joins()[0].parts.map(({ box }) => [Math.round(box.left), Math.round(box.right)]), [[-8, 430], [382, 820]]);
    assert.deepEqual([job.record.finals.length, job.record.finals[0].title, job.record.finals[0].problems], [1, 'Hai cảnh', []]);

    await draw.finishPair(job, ['phai']); // only this one again
    assert.equal(sent.filter(({ type }) => type === 'image').length, 3);
    assert.equal(job.record.finals.length, 2);
    job.record.parts.phai.shown = 0;
    await draw.joinPair(job); // the first pair is there already
    assert.deepEqual([joins().length, job.record.shown, job.record.finals.length], [2, 0, 2]);

    job.record.shown = 1; // looking at the second pair shows what it is made of
    draw.followJoined(job.record);
    assert.deepEqual([job.record.parts.trai.shown, job.record.parts.phai.shown], [0, 1]);

    await draw.store(job.current, job.record); // paths inside the chapter are kept relative
    const kept = JSON.parse(fs.readFileSync(job.current.folder + '/ve/H.json', 'utf8'));
    assert.equal(kept.parts.trai.finals[0].file, 've/H-trai1.png');
    assert.equal(draw.load(job.current, 'H', [], [], '').parts.trai.finals[0].file, job.current.folder + '/ve/H-trai1.png');
  } finally { pages.measureText = measured; }
});

test('two scenes are sketched in one drawing, agreed to, and drawn in full from their own sketch', async () => {
  const job = start();
  const left = { ...zone, page: 'trai', left: 48, right: 345, top: 260, bottom: 440 };
  const measured = pages.measureText;
  replies.measure = { columns: ['trai', 'phai'].map(page => ({ page, worst: 9, rows: clear })), figures: null, look: false };
  pages.measureText = async () => ({ zones: [left, { ...zone, bottom: 240 }], passage: 'Lời truyện.', dark: false, before: '', after: '' });
  try {
    Object.assign(job, { pair: 'so-le', looks: {} });
    Object.assign(job.record, { options: [], finals: [], people: [], parts: { trai: draw.newPart({ prompt: 'Taru nặn trâu' }), phai: draw.newPart({ prompt: 'Cụ bà rắc bột' }) } });
    await draw.roughPair(job);
    const images = () => sent.filter(({ type }) => type === 'image');
    assert.equal(images().length, 1);
    assert.deepEqual(images()[0].aspectRatio, [828, 592]); // one drawing over both pages
    assert.match(images()[0].prompt, /LEFT page[^\n]*\nTaru nặn trâu\nKept free[^\n]*lower[\s\S]*RIGHT page[^\n]*\nCụ bà rắc bột\nKept free[^\n]*upper/);
    const [sketch] = job.record.options;
    assert.deepEqual([job.record.agreed, job.record.chosen, Object.keys(sketch.cuts)], [false, 0, ['trai', 'phai']]);
    Object.values(sketch.cuts).forEach(file => fs.writeFileSync(file, 'phác'));
    const kept = JSON.parse(fs.readFileSync(job.current.folder + '/ve/H.json', 'utf8'));
    assert.equal(kept.options[0].cuts.trai, 've/H-phac1-trai.png');

    job.record.parts.phai.prompt = 'Cụ bà ngẩng lên';
    assert.deepEqual([Boolean(draw.sketchedScene(job.record, 'trai')), draw.sketchedScene(job.record, 'phai')], [true, '']);
    await draw.roughPair(job, 'phai'); // only this one, next to the sketch of the other
    const again = job.record.options[0];
    assert.equal(images().length, 2);
    assert.deepEqual(Object.values(images()[1].files), [sketch.cuts.trai]);
    const join = sent.filter(({ action }) => action === 'join').pop();
    assert.equal(join.parts[0].input, sketch.cuts.trai); // the left one stays as it was
    Object.values(again.cuts).forEach(file => fs.writeFileSync(file, 'phác'));

    await draw.finish(job);
    assert.deepEqual(images().slice(2).map(({ files }) => Object.values(files)), [[again.cuts.trai], [again.cuts.phai, job.record.parts.trai.finals[0].file]]);
    assert.match(images()[2].prompt, /Reference 1 is the approved colour sketch/);
    assert.deepEqual([job.record.agreed, job.record.finals.length], [true, 1]);
  } finally { pages.measureText = measured; }
});

test('a sketch drawn too high is moved down, and says that its foot is gone', async () => {
  const job = start();
  const rows = (from, to) => Array.from({ length: 541 }, (_, y) => (y > from && y < to ? [0, 250] : null)); // something dark under the last lines
  replies['scene-staging'] = staged;
  replies.cut = { panels: [{ columns: [{ page: 'phai', worst: 9, rows: rows(120, 541) }], figures: null, lost: 22 }] };
  replies.lower = { columns: [{ page: 'phai', worst: 9, rows: clear }] };
  replies.cut.panels.push({ columns: [{ page: 'phai', worst: 9, rows: clear }], figures: null });
  const other = { ...job, record: { ...draw.load(job.current, 'K', [], [], ''), prompt: 'Sân vắng' } };
  await draw.rough([job, other]); // two of them share a sheet
  assert.equal(sent.find(({ action }) => action === 'diagram').pages.length, 4);
  const [option] = job.record.options;
  assert.match(option.file, /-ha\.png$/);
  assert.deepEqual(option.problems, []);
  assert.match(option.notes[0], /22%/);
  assert.match(option.notes[1], /Trong PSD hình vẫn còn nguyên/);
  assert.match(option.whole, /phac1\.png$/);
  assert.ok(option.down > 0);
});

test('the words give way before a sketch is lowered, and then it comes down only as far as they need', async () => {
  const dark = from => Array.from({ length: 541 }, (_, y) => (y > from ? [0, 250] : null));
  const sketch = async people => {
    const job = start();
    replies['scene-staging'] = staged;
    replies.measure = { columns: [{ page: 'phai', worst: 9, rows: dark(130) }], figures: [{ page: 'phai', rows: people }] };
    replies.lower = { columns: [{ page: 'phai', worst: 9, rows: clear }] };
    await draw.rough([job]);
    return { option: job.record.options[0], lowered: sent.find(({ action }) => action === 'lower') };
  };
  const beside = await sketch(person); // half of the column stays free next to them
  assert.equal(beside.lowered, undefined);
  assert.ok(beside.option.wraps.length && !beside.option.problems.length);
  // Two people that leave no room on either side, a little above the last line.
  const wall = await sketch(Array.from({ length: 541 }, (_, y) => (y > 170 ? [[10, 300]] : [])));
  assert.ok(wall.lowered.points <= 28, 'down by ' + wall.lowered.points);
  assert.deepEqual([wall.option.problems, wall.option.notes], [[], []]);
  // Far too high: it stays whole, and the card says so.
  const high = await sketch(Array.from({ length: 541 }, (_, y) => (y > 60 ? [[10, 300]] : [])));
  assert.equal(high.lowered, undefined);
  assert.match(high.option.problems[0], /giữ nguyên hình/);
});

test('one spread alone is sketched over the whole sheet, and no earlier sketch is written over', async () => {
  const job = start();
  replies['scene-staging'] = staged;
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: clear }], figures: null };
  fs.mkdirSync(job.current.folder + '/ve', { recursive: true });
  fs.writeFileSync(`${job.current.folder}/ve/${job.record.name}-phac1.png`, 'from a sheet that began with another spread');
  await draw.rough([job]);
  const image = sent.find(({ type }) => type === 'image');
  assert.match(image.prompt, /ONE picture from edge to edge/);
  assert.doesNotMatch(image.prompt, /panel of|four panels|mid grey|Top left/);
  assert.equal(sent.find(({ action }) => action === 'diagram').pages.length, 1);
  assert.equal(sent.find(({ action }) => action === 'measure').fit, true);
  assert.ok(!sent.some(({ action }) => action === 'cut'));
  assert.match(job.record.options[0].file, /-phac2\.png$/);
  assert.equal(job.record.agreed, false);
  fs.unlinkSync(`${job.current.folder}/ve/${job.record.name}-phac1.png`);
});

test('a busy ground does not keep a sketch from its place, and one drawn before can be fitted again', async () => {
  const job = start();
  const busy = Array.from({ length: 541 }, () => [0, 250]);
  replies['scene-staging'] = staged;
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: busy }], figures: [{ page: 'phai', rows: person }] };
  await draw.rough([job]);
  const [option] = job.record.options;
  assert.deepEqual(option.problems, []);
  assert.ok(option.wraps.length);
  assert.match(option.notes[0], /còn rối/);
  Object.assign(option, { wraps: [], problems: ['cũ'], notes: [] });
  const count = sent.length;
  await draw.refit(job, option);
  assert.ok(option.wraps.length && !option.problems.length);
  assert.ok(!sent.slice(count).some(({ prompt }) => prompt));
});

test('the spirit of the chapter goes along with every request and is kept in the folder of the chapter', async () => {
  const job = { ...start(), mood: 'ấm và lặng' };
  replies['scene-staging'] = staged;
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: clear }], figures: null };
  await draw.rough([job]);
  const asked = sent.find(({ type }) => type === 'scene-staging');
  assert.equal(asked.mood, 'ấm và lặng');
  assert.ok(sent.some(({ prompt }) => typeof prompt === 'string' && /spirit of the whole chapter.*ấm và lặng/.test(prompt)));
  assert.deepEqual(draw.readMood(job.current), { note: '', arc: '' });
  draw.storeMood(job.current, { note: 'ấm và lặng', arc: 'a' });
  assert.deepEqual(draw.readMood(job.current), { note: 'ấm và lặng', arc: 'a' });
});

test('a sketch moved by hand in Photoshop is what the finished picture is drawn from', async () => {
  const { option, job } = await (async () => {
    const job = start();
    replies['scene-staging'] = staged;
    replies.measure = { columns: [{ page: 'phai', worst: 9, rows: clear }], figures: null };
    await draw.rough([job]);
    return { job, option: job.record.options[0] };
  })();
  assert.equal(await draw.followSketch(job, option), false, 'it is not in the page');
  option.placed = true;
  job.current.psd = job.current.folder + '/H.psd';
  const saved = Buffer.alloc(200); // what Photoshop saves has many resources
  saved.write('8BPS'); saved.writeUInt16BE(1, 4); saved.writeUInt32BE(60, 30);
  fs.writeFileSync(job.current.psd, saved);
  replies.edited = { any: true, pages: ['phai'] };
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: clear }], figures: [{ page: 'phai', rows: [] }] };
  assert.equal(await draw.followSketch(job, option), true);
  assert.match(option.edited, /-ps1\.png$/);
});

test('a picture over both pages waits aside while the spread has two scenes', async () => {
  const job = start({ placed: true });
  const { record } = job;
  const [single] = record.finals;
  Object.assign(record, { agreed: true });
  draw.takeShape(record, false); // nothing changes
  assert.equal(record.finals[0], single);
  draw.takeShape(record, true);
  assert.deepEqual([record.finals, record.options, record.agreed, record.recheck], [[], [], undefined, false]);
  await draw.store(job.current, record);
  assert.equal(JSON.parse(fs.readFileSync(job.current.folder + '/ve/H.json', 'utf8')).aside.finals[0].file, 've/H-dep1.png');
  draw.takeShape(record, false);
  assert.deepEqual([record.finals[0], record.agreed, record.recheck, record.aside.finals], [single, true, true, []]);
});

test('a calm ground is drawn at once, from the picture next to it and without anybody', async () => {
  const job = start();
  Object.assign(job.record, { prompt: 'Vách lá trong đêm mưa', people: [{ character: 'Visakha', path: '/profile.png' }], finals: [] });
  const beside = job.current.folder + '/ve/B-dep1.png';
  fs.writeFileSync(beside, 'tranh bên cạnh');
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: clear }], figures: [], look: false };
  await draw.complete({ ...job, calm: { number: 3, path: beside } });
  assert.deepEqual(sent.filter(({ type }) => type !== 'picture').map(({ type }) => type), ['image']); // no AI places anybody
  const image = sent.find(({ type }) => type === 'image');
  assert.deepEqual([Object.values(image.files), image.referenceRoles], [[beside], ['lighting']]);
  assert.match(image.prompt, /Vách lá trong đêm mưa/);
  assert.doesNotMatch(image.prompt, /Visakha/);
  const [final] = job.record.finals;
  assert.deepEqual([final.title, final.wraps, final.problems], ['Nền tĩnh', [], []]);

  replies.measure.figures = [{ page: 'phai', rows: person }];
  await draw.finish({ ...job, calm: { number: 3, path: beside } });
  assert.match(job.record.finals[1].problems.join(), /Có hình người trong nền/);
  await assert.rejects(draw.finish({ ...job, calm: { number: 3, path: '' } }), /đôi 3/);
});

test('without Codex the picture is still drawn from the prompt, and that is said', async () => {
  const job = start();
  replies['scene-staging'] = new Error('out of credits');
  const { trouble } = await draw.finish({ ...job, direct: true });
  assert.match(trouble, /out of credits/);
  assert.match(sent.find(({ type }) => type === 'image').prompt, /Visakha nắm tay con/);
});

const placed = () => start({ placed: true, flowed: true, problems: [], wraps: [{ page: 'phai', zone, edge: { side: 'right', points: [[700, 100]], blocked: null } }] });

test('a picture changed in Photoshop away from the text: new picture, same text', async () => {
  const job = placed();
  const [final] = job.record.finals;
  const { wraps, file } = final;
  replies.edited = { any: true, pages: [] };
  const { followed } = await draw.place(job);
  assert.deepEqual(followed, { edited: true, pages: [], together: false });
  assert.equal(pages.applied, wraps);
  assert.equal(final.file, file); // what the AI drew stays
  assert.ok(fs.existsSync(final.edited) && final.edited !== file);
  assert.ok(!sent.some(({ type, action }) => type === 'image' || action === 'place' || action === 'measure'));
});

test('a picture changed in Photoshop beside the text: the text follows, from the changed picture', async () => {
  const job = placed();
  const [final] = job.record.finals;
  const { wraps } = final;
  replies.edited = { any: true, pages: ['phai'] };
  await draw.place(job);
  const first = final.edited;
  assert.equal(sent.find(({ action }) => action === 'measure').input, first);
  assert.notDeepEqual(final.wraps, wraps);
  assert.deepEqual(pages.applied, final.wraps);
  await draw.place(job); // compares with the last one, which is then not needed any more
  assert.equal(sent.filter(({ action }) => action === 'edited')[1].input, first);
  assert.ok(!fs.existsSync(first) && fs.existsSync(final.edited));
  replies.edited = { any: false, pages: [] };
  const last = final.edited;
  assert.equal((await draw.place(job)).followed.edited, false);
  assert.equal(final.edited, last);
  assert.equal(fs.readdirSync(job.current.folder + '/ve').filter(name => /-ps\d/.test(name)).length, 1);
});

test('when the people are not found, page and picture stay, so that it can be tried again', async () => {
  const job = placed();
  const [final] = job.record.finals;
  const { wraps } = final;
  replies.edited = { any: true, pages: ['phai'] };
  replies.measure.figures = null;
  replies.measure.look = true;
  replies['picture-look'] = new Error('out of credits');
  pages.applied = null;
  await assert.rejects(draw.place(job), /giữ như cũ\. out of credits/);
  assert.deepEqual([final.wraps, final.edited, pages.applied], [wraps, undefined, null]);
});

test('placing another picture covers the changes, so the earlier one counts as drawn', async () => {
  const job = placed();
  const [one] = job.record.finals;
  replies.edited = { any: true, pages: [] };
  await draw.place(job);
  const other = { ...one, file: one.file.replace('dep1', 'dep2'), text: one.text.replace('dep1', 'dep2'), placed: false };
  delete other.edited;
  job.record.finals.push(other);
  job.record.shown = 1;
  await draw.place(job);
  assert.ok(!one.edited && !one.flowed && !one.placed && other.placed);
});

test('a person told in words reaches the AI and the painter without a picture', async () => {
  const job = start();
  const portrait = job.current.folder + '/Nalini.png';
  fs.writeFileSync(portrait, 'ảnh');
  replies['scene-staging'] = staged;
  Object.assign(job, { direct: true, looks: { Nalini: 'ngoài 50 tuổi, áo nâu' } });
  job.record.people = [{ character: 'Nalini', path: portrait, rank: 'phu' }];
  await draw.finish(job);
  assert.deepEqual(sent.find(({ type }) => type === 'scene-staging').looks, [{ name: 'Nalini', look: 'ngoài 50 tuổi, áo nâu' }]);
  const image = sent.find(({ type }) => type === 'image');
  assert.match(image.prompt, /"Nalini": ngoài 50 tuổi, áo nâu/);
  assert.ok(!Object.values(image.files).includes(portrait));
  draw.storeLooks(job.current, job.looks);
  assert.deepEqual(draw.readLooks(job.current), job.looks);
});

test('a picture that was drawn before something else went wrong is taken the next time, once', async () => {
  const job = start();
  replies['scene-staging'] = staged;
  const images = () => sent.filter(({ type }) => type === 'image').length;
  const { previewText } = pages;
  pages.previewText = async () => { throw new Error('Cannot handle the request because a modal dialog or alert is active.'); };
  try { await assert.rejects(draw.finish({ ...job, direct: true }), /modal/); } finally { pages.previewText = previewText; }
  assert.deepEqual([images(), job.record.finals.length], [1, 1]);
  const told = [];
  await draw.finish({ ...job, direct: true, say: text => told.push(text) });
  assert.deepEqual([images(), job.record.finals.length], [1, 2]);
  assert.ok(told.some(text => /Dùng lại hình đã vẽ/.test(text)));
  await draw.finish({ ...job, direct: true }); // asked for again: this is a new drawing
  assert.equal(images(), 2);

  pages.previewText = async () => { throw new Error('hỏng'); };
  try { await assert.rejects(draw.finish({ ...job, direct: true })); } finally { pages.previewText = previewText; }
  replies['scene-staging'] = { ...staged, picture: 'Visakha turns away.' };
  job.record.prompt = 'Visakha quay đi'; // other words: the old drawing is of no use
  await draw.finish({ ...job, direct: true });
  assert.equal(images(), 4);
});

test('a figure that fills the column never hides a word, and the next sketch is told why', async () => {
  const job = start();
  replies['scene-staging'] = { ...staged, wrap: 'giua' };
  const full = Array.from({ length: 541 }, (_, y) => (y > 60 ? [[10, 300]] : []));
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: full.map(([one]) => one || null) }], figures: [{ page: 'phai', rows: full }] };
  job.record.promptWrap = 'phai';
  await draw.rough([job]);
  const [option] = job.record.options;
  assert.deepEqual(option.wraps.filter(({ edge }) => edge), []);
  assert.ok(draw.isCramped(option) && draw.isRefused(job.record));
  sent.length = 0;
  await draw.rough([job]);
  assert.match(sent.find(({ type }) => type === 'scene-staging').prompt, /nhân vật quá to/);
  assert.match(sent.find(({ type }) => type === 'image').prompt, /was refused: the person was far too large/);
});

test('a gate behind the words is nobody to run around', async () => {
  const job = start();
  replies['scene-staging'] = staged;
  job.record.promptWrap = 'phai';
  replies.measure = { columns: [{ page: 'phai', worst: 9, rows: Array.from({ length: 541 }, (_, y) => (y > 120 ? [0, 294] : null)) }], figures: [{ page: 'phai', rows: Array(541).fill([]) }] };
  await draw.rough([job]);
  assert.deepEqual([job.record.options[0].wraps, draw.isCramped(job.record.options[0])], [[], false]);
});

test('words that InDesign finds pushed out of their frame get their place back', async () => {
  const job = start();
  replies['scene-staging'] = staged;
  const { previewText } = pages;
  const asked = [];
  pages.previewText = async (current, name, tries) => tries.map(({ wraps }) => { asked.push(wraps.length); return wraps.some(({ edge }) => edge) ? ['Chữ không đủ chỗ ở trang phải.'] : []; });
  try { await draw.finish({ ...job, direct: true }); } finally { pages.previewText = previewText; }
  const last = job.record.finals.at(-1);
  assert.equal(asked.length, 2);
  assert.deepEqual([last.wraps.filter(({ edge }) => edge), last.problems], [[], ['Không đủ chỗ để chữ tránh nhân vật ở trang phải.']]);
});
