// What shape of picture goes to each model, and how the crop sits in it. Plain arithmetic, no Photoshop.
//
// Measured on 19 Dec 2026 (one picture, one run each): Codex and ChatGPT keep any shape from 1:3 to 3:1
// and put white bars in, or squeeze the picture, beyond that. Flow keeps the shapes in its own menu, up
// to 8:1. Its upright shapes and Antigravity have not been tried, so those still get a square.
const flowRatios = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 9], [21, 9], [4, 1], [8, 1]];
const longest = 3;
const nearSquare = 1.25;
const narrowContext = 0.2; // context is never lowered below this on its own, only when the user sets less
const narrowRim = 0.04; // unless the selection itself is already huge
const cropAreaLimit = 4096 * 4096;
const tolerance = 0.02; // models are off by a few pixels, Flow at 1K by about 1%

// flowShapes: the Connector can ask Flow for another shape than a square.
function frameRule(provider, { flowShapes = false } = {}) {
  if (provider === 'codex' || provider === 'chatgpt') return { kind: 'free' };
  if (provider === 'flow' && flowShapes) return { kind: 'list', ratios: flowRatios };
  return { kind: 'list', ratios: [[1, 1]] };
}

const apart = (a, b) => Math.abs(Math.log(a / b));
const nearest = (ratios, shape) => ratios.reduce((best, ratio) =>
  apart(ratio[0] / ratio[1], shape) < apart(best[0] / best[1], shape) ? ratio : best);

// The smallest frame of an allowed shape around width × height.
function frameAround(rule, width, height, doc) {
  let shape = width / height;
  const grown = to => width / height < to ? { width: Math.max(width, Math.round(height * to)), height }
    : { width, height: Math.max(height, Math.ceil(width / to - 1e-9)) };
  if (rule.kind === 'list') {
    // A shape the canvas can fill with real surroundings comes before a nearer one that needs bars.
    const fitting = rule.ratios.filter(([w, h]) => { const frame = grown(w / h); return frame.width <= doc.width && frame.height <= doc.height; });
    const [w, h] = nearest(fitting.length ? fitting : rule.ratios, shape);
    shape = w / h;
  } else if (Math.max(shape, 1 / shape) <= nearSquare && Math.max(width, height) <= Math.min(doc.width, doc.height)) {
    shape = 1;
  } else {
    shape = Math.min(longest, Math.max(1 / longest, shape));
  }
  return grown(shape);
}

// The most context up to `share` that passes; `least` when not even that does.
function shrinkContext(share, least, passes) {
  if (share <= least || passes(share)) return share;
  if (!passes(least)) return least;
  let low = least;
  for (let high = share, step = 0; step < 24; step++) {
    const middle = (low + high) / 2;
    if (passes(middle)) low = middle; else high = middle;
  }
  return low;
}

// doc, selection: { width, height } in document pixels. context: surroundings as a share of the longer
// side, the same number of pixels on every edge. answerSide: side of the square with as many pixels as
// the model returns. Gives the frame and the part of it the document fills, in document pixels.
function planFrame({ doc, selection, context, rule, answerSide }) {
  const width = Math.ceil(selection.width);
  const height = Math.ceil(selection.height);
  const extent = Math.max(width, height);
  const frameFor = share => {
    const around = Math.max(32, Math.ceil(extent * share));
    return frameAround(rule, Math.min(doc.width, width + around), Math.min(doc.height, height + around), doc);
  };
  const area = share => { const frame = frameFor(share); return frame.width * frame.height; };
  const inCanvas = share => { const frame = frameFor(share); return frame.width <= doc.width && frame.height <= doc.height; };
  let share = context;
  // Padding bars are the last resort: models tend to fill them or to re-frame the picture. Less context
  // is better, as long as that gets rid of them.
  if (inCanvas(Math.min(context, narrowContext))) share = shrinkContext(share, narrowContext, inCanvas);
  // Surroundings beyond what the model can answer in full detail would only make the edit softer.
  share = shrinkContext(share, narrowContext, value => area(value) <= answerSide * answerSide);
  share = shrinkContext(share, narrowRim, value => area(value) <= cropAreaLimit);
  const frame = frameFor(share);
  return {
    frame, crop: { width: Math.min(frame.width, doc.width), height: Math.min(frame.height, doc.height) },
    context: share, enlarged: Math.sqrt(frame.width * frame.height) / answerSide,
  };
}

// The same frame at the size it is sent in, never enlarged.
function sentSize(plan, inputSide) {
  const { frame, crop } = plan;
  const scale = Math.min(1, inputSide / Math.sqrt(frame.width * frame.height));
  const size = value => Math.max(1, Math.round(value * scale));
  return { outerWidth: size(frame.width), outerHeight: size(frame.height), width: size(crop.width), height: size(crop.height) };
}

// The listed shape a picture can be sent as ([w, h]), true for any shape that is fine as it is, or null.
function acceptedRatio(rule, width, height) {
  const shape = width / height;
  if (rule.kind === 'free') return Math.max(shape, 1 / shape) <= longest * (1 + tolerance) ? true : null;
  const ratio = nearest(rule.ratios, shape);
  return apart(ratio[0] / ratio[1], shape) <= tolerance ? ratio : null;
}

const sameShape = (a, b) => apart(a.width / a.height, b.width / b.height) <= tolerance;

// What a model that returns answerSide² pixels makes of this shape.
function answerSize(width, height, answerSide) {
  const scale = answerSide / Math.sqrt(width * height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

// Flat padding in the crop's own average edge color biases the model's white balance far less than
// neutral gray. Edge pixels are carried a little way (rim) into the bars: otherwise enlarging the
// result smears the bar color over the canvas edge. rgb holds width × height pixels.
function padPixels(rgb, width, height, outerWidth, outerHeight, rim) {
  const left = Math.floor((outerWidth - width) / 2);
  const top = Math.floor((outerHeight - height) / 2);
  if (width === outerWidth && height === outerHeight) return { bytes: rgb, left, top };
  const total = [0, 0, 0];
  let count = 0;
  const add = index => {
    for (let channel = 0; channel < 3; channel++) total[channel] += rgb[index * 3 + channel];
    count++;
  };
  for (let x = 0; x < width; x++) { add(x); add((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { add(y * width); add(y * width + width - 1); }
  const fill = total.map(value => Math.round(value / count));
  const bytes = new Uint8Array(outerWidth * outerHeight * 3);
  for (let offset = 0; offset < bytes.length; offset += 3) {
    bytes[offset] = fill[0]; bytes[offset + 1] = fill[1]; bytes[offset + 2] = fill[2];
  }
  for (let y = Math.max(0, top - rim); y < Math.min(outerHeight, top + height + rim); y++) {
    const row = Math.max(0, Math.min(height - 1, y - top)) * width;
    for (let x = Math.max(0, left - rim); x < Math.min(outerWidth, left + width + rim); x++) {
      const from = (row + Math.max(0, Math.min(width - 1, x - left))) * 3;
      const to = (y * outerWidth + x) * 3;
      bytes[to] = rgb[from]; bytes[to + 1] = rgb[from + 1]; bytes[to + 2] = rgb[from + 2];
    }
  }
  return { bytes, left, top };
}

// Flow stamps a star near the lower right corner: centered 17% of the shorter side from both edges and
// about 7% wide on the three wide pictures measured. This is where it can be, in crop pixels.
function watermarkBox({ crop, frame }) {
  const short = Math.min(frame.width, frame.height);
  const offsetX = Math.floor((frame.width - crop.width) / 2);
  const offsetY = Math.floor((frame.height - crop.height) / 2);
  const from = (size, offset) => Math.max(0, Math.floor(size - short * 0.22) - offset);
  const to = (size, offset, limit) => Math.min(limit, Math.ceil(size - short * 0.12) - offset);
  return {
    left: from(frame.width, offsetX), top: from(frame.height, offsetY),
    right: to(frame.width, offsetX, crop.width), bottom: to(frame.height, offsetY, crop.height),
  };
}

// True when the edit would take the star along.
function touchesWatermark({ coverage, crop, frame }) {
  const box = watermarkBox({ crop, frame });
  for (let y = box.top; y < box.bottom; y++) {
    for (let x = box.left; x < box.right; x++) {
      if (coverage[y * crop.width + x]) return true;
    }
  }
  return false;
}

module.exports = {
  frameRule, frameAround, planFrame, sentSize, acceptedRatio, sameShape, answerSize, padPixels, watermarkBox, touchesWatermark, longest, narrowContext,
};
