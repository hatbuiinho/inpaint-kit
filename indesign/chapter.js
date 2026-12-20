// A chapter as a folder that can be handed to somebody else: T53_C9.indd, "hinh" (PSDs), "ve" (what the
// AI drew), "kich-ban" (both scripts), "tham-chieu" (references, added by packing) and ke-hoach.json.
// A plan alone is the same JSON as a single file, made before or after the pages are built.
// Paths inside the folder are kept relative, so the folder works wherever it is copied to.
// A chapter that is not laid out yet has such a folder too, with only the scripts and a plan marked "unbuilt".
const fs = require('fs');
const os = require('os');
const { pairScripts } = require('./script-text.js');
const { englishPath } = require('./translate.js');
const { layouts, leadSide } = require('./plan.js');

const planName = 'ke-hoach.json';
const version = 2; // the first version had no scripts, no names of pictures in the spreads, full paths
const url = path => 'file:' + path;
const clean = path => String(path).replace(/\\/g, '/').replace(/\/+$/, '');
const baseName = path => clean(path).split('/').pop();
const parentOf = path => clean(path).split('/').slice(0, -1).join('/');
const isAbsolute = path => /^(\/|[a-z]:\/)/i.test(clean(path));

function exists(path) {
  try { fs.lstatSync(url(path)); return true; } catch { return false; }
}
function readText(path) {
  try { return fs.readFileSync(url(path), 'utf-8'); } catch { return null; }
}
async function makeFolder(path) {
  if (exists(path)) return;
  try {
    await fs.mkdir(url(path));
  } catch (error) {
    if (!exists(path)) throw error; // else another spread made it at the same moment
  }
}
const copyFile = (from, to) => fs.writeFileSync(url(to), new Uint8Array(fs.readFileSync(url(from))));

// macOS writes "ệ" in two ways, hence the normalising.
function toRelative(folder, path) {
  const [root, full] = [clean(folder).normalize('NFC') + '/', clean(path).normalize('NFC')];
  return full.startsWith(root) ? full.slice(root.length) : clean(path);
}

// A full path into another copy of the folder means the file in this one.
function toFull(folder, path) {
  if (!path) return '';
  if (!isAbsolute(path)) return `${folder}/${path}`;
  const own = /\/((?:ve|hinh|tham-chieu)\/[^/]+)$/.exec(clean(path));
  return own && exists(`${folder}/${own[1]}`) ? `${folder}/${own[1]}` : clean(path);
}

function userName() {
  try { if (os.userInfo) return os.userInfo().username; } catch { /* not in UXP */ }
  return baseName(os.homedir());
}

function hash(text) {
  let value = 5381;
  for (let i = 0; i < text.length; i++) value = (value * 33 + text.charCodeAt(i)) >>> 0;
  return text.length + '-' + value;
}

// What a built spread looked like. When it differs, the pages in InDesign are behind the plan.
function signature(spread, pairs) {
  const text = spread.from ? pairs.slice(spread.from - 1, spread.to).map(({ vi, en }) => [vi.dialogue, vi.text, en.dialogue, en.text].join('|')).join('\n') : '';
  return [spread.layout, spread.dark === true ? 'ca-hai' : spread.dark || 'khong', hash(text), ...(layouts[spread.layout].leads ? [leadSide(spread)] : [])].join(' ');
}

// Paragraphs with other words than before; null when they can no longer be told apart by number.
function changedParagraphs(before, after) {
  if (before.length !== after.length) return null;
  return after.flatMap((pair, index) => (['vi', 'en'].some(language => pair[language].text !== before[index][language].text || pair[language].dialogue !== before[index][language].dialogue) ? [index + 1] : []));
}

// ---- Writing ----

const planPath = folder => `${folder}/${planName}`;
const savedAt = folder => { try { return JSON.parse(readText(planPath(folder))).savedAt || ''; } catch { return ''; } };

// content: { code, values, key, verdict, script: { vi, en, viName, enName }, title, spreads, links, pictures }
function stamp(content) {
  return { format: 'ttpq-chuong', version, ...content, savedBy: userName(), savedAt: new Date().toISOString() };
}

// The plan of a chapter folder. known: the savedAt this panel has seen; another one means that
// somebody else has worked on the folder since, and nothing is written.
function writeChapter(folder, content, known) {
  const there = savedAt(folder);
  if (known !== undefined && there !== known) {
    const { savedBy } = JSON.parse(readText(planPath(folder)) || '{}');
    throw new Error(`${savedBy || 'Người khác'} vừa lưu chương này ở nơi khác. Thay đổi của bạn chưa ghi vào thư mục chương. Hãy Xuất kế hoạch để giữ bản của bạn, rồi mở lại chương.`);
  }
  let old = {};
  try { old = JSON.parse(readText(planPath(folder))) || {}; } catch { /* new */ }
  const plan = stamp({ book: old.book, startPage: old.startPage, pictures: old.pictures, ...content });
  // Looking at a chapter is not working on it: only the place where it was left is new then.
  const words = ({ savedBy, savedAt: time, work, ...rest }) => JSON.stringify(rest);
  if (old.savedAt && words(old) === words(plan)) Object.assign(plan, { savedAt: old.savedAt, savedBy: old.savedBy });
  fs.writeFileSync(url(planPath(folder)), JSON.stringify(plan, null, 2), 'utf-8');
  return plan.savedAt;
}

async function writeScripts(folder, { vi, en, viName, enName }) {
  await makeFolder(folder + '/kich-ban');
  const paths = { vi: `${folder}/kich-ban/${viName}`, en: `${folder}/kich-ban/${enName}` };
  fs.writeFileSync(url(paths.vi), vi, 'utf-8');
  if (en) fs.writeFileSync(url(paths.en), en, 'utf-8');
  return en ? paths : { ...paths, en: '' };
}

// The next free folder for a chapter: T54_C6_ban-nhap-2.
function draftPath(parent, code) {
  for (let number = 1; number < 1000; number++) {
    const path = `${parent}/${code}_ban-nhap-${number}`;
    if (!exists(path)) return path;
  }
  throw new Error('Thư mục có quá nhiều bản nháp.');
}
async function newDraft(parent, code) {
  const path = draftPath(parent, code);
  await fs.mkdir(url(path));
  return path;
}

// ---- The chapters at work ----

// What a folder holds, without opening it; null when it is no chapter.
function summary(folder) {
  let plan;
  try { plan = JSON.parse(readText(planPath(folder))); } catch { return null; }
  if (!plan || !plan.code || !Array.isArray(plan.spreads)) return null;
  const names = plan.spreads.map(spread => spread && spread.picture).filter(Boolean);
  const pictures = names.length ? names : (Array.isArray(plan.pictures) ? plan.pictures : []).map(one => one.name).filter(Boolean);
  let [done, rough] = [0, 0];
  for (const name of plan.unbuilt ? [] : pictures) {
    let record;
    try { record = JSON.parse(readText(`${folder}/ve/${name}.json`)) || {}; } catch { continue; } // nothing drawn yet
    if ((record.finals || []).some(one => one.placed)) done++;
    else if ((record.options || []).length || (record.finals || []).length) rough++;
  }
  return {
    folder, code: plan.code, title: (plan.title && plan.title.vi) || '', savedAt: plan.savedAt || '', savedBy: plan.savedBy || '',
    unbuilt: Boolean(plan.unbuilt), spreads: plan.spreads.length, pictures: pictures.length, done, rough,
  };
}

// places: folders that hold chapter folders. The last one worked on first; every other draft of the
// same chapter goes into its "older". here: the folder open now, which is never among the older ones.
async function findWork(places, here = '') {
  const found = new Map();
  for (const place of places) {
    let names = [];
    try { names = await fs.readdir(url(place)); } catch { continue; } // a disk that is not there now
    for (const name of names) {
      const folder = `${clean(place)}/${name}`;
      if (/^[.~]/.test(name) || !exists(planPath(folder))) continue;
      const one = summary(folder);
      if (one) found.set(folder.normalize('NFC'), one);
    }
  }
  const open = found.get(clean(here).normalize('NFC'));
  const list = [];
  for (const one of [...found.values()].sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : b.folder.localeCompare(a.folder, 'vi', { numeric: true })))) {
    const same = list.find(({ code }) => code === one.code);
    if (!same) list.push({ ...(open && open.code === one.code ? open : one), older: open && open !== one && open.code === one.code ? [one] : [] });
    else if (one !== open) same.older.push(one);
  }
  return list;
}

// A plan to send on its own: no pictures, no names of files of this computer.
function exportPlan({ work, ...content }) {
  const spreads = content.spreads.map(({ picture, pictureBefore, built, at, ...spread }) => spread);
  return JSON.stringify(stamp({ ...content, spreads, pictures: undefined }), null, 2);
}

// ---- Reading ----

// path: the folder of a chapter, or a plan file. textOf(folder, plan) gives the scripts of a chapter
// of the first version, whose plan does not hold them.
async function read(path, textOf) {
  let file = clean(path);
  if (!/\.json$/i.test(file)) {
    if (!exists(planPath(file))) throw new Error(`Không thấy ${planName} trong “${baseName(file)}”. Hãy chọn đúng thư mục chương, nơi có file .indd.`);
    file = planPath(file);
  }
  let plan;
  try { plan = JSON.parse(readText(file)); } catch { plan = null; }
  if (!plan || !Array.isArray(plan.spreads) || (!plan.spreads.length && !plan.unbuilt) || !plan.spreads.every(spread => spread && Object.keys(layouts).includes(spread.layout))) {
    throw new Error(`“${baseName(file)}” không phải kế hoạch trang của panel này, hoặc được tạo bởi bản mới hơn.`);
  }
  if (plan.version > version) throw new Error('Kế hoạch này được tạo bởi bản plugin mới hơn. Hãy cập nhật plugin rồi mở lại.');
  const place = parentOf(file);
  const folder = baseName(file) === planName && (plan.unbuilt || exists(place + '/hinh')) ? place : '';
  const unbuilt = Boolean(folder && plan.unbuilt);

  let { script } = plan;
  const names = script || { viName: `${plan.code}.vi.txt`, enName: `${plan.code}.en.txt` };
  // Only a plain file name: the plan may come from somebody else.
  const viName = /^[^/\\:]+\.txt$/i.test(names.viName || '') ? names.viName : `${plan.code}.vi.txt`;
  const enName = /^[^/\\:]+\.txt$/i.test(names.enName || '') && names.enName !== viName ? names.enName : baseName(englishPath(viName));
  if (!script && !folder) throw new Error('Kế hoạch này không kèm lời truyện. Hãy mở cả thư mục chương.');
  if (!script) script = await textOf(folder, plan);
  script = { vi: script.vi, en: script.en, viName, enName };

  let paths;
  if (folder) {
    paths = { vi: `${folder}/kich-ban/${viName}`, en: script.en ? `${folder}/kich-ban/${enName}` : '' };
    if (!exists(paths.vi) || (paths.en && !exists(paths.en))) paths = await writeScripts(folder, script);
  } else {
    // Next to the plan; a script that is there already and says something else stays untouched.
    for (let number = 1; !paths; number++) {
      const stem = viName.replace(/([._-]vi)?\.txt$/i, '') + (number > 1 ? `-${number}` : '');
      const next = number > 1 ? { vi: `${place}/${stem}.vi.txt`, en: `${place}/${stem}.en.txt` } : { vi: `${place}/${viName}`, en: `${place}/${enName}` };
      const free = language => !exists(next[language]) || readText(next[language]) === script[language];
      if (free('vi') && free('en')) paths = next;
    }
    fs.writeFileSync(url(paths.vi), script.vi, 'utf-8');
    fs.writeFileSync(url(paths.en), script.en, 'utf-8');
  }

  const pairs = plan.spreads.length ? pairScripts(script.vi, script.en).pairs : [];
  if (!(plan.version >= 2)) plan.spreads.forEach((spread, index) => { spread.at = index + 1; });
  if (!(plan.version >= 2) && folder) { // pictures were numbered in the order of the spreads
    let number = 0;
    for (const spread of plan.spreads) {
      spread.built = signature(spread, pairs);
      if (!layouts[spread.layout].picture) continue;
      const picture = (plan.pictures || [])[number++];
      if (picture) spread.picture = picture.name;
    }
  }
  if (!folder || unbuilt) plan.spreads.forEach(spread => { delete spread.picture; delete spread.pictureBefore; delete spread.built; delete spread.at; });
  return { plan, folder, unbuilt, paths, text: script.vi + '\u0000' + script.en, pairs };
}

module.exports = { planName, exists, readText, makeFolder, copyFile, clean, baseName, parentOf, toRelative, toFull, signature, changedParagraphs, writeChapter, writeScripts, exportPlan, read, savedAt, draftPath, newDraft, summary, findWork };
