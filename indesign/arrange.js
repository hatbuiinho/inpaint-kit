// Divides a chapter into spreads. The AI (layout.mjs) tells what belongs together, where the story turns
// and which moments deserve a picture; here every possible division is weighed with the measured text, and
// the best one for the whole chapter wins. No InDesign and no AI here.
const { book } = require('./book.js');
const { layouts, textHeight, capacityOf, shareOf, reachesFigures, alike, isDark, besides, pairLayouts } = require('./plan.js');

// What speaks against a spread, in points. Lower is better; only the proportions count.
const cost = {
  spread: 13, // every spread must be worth its paper
  overflow: 400, // only a paragraph longer than any page
  // a picture that finds no page, by its rank
  missing: { hero: 400, cao: 160, vua: 45, nhe: 14, card: 28 }, // card: a light one that the team has asked for
  // each percent of the page that a picture has less than it wants
  narrow: { hero: 2.5, cao: 2, vua: 1, nhe: 0.6 },
  cramped: 3, // each percent more under this share, for the important ones
  foreign: 0.09, // each point of text beside a picture that speaks of something else
  apart: 0.02, // each point of text that belongs to the picture and stands elsewhere
  cutRun: 45, cutSpeech: 90, plainBreak: 7, turn: { manh: -6, vua: 0 },
  turnInside: 5, // a strong turn in the middle of a spread with a picture
  thinText: 80, // an empty page of text; less when a picture without text follows
  silent: { alone: 12, other: 45 }, // a picture without text: for what can do without words or finds no room beside them, else only in need
  silentAgain: 15, // another one fewer than five spreads later
  lowBand: 4, // long text above one or two people, who could stand between its lines
  otherLayout: 6, secondLayout: 2,
  pair: 10, // two light scenes share a spread; must be worth it, as each gets only a corner
  sameLayout: 12, textRun: [0, 6, 18, 40], // the third spread that looks like the two before; spreads of text in a row
  plainInKeyChapter: 10,
  dense: 8, // a fourth spread full of text
};
// The share of the page a picture wants below (or above) the text, in percent.
const wish = { hero: 66, cao: 48, vua: 38, nhe: 28 };
const least = { hero: book.importantPicture * 100, cao: book.importantPicture * 100 }; // what checkPlan() remarks on
const roomWish = { lon: 60, vua: 0, nhe: 0 };

const mostBeside = book.besideFigure;

const missingCost = picture => Math.max(cost.missing[rankOf(picture)], picture.card ? cost.missing.card : 0);
const rankOf = picture => (picture.hero ? 'hero' : picture.priority === 'A' || picture.weight === 'then-chot' ? 'cao'
  : picture.priority === 'C' || (!picture.priority && picture.weight === 'chuyen-tiep') ? 'nhe' : 'vua');

// paragraphs: [{ dialogue, text }] Vietnamese, heights: [{ vi, en }].
// pictures: what layout.mjs returns, with priority, hero and double of their cards.
// pairs: [{ left, right, side, reason }], ids of two cards whose scenes belong together.
// grounds: [{ from, to, ground }], stretches in one place whose mood should go on behind the text.
// Returns the spreads of a plan. target: how many are wanted, 0 for no wish.
function arrange({ grounds = [], ...chapter }) {
  return layGrounds(best(chapter), grounds, chapter);
}

function best({ paragraphs, heights, pictures = [], together = [], turns = [], pairs = [], key = false, target = 0 }) {
  const couples = pairs.map(pair => ({ ...pair, both: [pair.left, pair.right].map(id => pictures.find(({ card }) => card === id)) }))
    .filter(({ both }) => both.every(one => one && !several(one) && !['hero', 'cao'].includes(rankOf(one))));
  if (!target) return divide(cost.spread).spreads;
  // A dearer or cheaper spread makes fewer or more of them.
  let best = null;
  for (const price of [13, 18, 25, 35, 55, 85, 130, 6, -3, -14, -25, -40, -60, -90]) {
    const one = divide(price);
    const away = Math.abs(one.spreads.length - target);
    if (!best || away < best.away) best = { ...one, away };
    if (!away) break;
  }
  return best.spreads;

  function divide(price) {
    const total = heights.length;
    const breaks = breakCosts(paragraphs, together, turns);
    const strong = new Set(turns.filter(({ strength }) => strength === 'manh').map(({ after }) => after));
    const states = Array.from({ length: total + 1 }, () => new Map()); // by the paragraph reached
    states[0].set('', { sum: 0, layout: '', share: 0, same: 0, plain: 0, dense: 0, since: 9, before: null, made: [] });
    for (let last = 0; last < total; last++) {
      if (!states[last].size) continue;
      const from = last + 1;
      for (let to = from; to <= total; to++) {
        const options = spreadsFor(from, to, { strong, price });
        if (!options.length) break; // the text fits nowhere, more of it neither
        for (const option of options) for (const state of states[last].values()) {
          const next = follow(state, option, breaks[to] || 0);
          const name = [next.layout, Math.round(next.share / 5), next.same, next.plain, next.dense, next.since].join();
          const known = states[to].get(name);
          if (!known || next.sum < known.sum) states[to].set(name, next);
        }
      }
    }
    let end = [...states[total].values()].reduce((one, other) => (other.sum < one.sum ? other : one));
    const { sum } = end;
    const spreads = [];
    for (; end.before; end = end.before) spreads.unshift(...end.made);
    return { sum, spreads: spreads.map(spread => ({ ...spread })) };
  }

  function follow(state, { sum, made, height }, breakCost) {
    const [{ layout }] = made;
    const { picture } = layouts[layout];
    const silent = made.length > 1; // a picture without text comes after it
    const share = shareOf(layout, height);
    const same = state.layout && alike({ layout, share }, state) ? state.same + 1 : 1;
    const plain = picture ? 0 : state.plain + 1;
    const dense = height >= book.rhythm.dense ? state.dense + 1 : 0;
    const more = (same >= book.rhythm.sameLayout ? cost.sameLayout : 0)
      + (picture || silent && plain === 1 ? 0 : cost.textRun[Math.min(3, plain - 1)])
      + (dense >= book.rhythm.denseRun ? cost.dense : 0) + (silent && state.since < 4 ? cost.silentAgain : 0);
    return {
      sum: state.sum + sum + breakCost + more, layout: silent ? 'tran-hinh' : layout, share: silent ? 100 : share, same: silent ? 1 : Math.min(same, 3), plain: silent ? 0 : Math.min(plain, 3),
      dense: silent ? 0 : Math.min(dense, 4), since: silent ? 0 : Math.min(9, state.since + 1) > 4 ? 9 : state.since + 1, before: state, made,
    };
  }

  // Every way to show these paragraphs: text only, with one of their pictures, and with one after them.
  function spreadsFor(from, to, { strong, price }) {
    const height = textHeight({ from, to }, heights);
    const opening = from === 1;
    const here = pictures.filter(({ at }) => at >= from && at <= to);
    const gone = pictures.filter(({ at }) => at >= from && at <= to).reduce((sum, picture) => sum + missingCost(picture), 0);
    const fits = id => height <= capacityOf(id);
    const turned = [...strong].filter(after => after >= from && after < to).length;
    const spread = (layout, picture) => ({
      from, to, layout, dark: picture ? picture.dark || 'khong' : 'khong', scenes: picture ? picture.scenes : [], weight: picture ? picture.weight : 'chuyen-tiep',
      why: picture ? picture.reason || '' : '', ...(picture && picture.card ? { card: picture.card } : {}),
    });
    const options = [];
    const text = opening ? 'mo-chuong' : 'chi-chu';
    if (fits(text) || (from === to && !here.length) || (from === to && height > Math.max(...Object.keys(layouts).map(capacityOf)))) {
      const empty = Math.max(0, 0.65 - height / layouts[text].capacity);
      options.push({ shown: null, height, made: [spread(text)], sum: price + gone + (fits(text) ? 0 : cost.overflow) + (opening ? 0 : empty * cost.thinText) + (key && !opening ? cost.plainInKeyChapter : 0) });
    }
    for (const picture of here) {
      const rank = rankOf(picture);
      const wanted = opening ? 18 : Math.max(wish[rank], roomWish[picture.room] || 0);
      for (const id of opening ? ['mo-chuong-hinh'] : choices(picture)) {
        if (!fits(id) || !reachesFigures(id, height) || (book.figures[id] && (picture.small || height > mostBeside))) continue;
        if (book.figures[id] && least[rank] > shareOf(id, height)) continue; // not for squeezing more text beside a great moment
        const around = aroundPeople(picture);
        const place = around.includes(id) ? 0 : picture.layouts.indexOf(id);
        const low = id === 'canh-rong' && around.some(one => fits(one) && reachesFigures(one, height)) ? cost.lowBand : 0;
        const foreign = textOutside(from, to, picture);
        const apart = textOutside(picture.from, picture.to, { from, to });
        options.push({
          shown: picture, height, made: [spread(id, picture)],
          sum: price + gone - missingCost(picture) + Math.max(0, wanted - shareOf(id, height)) * cost.narrow[rank] + (opening ? 0 : Math.max(0, (least[rank] || 0) - shareOf(id, height)) * cost.cramped) + foreign * cost.foreign + apart * cost.apart
            + low + turned * cost.turnInside + (opening ? 0 : place < 0 ? cost.otherLayout : place ? cost.secondLayout : 0),
        });
      }
    }
    for (const { both, side, reason } of opening ? [] : couples) {
      if (!both.every(one => here.includes(one))) continue;
      for (const id of pairLayouts) {
        if (!fits(id)) continue;
        const range = { from: Math.min(...both.map(one => one.from)), to: Math.max(...both.map(one => one.to)) };
        options.push({
          shown: null, both, height,
          made: [{ ...spread(id, null), scenes: both.map((one, index) => ({ ...one.scenes[0], side: layouts[id].sides[index], card: one.card })), weight: 'dang-ve', why: reason || '' }],
          sum: price + gone + cost.pair + both.reduce((sum, one) => sum - missingCost(one) + Math.max(0, wish[rankOf(one)] - shareOf(id, height)) * cost.narrow[rankOf(one)], 0)
            + textOutside(from, to, range) * cost.foreign + (id === 'hai-canh' ? !side : side ? cost.secondLayout : 0),
        });
      }
    }
    // A moment to behold takes the spread after its text.
    for (const option of [...options]) for (const picture of here) {
      const rank = rankOf(picture);
      if (picture === option.shown || (option.both || []).includes(picture) || several(picture) || !(picture.alone || rank === 'hero' || rank === 'cao')) continue;
      const thin = option.shown || option.both || opening ? 0 : Math.max(0, 0.65 - height / layouts[text].capacity) * cost.thinText / 2;
      options.push({
        ...option, sum: option.sum - missingCost(picture) - thin + price + cost.silent[picture.alone || rank === 'hero' || crowded(picture, heights) ? 'alone' : 'other'],
        made: [...option.made, { ...spread('tran-hinh', picture), from: 0, to: 0 }],
      });
    }
    return options;
  }

  function textOutside(from, to, range) {
    let sum = 0;
    for (let i = from; i <= to; i++) if (i < range.from || i > range.to) sum += Math.max(heights[i - 1].vi, heights[i - 1].en);
    return sum;
  }
}

// A page full of text gets a calm ground when it lies in such a stretch together with the picture next to it.
// This comes after the division, so that it never costs a moment its page.
const calmFrom = 0.5; // of the page
function layGrounds(spreads, grounds, { heights, pictures = [] }) {
  return spreads.map((spread, index) => {
    const height = textHeight(spread, heights);
    if (spread.layout !== 'chi-chu' || height < calmFrom * book.page.height || height > capacityOf('nen-tinh')) return spread;
    const here = grounds.find(({ from, to }) => spread.from >= from && spread.to <= to);
    const shown = at => pictures.find(({ scenes }) => scenes === spreads[at].scenes);
    const beside = here && besides(spreads, index).find(at => { const picture = shown(at); return picture && picture.at >= here.from && picture.at <= here.to; });
    if (beside === undefined) return spread;
    return {
      ...spread, layout: 'nen-tinh', like: beside < index ? 'truoc' : 'sau', dark: isDark(spreads[beside], 'trai') && isDark(spreads[beside], 'phai') ? 'ca-hai' : 'khong',
      scenes: [{ side: 'ca-hai', description: here.ground, characters: [] }], why: 'Giữ không khí của trang hình bên cạnh.',
    };
  });
}

// An important moment in one long paragraph: no division gives it room beside its own words.
const crowded = (picture, heights) => picture.at > 1 && ['hero', 'cao'].includes(rankOf(picture))
  && Math.max(...['canh-rong', 'canh-lon'].filter(id => textHeight({ from: picture.at, to: picture.at }, heights) <= capacityOf(id)).map(id => shareOf(id, textHeight({ from: picture.at, to: picture.at }, heights))), 0) < book.importantPicture * 100;

const several = picture => picture.scenes.length > 1;
// The templates the AI named, and the ones that can always take one scene.
// Around one or two people the text may also run when it is long, see reachesFigures().
// Not for a great moment, which gets room instead.
const aroundPeople = ({ scenes: [{ characters = [] }], ...picture }) => (picture.small || ['hero', 'cao'].includes(rankOf(picture)) ? [] : characters.length === 1 ? ['nhan-vat'] : characters.length === 2 ? ['nhan-vat', 'hai-goc'] : []);
const choices = picture => (several(picture) ? picture.layouts : [...new Set([...picture.layouts, 'canh-rong', 'canh-lon', ...aroundPeople(picture)])].filter(id => layouts[id] && !layouts[id].opening && !layouts[id].calm && !layouts[id].old && !layouts[id].trial));

// breaks[n]: what it costs to turn the page after paragraph n.
function breakCosts(paragraphs, together, turns) {
  const told = new Map(turns.map(({ after, strength }) => [after, cost.turn[strength]]));
  return [0, ...paragraphs.map(({ text }, index) => {
    const after = index + 1;
    if (after === paragraphs.length) return 0;
    if (/:\s*$/.test(text) && paragraphs[index + 1].dialogue) return cost.cutSpeech;
    if (together.some(({ from, to }) => after >= from && after < to)) return cost.cutRun;
    return told.has(after) ? told.get(after) : cost.plainBreak;
  })];
}

module.exports = { arrange, shareOf, rankOf };
