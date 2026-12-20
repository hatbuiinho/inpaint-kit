// "Vẽ bằng AI" from start to end, without any interface: four sketches, the finished picture, and
// putting it into the chapter. What was made is kept next to the chapter in "ve", one JSON per picture.
const fs = require('fs');
const connector = require('./connector.js');
const styles = require('./styles.js');
const pages = require('./draw-pages.js');
const { isPlaceholder, isUntouched, isSketch, sketchLayer } = require('./pictures.js');
const repairs = require('./repair.js');
const { book } = require('./book.js');
const direction = require('./direction.js');
const { exists, readText, makeFolder, copyFile, clean, baseName, toRelative, toFull } = require('./chapter.js');
const { isCramped, readable, overPicture, maxReferences, allowedWraps, isLow, diagramPage, sheetPrompt, finalPrompt, profileFor, laterProfile, doubtOf, namedIn, pickReferences, bindingsOf, pairPages, pairDiagram, pagePrompt, pairPrompt, calmPrompt, chapterSheetPrompt, fitText, flowText, flowLowered, hasRoom, around, bandText, textAreas, reflow, sideName, orderPeople, isMain } = require('./draw-plan.js');

const url = path => 'file:' + path;
const ratio = [Math.round(pages.area.width + 2 * pages.area.bleed), Math.round(pages.area.height + 2 * pages.area.bleed)];
const longestLook = 300; // letters
const longestMood = 300; // a sheet of four ideas has little room left
const mostFeet = 28; // points that people at the foot of the page may lose
const maxLower = 70; // points a sketch may be moved down before it has to be drawn again
const mostByHand = 115; // when the user asks for it: nothing is lost, the PSD keeps the whole sketch

// What is chosen in Cài đặt, else what the Photoshop panel uses. presets: the chosen one first, as that is
// the one for every picture without a style of its own. choices: the same ones, always in the same order.
function readSettings({ preset = '', profiles = '' } = {}) {
  const { list, usual, profiles: shared } = styles.read();
  const chosen = list.find(({ id }) => id === preset) || list.find(({ id }) => id === usual);
  return { presets: [chosen, ...list.filter(one => one !== chosen)], choices: list, profiles: profiles || shared, sharedProfiles: shared };
}

async function profilesIn(folder) {
  if (!folder) return [];
  try {
    return (await fs.readdir(url(folder))).filter(name => /\.(png|jpe?g)$/i.test(name) && !name.startsWith('.')).sort();
  } catch {
    return [];
  }
}

// ---- What is kept ----

const recordPath = (folder, name) => `${folder}/ve/${name}.json`;

// Every path of a record, through change().
function withPaths(record, change) {
  const files = list => (list || []).map(one => ({ ...one, file: change(one.file), text: change(one.text), ...(one.edited ? { edited: change(one.edited) } : {}), ...(one.whole ? { whole: change(one.whole) } : {}), ...(one.cuts ? { cuts: Object.fromEntries(Object.entries(one.cuts).map(([side, file]) => [side, change(file)])) } : {}) }));
  const paths = list => (list || []).map(one => ({ ...one, path: one.path ? change(one.path) : '' }));
  return { ...record, people: paths(record.people), own: paths(record.own), options: files(record.options), finals: files(record.finals),
    ...(record.aside ? { aside: { ...record.aside, options: files(record.aside.options), finals: files(record.aside.finals) } } : {}),
    ...(record.parts ? { parts: Object.fromEntries(Object.entries(record.parts).map(([side, part]) => [side, { ...part, people: paths(part.people), own: paths(part.own), finals: part.finals.map(one => ({ ...one, file: change(one.file) })) }])) } : {}) };
}

// What speaks against the picture somebody has; nothing once the user has chosen or confirmed it.
const doubtAbout = (person, profiles) => (person.path && !person.picked && isMain(person) ? doubtOf(person.character, baseName(person.path), profiles) : '');
const fillPerson = (person, profiles, folder) => {
  const file = person.path ? '' : laterProfile(person, profiles);
  if (file) person.path = `${folder}/${file}`;
};
const profilePath = (character, profiles, folder) => { const file = profileFor(character, profiles); return file ? `${folder}/${file}` : ''; };

// One picture for both pages and two scenes in frames are drawn apart: with the other kind of template the
// pictures of the first wait in "aside", and come back with it.
function takeShape(record, pair) {
  if (Boolean(record.pair) === pair) return;
  const { options, chosen, finals, shown, agreed } = record;
  const { aside = { options: [], chosen: -1, finals: [], shown: -1 } } = record;
  delete record.agreed;
  Object.assign(record, aside, { pair, aside: { options, chosen, finals, shown, ...(agreed === undefined ? {} : { agreed }) } });
  record.recheck = record.finals.length + record.options.length > 0; // the text may have moved meanwhile
}
const everyPicture = record => [record, record.aside || { finals: [], options: [] }].flatMap(({ finals, options }) => [...finals, ...options]);

// characters: those of the plan, used until the user changes the list.
// people: [{ character, path }] with '' for no profile; own: [{ path, role }] added by the user.
function load({ folder }, name, characters, profiles, profileFolder) {
  const find = character => profilePath(character, profiles, profileFolder);
  let saved = null;
  try { saved = JSON.parse(readText(recordPath(folder, name))); } catch { /* the first time */ }
  const record = {
    name, card: '', prompt: '', promptUndo: null, promptWrap: 'khong', ideas: null, own: [], people: [...new Set(characters)].map(character => ({ character, path: find(character) })),
    sheets: 0, options: [], chosen: -1, finalWish: '', finals: [], shown: -1, ...(saved && withPaths(saved, path => toFull(folder, path))),
  };
  if (record.wish && !record.prompt) record.prompt = record.wish; // the name of the box in older versions
  delete record.wish;
  for (const one of record.options) if (one.cuts && !one.melted) delete one.cuts; // two scenes in hard frames, as they were sketched first
  // A profile that was on somebody else's computer: the one with the same name here.
  for (const person of record.people) if (person.path && !exists(person.path)) person.path = find(person.character);
  return record;
}

// The spreads of these pictures were laid out again in the same file: their text stands elsewhere now.
async function relaid(current, names, { aside = false } = {}) {
  const check = [];
  for (const name of names) {
    const text = readText(recordPath(current.folder, name));
    if (text) {
      const record = withPaths(JSON.parse(text), path => toFull(current.folder, path));
      record.staging = null;
      if (record.finals.length + record.options.length) { record.recheck = true; check.push(name); }
      await store(current, record);
    }
    if (aside) await pages.asideNotes(current, [name]);
  }
  return check;
}

// How people look, in words, one text for the whole chapter: { "bác Nalini": "ngoài 50 tuổi, …" }.
const looksPath = folder => folder + '/nhan-vat.json';
function readLooks({ folder }) {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(readText(looksPath(folder)))).filter(([, look]) => typeof look === 'string').map(([name, look]) => [name, look.slice(0, longestLook)]));
  } catch {
    return {};
  }
}
const storeLooks = ({ folder }, looks) => fs.writeFileSync(url(looksPath(folder)), JSON.stringify(looks, null, 1), 'utf-8');

// The spirit of the chapter. note: the user's words, sent with every picture; arc: how the AI read the chapter, only to look at.
const moodPath = folder => folder + '/tinh-than.json';
function readMood({ folder }) {
  let kept = null;
  try { kept = JSON.parse(readText(moodPath(folder))); } catch { /* none yet */ }
  const text = name => (kept && typeof kept[name] === 'string' ? kept[name] : '');
  return { note: text('note').slice(0, longestMood), arc: text('arc') };
}
const storeMood = ({ folder }, { note, arc }) => fs.writeFileSync(url(moodPath(folder)), JSON.stringify({ note, arc }, null, 1), 'utf-8');

async function store({ folder }, record) {
  await makeFolder(folder + '/ve');
  fs.writeFileSync(url(recordPath(folder, record.name)), JSON.stringify(withPaths(record, path => toRelative(folder, path)), null, 1), 'utf-8');
}

// The pages were built again into a new folder: what was drawn comes along. list: [{ old, name, same }],
// same when text and template of the spread are as before. Returns the names that need a look.
async function carry(from, to, list, { aside = false } = {}) {
  const result = { moved: 0, check: [], problems: [] };
  for (const pathOf of [looksPath, moodPath]) if (exists(pathOf(from.folder))) copyFile(pathOf(from.folder), pathOf(to.folder));
  for (const { old, name, same } of list) {
    const psd = `${from.folder}/hinh/${old}.psd`;
    const drawn = exists(psd) && !isPlaceholder(new Uint8Array(fs.readFileSync(url(psd))));
    const text = readText(recordPath(from.folder, old));
    if (!drawn && !text) continue;
    let record = null;
    if (text) {
      await makeFolder(to.folder + '/ve');
      record = withPaths(JSON.parse(text), path => {
        const source = toFull(from.folder, path);
        const inside = toRelative(from.folder, source);
        if (!/^ve\//.test(inside)) return source;
        const target = `${to.folder}/${inside}`;
        if (exists(source) && !exists(target)) copyFile(source, target);
        return target;
      });
      Object.assign(record, { name, recheck: !same });
      if (!drawn) everyPicture(record).forEach(one => { one.placed = false; });
      await store(to, record);
    }
    if (drawn) {
      copyFile(psd, `${to.folder}/hinh/${name}.psd`);
      const placed = record && (record.finals.find(one => one.placed) || record.options.find(one => one.placed));
      const { problems } = await pages.applyPicture(await pages.chapter(to), name, same && placed ? placed.wraps : null, { aside });
      result.problems.push(...problems.map(problem => `${name}: ${problem}`));
      if (!same || !placed) result.check.push(name);
      result.moved++;
    }
  }
  return result;
}

// Copies the references that lie elsewhere on this computer into the folder.
async function gatherReferences({ folder }) {
  const files = exists(folder + '/ve') ? (await fs.readdir(url(folder + '/ve'))).filter(name => /\.json$/i.test(name)) : [];
  const done = new Map();
  const missing = [];
  for (const name of files) {
    let record;
    try { record = withPaths(JSON.parse(readText(`${folder}/ve/${name}`)), path => toFull(folder, path)); } catch { continue; }
    for (const one of [record, ...Object.values(record.parts || {})].flatMap(({ people, own }) => [...people, ...own])) {
      if (!one.path || toRelative(folder, one.path) !== clean(one.path)) continue; // none, or inside
      if (!done.has(one.path)) {
        if (!exists(one.path)) { missing.push(baseName(one.path)); continue; }
        await makeFolder(folder + '/tham-chieu');
        const { size } = fs.lstatSync(url(one.path));
        let target = `${folder}/tham-chieu/${baseName(one.path)}`;
        for (let number = 2; exists(target) && fs.lstatSync(url(target)).size !== size; number++) target = `${folder}/tham-chieu/${baseName(one.path).replace(/(\.\w+)$/, `-${number}$1`)}`;
        if (!exists(target)) copyFile(one.path, target);
        done.set(one.path, target);
      }
      one.path = done.get(one.path);
    }
    await store({ folder }, record);
  }
  return { copied: done.size, missing };
}

// ---- Jobs ----

function attach(references) {
  const files = {};
  const names = references.map(({ path }, index) => {
    if (!exists(path)) throw new Error('Không thấy ảnh tham chiếu: ' + path.split('/').pop());
    const name = `ref-${index + 1}.${/\.png$/i.test(path) ? 'png' : 'jpg'}`;
    files[name] = path;
    return name;
  });
  return { files, names };
}

const longest = 12_000; // the Connector's limit
function checkLength(prompt) {
  if (prompt.length > longest) throw new Error(`Prompt dài quá ${prompt.length - longest} ký tự. Hãy rút ngắn prompt hoặc ý tưởng.`);
}

// What the user has to do in the Chrome window before Flow goes on.
const userSteps = {
  'wait-allow': '⏸ Chờ bạn bấm Allow trong cửa sổ Chrome của TTPQ.',
  'wait-verify': '⏸ Chờ bạn xác minh trong cửa sổ Chrome của TTPQ.',
  'wait-rights': '⏸ Chờ bạn xác nhận quyền dùng ảnh trong cửa sổ Chrome của TTPQ.',
  'wait-project': '⏸ Chờ bạn mở một dự án mới trong cửa sổ Flow.',
  'wait-question': '⏸ Chờ bạn trả lời Flow trong cửa sổ Chrome của TTPQ.',
};

// painter: { provider, size, thinking } for Flow; without it Codex draws.
// kept: the drawing waits in "hinh-cho.txt" until settled() says that the record holds it. When something after it
// goes wrong, the same order is not drawn and paid for again.
async function drawImage(order, job) {
  const { prompt, references, output, shape = ratio, kept = '' } = order;
  const { current, say, painter = {} } = job;
  if (!kept) return paint(order, job);
  // The page diagram has another name each time, and follows from the prompt.
  const key = hash(JSON.stringify([prompt, shape, painter, references.map(({ path, role }) => [role || '', /-so-do\.png$/.test(path) ? '' : baseName(path)])]));
  const drawn = waitingDrawings(current).find(one => one.what === kept && (!one.key || one.key === key) && exists(one.file));
  if (drawn) {
    say('Dùng lại hình đã vẽ lần trước, không tốn lượt…');
    if (drawn.file !== output) copyFile(drawn.file, output);
  } else await paint(order, job);
  keepWaiting(current, [...waitingDrawings(current).filter(one => one.what !== kept), { what: kept, key, file: output }]);
}
const waitingPath = folder => folder + '/ve/hinh-cho.txt';
function waitingDrawings({ folder }) {
  try { return JSON.parse(readText(waitingPath(folder))).map(one => ({ ...one, file: toFull(folder, one.file) })); } catch { return []; }
}
function keepWaiting({ folder }, list) {
  fs.writeFileSync(url(waitingPath(folder)), JSON.stringify(list.map(one => ({ ...one, file: toRelative(folder, one.file) })), null, 1), 'utf-8');
}
function settled(current, kept) {
  const list = waitingDrawings(current);
  if (list.some(({ what }) => what === kept)) keepWaiting(current, list.filter(({ what }) => what !== kept));
}
function hash(text) {
  let sum = 5381;
  for (let i = 0; i < text.length; i++) sum = (sum * 33 + text.charCodeAt(i)) >>> 0;
  return text.length + '-' + sum;
}

async function paint({ prompt, references, output, label, shape = ratio }, { painter = {}, say, isCancelled }) {
  const flow = painter.provider === 'flow';
  const texts = { '': 'Đang chờ lượt vẽ…', connecting: flow ? 'Đang chuẩn bị Flow…' : 'Đang gửi cho AI…', sending: `Đang gửi ${references.length} ảnh và prompt lên Flow…`, submitted: label, saving: 'Đang tải ảnh về…', ...userSteps };
  const { files, names } = attach(references);
  await connector.send({ type: 'image', prompt, references: names, referenceRoles: references.map(({ role }) => role || ''), aspectRatio: shape, png: true, ...painter },
    { files, keep: { 'result.png': output }, isCancelled, onStage: stage => say(texts[stage] || '⏸ Xem cửa sổ Chrome của TTPQ.') });
}

// Opens Flow while the AI is still thinking about the picture. Not waited for, and no harm when it fails.
function warm({ painter = {}, isCancelled }) {
  if (painter.provider !== 'flow') return;
  connector.send({ type: 'flow-warm', aspectRatio: ratio, ...painter }, { isCancelled }).catch(() => {});
}

const picture = (action, more) => connector.send({ type: 'picture', action, area: pages.area, ...more });
const columnsOf = zones => zones.map(({ page, left, right, top, bottom, ink }) => ({ page, left, right, top, bottom, ink }));

// What stands behind the text of a finished picture. On a Mac the Connector finds the people itself; on
// Windows it says so and Codex is asked. A drawn picture is never lost when that fails: the text then
// goes by the pixels, and the next "Cho chữ ôm lại theo tranh" asks again.
async function measure(file, zones, { brain, model, effort, isCancelled, say }, more = {}) {
  const { columns, figures, look } = await picture('measure', { input: file, columns: columnsOf(zones), around: around(zones), ...more });
  if (figures || !look) return { columns, figures, note: '' };
  const thinker = brain === 'claude' ? 'Claude' : 'Codex';
  say(thinker + ' đang tìm nhân vật để chữ tránh…');
  try {
    const reply = await connector.send({ type: 'picture-look', area: pages.area, input: file, around: around(zones), brain, model, effort }, { isCancelled, timeoutMs: 4 * 60_000 });
    return { columns, figures: reply.figures, note: '' };
  } catch (error) {
    return { columns, figures: null, note: 'Chưa tìm được nhân vật bằng ' + thinker + ' nên chữ mới chỉ tránh theo màu nền. ' + error.message };
  }
}

// Says what the text meets in a picture. The words give way first: they run around the people. Only when they
// find no room is a sketch lowered, and never so far that people lose much of themselves.
// figures: the people in it, where the Connector can find them (macOS); null: only the pixels are known.
// most: how far down a sketch may go. whole and down: the sketch as it was drawn, and how far it was moved.
async function check({ file, wrap, zones, found, figures = null, canMove, most = figures ? mostFeet : maxLower }) {
  const flow = figures && flowText({ zones, figures, found });
  if (flow && !canMove) return { file, wraps: flow.wraps, problems: flow.problems };
  const low = isLow(pages.area, zones);
  let result = fitText({ zones, wrap, found, canMove, low });
  const free = !result.lower && !result.wraps.length && !result.problems.length;
  if (flow && !free && !flow.problems.length) return { file, wraps: flow.wraps, problems: [] };
  let path = file;
  let moved = {};
  const notes = [];
  const lowerBy = async points => {
    path = file.replace(/\.png$/, '-ha.png');
    await fs.unlink(url(smallOf(path))).catch(() => {}); // showed it as it was moved before
    moved = { whole: file, down: points };
    if (points > mostFeet) notes.push(`Đã dịch hình xuống ${Math.round(points / pages.area.height * 100)}% trang cho khỏi chạm chữ, nên phần dưới nằm ngoài trang. Trong PSD hình vẫn còn nguyên để bạn kéo lại hoặc thu nhỏ.`);
    return (await picture('lower', { input: file, output: path, points, columns: columnsOf(zones) })).columns;
  };
  if (flow && !free && !low && (result.lower > 0 || !hasRoom(flow))) {
    const both = flowLowered({ zones, figures, found, most: result.lower > 0 ? Math.min(most, Math.ceil(result.lower) - 1) : most });
    if (both && !both.busy.length) { await lowerBy(both.points); return { file: path, ...moved, notes, wraps: both.wraps, problems: [] }; }
    if (result.lower > most && hasRoom(flow)) return { file, wraps: flow.wraps, problems: [], notes: flow.problems };
    if ((result.lower > most || !result.lower) && both) { await lowerBy(both.points); return { file: path, ...moved, wraps: both.wraps, problems: [], notes: [...notes, ...both.busy] }; }
  }
  // Where people are known only they are in the way of the words, not a gate or a fence behind them.
  if (flow && !free && !low && !result.lower) return { file, wraps: flow.wraps, problems: hasRoom(flow) ? [] : flow.problems, notes: hasRoom(flow) ? flow.problems : [] };
  if (result.lower > most) {
    result = { ...result, problems: ['Hình cao quá phần dành cho chữ, chữ cũng không đủ chỗ để chạy tránh. Panel giữ nguyên hình.'] };
  } else if (result.lower > 0) {
    result = fitText({ zones, wrap, found: await lowerBy(Math.ceil(result.lower)), canMove: false });
  }
  const weak = found.filter(column => column.worst < 3).length && !result.wraps.length && !result.problems.length && path === file;
  return { file: path, ...moved, ...(notes.length ? { notes } : {}), wraps: result.wraps, problems: [...result.problems, ...(weak ? ['Có chỗ chữ khó đọc trên nền này.'] : [])] };
}

// The real text over pictures, as clear PNGs. ones: [{ wraps, problems, text }]. Where a picture pushed words out of
// their frame its wraps go, and the problem says so.
async function layText(current, name, ones) {
  const write = some => pages.previewText(current, name, some.map(({ wraps, text }) => ({ wraps, output: text })));
  const trouble = await write(ones);
  const hiding = ones.filter((one, index) => readable(one.wraps, trouble[index]).length < one.wraps.length);
  for (const one of ones) if (!hiding.includes(one)) one.problems = [...new Set([...one.problems, ...trouble[ones.indexOf(one)]])];
  if (!hiding.length) return;
  for (const one of hiding) {
    const said = trouble[ones.indexOf(one)];
    one.problems = [...new Set([...one.problems, ...overPicture(one.wraps, said)])];
    one.wraps = readable(one.wraps, said);
  }
  const again = await write(hiding);
  hiding.forEach((one, index) => { one.problems = [...new Set([...one.problems, ...again[index]])]; });
}

function styleOf(record, presets) {
  const preset = presets.find(one => one.id === record.preset) || presets.find(one => one.name === record.preset) || presets[0];
  return preset ? preset.style : 'Premium hand-drawn 2D graphic novel, clean line, soft cel shading, painted storybook background.';
}

// What the AI and the painter need to know of the page.
async function read(current, record) {
  const page = await pages.measureText(current, record.name);
  const zones = record.lead ? page.zones.map(zone => ({ ...zone, late: true })) : page.zones;
  return { ...page, zones, allowed: allowedWraps(zones) };
}

const castOf = ({ record, looks = {} }) => record.people.map(one => ({ ...one, look: (looks[one.character] || '').trim() }));
// Those the painter will know from words only; the AI must not say otherwise.
const toldOf = job => castOf(job).filter(one => one.look && !(one.path && isMain(one))).map(({ character, look }) => ({ name: character, look }));
const ask = (type, page, { record, looks, description, neighbours = [], mood = '', brain, model, effort, isCancelled }, more) => connector.send({
  type, passage: page.passage, description, characters: record.people.map(({ character }) => character),
  wrap: page.allowed, lead: leadWrap(record, page.allowed), dark: page.dark, before: page.before, after: page.after, neighbours, prompt: record.prompt, brain, model, effort,
  looks: toldOf({ record, looks }), mood, direction: record.direction ? direction.words(record.direction) : '', band: page.zones.length ? bandText(pages.area, page.zones, 'khong') : '', ...more,
  zone: page.zones.map(zone => `${zone.page === 'trai' ? 'left' : 'right'} page, ${isLow(pages.area, page.zones)
    ? `lower part from ${Math.round(zone.top / pages.area.height * 100)}% of the height down` : `upper part down to ${Math.round(zone.bottom / pages.area.height * 100)}% of the height`}`).join('; ') + '.',
}, { isCancelled });

// "Tối ưu prompt": from the story, or from what the user wrote; that can be taken back.
// paints: the picture is drawn right after.
async function optimise(job) {
  const { current, record, say, paints = false } = job;
  if (paints) warm(job);
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  say(record.prompt.trim() ? 'AI đang viết lại prompt…' : 'AI đang viết prompt từ nội dung trang…');
  const { prompt, wrap } = await ask('scene-prompt', page, job);
  Object.assign(record, { promptUndo: record.prompt, prompt, promptWrap: wrap });
  await store(current, record);
}

// "Bố cục": the prompt staged for the room on this page, with a place and a size for everybody. Kept until
// prompt, people or text change. Without Codex the picture is drawn from the prompt as it is.
// Goes up when the rules for staging change (scenes.mjs), so that stagings made by the old ones are made again.
const stagingRules = 3; // 2: the fold of the book, 3: more room beside it
const stagingKey = (job, { zones }) => {
  const { record } = job;
  const told = toldOf(job);
  return JSON.stringify([stagingRules, record.prompt, record.promptWrap, record.people.map(({ character }) => character), zones.map(({ page, top, bottom }) => [page, Math.round(top), Math.round(bottom)]), ...(told.length ? [told] : []), ...(record.direction ? [direction.words(record.direction)] : []), ...(job.wish ? [{ wish: job.wish }] : []), ...(job.mood ? [{ mood: job.mood }] : []), ...(record.lead ? [{ lead: record.lead }] : [])]);
};
// What the user wants different from the last sketch goes before what the prompt says.
const wished = ({ record, wish }) => (wish ? `${record.prompt.trim()}\n\nThay đổi người biên tập muốn ở lần phác này, quan trọng hơn mọi điều ở trên: ${wish}` : record.prompt);
async function stage(job, page) {
  const { current, record, say } = job;
  const key = stagingKey(job, page);
  if (record.staging && record.staging.key === key) return record.staging;
  const { wrap } = ownIdea(record, page.allowed);
  say('AI đang xếp nhân vật vào chỗ trống của trang…');
  const { picture: text, light, figures, changed, shot } = await ask('scene-staging', page, job, {
    wrap: [wrap], neighbours: [], band: page.zones.length ? bandText(pages.area, page.zones, wrap) : '', ...(job.wish ? { prompt: wished(job) } : {}),
  });
  record.staging = { key, picture: text, light, figures, changed, shot };
  await store(current, record);
  return record.staging;
}
// "Vẽ lại với góc máy khác": the same moment in a shot that none of the pictures so far has.
async function anotherShot(job, page, final) {
  const { record, say } = job;
  const known = final.picture ? final : record.options.find(({ title }) => title === final.title) || { picture: record.prompt.trim() || final.title };
  const prompt = final.title !== 'Theo prompt' && !final.shot ? known.picture : record.prompt.trim() || known.picture;
  say('AI đang tìm signature shot cho khoảnh khắc này…');
  const bands = ['khong', ...page.allowed].map(wrap => `wrap ${wrap}: ${bandText(pages.area, page.zones, wrap)}`);
  const staging = await ask('scene-staging', page, job, {
    prompt, neighbours: [], direction: '', band: page.zones.length ? bands.join(' ') : '',
    earlier: record.finals.slice(-6).map(one => [one.shot, one.picture].filter(Boolean).join(': ').slice(0, 1500) || 'The picture as the editor\'s prompt describes it, at the distance it names.'),
  });
  return { title: final.title, problems: [], picture: staging.picture, light: staging.light, figures: staging.figures, shot: staging.shot, why: staging.why,
    wrap: page.allowed.includes(staging.wrap) ? staging.wrap : 'khong',
    characters: (names => (names.length ? names : record.people.map(({ character }) => character)))(namedIn(staging.picture, record.people)) };
}
const stagedIdea = (record, page, staging) => ({ ...ownIdea(record, page.allowed), picture: staging.picture, light: staging.light, figures: staging.figures, shot: staging.shot });

// To look at before drawing. Returns the picture of the diagram and what was changed.
async function showStaging(job) {
  const { current, record, say } = job;
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  const { wrap, figures, changed } = { ...stagedIdea(record, page, await stage(job, page)), changed: record.staging.changed };
  const output = `${current.folder}/ve/${record.name}-bo-cuc.png`;
  await picture('diagram', { output, pages: [diagramPage(pages.area, page.zones, wrap, page.dark, figures)] });
  return { output, changed };
}

// Four ideas in words, to be read and changed before anything is drawn.
async function think(job) {
  const { current, record, say } = job;
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  say('AI đang nghĩ 4 ý tưởng…');
  record.ideas = await ask('scene-ideas', page, job, { language: 'vi' });
  await store(current, record);
}

// Profiles only of people who are in the pictures, most often seen first.
function sheetJob({ record, looks, presets, mood }, { zones, dark }, { scene, ideas }, guide) {
  const times = ({ character }) => ideas.filter(idea => idea.characters.includes(character)).length;
  const people = castOf({ record, looks }).filter(times).sort((one, two) => times(two) - times(one));
  const { used, dropped, described } = pickReferences({ path: guide, role: 'composition' }, people, record.own);
  return { used, dropped, prompt: sheetPrompt({ area: pages.area, zones, dark, scene, ideas, mood, style: styleOf(record, presets), bindings: bindingsOf(used, described) }) };
}

// Step 1: one sheet with four sketches, then the real text over each. The ideas are the ones the
// user has seen, or new ones.
async function propose(job) {
  const { current, record, say } = job;
  const { folder } = current;
  await store(current, record);
  if (record.ideas && record.ideas.ideas.some(idea => !idea.picture.trim())) throw new Error('Có ý tưởng đang để trống. Hãy viết vào hoặc bấm Nghĩ lại.');
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  const { zones, dark } = page;
  if (!record.ideas) { warm(job); say('AI đang nghĩ 4 phương án…'); }
  const { scene, ideas } = record.ideas || await ask('scene-ideas', page, job);

  let number = record.sheets + 1;
  while (exists(`${folder}/ve/${record.name}-nhap${number}.png`)) number++;
  const base = `${folder}/ve/${record.name}-nhap${number}`;
  const guide = `${base}-so-do.png`;
  const { prompt, used, dropped } = sheetJob(job, page, { scene, ideas }, guide);
  checkLength(prompt);
  await picture('diagram', { output: guide, pages: ideas.map(idea => diagramPage(pages.area, zones, idea.wrap, dark, idea.figures)) });
  const sheet = `${base}.png`;
  await drawImage({ prompt, references: used, output: sheet, label: 'AI đang vẽ 4 hình nháp…', kept: 'nhap ' + record.name }, job);
  say('Đang đặt chữ lên 4 hình nháp…');
  const outputs = ideas.map((_, index) => `${base}-${index + 1}.png`);
  const { panels } = await picture('cut', { input: sheet, outputs, columns: columnsOf(zones), around: around(zones) });
  const options = [];
  for (const [index, idea] of ideas.entries()) {
    options.push({ ...idea, ...await check({ file: outputs[index], wrap: idea.wrap, zones, found: panels[index].columns, figures: panels[index].figures, canMove: true }), text: `${base}-${index + 1}-chu.png` });
  }
  await layText(current, record.name, options);
  options.forEach((option, index) => { option.notes = [...cutNotes(panels[index]), ...(option.notes || [])]; });
  Object.assign(record, { sheets: number, scene, options, chosen: -1, finalWish: '', recheck: false, ideas: null });
  delete record.agreed; // a choice among four is made by choosing
  await store(current, record);
  settled(current, 'nhap ' + record.name);
  return { dropped };
}

// What went wrong when the sheet was cut into its four pictures. For the eye only, as "problems" go to the painter.
const cutNotes = ({ doubtful = false, lost = 0 }) => [
  ...(doubtful ? ['Không thấy khe trắng giữa các hình trên tờ phác, hình này có thể lẫn một phần hình bên cạnh. Nên vẽ lại.'] : []),
  ...(lost >= 15 ? [`AI chia tờ phác không đều, hình này bị cắt mất ${lost}% cho vừa khổ trang. Nên vẽ lại nếu thiếu phần quan trọng.`] : [])];

// The template with a large figure says where it stands: "Nhân vật lớn" at the spine, "Nhân vật hai góc" at the
// outer edges, "Nhân vật một góc" at one of them (lead is that page). '' when the text is too short to run beside somebody, or nobody is in the picture.
function leadWrap({ lead, people }, allowed) {
  const wrap = !lead || !people.length ? '' : lead === 'nhan-vat' ? 'giua' : lead !== 'hai-goc' ? lead : people.length > 1 ? 'hai-ben' : 'phai';
  return allowed.includes(wrap) ? wrap : '';
}

// The prompt of the user as an idea. Somebody it does not name may still be meant ("ngài"), so
// without any name all profiles are sent.
function ownIdea(record, allowed) {
  const named = namedIn(record.prompt, record.people);
  return {
    title: 'Theo prompt', picture: record.prompt.trim(), light: '', problems: [],
    characters: named.length ? named : record.people.map(({ character }) => character), wrap: record.promptWrap !== 'khong' && allowed.includes(record.promptWrap) ? record.promptWrap : leadWrap(record, allowed) || 'khong',
  };
}

// first: the sketch, or the page diagram when the picture is drawn straight from the prompt.
// guide: the page diagram, sent along with a sketch when there is room for one more reference.
function finalJob({ record, looks, presets, direct, mood }, { zones, dark, passage }, idea, first, guide = '') {
  const people = castOf({ record, looks }).filter(({ character }) => idea.characters.includes(character));
  const { used, dropped, described } = pickReferences({ path: first, role: 'composition' }, people, record.own);
  let at = 0;
  if (guide && zones.length && !dropped.length && used.length < maxReferences) { used.push({ path: guide, role: 'composition' }); at = used.length; }
  const common = { area: pages.area, zones, dark, idea, guide: at, mood, style: styleOf(record, presets), bindings: bindingsOf(used, described) };
  return { used, dropped, prompt: finalPrompt(direct ? { ...common, sketch: false, story: passage } : { ...common, scene: record.scene, wish: record.finalWish }) };
}

// ---- Two scenes on one spread ----

const sideNames = { trai: 'trái', phai: 'phải' };
const pairSides = Object.keys(sideNames);
const highOf = layout => (book.layouts[layout] || {}).high || []; // the pages whose scene is above its text
// One of the two scenes, with a prompt, people and pictures of its own: record.parts.trai and .phai.
const newPart = ({ card = '', prompt = '', people = [] }) => ({ card, prompt, people, own: [], finals: [], shown: -1 });
const shownOf = part => part.finals[part.shown] || null;

const shapeOf = box => [box.right - box.left, box.bottom - box.top].map(Math.round);

// The sketch of a scene, while it still shows what its prompt says. '' when there is none, or other words since.
function sketchedScene(record, side) {
  const [sketch] = record.options;
  return sketch && sketch.cuts && sketch.prompts[side] === record.parts[side].prompt && exists(sketch.cuts[side]) ? sketch.cuts[side] : '';
}

const roughNumber = (current, record) => {
  let number = 1;
  while (['-to', '', '-trai', '-phai'].some(end => exists(`${current.folder}/ve/${record.name}-phac${number}${end}.png`))) number++;
  return `${current.folder}/ve/${record.name}-phac${number}`;
};

// The joined picture of both scenes, against the text that lies on it. As a sketch of one scene it may be moved
// down, but not where one scene is above its text.
async function settlePair({ current, record, pair, lead, say }, file, { zones }, seen, canMove) {
  say('Đang kiểm hình với chữ…');
  const sides = pairPages(pages.area, zones, { high: highOf(pair), lead });
  const beside = pairSides.filter(side => sides[side].wrap !== 'khong');
  const wrap = beside.length > 1 ? 'hai-ben' : beside[0] || 'khong';
  const result = await check({ file, wrap, zones: pairSides.map(side => sides[side].zone), found: seen.columns, figures: seen.figures, canMove: canMove && !highOf(pair).length });
  const text = file.replace(/\.png$/, '-chu.png');
  Object.assign(result, { text });
  await layText(current, record.name, [result]);
  return { ...result, problems: [...result.problems, ...(seen.note ? [seen.note] : [])], wrap, flowed: Boolean(seen.figures), placed: false };
}

// Two scenes of one spread, sketched together in one drawing over both pages. side: only this one again, next to
// the other. The sketch is one like every other, and is kept page by page too, for drawing each in full.
async function roughPair(job, side = '') {
  const { current, record, pair, lead, say } = job;
  for (const one of pairSides) if (!record.parts[one].prompt.trim()) throw new Error(`Cảnh ${sideNames[one]} chưa có prompt.`);
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  const { zones, dark } = page;
  const sides = pairPages(pages.area, zones, { high: highOf(pair), lead });
  const base = roughNumber(current, record);
  const file = base + '.png';
  await makeFolder(current.folder + '/ve');
  const style = styleOf(record, job.presets);
  const castIn = some => some.flatMap(one => castOf({ record: record.parts[one], looks: job.looks })).filter((one, index, all) => all.findIndex(({ character }) => character === one.character) === index);
  const prompts = Object.fromEntries(pairSides.map(one => [one, record.parts[one].prompt]));
  const [old] = record.options;
  let dropped;
  if (side && old && old.cuts) {
    const other = pairSides.find(one => one !== side);
    const part = record.parts[side];
    const { box, zone, wrap } = sides[side];
    const picked = pickReferences({ path: old.cuts[other], role: 'lighting' }, castIn([side]), part.own);
    ({ dropped } = picked);
    const prompt = pagePrompt({ area: pages.area, zone, wrap, dark, idea: part.prompt, other: record.parts[other].prompt, rough: true, beside: true, mood: job.mood, style, bindings: bindingsOf(picked.used, picked.described) });
    checkLength(prompt);
    prompts[other] = old.prompts[other]; // as it was when that one was sketched
    const again = `${base}-${side}-moi.png`;
    await drawImage({ prompt, references: picked.used, output: again, label: `AI đang phác cảnh ${sideNames[side]}…`, kept: 'phac ' + record.name, shape: shapeOf(box) }, job);
    await picture('join', { output: file, parts: pairSides.map(one => ({ input: one === side ? again : old.cuts[one], box: sides[one].box })) });
  } else {
    const guide = base + '-so-do.png';
    const own = pairSides.flatMap(one => record.parts[one].own).filter((one, index, all) => all.findIndex(({ path }) => path === one.path) === index);
    const picked = pickReferences({ path: guide, role: 'composition' }, castIn(pairSides), own);
    ({ dropped } = picked);
    const prompt = pairPrompt({ area: pages.area, zones: pairSides.map(one => sides[one].zone), wraps: pairSides.map(one => sides[one].wrap), dark, ideas: pairSides.map(one => prompts[one]), mood: job.mood, style, bindings: bindingsOf(picked.used, picked.described) });
    checkLength(prompt);
    await picture('diagram', { output: guide, pages: [pairDiagram(pages.area, sides, dark)] });
    await drawImage({ prompt, references: picked.used, output: file, label: 'AI đang phác hai cảnh…', kept: 'phac ' + record.name }, job);
  }
  const seen = await picture('measure', { input: file, columns: columnsOf(zones), around: around(zones), fit: true }); // a sketch is not worth a question to Codex
  const option = { title: 'Phác hai cảnh', melted: true, ...await settlePair(job, file, page, seen, true), prompts, picture: pairSides.map(one => prompts[one].trim()).join('\n\n'), light: '', shot: '', why: '' };
  option.cuts = Object.fromEntries(pairSides.map(one => [one, `${base}-${one}.png`]));
  await picture('part', { input: option.file, outputs: pairSides.map(one => option.cuts[one]), boxes: pairSides.map(one => sides[one].box) });
  Object.assign(record, { scene: '', options: [option], chosen: 0, finalWish: '', ideas: null, agreed: false, recheck: record.finals.length ? record.recheck : false });
  await store(current, record);
  settled(current, 'phac ' + record.name);
  return { dropped };
}

// Draws one scene as a page of its own. Nothing is joined yet.
async function drawPart(job, side) {
  const { current, record, pair, lead, say } = job;
  const part = record.parts[side];
  const other = record.parts[pairSides.find(one => one !== side)];
  if (!part.prompt.trim()) throw new Error(`Cảnh ${sideNames[side]} chưa có prompt.`);
  say('Đang đọc chữ trên trang…');
  const { zones, dark } = await read(current, record);
  const { box, zone, wrap } = pairPages(pages.area, zones, { high: highOf(pair), lead })[side];
  const sketch = sketchedScene(record, side);
  const facing = shownOf(other); // both grounds meet at the spine
  const own = [...(facing ? [{ path: facing.file, role: 'lighting' }] : []), ...part.own];
  const { used, dropped, described } = pickReferences(sketch ? { path: sketch, role: 'composition' } : null, castOf({ record: part, looks: job.looks }), own);
  const prompt = pagePrompt({ area: pages.area, zone, wrap, dark, idea: part.prompt, other: other.prompt, sketch: Boolean(sketch), beside: used.some(({ path }) => facing && path === facing.file), mood: job.mood, style: styleOf(record, job.presets), bindings: bindingsOf(used, described) });
  checkLength(prompt);
  let number = part.finals.length + 1;
  const fileOf = () => `${current.folder}/ve/${record.name}-${side}${number}.png`;
  while (exists(fileOf())) number++;
  const file = fileOf();
  await makeFolder(current.folder + '/ve');
  await drawImage({ prompt, references: used, output: file, label: `AI đang vẽ cảnh ${sideNames[side]}…`, shape: shapeOf(box) }, job);
  part.finals.push({ file });
  part.shown = part.finals.length - 1;
  await store(current, record);
  return { dropped };
}

// The two scenes that the joined picture on show is made of, so that one drawn again joins the other one seen.
function followJoined(record) {
  const { made } = record.finals[record.shown] || {};
  if (!made || !record.parts) return;
  JSON.parse(made)[0].forEach((name, index) => {
    const part = record.parts[pairSides[index]];
    const at = part.finals.findIndex(({ file }) => baseName(file) === name);
    if (at >= 0) part.shown = at;
  });
}

// Both scenes, as chosen, melted into one another at the spine: from then on one finished picture like every other.
async function joinPair(job) {
  const { current, record, pair, lead, say } = job;
  const files = pairSides.map(side => shownOf(record.parts[side])).map(one => one && one.file);
  if (files.some(file => !file)) return false;
  say('Đang ghép hai cảnh vào trang…');
  const made = JSON.stringify([files.map(baseName)]);
  const known = record.finals.findIndex(one => one.made === made);
  if (known >= 0) { record.shown = known; await store(current, record); return true; }
  const page = await read(current, record);
  const sides = pairPages(pages.area, page.zones, { high: highOf(pair), lead });
  let number = record.finals.length + 1;
  while (exists(`${current.folder}/ve/${record.name}-dep${number}.png`)) number++;
  const file = `${current.folder}/ve/${record.name}-dep${number}.png`;
  await picture('join', { output: file, parts: pairSides.map((side, index) => ({ input: files[index], box: sides[side].box })) });
  const seen = await measure(file, page.zones, job, { fit: true });
  record.finals.push({ title: 'Hai cảnh', made, ...await settlePair(job, file, page, seen, false), picture: pairSides.map(side => `${side === 'trai' ? 'Left' : 'Right'} page: ${record.parts[side].prompt.trim()}`).join('\n\n'), light: '', shot: '', why: '' });
  if (record.finals.length === 1) record.recheck = false;
  record.shown = record.finals.length - 1;
  await store(current, record);
  return true;
}

// sides: those to draw; without them the ones that have no picture yet.
async function finishPair(job, sides = null) {
  const { record } = job;
  const dropped = [];
  if (record.agreed === false && pairSides.some(side => sketchedScene(record, side))) record.agreed = true; // drawn from the sketch, so it is agreed to
  for (const side of sides || pairSides.filter(one => !shownOf(record.parts[one]))) dropped.push(...(await drawPart(job, side)).dropped);
  const joined = await joinPair(job);
  return { dropped, joined };
}

// The ground behind a page full of text, from the picture next to it. Nobody has to be placed, so it is
// drawn at once. calm: { number, path }, the spread it goes on from and its picture, '' while there is none.
async function ground(job) {
  const { current, record, calm, say } = job;
  const words = record.prompt.trim() || (job.description || '').trim();
  if (!words) throw new Error('Chưa có lời tả nền. Viết vào ô Nền sau chữ trước.');
  const own = record.own.filter(({ path }) => path);
  if (!calm.path && !own.length) throw new Error(calm.number ? `Nền này nối từ tranh của đôi ${calm.number}. Hãy vẽ trang đó trước, hoặc thêm ảnh mẫu.` : 'Không có trang hình nào ngay bên cạnh để nối màu và ánh sáng. Hãy thêm ảnh mẫu, hoặc đổi sang kiểu Chỉ chữ.');
  say('Đang đọc chữ trên trang…');
  const { zones, dark } = await read(current, record);
  const all = [...(calm.path ? [{ path: calm.path }] : []), ...own].map(({ path }) => ({ path, role: 'lighting' }));
  const references = all.slice(0, maxReferences);
  const prompt = calmPrompt({ ground: words, dark, beside: Boolean(calm.path), mood: job.mood, style: styleOf(record, job.presets) });
  checkLength(prompt);
  let number = record.finals.length + 1;
  while (exists(`${current.folder}/ve/${record.name}-dep${number}.png`)) number++;
  const base = `${current.folder}/ve/${record.name}-dep${number}`;
  await makeFolder(current.folder + '/ve');
  await drawImage({ prompt, references, output: base + '.png', label: 'AI đang vẽ nền tĩnh…', kept: 'dep ' + record.name }, job);
  say('Đang kiểm nền với chữ…');
  const { columns, figures, note } = await measure(base + '.png', zones, job, { fit: true });
  const result = await check({ file: base + '.png', wrap: 'khong', zones, found: columns, canMove: false });
  const text = base + '-chu.png';
  const [misfit] = await pages.previewText(current, record.name, [{ wraps: [], output: text }]);
  const somebody = (figures || []).some(({ rows }) => rows.some(row => row && row.length));
  record.finals.push({ ...result, wraps: [], problems: [...result.problems, ...(somebody ? ['Có hình người trong nền. Nên vẽ lại, hoặc xoá trong Photoshop.'] : []), ...misfit, ...(note ? [note] : [])],
    text, title: 'Nền tĩnh', wrap: 'khong', picture: words, light: '', shot: '', why: '', flowed: true, placed: false });
  record.shown = record.finals.length - 1;
  await store(current, record);
  settled(current, 'dep ' + record.name);
  return { dropped: all.slice(maxReferences) };
}

// Step 2: the finished picture, from the chosen sketch or (direct) from the prompt alone.
async function finish(job) {
  if (job.calm) return ground(job);
  if (job.pair) return finishPair(job);
  const { current, record, redo = null, say, isCancelled } = job;
  const direct = Boolean(job.direct || redo); // both are drawn from words and a diagram, without a sketch
  if (redo) { /* told anew from the same prompt */ } else if (direct ? !record.prompt.trim() : !record.options[record.chosen]) throw new Error(direct ? 'Chưa có prompt.' : 'Chọn một phương án trước.');
  if (!direct) await followSketch(job, record.options[record.chosen]);
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  const { zones, dark } = page;
  let trouble = '';
  if (direct) warm(job);
  const staging = direct && !redo && await stage(job, page).catch(error => {
    if (isCancelled()) throw error;
    trouble = 'Chưa xếp được bố cục trước khi vẽ, tranh vẽ theo prompt gốc. ' + error.message;
  });
  const idea = staging ? stagedIdea(record, page, staging) : redo ? await anotherShot(job, page, redo) : direct ? ownIdea(record, page.allowed) : record.options[record.chosen];
  if (!direct && record.agreed === false) record.agreed = true; // drawn from the rough sketch, so it is agreed to
  let number = record.finals.length + 1;
  while (exists(`${current.folder}/ve/${record.name}-dep${number}.png`)) number++;
  const base = `${current.folder}/ve/${record.name}-dep${number}`;
  const file = `${base}.png`;
  const guide = `${base}-so-do.png`;
  const first = direct ? guide : pictureOf(idea);
  const { prompt, used, dropped } = finalJob({ ...job, direct }, page, idea, first, direct ? '' : guide);
  checkLength(prompt);
  if (used.some(({ path }) => path === guide)) await picture('diagram', { output: guide, pages: [diagramPage(pages.area, zones, idea.wrap, dark, direct ? idea.figures : [])] });
  await drawImage({ prompt, references: used, output: file, label: 'AI đang vẽ bản đẹp…', kept: 'dep ' + record.name }, job);
  say('Đang kiểm hình với chữ…');
  const { columns, figures, note } = await measure(file, zones, job, { fit: true });
  const result = await check({ file, wrap: idea.wrap, zones, found: columns, figures, canMove: false });
  const text = `${base}-chu.png`;
  Object.assign(result, { text });
  await layText(current, record.name, [result]);
  record.finals.push({ ...result, problems: [...result.problems, ...(note ? [note] : [])], text, title: idea.title, wrap: idea.wrap, picture: idea.picture, light: idea.light, shot: idea.shot || '', why: idea.why || '', flowed: Boolean(figures), placed: false });
  record.shown = record.finals.length - 1;
  if (!direct || (!record.options.length && record.finals.length === 1)) record.recheck = false; // else older pictures still wait for their check
  await store(current, record);
  settled(current, 'dep ' + record.name);
  return { dropped, trouble, shot: idea.shot || '', why: idea.why || '' };
}

// The finished picture by the shortest way: from the chosen sketch, else from the prompt, which the AI
// writes first when there is none.
async function complete(job) {
  const { record } = job;
  if (job.calm || job.pair || record.options[record.chosen]) return finish(job);
  if (!record.prompt.trim()) await optimise({ ...job, paints: true });
  return finish({ ...job, direct: true });
}

// Exactly what would be sent now, as a text file to read: the sheet of the four ideas, or the
// finished picture straight from the prompt.
async function fullPrompt({ current, record, looks, presets, mood }) {
  if (!record.ideas && !record.prompt.trim()) throw new Error('Chưa có prompt. Viết vào ô Prompt hình hoặc bấm Tối ưu prompt trước.');
  const page = await read(current, record);
  const guide = 'sơ đồ trang';
  const { prompt, used, dropped } = record.ideas ? sheetJob({ record, looks, presets, mood }, page, record.ideas, guide)
    : finalJob({ record, looks, presets, mood, direct: true }, page, record.staging && record.staging.key === stagingKey({ record, looks, mood }, page) ? stagedIdea(record, page, record.staging) : ownIdea(record, page.allowed), guide);
  await makeFolder(current.folder + '/ve');
  const path = `${current.folder}/ve/${record.name}-prompt.txt`;
  const list = (title, references) => (references.length ? [title, ...references.map((one, index) => `${index + 1}. ${one.character ? one.character + ': ' : ''}${baseName(one.path)}`), ''] : []);
  fs.writeFileSync(url(path), [record.ideas ? 'VẼ 4 Ý TƯỞNG NÀY' : 'VẼ THẲNG BẢN ĐẸP', 'File này chỉ để đọc, sửa ở đây không có tác dụng.', '',
    ...list('ẢNH GỬI KÈM', used), ...list('KHÔNG GỬI ĐƯỢC VÌ ĐỦ ẢNH', dropped), 'PROMPT', prompt].join('\n'), 'utf-8');
  return path;
}

// The page has other text than when the picture was made: measures again, without drawing.
// only: one finished picture instead of all that was drawn.
async function recheck(job, only = null) {
  const { current, record, say } = job;
  say('Đang đo lại chữ trên trang…');
  const { zones } = await pages.measureText(current, record.name);
  const all = only ? [only] : [...record.options, ...record.finals];
  const notes = new Map();
  for (const one of all) {
    const sketch = record.options.includes(one); // not worth a question to Codex
    const file = pictureOf(one);
    const { columns, figures, note = '' } = sketch ? await picture('measure', { input: file, columns: columnsOf(zones), around: around(zones) }) : await measure(file, zones, job);
    if (note) notes.set(one, note);
    const { wraps, problems } = await check({ file, wrap: one.wrap || 'khong', zones, found: columns, figures, canMove: false });
    Object.assign(one, { wraps, problems, flowed: Boolean(figures) });
  }
  if (all.length) await layText(current, record.name, all);
  all.forEach(one => { if (notes.has(one)) one.problems.push(notes.get(one)); });
  const views = [...all.map(one => [one]), ...(record.options.length === 4 && !only ? [record.options] : [])];
  for (const list of views.filter(hasView)) await makeView(list); // these show the old text
  if (!only) record.recheck = false;
  await store(current, record);
}

// "Dịch hình, chạy lại chữ": a sketch that was drawn before is fitted to its text again, without drawing.
async function refit(job, option) {
  const { current, record, say } = job;
  say('Đang tìm chỗ cho chữ quanh nhân vật…');
  const { zones } = await pages.measureText(current, record.name);
  const file = option.whole || option.file.replace(/-ha\.png$/, '.png'); // as the AI drew it
  const { columns, figures } = await picture('measure', { input: file, columns: columnsOf(zones), around: around(zones) });
  const fitted = await check({ file, wrap: option.wrap || 'khong', zones, found: columns, figures, canMove: true, most: mostByHand });
  const laid = { ...fitted, text: option.text };
  await layText(current, record.name, [laid]);
  const kept = (option.notes || []).filter(text => /khi cắt|tờ phác/.test(text)); // about the sheet it was cut from
  for (const name of ['edited', 'whole', 'down']) delete option[name];
  Object.assign(option, laid, { notes: [...kept, ...(fitted.notes || [])] });
  for (const list of [[option], ...(record.options.length === 4 ? [record.options] : [])].filter(hasView)) await makeView(list);
  await store(current, record);
  if (option.placed) await placeSketch(job); // not into a PSD that was worked on
  return option;
}

// A finished picture as it is now: with what was done to it in Photoshop, or as the AI drew it.
const pictureOf = one => one.edited || one.file;

// The picture in the PSD may have been changed in Photoshop, anywhere. Looks at the PSD as it was saved last
// and lets the text of those pages run anew whose surroundings differ. Returns { edited, pages, together }.
async function follow(job, final) {
  const { current, record, say } = job;
  say('Đang đọc PSD đã lưu…');
  const { zones } = await pages.measureText(current, record.name);
  const before = pictureOf(final);
  const base = final.file.replace(/\.png$/, '');
  let number = 1;
  while (exists(`${base}-ps${number}.png`)) number++;
  const output = `${base}-ps${number}.png`;
  const remove = path => fs.unlink(url(path)).catch(() => {});
  let seen;
  try {
    seen = await picture('edited', { psd: pages.psdOf(current, record.name), input: before, output, around: textAreas(zones, final.wraps) });
  } catch (error) {
    if (/Việc xử lý tranh không hợp lệ/.test(error.message)) throw new Error('Connector đang chạy là bản cũ, chưa đọc được PSD đã sửa. Bấm Dừng ở đầu panel rồi mở lại.');
    throw error;
  }
  if (!seen.any && final.flowed) { await remove(output); return { edited: false, pages: [], together: false }; }
  // The old picture is what the next look compares with, so it is given up only when all went well.
  try {
    const changed = final.flowed ? seen.pages : zones.map(({ page }) => page);
    let next = { wraps: final.wraps, problems: final.problems, together: false };
    let { flowed } = final;
    if (changed.length) {
      say('Đang tìm lại nhân vật trong tranh đã sửa…');
      const { columns, figures, note } = await measure(output, zones, job);
      // Without knowing where people stand the words would run through them: better as they were.
      if (note && final.flowed) throw new Error('Chưa tìm được nhân vật trong tranh đã sửa, chữ trên trang giữ như cũ. ' + note.replace(/^.*?theo màu nền\. /, ''));
      flowed = Boolean(figures);
      next = reflow({ zones, figures, found: columns, wrap: final.wrap || 'khong', pages: changed, old: final });
      say('Đang thử chữ theo tranh mới…');
      next = { ...next, text: final.text };
      await layText(current, record.name, [next]);
      next.problems = [...new Set([...next.problems, ...(note ? [note] : [])])];
    }
    const old = final.edited;
    Object.assign(final, { wraps: next.wraps, problems: next.problems, flowed, edited: output });
    await store(current, record);
    if (old) await remove(old);
    if (hasView([final])) await makeView([final]);
    return { edited: seen.any, pages: changed, together: next.together };
  } catch (error) {
    if (final.edited !== output) await remove(output);
    throw error;
  }
}

// Step 3: a new layer in the PSD, and the text around the figure in the chapter itself. A picture
// that is in the PSD already stays as it is there; the text follows what was done to it in Photoshop.
async function place(job) {
  const { current, record, say } = job;
  const final = record.finals[record.shown];
  if (!final) throw new Error('Chưa có bản đẹp để đặt vào trang.');
  let followed = null;
  if (final.placed) followed = await follow(job, final);
  else {
    // A new layer covers what was changed in Photoshop, so the pictures are again as the AI drew them.
    for (const one of record.finals) if (one.edited) { delete one.edited; one.flowed = false; }
    if (!final.flowed) await recheck(job, final); // also one drawn before the text could flow around people
  }
  let enlarged = 0;
  if (!final.placed) {
    await pages.free();
    say('Đang thêm layer vào PSD…');
    ({ enlarged } = await picture('place', { input: final.file, psd: pages.psdOf(current, record.name), name: `AI vẽ - ${final.title}` }));
  }
  say('Đang cập nhật trang trong InDesign…');
  const { problems, saved } = await pages.applyPicture(current, record.name, final.wraps, { aside: job.aside });
  everyPicture(record).forEach(one => { one.placed = one === final; });
  await store(current, record);
  return { problems: [...new Set([...final.problems, ...problems])], flows: final.wraps.length > 0, saved, enlarged, followed };
}

// ---- A whole chapter at once ----

// "Đạo diễn cả chương": every spread gets its distance, camera, light and feeling, seen as one sequence.
// list: [{ record, passage, description, weight, dark, room }]. What the user changed by hand stays.
async function direct({ current, list, mood = '', brain, model, effort, isCancelled }) {
  const { arc = '', spreads } = await connector.send({ type: 'chapter-direct', brain, model, effort, mood, spreads: list.map(({ record, passage, description, weight = '', dark, room, card = '', link = '' }) => ({
    id: record.name, passage, description, weight, dark, room, card, link, prompt: record.prompt.slice(0, 1200), characters: record.people.map(({ character }) => character),
    fixed: record.direction && record.direction.own ? direction.words(record.direction) : '',
  })) }, { isCancelled });
  let count = 0;
  for (const { id, ...given } of spreads) {
    const one = list.find(({ record }) => record.name === id);
    if (!one || (one.record.direction && one.record.direction.own)) continue;
    one.record.direction = given;
    await store(current, one.record);
    count++;
  }
  return { count, arc, missing: list.filter(({ record }) => !record.direction).length };
}

// Drawn anew because the story found no room: the AI is told, or it would make the same picture again.
const isRefused = ({ options }) => options.length === 1 && !options[0].cuts && isCramped(options[0]);
const smaller = 'Bản phác trước bị loại vì nhân vật quá to, đứng vào phần dành cho chữ. Giữ nguyên khoảnh khắc và cỡ cảnh, nhưng nhân vật hẹp và thấp hơn hẳn, nằm gọn trong chỗ dành cho nhân vật; phần còn lại của trang để trống cho chữ.';

// The storyboard: rough sketches of up to four different spreads in one drawing, each with its real text.
// They wait for the user to agree, and the finished picture is drawn from them. jobs: one per spread.
async function rough(jobs) {
  const [first] = jobs;
  const { current, isCancelled } = first;
  const { folder } = current;
  warm(first);
  const ready = await Promise.all(jobs.map(async one => {
    const refused = isRefused(one.record);
    const job = { ...one, refused, wish: [(one.record.sketchWish || '').trim(), refused ? smaller : ''].filter(Boolean).join('\n') };
    const { record, say } = job;
    say('Đang đọc chữ trên trang…');
    const page = await read(current, record);
    if (!record.prompt.trim()) await optimise(job);
    try {
      const idea = stagedIdea(record, page, await stage(job, page));
      return { job, page, idea };
    } catch (error) {
      if (isCancelled() || error.stop) throw error;
      return { job, page, idea: ownIdea({ ...record, prompt: wished(job) }, page.allowed) }; // better a sketch from the plain prompt than none
    }
  }));
  const alone = jobs.length === 1; // one spread gets the whole sheet, so nothing has to be cut out
  let number = 1;
  while (exists(`${folder}/ve/${first.record.name}-phac${number}-to.png`) || jobs.some(({ record }) => exists(`${folder}/ve/${record.name}-phac${number}.png`))) number++;
  const baseOf = ({ record }) => `${folder}/ve/${record.name}-phac${number}`;
  const sheet = baseOf(first) + (alone ? '.png' : '-to.png');
  const guide = `${baseOf(first)}-so-do.png`;
  // One portrait is enough for somebody who is on several pages; most often seen first.
  const everybody = ready.flatMap(({ job, idea }) => castOf(job).filter(({ character }) => idea.characters.includes(character)));
  const times = one => everybody.filter(({ character }) => character === one.character).length;
  const people = everybody.filter((one, index) => everybody.findIndex(({ character }) => character === one.character) === index).sort((one, two) => times(two) - times(one));
  const { used, described } = pickReferences({ path: guide, role: 'composition' }, people, alone ? first.record.own : []);
  const panels = ready.map(({ job, page, idea }) => ({ zones: page.zones, dark: page.dark, idea, refused: job.refused }));
  const prompt = chapterSheetPrompt({ area: pages.area, panels, mood: first.mood, style: styleOf(first.record, first.presets), bindings: bindingsOf(used, described) });
  checkLength(prompt);
  const blank = { background: [150, 150, 150], shapes: [] };
  await picture('diagram', { output: guide, pages: (alone ? [0] : [0, 1, 2, 3]).map(index => (panels[index] ? diagramPage(pages.area, panels[index].zones, panels[index].idea.wrap, panels[index].dark, panels[index].idea.figures) : blank)) });
  const tell = text => jobs.forEach(({ say }) => say(text));
  const kept = 'phac ' + jobs.map(({ record }) => record.name).join(' ');
  await drawImage({ prompt, references: used, output: sheet, label: 'AI đang phác thô…', kept }, { ...first, say: tell });
  tell('Đang đặt chữ lên hình phác…');
  const { panels: cut } = alone ? { panels: [await picture('measure', { input: sheet, columns: columnsOf(panels[0].zones), around: around(panels[0].zones), fit: true })] } : await picture('cut', { input: sheet, outputs: [0, 1, 2, 3].map(index => (jobs[index] ? baseOf(jobs[index]) + '.png' : null)),
    each: [0, 1, 2, 3].map(index => ({ columns: columnsOf(panels[index] ? panels[index].zones : []), around: panels[index] ? around(panels[index].zones) : [] })) });
  for (const [index, { job, page, idea }] of ready.entries()) {
    const { record } = job;
    const { zones } = page;
    const text = `${baseOf(job)}-chu.png`;
    const option = { ...idea, title: 'Phác thô', why: idea.shot || '', ...await check({ file: baseOf(job) + '.png', wrap: idea.wrap, zones, found: cut[index].columns, figures: cut[index].figures, canMove: true }), text };
    await layText(current, record.name, [option]);
    option.notes = [...cutNotes(cut[index]), ...(option.notes || [])];
    Object.assign(record, { scene: '', options: [option], chosen: 0, finalWish: '', agreed: false, recheck: record.finals.length ? record.recheck : false, ideas: null });
    await store(current, record);
  }
  settled(current, kept);
}

// The sketch that stands for a spread now: the rough one, or the chosen one of four.
const sketchOf = record => record.options[record.chosen] || null;

// Puts that sketch into the page, only to look at the chapter as a whole. A finished picture, and a PSD that
// was worked on in Photoshop, are never covered. Returns why not, or ''.
// over: the user asked for this very page. Then it also goes on top of a PSD that was worked on; so does a new
// sketch where an older one is the top layer. Every layer that Photoshop has saved stays below it.
async function placeSketch({ current, record, say, aside, over = false }) {
  const sketch = sketchOf(record);
  if (!sketch) return 'chưa chọn nháp';
  if (record.finals.some(({ placed }) => placed)) return 'đã có bản đẹp trong trang';
  await pages.free();
  const psd = pages.psdOf(current, record.name);
  const bytes = new Uint8Array(fs.readFileSync(url(psd)));
  if (!isUntouched(bytes) && !over && (sketch.placed || !isSketch(bytes))) return 'PSD có phần bạn đã sửa trong Photoshop nên chưa đặt đè. Muốn đặt thì mở trang này, bấm “Đặt phác vào PSD”: phác thành layer trên cùng, các layer cũ vẫn còn';
  if (/-ha\.png$/.test(sketch.file) && !sketch.whole) { // moved by an older version, which did not say how far
    delete sketch.placed;
    await refit({ current, record, say }, sketch);
  }
  say('Đang đặt phác vào PSD…');
  delete sketch.edited;
  await picture('place', { input: sketch.whole || sketch.file, down: sketch.down || 0, psd, name: sketchLayer });
  say('Đang cập nhật trang trong InDesign…');
  await pages.applyPicture(current, record.name, sketch.wraps, { aside });
  everyPicture(record).forEach(one => { one.placed = one === sketch; });
  await store(current, record);
  return '';
}

// A sketch that was moved or changed in the PSD by hand: the text runs around it as it is now, and the finished
// picture is drawn from it. False when nobody has saved the PSD in Photoshop.
async function followSketch(job, option) {
  const { current, record } = job;
  await pages.free();
  if (option.cuts || !option.placed || isUntouched(new Uint8Array(fs.readFileSync(url(pages.psdOf(current, record.name)))))) return false;
  const { edited } = await follow(job, option);
  if (edited) option.notes = [];
  await pages.applyPicture(current, record.name, option.wraps, { aside: job.aside });
  await store(current, record);
  return true;
}

// What is known to be wrong with a finished picture: found by measuring, and by the AI that looked at it.
// seen: whether the AI has looked at the picture as it is now.
function faultsOf(final) {
  const seen = Boolean(final.check && final.check.file === baseName(pictureOf(final)));
  return { seen, holy: seen && final.check.holy, issues: [...final.problems.map(text => ({ text })), ...(seen ? final.check.issues : [])] };
}

// "Kiểm lỗi": the AI looks at the finished picture next to the portraits. Says what is wrong and where; it
// draws nothing.
async function inspect(job, final = job.record.finals[job.record.shown]) {
  const { current, record, say, brain, model, effort, isCancelled } = job;
  if (!final) throw new Error('Chưa có bản đẹp để kiểm.');
  say('Đang đọc chữ trên trang…');
  const page = await read(current, record);
  const named = job.pair ? [] : namedIn(final.picture || record.prompt, record.people);
  const cast = job.pair ? { ...job, record: { ...record, people: pairSides.flatMap(side => record.parts[side].people).filter((one, index, all) => all.findIndex(({ character }) => character === one.character) === index) } } : job;
  const people = orderPeople(castOf(cast).filter(({ character }) => !named.length || named.includes(character)));
  const shown = people.filter(one => one.path && isMain(one) && exists(one.path)).slice(0, maxReferences);
  const { files, names } = attach(shown);
  const input = pictureOf(final);
  say('AI đang soát tranh…');
  const { issues, holy } = await connector.send({ type: 'picture-check', input, area: pages.area, references: names, brain, model, effort,
    people: people.map(one => ({ name: one.character, look: one.look, reference: shown.indexOf(one) + 1 })), picture: [final.picture || record.prompt, final.light].filter(Boolean).join('\n').slice(0, 3000), passage: page.passage.slice(0, 6000) },
  { files, isCancelled, timeoutMs: 6 * 60_000 });
  final.check = { file: baseName(input), issues, holy };
  await store(current, record);
  return faultsOf(final);
}

// "Sửa trong Photoshop": the request for the other panel, which selects the area and fills in the words.
// Returns the PSD to open. issue: null when the user selects for themself.
async function repair(job, issue = null) {
  const { current, record, say } = job;
  const fresh = !record.finals[record.shown].placed;
  if (fresh) await place(job);
  const final = record.finals[record.shown];
  say('Đang chuẩn bị chỗ cần sửa…');
  const { zones } = await pages.measureText(current, record.name);
  const areas = textAreas(zones, final.wraps).map((box, index) => ({ ...box, page: zones[index].page, ink: zones[index].ink }));
  const psd = pages.psdOf(current, record.name);
  const now = Date.now();
  const request = repairs.requestOf({ name: record.name, psd, issue, zones: areas, area: pages.area, at: now, id: `${now}-${Math.random().toString(36).slice(2)}` });
  fs.writeFileSync(url(connector.defaultRoot() + '/sua-anh.json'), JSON.stringify(request, null, 1), 'utf-8');
  return { psd, fresh, selected: Boolean(request.region) };
}

// The picture the user agreed to print, or undefined. One per spread.
const approvedOf = record => record.finals.find(({ approved }) => approved);
function approve(record, final) {
  const on = !final.approved;
  for (const one of record.finals) delete one.approved;
  if (on) final.approved = true;
  return on;
}

// ---- A large view for the image viewer of the computer ----

// One picture with its text, or the sheet of all sketches.
const viewOf = list => list[0].text.replace(list.length === 1 ? /-chu\.png$/ : /-1-chu\.png$/, '-xem.png');
const hasView = list => exists(viewOf(list));

async function makeView(list) {
  try {
    await picture('view', { pages: list.map(one => ({ file: pictureOf(one), text: one.text })), output: viewOf(list) });
  } catch (error) {
    if (/Việc xử lý tranh không hợp lệ/.test(error.message)) throw new Error('Connector đang chạy là bản cũ, chưa ghép được ảnh xem lớn. Bấm Dừng ở đầu panel rồi mở lại.');
    throw error;
  }
}

// The same, as small as the head of a spread shows it. list: the files. Returns those that could not be made.
const smallOf = file => file.replace(/\.png$/, '-nho.png');
const hasSmall = file => exists(smallOf(file));
async function makeSmall(files) {
  const { failed } = await picture('small', { pages: files.map(file => ({ input: file, output: smallOf(file) })) });
  return failed.map(index => files[index]);
}

const countReferences = (record, diagram = 1) => diagram + record.people.filter(one => one.path && isMain(one)).length + record.own.length;

// Was this PSD saved by Photoshop? Then it may be open there, too.
const isWorkedOn = (current, name) => { const path = pages.psdOf(current, name); return exists(path) && !isUntouched(new Uint8Array(fs.readFileSync(url(path)))); };

module.exports = { isCramped, isRefused, isWorkedOn, smallOf, hasSmall, makeSmall, roughPair, sketchedScene, followJoined, takeShape, everyPicture, pairSides, newPart, finishPair, joinPair, pageHeight: pages.area.height, direct, rough, sketchOf, placeSketch, inspect, faultsOf, repair, approve, approvedOf, pictureOf, readLooks, storeLooks, longestLook, readMood, storeMood, longestMood, isMain, sideName, orderPeople, readSettings, profilesIn, profilePath, fillPerson, chapter: pages.chapter, show: pages.show, visit: pages.visit, asideNotes: pages.asideNotes, settle: pages.settle, gatherLinks: pages.gatherLinks, scriptOf: pages.scriptOf, load, store, carry, gatherReferences, optimise, think, showStaging, propose, finish, complete, fullPrompt, namedIn, recheck, refit, relaid, doubtAbout, followSketch, place, viewOf, hasView, makeView, countReferences, maxReferences };
