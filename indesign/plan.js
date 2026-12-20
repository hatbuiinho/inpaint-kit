// The page plan: which paragraphs go on which spread, and with which template. No InDesign here.
// A spread is { from, to, layout, dark, scenes: [{ side, description, characters }], weight, why };
// dark names the pages whose text is white: khong, trai, phai, ca-hai;
// from/to count paragraphs from 1. A picture without text ("tran-hinh") has from = to = 0.

const { book } = require('./book.js');
const { layouts, rhythm } = book;

// side: "trai" (Vietnamese) or "phai" (English). Plans of the first version kept true or false.
const isDark = (spread, side) => spread.dark === true || spread.dark === 'ca-hai' || spread.dark === side;

// heights[i]: { vi, en }, what paragraph i + 1 needs in points. The longer page decides.
function textHeight(spread, heights) {
  const sum = { vi: 0, en: 0 };
  for (let i = spread.from; spread.from && i <= spread.to; i++) {
    sum.vi += heights[i - 1].vi;
    sum.en += heights[i - 1].en;
  }
  return Math.max(sum.vi, sum.en);
}

// What a page really takes: "capacity" is rounded, and a hair more text needs no other page.
const capacityOf = id => (layouts[id].capacity ? layouts[id].capacity + book.slack : 0);

// Text that runs around figures has to reach them, by about two lines. Shorter, it stands above as in "Một cảnh
// rộng", only that the picture is held to one spot.
const reachesFigures = (id, height) => !book.figures[id] || layouts[id].top + height >= Math.min(...book.figures[id].map(({ top }) => top)) + 30;

// On which page the one large figure stands, as the way its text runs: trai, phai or hai-ben. '' for a template
// that leaves no choice. The user chooses; until then the page of the scene with one or two people.
function leadSide(spread) {
  const { leads, sides } = layouts[spread.layout];
  if (!leads) return '';
  if (leads.includes(spread.lead)) return spread.lead;
  if (!sides) return 'trai';
  const few = (spread.scenes || []).filter(({ characters = [] }) => characters.length === 1 || characters.length === 2);
  return few.length === 1 && few[0].side === 'trai' ? 'trai' : 'phai';
}
// The places of the figures that the text of this spread runs around.
function figuresOf(spread) {
  const side = leadSide(spread);
  return (book.figures[spread.layout] || []).filter(({ page }) => !side || side === 'hai-ben' || page === side);
}

// How much of the page is free of text, in percent. Around figures: what they and the ground at their side get.
function shareOf(id, height) {
  const { top, sides, foot } = layouts[id];
  if (book.figures[id] && reachesFigures(id, height)) return Math.max(34, (id === 'nhan-vat' ? 46 : 42) - Math.max(0, height - 290) * 0.06);
  if (id === 'tran-hinh') return 100;
  if (sides) return Math.max(40, 100 - (48 + height) / book.page.height * 100);
  if (foot) return Math.max(0, (foot - height) / book.page.height * 100);
  if (id === 'chu-duoi') return top / book.page.height * 100;
  return Math.max(0, 100 - (top + height) / book.page.height * 100);
}

// The height of text that leaves an important picture enough of the page.
function roomyCapacity(id) {
  const { capacity, picture, opening, top, sides, foot } = layouts[id];
  if (!picture || opening || sides || foot || id === 'chu-duoi' || !capacity) return capacity;
  return Math.min(capacity, Math.floor(book.page.height * (1 - book.importantPicture) - top));
}
const isCalm = spread => Boolean(layouts[spread.layout] && layouts[spread.layout].calm);
const isPictured = spread => Boolean(spread && layouts[spread.layout] && layouts[spread.layout].picture && !layouts[spread.layout].calm && !layouts[spread.layout].sides);
// The spreads whose picture a calm ground can go on from, the one to use first; "like" is the user's choice.
const besides = (spreads, index) => [index - 1, index + 1].filter(at => isPictured(spreads[at]))
  .sort((one, two) => (spreads[index].like === 'sau' ? two - one : one - two));

// Two scenes of their own on one spread, each in its frame: scenes[0] left, scenes[1] right, each with its card.
const isPair = spread => Boolean(layouts[spread.layout] && (layouts[spread.layout].sides || []).length === 2);
const pairLayouts = ['so-le', 'hai-canh']; // those the program takes by itself, the others are chosen by hand
const cardIds = spread => [spread.card, ...(spread.scenes || []).map(({ card }) => card)].filter(Boolean);
// A card is in one place only.
function dropCard(spreads, id) {
  for (const spread of spreads) {
    if (spread.card === id) delete spread.card;
    for (const scene of spread.scenes || []) if (scene.card === id) delete scene.card;
  }
}

// Some templates hold two or three pictures, every other one a single picture over both pages.
function scenesOf(spread) {
  const all = spread.scenes || [];
  const { sides } = layouts[spread.layout];
  if (!sides) {
    if (all.length === 1 && all[0].side === 'ca-hai') return all;
    const texts = all.map(scene => scene.description).filter(Boolean);
    return [{ side: 'ca-hai', description: [...new Set(texts)].join(' '), characters: [...new Set(all.flatMap(scene => scene.characters))] }];
  }
  return sides.map((side, index) => all.find(scene => scene.side === side)
    || (all[index] && all[index].side === 'ca-hai' ? { ...all[index], side } : { side, description: '', characters: [] }));
}

// The second picture that a spread with one card takes, in the order of the story.
function pairUp(spreads, index, id, cards, layout) {
  const spread = spreads[index];
  const first = spread.card;
  dropCard(spreads, id);
  setLayout(spreads, index, layout);
  const at = one => (cards.find(card => card.id === one) || { at: 0 }).at;
  const other = { description: '', characters: [], card: id };
  const [own] = spread.scenes;
  spread.scenes = (at(id) < at(first) ? [other, own] : [own, other]).map((scene, side) => ({ ...scene, side: layouts[layout].sides[side] }));
}

const calmWords = 'Nền của chính nơi có trang hình bên cạnh, cùng giờ, cùng ánh sáng: chỉ mặt tường, trời, sương hay mặt nước. Không có người, không có vật gì nổi bật.';
// Another template for a spread. Text alone and a calm ground have no card and nobody in them; the moment
// that was there is kept in "before", its card is free, and both come back with the next template.
function setLayout(spreads, index, id) {
  const spread = spreads[index];
  const was = layouts[spread.layout];
  const next = layouts[id];
  const shows = layout => layout.picture && !layout.calm;
  spread.layout = id;
  if (!(next.leads || []).includes(spread.lead)) delete spread.lead;
  if (shows(was) && !shows(next)) {
    const { scenes = [], dark = 'khong', card } = spread;
    Object.assign(spread, { before: { scenes, dark, sides: Boolean(was.sides), ...(card ? { card } : {}) }, scenes: [], dark: 'khong' });
    delete spread.card;
  }
  if (next.calm && !was.calm) {
    const [beside] = besides(spreads, index);
    const dark = beside !== undefined && isDark(spreads[beside], 'trai') && isDark(spreads[beside], 'phai');
    Object.assign(spread, { dark: dark ? 'ca-hai' : 'khong', scenes: [{ side: 'ca-hai', description: calmWords, characters: [] }] });
  } else if (!next.picture) Object.assign(spread, { scenes: [], dark: 'khong' });
  if (!next.calm) delete spread.like;
  if (!shows(next)) return;
  let pair = Boolean(was.sides);
  if (!shows(was)) {
    const { scenes = [], dark = 'khong', card, sides = false } = spread.before || {};
    const free = one => !spreads.some(other => other !== spread && cardIds(other).includes(one));
    Object.assign(spread, { scenes: scenes.map(({ card: one, ...scene }) => ({ ...scene, ...(one && free(one) ? { card: one } : {}) })), dark });
    if (card && free(card)) spread.card = card;
    delete spread.before;
    pair = sides;
  }
  if (pair && !next.sides && cardIds(spread).length) { // one of the two goes on, the other card is free again
    const [{ card, ...scene }] = [...spread.scenes].sort((one, two) => Boolean(two.card) - Boolean(one.card));
    Object.assign(spread, { card, scenes: [{ ...scene, side: 'ca-hai' }] });
    return;
  }
  spread.scenes = scenesOf(spread);
  if (next.sides && spread.card) {
    spread.scenes[0] = { ...spread.scenes[0], card: spread.card };
    spread.dark = 'khong';
    delete spread.card;
  }
}

// cards: those of the storyboard, for their priority.
function isImportant(spread, cards = []) {
  if (!layouts[spread.layout] || !layouts[spread.layout].picture) return false;
  const card = cards.find(({ id }) => id === spread.card);
  return card ? Boolean(card.hero) || card.priority === 'A' : spread.weight === 'then-chot';
}
const limitOf = (spread, cards) => (isImportant(spread, cards) ? roomyCapacity(spread.layout) : layouts[spread.layout].capacity);

// What the user has said to leave as it is; it counts until template or text of the spread change.
const keepMark = (spread, kind) => [kind, spread.layout, spread.from, spread.to].join(' ');
const keep = (spread, kind) => { spread.kept = [...(spread.kept || []), keepMark(spread, kind)]; };

// Whether the eye meets the same page again. shots: what the director gave each spread, where there is one.
function alike(one, other) {
  if (one.layout !== other.layout || layouts[one.layout].calm) return false;
  if (!layouts[one.layout].picture) return true;
  return Math.abs(one.share - other.share) <= rhythm.alike && !(one.shot && other.shot && one.shot.size !== other.shot.size);
}

// The size of the shot, where it speaks against a large figure with the text around it: what the user has set for
// the spread comes first, else the card. Returns the words for it, '' when a large figure is fine.
const sizeNames = { 'mien-man': 'Miên man', 'toan-canh': 'Toàn cảnh', 'dac-ta': 'Đặc tả' };
function smallPeople(card, shot) {
  if (shot && shot.own) return sizeNames[shot.size] || '';
  const [words] = ((card && card.camera) || '').normalize('NFC').trim().split(/\s*[,·:;.–(+]/);
  return /^(cực |đại )?(toàn|viễn|đại) cảnh|^đặc tả|^tĩnh vật/i.test(words) ? words : '';
}
// For the automatic division: a medium wide shot shows too many people and too much of the place as well.
const wideCard = card => Boolean(smallPeople(card)) || /^[^,·:;.–(+]*rộng/i.test(((card && card.camera) || '').normalize('NFC'));
// The template whose figure the painter has to be told of: 'nhan-vat' or 'hai-goc', and for "mot-goc" the page it
// stands on. The card keeps its size of the shot, so a wide one gets none; checkPlan() says so. Two scenes on one
// spread are told page by page instead, see pairPages() of draw-plan.js.
const leadOf = (spread, card, shot) => (book.figures[spread.layout] && !layouts[spread.layout].sides && !smallPeople(card, shot) ? leadSide(spread) || spread.layout : '');

// Returns [{ index, text, fatal?, kind?, kept? }]. fatal: can not be laid out; with a kind it is only a remark on
// how the pages look, and kept says that the user wants it so. shots[index]: { size } of direction.js.
function checkPlan(spreads, heights, cards = [], shots = []) {
  const problems = [];
  const remark = (index, kind, text) => problems.push({ index, kind, text, kept: (spreads[index].kept || []).includes(keepMark(spreads[index], kind)) });
  let next = 1;
  let run = []; // the last spreads that all look alike
  let dense = 0; // spreads in a row full of text
  spreads.forEach((spread, index) => {
    const layout = Object.prototype.hasOwnProperty.call(layouts, spread.layout) ? layouts[spread.layout] : null;
    const name = 'Trang đôi ' + (index + 1);
    if (!layout) { problems.push({ index, fatal: true, text: name + ': không có template “' + spread.layout + '”.' }); return; }
    if (spread.layout === 'tran-hinh') {
      if (spread.from || spread.to) problems.push({ index, fatal: true, text: name + ': tràn hình thì không có chữ.' });
    } else {
      if (spread.from !== next || !(spread.to >= spread.from) || spread.to > heights.length) {
        problems.push({ index, fatal: true, text: `${name}: cần bắt đầu từ đoạn ${next}, đang là ${spread.from}–${spread.to}.` });
      }
      next = spread.to + 1;
      const height = textHeight(spread, heights);
      if (height > capacityOf(spread.layout)) problems.push({ index, text: `${name}: chữ cao ${Math.round(height)}, template “${layout.name}” chứa ${layout.capacity}.` });
      else if (height > limitOf(spread, cards) + book.slack && !(book.figures[spread.layout] && shareOf(spread.layout, height) >= book.importantPicture * 100)) {
        const left = Math.round(shareOf(spread.layout, height));
        remark(index, 'narrow', `${name}: cảnh quan trọng chỉ còn khoảng ${Math.max(0, left)}% trang cho hình, nên từ ${Math.round(book.importantPicture * 100)}%. ${spread.from === spread.to ? 'Trang chỉ có một đoạn dài, nên đưa hình sang trang riêng ngay sau.' : 'Hãy chuyển bớt đoạn sang trang bên cạnh, hoặc đưa hình sang trang riêng.'}`);
      }
    }
    if (book.figures[spread.layout] && spread.from && !reachesFigures(spread.layout, textHeight(spread, heights))) {
      remark(index, 'idle', `${name}: chữ ngắn, chưa xuống tới nhân vật nên không ôm được. Kiểu “${layout.name}” hợp trang nhiều chữ; ở đây nên dùng “${layouts[layout.sides ? 'hai-canh' : 'canh-rong'].name}”.`);
    }
    const small = book.figures[spread.layout] && spread.from ? smallPeople(cards.find(({ id }) => id === spread.card), shots[index]) : '';
    if (small && !problems.some(one => one.index === index && one.kind === 'idle')) {
      const fits = textHeight(spread, heights) <= capacityOf('canh-rong');
      remark(index, 'small', `${name}: cỡ cảnh là “${small}”, còn kiểu “${layout.name}” cần người đứng gần và lớn để chữ ôm theo. Panel giữ cỡ cảnh, nên chữ có thể không có gì để ôm. ${fits ? `Nên dùng “${layouts['canh-rong'].name}”.` : 'Chữ dài hơn một cảnh rộng chứa được, nên chuyển bớt đoạn hoặc đưa hình sang trang riêng.'}`);
      problems[problems.length - 1].wide = fits;
    }
    if (book.figures[spread.layout] && spread.from && textHeight(spread, heights) > book.besideFigure + book.slack && !small) {
      const fits = textHeight(spread, heights) <= capacityOf(isPair(spread) ? 'hai-canh' : 'canh-rong');
      remark(index, 'tight', `${name}: chữ dài so với kiểu “${layout.name}”, AI vẽ nhân vật to hơn một chút là hết chỗ chữ. Nên chuyển bớt đoạn sang trang khác, hoặc đưa hình sang trang riêng.`);
      problems[problems.length - 1].wide = fits;
    }
    const strip = layout.picture && !layout.calm && !layout.old && !layout.sides && !book.figures[spread.layout] && spread.from ? Math.round(shareOf(spread.layout, textHeight(spread, heights))) : 100;
    if (strip < 25 && !problems.some(one => one.index === index && one.kind === 'narrow')) {
      remark(index, 'strip', `${name}: chữ dài nên hình chỉ còn một dải thấp, khoảng ${Math.max(0, strip)}% trang. Cảnh trung, cảnh cận ở đây sẽ chạm chữ. Nên chuyển bớt đoạn, hoặc đưa hình sang trang riêng để giữ cỡ cảnh.`);
    }
    const squeezed = isPair(spread) ? cards.filter(({ id, hero, priority }) => (hero || priority === 'A') && cardIds(spread).includes(id)).map(({ id }) => id) : [];
    if (squeezed.length) remark(index, 'pair', `${name}: ${squeezed.join(' và ')} là cảnh quan trọng, ở đây chỉ được một góc trang. Nên cho cảnh này trang riêng.`);
    if (layout.calm && !besides(spreads, index).length) remark(index, 'calm', `${name}: nền tĩnh cần một trang hình ngay trước hoặc ngay sau để nối màu và ánh sáng. Hãy chọn kiểu Chỉ chữ.`);
    if (Boolean(layout.opening) !== (index === 0)) problems.push({ index, text: name + ': “Mở chương” chỉ dùng cho trang đôi đầu tiên.' });
    const look = { layout: spread.layout, share: shareOf(spread.layout, textHeight(spread, heights)), shot: shots[index] };
    while (run.length && !run.every(one => alike(one, look))) run.shift();
    run.push(look);
    dense = textHeight(spread, heights) >= rhythm.dense ? dense + 1 : 0;
    if (run.length === rhythm.sameLayout) {
      const range = `Trang đôi ${index + 2 - run.length}–${index + 1}`;
      remark(index, 'same', !layout.picture ? `${range}: ${run.length} trang liền chỉ có chữ. Có thể thêm một hình, hoặc để vậy nếu đoạn này cần đọc liền mạch.`
        : `${range} trông gần giống nhau: cùng kiểu trang, hình lớn gần bằng nhau${look.shot ? ', cùng cỡ cảnh. Đổi cỡ cảnh của một trang ở mục Đạo diễn là đủ' : '. Khi đạo diễn hoặc vẽ, cho một trang cỡ cảnh khác hẳn'}, không cần đổi kiểu trang.`);
      dense = 0; // one remark per run is enough
    } else if (dense === rhythm.denseRun) {
      remark(index, 'dense', `${name}: đã ${dense} trang đôi liền dày chữ. Nên có một trang thoáng cho mắt nghỉ.`);
    }
  });
  if (next !== heights.length + 1) problems.push({ index: spreads.length - 1, fatal: true, text: `Kế hoạch dừng ở đoạn ${next - 1}/${heights.length}.` });
  return problems;
}

// The words stay on a page of text, the picture takes the spread after it, with its card and what was drawn.
function ownPage(spreads, index) {
  const { from, to, at, built, ...shown } = spreads[index];
  const words = { from, to, layout: 'chi-chu', dark: 'khong', scenes: [], weight: 'chuyen-tiep', why: '', ...(at ? { at } : {}), ...(built ? { built } : {}) };
  return [...spreads.slice(0, index), words, { ...shown, from: 0, to: 0, layout: 'tran-hinh' }, ...spreads.slice(index + 1)];
}

// A first division without AI: fill pages up, alternating picture and text spreads.
function draftPlan(heights) {
  const spreads = [];
  const rhythm = ['canh-rong', 'canh-rong', 'chi-chu', 'nhan-vat'];
  for (let next = 1; next <= heights.length;) {
    const layout = spreads.length ? rhythm[(spreads.length - 1) % rhythm.length] : 'mo-chuong';
    let to = next;
    while (to < heights.length && textHeight({ from: next, to: to + 1 }, heights) <= layouts[layout].capacity) to++;
    spreads.push({ from: next, to, layout, dark: 'khong', scenes: [] });
    next = to + 1;
  }
  return spreads;
}

module.exports = { leadSide, figuresOf, wideCard, leadOf, reachesFigures, layouts, isDark, textHeight, capacityOf, roomyCapacity, isImportant, isCalm, besides, isPair, pairLayouts, cardIds, dropCard, scenesOf, pairUp, setLayout, shareOf, alike, keep, checkPlan, ownPage, draftPlan };
