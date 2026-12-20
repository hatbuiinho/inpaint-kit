import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { linesOf, readCards } from '../storyboard.mjs';
import { checkLayoutRequest, layoutPrompt, readLayout } from '../layout.mjs';

const require = createRequire(import.meta.url);
const { fields, fieldOf, setField, locate, place, promptOf, peopleOf, forPlanning, dress } = require('../indesign/storyboard.js');
const { layouts } = require('../indesign/plan.js');

const paragraph = text => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const row = (label, ...texts) => `<w:tr><w:tc>${paragraph(label)}</w:tc><w:tc>${texts.map(paragraph).join('')}</w:tc></w:tr>`;
const word = [
  paragraph('T9-C2-H01 · CHÍNH'), paragraph('Tóm tắt trong bảng tổng thể'),
  paragraph(' T9-C2-H01  ·  CHÍNH  ·  ★ Bà cụ che ngọn đèn'),
  '<w:tbl>', row('Chức năng', 'Ảnh chủ'), row('Điểm → ưu tiên', 'Đạo lý ★★★ → Ưu tiên A'), row('Thông điệp', 'Giữ lửa &amp; giữ lòng'),
  row('① Nguồn – tiểu thuyết', 'Gió lùa qua vách, bà cụ khum tay che ngọn đèn dầu.', '– Đừng tắt nhé.'), row('① Nguồn – kịch bản gốc', '9.001: Bà cụ che đèn.'),
  row('② Khoảnh khắc', '"bà cụ khum tay che ngọn đèn"'), row('③ Bối cảnh', 'Đêm · BG03b · trong chòi (gợi ý – Thầy duyệt)'),
  row('④ Nhân vật – tư thế – vị trí', '▸ Bà cụ Lan (NV07) – NGỒI bên bàn.', '▸ Thợ (QC-THO) – đứng xa.'), row('⑤ Điện ảnh', 'Cận trung.'),
  row('⑥ Chữ trên hình', 'bóng thoại'), row('⑦ Nối cảnh', '← C1-H07 (nắng nhạt) · → P01.'), row('⑧ Tôn kính / cần tránh', 'Không hào quang; không đặt bóng thoại lên mặt.'), row('⑨ Tham chiếu AI', 'NV07'), '</w:tbl>',
  paragraph(' T9-C2-P01  ·  PHỤ  ·  Mưa trên mái'), '<w:tbl>', row('① Nguồn – tiểu thuyết', 'Ngoài kia mưa vẫn trút xuống mái lá suốt đêm dài.'), row('② Khoảnh khắc', 'Mưa trút.'), '</w:tbl>',
  paragraph('PHẦN 5 · CẦN THẦY XÁC NHẬN'), paragraph('Giữ hay bỏ?'),
].join('');
const cards = readCards(linesOf(word));
const texts = ['Trời sập tối từ lâu.', 'Gió lùa qua vách, bà cụ khum bàn tay che ngọn đèn dầu.', 'Đừng tắt nhé.', 'Ngoài kia mưa vẫn trút xuống mái lá suốt đêm dài.'];

test('cards are read from the Word file, not its overview or questions', () => {
  assert.deepEqual(cards.map(({ id, priority, hero, main }) => [id, priority, hero, main]), [['H01', 'A', true, true], ['P01', 'C', false, false]]);
  assert.equal(cards[0].message, 'Giữ lửa & giữ lòng');
  assert.deepEqual(cards[0].source, ['Gió lùa qua vách, bà cụ khum tay che ngọn đèn dầu.', '– Đừng tắt nhé.']);
  assert.doesNotMatch(JSON.stringify(cards), /Giữ hay bỏ|Tóm tắt trong bảng/);
});

test('a card without table borders, written as headings, is read too', () => {
  const [card] = readCards(['### T53-C1-H11b · [CHÍNH] Tên hình', '**Thông điệp:** Ý', '**② Khoảnh khắc:** Một thời điểm', '**③ Bối cảnh:** Sáng']);
  assert.deepEqual([card.id, card.title, card.message, card.moment, card.setting], ['H11b', 'Tên hình', 'Ý', 'Một thời điểm', 'Sáng']);
});

test('what comes before and after a picture is read, and kept out of its prompt', () => {
  assert.equal(cards[0].link, '← C1-H07 (nắng nhạt) · → P01.');
  assert.equal(cards[0].camera, 'Cận trung.');
  assert.doesNotMatch(promptOf(cards[0]), /nắng nhạt/);
});

test('every field of a card can be changed and goes into the prompt', () => {
  const card = JSON.parse(JSON.stringify(cards[0]));
  for (const [field] of fields) setField(card, field, 'Mới ' + field);
  assert.deepEqual(fields.map(([field]) => fieldOf(card, field)), fields.map(([field]) => 'Mới ' + field));
  for (const [field] of fields.filter(([name]) => name !== 'link')) assert.match(promptOf(card), new RegExp('Mới ' + field));
});

test('cards find their paragraphs, also when a word was corrected since', () => {
  assert.deepEqual(locate(cards, texts).map(({ from, at, to }) => [from, at, to]), [[2, 2, 2], [4, 4, 4]]);
  assert.deepEqual(locate(cards, ['Một chuyện khác hẳn.']).map(card => card.at), [0, 0]);
});

test('the prompt leaves out codes, remarks and what is printed as text', () => {
  const prompt = promptOf(cards[0]);
  assert.match(prompt, /Bối cảnh: Đêm · trong chòi/);
  assert.match(prompt, /Tránh: Không hào quang\./);
  assert.doesNotMatch(prompt, /NV07|BG03|QC-|Thầy|bóng thoại/);
  assert.deepEqual(peopleOf(cards[0]), ['Bà cụ Lan']);
});

test('pictures get the strongest card of their text; the rest is reported', () => {
  const located = locate(cards, texts);
  const spread = (from, to, layout, more) => ({ from, to, layout, dark: 'khong', scenes: [], ...more });
  const one = [spread(1, 4, 'canh-rong')];
  assert.deepEqual(place(located, one, layouts).map(card => card.id), ['P01']);
  assert.equal(one[0].card, 'H01');
  const two = [spread(1, 4, 'canh-rong'), spread(0, 0, 'tran-hinh')];
  assert.equal(place(located, two, layouts).length, 0);
  assert.deepEqual(two.map(item => item.card), ['P01', 'H01']);
  const text = [spread(1, 4, 'chi-chu', { card: 'H01' })];
  assert.equal(place(located, text, layouts).length, 2);
  assert.equal(text[0].card, undefined);
  one[0].scenes = [{ side: 'ca-hai', description: 'Có sẵn', characters: ['cụ Lan'] }];
  dress(one[0], located[0]);
  assert.deepEqual(one[0].scenes[0], { side: 'ca-hai', description: 'Có sẵn', characters: ['cụ Lan'] });
});

test('the planner sees the cards and may give each only once, to one picture', () => {
  const payload = { paragraphs: texts.map(text => ({ text })), storyboard: forPlanning(locate(cards, texts)) };
  checkLayoutRequest(payload);
  assert.match(layoutPrompt(payload), /## H01 · priority A · hero · at 2 \(retells 2–2\)/);
  const picture = card => ({ card, at: 2, from: 2, to: 2, weight: 'dang-ve', room: 'vua', alone: false, layouts: ['canh-rong'], reason: '', dark: 'khong', scenes: [{ side: 'ca-hai', description: 'Sân', characters: [] }] });
  const { pictures } = readLayout(JSON.stringify({ together: [], turns: [], links: [], pictures: [picture('H01'), picture('H01'), picture('H99')] }), payload);
  assert.deepEqual(pictures.map(one => one.card).sort(), payload.storyboard.map(card => card.id).sort());
  assert.equal(pictures.find(one => one.card === 'H01').scenes[0].description, 'Sân');
  assert.throws(() => checkLayoutRequest({ ...payload, storyboard: [{ id: 'H01', text: '', at: 9 }] }), /Storyboard/);
});
