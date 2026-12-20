// "Vẽ bằng AI": everything that can be decided without InDesign, files or the Connector. Where a
// figure may stand beside the text, the page diagram, the prompts, and how the text runs around
// what was drawn. All measures are points of the spread; x grows over both pages.
const gapToFigure = 11; // about 4 mm
const narrowest = 0.45; // of the column: shorter lines get ugly gaps between the words
const figurePart = 0.42; // of the column that a figure in the diagram takes
const lowest = 480; // text beside a figure may run down to here
const latest = 535; // and to here in a template made for it, see besideFigure()
const lowestHead = 360;
const maxReferences = 4; // the Connector's limit

const inks = { dark: { vi: [255, 255, 255], en: [116, 199, 236] }, light: { vi: [0, 0, 0], en: [38, 62, 140] } };
const wrapNames = { khong: 'Chữ một khối', trai: 'Chữ ôm hình, trang trái', phai: 'Chữ ôm hình, trang phải', 'hai-ben': 'Chữ ôm hình hai bên', giua: 'Chữ ôm hình ở giữa' };

// Which edge of the column the figure comes from, for each page.
const figureSide = wrap => ({ trai: { trai: 'left' }, phai: { phai: 'right' }, 'hai-ben': { trai: 'left', phai: 'right' }, giua: { trai: 'right', phai: 'left' } })[wrap] || {};

// zone: { page, left, right, top, bottom } of the text as it stands without a figure. Beside one it
// gets narrower and therefore longer. null: too little text, or not enough room below.
function besideFigure(zone) {
  const height = zone.bottom - zone.top;
  if (height < 90) return null;
  // zone.late: a template made for long text and a large figure. The figure begins lower then, as high as the
  // text beside it still ends on the page, and has to keep a good third of the page.
  if (zone.late) {
    const narrow = 1 / (1 - figurePart);
    const start = Math.max(zone.top + Math.max(34, height * 0.15), (zone.bottom * narrow - (latest - 10)) / (narrow - 1));
    return start <= lowestHead ? { start, bottom: start + (zone.bottom - start) * narrow + 10 } : null;
  }
  const start = zone.top + Math.max(34, height * 0.15);
  const bottom = start + (zone.bottom - start) / (1 - figurePart) + 10;
  return bottom <= lowest ? { start, bottom } : null;
}

function allowedWraps(zones) {
  const fits = page => { const zone = zones.find(one => one.page === page); return Boolean(zone && besideFigure(zone)); };
  const [left, right] = [fits('trai'), fits('phai')];
  return [...(left ? ['trai'] : []), ...(right ? ['phai'] : []), ...(left && right ? ['hai-ben', 'giua'] : [])];
}

// Pictures come out with heads higher than asked for, so the diagram keeps more free than the text needs.
const margin = 34;
const lowMargin = 62; // above text at the foot: the scene needs room to fade out before the first line
// Text at the foot of the page, under the scene.
const isLow = (area, zones) => zones.length > 0 && zones.every(zone => zone.low || zone.top > area.height * 0.45);
const textBottom = (zones, wrap) => Math.max(0, ...zones.map(zone => (figureSide(wrap)[zone.page] ? besideFigure(zone).start : zone.bottom)));

// The part of the page that belongs to the scene, in points from its top.
function sceneBand(area, zones, wrap) {
  if (!zones.length) return { top: 0, bottom: area.height };
  if (isLow(area, zones)) return { top: 0, bottom: Math.min(...zones.map(zone => zone.top)) - lowMargin };
  return { top: Math.min(area.height, textBottom(zones, wrap) + margin), bottom: area.height };
}
const bandText = (area, zones, wrap) => {
  const { top, bottom } = sceneBand(area, zones, wrap);
  const share = value => Math.round(value / area.height * 1000);
  const beside = zones.filter(({ page }) => figureSide(wrap)[page]).map(zone => ` The one large figure beside the text of the ${zone.page === 'trai' ? 'left' : 'right'} page may rise to ${share(besideFigure(zone).start + 14)} and stays within the outer ${figureSide(wrap)[zone.page] === (zone.page === 'trai' ? 'left' : 'right') ? '' : '(for giua: the inner) '}fifth of the double page; everybody else on that page stays below ${share(besideFigure(zone).bottom + 14)}, because the text gets longer there, so better put them on the other page.`).join('');
  return `from ${share(top)} to ${share(bottom)} of 1000 of the height of the page${isLow(area, zones) ? '; everybody ends above its lower border.' : '; the top of every head is at or below its upper border.'}${beside}`;
};

// The fold of the book: 10 mm on either side of the middle disappear in the binding. The same in scenes.mjs.
const foldHalf = 28;
// People are placed 5 mm further away, because painters draw them wider than their shapes.
const foldClear = foldHalf + 14;
const headHalf = ({ pose, left, right, top, bottom }) => headWidth(pose, right - left, bottom - top) * 0.42;
// Moves somebody who reaches into the fold outward, onto the page where most of them is. Where that would push
// them off the page they get a little smaller. shoulder: the one large figure beside the spine may reach over the
// fold with a shoulder or the robe, not further, and the head is clear of it. Too wide for one page (somebody lying, a near arm): stays as it is.
function clearOfFold(one, area, shoulder = false) {
  const half = area.width / 2;
  const middle = (one.left + one.right) / 2;
  const onLeft = middle <= half;
  const reach = shoulder ? Math.max(headHalf(one), (one.right - one.left) / 2 - foldHalf - foldClear) : (one.right - one.left) / 2;
  const over = onLeft ? middle + reach - (half - foldClear) : half + foldClear - (middle - reach);
  if (over <= 0) return one;
  const width = one.right - one.left;
  if (!shoulder && width > half - foldClear) return one;
  // How far they may go: a sixth of them may be cut off by the outer edge, or as much as already was.
  const outside = onLeft ? -one.left : one.right - area.width;
  const free = Math.max(0, Math.max(outside, width / 6) - outside);
  const moved = shoulder ? over : Math.min(over, free);
  const scale = Math.max(0.75, (width - (over - moved)) / width);
  const inner = onLeft ? half - foldClear : half + foldClear;
  if (shoulder) return { ...one, left: one.left + (onLeft ? -moved : moved), right: one.right + (onLeft ? -moved : moved) };
  const next = { ...one, top: one.bottom - (one.bottom - one.top) * scale };
  return onLeft ? { ...next, left: inner - width * scale, right: inner } : { ...next, left: inner, right: inner + width * scale };
}
const standing = (one, area) => `${one.name} (${pageName(one, area)}, at ${Math.round((one.left + one.right) / 2 / area.width * 100)}% of the width)`;
const isLarge = area => one => one.bottom - one.top > area.height * 0.4;
const pageName = (one, area) => {
  const half = area.width / 2;
  if (one.left < half - foldHalf && one.right > half + foldHalf) return (one.left + one.right) / 2 <= half ? 'head on the left page' : 'head on the right page';
  return (one.left + one.right) / 2 <= half ? 'left page' : 'right page';
};

const smaller = 0.88; // people come out larger than their shapes
// The boxes of the people in points, made to fit the scene band: someone too high gets smaller on the
// spot, feet stay. Beside text that flows around a figure the heads may go up to where that begins.
function highest(zones, wrap, band, area, left, right) {
  const zone = zones.find(({ page }) => figureSide(wrap)[page] && (page === 'trai') === (left + right < area.width));
  if (!zone) return band.top;
  // On a page whose text flows around a figure: that figure beside it, everybody else below the longer column.
  const edge = figureSide(wrap)[zone.page] === 'right' ? zone.right - (zone.right - zone.left) * figurePart : zone.left + (zone.right - zone.left) * figurePart;
  const beside = figureSide(wrap)[zone.page] === 'right' ? (left + right) / 2 > edge : (left + right) / 2 < edge;
  return beside ? besideFigure(zone).start + 14 : Math.max(band.top, besideFigure(zone).bottom + 14);
}
function fitFigures(figures, area, zones, wrap) {
  const band = sceneBand(area, zones, wrap);
  const fitted = (figures || []).map(one => {
    let [left, right] = [one.left, one.right].map(value => value / 1000 * area.width);
    let [top, bottom] = [one.top, one.bottom].map(value => value / 1000 * area.height);
    const low = isLow(area, zones);
    const height = bottom - top;
    // Cut by the foot of the page: a near person in a close or medium shot. The head keeps its size.
    if (!low && bottom > area.height * 1.04) {
      const start = Math.max(top, highest(zones, wrap, band, area, left, right) + (area.height - band.top) * 0.08); // veils and turbans come on top
      const scale = Math.max(0.75, Math.min(1, (bottom - start) / (bottom - top)));
      const half = (right - left) / 2 * scale;
      return { ...one, cut: true, left: (left + right) / 2 - half, right: (left + right) / 2 + half, top: start, bottom: start + (bottom - top) * scale };
    }
    if (low && bottom > band.bottom) { bottom = band.bottom; top = Math.max(top, 0); }
    const start = highest(zones, wrap, band, area, left, right);
    if (!low && bottom < start + 40) bottom = Math.min(band.bottom, start + 40 + height / 2);
    if (!low && top < start) top = start;
    if (low) bottom = top + (bottom - top) * smaller; else top = bottom - (bottom - top) * smaller;
    const scale = Math.min(1, (bottom - top) / height);
    const middle = (left + right) / 2;
    const half = (right - left) / 2 * scale;
    return { ...one, left: middle - half, right: middle + half, top, bottom };
  });
  // At the spine: one large figure, or two with the fold between them.
  const large = wrap === 'giua' ? fitted.filter(isLarge(area)) : [];
  return fitted.map(one => clearOfFold(one, area, large.length === 1 && one === large[0])).filter(one => one.bottom - one.top > (zones.some(({ late }) => late) && !one.cut ? 40 : 8)); // no dwarfs under long text
}

// One grey for all: colours of the shapes came back as the colours of clothes. Who is who goes by the order.
const figureColor = [112, 110, 108];
const inOrder = figures => [...figures].sort((one, two) => one.left + one.right - two.left - two.right);
const headPart = { standing: 0.15, bending: 0.2, sitting: 0.28, kneeling: 0.22, lying: 0.5, part: 0 };
// Someone near, cut by the foot of the page, is wide for their height and has a large head.
const headWidth = (pose, width, height) => Math.min(Math.max(height * headPart[pose], Math.min(width * 0.4, height * 0.5)), width);
function figureShapes(figures) {
  return figures.flatMap(({ pose, left, right, top, bottom }) => {
    const color = figureColor;
    const [width, height] = [right - left, bottom - top];
    if (pose === 'part') return [{ left, right, top, bottom, color, oval: true }];
    if (pose === 'lying') return [{ left, right: left + height, top, bottom: top + height, color, oval: true }, { left: left + height * 0.9, right, top: top + height * 0.25, bottom, color }];
    const head = headWidth(pose, width, height);
    const middle = (left + right) / 2;
    const shoulders = top + head * 0.95;
    return [
      { left: middle - head * 0.42, right: middle + head * 0.42, top, bottom: top + head, color, oval: true },
      { left: left + width * 0.08, right: right - width * 0.08, top: shoulders, bottom: Math.min(bottom, shoulders + head * 2), color, oval: true },
      { left: pose === 'standing' || pose === 'bending' ? left + width * 0.14 : left, right: pose === 'standing' || pose === 'bending' ? right - width * 0.14 : right, top: shoulders + head * 0.9, bottom, color },
    ];
  });
}
// What the shapes mean, for the painter.
function figureWords(figures, area) {
  if (!figures.length) return '';
  const percentOf = (value, whole) => Math.round(value / whole * 100);
  return 'The grey figure shapes in Reference 1 show where each person is and how large. From left to right: ' + inOrder(figures).map(({ name, pose, left, right, top, bottom, cut }, index) =>
    `${index + 1}. ${name}, ${pose === 'part' ? 'only partly seen' : pose}, ${pageName({ left, right }, area)}, around ${percentOf((left + right) / 2, area.width)}% of the width, top of the head at ${percentOf(top, area.height)}% of the height, ${cut ? 'cut by the foot of the picture' : `lower end at ${percentOf(bottom, area.height)}%`}`).join('; ')
    + '. Keep these places and sizes: nobody larger, nobody higher. The shapes are only markers; paint real people with natural outlines, never grey dummies.';
}

// fold: marks the strip in the middle that the binding swallows.
function diagramPage(area, zones, wrap, dark, figures = [], { fold = true } = {}) {
  const colors = dark ? { ground: [104, 98, 92], calm: [52, 49, 46], text: [20, 19, 18] } : { ground: [206, 198, 170], calm: [246, 240, 222], text: [255, 255, 255] };
  const all = { left: -area.bleed, top: -area.bleed, right: area.width + area.bleed, bottom: area.height + area.bleed };
  const shapes = [];
  if (isLow(area, zones)) shapes.push({ ...all, top: Math.min(...zones.map(zone => zone.top)) - lowMargin, color: colors.calm });
  else if (zones.length) shapes.push({ ...all, bottom: Math.min(area.height, textBottom(zones, wrap) + margin), color: colors.calm });
  const people = fitFigures(figures, area, zones, wrap);
  // Text runs along a figure at the spine only on the page where one stands.
  const standsOn = page => !people.length || people.filter(isLarge(area)).some(({ left, right }) => ((left + right) / 2 <= area.width / 2) === (page === 'trai'));
  for (const zone of zones) {
    const side = wrap === 'giua' && !standsOn(zone.page) ? '' : figureSide(wrap)[zone.page];
    const box = { left: zone.left - 8, right: zone.right + 8, top: zone.top - 10, bottom: zone.bottom + 10, color: colors.text };
    if (!side) { shapes.push(box); continue; }
    const { start, bottom } = besideFigure(zone);
    const width = zone.right - zone.left;
    const page = zone.page === 'trai' ? { left: all.left, right: area.width / 2 } : { left: area.width / 2, right: all.right };
    const edge = side === 'right' ? zone.right - width * figurePart : zone.left + width * figurePart;
    shapes.push({ ...box, bottom: start });
    shapes.push(side === 'right' ? { ...box, right: edge - gapToFigure, bottom } : { ...box, left: edge + gapToFigure, bottom });
    shapes.push({ left: side === 'right' ? edge : page.left, right: side === 'right' ? page.right : edge, top: start + 14, bottom: all.bottom, color: [236, 150, 60] });
  }
  // Above the orange marks, or nobody sees that the place of a large figure ends at the fold; below the people.
  if (fold) shapes.push({ ...all, left: area.width / 2 - foldHalf, right: area.width / 2 + foldHalf, color: dark ? [58, 84, 104] : [150, 186, 204] });
  shapes.push(...figureShapes(people));
  return { background: colors.ground, shapes };
}

const percent = (value, area) => Math.round((value + area.bleed) / (area.height + 2 * area.bleed) * 100);

// What the painter must keep free, in words; said for the sketch sheet and for the finished picture.
function keepFree(area, zones, wrap, dark) {
  if (!zones.length) return 'No text lies on this picture.';
  const ground = dark ? 'calm and dark, a surface of this very place (its wall or thatch in shadow, its rain sky, night)' : 'calm and very light, a surface of this very place (its wall washed with light, its pale rain sky, haze)';
  if (isLow(area, zones)) {
    const top = Math.min(...zones.map(zone => zone.top)) - lowMargin;
    return `The whole lower ${100 - percent(top, area)} percent, over the full width, is ${ground}: no head, face, hand, foot, robe, stake, stone, furniture or texture in it. The scene dissolves softly over a wide band above its upper border, with no visible edge, and is gone completely at that border; what is below is one smooth ${dark ? 'dark surface' : 'pale surface like paper'}.`;
  }
  const sides = figureSide(wrap);
  const lines = [`The whole upper ${percent(textBottom(zones, wrap) + margin, area)} percent, over the full width, is ${ground}: no head, face, hand, moon, sun, beam, roof or branch in it.`];
  if (wrap === 'giua') {
    const beside = zones.filter(one => sides[one.page]).map(besideFigure);
    lines.push(`Next to the spine the main person stands large on ONE page, or two people, one on each page with the fold free between them: near us, cut by the foot of the picture, with a clear outline, taking at most two fifths of the width of either page, the head just below ${percent(Math.max(...beside.map(({ start }) => start)) + 20, area)} percent of the height. A single person has the face, both arms and both hands wholly on that page, well away from the fold; only a shoulder or the robe passes over it. Beside them the page stays ${dark ? 'dark' : 'bright'}, even and empty down to ${percent(Math.max(...beside.map(({ bottom }) => bottom)) + 8, area)} percent, because the text flows there along their outline; on a page without such a figure the text box of Reference 1 stays empty.`);
    return lines.join(' ');
  }
  for (const zone of zones.filter(one => sides[one.page])) {
    const page = zone.page === 'trai' ? 'left' : 'right';
    lines.push(`On the ${page} page one large figure stands cut off by the outer ${page} edge, takes at most two fifths of the page's width, with its head just below ${percent(besideFigure(zone).start + 20, area)} percent of the height and a clear outline. The rest of that page beside the figure stays ${dark ? 'dark' : 'bright'}, even and empty down to ${percent(besideFigure(zone).bottom + 8, area)} percent, because the text flows there along the figure's outline.`);
  }
  return lines.join(' ');
}

// Once per prompt, next to keepFree().
const calmRule = 'The calm area is part of the same place: the light of the scene fades softly into it, its material (woven leaf, plaster, rain, cloud) stays faintly visible. Never one flat colour or a separate band; indoors it is the wall of that room, and no rain falls there. The colours of Reference 1 never appear.';
const onlyTold = 'No building, tower, stupa, temple or statue that is not named here, also not on the horizon.';

const spineRule = 'The exact vertical middle is the spine of the book: no face or hand there.';
// For a picture that is laid out now, with the diagram in front of the painter. sheet: four panels on it.
const foldRule = sheet => `${sheet ? 'EVERY panel has a fold of its own: the blue strip of Reference 1, halfway between the left and right edge of THAT panel (not the gap between panels).' : 'The picture has a fold: the blue strip of Reference 1, halfway between its left and right edge.'} The binding swallows it. Every face, hand, outstretched arm, body and thing that matters is wholly left or wholly right of it with room to spare, where its grey shape is, never nearer the middle; an arm held out towards the fold is bent and ends within that shape. Ground, wall, sky and small far things run on through it: no post, seam, gap or other colour there. Only of a figure marked orange may a shoulder or the robe pass over it.`;

const ordained = 'A body is cut off only by the outer edge of a picture, never in mid-air: no robe or legs without the rest of the person above them. Every Buddhist monk and nun has a completely shaven head, women too: no hair, no bun, no earrings, no jewellery; a plain unadorned robe without gold border. Only the Buddha himself, and people before their ordination, have hair.';

const painting = (first, dark) => `${first} Strong directed light with real brightness where the story happens, long shadows, glowing air, rich clear colour, crisp texture in what is near and soft distance. ${dark ? 'Night is deep blue, never grey; a room in shadow or a rainy day keeps its own colours and is not blue. ' : ''}Never a flat even ground with cut-out figures on it: light and colour of the place fall on the people too. Where the style notes below ask for even light or no atmosphere, this direction comes first.`;

// The editor's note on the whole chapter, the same words on every page.
const spirit = mood => (mood.trim() ? 'The spirit of the whole chapter, only for light, colour, air and bearing; it adds nothing to draw, and the picture as told comes first: ' + mood.trim() : '');

// "just right of centre" pulls people into the fold, whatever the diagram shows: the page is named instead.
const offCentre = text => text.replace(/\b(?:(?:just|slightly|a little|a bit) )?(?:to the )?(left|right) of (?:the )?cent(?:er|re)\b/gi, 'on the $1 page, well away from the middle');
const lit = ({ picture, light }) => offCentre(picture) + (light ? '\nLight: ' + light : '');

function sheetPrompt({ area, zones, dark, scene, ideas, style, bindings, mood = '' }) {
  const places = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];
  const parts = [
    'A storyboard sheet: FOUR different small colour sketches for the SAME double page of a printed, illustrated book about the life of the Buddha in ancient India, so that the art director can choose one. Arrange them exactly as in Reference 1: two by two, four panels of exactly equal size, a thin white gap right through the middle both ways. Sky makes no panel higher. No numbers, letters or writing anywhere.',
    'The moment, as background knowledge only: ' + scene + ' Nobody and nothing from these lines is drawn unless the description of a panel names it.',
    'Each panel shows exactly the people its description names, and only as much of them as it says: where it speaks of a hand or a forearm, there is no face in the panel. No extra people, also not small in the distance.',
    'The four panels differ strongly from each other in camera, distance, staging and light:',
    ideas.map((idea, index) => `${places[index]}: ${lit(idea).slice(0, 1080)}\n${(idea.figures || []).length ? `The grey figure shapes of this panel in Reference 1 are for place and size only, from left to right: ${inOrder(fitFigures(idea.figures, area, zones, idea.wrap)).map(one => standing(one, area)).join(', ')}. Nobody larger or higher than their shape.\n` : ''}Kept free in this panel: ${keepFree(area, zones, idea.wrap, dark)}`).join('\n\n'),
    `Reference 1 shows the four page layouts. ${zones.length ? `The ${dark ? 'darkest' : 'white'} boxes are where story text will be printed, orange marks where a large figure stands.` : ''} Never draw its boxes, colours or lines.`,
    zones.length && !isLow(area, zones) ? 'In EVERY panel the calm upper zone is the most important rule: the camera is placed so that all posts, beams, trees, heads and hands END below it. Nothing crosses its lower border, not even softly, except the one figure marked orange in Reference 1. Better make everything smaller and lower than touch it.' : '',
    isLow(area, zones) ? 'In EVERY panel the calm zone at the foot is the most important rule: the whole scene is composed in the space above it, as if the picture ended there. Everything is cropped or faded out before its upper border. Better make everything smaller and higher than touch it.' : '',
    foldRule(true),
    zones.length ? calmRule : '', onlyTold,
    'Each person appears once per panel. ' + ordained,
    painting('Each panel is a fully composed colour sketch, like a frame from a great animated film; faces may be simple, composition and light matter most.', dark),
    spirit(mood), bindings,
  ].filter(Boolean).join('\n\n');
  // The notes on style are the part that can be cut when the ideas are long.
  return parts + '\n\nStyle:\n' + style.slice(0, Math.max(mood ? 150 : 300, Math.min(2000, 11_900 - parts.length)));
}

// The storyboard: rough sketches of up to four DIFFERENT spreads on one sheet. panels: [{ zones, dark, idea }]
// in the order of the book; places left over stay plain grey.
// One spread alone fills the whole picture; two to four share a sheet.
// refused: the last sketch of this spread left no room for the story.
const tooLarge = 'The last sketch of this picture was refused: the person was far too large and stood where the story text is printed. This time every person stays inside their grey shape, clearly smaller, in the same place as it, and the rest of the page is empty air.';
function chapterSheetPrompt({ area, panels, style, bindings, mood = '' }) {
  const alone = panels.length === 1;
  const places = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];
  const room = Math.floor(6900 / panels.length); // letters per panel, so that four long ones still fit
  const told = ({ zones, dark, idea, refused = false }, index) => {
    const figures = (refused ? tooLarge + ' ' : '') + ((idea.figures || []).length ? `Grey figure shapes of ${alone ? 'Reference 1' : 'this panel'}, place and size only, from left to right: ${inOrder(fitFigures(idea.figures, area, zones, idea.wrap)).map(one => standing(one, area)).join(', ')}.` : '');
    const free = keepFree(area, zones, idea.wrap, dark);
    const text = lit(idea);
    return [alone ? 'The picture:' : `${places[index]}, a page of its own:`, text.slice(0, Math.max(500, room - figures.length - free.length)), figures, (alone ? 'Kept free: ' : 'Kept free in this panel: ') + free].filter(Boolean).join('\n');
  };
  const left = places.slice(panels.length);
  const parts = [
    alone ? 'One rough colour sketch over a full double page of a printed, illustrated book about the life of the Buddha in ancient India. ONE picture from edge to edge: no panels, no frame, no gap in the middle. No numbers, letters or writing anywhere.'
      : 'A storyboard sheet with rough colour sketches for DIFFERENT double pages of one printed, illustrated book about the life of the Buddha in ancient India. Arrange them exactly as in Reference 1: two by two, four panels of exactly equal size, a thin white gap right through the middle both ways. Sky makes no panel higher. No numbers, letters or writing anywhere.',
    alone ? '' : 'Every panel is another scene with its own place, hour, people and light. Nothing from one panel appears in another, and the panels keep this order:',
    panels.map(told).join('\n\n'),
    !alone && left.length ? `${left.join(', ')}: not used. Fill with one even mid grey, without any drawing.` : '',
    `Reference 1 shows the page layout${alone ? '' : 's'}. The plain boxes are where story text will be printed, orange marks where a large figure stands. Never draw its boxes, colours or lines.`,
    (alone ? 'The' : 'In EVERY panel the') + ' area kept free is the most important rule. Better make everything smaller than touch it.',
    foldRule(!alone),
    calmRule + ' ' + onlyTold,
    (alone ? 'Each person appears at most once, and nobody is added who is not told of. ' : 'Each person appears at most once per panel, only in panels whose description names them, and looks the same wherever they return. ') + ordained,
    painting('Rough but complete: camera, masses, light and colour are decided, faces stay simple.', panels.some(({ dark }) => dark)),
    spirit(mood), bindings,
  ].filter(Boolean).join('\n\n');
  return parts + '\n\nStyle:\n' + style.slice(0, Math.max(300, Math.min(1500, 11_900 - parts.length)));
}

// story: the passage, only when there is no sketch; Reference 1 is the page diagram then.
// guide: the number of the diagram among the references, when it goes along with a sketch.
function finalPrompt({ area, zones, dark, scene = '', story = '', sketch = true, guide = 0, idea, wish = '', style, bindings, mood = '' }) {
  return [
    'One finished picture over a full double page of a printed, illustrated book about the life of the Buddha in ancient India.',
    !sketch ? `Reference 1 shows the page layout. ${zones.length ? `The ${dark ? 'darkest' : 'white'} boxes are where story text will be printed, orange marks where a large figure may stand.` : ''} Never draw its boxes, colours or lines. Full quality: fine faces, correct hands and feet, rich detail in what is near and soft distance.` : 'Reference 1 is the approved colour sketch. Keep its composition: camera, crop, where every person and object stands, their size, the light and the mood. Draw it anew in full quality, with fine faces, correct hands and feet, rich detail in what is near and soft distance. Do not enlarge or raise any figure: heads stay ' + (isLow(area, zones) ? 'where they are' : 'as low as in the sketch or lower') + '.',
    scene ? 'The moment: ' + scene : '',
    !sketch ? figureWords(fitFigures(idea.figures, area, zones, idea.wrap), area) : '',
    guide ? `Reference ${guide} shows the page layout: the ${dark ? 'darkest' : 'white'} boxes are where story text will be printed, the calm area around them stays empty. A blue strip marks the fold of the book. Never draw its boxes, colours or lines.` : '',
    sketch && (idea.down || idea.edited) ? 'The sketch was moved to make room for the text. Where its ground looks patched, mirrored or striped, paint the same place going on naturally; whoever is cut by the lower edge stays cut there, nobody is added.' : '',
    sketch ? 'The picture: ' + lit(idea) : 'The picture, decided by the art director. Follow it exactly; only where it puts somebody into the area of the text or on the spine, move them, as it may have been composed for another format:\n' + lit(idea),
    story ? 'The story at this moment, only for facts the picture leaves open (place, hour, clothing). Do not act it out: ' + story.slice(0, 900) : '',
    wish.trim() ? 'Changes the editor wants, they come before the sketch: ' + wish.trim() : '',
    keepFree(area, zones, idea.wrap, dark), sketch ? '' : foldRule(false), zones.length ? calmRule : '', onlyTold,
    idea.problems.length ? `In the sketch something still reaches into the area kept for the text. Correct exactly that: ${isLow(area, zones) ? 'move the scene up or let it fade out earlier' : "lower the camera's view or shorten posts, beams and whatever stands there"}, so that this area is empty ${dark ? 'night' : 'light'}; keep the rest of the composition.` : '',
    (sketch ? spineRule + ' ' : '') + 'Each person appears exactly once. No writing in the picture. It fills the whole frame without border. ' + ordained,
    painting('It looks like a frame from a great animated film.', dark),
    spirit(mood), 'Style:\n' + style.slice(0, 2600), bindings,
  ].filter(Boolean).join('\n\n');
}

// Two scenes on one spread: one on each page, with no frame. Both grow out of the same calm ground, on which the
// text of both pages lies, and near the spine both fade into it.
const melt = 24; // how far each page reaches over the spine, where one fades into the other
const leastScene = 130;
// high: the pages whose scene is above its text; on the others it is below. lead: the pages where one large person
// stands at the outer edge and the text runs along them: trai, phai or hai-ben.
function pairPages(area, zones, { high = [], lead = '' } = {}) {
  const all = { left: -area.bleed, top: -area.bleed, right: area.width + area.bleed, bottom: area.height + area.bleed };
  const half = area.width / 2;
  return Object.fromEntries([['trai', { ...all, right: half + melt }], ['phai', { ...all, left: half - melt }]].map(([page, box]) => {
    const found = zones.find(one => one.page === page);
    if (!found) throw new Error('Trang hai cảnh cần có chữ ở cả hai trang.');
    const above = high.includes(page);
    const leading = lead === page || lead === 'hai-ben';
    const zone = { ...found, ...(above ? { low: true } : {}), ...(leading ? { late: true } : {}) };
    const wrap = leading && besideFigure(zone) ? page : 'khong';
    if (wrap === 'khong' && (above ? zone.top - all.top : all.bottom - zone.bottom) < leastScene) throw new Error('Chữ trên trang này dài quá, không còn đủ chỗ cho hai cảnh. Chuyển bớt đoạn sang trang khác.');
    return [page, { box, zone, wrap }];
  }));
}
function pairDiagram(area, sides, dark) {
  const { background, shapes } = diagramPage(area, [], 'khong', dark, [], { fold: false });
  const half = area.width / 2;
  const calm = diagramPage(area, [sides.phai.zone], sides.phai.wrap, dark, [], { fold: false }).shapes[0].color;
  const parts = Object.entries(sides).flatMap(([page, { zone, wrap }]) => diagramPage(area, [zone], wrap, dark, [], { fold: false }).shapes
    .map(shape => ({ ...shape, left: page === 'trai' ? shape.left : Math.max(half, shape.left), right: page === 'trai' ? Math.min(half, shape.right) : shape.right })));
  return { background, shapes: [...shapes, { left: half - 1.5 * melt, right: half + 1.5 * melt, top: -area.bleed, bottom: area.height + area.bleed, color: calm }, ...parts] };
}

// Who the large figure of keepFree() is, where each page has a scene of its own.
const leadWords = wrap => (wrap === 'khong' ? '' : ' That large figure is the main person of this scene, near us, cut by the foot of the page, the face whole and turned inward to the text; only a shoulder or the back may pass the outer edge. Everybody and everything else of the scene stays small and low along the foot of this page.');

// One of the two, as a page of its own.
// other: what the second scene shows, so that the two belong together and still differ.
// rough: a sketch for the storyboard. sketch: Reference 1 is the sketch that was agreed to. beside: the picture of
// the facing page goes along as a reference, for its ground and light.
function pagePrompt({ area, zone, wrap = 'khong', idea, other = '', dark, style, bindings, mood = '', rough = false, beside = false, sketch = false }) {
  const inner = zone.page === 'trai' ? 'right' : 'left';
  return [
    `One ${rough ? 'rough colour sketch for a storyboard' : 'finished picture'} over one single page, higher than wide, the ${zone.page === 'trai' ? 'LEFT' : 'RIGHT'} page of a printed, illustrated book about the life of the Buddha in ancient India. ${rough ? 'Camera, masses, light and colour are decided, faces stay simple.' : 'Full quality: fine faces, correct hands and feet, rich detail in what is near and soft distance.'}`,
    sketch ? 'Reference 1 is the approved colour sketch of exactly this page. Keep its composition: camera, crop, where every person and thing stands, their size, the light and the mood, and the very colour of its calm ground. Draw it anew in full quality, nothing stays rough. Do not enlarge or raise anybody. Where the sketch and the words below differ, the sketch decides about places, the words about who and what it is.' : '',
    beside ? 'The facing page is among the references. Take its palette, its way of painting and above all the colour of its calm ground, because both grounds meet at the spine and have to look like one. Its people, place and composition do not come back here.' : '',
    'The picture, decided by the art director. Follow it exactly: one single moment, seen once.\n' + idea.trim(),
    other.trim() ? 'On the facing page is another scene. It is NOT drawn here, nobody and nothing of it appears. Only let this one differ from it clearly in distance and camera. The other scene: ' + other.trim().slice(0, 900) : '',
    'Kept free for the story text, the most important rule; better make everything smaller than touch it: ' + keepFree(area, [zone], wrap, dark) + leadWords(wrap),
    `The ${inner} edge is the spine: over the last tenth of the width the scene dissolves softly into the calm ground, which goes on there onto the facing page. No head, hand or thing with a clear outline in that strip.`,
    'One clear subject, large enough to read at a glance, few figures, a simple ground. Heads and hands keep well away from the edges. A very wide view told above is shown as much of it as fits this page. ' + calmRule.replace(/ The colours of Reference 1.*$/, ''),
    onlyTold, 'Each person appears exactly once. No frame, no border, no split picture, no panels, no writing. ' + ordained,
    painting(rough ? 'Rough but complete.' : 'It looks like a frame from a great animated film.', dark),
    spirit(mood), 'Style:\n' + style.slice(0, 2600), bindings,
  ].filter(Boolean).join('\n\n');
}

// Both at once, for the sketch. zones: left, right. ideas: the same order.
function pairPrompt({ area, zones, wraps = ['khong', 'khong'], ideas, dark, style, bindings, mood = '' }) {
  const parts = [
    'One rough colour sketch over a full double page of a printed, illustrated book about the life of the Buddha in ancient India. It tells TWO different moments, one on the left page and one on the right page, and has no frames: both scenes grow out of one calm ground that runs unbroken over the whole double page, in one and the same colour left and right.',
    'Around the vertical middle, the spine, both scenes dissolve softly into that ground, so that a loose band of haze, about a tenth of the width, lies between them. No line, border, white gap or hard edge anywhere, and no object reaches from one scene into the other. Nobody and nothing of one appears in the other unless its own words say so; somebody who is in both looks the same in both. The two differ clearly in distance and camera. One hand painted both, in one harmonious palette.',
    ...ideas.map((idea, index) => `${index ? 'RIGHT' : 'LEFT'} page, one single moment, seen once:\n${idea.trim().slice(0, 2600)}\nKept free on the ${index ? 'right' : 'left'} page: ${keepFree(area, [zones[index]], wraps[index], dark)}${leadWords(wraps[index])}`),
    'The area kept free is the most important rule. Better make everything smaller than touch it. Reference 1 shows the layout: the plain boxes are where story text will be printed. Never draw its boxes, colours or lines.',
    'Each scene has one clear subject, large enough to read at a glance, few figures, a simple ground. Heads and hands keep well away from the outer edges. Each person at most once in a scene. No writing.',
    calmRule, onlyTold, ordained, painting('Rough but complete: camera, masses, light and colour are decided, faces stay simple.', dark),
    spirit(mood), bindings,
  ].filter(Boolean).join('\n\n');
  return parts + '\n\nStyle:\n' + style.slice(0, Math.max(300, Math.min(1500, 11_900 - parts.length)));
}

// The ground behind a page full of text: the place of the picture next to it, without anybody in it.
// Reference 1 is that picture, when there is one; the others are the user's own.
function calmPrompt({ ground, dark, beside, style, mood = '' }) {
  return [
    'A calm background over a full double page of a printed, illustrated book about the life of the Buddha in ancient India. Story text covers almost the whole page, so this is a ground to read on, not a scene.',
    'What it is: ' + ground.trim(),
    beside ? 'Reference 1 is the picture on the page next to it. This is the same place at the same hour, as if the camera had turned a little aside to where nobody is. Take from it the colours, the light and its direction, the weather and the painted texture. Never its people, animals, objects, buildings or composition.' : 'The references show the colours and the light to take. Never their people, objects or composition.',
    'Nobody is in it: no person, no face, hand, silhouette, shadow of a person, animal or statue, also not small or far away. No object the eye would stop at: no lamp, moon, sun, flower in front, pillar or roof edge.',
    `From the top to the bottom edge and on both pages it stays ${dark ? 'dark, deep in colour and even, because white text lies on it' : 'very light and even, like a pale wash on paper, because black and blue text lies on it'}. Only slow, broad changes of tone; nothing with strong contrast, no hard edge, no fine pattern, no bright or dark spot. Along the lowest tenth and the outer edges the material of the place (leaf, woven wall, grass, water, cloud) may show a little more.`,
    'It is painted, with soft depth and air, never one flat colour or a plain gradient. No writing. It fills the whole frame without border.',
    spirit(mood), 'Style, for the way of painting only, not for what is shown:\n' + style.slice(0, 1500),
  ].filter(Boolean).join('\n\n');
}

// ---- References ----

const fold = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const titles = new Set(['ton', 'gia', 'ngai', 'ba', 'ong', 'bac', 'duc', 'co', 'cau', 'anh', 'chi', 'su', 'thay', 'maha', 'ty', 'kheo', 'ni', 'phu', 'nhan', 'lady', 'truong', 'lao', 'vua']);
const words = text => fold(text).split(/[^a-z0-9]+/).filter(Boolean);

// The words that tell who somebody is: "Uppalavanna" of "Tỳ kheo ni trẻ Uppalavanna", but nothing of "Thị nữ".
// A single capital at the start of a Vietnamese description says nothing; the names of the story have no accents.
function ownNames(name) {
  const parts = name.normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean).filter(word => !titles.has(fold(word)));
  const capital = parts.filter(word => /^\p{Lu}/u.test(word));
  return (capital.length > 1 && capital[0] === parts[0] && parts.length > capital.length && fold(capital[0]) !== capital[0].toLowerCase() ? capital.slice(1) : capital)
    .filter(word => capital.length > 1 || fold(word) === word.toLowerCase()).map(fold);
}
const headOf = file => file.replace(/\.(png|jpe?g)$/i, '').split(/\s+[—–]\s+/);

// How well the name of a profile picture fits a character: null when it is somebody else. score: higher is
// better; sure: false when the name of the file says more, or less, than the name of the character.
function fitOf(name, file) {
  const wanted = words(name);
  const own = wanted.filter(word => !titles.has(word));
  const [head, ...tail] = headOf(file);
  const parts = words([head, ...tail].join(' '));
  const names = ownNames(name);
  const all = own.length > 0 && own.every(word => parts.includes(word));
  if (!all && !(names.length && names.every(word => parts.includes(word)))) return null;
  const extra = parts.filter(word => !wanted.includes(word)); // "(tiền kiếp thứ 9)" is somebody else
  const other = words(head).filter(word => !wanted.includes(word) && !titles.has(word)).length > 0 || /tien kiep/.test(parts.join(' ')) !== /tien kiep/.test(wanted.join(' '));
  return { score: own.filter(word => parts.includes(word)).length * 10 - extra.length, sure: all && !other };
}

// The profile picture whose name fits a character best, or ''. Titles and words such as "trẻ" never decide.
function profileFor(name, files) {
  let best = null;
  for (const file of files) {
    const fit = fitOf(name, file);
    if (fit && (!best || fit.score > best.score)) best = { file, score: fit.score };
  }
  return best ? best.file : '';
}

// Why the user should look at a picture that was chosen by its name; '' when there is no doubt.
function doubtOf(name, file, files) {
  const fit = fitOf(name, file);
  if (!fit) return 'tên ảnh không khớp';
  if (!fit.sure) return 'tên ảnh chỉ khớp một phần';
  const same = files.filter(one => { const other = fitOf(name, one); return other && other.sure && other.score === fit.score; });
  return same.length > 1 ? `có ${same.length} ảnh cùng tên` : '';
}

// The people a prompt names, also without their title: "Godatta" for "tôn giả Godatta".
function namedIn(text, people) {
  const there = new Set(words(text));
  return people.map(({ character }) => character).filter(name => {
    const own = words(name).filter(word => !titles.has(word));
    return (own.length ? own : words(name)).every(word => there.has(word));
  });
}

// rank: 'phu' for somebody who is told in words only, else the profile picture goes along.
const isMain = ({ rank }) => rank !== 'phu';
// The Buddha first: his face is never left to words. Then as listed.
const isBuddha = ({ character }) => /(^| )(the ton|duc phat|phat thich ca|nhu lai|buddha)( |$)/.test(words(character).join(' '));
const orderPeople = people => [...people].sort((one, two) => isMain(two) - isMain(one) || isBuddha(two) - isBuddha(one));

// first: the diagram or the sketch, or null. Then the main people, then the user's own pictures, as many as fit.
// described: who goes without a picture but has words for how they look.
function pickReferences(first, people, own) {
  const all = [...(first ? [first] : []), ...orderPeople(people).filter(one => one.path && isMain(one)).map(one => ({ ...one, role: 'subject' })), ...own];
  const used = all.slice(0, maxReferences);
  const described = people.filter(one => one.look && !used.some(({ character }) => character === one.character));
  return { used, dropped: all.slice(maxReferences), described };
}

const roleNames = { composition: 'Bố cục', lighting: 'Màu & ánh sáng', style: 'Phong cách', '': 'Tham chiếu chung' };
function bindingsOf(used, described = []) {
  const people = used.map((one, index) => [one, index + 1]).filter(([one]) => one.character);
  const most = Math.min(300, Math.floor(1500 / Math.max(1, described.length))); // a crowd must not push the prompt over its limit
  const told = described.length ? 'People without a reference picture, drawn from these words. They look clearly different from the people in the references; none of them borrows a face or clothes from there. Only those the picture shows:\n' + described.map(({ character, look }) => `"${character}": ${look.slice(0, most)}`).join('\n') : '';
  const bound = people.length ? 'Character profiles:\n' + people.map(([one, number]) => `"${one.character}" is the person in Reference ${number}: keep face, hair, clothing and build exactly. Not its framing, pose or background, nor any writing on it. If the picture shows only a part of this person, only that part is drawn.`).join('\n') : '';
  return [bound, told].filter(Boolean).join('\n\n');
}

// ---- The text and what was drawn ----

// rows: for each point of height from zone.top on, [first, last] drawn x inside the column, or null.
// Returns the free edge of the column beside the figure, smooth and with some air, as points from top
// to bottom, or null when nothing is in the way. "blocked" is where no text can stand any more.
function outline(rows, zone, side, smallest = narrowest) {
  const width = zone.right - zone.left;
  const inward = row => (row ? (side === 'right' ? row[0] : width - row[1]) : width); // free width
  const free = rows.map(inward);
  const first = free.findIndex(value => value < width);
  if (first < 0) return null;
  const step = 6;
  const from = Math.max(0, first - 10);
  const wide = [];
  for (let y = from; y < rows.length; y += step) {
    wide.push(Math.min(...free.slice(Math.max(0, y - 10), y + 11)) - gapToFigure);
  }
  const smooth = wide.map((value, i) => {
    const near = wide.slice(Math.max(0, i - 2), i + 3);
    return Math.min(value + 3, near.reduce((sum, one) => sum + one, 0) / near.length);
  });
  const end = smooth.findIndex(value => value < width * smallest);
  const points = smooth.slice(0, end < 0 ? smooth.length : end).map((value, i) => [side === 'right' ? zone.left + value : zone.right - value, zone.top + from + i * step]);
  return { side, points, blocked: end < 0 ? null : zone.top + from + end * step };
}

// The closed shape the text keeps clear of: along the outline and back outside the column.
function wrapShape({ side, points, blocked }, zone, bottom) {
  const outside = side === 'right' ? zone.right + 14 : zone.left - 14;
  const beyond = side === 'right' ? zone.left - 14 : zone.right + 14;
  const top = points.length ? points[0][1] : blocked;
  const shape = [[outside, top], ...points];
  if (blocked !== null) shape.push([points.length ? points[points.length - 1][0] : beyond, blocked], [beyond, blocked], [beyond, bottom]);
  else shape.push([points[points.length - 1][0], bottom]);
  shape.push([outside, bottom]);
  return shape;
}

// Whether the words still find their place beside an outline: one that stops them halfway would hide the rest.
function holds({ side, points, blocked }, zone) {
  const width = zone.right - zone.left;
  let room = 0;
  for (let y = zone.top; y < Math.min(textEnd, blocked === null ? textEnd : blocked); y++) {
    const point = points.find(one => one[1] >= y) || points[points.length - 1];
    const free = !point || y < points[0][1] ? width : side === 'right' ? point[0] - zone.left : zone.right - point[0];
    room += Math.max(0, Math.min(width, free)) / width;
  }
  return room >= zone.bottom - zone.top;
}

// What to do on each page: let the text run around the figure, move a sketch down, or tell the user.
// found: from the Connector, one entry per zone. canMove: a sketch, not a finished picture.
function fitText({ zones, wrap, found, canMove, low = false }) {
  const sides = figureSide(wrap);
  const result = { wraps: [], lower: 0, problems: [] };
  zones.forEach((zone, index) => {
    const { rows } = found[index];
    const name = zone.page === 'trai' ? 'trang trái' : 'trang phải';
    const side = sides[zone.page];
    const used = rows.slice(0, Math.round(zone.bottom - zone.top));
    const hit = used.findIndex(Boolean);
    if (!side && hit < 0) return;
    if (!side && canMove && !low) { result.lower = Math.max(result.lower, zone.bottom + 10 - (zone.top + hit)); return; }
    const width = zone.right - zone.left;
    const touching = used.filter(Boolean);
    const from = side || (touching.every(([first]) => first > width * 0.5) ? 'right' : touching.every(([, last]) => last < width * 0.5) ? 'left' : '');
    if (!from) { result.problems.push(`Hình nằm dưới chữ ở ${name}.`); return; }
    const edge = outline(rows, zone, from);
    if (!edge) { if (side) result.problems.push(`Không thấy nhân vật để chữ ôm ở ${name}.`); return; }
    if (!holds(edge, zone)) { result.problems.push(noRoom(name)); return; }
    result.wraps.push({ page: zone.page, zone, edge });
  });
  return result;
}

// ---- The text around people ----

const least = 0.36; // of the column: what may stay free beside a person
const lineHeight = 17;
const textEnd = 530; // the frame may grow down to here, above the page number
// What may be done to the frame to win room, the least first: up by one line, then a little wider too.
const roomier = [{ up: 0, out: 0 }, { up: 14, out: 0 }, { up: 14, out: 11 }];
const around = zones => zones.map(({ page, left, right, top, bottom }) => ({ page, left: left - 11, right: right + 11, top: top - 14, bottom }));

// Stretches that touch from one row to the next belong to the same figure. Returns for each figure its
// stretch per row, so that a figure always stays on one side of the text.
function separate(rows) {
  const parent = [];
  const root = id => (parent[id] === id ? id : root(parent[id]));
  const ids = [];
  rows.forEach((row, y) => {
    ids.push(row.map(([from, to]) => {
      const near = (rows[y - 1] || []).map(([a, b], i) => (a < to && b > from ? root(ids[y - 1][i]) : -1)).filter(id => id >= 0);
      const id = near.length ? Math.min(...near) : parent.push(parent.length) - 1;
      near.forEach(one => { parent[root(one)] = root(id); });
      return id;
    }));
  });
  const figures = new Map();
  rows.forEach((row, y) => row.forEach(([from, to], i) => {
    const id = root(ids[y][i]);
    if (!figures.has(id)) figures.set(id, { rows: new Array(rows.length).fill(null), size: 0, sum: 0 });
    const figure = figures.get(id);
    const old = figure.rows[y];
    figure.rows[y] = old ? [Math.min(old[0], from), Math.max(old[1], to)] : [from, to];
    figure.size += to - from;
    figure.sum += (to - from) * (from + to) / 2;
  }));
  return [...figures.values()].filter(({ size }) => size > 60).map(figure => ({ ...figure, middle: figure.sum / figure.size }));
}

// One column. zone: the text as it stands; rows: from figureRows() for around([zone]). Returns
// { wraps, end } or null when the text can not keep clear of the figures.
function flowColumn(zone, rows, { up, out }) {
  const box = { ...zone, left: zone.left - out, right: zone.right + out, top: zone.top - up };
  const width = box.right - box.left;
  const limit = Math.min(rows.length - (14 - up), Math.round(textEnd - box.top));
  const shift = 11 - out;
  const own = rows.slice(14 - up, 14 - up + limit).map(row => row.map(([from, to]) => [Math.max(0, from - shift), Math.min(width, to - shift)]).filter(([from, to]) => to > from));
  const need = (zone.bottom - zone.top) * (zone.right - zone.left);
  const figures = separate(own);
  let best = null;
  const middles = figures.map(({ middle }) => middle).sort((a, b) => a - b);
  // Every way to put the figures left or right of the text, in their order.
  for (const split of [-1, ...middles]) {
    const ends = own.map((_, y) => figures.reduce(([left, right], { middle, rows: one }) => (!one[y] ? [left, right]
      : middle <= split ? [Math.max(left, one[y][1]), right] : [left, Math.min(right, one[y][0])]), [0, width]));
    const free = y => { // for a line that starts here
      let [left, right] = [0, width];
      for (let i = Math.max(0, y - 3); i < Math.min(limit, y + lineHeight); i++) { left = Math.max(left, ends[i][0]); right = Math.min(right, ends[i][1]); }
      return (right < width ? right - gapToFigure : right) - (left > 0 ? left + gapToFigure : 0);
    };
    let area = 0;
    let end = -1;
    let blocked = -1;
    for (let y = 0; y < limit; y++) {
      const room = free(y);
      if (room < width * least) { blocked = y; break; }
      area += room < width ? room * 0.9 : room; // short lines leave more air between the words
      if (area >= need) { end = y; break; }
    }
    if (end < 0 || (best && best.end <= end)) continue;
    // Where no text can stand any more, also below its end: the words may run longer than reckoned.
    for (let y = end; y < limit && blocked < 0; y++) if (free(y) < width * least) blocked = y;
    best = { end, blocked, ends };
  }
  if (!best) return null;
  const { end, blocked, ends } = best;
  const until = ends.slice(0, blocked < 0 ? limit : blocked);
  const wraps = [];
  const reached = until.slice(0, end + 2 * lineHeight);
  for (const [side, hit] of [['left', ([left]) => left > 0], ['right', ([, right]) => right < width]]) {
    if (!reached.some(hit)) continue;
    const edge = outline(until.map(one => (hit(one) ? (side === 'left' ? [0, one[0]] : [one[1], width]) : null)), box, side, 0);
    if (edge) wraps.push({ page: zone.page, zone: box, edge });
  }
  if (blocked >= 0 && blocked < end + 3 * lineHeight) wraps.push({ page: zone.page, zone: box, edge: { side: 'right', points: [], blocked: box.top + blocked } });
  return { wraps, end };
}

// All columns of a spread. Both pages move together, so that their first lines stay level.
// steps: what may be done to the frames to win room.
function flowText({ zones, figures, found = [], steps = roomier }) {
  const result = { wraps: [], lower: 0, problems: [] };
  let best = null;
  for (const step of steps) {
    if (step.up && best && zones.some(zone => zone.single === false)) break; // a title stands above the story
    const flows = zones.map((zone, index) => flowColumn(zone, figures[index].rows, step));
    const count = flows.filter(Boolean).length;
    if (!best || count > best.count) best = { flows, count, step };
    if (count === zones.length) break;
  }
  zones.forEach((zone, index) => {
    const name = zone.page === 'trai' ? 'trang trái' : 'trang phải';
    const flow = best.flows[index];
    const { up, out } = best.step;
    if (up || out) result.wraps.push({ page: zone.page, zone, edge: null, frame: { top: zone.top - up, left: zone.left - out, right: zone.right + out } });
    if (!flow) { result.problems.push(noRoom(name)); return; }
    result.wraps.push(...flow.wraps);
    const lines = (found[index] ? found[index].rows : []).slice(0, Math.round(zone.bottom - zone.top));
    const busy = lines.filter((row, y) => row && !(figures[index].rows[y + 14] || []).length).length;
    if (busy > lines.length * 0.2) result.problems.push(`Nền dưới chữ ở ${name} còn rối, chữ có thể khó đọc.`);
  });
  return result;
}

// Whether the words found a way around the people; a busy ground alone is something the finished picture can calm.
const noRoom = name => `Không đủ chỗ để chữ tránh nhân vật ở ${name}.`;
// A picture that leaves the story too little room; it is not put into the book by itself.
const isCramped = one => one.problems.some(text => /đủ chỗ/i.test(text));
// No picture may hide a word. wraps: without those that pushed text out of its frame, so that all of it is seen,
// over the picture. problems: what InDesign said of these wraps ("Chữ không đủ chỗ ở trang trái.").
const hidesOn = (page, problems) => problems.some(text => /^Chữ không đủ chỗ/.test(text) && text.includes(sideName(page)));
const readable = (wraps, problems) => wraps.filter(one => !one.edge || !hidesOn(one.page, problems));
const overPicture = (wraps, problems) => [...new Set(wraps.filter(one => one.edge && hidesOn(one.page, problems)).map(({ page }) => noRoom(sideName(page))))];
const hasRoom = flow => !flow.problems.some(text => /^Không đủ chỗ/.test(text));
// The least a sketch has to come down so that the words find their way around the people; null when even most is not enough.
// Better a little lower on calm ground than higher on a busy one.
function flowLowered({ zones, figures, found = [], most, step = 7 }) {
  const down = (list, points, empty) => list.map(one => ({ ...one, rows: [...Array(points).fill(empty), ...one.rows].slice(0, one.rows.length) }));
  let first = null;
  for (let points = step; points <= most; points += step) {
    const flow = flowText({ zones, figures: down(figures, points, []), found: down(found, points, null) });
    if (!flow.problems.length) return { points, wraps: flow.wraps, busy: [] };
    if (!first && hasRoom(flow)) first = { points, wraps: flow.wraps, busy: flow.problems };
  }
  return first;
}

// ---- A picture that was changed in Photoshop ----

const sideName = page => (page === 'trai' ? 'trang trái' : 'trang phải');
const reachOf = (zone, wraps) => (wraps.some(one => one.page === zone.page) ? textEnd : Math.min(textEnd, zone.bottom + 3 * lineHeight));
// Where a change can matter to the words: around the column, down to where its text may reach.
const textAreas = (zones, wraps) => around(zones).map((box, index) => ({ ...box, bottom: reachOf(zones[index], wraps) }));

// Only the text of the changed pages runs anew, the other page keeps its wraps as they are. When a changed
// page has too little room that way, both may move up by a line, as their first lines stay level: together.
// old: { wraps, problems } of before. figures may be null, then the pixels decide as in fitText().
function reflow({ zones, figures, found, wrap, pages, old }) {
  const fit = (list, steps) => {
    const index = list.map(zone => zones.indexOf(zone));
    const some = { zones: list, found: index.map(i => found[i]) };
    return figures ? flowText({ ...some, figures: index.map(i => figures[i]), steps }) : fitText({ ...some, wrap, canMove: false });
  };
  const changed = zones.filter(zone => pages.includes(zone.page));
  const kept = zones.filter(zone => !pages.includes(zone.page));
  if (!kept.length) return { ...fit(zones), together: false };
  const raised = old.wraps.find(one => one.frame && kept.some(({ page }) => page === one.page));
  const up = raised ? Math.round(raised.zone.top - raised.frame.top) : 0;
  const level = roomier.filter(step => step.up === up);
  const own = fit(changed, level.length ? level : roomier);
  if (figures && own.problems.some(text => /^Không đủ chỗ/.test(text))) {
    const all = fit(zones);
    if (!all.problems.some(text => /^Không đủ chỗ/.test(text))) return { ...all, together: true };
  }
  const stays = one => kept.some(({ page }) => page === one.page);
  return {
    wraps: [...old.wraps.filter(stays), ...own.wraps], together: false,
    problems: [...old.problems.filter(text => kept.some(({ page }) => text.includes(sideName(page))) && !changed.some(({ page }) => text.includes(sideName(page)))), ...own.problems],
  };
}

// The picture for somebody who has none. After the user took one away only a file with exactly that name will
// do, as the next best guess would be wrong as well.
function laterProfile({ character, refused, picked }, files) {
  if (!refused && !picked) return profileFor(character, files);
  const file = profileFor(character, files.filter(one => one.normalize('NFC') !== refused));
  return file && !doubtOf(character, file, files) ? file : '';
}
module.exports = { isCramped, readable, overPicture, pairPages, pairDiagram, pagePrompt, pairPrompt, laterProfile, doubtOf, calmPrompt, chapterSheetPrompt, textAreas, reflow, sideName, orderPeople, isMain, bandText, sceneBand, fitFigures, around, flowText, flowLowered, hasRoom, inks, wrapNames, roleNames, maxReferences, allowedWraps, besideFigure, isLow, diagramPage, sheetPrompt, finalPrompt, profileFor, namedIn, pickReferences, bindingsOf, outline, wrapShape, fitText };
