'use strict';

// "Upscale": the area is drawn as two to nine overlapping tiles, so that it gets more pixels than one
// answer of the model holds, and the tiles are joined again. Plain arithmetic, no Photoshop.

const { frameAround } = require('./crop-frame.js');

// The most tiles for each choice in the panel; fewer are used when they are enough.
const tileLimits = { saving: 4, sharpest: 9 };
const worthwhile = 1.15; // enlarged less than this, one picture already holds all the detail there is room for
const enough = worthwhile; // the same for each tile: more of them would not show
const rimShare = 0.04; // surroundings around a tile, to line the answer up with
const overlapShare = 0.14;
const starOverlapShare = 0.25; // Flow's star reaches 22% in; the next tile has to cover it
// Asked for 1:1.84, Codex gave 1:1.66 three times out of four (25 Dec 2026), so tiles stay near its usual 2:3.
const longestTile = 1.5;
// Asked for 2064 × 2115 it gave 1127 × 1396 four times out of four and moved things to fill that; squares and
// 1.4:1 come back as asked. So a tile is square, or at least this long, wherever the canvas has room.
const sureShape = 1.4;
const surelyFits = 0.5; // correlation of fine detail; the four tiles of that run reach 0.6 and more
const plainDetail = 16; // variance of the detail, in levels
// The same within a part of a tile: true ones reach 0.86 and more, redrawn ones 0.77 at most (same day).
const partFits = 0.82;
const partsAcross = 12;
const mostRedrawn = 0.16; // of a tile; that much is filled from the original, more means another picture
const seamCells = 48; // across the overlap
const seamSoft = 3; // pixels to each side of a seam
const strongestShift = 48; // levels the tone of a tile may be moved by
// What a pixel of a tile is worth: missing ones were filled from the original, starred ones carry Flow's mark.
const good = 0, missing = 1, star = 2;

const grids = [];
for (let columns = 1; columns <= tileLimits.sharpest; columns++) {
  for (let rows = 1; columns * rows <= tileLimits.sharpest; rows++) if (columns * rows > 1) grids.push({ columns, rows });
}

function place(start, end, side, limit) {
  return Math.max(0, Math.min(limit - side, Math.floor((start + end - side) / 2)));
}

// How the area { left, top, right, bottom } is divided. single: how much one picture of all of it would be
// enlarged; enlarged: the same for each tile. The fewest tiles that hold all the detail, or else that come
// within 5% of the sharpest that `most` tiles can be. covers: everything the tiles show.
function planTiles({ doc, area, rule, answerSide, starred = false, most = tileLimits.saving }) {
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  const overlap = starred ? starOverlapShare : overlapShare;
  const frameFor = (w, h) => {
    const rim = 2 * Math.max(16, Math.ceil(Math.max(w, h) * rimShare));
    let across = Math.min(doc.width, w + rim), down = Math.min(doc.height, h + rim);
    if (rule.kind === 'free') { // surroundings from the canvas, never padding bars
      across = Math.max(across, Math.min(doc.width, Math.ceil(down / longestTile)));
      down = Math.max(down, Math.min(doc.height, Math.ceil(across / longestTile)));
    }
    const frame = frameAround(rule, across, down, doc);
    const shape = Math.max(frame.width / frame.height, frame.height / frame.width);
    if (rule.kind === 'free' && shape > 1 && shape < sureShape) {
      const long = Math.ceil(Math.min(frame.width, frame.height) * sureShape);
      const wider = frame.width > frame.height ? { width: long, height: frame.height } : { width: frame.width, height: long };
      if (wider.width <= doc.width && wider.height <= doc.height) return wider;
    }
    return frame;
  };
  const enlargedBy = frame => Math.sqrt(frame.width * frame.height) / answerSide;
  const options = grids.filter(({ columns, rows }) => columns * rows <= Math.max(2, most)).map(({ columns, rows }) => {
    const cell = {
      width: Math.ceil(width / (1 + (columns - 1) * (1 - overlap))), height: Math.ceil(height / (1 + (rows - 1) * (1 - overlap))),
    };
    const frame = frameFor(cell.width, cell.height);
    return { columns, rows, cell, frame, enlarged: enlargedBy(frame) };
  }).sort((a, b) => a.columns * a.rows - b.columns * b.rows || a.enlarged - b.enlarged);
  const least = Math.min(...options.map(option => option.enlarged));
  const best = options.find(option => option.enlarged <= Math.max(enough, least * 1.05));
  const { columns, rows, cell, frame } = best;
  const size = { width: Math.min(frame.width, doc.width), height: Math.min(frame.height, doc.height) };
  const tiles = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = area.left + (columns > 1 ? Math.round(column * (width - cell.width) / (columns - 1)) : 0);
      const y = area.top + (rows > 1 ? Math.round(row * (height - cell.height) / (rows - 1)) : 0);
      const left = place(x, x + cell.width, size.width, doc.width);
      const top = place(y, y + cell.height, size.height, doc.height);
      tiles.push({ left, top, right: left + size.width, bottom: top + size.height });
    }
  }
  const covers = tiles.reduce((all, tile) => ({
    left: Math.min(all.left, tile.left), top: Math.min(all.top, tile.top), right: Math.max(all.right, tile.right), bottom: Math.max(all.bottom, tile.bottom),
  }));
  return { columns, rows, frame, tiles, covers, enlarged: best.enlarged, single: enlargedBy(frameFor(width, height)) };
}

// The part `box` of a picture whose first pixel is at from.left, from.top.
function cut(data, components, from, box) {
  if (['left', 'top', 'right', 'bottom'].every(side => from[side] === box[side])) return data; // nothing to cut, nothing to copy
  const across = from.right - from.left;
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const out = new Uint8Array(width * height * components);
  for (let y = 0; y < height; y++) {
    const start = ((box.top - from.top + y) * across + box.left - from.left) * components;
    out.set(data.subarray(start, start + width * components), y * width * components);
  }
  return out;
}

// Luma averaged to cells of `cell` pixels, with the broad light and dark taken out.
function detailOf({ data, components, width, height }, cellX, cellY) {
  const w = Math.max(1, Math.floor(width / cellX)), h = Math.max(1, Math.floor(height / cellY));
  const values = new Float32Array(w * h), counts = new Float32Array(w * h);
  const column = Int32Array.from({ length: width }, (_, x) => Math.min(w - 1, Math.floor(x / cellX)));
  for (let y = 0; y < height; y++) {
    const row = Math.min(h - 1, Math.floor(y / cellY)) * w;
    for (let x = 0, at = y * width * components; x < width; x++, at += components) {
      values[row + column[x]] += data[at] + 2 * data[at + 1] + data[at + 2];
      counts[row + column[x]]++;
    }
  }
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let line = 0;
    for (let x = 0; x < w; x++) {
      values[y * w + x] /= 4 * counts[y * w + x];
      line += values[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + line;
    }
  }
  const out = new Float32Array(w * h);
  const reach = Math.max(3, Math.round(Math.max(w, h) / 16));
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - reach) * (w + 1), bottom = Math.min(h, y + reach + 1) * (w + 1);
    const rows = (bottom - top) / (w + 1);
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - reach), right = Math.min(w, x + reach + 1);
      out[y * w + x] = values[y * w + x] - (sums[bottom + right] - sums[top + right] - sums[bottom + left] + sums[top + left]) / (rows * (right - left));
    }
  }
  return { values: out, w, h };
}

// How well the detail of a finished tile matches the original, -1 to 1; null when the original is too plain
// (sky, paper) to tell.
function likeness(rgb, original, width, height) {
  const cell = Math.max(1, Math.max(width, height) / 90);
  const [p, q] = [original, rgb].map(data => detailOf({ data, components: 3, width, height }, cell, cell).values);
  let aa = 0, bb = 0, ab = 0;
  for (let i = 0; i < p.length; i++) { aa += p[i] * p[i]; bb += q[i] * q[i]; ab += p[i] * q[i]; }
  return aa / p.length < plainDetail ? null : ab / Math.sqrt(aa * bb || 1);
}

// Finds the parts of a finished tile where the model moved or replaced things, which one number for the whole
// tile hides, and puts the original back there, softly. Changes rgb and flags in place unless more than
// mostRedrawn of the tile is concerned. Gives that share.
function restoreRedrawn(rgb, original, width, height, flags) {
  const cell = Math.max(1, Math.max(width, height) / 90);
  const [p, q] = [original, rgb].map(data => detailOf({ data, components: 3, width, height }, cell, cell));
  const step = Math.max(p.w, p.h) / partsAcross;
  const columns = Math.max(1, Math.round(p.w / step)), rows = Math.max(1, Math.round(p.h / step));
  const redrawn = new Float32Array((columns + 1) * (rows + 1));
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    const x = column * p.w / columns, y = row * p.h / rows;
    const left = Math.max(0, Math.round(x - step)), right = Math.min(p.w, Math.round(x + step));
    const top = Math.max(0, Math.round(y - step)), bottom = Math.min(p.h, Math.round(y + step));
    let fits = -1, plain = false;
    // A thing moved by about 1% of the tile is still that thing.
    for (let dy = -1; dy <= 1 && fits < partFits && !plain; dy++) for (let dx = -1; dx <= 1; dx++) {
      let aa = 0, bb = 0, ab = 0, count = 0;
      for (let v = Math.max(top, -dy); v < Math.min(bottom, p.h - dy); v++) {
        for (let u = Math.max(left, -dx); u < Math.min(right, p.w - dx); u++, count++) {
          const one = p.values[v * p.w + u], other = q.values[(v + dy) * p.w + u + dx];
          aa += one * one; bb += other * other; ab += one * other;
        }
      }
      // Detail drawn into a plain part counts too.
      if (Math.max(aa, bb) / Math.max(1, count) < plainDetail * 2) plain = true;
      fits = Math.max(fits, ab / Math.sqrt(aa * bb || 1));
    }
    if (!plain && fits < partFits) redrawn[row * (columns + 1) + column] = 1;
  }
  const share = redrawn.reduce((sum, one) => sum + one, 0) / redrawn.length;
  if (!share || share > mostRedrawn) return share;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) * rows / height, y0 = Math.min(rows - 1, Math.floor(v)), ty = v - y0;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) * columns / width, x0 = Math.min(columns - 1, Math.floor(u)), tx = u - x0;
      const at = y0 * (columns + 1) + x0, under = at + columns + 1;
      const back = (redrawn[at] * (1 - tx) + redrawn[at + 1] * tx) * (1 - ty) + (redrawn[under] * (1 - tx) + redrawn[under + 1] * tx) * ty;
      if (!back) continue;
      const i = y * width + x;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(rgb[i * 3 + c] * (1 - back) + original[i * 3 + c] * back);
      if (back >= 0.5) flags[i] = missing;
    }
  }
  return share;
}

// Where an answer of another shape than asked for lies on the original: the model stretched the tile, or
// showed more or less of it. original is the picture the box is measured in, frame the box that was asked
// for. Width and height are fitted apart. Gives the box, or null when the detail does not match anywhere.
function fitAnswer(answer, original, frame) {
  const wide = frame.right - frame.left, high = frame.bottom - frame.top;
  const shape = answer.width / answer.height;
  // Stretched, or the scene extended or cut on either side: Codex often keeps the top and draws on below it.
  let boxes = [
    [frame.left, frame.top, wide, high],
    ...[0, 0.25, 0.5, 0.75, 1].flatMap(share => [
      [frame.left + (wide - high * shape) * share, frame.top, high * shape, high],
      [frame.left, frame.top + (high - wide / shape) * share, wide, wide / shape],
    ]),
  ].map(box => ({ box, value: -1 }));
  for (const [cells, steps] of [[90, [0.04, 0.02, 0.01]], [360, [0.008, 0.004, 0.002, 0.001]]]) {
    const cell = Math.max(1, Math.max(wide, high) / cells);
    const below = detailOf(original, cell, cell);
    const above = detailOf(answer, answer.width / Math.round(wide / cell), answer.height / Math.round(high / cell));
    const skip = Math.max(1, Math.round(Math.sqrt(above.w * above.h / 6000)));
    const match = ([left, top, width, height]) => {
      const kx = width / above.w / cell, ky = height / above.h / cell;
      let count = 0, all = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
      for (let y = skip >> 1; y < above.h; y += skip) {
        const v = top / cell + (y + 0.5) * ky - 0.5, y0 = Math.floor(v), ty = v - y0;
        for (let x = skip >> 1; x < above.w; x += skip) {
          all++;
          const u = left / cell + (x + 0.5) * kx - 0.5, x0 = Math.floor(u), tx = u - x0;
          if (x0 < 0 || y0 < 0 || x0 >= below.w - 1 || y0 >= below.h - 1) continue;
          const i = y0 * below.w + x0;
          const p = (below.values[i] * (1 - tx) + below.values[i + 1] * tx) * (1 - ty) + (below.values[i + below.w] * (1 - tx) + below.values[i + below.w + 1] * tx) * ty;
          const q = above.values[y * above.w + x];
          count++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
        }
      }
      if (count < all * 0.6) return -1;
      const spread = (aa / count - (a / count) ** 2) * (bb / count - (b / count) ** 2);
      return spread < 1 ? 0 : (ab / count - a * b / count / count) / Math.sqrt(spread);
    };
    for (const one of boxes) {
      one.value = match(one.box);
      for (const step of steps) {
        const dx = wide * step, dy = high * step;
        // Edges move alone or together, so a stretch and a shift are both one move.
        const moves = [[1, 0, 0, 0], [0, 0, 1, 0], [1, 0, -1, 0], [1, 0, -2, 0], [0, 1, 0, 0], [0, 0, 0, 1], [0, 1, 0, -1], [0, 1, 0, -2]];
        for (let round = 0; round < 12; round++) {
          let better = false;
          for (const move of moves) for (const sign of [1, -1]) {
            const next = one.box.map((value, index) => value + sign * move[index] * (index % 2 ? dy : dx));
            const value = match(next);
            if (value > one.value) { Object.assign(one, { box: next, value }); better = true; }
          }
          if (!better) break;
        }
      }
    }
    boxes = [boxes.reduce((best, one) => (one.value > best.value ? one : best))];
  }
  const [{ box: [left, top, width, height], value }] = boxes;
  if (value < surelyFits || Math.abs(Math.log(width / wide)) > 0.35 || Math.abs(Math.log(height / high)) > 0.35) return null;
  return { left: Math.round(left), top: Math.round(top), right: Math.round(left + width), bottom: Math.round(top + height), value };
}

// Gives rgb the tones of the original again and keeps its fine detail: every tile then has the same
// broad light and color, whatever the model made of them. Changes rgb in place.
function lockTones(rgb, original, width, height) {
  const cell = Math.max(8, Math.round(Math.max(width, height) / 48));
  const gw = Math.ceil(width / cell);
  const gh = Math.ceil(height / cell);
  let shift = new Float32Array(gw * gh * 3);
  const counts = new Float32Array(gw * gh);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / cell) * gw;
    for (let x = 0, at = y * width * 3; x < width; x++, at += 3) {
      const i = row + Math.floor(x / cell);
      counts[i]++;
      for (let c = 0; c < 3; c++) shift[i * 3 + c] += original[at + c] - rgb[at + c];
    }
  }
  for (let i = 0; i < shift.length; i++) shift[i] = Math.max(-strongestShift, Math.min(strongestShift, shift[i] / counts[Math.floor(i / 3)]));
  for (const [size, step] of [[gw, 3], [gh, gw * 3]]) {
    const out = new Float32Array(shift.length);
    for (let i = 0; i < shift.length; i++) {
      const at = Math.floor(i / step) % size;
      out[i] = (shift[at ? i - step : i] + 2 * shift[i] + shift[at < size - 1 ? i + step : i]) / 4;
    }
    shift = out;
  }
  const x0 = new Int32Array(width), x1 = new Int32Array(width), tx = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const at = Math.max(0, Math.min(gw - 1, (x + 0.5) / cell - 0.5));
    x0[x] = Math.floor(at) * 3; x1[x] = Math.min(gw - 1, Math.floor(at) + 1) * 3; tx[x] = at - Math.floor(at);
  }
  for (let y = 0, out = 0; y < height; y++) {
    const at = Math.max(0, Math.min(gh - 1, (y + 0.5) / cell - 0.5));
    const upper = Math.floor(at) * gw * 3, lower = Math.min(gh - 1, Math.floor(at) + 1) * gw * 3, ty = at - Math.floor(at);
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++, out++) {
        const a = shift[upper + x0[x] + c] + (shift[upper + x1[x] + c] - shift[upper + x0[x] + c]) * tx[x];
        const b = shift[lower + x0[x] + c] + (shift[lower + x1[x] + c] - shift[lower + x0[x] + c]) * tx[x];
        rgb[out] = Math.max(0, Math.min(255, Math.round(rgb[out] + a + (b - a) * ty)));
      }
    }
  }
}

// Joins two pictures { left, top, right, bottom, rgb, flags } that overlap along one axis and have the same
// extent along the other, where a step from one to the other shows least.
function joinPair(a, b, upright) {
  const [near, far, from, to] = upright ? ['left', 'right', 'top', 'bottom'] : ['top', 'bottom', 'left', 'right'];
  const start = b[near];
  const band = a[far] - start;
  if (band < 1 || a[from] !== b[from] || a[to] !== b[to]) throw new Error('Các ô không chồng mép nhau.');
  const long = a[to] - a[from];
  const step = Math.max(1, Math.floor(band / seamCells));
  const across = Math.max(1, Math.floor(band / step));
  const along = Math.ceil(long / step);
  // Pixel index inside a picture; u along the overlap from `near`, v along the seam.
  const strides = picture => {
    const width = picture.right - picture.left;
    return upright ? [1, width] : [width, 1];
  };
  const [au, av] = strides(a), [bu, bv] = strides(b);
  const offset = (start - a[near]) * au;
  const difference = new Float32Array(across * along);
  const badA = new Float32Array(across * along), badB = new Float32Array(across * along);
  for (let q = 0; q < along; q++) {
    const endV = Math.min(long, (q + 1) * step);
    for (let p = 0; p < across; p++) {
      const endU = p === across - 1 ? band : (p + 1) * step;
      let total = 0, count = 0, lostA = 0, lostB = 0;
      for (let v = q * step; v < endV; v++) {
        for (let u = p * step; u < endU; u++) {
          const i = offset + u * au + v * av, j = u * bu + v * bv;
          total += Math.abs(a.rgb[i * 3] - b.rgb[j * 3]) + Math.abs(a.rgb[i * 3 + 1] - b.rgb[j * 3 + 1]) + Math.abs(a.rgb[i * 3 + 2] - b.rgb[j * 3 + 2]);
          if (a.flags[i]) lostA++;
          if (b.flags[j]) lostB++;
          count++;
        }
      }
      const cell = q * across + p;
      difference[cell] = total / count / 3; badA[cell] = lostA / count; badB[cell] = lostB / count;
    }
  }
  // Seam position s in a line: cells before s come from a, the others from b.
  const lines = across + 1;
  const cost = new Float32Array(lines * along);
  const back = new Int8Array(lines * along);
  for (let q = 0; q < along; q++) {
    let bad = 0;
    for (let p = 0; p < across; p++) bad += badB[q * across + p];
    for (let s = 0; s <= across; s++) {
      if (s) bad += badA[q * across + s - 1] - badB[q * across + s - 1];
      const beside = difference[q * across + Math.max(0, s - 1)] + difference[q * across + Math.min(across - 1, s)];
      const aside = (2 * s / across - 1) ** 2; // tiles are least certain at their own edge
      let own = beside / 2 + 3 * aside + 400 * bad;
      if (across > 2 && (s === 0 || s === across)) own += 50;
      let least = 0;
      if (q) {
        const above = (q - 1) * lines + s;
        let value = cost[above];
        for (const d of [-1, 1]) if (s + d >= 0 && s + d <= across && cost[above + d] + 1 < value) { value = cost[above + d] + 1; least = d; }
        own += value;
      }
      cost[q * lines + s] = own;
      back[q * lines + s] = least;
    }
  }
  const seam = new Float32Array(along);
  let s = 0;
  for (let k = 1; k <= across; k++) if (cost[(along - 1) * lines + k] < cost[(along - 1) * lines + s]) s = k;
  for (let q = along - 1; q >= 0; q--) {
    seam[q] = s === across ? band : s * step;
    s += back[q * lines + s];
  }

  const out = { left: a.left, top: a.top, right: b.right, bottom: b.bottom };
  const pixels = (out.right - out.left) * (out.bottom - out.top);
  out.rgb = new Uint8Array(pixels * 3);
  out.flags = new Uint8Array(pixels);
  const [ou, ov] = strides(out);
  const soft = Math.min(seamSoft, band / 4);
  const whole = b[far] - a[near];
  const lead = start - a[near];
  for (let v = 0; v < long; v++) {
    const at = Math.max(0, Math.min(along - 1, (v + 0.5) / step - 0.5));
    const q = Math.floor(at);
    const edge = lead + seam[q] + (seam[Math.min(along - 1, q + 1)] - seam[q]) * (at - q);
    for (let u = 0; u < whole; u++) {
      let weight = u < lead ? 0 : u >= lead + band ? 1 : Math.max(0, Math.min(1, (u + 0.5 - edge) / (2 * soft) + 0.5));
      const o = u * ou + v * ov, i = u * au + v * av, j = (u - lead) * bu + v * bv;
      if (weight > 0 && weight < 1 && Boolean(a.flags[i]) !== Boolean(b.flags[j])) weight = a.flags[i] ? 1 : 0;
      if (weight === 0 || weight === 1) {
        const [picture, k] = weight ? [b, j] : [a, i];
        out.rgb[o * 3] = picture.rgb[k * 3]; out.rgb[o * 3 + 1] = picture.rgb[k * 3 + 1]; out.rgb[o * 3 + 2] = picture.rgb[k * 3 + 2];
        out.flags[o] = picture.flags[k];
      } else {
        for (let c = 0; c < 3; c++) out.rgb[o * 3 + c] = Math.round(a.rgb[i * 3 + c] * (1 - weight) + b.rgb[j * 3 + c] * weight);
        out.flags[o] = Math.max(a.flags[i], b.flags[j]);
      }
    }
  }
  return out;
}

// Takes the tiles of a plan one by one, in its order, so that they need not all be in memory. The last
// add() gives one picture of all of them.
function tileJoiner({ columns }) {
  let whole, strip;
  let count = 0;
  return {
    add(picture) {
      strip = strip ? joinPair(strip, picture, true) : picture;
      if (++count % columns) return null;
      whole = whole ? joinPair(whole, strip, false) : strip;
      strip = undefined;
      return whole;
    },
  };
}

function joinTiles(plan, pictures) {
  const joiner = tileJoiner(plan);
  return pictures.map(picture => joiner.add(picture)).pop();
}

module.exports = { planTiles, cut, fitAnswer, likeness, surelyFits, restoreRedrawn, mostRedrawn, lockTones, tileJoiner, joinTiles, worthwhile, enough, tileLimits, good, missing, star };
