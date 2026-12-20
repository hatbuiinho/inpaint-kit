// The English script made by AI: which file it goes to, and the finished chapters that set its terms.
const fs = require('fs');
const { readParagraphs, pairScripts } = require('./script-text.js');

const url = path => 'file:' + path;
const maxReference = 60_000; // characters, both languages

// ".../chuong2.vi.txt" -> ".../chuong2.en.txt"
const englishPath = viPath => viPath.replace(/([._-]vi)?\.txt$/i, '') + '.en.txt';

function readText(path) {
  try { return fs.readFileSync(url(path), 'utf-8'); } catch { return null; }
}

// Never writes over a translation that exists, it may have been edited by hand.
function freePath(viPath) {
  const path = englishPath(viPath);
  for (let number = 1; number < 1000; number++) {
    const candidate = number === 1 ? path : path.replace(/\.en\.txt$/, `.en-${number}.txt`);
    try { fs.lstatSync(url(candidate)); } catch { return candidate; }
  }
  throw new Error('Thư mục có quá nhiều bản dịch.');
}

// Other chapters in the same folder that have both languages, nearest by name order first.
async function finishedChapters(viPath) {
  const [, folder, own] = /^(.*)[\\/]([^\\/]+)$/.exec(viPath);
  const names = (await fs.readdir(url(folder))).filter(name => /[._-]vi\.txt$/i.test(name) && !name.startsWith('.'));
  const key = name => name.toLowerCase().replace(/\d+/g, digits => digits.padStart(6, '0')); // chuong2 before chuong10
  const compare = (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  const before = names.filter(name => compare(name, own) < 0).sort((a, b) => compare(b, a));
  const after = names.filter(name => compare(name, own) > 0).sort(compare);
  const references = [];
  let size = 0;
  for (const name of [...before, ...after]) {
    const [vi, en] = [readText(`${folder}/${name}`), readText(englishPath(`${folder}/${name}`))];
    if (!vi || !en || size + vi.length + en.length > maxReference) continue;
    try { pairScripts(vi, en); } catch { continue; } // does not line up, so not finished
    size += vi.length + en.length;
    references.push({ name, vi, en });
  }
  return references;
}

function scriptFile(title, english, paragraphs) {
  return [title, ...english.map((text, index) => (paragraphs[index].dialogue ? '- ' : '') + text)].join('\n') + '\n';
}

module.exports = { englishPath, freePath, finishedChapters, scriptFile, readParagraphs };
