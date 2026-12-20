// Builds the spreads in InDesign. Positions come from the templates in book.js and from measuring
// real text; nothing here asks an AI. A build always makes a new document in a new folder.
const fs = require('fs');
const { book } = require('./book.js');
const { isDark, figuresOf } = require('./plan.js');
const { makeFolder, newDraft } = require('./chapter.js');
const { whenFree } = require('./patience.js');
const { placeholderPsd } = require('./psd.js');
const { isPlaceholder, isSketch, sampleRows, detailOf, judge, maxBytes } = require('./pictures.js');
const { pageRanges, chapterLabel, pictureCode } = require('./volume.js');

let indesign; // set by ready(): right after a load the module can still be empty
const host = () => indesign.app;
host.module = () => ({ indesign, app: indesign.app }); // for draw-pages.js, once ready() has run

async function ready(timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    indesign = require('indesign');
    if (indesign.app) return;
    if (Date.now() > deadline) throw new Error('Panel chưa nối được với InDesign. Hãy đóng rồi mở lại panel; nếu vẫn lỗi, khởi động lại InDesign.');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

const { page, column, wide, leading, gap, layouts, title: titleBox, folio } = book;
const pictureDpi = book.print.dpi;

const styleNames = {
  vi: { narration: 'lời dẫn tiếng việt', dialogue: 'lời thoại tiếng việt', title: 'tiêu đề tiếng việt' },
  en: { narration: 'lời dẫn tiếng ANH', dialogue: 'lời thoại TIẾNH ANH', title: 'tiêu đề tiếng ANH' }, // as spelled in the existing files
};
const dark = ' - nền tối';
const layerNames = { picture: 'HINH', zone: 'VUNG VE', text: 'CHU', note: 'GHI CHU (khong in)' };

const url = path => 'file:' + path;
function exists(path) {
  try { fs.lstatSync(url(path)); return true; } catch { return false; }
}

function inPoints(work) {
  const app = host();
  const before = app.scriptPreferences.measurementUnit;
  app.scriptPreferences.measurementUnit = indesign.MeasurementUnits.POINTS;
  try { return work(); } finally { app.scriptPreferences.measurementUnit = before; }
}

function addColor(doc, name, values) {
  return doc.colors.add({ name, model: indesign.ColorModel.PROCESS, space: indesign.ColorSpace.CMYK, colorValue: values });
}

function addStyles(doc) {
  const colors = {
    vi: doc.swatches.itemByName('Black'), en: addColor(doc, 'Chữ Anh', [100, 90, 10, 0]),
    viDark: doc.swatches.itemByName('Paper'), enDark: addColor(doc, 'Chữ Anh nền tối', [45, 5, 0, 0]),
  };
  for (const language of ['vi', 'en']) {
    const names = styleNames[language];
    for (const tone of ['', dark]) {
      const color = colors[language + (tone ? 'Dark' : '')];
      const narration = doc.paragraphStyles.add({
        name: names.narration + tone, appliedFont: book.font, fontStyle: 'Regular', pointSize: book.size, leading,
        justification: indesign.Justification.LEFT_JUSTIFIED, hyphenation: false,
        firstLineIndent: 19.84, spaceBefore: gap, spaceAfter: gap, fillColor: color,
      });
      const spoken = doc.paragraphStyles.add({ name: names.dialogue + tone, basedOn: narration });
      spoken.leftIndent = 19.84;
      spoken.firstLineIndent = -14.17;
      spoken.bulletsAndNumberingListType = indesign.ListType.BULLET_LIST;
      spoken.bulletChar.characterType = indesign.BulletCharacterType.UNICODE_ONLY;
      spoken.bulletChar.characterValue = 45;
      spoken.fillColor = color;
    }
    doc.paragraphStyles.add({
      name: names.title, appliedFont: book.font, fontStyle: 'Bold', pointSize: titleBox.size, leading,
      justification: indesign.Justification.CENTER_ALIGN, hyphenation: false, fillColor: colors[language],
    });
  }
  doc.characterStyles.add({ name: 'chữ cái đầu', pointSize: 50 });
}

function newDocument({ width = page.width, height = page.height, facing = true, start = 1 } = {}) {
  const doc = host().documents.add();
  doc.viewPreferences.horizontalMeasurementUnits = indesign.MeasurementUnits.POINTS;
  doc.viewPreferences.verticalMeasurementUnits = indesign.MeasurementUnits.POINTS;
  doc.viewPreferences.rulerOrigin = indesign.RulerOrigin.PAGE_ORIGIN;
  const preferences = doc.documentPreferences;
  preferences.facingPages = facing;
  preferences.pageWidth = width;
  preferences.pageHeight = height;
  if (facing) {
    preferences.documentBleedUniformSize = false;
    preferences.documentBleedTopOffset = page.bleed;
    preferences.documentBleedBottomOffset = page.bleed;
    preferences.documentBleedOutsideOrRightOffset = page.bleed;
    preferences.documentBleedInsideOrLeftOffset = 0;
    const section = doc.sections.item(0);
    section.continueNumbering = false;
    section.pageNumberStart = start;
  }
  try {
    addStyles(doc);
  } catch (error) {
    doc.close(indesign.SaveOptions.NO);
    throw error;
  }
  return doc;
}

function fillStory(doc, frame, paragraphs, language, tone = '') {
  frame.contents = paragraphs.map(paragraph => paragraph.text).join('\r');
  const story = frame.parentStory;
  const names = styleNames[language];
  paragraphs.forEach((paragraph, index) => {
    const style = doc.paragraphStyles.itemByName(names[paragraph.dialogue ? 'dialogue' : 'narration'] + tone);
    story.paragraphs.item(index).applyParagraphStyle(style, true);
  });
}

// The height each pair needs in a normal column, counted from InDesign's own line breaks.
function measure(pairs) {
  return inPoints(() => {
    const doc = newDocument({ height: 5000, facing: false });
    try {
      const count = language => {
        const lines = [];
        for (let start = 0; start < pairs.length; start += 20) {
          const part = pairs.slice(start, start + 20).map(pair => pair[language]);
          const frame = doc.pages.item(0).textFrames.add({ geometricBounds: [0, 0, 4990, column.width] });
          fillStory(doc, frame, part, language);
          if (frame.overflows) throw new Error('Có đoạn quá dài để đo.');
          part.forEach((_, index) => lines.push(frame.parentStory.paragraphs.item(index).lines.length));
          frame.remove();
        }
        return lines;
      };
      const vi = count('vi');
      const en = count('en');
      const points = lines => lines * leading + 2 * gap;
      return pairs.map((_, index) => ({ vi: points(vi[index]), en: points(en[index]) }));
    } finally {
      doc.close(indesign.SaveOptions.NO);
    }
  });
}

// Widens the frame, then tightens tracking a little. Text is never cut or made smaller.
function fit(frame, language, box) {
  const notes = [];
  if (frame.overflows) {
    frame.geometricBounds = [box.top, box.left - wide, box.top + box.height, box.left + box.width + wide];
    notes.push('nới khung');
  }
  for (const tracking of [-5, -10]) {
    if (!frame.overflows) break;
    frame.parentStory.tracking = tracking;
    notes[1] = 'tracking ' + tracking;
  }
  return { overflow: frame.overflows, notes };
}

function bottomOf(frame) {
  const lines = frame.lines;
  return lines.length ? lines.item(lines.length - 1).baseline + 5 : frame.geometricBounds[0];
}

function describe(spread) {
  const sides = layouts[spread.layout].sides || [];
  return (spread.scenes || []).map(scene => {
    const side = (sides.includes('giua') ? { trai: 'Cảnh trái: ', giua: 'Cảnh giữa: ', phai: 'Cảnh phải: ' } : { trai: 'Trang trái: ', phai: 'Trang phải: ' })[scene.side] || '';
    return side + scene.description + (scene.characters && scene.characters.length ? '\rNhân vật: ' + scene.characters.join(', ') : '');
  }).join('\r');
}

// Where the picture must stay calm (text) and where it may show something, in points of the spread.
function zonesOf(spread, textBoxes) {
  const layout = layouts[spread.layout];
  const all = { left: -page.bleed, right: 2 * page.width + page.bleed, top: -page.bleed, bottom: page.height + page.bleed };
  if (!textBoxes.length) return { text: [], picture: [all] };
  const large = figuresOf(spread).map(({ page: side, ...box }) => ({ side, ...box, left: Math.max(box.left, all.left), right: Math.min(box.right, all.right), bottom: all.bottom }));
  if (large.length && !layout.leads) return { text: textBoxes, picture: large.map(({ side, ...box }) => box) };
  if (layout.leads || layout.high) { // each page for itself: above its text, below it, or around a figure beside it
    const high = layout.high || [];
    return { text: textBoxes, picture: ['trai', 'phai'].map((side, index) => {
      const half = side === 'trai' ? { ...all, right: page.width } : { ...all, left: page.width };
      const figure = large.find(one => one.side === side);
      if (figure) { const { side: _, ...box } = figure; return box; }
      return high.includes(side) ? { ...half, bottom: textBoxes[index].top - 12 } : { ...half, top: textBoxes[index].bottom + 12 };
    }) };
  }
  const top = Math.min(...textBoxes.map(box => box.top));
  const bottom = Math.max(...textBoxes.map(box => box.bottom));
  const free = layout.foot || layout.top > page.height / 2 ? { ...all, bottom: top - 12 } : { ...all, top: bottom + 12 };
  const count = (layout.sides || ['ca-hai']).length; // side by side, equally wide
  const width = (all.right - all.left) / count;
  return { text: textBoxes, picture: Array.from({ length: count }, (_, i) => ({ ...free, left: all.left + i * width, right: all.left + (i + 1) * width })) };
}

function writePlaceholder(path, spread, zones) {
  if (exists(path)) return; // never replace a picture
  const scale = pictureDpi / 72;
  const pixels = (box, color) => ({
    left: Math.round((box.left + page.bleed) * scale), right: Math.round((box.right + page.bleed) * scale),
    top: Math.round((box.top + page.bleed) * scale), bottom: Math.round((box.bottom + page.bleed) * scale), color,
  });
  const night = { background: [38, 44, 70], text: [28, 33, 56], picture: [[62, 72, 110], [74, 66, 104]] };
  const day = { background: [232, 240, 246], text: [246, 250, 252], picture: [[196, 216, 230], [214, 222, 200]] };
  // A box over both pages is drawn in two halves, because one page can be dark and the other light.
  const paint = (box, color) => [['trai', { ...box, right: Math.min(box.right, page.width) }], ['phai', { ...box, left: Math.max(box.left, page.width) }]]
    .filter(([, half]) => half.right > half.left).map(([side, half]) => pixels(half, color(isDark(spread, side) ? night : day)));
  const all = { left: -page.bleed, right: 2 * page.width + page.bleed, top: -page.bleed, bottom: page.height + page.bleed };
  const bytes = placeholderPsd({
    width: Math.round((2 * page.width + 2 * page.bleed) * scale), height: Math.round((page.height + 2 * page.bleed) * scale),
    dpi: pictureDpi, background: day.background,
    rectangles: [
      ...paint(all, tone => tone.background),
      ...zones.picture.flatMap((box, index) => paint(box, tone => tone.picture[index % 2])),
      ...zones.text.flatMap(box => paint(box, tone => tone.text)),
    ],
  });
  fs.writeFileSync(url(path), bytes);
}

function addMaster(doc) {
  const master = doc.masterSpreads.item(0);
  const layer = doc.layers.itemByName(layerNames.picture); // under the picture, so only text pages show it
  for (const [index, left, justification] of [[0, folio.margin, 'LEFT_ALIGN'], [1, page.width - folio.margin - folio.width, 'RIGHT_ALIGN']]) {
    const frame = master.pages.item(index).textFrames.add(layer, { geometricBounds: [folio.top, left, folio.bottom, left + folio.width] });
    frame.contents = indesign.SpecialCharacters.AUTO_PAGE_NUMBER;
    const text = frame.parentStory.paragraphs.item(0);
    text.appliedFont = book.font;
    text.pointSize = book.size;
    text.justification = indesign.Justification[justification];
  }
}

function buildSpread(doc, spread, index, options) {
  const layout = layouts[spread.layout];
  const left = doc.pages.item(index * 2);
  const right = doc.pages.item(index * 2 + 1);
  const layer = key => doc.layers.itemByName(layerNames[key]);
  const report = { spread: index + 1, pages: left.name + '–' + right.name, layout: layout.name, overflow: [], notes: [] };
  const textBoxes = [];
  const pairs = spread.from ? options.pairs.slice(spread.from - 1, spread.to) : [];

  for (const figure of figuresOf(spread)) {
    const offset = figure.left > page.width ? page.width : 0;
    const oval = (offset ? right : left).ovals.add(layer('zone'), { geometricBounds: [figure.top, figure.left - offset, figure.bottom, figure.right - offset] });
    oval.fillColor = 'None';
    oval.strokeColor = 'None';
    oval.textWrapPreferences.textWrapMode = indesign.TextWrapModes.CONTOUR;
    oval.name = 'Vùng nhân vật - sửa theo hình thật';
  }
  const frames = [];
  for (const [language, target, label] of [['vi', left, 'Việt'], ['en', right, 'Anh']]) {
    if (!pairs.length) continue;
    const box = { top: layout.top[language] || layout.top, left: column[language], width: column.width, height: layout.height };
    const frame = target.textFrames.add(layer('text'), {
      geometricBounds: [box.top, box.left, box.top + box.height, box.left + box.width],
    });
    frame.name = `${options.code}_${index + 1}_${language}`;
    const tone = layout.picture && isDark(spread, language === 'vi' ? 'trai' : 'phai') ? dark : '';
    fillStory(doc, frame, pairs.map(pair => pair[language]), language, tone);
    if (layout.opening) {
      frame.parentStory.characters.item(0).applyCharacterStyle(doc.characterStyles.itemByName('chữ cái đầu'));
      const title = target.textFrames.add(layer('text'), { geometricBounds: [titleBox.top, box.left, titleBox.bottom, box.left + box.width] });
      title.contents = options.title[language];
      title.parentStory.paragraphs.item(0).applyParagraphStyle(doc.paragraphStyles.itemByName(styleNames[language].title), true);
      if (tone) title.parentStory.paragraphs.item(0).fillColor = doc.paragraphStyles.itemByName(styleNames[language].narration + tone).fillColor;
    }
    const result = fit(frame, language, box);
    if (result.overflow) report.overflow.push(label);
    result.notes.filter(Boolean).forEach(note => report.notes.push(label + ': ' + note));
    const offset = language === 'en' ? page.width : 0;
    frames.push([frame, offset]);
  }
  if (layout.foot && frames.length) { // both begin at one height, the longer one ends at the foot
    const down = layout.foot - Math.max(...frames.map(([frame]) => bottomOf(frame)));
    for (const [frame] of frames) { const [top, start, , end] = frame.geometricBounds; frame.geometricBounds = [top + down, start, layout.foot + 8, end]; }
  }
  for (const [frame, offset] of frames) {
    const bounds = frame.geometricBounds;
    textBoxes.push({ top: bounds[0], left: bounds[1] + offset, bottom: Math.min(bounds[2], bottomOf(frame)), right: bounds[3] + offset });
  }
  if (!layout.picture) return report;

  const zones = zonesOf(spread, textBoxes);
  const name = options.nameOf ? options.nameOf(index) : pictureCode(options.code, options.pictures.length + 1);
  const path = `${options.pictureFolder}/${name}.psd`;
  writePlaceholder(path, spread, zones);
  const picture = left.rectangles.add(layer('picture'), {
    geometricBounds: [-page.bleed, -page.bleed, page.height + page.bleed, 2 * page.width + page.bleed],
  });
  picture.strokeColor = 'None';
  picture.name = name;
  picture.place(path);
  picture.fit(indesign.FitOptions.FILL_PROPORTIONALLY);

  const area = zones.picture[0];
  const inside = spread.layout === 'nhan-vat'; // within the figure's oval, clear of the story text
  let half = inside ? 138 : 170;
  let middle = page.width;
  let noteTop = inside ? 400 : Math.min(page.height - 110, Math.max(area.top, 0) + 14);
  if (['so-le', 'so-le-nguoc'].includes(spread.layout)) middle = page.width / 2; // above the Vietnamese text
  const textBottom = Math.max(0, ...textBoxes.map(box => box.bottom));
  if (['hai-goc', 'mot-goc', 'hai-canh-lon', 'chu-tren-nen', 'nen-tinh'].includes(spread.layout)) {
    noteTop = textBottom + 14;
    if (noteTop > page.height - 110) { noteTop = 60; half = 110; middle = -page.bleed - 12 - half; } // no room: next to the page
  }
  const note = left.textFrames.add(layer('note'), { geometricBounds: [noteTop, middle - half, noteTop + 100, middle + half] });
  const [darkLeft, darkRight] = [isDark(spread, 'trai'), isDark(spread, 'phai')];
  const tone = darkLeft && darkRight ? ' · nền tối' : darkLeft ? ' · nền tối trang trái' : darkRight ? ' · nền tối trang phải' : '';
  const links = (options.links || []).filter(link => link.paragraph >= spread.from && link.paragraph <= spread.to);
  note.contents = [`${name} · ${layout.name}${tone}`, describe(spread) || '(chưa có mô tả hình)',
    ...links.map(link => `Nối với chương ${link.chapter}: ${link.note}`)].join('\r');
  note.fillColor = 'Paper';
  note.textFramePreferences.insetSpacing = 6;
  note.textFramePreferences.ignoreWrap = true; // or the figure's oval splits the note in two
  note.textWrapPreferences.textWrapMode = indesign.TextWrapModes.NONE;
  const noteText = note.parentStory;
  noteText.appliedFont = book.font;
  noteText.pointSize = 9;
  noteText.leading = 11;
  for (let height = 120; note.overflows && height <= 300; height += 20) {
    const top = Math.min(noteTop, page.height - 10 - height);
    note.geometricBounds = [top, middle - half, top + height, middle + half];
  }
  const rounded = box => ({ left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom) });
  options.pictures.push({
    name, spread: index + 1, file: `hinh/${name}.psd`, pages: report.pages, layout: spread.layout, dark: { trai: darkLeft, phai: darkRight }, links, scenes: spread.scenes || [],
    textZones: zones.text.map(rounded), pictureZones: zones.picture.map(rounded),
  });
  return report;
}

// script: from pairScripts; spreads: a checked plan; startPage must be even (Vietnamese on the left).
// into: the folder this chapter already has, when nothing was laid out in it yet.
// The first page is only a stand-in: renumber() sets the real one when the volume is put together.
async function build({ script, spreads, links = [], folder, code, into = '', startPage = 2 }) {
  if (!/^[\w-]{1,40}$/.test(code)) throw new Error('Mã chương chỉ dùng chữ không dấu, số, gạch dưới.');
  if (!(startPage > 0) || startPage % 2) throw new Error('Trang bắt đầu cần là số chẵn để tiếng Việt nằm bên trái.');
  const target = into && !exists(`${into}/${code}.indd`) ? into : await newDraft(folder, code);
  await makeFolder(target + '/hinh');
  const pictures = [];
  let doc;
  const reports = inPoints(() => {
    doc = newDocument({ start: startPage });
    const first = doc.layers.item(0);
    first.name = layerNames.picture;
    for (const key of ['zone', 'text', 'note']) doc.layers.add({ name: layerNames[key] }); // each goes on top
    doc.layers.itemByName(layerNames.note).printable = false;
    addMaster(doc);
    while (doc.pages.length < spreads.length * 2) doc.pages.add();
    const options = { pairs: script.pairs, title: script.title, code, links, pictures, pictureFolder: target + '/hinh' };
    return spreads.map((spread, index) => buildSpread(doc, spread, index, options));
  });
  const file = `${target}/${code}.indd`;
  await doc.save(file);
  return { file, folder: target, reports, pictures, book: book.id, startPage }; // chapter.js writes ke-hoach.json
}

// Lays out only some spreads again, in the file as it is; what the user did on the others stays.
// list: their places in spreads; names: the pictures they had, or had before they became a page of text.
async function rebuild({ doc, folder }, { script, spreads, links = [], code, list, names }) {
  const full = 'Cần dàn lại cả chương.'; // the panel offers that
  if (doc.modified) throw new Error(`${doc.name} còn chỗ chưa lưu. Hãy lưu file trong InDesign rồi bấm lại.`);
  if (doc.pages.length !== spreads.length * 2) throw new Error('Số trang trong InDesign khác với kế hoạch. ' + full);
  for (const index of list) {
    for (const [side, language] of ['vi', 'en'].entries()) {
      const frame = doc.textFrames.itemByName(`${code}_${index + 1}_${language}`);
      if (frame.isValid && (!frame.parentPage || frame.parentPage.documentOffset !== index * 2 + side)) throw new Error(`Trang đôi ${index + 1} đã được chuyển chỗ trong InDesign. ${full}`);
    }
  }
  await makeFolder(folder + '/ve');
  await doc.saveACopy(`${folder}/ve/${code}-truoc-dan-lai.indd`);
  const taken = await fs.readdir(url(folder + '/hinh'));
  let number = Math.max(0, ...[...taken, ...spreads.map(spread => `${spread.picture || ''}.psd`)].map(file => (file.startsWith(code + '.') ? Number((/\.(\d+)\.psd$/i.exec(file) || [])[1]) || 0 : 0)));
  const named = new Map(list.map(index => [index, names[index] || pictureCode(code, ++number)]));
  const ours = new Set(Object.values(layerNames));
  const pictures = [];
  for (const index of list) { // a stand-in shows the old places of the text
    const path = `${folder}/hinh/${named.get(index)}.psd`;
    if (exists(path) && isPlaceholder(new Uint8Array(fs.readFileSync(url(path))))) await fs.unlink(url(path));
  }
  const reports = inPoints(() => {
    for (const name of ours) { const layer = doc.layers.itemByName(name); if (layer.isValid) layer.locked = false; }
    const options = { pairs: script.pairs, title: script.title, code, links, pictures, pictureFolder: folder + '/hinh', nameOf: index => named.get(index) };
    return list.map(index => {
      const { parent } = doc.pages.item(index * 2);
      const items = parent.pageItems;
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items.item(i);
        if (!ours.has(item.itemLayer.name)) continue; // a layer of the user's own
        item.locked = false;
        item.remove();
      }
      return buildSpread(doc, spreads[index], index, options);
    });
  });
  await doc.save();
  return { reports, pictures };
}

// InDesign points at a document by its place in the list, which shifts when another one opens or
// closes. The id stays.
const fixed = doc => host().documents.itemByID(doc.id);

// The document of this file, when it is open with something that is not saved.
async function unsaved(path) {
  const wanted = path.replace(/\\/g, '/').normalize('NFC');
  const open = (await openDocuments()).find(one => one.path === wanted);
  return open && open.doc.modified ? open.doc : null;
}

// close() returns before the document is gone, and opening a file meanwhile can fail.
async function closeFully(docs) {
  for (const doc of docs) {
    const id = await whenFree(() => doc.id, { always: true });
    const isThere = () => host().documents.itemByID(id).isValid;
    await whenFree(async () => { if (isThere()) await doc.close(indesign.SaveOptions.NO); }, { always: true });
    for (let tries = 0; tries < 50 && await whenFree(isThere, { always: true }); tries++) await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function openDocuments() {
  const documents = [];
  for (let i = 0; i < host().documents.length; i++) {
    const doc = fixed(host().documents.item(i));
    let path = '';
    try {
      const folder = await doc.filePath; // throws for a document never saved
      path = `${folder.nativePath || folder}/${doc.name}`.replace(/\\/g, '/').normalize('NFC');
    } catch {
      // Not a file yet.
    }
    documents.push({ doc, path });
  }
  return documents;
}

function checkNumbering(doc, name) {
  if (doc.pages.length % 2) throw new Error(`${name} có ${doc.pages.length} trang, là số lẻ. Mỗi trang đôi cần đủ hai trang.`);
  if (doc.sections.length > 1) throw new Error(`${name} có thêm mốc đánh số trang (section) ở giữa chương. Hãy bỏ mốc đó rồi đánh số lại.`);
}

function setStart(doc, from) {
  const section = doc.sections.item(0);
  if (!section.continueNumbering && section.pageNumberStart === from) return false;
  section.continueNumbering = false;
  section.pageNumberStart = from;
  return true;
}

// Numbers the chapter in front. Edits the user has not saved are never saved for them.
async function renumberActive(first) {
  if (!host().documents.length) throw new Error('Chưa mở file chương nào. Hãy mở file chương trong InDesign rồi đánh số.');
  const doc = fixed(host().activeDocument);
  const { name } = doc;
  checkNumbering(doc, name);
  const [range] = pageRanges(first, [doc.pages.length]);
  const own = !doc.saved || doc.modified;
  if (setStart(doc, range.from) && !own) await doc.save();
  return { name, ...range, saved: !own };
}

// Gives the chapters of a volume page numbers that follow each other. All files are opened and
// checked before the first one is changed. Files the user has open stay open.
async function renumber(chapters, first) {
  const app = host();
  const preferences = app.scriptPreferences;
  const interaction = preferences.userInteractionLevel;
  const opened = [];
  const label = item => chapterLabel(item.chapter);
  preferences.userInteractionLevel = indesign.UserInteractionLevels.NEVER_INTERACT;
  try {
    const already = await openDocuments();
    const docs = [];
    for (const item of chapters) {
      const path = item.path.replace(/\\/g, '/').normalize('NFC');
      const open = already.find(one => one.path === path);
      if (open && open.doc.modified) throw new Error(`${label(item)} đang mở và có chỗ chưa lưu. Hãy lưu file đó rồi đánh số lại.`);
      let doc = open && open.doc;
      if (!doc) {
        try {
          doc = fixed(await app.open(item.path, false));
        } catch (error) {
          throw new Error(`Không mở được ${label(item)} (${item.name}). File có thể đang mở ở máy khác. ${error.message}`);
        }
        opened.push(doc);
      }
      checkNumbering(doc, label(item));
      docs.push(doc);
    }
    const ranges = pageRanges(first, docs.map(doc => doc.pages.length));
    for (let i = 0; i < docs.length; i++) {
      if (!setStart(docs[i], ranges[i].from)) continue;
      try {
        await docs[i].save();
      } catch (error) {
        throw new Error(`Không lưu được ${label(chapters[i])}, các chương sau chưa được đánh số. ${error.message}`);
      }
    }
    return ranges;
  } finally {
    try { await closeFully(opened); } finally { preferences.userInteractionLevel = interaction; }
  }
}

function pagesOf(image, widthPt) {
  if (!image.parentPage) return 'ngoài trang';
  let spread = image.parent;
  while (spread && spread.constructorName !== 'Spread' && spread.constructorName !== 'Document') spread = spread.parent;
  if (widthPt <= page.width + 2 * page.bleed || !spread || spread.constructorName !== 'Spread' || spread.pages.length < 2) return 'trang ' + image.parentPage.name;
  return `trang ${spread.pages.item(0).name}–${spread.pages.item(spread.pages.length - 1).name}`;
}

// Looks at every picture of the chapter in front. Reads only: neither document nor files change.
async function checkPictures(progress = () => {}) {
  if (!host().documents.length) throw new Error('Chưa mở file chương nào. Hãy mở file chương trong InDesign rồi kiểm.');
  const doc = fixed(host().activeDocument);
  const pictures = inPoints(() => Array.from(doc.allGraphics).filter(graphic => graphic.constructorName === 'Image').map(image => {
    const bounds = image.geometricBounds;
    const link = image.itemLink;
    const widthPt = bounds[3] - bounds[1];
    return {
      name: link ? link.name : 'Ảnh dán thẳng', path: link ? String(link.filePath) : '', status: link ? String(link.status) : '',
      ppi: Math.min(...image.effectivePpi), widthPt, pages: pagesOf(image, widthPt),
    };
  }));
  const result = [];
  for (const picture of pictures) {
    progress(result.length + 1, pictures.length);
    await new Promise(resolve => setTimeout(resolve, 20)); // lets the panel draw
    let placeholder = false;
    let sketch = false;
    let detail = null;
    if (/\.psd$/i.test(picture.path) && picture.status !== 'LINK_MISSING') {
      try {
        if (fs.lstatSync(url(picture.path)).size <= maxBytes) {
          const bytes = new Uint8Array(fs.readFileSync(url(picture.path)));
          placeholder = isPlaceholder(bytes);
          sketch = isSketch(bytes);
          if (!placeholder) detail = detailOf(sampleRows(bytes));
        }
      } catch (error) {
        console.error(error); // the dpi still says something
      }
    }
    result.push({ ...picture, ...judge({ ...picture, placeholder, sketch, detail }, book.print) });
  }
  return { name: doc.name, pictures: result };
}

module.exports = { host, fixed, inPoints, ready, measure, checkPictures, build, rebuild, openDocuments, renumber, renumberActive, unsaved, closeFully };
