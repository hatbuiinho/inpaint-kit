// What the chapter's director decided for a spread: { size, angle, light, feeling, own }. own: set by the user,
// the AI leaves it alone. The ids are those of direction.mjs.
const sizes = {
  'mien-man': ['Toàn cảnh rộng', 'vast shot, people small in the place'], 'toan-canh': ['Toàn cảnh', 'wide shot, whole bodies and the place'],
  'trung-canh': ['Trung cảnh', 'medium shot'], 'can-canh': ['Cận cảnh', 'close shot, a face or shoulders fill the scene'], 'dac-ta': ['Đặc tả', 'detail: hands, feet, a thing or a shadow'],
};
const angles = {
  'ngang-mat': ['Ngang mắt', 'at eye level'], cao: ['Từ trên cao', 'looking down from a height'], 'thang-dung': ['Thẳng từ trên', 'straight from above'],
  thap: ['Từ dưới lên', 'from low, looking up'], 'qua-vai': ['Qua vai', "over somebody's shoulder"], 'sau-lung': ['Từ sau lưng', 'from behind'],
};
const name = (list, id) => (list[id] ? list[id][0] : '?');

// For the prompts.
const words = ({ size, angle, light, feeling }) => [
  sizes[size] && angles[angle] ? `Distance and camera: ${sizes[size][1]}, ${angles[angle][1]}.` : '', light ? `Light: ${light}` : '', feeling ? `Feeling: ${feeling}` : '',
].filter(Boolean).join('\n').slice(0, 600);

const label = one => `${name(sizes, one.size)} · ${name(angles, one.angle)}`;

// Where the sequence stands still. list: [{ number, direction }] in the order of the book, without those that
// have no direction. Returns [{ number, text }].
function monotony(list) {
  const found = [];
  let run = 1;
  list.forEach(({ number, direction }, index) => {
    const before = index && list[index - 1].direction;
    run = before && before.size === direction.size ? run + 1 : 1;
    if (before && before.size === direction.size && before.angle === direction.angle) found.push({ number, text: `Đôi ${list[index - 1].number} và ${number} cùng ${label(direction).toLowerCase()}. Nên đổi một trang.` });
    else if (run === 3) found.push({ number, text: `Đôi ${list[index - 2].number}–${number}: ba trang liền cùng ${name(sizes, direction.size).toLowerCase()}. Nên đổi một trang.` });
  });
  if (list.length >= 8) {
    const count = (...ids) => list.filter(({ direction }) => ids.includes(direction.size)).length;
    if (!count('can-canh', 'dac-ta')) found.push({ number: 0, text: 'Cả chương chưa có cận cảnh hay đặc tả nào.' });
    if (!count('mien-man')) found.push({ number: 0, text: 'Cả chương chưa có toàn cảnh rộng nào để mở không gian.' });
    const level = list.filter(({ direction }) => direction.angle === 'ngang-mat').length;
    if (level > list.length / 2) found.push({ number: 0, text: `${level}/${list.length} trang nhìn ngang mắt. Nên đổi góc máy vài trang.` });
  }
  return found;
}

const after = (list, id) => { const ids = Object.keys(list); return ids[(ids.indexOf(id) + 1) % ids.length]; };
const nextSize = id => after(sizes, id);
const nextAngle = id => after(angles, id);

module.exports = { sizes, angles, words, label, monotony, nextSize, nextAngle };
