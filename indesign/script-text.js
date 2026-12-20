// Reads the two script files of a chapter (Vietnamese and English) and pairs them paragraph by
// paragraph. First line: the chapter title. A line starting with "-" is dialogue.

function readParagraphs(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n|\u2028|\u2029/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const [title = '', ...rest] = lines;
  return {
    title,
    paragraphs: rest.map(line => {
      const spoken = /^[-–—]\s*(?=\S)/.exec(line);
      return { text: spoken ? line.slice(spoken[0].length) : line, dialogue: Boolean(spoken) };
    }),
  };
}

// Never guesses: when the two languages do not line up, the user is told where to look.
function pairScripts(viText, enText) {
  const vi = readParagraphs(viText);
  const en = readParagraphs(enText);
  if (!vi.paragraphs.length || !en.paragraphs.length) throw new Error('File kịch bản cần dòng đầu là tiêu đề, các dòng sau là nội dung.');
  const count = Math.min(vi.paragraphs.length, en.paragraphs.length);
  let odd = -1;
  for (let i = 0; i < count && odd < 0; i++) {
    if (vi.paragraphs[i].dialogue !== en.paragraphs[i].dialogue) odd = i;
  }
  const near = odd < 0 ? '' : ` Chỗ lệch đầu tiên có thể ở đoạn ${odd + 1}: “${vi.paragraphs[odd].text.slice(0, 50)}…” / “${en.paragraphs[odd].text.slice(0, 50)}…”.`;
  if (vi.paragraphs.length !== en.paragraphs.length) {
    throw new Error(`Tiếng Việt có ${vi.paragraphs.length} đoạn, tiếng Anh có ${en.paragraphs.length} đoạn. Hai file cần khớp từng đoạn.` + near);
  }
  return {
    title: { vi: vi.title, en: en.title },
    pairs: vi.paragraphs.map((paragraph, index) => ({ vi: paragraph, en: en.paragraphs[index] })),
    warning: near ? 'Lời dẫn/lời thoại không giống nhau giữa hai ngôn ngữ.' + near : '',
  };
}

module.exports = { readParagraphs, pairScripts };
