// The picture cards of a storyboard and the pages they belong to. No InDesign and no files here;
// the Connector reads the Word file (storyboard.mjs).
// A card: { id, title, main, hero, double, priority, source, message, moment, setting, people, camera,
// avoid } and, once the script is known, from/to (paragraphs it retells) and at (the one it shows).

const { namedIn } = require('./draw-plan.js');

const fold = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const share = (words, set) => (words.length ? words.filter(word => set.has(word)).length / words.length : 0);

// texts: the Vietnamese paragraphs. A paragraph corrected since the storyboard still counts when
// most of its words are the same. Cards that fit nowhere get at = 0.
function locate(cards, texts) {
  const paragraphs = texts.map(text => { const words = fold(text); return { words, key: words.join(' '), set: new Set(words) }; });
  let near = 0; // repeated lines ("Dạ.") belong to the place the storyboard has come to
  return cards.map(card => {
    const found = [];
    for (const line of card.source) {
      const words = fold(line);
      const key = words.join(' ');
      if (!words.length) continue;
      const all = paragraphs.flatMap((paragraph, index) => {
        const same = paragraph.key === key || (words.length > 4 && (` ${paragraph.key} `.includes(` ${key} `) || (paragraph.words.length > 4 && ` ${key} `.includes(` ${paragraph.key} `))));
        return same || (words.length > 7 && share(words, paragraph.set) > 0.75 && share(paragraph.words, new Set(words)) > 0.6) ? [index + 1] : [];
      });
      // A source line may hold several paragraphs, joined by " / ".
      const start = all.length ? all.reduce((best, one) => (Math.abs(one - near) < Math.abs(best - near) ? one : best)) : 0;
      if (start) { found.push({ at: start, sure: words.length > 4 }, ...all.filter(one => one !== start && key.includes(paragraphs[one - 1].key) && paragraphs[one - 1].words.length > 4).map(at => ({ at, sure: true }))); near = start; }
    }
    const sure = found.filter(one => one.sure);
    const places = (sure.length ? sure : found).map(one => one.at).sort((a, b) => a - b);
    if (!places.length) return { ...card, from: 0, to: 0, at: 0 };
    // What is quoted decides; otherwise the paragraph that shares most words with the moment.
    const quote = (/[“"]([^”"]{12,})[”"]/.exec(card.moment) || [])[1];
    const moment = [...new Set(fold(quote || card.moment))].filter(word => word.length > 2);
    const score = at => share(moment, paragraphs[at - 1].set) + (quote && paragraphs[at - 1].key.includes(fold(quote).join(' ')) ? 1 : 0);
    const at = places.reduce((best, one) => (score(one) > score(best) + 0.001 ? one : best));
    return { ...card, from: places[0], to: places[places.length - 1], at };
  });
}

// The spread with the text of a card: its index, or -1.
const homeOf = (card, spreads) => spreads.findIndex(spread => card.at && spread.from && spread.from <= card.at && spread.to >= card.at);
const rank = card => (card.hero ? 8 : 0) + (card.double ? 4 : 0) + ({ A: 3, B: 2, C: 1 }[card.priority] || 0) + (card.main ? 0.5 : 0);

// Gives every picture its card: those chosen already where the text still fits, then the strongest
// of each spread. A picture without text right after a spread takes the strongest one of it.
// Returns the cards that found no page.
function place(cards, spreads, layouts, { keep = true } = {}) {
  const usable = spread => layouts[spread.layout].picture && !layouts[spread.layout].sides && !layouts[spread.layout].calm;
  const textBefore = index => { let i = index; while (i >= 0 && !spreads[i].from) i--; return i; };
  const used = new Set();
  spreads.forEach((spread, index) => {
    for (const scene of spread.scenes || []) { // two cards on one spread were put together on purpose
      const own = keep && layouts[spread.layout].sides && cards.find(one => one.id === scene.card);
      if (own && !used.has(own.id) && homeOf(own, spreads) === textBefore(index)) used.add(own.id);
      else delete scene.card;
    }
    const card = keep && usable(spread) && cards.find(one => one.id === spread.card);
    if (card && !used.has(card.id) && homeOf(card, spreads) === textBefore(index)) used.add(card.id);
    else delete spread.card;
  });
  spreads.forEach((home, index) => {
    if (!home.from) return;
    const free = cards.filter(card => !used.has(card.id) && homeOf(card, spreads) === index).sort((a, b) => rank(b) - rank(a));
    const rooms = [];
    for (let i = index + 1; i < spreads.length && !spreads[i].from; i++) rooms.push(spreads[i]);
    for (const room of [...rooms, home]) {
      if (!usable(room) || room.card || !free.length) continue;
      room.card = free.shift().id;
      used.add(room.card);
    }
  });
  return left(cards, spreads);
}

const left = (cards, spreads) => cards.filter(card => !spreads.some(spread => spread.card === card.id || (spread.scenes || []).some(scene => scene.card === card.id)));

// Codes of the team and remarks to the teacher mean nothing to a painter.
const clean = text => text
  .replace(/\s*\((?:xem|gợi ý|ảnh đã có|cần duyệt)[^)]*\)/gi, '')
  .replace(/\s*\((?:(?:NV|QC|BG|ĐC|R|C\d+-)[\w\d-]*[\s,·/+–-]*)+\)/g, '')
  .replace(/(^|[\s·])(?:NV|QC|BG|ĐC)-?[\dA-ZĐ][\wĐ-]*\s*(?:·\s*|(?=[;,.]|$))/g, '$1')
  .replace(/^[▸•\-–\s]+/gm, '').replace(/ +([;,.])/g, '$1').replace(/[ \t]{2,}/g, ' ').replace(/·\s*·/g, '·').trim();

// For the box "Prompt hình": what the picture is, without the text to print on it.
function promptOf(card) {
  const part = (label, text) => (text && text.trim() ? `${label}: ${text.trim()}` : '');
  const avoid = (clean(card.avoid).match(/[^.;]+[.;]?/g) || []).filter(sentence => !/bóng thoại|chữ/i.test(sentence)).join('').trim().replace(/;$/, '.');
  return [
    part('Khoảnh khắc', clean(card.moment)), part('Điều cần cảm thấy', clean(card.message)), part('Bối cảnh', clean(card.setting)),
    card.people.length ? 'Nhân vật:\n' + card.people.map(clean).filter(Boolean).map(line => '- ' + line).join('\n') : '',
    part('Góc máy và ánh sáng', clean(card.camera)), part('Tránh', avoid),
  ].filter(Boolean).join('\n\n');
}

// What a card says about its picture, in the order it is read: [field, name].
const fields = [['moment', 'Khoảnh khắc'], ['message', 'Điều cần cảm thấy'], ['setting', 'Bối cảnh'], ['people', 'Nhân vật'], ['camera', 'Góc máy và ánh sáng'], ['avoid', 'Cần tránh'], ['link', 'Nối cảnh']];
const fieldOf = (card, field) => (field === 'people' ? card.people.join('\n') : card[field] || '');
const setField = (card, field, text) => { card[field] = field === 'people' ? text.split('\n').filter(line => line.trim()) : text; };

// Named people only, not the crowd: "▸ Đức bà Yasodhara (NV14) – ĐỨNG…".
const peopleOf = card => [...new Set(card.people.flatMap(line => (/^[▸•\-–—\s]*([^()–—]+?)\s*\(NV[^)]*\)/.exec(line) || []).slice(1)
  .map(name => name.split(/\s+lúc\s+|\s*\+\s*/)[0])))];

// A spread that has taken a card: the people to bring profiles for, and words where there were none.
function dress(spread, card) {
  const [scene = { description: '', characters: [] }] = spread.scenes;
  spread.scenes = [{ ...dressed(scene, card), side: 'ca-hai' }];
}
const dressed = (scene, card) => {
  const missing = peopleOf(card).filter(name => !namedIn(scene.characters.join(' '), [{ character: name }]).length);
  return { ...scene, description: scene.description || `${card.title}. ${clean(card.setting)}`, characters: [...scene.characters, ...missing] };
};
// The same for a spread with two pictures.
function dressPair(spread, cards) {
  spread.scenes = spread.scenes.map(scene => { const card = cards.find(({ id }) => id === scene.card); return card ? dressed(scene, card) : scene; });
}

// What the AI needs to divide the pages.
const forPlanning = cards => cards.filter(card => card.at).map(({ id, title, main, hero, double, priority, from, to, at, ...card }) => ({ id, title, main, hero, double, priority, from, to, at, text: promptOf(card).slice(0, 1500) }));

// A card as a picture for arrange.js, when no AI has read the chapter.
const asPicture = card => ({
  card: card.id, at: card.at, from: card.from || card.at, to: card.to || card.at, weight: 'dang-ve', room: 'vua', alone: Boolean(card.hero),
  layouts: card.hero || card.double ? ['canh-lon', 'canh-rong'] : ['canh-rong', 'canh-lon'], reason: '', dark: 'khong', scenes: [{ side: 'ca-hai', description: '', characters: [] }],
});

module.exports = { asPicture, fields, fieldOf, setField, dress, dressPair, locate, homeOf, place, left, promptOf, peopleOf, forPlanning };
