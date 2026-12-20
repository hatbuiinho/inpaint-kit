// "Storyboard…" in the InDesign panel: reads the picture cards of a chapter from the Word file a
// storyboard skill writes (T54_Chuong4_KichBanHinhAnh_Storyboard.docx). No AI, nothing is changed.
import { readFile, stat } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const maxFile = 200 * 1024 * 1024;
const maxXml = 60 * 1024 * 1024;

// The text of one file inside a .docx, which is a zip.
function fromZip(zip, wanted) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) return null;
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0 && zip.readUInt32LE(at) === 0x02014b50; left--) {
    const [method, size] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20)];
    const [nameLength, extra, comment] = [28, 30, 32].map(offset => zip.readUInt16LE(at + offset));
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === wanted) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return (method ? inflateRawSync(data, { maxOutputLength: maxXml }) : data).toString('utf8');
    }
    at += 46 + nameLength + extra + comment;
  }
  return null;
}

const entities = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const decode = text => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) =>
  (hex || number ? String.fromCodePoint(hex ? parseInt(hex, 16) : Number(number)) : entities[name] ?? all));

// Every paragraph as a line, also those in tables; deleted text of tracked changes is left out.
export function linesOf(xml) {
  return xml.split(/<\/w:p>/).flatMap(part => {
    const text = [...part.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(br|cr|tab)\b[^>]*\/>/g)]
      .map(([, words, gap]) => (gap ? (gap === 'tab' ? ' ' : '\n') : decode(words))).join('');
    return text.normalize('NFC').split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  });
}

// Order matters: the first that fits. null: known, but of no use here.
const labels = [
  ['source', /^①?\s*(?:nguồn\s*[–-]\s*)?tiểu thuyết\b/i], ['origin', /^①?\s*(?:nguồn\s*[–-]\s*)?(?:kịch bản gốc|gốc\s+[\d.,–\s-]+)(?=:|$)/i], [null, /^①?\s*đối chiếu\b/i], [null, /^①/],
  ['moment', /^②\s*khoảnh khắc/i], ['setting', /^③\s*bối cảnh/i], ['people', /^④\s*nhân vật(?:\s*[–-]\s*tư thế\s*[–-]\s*vị trí)?/i],
  ['camera', /^⑤\s*điện ảnh/i], [null, /^⑥/], ['link', /^⑦\s*nối cảnh/i], [null, /^⑦/], ['avoid', /^⑧\s*tôn kính(?:\s*\/\s*cần tránh)?/i], [null, /^⑨/],
  ['role', /^chức năng(?=\s*:|$)/i], ['score', /^điểm(?:\s*→\s*ưu tiên)?(?=\s*:|$)/i], ['message', /^thông điệp(?=\s*:|$)/i],
];
const heading = /^T(\d+)-C(\d+)-([HP]\d+[a-z]?)(?:\s*·\s*(.*))?$/;
const outside = /^(?:PHẦN\s+\d|PHÂN CẢNH|C\d+-PC\d+|Storyboard T\d+-C\d+)/i;

export function readCards(lines) {
  const cards = new Map();
  let card = null;
  let field = null;
  for (const raw of lines) {
    const line = raw.replace(/\*\*|^#+\s*|^\*(?=\S)|\*(?=:|$)/g, '').trim();
    const head = heading.exec(line);
    if (head) {
      const [, volume, chapter, id, rest = ''] = head;
      const parts = rest.split(/\s*·\s*/).flatMap(part => (/^\[?(CHÍNH|PHỤ)\]?\s+\S/.test(part) ? [part.match(/CHÍNH|PHỤ/)[0], part.replace(/^\[?(CHÍNH|PHỤ)\]?\s+/, '')] : [part])).filter(Boolean);
      // The overview names the same pictures before the cards do, hence the merging.
      card = cards.get(id) || { id, volume: Number(volume), chapter: Number(chapter), title: '', main: id[0] === 'H', hero: false, double: false };
      cards.set(id, card);
      const title = parts.filter(part => !/^\[?(CHÍNH|PHỤ)\]?$/.test(part)).at(-1);
      if (title) card.title = title.replace(/[★⇔]\s*/g, '').trim();
      card.hero ||= /★/.test(rest);
      card.double ||= /⇔/.test(rest);
      field = null;
      continue;
    }
    if (outside.test(line)) { field = null; continue; }
    if (!card) continue;
    const found = labels.find(([, pattern]) => pattern.test(line.replace(/^[-•]\s*/, '')));
    if (found) {
      field = found[0];
      const after = line.replace(/^[-•]\s*/, '').replace(found[1], '').replace(/^[^:]{0,30}:\s*/, '').trim();
      if (field && after) card[field] = [...(card[field] || []), after];
    } else if (field) {
      card[field] = [...(card[field] || []), line];
    }
  }
  const text = list => (list || []).join('\n').slice(0, 6000);
  return [...cards.values()].filter(one => one.moment || one.setting).map(one => {
    const score = text(one.score);
    const role = text(one.role);
    return {
      id: one.id, volume: one.volume, chapter: one.chapter, title: one.title, main: one.main,
      hero: one.hero || /ảnh chủ/i.test(role), double: one.double || /trang đôi/i.test(role),
      priority: (/(?:→|ưu tiên)\s*(?:ưu tiên\s*)?([ABC])\b/i.exec(score) || [])[1]?.toUpperCase() || (one.main ? 'B' : 'C'),
      source: (one.source || one.origin || []).map(line => line.replace(/^\d+\.\d+\s*:\s*/, '').slice(0, 6000)),
      message: text(one.message), moment: text(one.moment), setting: text(one.setting), people: (one.people || []).slice(0, 20), camera: text(one.camera), avoid: text(one.avoid), link: text(one.link),
    };
  });
}

export async function storyboardCards({ input }) {
  if (typeof input !== 'string' || !/\.docx$/i.test(input)) throw new Error('Storyboard cần là file Word .docx.');
  let xml = null;
  try {
    if ((await stat(input)).size <= maxFile) xml = fromZip(await readFile(input), 'word/document.xml');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Không thấy file storyboard.');
  }
  if (!xml) throw new Error('Không đọc được file Word này. Hãy mở nó bằng Word, lưu lại thành .docx rồi chọn lại.');
  const cards = readCards(linesOf(xml));
  if (!cards.length) throw new Error('File Word này không có thẻ hình nào (mã T54-C4-H01, mục ② Khoảnh khắc, ③ Bối cảnh…).');
  const chapters = new Set(cards.map(card => card.volume + '-' + card.chapter));
  if (chapters.size > 1) throw new Error('File này có thẻ của nhiều chương. Mỗi lần chỉ dùng storyboard của một chương.');
  return { cards };
}
