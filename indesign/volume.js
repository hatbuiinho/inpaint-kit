// Chapter codes and the order of chapters in a volume. Everyone names things the same way because
// the code is made here from two numbers, never typed.
const fs = require('fs');

const url = path => 'file:' + path;
const two = number => String(number).padStart(2, '0');

const chapterLabel = chapter => `Chương ${chapter}`;

// "2" -> 2, also "b", as chapters were named with letters before; 0 when it is neither.
function readChapter(value) {
  const text = String(value || '').trim().toUpperCase();
  return /^[A-Z]$/.test(text) ? text.charCodeAt(0) - 64 : /^\d{1,2}$/.test(text) ? Number(text) : 0;
}

// "53", "2" -> "T53_C2"; '' while a number is missing or wrong.
function chapterCode(volume, chapter) {
  const text = String(volume || '').trim();
  const number = readChapter(chapter);
  return /^\d{1,3}$/.test(text) && Number(text) > 0 && number ? `T${two(Number(text))}_C${number}` : '';
}

// The second picture of the chapter: "T53_C2.02".
const pictureCode = (code, number) => `${code}.${two(number)}`;

// Also the codes of before, "T53_B" for chapter 2. "T53_C" is chapter 3 then, "T53_C1" chapter 1 now.
function readCode(code) {
  const match = /^T(\d{2,3})_(?:C([1-9]\d?)|([A-Z]))$/.exec(code || '');
  return match ? { volume: Number(match[1]), chapter: readChapter(match[2] || match[3]), letters: !match[2] } : null;
}

// "chuong2.vi.txt", "Chương 02.txt", "T53_C2.vi.txt", "T53_B.vi.txt" -> 2; 0 when the name does not say.
function chapterInName(name) {
  const text = name.normalize('NFC');
  const match = /ch(?:uong|ương)?[\s._-]*(\d{1,2})(?!\d)/i.exec(text) || /^T\d{2,3}_(?:C([1-9]\d?)(?!\d)|([A-Z])(?![A-Za-z0-9]))/.exec(text);
  return match ? readChapter(match[1] || match[2]) : 0;
}

// The newest draft of every chapter in the folder; one named the old way is older. At most two folders down.
async function findChapters(folder, volume) {
  const found = [];
  const look = async (path, depth) => {
    for (const name of await fs.readdir(url(path))) {
      if (/^[.~]/.test(name)) continue;
      const full = `${path}/${name}`;
      const code = /\.indd$/i.test(name) && readCode(name.slice(0, -5));
      if (code) {
        const parent = path.split(/[\\/]/).pop();
        const draft = /_ban-nhap-(\d+)$/.exec(parent);
        found.push({ ...code, path: full, name: draft ? parent : name, draft: draft ? Number(draft[1]) : 0 });
      } else if (depth < 2 && name !== 'hinh' && fs.lstatSync(url(full)).isDirectory()) {
        await look(full, depth + 1);
      }
    }
  };
  await look(folder, 0);
  const volumes = [...new Set(found.map(item => item.volume))];
  const wanted = volumes.length === 1 ? volumes[0] : Number(volume);
  if (!volumes.length) throw new Error('Không thấy file chương nào (dạng T53_C1.indd) trong thư mục này.');
  if (!volumes.includes(wanted)) throw new Error(`Thư mục có nhiều tập (${volumes.join(', ')}). Hãy điền số tập ở phần Kịch bản rồi chọn lại.`);
  const chapters = [];
  for (const item of found.filter(one => one.volume === wanted).sort((a, b) => a.chapter - b.chapter || a.letters - b.letters || b.draft - a.draft)) {
    const same = chapters[chapters.length - 1];
    if (!same || same.chapter !== item.chapter) chapters.push(item);
    else if (same.draft === item.draft && same.letters === item.letters) throw new Error(`${chapterLabel(item.chapter)} có hai file như nhau: ${same.path} và ${item.path}. Hãy chỉ giữ một file trong thư mục.`);
  }
  return { volume: wanted, chapters, missing: missingChapters(chapters.map(item => item.chapter)) };
}

function missingChapters(numbers) {
  const last = Math.max(...numbers);
  return Array.from({ length: last }, (_, index) => index + 1).filter(number => !numbers.includes(number));
}

// Page ranges of chapters that follow each other.
function pageRanges(first, counts) {
  if (!(first > 0) || first % 2) throw new Error('Trang đầu cần là số chẵn để tiếng Việt nằm bên trái.');
  let next = first;
  return counts.map(count => {
    const from = next;
    next += count;
    return { from, to: next - 1 };
  });
}

const plain = text => text.normalize('NFC').toLowerCase().replace(/^[\s\-–—]+/, '').replace(/\s+/g, ' ').trim();

// The Vietnamese script of the whole volume: one .txt file, or a folder with a file per chapter.
// Returns [{ number, text }]; number is 0 for a file that holds several chapters.
async function readBook(path) {
  const read = file => fs.readFileSync(url(file), 'utf-8').replace(/^\uFEFF/, '');
  let folder;
  try { folder = fs.lstatSync(url(path)).isDirectory(); } catch { throw new Error('Không còn thấy kịch bản cả tập ở chỗ cũ. Hãy chọn lại, hoặc bấm Bỏ.'); }
  if (!folder) return [{ number: 0, text: read(path) }];
  const names = (await fs.readdir(url(path))).filter(name => /\.txt$/i.test(name) && !/^[.~]/.test(name) && !/[._-]en(-\d+)?\.txt$/i.test(name));
  const marked = names.filter(name => /[._-]vi\.txt$/i.test(name));
  const parts = (marked.length ? marked : names).map(name => ({ number: chapterInName(name), name })).filter(part => part.number)
    .sort((a, b) => a.number - b.number);
  if (!parts.length) throw new Error('Thư mục kịch bản cả tập không có file chương nào (dạng chuong1.vi.txt).');
  const twice = parts.find((part, index) => index && parts[index - 1].number === part.number);
  if (twice) throw new Error(`Kịch bản cả tập có hai file cho ${chapterLabel(twice.number)}. Hãy chỉ giữ một file tiếng Việt cho mỗi chương.`);
  return parts.map(({ number, name }) => ({ number, text: read(`${path}/${name}`) }));
}

// The chapter's own file always counts; a volume with another wording is only worth a warning.
function bookWarning(parts, paragraphs) {
  const book = plain(parts.map(part => part.text).join('\n'));
  const other = paragraphs.map((text, index) => (book.includes(plain(text)) ? 0 : index + 1)).filter(Boolean);
  if (!other.length) return '';
  if (other.length === paragraphs.length) return 'Kịch bản cả tập chưa có chương này; AI chỉ dùng các chương khác để hiểu mạch truyện.';
  return `${other.length} đoạn của chương khác với kịch bản cả tập (đoạn ${other.slice(0, 5).join(', ')}${other.length > 5 ? '…' : ''}). Đã dùng file của chương làm chuẩn.`;
}

module.exports = { readBook, bookWarning, pictureCode, chapterLabel, readChapter, chapterCode, readCode, chapterInName, findChapters, missingChapters, pageRanges };
