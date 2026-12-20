// The InDesign side of "Vẽ bằng AI": finds the file of a chapter, reads a spread of it, shows its text over a
// sketch, and lets the text run around a figure. Trying things out happens in a copy of the file.
const fs = require('fs');
const { storage } = require('uxp');
const engine = require('./engine.js');
const { book } = require('./book.js');
const { exists, makeFolder, copyFile, clean, baseName, parentOf } = require('./chapter.js');
const { inks, wrapShape, readable, overPicture } = require('./draw-plan.js');
const { turns } = require('./draw-batch.js');
const { whenFree } = require('./patience.js');

const { page } = book;
const url = path => 'file:' + path;
const area = { width: 2 * page.width, height: page.height, bleed: page.bleed };
const wrapName = 'Đường chữ ôm hình';
const ovalName = 'Vùng nhân vật - sửa theo hình thật'; // from the build, before there was a picture
const previewDpi = 110;

const movedMark = 'ttpq-khung:'; // label of a story frame that was moved, with where it stood before

const each = collection => Array.from({ length: collection.length }, (_, index) => collection.item(index));

// macOS has two names for its temporary folders, with and without /private.
const plain = path => clean(path).normalize('NFC').toLowerCase().replace(/^\/private\//, '/');
const isOf = (folder, path) => plain(parentOf(path)) === plain(folder);

// The InDesign file of a chapter folder, opened when it is not. Returns { doc, folder }.
const chapter = place => whenFree(() => findChapter(place));
async function findChapter({ folder, code }) {
  const { indesign, app } = engine.host.module();
  const open = (await engine.openDocuments()).find(({ path }) => path && isOf(folder, path));
  if (open) return { doc: open.doc, folder };
  const files = (await fs.readdir(url(folder))).filter(name => /\.indd$/i.test(name) && !name.startsWith('.') && !/-tam\.indd$/.test(name));
  const name = files.find(one => one === `${code}.indd`) || (files.length === 1 ? files[0] : '');
  if (!name) throw new Error(`Không thấy ${code}.indd trong thư mục chương “${baseName(folder)}”.`);
  const interaction = app.scriptPreferences.userInteractionLevel;
  app.scriptPreferences.userInteractionLevel = indesign.UserInteractionLevels.NEVER_INTERACT;
  try {
    return { doc: engine.fixed(await app.open(`${folder}/${name}`)), folder };
  } finally {
    app.scriptPreferences.userInteractionLevel = interaction;
  }
}

const relink = async (link, path) => link.relink(await storage.localFileSystem.getEntryWithUrl(url(path)));

// After a move or a copy, InDesign may still look at the pictures of the old place: they are linked
// to the ones in this folder. Says what is missing on this computer.
async function settle({ doc, folder }) {
  const { indesign } = engine.host.module();
  const own = doc.modified;
  let moved = 0;
  const missing = [];
  for (const link of each(doc.links)) {
    const path = clean(link.filePath);
    const here = `${folder}/hinh/${baseName(path)}`;
    if (!isOf(folder + '/hinh', path) && exists(here)) { await relink(link, here); moved++; }
    else if (String(link.status) === String(indesign.LinkStatus.LINK_MISSING)) missing.push(link.name);
  }
  const fonts = each(doc.fonts).filter(font => String(font.status) !== String(indesign.FontStatus.INSTALLED)).map(font => String(font.name).replace('\t', ' '));
  if (moved && !own) await doc.save();
  return { moved, missing, fonts };
}

// Pictures linked from elsewhere on this computer are copied into the folder.
async function gatherLinks({ doc, folder }) {
  const { indesign } = engine.host.module();
  const own = doc.modified;
  const missing = [];
  let copied = 0;
  for (const link of each(doc.links)) {
    const path = clean(link.filePath);
    if (isOf(folder + '/hinh', path)) { if (String(link.status) === String(indesign.LinkStatus.LINK_MISSING)) missing.push(link.name); continue; }
    if (!exists(path)) { missing.push(link.name); continue; }
    let target = `${folder}/hinh/${baseName(path)}`;
    for (let number = 2; exists(target); number++) target = `${folder}/hinh/${baseName(path).replace(/(\.\w+)$/, `-${number}$1`)}`;
    copyFile(path, target);
    await relink(link, target);
    copied++;
  }
  if (copied && !own) await doc.save();
  return { copied, missing, unsaved: doc.modified };
}

// The story as it stands in the document, for chapters whose plan does not hold it.
function scriptOf({ doc }, { code, title, spreads }) {
  const result = {};
  for (const language of ['vi', 'en']) {
    const lines = [title[language]];
    spreads.forEach((spread, index) => {
      if (!spread.from) return;
      const frame = doc.textFrames.itemByName(`${code}_${index + 1}_${language}`);
      if (!frame.isValid) throw new Error(`Không thấy khung chữ ${code}_${index + 1}_${language} trong ${doc.name}, nên không đọc lại được lời truyện.`);
      for (const paragraph of each(frame.parentStory.paragraphs)) {
        const text = String(paragraph.contents).replace(/[\r\n]/g, ' ').trim();
        if (text) lines.push((/thoại/.test(paragraph.appliedParagraphStyle.name) ? '- ' : '') + text);
      }
    });
    result[language] = lines.join('\n') + '\n';
  }
  return result;
}

// Shows a built spread in the InDesign window. Found by its frames, which keep their names when pages
// are moved; at: its number when the pages were built.
function show({ doc }, { code, picture, at }) {
  const { indesign, app } = engine.host.module();
  const names = [picture && doc.rectangles.itemByName(picture), doc.textFrames.itemByName(`${code}_${at}_vi`), doc.textFrames.itemByName(`${code}_${at}_en`)];
  const frame = names.find(one => one && one.isValid && one.parentPage);
  const page = frame ? frame.parentPage : doc.pages.item((at - 1) * 2);
  if (!page.isValid) throw new Error('Không thấy trang này trong file InDesign.');
  app.activeDocument = doc;
  const view = app.activeWindow;
  view.activePage = page;
  view.zoom(indesign.ZoomOptions.FIT_SPREAD);
  return each(page.parent.pages).map(one => one.name).join('–');
}

function spreadOf(doc, name) {
  const frame = doc.rectangles.itemByName(name);
  if (!frame.isValid || !frame.parentPage) throw new Error(`Không thấy khung hình ${name} trong file đang mở.`);
  const spread = frame.parentPage.parent;
  if (spread.pages.length !== 2) throw new Error(`${name} không nằm trên một trang đôi.`);
  return { frame, left: spread.pages.item(0), right: spread.pages.item(1) };
}

const isStory = frame => /_(vi|en)$/.test(frame.name);
const onText = frame => frame.itemLayer.name === 'CHU';

function bottomOf(frame) {
  return frame.lines.length ? frame.lines.item(frame.lines.length - 1).baseline + 5 : frame.geometricBounds[0];
}

// Where the text stands, in points of the spread, its ink, and what it says.
function readText({ left, right }) {
  const zones = [];
  let passage = '';
  let dark = false;
  for (const [target, side, language] of [[left, 'trai', 'vi'], [right, 'phai', 'en']]) {
    const frames = each(target.textFrames).filter(onText);
    const story = frames.find(isStory);
    if (!story || !story.lines.length) continue;
    const boxes = frames.map(frame => frame.geometricBounds);
    const offset = side === 'phai' ? page.width : 0;
    const night = /nền tối/.test(story.parentStory.paragraphs.item(0).appliedParagraphStyle.name);
    if (language === 'vi') passage = String(story.contents).replace(/\r/g, '\n');
    dark = dark || night;
    zones.push({
      page: side, left: Math.min(...boxes.map(box => box[1])) + offset, right: Math.max(...boxes.map(box => box[3])) + offset,
      top: Math.min(...boxes.map(box => box[0])), bottom: Math.max(...frames.map(bottomOf)), single: frames.length === 1, ink: inks[night ? 'dark' : 'light'][language],
    });
  }
  return { zones, passage, dark };
}

// What the story told on the two spreads before, so that the AI knows what has just happened.
function textBefore(doc, { left }) {
  const texts = [];
  for (let index = left.documentOffset - 2; index >= 0 && texts.length < 2; index -= 2) {
    const story = each(doc.pages.item(index).textFrames).filter(onText).find(isStory);
    if (story) texts.unshift(String(story.contents).replace(/\r/g, '\n'));
  }
  return texts.join('\n').slice(-2500);
}

// What comes on the next page with text, so that a picture can hold its breath for it.
function textAfter(doc, { left }) {
  for (let index = left.documentOffset + 2; index < doc.pages.length; index += 2) {
    const story = each(doc.pages.item(index).textFrames).filter(onText).find(isStory);
    if (story) return String(story.contents).replace(/\r/g, '\n').slice(0, 1200);
  }
  return '';
}

function clearWraps({ left, right }) {
  for (const target of [left, right]) {
    for (const frame of each(target.textFrames)) {
      if (!String(frame.label || '').startsWith(movedMark)) continue;
      frame.geometricBounds = JSON.parse(frame.label.slice(movedMark.length));
      frame.label = '';
    }
    // From the last to the first: InDesign finds an item by its place in the list, so those after a removed one
    // would be somebody else, or nobody ("Object is invalid").
    for (const item of [target.polygons, target.ovals].flatMap(list => each(list).reverse())) {
      if (item.name === wrapName || item.name === ovalName) item.remove();
    }
  }
}

// wraps: from fitText. Coordinates of a page start at its own corner.
function addWraps(doc, { left, right }, wraps) {
  const { indesign } = engine.host.module();
  for (const { page: side, zone, edge, frame: moved } of wraps) {
    const target = side === 'trai' ? left : right;
    const offset = side === 'phai' ? page.width : 0;
    if (!edge) { // only a little more room for the story
      const frame = each(target.textFrames).filter(onText).find(isStory);
      const box = [...frame.geometricBounds];
      frame.label = movedMark + JSON.stringify(box);
      frame.geometricBounds = [moved.top, moved.left - offset, box[2], moved.right - offset];
      continue;
    }
    const points = wrapShape(edge, zone, page.height - 20).map(([x, y]) => [x - offset, y]);
    const shape = target.polygons.add(doc.layers.itemByName('VUNG VE'));
    shape.paths.item(0).entirePath = points;
    const wanted = [Math.min(...points.map(p => p[1])), Math.min(...points.map(p => p[0])), Math.max(...points.map(p => p[1])), Math.max(...points.map(p => p[0]))];
    shape.name = wrapName;
    shape.fillColor = 'None';
    shape.strokeColor = 'None';
    shape.textWrapPreferences.textWrapMode = indesign.TextWrapModes.CONTOUR;
    shape.textWrapPreferences.textWrapOffset = 0;
    if (!shape.parentPage || shape.parentPage.name !== target.name) {
      // InDesign took the points from the corner of the spread.
      shape.geometricBounds = [wanted[0], wanted[1] + (side === 'phai' ? page.width : 0), wanted[2], wanted[3] + (side === 'phai' ? page.width : 0)];
    }
    // Lines beside a figure are shorter, so the story needs a longer frame.
    const frame = each(target.textFrames).filter(onText).find(isStory);
    const box = frame.geometricBounds;
    frame.geometricBounds = [box[0], box[1], Math.max(box[2], page.height - 45), box[3]];
  }
  return [[left, 'trang trái'], [right, 'trang phải']].flatMap(([target, label]) => {
    const frame = each(target.textFrames).filter(onText).find(isStory);
    return frame && frame.overflows ? [`Chữ không đủ chỗ ở ${label}.`] : [];
  });
}

function exportText(doc, pageIndex, path) {
  const { indesign, app } = engine.host.module();
  const preferences = app.pngExportPreferences;
  preferences.pngExportRange = indesign.PNGExportRangeEnum.EXPORT_RANGE;
  preferences.pageString = '+' + (pageIndex + 1);
  preferences.exportingSpread = true;
  preferences.exportResolution = previewDpi;
  preferences.transparentBackground = true;
  preferences.useDocumentBleeds = false;
  return doc.exportFile(indesign.ExportFormat.PNG_FORMAT, path, false);
}

// Opens a hidden copy of the chapter for work() and throws it away again. One copy at a time, also when
// several spreads are being drawn: the units and the question level belong to all of InDesign.
const inTurn = turns();
// A dialog that opens halfway: the copy is closed as soon as that is possible, and the work begins anew.
const inCopy = (...details) => inTurn(() => whenFree(() => openCopy(...details)));
async function openCopy({ doc, folder }, name, work) {
  const { indesign, app } = engine.host.module();
  const path = `${folder}/ve/${name}-tam.indd`;
  await makeFolder(folder + '/ve'); // a chapter just built has none yet
  const interaction = app.scriptPreferences.userInteractionLevel;
  const unit = app.scriptPreferences.measurementUnit;
  app.scriptPreferences.userInteractionLevel = indesign.UserInteractionLevels.NEVER_INTERACT;
  let copy;
  try {
    await doc.saveACopy(path);
    copy = engine.fixed(await app.open(path, false));
    app.scriptPreferences.measurementUnit = indesign.MeasurementUnits.POINTS;
    const spread = spreadOf(copy, name);
    copy.layers.itemByName('HINH').visible = false;
    clearWraps(spread);
    return await work(copy, spread);
  } finally {
    await whenFree(() => { app.scriptPreferences.measurementUnit = unit; }, { always: true });
    if (copy) await engine.closeFully([copy]);
    await whenFree(() => { app.scriptPreferences.userInteractionLevel = interaction; }, { always: true });
    try { await fs.unlink(url(path)); } catch { /* never made */ }
  }
}

// Shows a spread when the user asks, also while pictures are being drawn: between two copies, not during one.
const visit = (place, { picture, at }) => inTurn(async () => show(await chapter(place), { code: place.code, picture, at }));

// The text as it stands without any figure in its way.
const measureText = (current, name) => inCopy(current, name, (copy, spread) => ({ ...readText(spread), before: textBefore(copy, spread), after: textAfter(copy, spread) }));

// tries: [{ wraps, output }]. Writes the text of the spread, run around each figure, as a clear PNG.
const previewText = (current, name, tries) => inCopy(current, name, async (copy, spread) => {
  const problems = [];
  const { documentOffset } = spread.left;
  for (const { wraps, output } of tries) {
    clearWraps(spread);
    problems.push(addWraps(copy, spread, wraps));
    await exportText(copy, documentOffset, output);
  }
  return problems;
});

// The real file: new picture in the PSD, text around it (wraps null: the text stays as it is). Saved
// only if the user had nothing unsaved.
// "Ghi chú hình": the white frame with the name and the scene of a picture, made with the pages, never printed.
// Over a picture it is only in the way, so it goes next to the left page. Other notes on that layer stay.
function asideNote(doc, name) {
  const { frame } = spreadOf(doc, name);
  const notes = each(frame.parentPage.parent.textFrames).filter(one => one.itemLayer.name === 'GHI CHU (khong in)' && String(one.contents).startsWith(name + ' ·'));
  let moved = 0;
  for (const note of notes) {
    const [top, left, bottom, right] = note.geometricBounds;
    if (right <= -page.bleed || left >= 2 * page.width + page.bleed || note.locked || note.itemLayer.locked) continue; // already there, or not to be touched
    const edge = -page.bleed - 12;
    note.geometricBounds = [top, edge - (right - left), bottom, edge];
    moved++;
  }
  return moved;
}

// For pages that have their pictures already. Returns how many were moved.
async function asideNotes({ doc }, names) {
  const own = await whenFree(() => doc.modified);
  const moved = engine.inPoints(() => names.reduce((sum, name) => { try { return sum + asideNote(doc, name); } catch { return sum; } }, 0));
  if (moved && !own) await whenFree(() => doc.save());
  return { moved, saved: !own };
}

// aside: also moves the note about the picture off the page.
async function applyPicture({ doc }, name, wraps, more) {
  const own = await whenFree(() => doc.modified); // before anything is changed here
  return whenFree(() => change({ doc, own }, name, wraps, more));
}
async function change({ doc, own }, name, wraps, { aside = false } = {}) {
  const { indesign } = engine.host.module();
  const spread = spreadOf(doc, name);
  const graphic = spread.frame.allGraphics[0];
  const link = graphic && graphic.itemLink;
  if (!link) throw new Error(`Khung ${name} không có file PSD.`);
  if (String(link.status) !== String(indesign.LinkStatus.NORMAL)) await link.update();
  const around = some => engine.inPoints(() => { clearWraps(spread); return addWraps(doc, spread, some); });
  let problems = wraps ? around(wraps) : [];
  const kept = wraps ? readable(wraps, problems) : [];
  if (wraps && kept.length < wraps.length) problems = [...overPicture(wraps, problems), ...around(kept)]; // better over the picture than not seen at all
  if (aside) {
    try { engine.inPoints(() => asideNote(doc, name)); } catch (error) { console.warn('Không dời được ghi chú hình:', error); } // no reason to stop
  }
  if (!own) await doc.save();
  return { problems, saved: !own };
}

// The PSD behind a picture frame, wherever the chapter folder has been moved to.
const free = () => whenFree(() => engine.host().documents.length && engine.host().scriptPreferences.measurementUnit);
function psdOf({ doc, folder }, name) {
  const graphic = spreadOf(doc, name).frame.allGraphics[0];
  const link = graphic && graphic.itemLink;
  const path = link ? clean(link.filePath) : '';
  if (!isOf(folder + '/hinh', path)) throw new Error(`File tranh của ${name} không nằm trong thư mục “hinh” của chương.`);
  return `${folder}/hinh/${path.split('/').pop()}`;
}

module.exports = { free, clearWraps, area, chapter, show, visit, settle, gatherLinks, scriptOf, measureText, previewText, applyPicture, asideNotes, psdOf };
