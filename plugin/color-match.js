'use strict';

// Harmonize a GPT Image edit with the original Photoshop crop.
//
// The model redraws the whole crop, so pixels outside the selection should be
// unchanged. Whatever differs there is model drift (offset, white balance,
// contrast, light falloff, softness, a small shift or zoom). We measure that
// drift outside the mask and undo it over the whole result, including the
// inside of the selection where the new content lives.

const { chamferDistances, softenEdges, NONZERO } = require('./edge-blend.js');
const { measureSharpness, applySharpness } = require('./sharpness.js');
const { moveEdge } = require('./edge-seam.js');

const edgeGap = 2; // analysis pixels ignored next to the mask edge
const minSamples = 400;
// Sharpness is compared mostly this close to the edit, as a share of the crop side.
const nearShare = 0.08;
// The model answers at ~1024 px, so measuring drift at this size loses nothing
// and keeps every per-pixel pass at full resolution down to one.
const analysisSide = 768;
// Mean luma difference (0-255) around the selection above which the result is
// treated as possibly re-framed and searched for a large shift or zoom.
const reframedCost = 2;
// A large shift or zoom is believed only when the surroundings really correlate
// there; below the lower bound the result is reported as not matching at all.
const reframedMatch = 0.5;
const lostMatch = 0.25;
// Share of the selection that a re-framed result may leave without pixels.
const missingLimit = 0.3;
// A framing that loses more than that is still right when the surroundings fit
// this well. Beyond the second limit too little is left to be worth placing.
const surelyMatched = 0.7;
const surelyMissingLimit = 0.6;

function clamp8(value) {
  return value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
}

function luma(data, offset) {
  return (data[offset] + 2 * data[offset + 1] + data[offset + 2]) / 4;
}

function median(values, count, binSize, bins) {
  const histogram = new Uint32Array(bins);
  for (let index = 0; index < count; index++) {
    histogram[Math.min(bins - 1, Math.floor(values[index] / binSize))]++;
  }
  let seen = 0;
  for (let bin = 0; bin < bins; bin++) {
    seen += histogram[bin];
    if (seen * 2 >= count) return (bin + 0.5) * binSize;
  }
  return bins * binSize;
}

function sampleIndices(usable, count, limit) {
  const stride = Math.max(1, Math.floor(count / limit));
  const indices = new Uint32Array(Math.ceil(count / stride));
  let seen = 0;
  let taken = 0;
  for (let index = 0; index < usable.length && taken < indices.length; index++) {
    if (!usable[index]) continue;
    if (seen++ % stride === 0) indices[taken++] = index;
  }
  return indices.subarray(0, taken);
}

function bilinear(values, width, height, x, y) {
  if (x < 0) x = 0; else if (x > width - 1) x = width - 1;
  if (y < 0) y = 0; else if (y > height - 1) y = height - 1;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const top = values[y0 * width + x0] * (1 - fx) + values[y0 * width + x1] * fx;
  const bottom = values[y1 * width + x0] * (1 - fx) + values[y1 * width + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}

// Search the zoom + shift that best maps the result onto the original, first
// on a ~320 px luminance proxy, then at full resolution for the shift. Usually
// the drift is a few pixels, but the model sometimes re-frames the crop (often
// when it fills the padding bars), moving everything by a fifth of the image or
// more, so a coarse wide search runs too and wins only if it fits better.
// `box` is the selection: a framing that leaves it without pixels is refused.
// Returns { transform, lost }; lost means no framing matches the surroundings.
function estimateAlignment(rendered, rc, original, oc, width, height, usable, usableCount, box) {
  const factor = Math.max(1, Math.ceil(Math.max(width, height) / 320));
  const lw = Math.ceil(width / factor);
  const lh = Math.ceil(height / factor);
  const lowOriginal = new Float32Array(lw * lh);
  const lowRendered = new Float32Array(lw * lh);
  const lowUsable = new Float32Array(lw * lh);
  const lowCount = new Float32Array(lw * lh);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / factor) * lw;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const cell = row + Math.floor(x / factor);
      lowOriginal[cell] += luma(original, index * oc);
      lowRendered[cell] += luma(rendered, index * rc);
      lowUsable[cell] += usable[index];
      lowCount[cell]++;
    }
  }
  for (let cell = 0; cell < lowCount.length; cell++) {
    lowOriginal[cell] /= lowCount[cell];
    lowRendered[cell] /= lowCount[cell];
  }
  const radius = Math.min(6, Math.ceil(16 / factor));
  const cells = [];
  for (let y = radius + 1; y < lh - radius - 1; y++) {
    for (let x = radius + 1; x < lw - radius - 1; x++) {
      const cell = y * lw + x;
      if (lowUsable[cell] >= lowCount[cell] * 0.95) cells.push(cell);
    }
  }
  if (cells.length < 60) return { transform: null, lost: false };
  const step = Math.max(1, Math.floor(cells.length / 2500));
  const picked = cells.filter((_, index) => index % step === 0);
  const cx = (lw - 1) / 2;
  const cy = (lh - 1) / 2;
  // Brightness offset between result and original under a transform. It is
  // measured where the transform puts the samples: at the wrong framing the
  // average difference is meaningless and would bias the search.
  const offsetAt = (scale, dx, dy) => {
    let total = 0;
    let inside = 0;
    for (const cell of picked) {
      const x = cell % lw;
      const y = (cell - x) / lw;
      const sx = cx + (x - cx) * scale + dx;
      const sy = cy + (y - cy) * scale + dy;
      if (sx < 0 || sy < 0 || sx > lw - 1 || sy > lh - 1) continue;
      total += lowOriginal[cell] - bilinear(lowRendered, lw, lh, sx, sy);
      inside++;
    }
    return inside ? total / inside : 0;
  };
  let offset = offsetAt(1, 0, 0);
  // Mean difference over the samples that land inside the result; Infinity
  // when too few do (a huge shift that would only compare clamped edges).
  // Without a fixed offset (wide search), each candidate's own mean is removed.
  const differences = new Float32Array(picked.length);
  const cost = (scale, dx, dy, cells = picked, fixed = true) => {
    let inside = 0;
    let sum = 0;
    for (const cell of cells) {
      const x = cell % lw;
      const y = (cell - x) / lw;
      const sx = cx + (x - cx) * scale + dx;
      const sy = cy + (y - cy) * scale + dy;
      if (sx < 0 || sy < 0 || sx > lw - 1 || sy > lh - 1) continue;
      const difference = lowOriginal[cell] - bilinear(lowRendered, lw, lh, sx, sy);
      differences[inside++] = difference;
      sum += difference;
    }
    if (inside < cells.length * 0.4) return Infinity;
    const center = fixed ? offset : sum / inside;
    let total = 0;
    for (let index = 0; index < inside; index++) total += Math.abs(differences[index] - center);
    return total / inside;
  };
  const identity = cost(1, 0, 0);
  // Coarse to fine around a start: every shift at its zoom, then every zoom
  // around the best shift, then the shift again around the best zoom.
  const search = start => {
    let best = { ...start, cost: cost(start.scale, start.dx, start.dy) };
    for (let dy = start.dy - radius; dy <= start.dy + radius; dy++) {
      for (let dx = start.dx - radius; dx <= start.dx + radius; dx++) {
        const value = cost(start.scale, dx, dy);
        if (value < best.cost) best = { scale: start.scale, dx, dy, cost: value };
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      const center = best;
      for (let scale = start.scale - 0.03; scale <= start.scale + 0.0301; scale += 0.0075) {
        for (let dy = center.dy - 1; dy <= center.dy + 1; dy++) {
          for (let dx = center.dx - 1; dx <= center.dx + 1; dx++) {
            const value = cost(scale, dx, dy);
            if (value < best.cost) best = { scale, dx, dy, cost: value };
          }
        }
      }
    }
    return best;
  };
  let best = search({ scale: 1, dx: 0, dy: 0 });
  let lost = false;
  if (best.cost > reframedCost) {
    // Drawn detail only: broad light and dark areas (a white page over a busy
    // scene) line up at many wrong framings.
    const detail = values => {
      const fine = blur(values, lw, lh, 1);
      const broad = blur(values, lw, lh, 8);
      return fine.map((value, index) => value - broad[index]);
    };
    const smoothOriginal = detail(lowOriginal);
    const smoothRendered = detail(lowRendered);
    const few = picked.filter((_, index) => index % Math.max(1, Math.floor(picked.length / 500)) === 0);
    // Share of the selection that falls outside the result under a transform.
    const missing = (scale, dx, dy) => {
      const left = Math.max(box.left / factor, cx + (-cx - dx) / scale);
      const right = Math.min(box.right / factor, cx + (lw - cx - dx) / scale);
      const top = Math.max(box.top / factor, cy + (-cy - dy) / scale);
      const bottom = Math.min(box.bottom / factor, cy + (lh - cy - dy) / scale);
      const area = (box.right - box.left) * (box.bottom - box.top) / (factor * factor);
      return 1 - Math.max(0, right - left) * Math.max(0, bottom - top) / area;
    };
    // Correlation of the surroundings under a transform. Unlike a difference it
    // cannot be won by laying flat areas (sky, paper) on top of each other.
    const match = (scale, dx, dy, cells) => {
      let inside = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
      for (const cell of cells) {
        const x = cell % lw;
        const y = (cell - x) / lw;
        const sx = Math.round(cx + (x - cx) * scale + dx);
        const sy = Math.round(cy + (y - cy) * scale + dy);
        if (sx < 0 || sy < 0 || sx >= lw || sy >= lh) continue;
        const u = smoothOriginal[cell], v = smoothRendered[sy * lw + sx];
        inside++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v;
      }
      if (inside < cells.length * 0.4) return { value: 0, inside: 0 };
      const va = aa / inside - (a / inside) ** 2;
      const vb = bb / inside - (b / inside) ** 2;
      if (va < 16 || vb < 16) return { value: 0, inside: inside / cells.length }; // too flat to tell
      return { value: (ab / inside - a * b / inside / inside) / Math.sqrt(va * vb), inside: inside / cells.length };
    };
    // Samples thrown outside the result count against a framing: otherwise it
    // could drop most of the surroundings and match the little that is left.
    const score = (scale, dx, dy, cells) => {
      const { value, inside } = match(scale, dx, dy, cells);
      return value - 0.3 * (1 - inside);
    };
    // Every zoom 70-135 % and shift up to 35 % of each side on a sparse grid;
    // the best few zooms are then refined jointly with their shift.
    const stepX = Math.max(1, Math.round(lw / 80));
    const stepY = Math.max(1, Math.round(lh / 80));
    const reachX = Math.round(lw * 0.35 / stepX) * stepX;
    const reachY = Math.round(lh * 0.35 / stepY) * stepY;
    const wideSearch = allowed => {
      const candidates = [];
      for (let scale = 0.7; scale <= 1.3501; scale += 0.025) {
        let top = null;
        for (let dy = -reachY; dy <= reachY; dy += stepY) {
          for (let dx = -reachX; dx <= reachX; dx += stepX) {
            if (missing(scale, dx, dy) > allowed) continue;
            const value = score(scale, dx, dy, few);
            if (!top || value > top.value) top = { scale, dx, dy, value };
          }
        }
        if (top) candidates.push(top);
      }
      candidates.sort((first, second) => second.value - first.value);
      let far = null;
      for (const start of candidates.slice(0, 4)) {
        for (let scale = start.scale - 0.0225; scale <= start.scale + 0.0226; scale += 0.0075) {
          for (let dy = start.dy - stepY - 1; dy <= start.dy + stepY + 1; dy++) {
            for (let dx = start.dx - stepX - 1; dx <= start.dx + stepX + 1; dx++) {
              if (missing(scale, dx, dy) > allowed) continue;
              const value = score(scale, dx, dy, few);
              if (!far || value > far.value) far = { scale, dx, dy, value };
            }
          }
        }
      }
      return far;
    };
    const nearMatch = match(best.scale, best.dx, best.dy, picked).value;
    let finalMatch = nearMatch;
    const consider = (start, needed, allowed) => {
      if (!start) return false;
      const keptOffset = offset;
      offset = offsetAt(start.scale, start.dx, start.dy);
      const fine = search(start);
      const fineMatch = match(fine.scale, fine.dx, fine.dy, picked).value;
      if (fineMatch >= needed && 1 - fineMatch < (1 - finalMatch) * 0.6 && missing(fine.scale, fine.dx, fine.dy) <= allowed + 0.02) {
        best = fine;
        finalMatch = fineMatch;
        return true;
      }
      offset = keptOffset;
      return false;
    };
    consider(wideSearch(missingLimit), reframedMatch, missingLimit);
    // Near a canvas edge even a moderate shift throws away much of the selection.
    // A framing found right at the first limit may be a compromise with it.
    if ((finalMatch < surelyMatched || missing(best.scale, best.dx, best.dy) > missingLimit * 0.8) && consider(wideSearch(0.95), surelyMatched, 0.95) &&
        missing(best.scale, best.dx, best.dy) > surelyMissingLimit) return { transform: null, lost: true };
    let mean = 0, square = 0;
    for (const cell of picked) { mean += smoothOriginal[cell]; square += smoothOriginal[cell] ** 2; }
    mean /= picked.length;
    // Only detailed surroundings can prove that the framing was lost.
    lost = finalMatch < lostMatch && square / picked.length - mean * mean > 100;
  }
  if (lost) return { transform: null, lost };
  const coarse = { scale: best.scale, dx: best.dx * factor, dy: best.dy * factor };
  return { transform: refineAlignment(rendered, rc, original, oc, width, height, usable, usableCount, box, coarse), lost: false };
}

// Solve zoom and shift together, to a fraction of a pixel, by robust least squares on
// brightness. A zoom that is slightly off hardly shows in the middle of the crop but moves
// its corners by many pixels, and a selection at a canvas corner sits exactly there.
// Returns null when the result already sits right.
function refineAlignment(rendered, rc, original, oc, width, height, usable, usableCount, box, start) {
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const reach = Math.max(width, height) / 2;
  const toLuma = (data, components) => {
    const out = new Float32Array(width * height);
    for (let index = 0; index < out.length; index++) out[index] = luma(data, index * components);
    return out;
  };
  const sharp = [toLuma(original, oc), toLuma(rendered, rc)];
  const indices = sampleIndices(usable, usableCount, 16000);
  const count = indices.length;
  // The surroundings next to the selection matter most: that is where the seam is.
  const near = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = indices[i] % width, y = (indices[i] - x) / width;
    const away = Math.hypot(Math.max(0, box.left - x, x - box.right), Math.max(0, box.top - y, y - box.bottom)) / (reach * 0.5);
    near[i] = 1 / (1 + away * away);
  }
  const residuals = new Float32Array(count);
  const absolute = new Float32Array(count);
  const measure = ([from, to], { scale, dx, dy }) => {
    let inside = 0, a = 0, b = 0, bb = 0, ab = 0;
    for (let i = 0; i < count; i++) {
      const x = indices[i] % width, y = (indices[i] - x) / width;
      const sx = cx + (x - cx) * scale + dx, sy = cy + (y - cy) * scale + dy;
      if (sx < 1 || sy < 1 || sx > width - 2 || sy > height - 2) { residuals[i] = NaN; continue; }
      const u = from[indices[i]], v = bilinear(to, width, height, sx, sy);
      residuals[i] = v;
      inside++; a += u; b += v; bb += v * v; ab += u * v;
    }
    // The model also changes contrast a little; left in, that would hide a small shift.
    const variance = bb - b * b / Math.max(1, inside);
    const contrast = variance > inside ? Math.max(0.7, Math.min(1.4, (ab - a * b / inside) / variance)) : 1;
    const offset = inside ? (a - contrast * b) / inside : 0;
    let used = 0, total = 0;
    for (let i = 0; i < count; i++) {
      if (residuals[i] !== residuals[i]) continue;
      residuals[i] = from[indices[i]] - contrast * residuals[i] - offset;
      absolute[used++] = Math.abs(residuals[i]);
      total += Math.abs(residuals[i]);
    }
    // On a mostly white page the median is nearly zero and would throw out the drawn
    // lines, the only thing that shows the position; the mean keeps them in.
    return { inside, contrast, spread: Math.max(1, 1.4826 * median(absolute, used, 0.125, 2048), 1.5 * total / Math.max(1, used)) };
  };
  // Compare positions on the samples both of them cover, outliers capped.
  const gainOf = (pair, next, current) => {
    const a = measure(pair, current);
    const before = residuals.slice();
    const b = measure(pair, next);
    if (b.inside < count * 0.3) return -1;
    const cap = 3 * Math.max(a.spread, b.spread);
    let was = 0, now = 0;
    for (let i = 0; i < count; i++) {
      if (before[i] !== before[i] || residuals[i] !== residuals[i]) continue;
      was += near[i] * Math.min(cap, Math.abs(before[i]));
      now += near[i] * Math.min(cap, Math.abs(residuals[i]));
    }
    return was ? 1 - now / was : 0; // share of the difference that goes away
  };
  const solveAt = (pair, from, rounds) => {
    let current = from;
    const to = pair[1];
    for (let round = 0; round < rounds; round++) {
      const { inside, contrast, spread } = measure(pair, current);
      if (inside < minSamples / 2) break;
      const limit = 4.7 * spread;
      const m = new Float64Array(16); // normal matrix for zoom, dx, dy, brightness
      const v = new Float64Array(4);
      for (let i = 0; i < count; i++) {
        const r = residuals[i];
        if (!(Math.abs(r) < limit)) continue;
        const x = indices[i] % width, y = (indices[i] - x) / width;
        const sx = cx + (x - cx) * current.scale + current.dx, sy = cy + (y - cy) * current.scale + current.dy;
        const gx = (bilinear(to, width, height, sx + 1, sy) - bilinear(to, width, height, sx - 1, sy)) * contrast / 2;
        const gy = (bilinear(to, width, height, sx, sy + 1) - bilinear(to, width, height, sx, sy - 1)) * contrast / 2;
        const row = [(gx * (x - cx) + gy * (y - cy)) / reach, gx, gy, 1];
        const weight = near[i] * (1 - (r / limit) ** 2) ** 2;
        for (let a = 0; a < 4; a++) {
          v[a] += weight * row[a] * r;
          for (let b = 0; b < 4; b++) m[a * 4 + b] += weight * row[a] * row[b];
        }
      }
      // A little resistance, so flat surroundings do not invent a zoom.
      const damping = (m[5] + m[10]) * 0.002 + 1e-3;
      for (let a = 0; a < 3; a++) m[a * 4 + a] += damping;
      const step = solve4(m, v);
      if (!step) break;
      const longest = Math.max(Math.abs(step[0]), Math.abs(step[1]), Math.abs(step[2]));
      let keep = Math.min(1, 4 / Math.max(1e-9, longest)); // at most 4 px a round
      let next = null;
      for (let attempt = 0; attempt < 4 && !next; attempt++, keep /= 2) {
        const tried = { scale: current.scale + step[0] * keep / reach, dx: current.dx + step[1] * keep, dy: current.dy + step[2] * keep };
        if (gainOf(pair, tried, current) > 0) next = tried;
      }
      if (!next) break;
      current = next;
      if (longest < 0.01) break;
    }
    return current;
  };
  const levels = [4, 1].map(radius => sharp.map(values => blur(values, width, height, radius)));
  const asIs = { scale: 1, dx: 0, dy: 0 };
  let best = asIs;
  for (const from of [asIs, start]) {
    const found = levels.reduce((current, pair) => solveAt(pair, current, 20), from);
    if (gainOf(levels[1], found, best) > 0) best = found;
  }
  // Believe a move only when drawn detail around the selection really lines up there, better
  // than it does now: flat or repainted surroundings would otherwise pull it anywhere.
  const detail = sharp.map(values => {
    const fine = blur(values, width, height, 2);
    const broad = blur(values, width, height, 12);
    return fine.map((value, index) => value - broad[index]);
  });
  const agreement = ({ scale, dx, dy }) => {
    let inside = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (const index of indices) {
      const x = index % width, y = (index - x) / width;
      const sx = cx + (x - cx) * scale + dx, sy = cy + (y - cy) * scale + dy;
      if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) continue;
      const u = detail[0][index], v = bilinear(detail[1], width, height, sx, sy);
      inside++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v;
    }
    const va = aa / inside - (a / inside) ** 2, vb = bb / inside - (b / inside) ** 2;
    return va > 2 && vb > 2 ? (ab / inside - a * b / inside / inside) / Math.sqrt(va * vb) : 0;
  };
  const moved = Math.max(...[[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]].map(([x, y]) =>
    Math.hypot((x - cx) * (best.scale - 1) + best.dx, (y - cy) * (best.scale - 1) + best.dy)));
  if (moved < 0.25 || gainOf(levels[1], best, asIs) < 0.005) return null;
  const agreed = agreement(best);
  return agreed >= reframedMatch && agreed > agreement(asIs) ? best : null;
}

function solve4(m, v) {
  for (let column = 0; column < 4; column++) {
    let pivot = column;
    for (let row = column + 1; row < 4; row++) if (Math.abs(m[row * 4 + column]) > Math.abs(m[pivot * 4 + column])) pivot = row;
    if (Math.abs(m[pivot * 4 + column]) < 1e-9) return null;
    if (pivot !== column) {
      for (let k = 0; k < 4; k++) [m[pivot * 4 + k], m[column * 4 + k]] = [m[column * 4 + k], m[pivot * 4 + k]];
      [v[pivot], v[column]] = [v[column], v[pivot]];
    }
    for (let row = 0; row < 4; row++) {
      if (row === column) continue;
      const share = m[row * 4 + column] / m[column * 4 + column];
      for (let k = column; k < 4; k++) m[row * 4 + k] -= share * m[column * 4 + k];
      v[row] -= share * v[column];
    }
  }
  return [0, 1, 2, 3].map(k => v[k] / m[k * 4 + k]);
}

// Box blur, with the window cut at the borders.
function blur(values, width, height, radius) {
  const pass = (input, length, lines, step, jump) => {
    const out = new Float32Array(input.length);
    for (let line = 0; line < lines; line++) {
      const base = line * jump;
      let total = 0, count = 0;
      for (let i = 0; i < Math.min(length, radius); i++) { total += input[base + i * step]; count++; }
      for (let i = 0; i < length; i++) {
        if (i + radius < length) { total += input[base + (i + radius) * step]; count++; }
        if (i - radius > 0) { total -= input[base + (i - radius - 1) * step]; count--; }
        out[base + i * step] = total / count;
      }
    }
    return out;
  };
  return pass(pass(values, width, height, 1, width), height, width, width, 1);
}

// Selection bounds in a coverage map, right and bottom exclusive.
function coverageBox(coverage, width, height) {
  const box = { left: width, top: height, right: 0, bottom: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!coverage[y * width + x]) continue;
      if (x < box.left) box.left = x;
      if (x >= box.right) box.right = x + 1;
      if (y < box.top) box.top = y;
      box.bottom = y + 1;
    }
  }
  return box.right ? box : { left: 0, top: 0, right: width, bottom: height };
}

// Part of the crop that a transform really covers, in crop pixels. A gap of a
// few pixels is filled by mirroring the edge; a wider one stays empty.
function coveredRange(size, scale, shift) {
  const center = (size - 1) / 2;
  const from = center + (-center - shift) / scale;
  const to = center + (center - shift) / scale;
  const tolerance = Math.max(2, size * 0.02);
  return [from > tolerance ? Math.ceil(from) : 0, size - 1 - to > tolerance ? Math.floor(to) + 1 : size];
}

function missingShare(coverage, width, height, [left, right], [top, bottom]) {
  let selected = 0;
  let empty = 0;
  for (let y = 0; y < height; y++) {
    const outside = y < top || y >= bottom;
    for (let x = 0; x < width; x++) {
      if (!coverage[y * width + x]) continue;
      selected++;
      if (outside || x < left || x >= right) empty++;
    }
  }
  return selected ? empty / selected : 0;
}

function resample(data, components, width, height, { scale, dx, dy }) {
  const output = new Uint8Array(data.length);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y++) {
    let sy = cy + (y - cy) * scale + dy;
    if (sy < 0) sy = 0; else if (sy > height - 1) sy = height - 1;
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      let sx = cx + (x - cx) * scale + dx;
      if (sx < 0) sx = 0; else if (sx > width - 1) sx = width - 1;
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const a = (y0 * width + x0) * components;
      const b = (y0 * width + x1) * components;
      const c = (y1 * width + x0) * components;
      const d = (y1 * width + x1) * components;
      const out = (y * width + x) * components;
      for (let channel = 0; channel < components; channel++) {
        const top = data[a + channel] * (1 - fx) + data[b + channel] * fx;
        const bottom = data[c + channel] * (1 - fx) + data[d + channel] * fx;
        output[out + channel] = clamp8(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return output;
}

// Robust per-channel tone curve: a regularized linear fit plus a three-zone
// (shadow / midtone / highlight) correction, solved on matching pixel pairs.
// Returns { luts, threshold } or null when there are too few usable samples.
function fitColor(rendered, rc, original, oc, indices) {
  const count = indices.length;
  if (count < minSamples) return null;
  const xs = new Float32Array(count);
  const ys = new Float32Array(count);
  const residuals = new Float32Array(count);
  const inlier = new Uint8Array(count);
  const luts = [];
  let threshold = 0;
  for (let channel = 0; channel < 3; channel++) {
    for (let index = 0; index < count; index++) {
      xs[index] = rendered[indices[index] * rc + channel];
      ys[index] = original[indices[index] * oc + channel];
    }
    inlier.fill(1);
    let a = 1;
    let b = 0;
    let limit = 255;
    for (let round = 0; round < 3; round++) {
      let m = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let index = 0; index < count; index++) {
        if (!inlier[index]) continue;
        const x = xs[index];
        const y = ys[index];
        m++; sx += x; sy += y; sxx += x * x; sxy += x * y;
      }
      if (m < minSamples / 2) return null;
      const mx = sx / m;
      const my = sy / m;
      const variance = sxx / m - mx * mx;
      const covariance = sxy / m - mx * my;
      const prior = 60; // pull the gain toward 1 on flat backgrounds
      a = Math.max(0.8, Math.min(1.25, (covariance + prior) / (variance + prior)));
      b = my - a * mx;
      let used = 0;
      for (let index = 0; index < count; index++) {
        const residual = Math.abs(ys[index] - a * xs[index] - b);
        if (inlier[index]) residuals[used++] = residual;
      }
      const mad = median(residuals, used, 0.25, 1024);
      limit = Math.max(8, 3 * 1.4826 * mad);
      for (let index = 0; index < count; index++) {
        inlier[index] = Math.abs(ys[index] - a * xs[index] - b) <= limit ? 1 : 0;
      }
    }
    threshold = Math.max(threshold, limit);
    const centers = [40, 128, 216];
    const zones = centers.map(center => {
      let weight = 0;
      let total = 0;
      for (let index = 0; index < count; index++) {
        if (!inlier[index]) continue;
        const w = Math.max(0, 1 - Math.abs(xs[index] - center) / 88);
        if (!w) continue;
        weight += w;
        total += w * (ys[index] - a * xs[index] - b);
      }
      if (weight < 150) return 0;
      return Math.max(-16, Math.min(16, total / weight)) * Math.min(1, weight / 600);
    });
    const lut = new Uint8Array(256);
    for (let value = 0; value < 256; value++) {
      let zone;
      if (value <= centers[0]) zone = zones[0];
      else if (value >= centers[2]) zone = zones[2];
      else if (value <= centers[1]) {
        const t = (value - centers[0]) / (centers[1] - centers[0]);
        zone = zones[0] * (1 - t) + zones[1] * t;
      } else {
        const t = (value - centers[1]) / (centers[2] - centers[1]);
        zone = zones[1] * (1 - t) + zones[2] * t;
      }
      const shift = Math.max(-48, Math.min(48, a * value + b + zone - value));
      lut[value] = clamp8(value + shift);
      if (value && lut[value] < lut[value - 1]) lut[value] = lut[value - 1];
    }
    luts.push(lut);
  }
  return { luts, threshold };
}

// Fill a smooth residual field from sparse cells (pull-push), then blur it.
function pullPush(values, weights, width, height) {
  const levels = [{ values, weights, width, height }];
  while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
    const fine = levels.at(-1);
    const w = Math.ceil(fine.width / 2);
    const h = Math.ceil(fine.height / 2);
    const coarseValues = new Float32Array(w * h * 3);
    const coarseWeights = new Float32Array(w * h);
    for (let y = 0; y < fine.height; y++) {
      for (let x = 0; x < fine.width; x++) {
        const cell = y * fine.width + x;
        const weight = fine.weights[cell];
        if (!weight) continue;
        const target = (y >> 1) * w + (x >> 1);
        coarseWeights[target] += weight;
        for (let channel = 0; channel < 3; channel++) {
          coarseValues[target * 3 + channel] += fine.values[cell * 3 + channel] * weight;
        }
      }
    }
    for (let cell = 0; cell < coarseWeights.length; cell++) {
      if (!coarseWeights[cell]) continue;
      for (let channel = 0; channel < 3; channel++) coarseValues[cell * 3 + channel] /= coarseWeights[cell];
      coarseWeights[cell] = Math.min(1, coarseWeights[cell]);
    }
    levels.push({ values: coarseValues, weights: coarseWeights, width: w, height: h });
  }
  for (let level = levels.length - 2; level >= 0; level--) {
    const fine = levels[level];
    const coarse = levels[level + 1];
    const plane = new Float32Array(coarse.width * coarse.height);
    for (let channel = 0; channel < 3; channel++) {
      for (let cell = 0; cell < plane.length; cell++) plane[cell] = coarse.values[cell * 3 + channel];
      for (let y = 0; y < fine.height; y++) {
        for (let x = 0; x < fine.width; x++) {
          const cell = y * fine.width + x;
          const weight = Math.min(1, fine.weights[cell]);
          if (weight >= 1) continue;
          const up = bilinear(plane, coarse.width, coarse.height, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5);
          fine.values[cell * 3 + channel] = fine.values[cell * 3 + channel] * weight + up * (1 - weight);
        }
      }
    }
  }
  const out = levels[0].values;
  const temp = new Float32Array(out.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let channel = 0; channel < 3; channel++) {
          let total = 0;
          let n = 0;
          for (let oy = -1; oy <= 1; oy++) {
            const yy = y + oy;
            if (yy < 0 || yy >= height) continue;
            for (let ox = -1; ox <= 1; ox++) {
              const xx = x + ox;
              if (xx < 0 || xx >= width) continue;
              total += out[(yy * width + xx) * 3 + channel];
              n++;
            }
          }
          temp[(y * width + x) * 3 + channel] = total / n;
        }
      }
    }
    out.set(temp);
  }
  for (let index = 0; index < out.length; index++) out[index] = Math.max(-32, Math.min(32, out[index]));
  return out;
}

function residualField(rendered, rc, original, oc, luts, usable, width, height, threshold) {
  const cellSize = Math.max(4, Math.ceil(Math.max(width, height) / 128));
  const gw = Math.ceil(width / cellSize);
  const gh = Math.ceil(height / cellSize);
  const sums = new Float32Array(gw * gh * 3);
  const counts = new Float32Array(gw * gh);
  const limit = Math.max(12, threshold * 1.2);
  const step = width * height > 4_000_000 ? 2 : 1;
  for (let y = 0; y < height; y += step) {
    const row = Math.floor(y / cellSize) * gw;
    for (let x = 0; x < width; x += step) {
      const index = y * width + x;
      if (!usable[index]) continue;
      const r = original[index * oc] - luts[0][rendered[index * rc]];
      const g = original[index * oc + 1] - luts[1][rendered[index * rc + 1]];
      const b = original[index * oc + 2] - luts[2][rendered[index * rc + 2]];
      if (Math.abs(r) > limit || Math.abs(g) > limit || Math.abs(b) > limit) continue;
      const cell = row + Math.floor(x / cellSize);
      sums[cell * 3] += r;
      sums[cell * 3 + 1] += g;
      sums[cell * 3 + 2] += b;
      counts[cell]++;
    }
  }
  const full = (cellSize * cellSize) / (step * step);
  const weights = new Float32Array(gw * gh);
  let filled = 0;
  for (let cell = 0; cell < counts.length; cell++) {
    if (!counts[cell]) continue;
    for (let channel = 0; channel < 3; channel++) sums[cell * 3 + channel] /= counts[cell];
    weights[cell] = Math.min(1, counts[cell] / Math.max(1, full * 0.25));
    filled++;
  }
  if (filled < 4) return null;
  return { values: pullPush(sums, weights, gw, gh), cellSize, gw, gh };
}

function noiseSigma(data, components, width, height, indices) {
  const values = new Float32Array(indices.length);
  let count = 0;
  for (const index of indices) {
    const x = index % width;
    const y = (index - x) / width;
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
    const center = luma(data, index * components);
    const around = (luma(data, (index - 1) * components) + luma(data, (index + 1) * components) +
      luma(data, (index - width) * components) + luma(data, (index + width) * components)) / 4;
    values[count++] = Math.abs(center - around);
  }
  if (count < 200) return 0;
  return 1.4826 * median(values, count, 0.125, 1024) / Math.sqrt(1.25);
}

function medianDifference(rendered, rc, original, oc, indices) {
  const values = new Float32Array(indices.length);
  indices.forEach((index, position) => {
    let worst = 0;
    for (let channel = 0; channel < 3; channel++) {
      worst = Math.max(worst, Math.abs(original[index * oc + channel] - rendered[index * rc + channel]));
    }
    values[position] = worst;
  });
  return median(values, values.length, 0.25, 1024);
}

// Box-average an image to (aw, ah) RGB.
function downsample(data, components, width, height, factor, aw, ah) {
  const out = new Uint8ClampedArray(aw * ah * 3);
  if (factor === 1) {
    for (let i = 0, o = 0; i < width * height; i++, o += components) {
      out[i * 3] = data[o]; out[i * 3 + 1] = data[o + 1]; out[i * 3 + 2] = data[o + 2];
    }
    return out;
  }
  // Average a sparse grid of about 2 x 2 to 3 x 3 points per cell: enough to
  // tame noise without reading every pixel of a large crop.
  const stride = Math.max(1, Math.floor(factor / 2));
  const column = new Int32Array(width);
  const taps = new Float32Array(aw);
  for (let x = 0; x < width; x += stride) {
    const cell = Math.floor(x / factor);
    column[x] = cell * 3;
    taps[cell]++;
  }
  const sums = new Float32Array(aw * 3);
  const step = stride * components;
  for (let ay = 0; ay < ah; ay++) {
    sums.fill(0);
    const y0 = ay * factor;
    const y1 = Math.min(height, y0 + factor);
    let rows = 0;
    for (let y = y0; y < y1; y += stride, rows++) {
      let o = y * width * components;
      for (let x = 0; x < width; x += stride, o += step) {
        const c = column[x];
        sums[c] += data[o]; sums[c + 1] += data[o + 1]; sums[c + 2] += data[o + 2];
      }
    }
    for (let ax = 0; ax < aw; ax++) {
      const n = taps[ax] * rows;
      const target = (ay * aw + ax) * 3;
      out[target] = sums[ax * 3] / n;
      out[target + 1] = sums[ax * 3 + 1] / n;
      out[target + 2] = sums[ax * 3 + 2] / n;
    }
  }
  return out;
}

// A cell is covered when any of its pixels is selected.
function downsampleCoverage(coverage, width, height, factor, aw, ah) {
  const out = new Uint8Array(aw * ah);
  const column = new Int32Array(width);
  for (let x = 0; x < width; x++) column[x] = Math.floor(x / factor);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / factor) * aw;
    const base = y * width;
    for (let x = 0; x < width; x++) if (coverage[base + x] !== 0) out[row + column[x]] = 1;
  }
  return out;
}

function fieldAt(field, x, y) {
  const gx = Math.max(0, Math.min(field.gw - 1, (x + 0.5) / field.cellSize - 0.5));
  const gy = Math.max(0, Math.min(field.gh - 1, (y + 0.5) / field.cellSize - 0.5));
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const x1 = Math.min(field.gw - 1, x0 + 1), y1 = Math.min(field.gh - 1, y0 + 1);
  const tx = gx - x0, ty = gy - y0;
  const v = field.values;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const top = v[(y0 * field.gw + x0) * 3 + c] * (1 - tx) + v[(y0 * field.gw + x1) * 3 + c] * tx;
    const bottom = v[(y1 * field.gw + x0) * 3 + c] * (1 - tx) + v[(y1 * field.gw + x1) * 3 + c] * tx;
    out[c] = top * (1 - ty) + bottom * ty;
  }
  return out;
}

function correctedDifference(rendered, original, width, indices, luts, field) {
  const values = new Float32Array(indices.length);
  indices.forEach((index, position) => {
    const x = index % width;
    const shift = field ? fieldAt(field, x, (index - x) / width) : [0, 0, 0];
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const value = Math.max(0, Math.min(255, luts[c][rendered[index * 3 + c]] + shift[c]));
      worst = Math.max(worst, Math.abs(original[index * 3 + c] - value));
    }
    values[position] = worst;
  });
  return median(values, values.length, 0.25, 1024);
}

// The same difference for every analysis cell, less what is only noise or leftover drift.
function differenceMap(rendered, original, width, height, luts, field, floor) {
  const out = new Float32Array(width * height);
  for (let y = 0, index = 0; y < height; y++) {
    for (let x = 0; x < width; x++, index++) {
      const shift = field ? fieldAt(field, x, y) : null;
      let worst = 0;
      for (let c = 0; c < 3; c++) {
        let value = rendered[index * 3 + c];
        if (luts) value = luts[c][value];
        if (shift) value += shift[c];
        worst = Math.max(worst, Math.abs(original[index * 3 + c] - value));
      }
      out[index] = Math.max(0, worst - floor);
    }
  }
  return out;
}

function gaussianTable(amount) {
  const table = new Float32Array(65536);
  let seed = 0x9e3779b9;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return ((seed >>> 0) + 0.5) / 4294967296;
  };
  for (let i = 0; i < table.length; i++) {
    table[i] = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()) * amount;
  }
  return table;
}

// Past the end of the result, read back inward: repeating the last pixel draws streaks.
function mirror(position, last) {
  if (position < 0) position = -position;
  else if (position > last) position = 2 * last - position;
  return Math.max(0, Math.min(last, position));
}

// Single full-resolution pass: alignment, tone curves, light field and grain,
// written straight into RGBA (Uint8ClampedArray rounds and clamps for free).
function compose(width, height, source, rc, coverage, { transform, luts, field, fieldScale, grain, columns, rows }) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const lr = luts ? luts[0] : null, lg = luts ? luts[1] : null, lb = luts ? luts[2] : null;
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  const scale = transform ? transform.scale : 1;
  const dx = transform ? transform.dx : 0, dy = transform ? transform.dy : 0;
  const bilinearSample = transform && (Math.abs(scale - 1) > 1e-6 || dx % 1 || dy % 1);
  const x0s = new Int32Array(width), x1s = new Int32Array(width), fxs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    let sx = cx + (x - cx) * scale + dx;
    sx = mirror(sx, width - 1);
    const x0 = Math.floor(sx);
    x0s[x] = x0 * rc; x1s[x] = Math.min(width - 1, x0 + 1) * rc; fxs[x] = sx - x0;
  }
  let g0s, g1s, gts, rowField;
  if (field) {
    const cell = field.cellSize * fieldScale;
    g0s = new Int32Array(width); g1s = new Int32Array(width); gts = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const gx = Math.max(0, Math.min(field.gw - 1, (x + 0.5) / cell - 0.5));
      const g0 = Math.floor(gx);
      g0s[x] = g0 * 3; g1s[x] = Math.min(field.gw - 1, g0 + 1) * 3; gts[x] = gx - g0;
    }
    rowField = new Float32Array(field.gw * 3);
  }
  const noise = grain ? gaussianTable(grain) : null;
  let seed = 0x2545f491;
  for (let y = 0; y < height; y++) {
    let sy = cy + (y - cy) * scale + dy;
    sy = mirror(sy, height - 1);
    const y0 = Math.floor(sy);
    const fy = sy - y0;
    const row0 = y0 * width * rc;
    const row1 = Math.min(height - 1, y0 + 1) * width * rc;
    if (field) {
      const cell = field.cellSize * fieldScale;
      const gy = Math.max(0, Math.min(field.gh - 1, (y + 0.5) / cell - 0.5));
      const r0 = Math.floor(gy), r1 = Math.min(field.gh - 1, r0 + 1), t = gy - r0;
      const v = field.values, a = r0 * field.gw * 3, b = r1 * field.gw * 3;
      for (let i = 0; i < rowField.length; i++) rowField[i] = v[a + i] + (v[b + i] - v[a + i]) * t;
    }
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    let n = seed & 65535;
    const coverageRow = y * width;
    let out = coverageRow * 4;
    for (let x = 0; x < width; x++, out += 4) {
      let r, g, b, alpha = 255;
      if (bilinearSample) {
        const fx = fxs[x];
        const p00 = row0 + x0s[x], p01 = row0 + x1s[x], p10 = row1 + x0s[x], p11 = row1 + x1s[x];
        const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
        r = source[p00] * w00 + source[p01] * w01 + source[p10] * w10 + source[p11] * w11;
        g = source[p00 + 1] * w00 + source[p01 + 1] * w01 + source[p10 + 1] * w10 + source[p11 + 1] * w11;
        b = source[p00 + 2] * w00 + source[p01 + 2] * w01 + source[p10 + 2] * w10 + source[p11 + 2] * w11;
        r = (r + 0.5) | 0; g = (g + 0.5) | 0; b = (b + 0.5) | 0;
        if (rc === 4) alpha = source[p00 + 3];
      } else {
        const p = row0 + x0s[x];
        r = source[p]; g = source[p + 1]; b = source[p + 2];
        if (rc === 4) alpha = source[p + 3];
      }
      if (lr) { r = lr[r]; g = lg[g]; b = lb[b]; }
      if (field) {
        const a = g0s[x], c = g1s[x], t = gts[x];
        r += rowField[a] + (rowField[c] - rowField[a]) * t;
        g += rowField[a + 1] + (rowField[c + 1] - rowField[a + 1]) * t;
        b += rowField[a + 2] + (rowField[c + 2] - rowField[a + 2]) * t;
      }
      if (noise && coverage[coverageRow + x] !== 0) {
        const value = noise[n];
        n = (n + 1) & 65535;
        r += value; g += value; b += value;
      }
      if (columns && (x < columns[0] || x >= columns[1] || y < rows[0] || y >= rows[1])) alpha = 0;
      rgba[out] = r; rgba[out + 1] = g; rgba[out + 2] = b; rgba[out + 3] = alpha;
    }
  }
  return rgba;
}

/**
 * @param {object} input
 * @param {number} input.width, input.height  crop size in document pixels
 * @param {{data: Uint8Array, components: number}} input.rendered  model result, crop-aligned
 * @param {{data: Uint8Array, components: number}|null} input.original  original crop pixels
 * @param {Uint8Array} input.coverage  selection mask for the crop (modified by smartEdge and soften)
 * @param {{align?: boolean, colorMatch?: boolean, grain?: boolean, sharpness?: boolean, smartEdge?: boolean, soften?: number}} input.options
 * @returns {{rgba: Uint8ClampedArray, report: object}}
 */
function harmonize({ width, height, rendered, original, coverage, options = {} }) {
  const report = { timings: {} };
  const rc = rendered.components;
  let source = rendered.data;
  const plan = { transform: null, luts: null, field: null, fieldScale: 1, grain: 0 };
  let difference = null;
  let started = Date.now();
  const lap = name => { const now = Date.now(); report.timings[name] = now - started; started = now; };
  if (original && (options.align || options.colorMatch || options.grain || options.sharpness || options.smartEdge)) {
    const oc = original.components;
    const factor = Math.max(1, Math.ceil(Math.max(width, height) / analysisSide));
    const aw = Math.ceil(width / factor);
    const ah = Math.ceil(height / factor);
    const lowOriginal = downsample(original.data, oc, width, height, factor, aw, ah);
    let lowRendered = downsample(source, rc, width, height, factor, aw, ah);
    const lowCoverage = downsampleCoverage(coverage, width, height, factor, aw, ah);
    const distance = chamferDistances(aw, ah, lowCoverage, NONZERO, edgeGap + 1);
    const usable = new Uint8Array(aw * ah);
    let count = 0;
    for (let index = 0; index < usable.length; index++) {
      if (distance[index] > edgeGap * 3) { usable[index] = 1; count++; }
    }
    lap('analysis');
    if (count < minSamples) {
      report.note = 'quá ít nền quanh vùng chọn để khớp màu';
    } else {
      let indices = sampleIndices(usable, count, 60000);
      // Full-resolution pixels at the centre of sampled analysis cells.
      const positions = Uint32Array.from(sampleIndices(usable, count, 4000), index => {
        const ax = index % aw, ay = (index - ax) / aw;
        const x = Math.min(width - 2, Math.max(1, ax * factor + (factor >> 1)));
        const y = Math.min(height - 2, Math.max(1, ay * factor + (factor >> 1)));
        return y * width + x;
      });
      if (options.align) {
        const { transform: coarse, lost } = estimateAlignment(
          lowRendered, 3, lowOriginal, 3, aw, ah, usable, count, coverageBox(lowCoverage, aw, ah));
        if (lost) report.misaligned = true;
        if (coarse) {
          // Analysis cells average a few points each, so their centres sit at factor * x + lead;
          // the zoom is around the crop's centre, which moves slightly between the two sizes.
          const stride = Math.max(1, Math.floor(factor / 2));
          const lead = stride * (Math.ceil(factor / stride) - 1) / 2;
          const toFull = (shift, low, full) => shift * factor + (factor * (low - 1) / 2 + lead - (full - 1) / 2) * (1 - coarse.scale);
          plan.transform = { scale: coarse.scale, dx: toFull(coarse.dx, aw, width), dy: toFull(coarse.dy, ah, height) };
          lowRendered = resample(lowRendered, 3, aw, ah, {
            scale: coarse.scale, dx: coarse.dx, dy: coarse.dy,
          });
          report.alignment = plan.transform;
          plan.columns = coveredRange(width, plan.transform.scale, plan.transform.dx);
          plan.rows = coveredRange(height, plan.transform.scale, plan.transform.dy);
          report.missing = missingShare(coverage, width, height, plan.columns, plan.rows);
          // Pixels the result does not have say nothing about its color.
          indices = indices.filter(index => {
            const x = (index % aw) * factor, y = Math.floor(index / aw) * factor;
            return x >= plan.columns[0] && x < plan.columns[1] && y >= plan.rows[0] && y < plan.rows[1];
          });
          for (let index = 0; index < usable.length; index++) {
            const x = (index % aw) * factor, y = Math.floor(index / aw) * factor;
            if (x < plan.columns[0] || x >= plan.columns[1] || y < plan.rows[0] || y >= plan.rows[1]) usable[index] = 0;
          }
        }
        lap('align');
      }
      report.before = medianDifference(lowRendered, 3, lowOriginal, 3, indices);
      if (options.colorMatch && !report.misaligned) {
        const fit = fitColor(lowRendered, 3, lowOriginal, 3, indices);
        if (fit) {
          plan.luts = fit.luts;
          plan.field = residualField(lowRendered, 3, lowOriginal, 3, fit.luts, usable, aw, ah, fit.threshold);
          plan.fieldScale = factor;
          report.colorMatched = true;
          report.after = correctedDifference(lowRendered, lowOriginal, aw, indices, fit.luts, plan.field);
        }
        lap('color');
      }
      const target = options.grain || options.sharpness ? noiseSigma(original.data, oc, width, height, positions) : 0;
      let current = options.grain || options.sharpness ? noiseSigma(source, rc, width, height, positions) : 0;
      if (options.sharpness && !report.misaligned) {
        const { columns, rows } = plan;
        // Parts of a picture differ in sharpness: what lies next to the edit counts most. When only
        // plain color lies there, everything outside the selection counts the same.
        const radius = nearShare * Math.max(aw, ah);
        const away = chamferDistances(aw, ah, lowCoverage, NONZERO, Math.ceil(radius * 4));
        const closeness = Float32Array.from({ length: 12 * Math.ceil(radius * 4) + 8 }, (_, step) => Math.exp(-step / 3 / radius));
        const weigh = near => (x, y) => {
          const cell = Math.floor(y / factor) * aw + Math.floor(x / factor);
          if (usable[cell] !== 1 || (columns && (x < columns[0] || x >= columns[1] || y < rows[0] || y >= rows[1]))) return 0;
          return near ? closeness[away[cell]] : 1;
        };
        const compare = near => measureSharpness({
          width, height, rendered, original, weight: weigh(near), noise: { original: target, rendered: current },
        });
        const found = compare(true) ?? compare(false);
        if (found?.gains) {
          source = applySharpness({ width, height, data: source, components: rc }, found.gains);
          report.sharpness = found;
          current = noiseSigma(source, rc, width, height, positions);
        }
        lap('sharpness');
      }
      if (options.grain) {
        const amount = Math.min(12, Math.sqrt(Math.max(0, target * target - current * current)));
        if (amount >= 0.7) plan.grain = report.grain = amount;
        lap('grain');
      }
      if (report.after == null) report.after = report.before;
      if (options.smartEdge && !report.misaligned) {
        difference = {
          difference: differenceMap(lowRendered, lowOriginal, aw, ah, plan.luts, plan.field, Math.min(8, 1.5 * report.after)),
          dw: aw, dh: ah, factor,
        };
        lap('difference');
      }
    }
  }
  if (report.missing) {
    // Treat what the result lacks as not selected, so it fades into the original there too.
    for (let y = 0, index = 0; y < height; y++) {
      const outside = y < plan.rows[0] || y >= plan.rows[1];
      for (let x = 0; x < width; x++, index++) if (outside || x < plan.columns[0] || x >= plan.columns[1]) coverage[index] = 0;
    }
  }
  if (difference) {
    const edge = moveEdge({ coverage, width, height, ...difference, soften: options.soften });
    if (edge) report.edge = edge;
    lap('edge');
  }
  if (options.soften) softenEdges(coverage, width, height, options.soften);
  lap('soften');
  const rgba = compose(width, height, source, rc, coverage, plan);
  lap('compose');
  return { rgba, report };
}

// Median worst-channel difference on the samples, before and after the LUTs.
function lutError(rendered, rc, original, oc, indices, luts) {
  const corrected = new Uint8Array(indices.length * 3);
  indices.forEach((index, position) => {
    for (let channel = 0; channel < 3; channel++) {
      corrected[position * 3 + channel] = luts[channel][rendered[index * rc + channel]];
    }
  });
  const positions = Uint32Array.from(indices, (_, position) => position);
  const sourcePixels = new Uint8Array(indices.length * oc);
  indices.forEach((index, position) => {
    for (let channel = 0; channel < oc; channel++) sourcePixels[position * oc + channel] = original[index * oc + channel];
  });
  return {
    before: medianDifference(rendered, rc, original, oc, indices),
    after: medianDifference(corrected, 3, sourcePixels, oc, positions),
  };
}

// Photoshop Curves points (0-255) for one fitted LUT.
function lutToCurve(lut) {
  return [0, 48, 96, 160, 208, 255].map(x => ({ horizontal: x, vertical: lut[x] }));
}

function describeReport(report) {
  const parts = [];
  if (report.note) parts.push(report.note);
  if (report.alignment) {
    const { scale, dx, dy } = report.alignment;
    parts.push('căn lệch ' + dx.toFixed(0) + ',' + dy.toFixed(0) + ' px' +
      (Math.abs(scale - 1) > 0.001 ? ' · zoom ' + ((scale - 1) * 100).toFixed(1) + '%' : ''));
  }
  if (report.before != null && report.after != null && (report.colorMatched || report.alignment)) {
    parts.push('lệch nền ' + report.before.toFixed(1) + ' → ' + report.after.toFixed(1));
  }
  if (report.sharpness) {
    const { before, after } = report.sharpness;
    parts.push('độ nét nền ' + Math.round(before * 100) + '% → ' + Math.round(after * 100) + '% so với ảnh gốc');
  }
  if (report.edge) parts.push('dời mép, lệch tại mép ' + report.edge.before.toFixed(0) + ' → ' + report.edge.after.toFixed(0));
  if (report.grain) parts.push('thêm grain ' + report.grain.toFixed(1));
  if (report.missing > 0.005) {
    parts.push('model dời khung làm mất ' + Math.max(1, Math.round(report.missing * 100)) +
      '% vùng chọn (chỗ đó để trống, vẫn thấy ảnh gốc), nên chạy lại');
  }
  if (report.misaligned) {
    parts.push('ảnh trả về không khớp khung ảnh gốc nên chưa căn được, nên chạy lại');
  } else if (report.after != null && report.after > 20) {
    parts.push('nền quanh vùng chọn vẫn khác nhiều: ảnh trả về có thể đã bị vẽ lại hoặc dời khung, nên chạy lại');
  }
  return parts.join(' · ');
}

module.exports = { harmonize, fitColor, lutError, lutToCurve, describeReport, sampleIndices };
