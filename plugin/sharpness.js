'use strict';

// Match how sharp a result is with the photo around it.
//
// The model answers at its own size (1024-2048 px). Put back on a larger crop the result is
// enlarged and looks soft next to untouched pixels; on a small crop it is shrunk and can look
// too crisp. The result also shows the surroundings, so the fine detail of the same places is
// compared in both pictures, and two bands of the result are raised or lowered to match.
// Detail that the model never drew cannot come back; this makes the edges agree.

const reach = 5; // rows needed above and below for the widest filter and the limit window
const strongest = [3, 2];
const weakest = [0.5, 0.6];
// Share of white noise (variance) that ends up in each band, so grain is not taken for detail.
const noiseShare = (() => {
  const near = [0, 0.25, 0.5, 0.25, 0], wide = new Array(9).fill(0);
  for (let index = 0; index < 5; index++) for (const [step, weight] of [[-2, 0.25], [0, 0.5], [2, 0.25]]) wide[index + 2 + step] += near[index] * weight;
  let first = 0, second = 0;
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) {
    const small = (near[y - 2] ?? 0) * (near[x - 2] ?? 0);
    first += ((y === 4 && x === 4 ? 1 : 0) - small) ** 2;
    second += (small - wide[y] * wide[x]) ** 2;
  }
  return [first, second];
})();

function smooth(from, to, buffer, width, rows, step) {
  for (let y = 0; y < rows; y++) {
    const above = Math.max(0, y - step) * width, here = y * width, below = Math.min(rows - 1, y + step) * width;
    for (let x = 0; x < width; x++) buffer[here + x] = (from[above + x] + 2 * from[here + x] + from[below + x]) / 4;
    for (let x = 0; x < width; x++) {
      to[here + x] = (buffer[here + Math.max(0, x - step)] + 2 * buffer[here + x] + buffer[here + Math.min(width - 1, x + step)]) / 4;
    }
  }
}

function createStrip(width, rows) {
  const make = () => new Float32Array(width * rows);
  return { width, rows, light: make(), near: make(), wide: make(), buffer: make(), low: make(), high: make() };
}

// Split rows [from, from + rows) of a picture into light, light - near and near - wide.
function split(strip, data, components, height, from) {
  const { width, rows, light, near, wide, buffer } = strip;
  for (let y = 0, to = 0; y < rows; y++) {
    let at = Math.max(0, Math.min(height - 1, from + y)) * width * components;
    for (let x = 0; x < width; x++, at += components) light[to++] = 0.299 * data[at] + 0.587 * data[at + 1] + 0.114 * data[at + 2];
  }
  smooth(light, near, buffer, width, rows, 1);
  smooth(near, wide, buffer, width, rows, 2);
}

// Darkest and lightest of the 5x5 around every pixel: a raised edge may not pass them, which
// makes it steeper without the pale line that sharpening usually leaves beside it.
function limits(strip) {
  const { width, rows, light, low, high, buffer } = strip;
  for (const [out, pick] of [[low, Math.min], [high, Math.max]]) {
    for (let y = 0; y < rows; y++) {
      const a = Math.max(0, y - 2) * width, b = Math.max(0, y - 1) * width, c = y * width;
      const d = Math.min(rows - 1, y + 1) * width, e = Math.min(rows - 1, y + 2) * width;
      for (let x = 0; x < width; x++) buffer[c + x] = pick(light[a + x], light[b + x], light[c + x], light[d + x], light[e + x]);
      for (let x = 0; x < width; x++) {
        out[c + x] = pick(buffer[c + Math.max(0, x - 2)], buffer[c + Math.max(0, x - 1)], buffer[c + x],
          buffer[c + Math.min(width - 1, x + 1)], buffer[c + Math.min(width - 1, x + 2)]);
      }
    }
  }
}

// Faint texture (grain, JPEG marks) is raised much less than real edges.
const faint = 4;
const raise = (value, gain) => gain > 1 ? (gain - 1) * value * value * value / (value * value + faint * faint) : (gain - 1) * value;

function change(strip, index, gains) {
  const { light, near, wide, low, high } = strip;
  const value = light[index];
  const wanted = value + raise(value - near[index], gains[0]) + raise(near[index] - wide[index], gains[1]);
  return Math.max(low[index], Math.min(high[index], wanted)) - value;
}

/**
 * Gains for the two bands; gains is null when the surroundings already agree, and the whole
 * answer is null when they show too little detail to tell.
 * weight(x, y) is 0 for pixels that the edit touches or that one of the pictures lacks.
 */
function measureSharpness({ width, height, rendered, original, weight, noise }) {
  const inner = 24;
  const strips = Math.min(20, Math.max(1, Math.floor(height / inner)));
  const picture = createStrip(width, inner + 2 * reach);
  const photo = createStrip(width, inner + 2 * reach);
  const edited = createStrip(width, inner + 2 * reach);
  const places = [];
  for (let index = 0; index < strips; index++) places.push(Math.floor((index + 0.5) * (height - inner) / strips));
  const start = places.map(Math.round);

  // Mean square of both bands over the surroundings.
  const energy = (strip, from, sums) => {
    for (let y = 0; y < inner; y++) {
      for (let x = reach; x < width - reach; x++) {
        const share = weight(x, from + y);
        if (!share) continue;
        const at = (y + reach) * width + x;
        const fine = strip.light[at] - strip.near[at], coarse = strip.near[at] - strip.wide[at];
        sums[0] += share * fine * fine; sums[1] += share * coarse * coarse; sums[2] += share;
      }
    }
  };
  const result = gains => {
    const sums = [0, 0, 0];
    for (const from of start) {
      split(picture, rendered.data, rendered.components, height, from - reach);
      if (!gains) { energy(picture, from, sums); continue; }
      limits(picture);
      for (let index = 0; index < edited.light.length; index++) edited.light[index] = picture.light[index] + change(picture, index, gains);
      smooth(edited.light, edited.near, edited.buffer, width, edited.rows, 1);
      smooth(edited.near, edited.wide, edited.buffer, width, edited.rows, 2);
      energy(edited, from, sums);
    }
    return sums;
  };

  const target = [0, 0, 0];
  for (const from of start) {
    split(photo, original.data, original.components, height, from - reach);
    energy(photo, from, target);
  }
  const current = result(null);
  if (target[2] < 1000) return null;
  const detail = (sums, sigma) => [0, 1].map(band => Math.sqrt(Math.max(0, sums[band] / sums[2] - sigma * sigma * noiseShare[band])));
  const wanted = detail(target, noise.original);
  const before = detail(current, noise.rendered);
  // Plain sky or a white page: nothing to compare.
  if (wanted[0] < 0.4 || before[0] < 0.1 || before[1] < 0.1) return null;
  const ratio = before[0] / wanted[0];
  if (ratio > 0.92 && ratio < 1.2) return { gains: null };
  // Both bands go the same way: raising one while lowering the other would thin out dark lines.
  const soft = ratio < 1;
  const limit = (value, band) => Math.max(soft ? 1 : weakest[band], Math.min(soft ? strongest[band] : 1, value));
  let gains = [0, 1].map(band => limit(wanted[band] / before[band], band));
  let after = before;
  // The limits take some of the effect away, and one band leaks into the other: try and correct.
  for (let round = 0; round < 3; round++) {
    after = detail(result(gains), noise.rendered);
    if (round < 2) gains = gains.map((gain, band) => limit(1 + (gain - 1) + (wanted[band] - after[band]) / before[band], band));
  }
  return { gains, before: ratio, after: after[0] / wanted[0] };
}

// The same change goes to red, green and blue, so no colored fringes appear.
function applySharpness({ width, height, data, components }, gains) {
  const out = new Uint8Array(data.length);
  const inner = Math.min(height, 128);
  const strip = createStrip(width, inner + 2 * reach);
  for (let from = 0; from < height; from += inner) {
    split(strip, data, components, height, from - reach);
    limits(strip);
    const rows = Math.min(inner, height - from);
    for (let y = 0; y < rows; y++) {
      let at = (from + y) * width * components;
      let index = (y + reach) * width;
      for (let x = 0; x < width; x++, at += components, index++) {
        const add = change(strip, index, gains);
        for (let channel = 0; channel < 3; channel++) {
          const value = data[at + channel] + add;
          out[at + channel] = value <= 0 ? 0 : value >= 255 ? 255 : value + 0.5;
        }
        if (components === 4) out[at + 3] = data[at + 3];
      }
    }
  }
  return out;
}

module.exports = { measureSharpness, applySharpness };
