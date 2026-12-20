// What belongs to one kind of book: page, column, type and templates. plan.js and engine.js read the
// numbers from here only. Today there is one kind, the bilingual illustrated story of volume 53.
// Another kind gets its own object like this one and a choice in the panel; a kind that is not
// Vietnamese left / English right also needs work in plan.js, engine.js and layout.mjs.
const page = { width: 405.3543307086614, height: 575.4330708661417, bleed: 8.503937007874015 }; // 143 × 203 mm, bleed 3 mm

const corners = [
  { page: 'trai', top: 330, bottom: 640, left: -130, right: 130 },
  { page: 'phai', top: 330, bottom: 640, left: 2 * page.width - 130, right: 2 * page.width + 130 },
];

const story = {
  id: 'truyen-song-ngu', // written into ke-hoach.json: never rename
  name: 'Truyện tranh song ngữ',
  page,
  column: { vi: 48.19, en: 62.36, width: 294.8 },
  wide: 11, // how far a full page may grow on each side
  font: 'Minion Pro',
  size: 12,
  leading: 17,
  gap: 2.8346456692913384, // before and after each paragraph
  title: { size: 13, top: 136, bottom: 170 },
  print: { dpi: 300, soft: 200 }, // pictures: wanted, and where missing detail starts to show
  folio: { margin: 48.19, width: 40, top: 540, bottom: 556 },

  // Points on the 143 × 203 mm page, taken from volume 53. "capacity" is the height of text one page
  // holds in a normal column. It may pass the box a little: the engine widens a full frame by 7%.
  // Pages of "nhan-vat" and "hai-goc" lose some of their box to the figures the text runs around.
  // sides: the pictures a template holds, when it is not one over both pages.
  // high: of these, the ones that lie above their text.
  // leads: the pages where one large figure can stand at the outer edge, the spread says which (spread.lead).
  layouts: {
    'mo-chuong': { name: 'Mở chương', top: 202, height: 335, capacity: 315, picture: false, opening: true },
    'mo-chuong-hinh': { name: 'Mở chương có hình', top: 202, height: 280, capacity: 260, picture: true, opening: true },
    'chi-chu': { name: 'Chỉ chữ', top: 56, height: 480, capacity: 505, picture: false },
    'chu-tren-nen': { name: 'Chữ trên nền cảnh', top: 60, height: 460, capacity: 480, picture: true, old: true }, // only in chapters that have it already
    // calm: nobody and nothing to look at, the place of the picture next to it goes on behind the text.
    'nen-tinh': { name: 'Chữ trên nền tĩnh', top: 60, height: 460, capacity: 480, picture: true, calm: true },
    'canh-rong': { name: 'Một cảnh rộng', top: 48, height: 360, capacity: 375, picture: true },
    // foot: the text ends there, however long it is, and the picture has all above it.
    // trial: to be chosen by hand only, the panel does not take it by itself yet.
    'canh-tren': { name: 'Một cảnh rộng, chữ dưới', top: 250, height: 290, capacity: 270, picture: true, foot: 540, trial: true },
    'hai-canh': { name: 'Hai cảnh', top: 48, height: 360, capacity: 375, picture: true, sides: ['trai', 'phai'] },
    'so-le': { name: 'So le', top: { vi: 215, en: 48 }, height: 325, capacity: 340, picture: true, sides: ['trai', 'phai'], high: ['trai'] },
    'so-le-nguoc': { name: 'So le ngược', top: { vi: 48, en: 215 }, height: 325, capacity: 340, picture: true, sides: ['trai', 'phai'], high: ['phai'], trial: true },
    'hai-canh-lon': { name: 'Hai cảnh, nhân vật lớn', top: 48, height: 490, capacity: 385, picture: true, sides: ['trai', 'phai'], leads: ['trai', 'phai', 'hai-ben'], trial: true },
    'hai-canh-duoi': { name: 'Hai cảnh, chữ dưới', top: 250, height: 290, capacity: 270, picture: true, sides: ['trai', 'phai'], high: ['trai', 'phai'], foot: 540, trial: true },
    'ghep-canh': { name: 'Ba cảnh nhỏ', top: 48, height: 335, capacity: 350, picture: true, sides: ['trai', 'giua', 'phai'], old: true }, // only in chapters that have it already
    'nhan-vat': { name: 'Nhân vật lớn', top: 48, height: 490, capacity: 440, picture: true },
    'hai-goc': { name: 'Nhân vật hai góc', top: 48, height: 490, capacity: 425, picture: true },
    'mot-goc': { name: 'Nhân vật một góc', top: 48, height: 490, capacity: 400, picture: true, leads: ['trai', 'phai'], trial: true },
    'chu-duoi': { name: 'Hình trên, chữ dưới', top: 384, height: 160, capacity: 150, picture: true },
    'canh-lon': { name: 'Cảnh lớn, ít chữ', top: 56, height: 180, capacity: 190, picture: true },
    'tran-hinh': { name: 'Tràn hình, không chữ', top: 0, height: 0, capacity: 0, picture: true },
  },

  // The little that text may pass a capacity, less than a fifth of a line: the frame grows by more.
  slack: 3,

  // Beside a large figure the words may take this height at most. Longer, they run to the foot of the page, and a
  // figure drawn only a little larger than planned leaves them no room.
  besideFigure: 340,

  // The share of the page below (or above) the text that a picture needs when the moment is one of the
  // important ones. An opening keeps its own measure.
  importantPicture: 0.45,

  // Where the text runs around figures: one oval across the spine, or one in each outer corner.
  figures: {
    'nhan-vat': [{ top: 300, bottom: 620, left: page.width - 165, right: page.width + 165 }],
    'hai-goc': corners,
    'mot-goc': corners, // only the one of spread.lead, see figuresOf() in plan.js
    'hai-canh-lon': corners,
  },

  // When checkPlan calls a run of spreads monotonous: so many that look alike, with the same template and
  // pictures that differ by no more than alike, in percent of the page. Dense: from this height of text on.
  rhythm: { sameLayout: 3, alike: 10, dense: 400, denseRun: 4 },
};

module.exports = { book: story };
