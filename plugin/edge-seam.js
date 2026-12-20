'use strict';

// "Mép thông minh": moves the edge of the edit inward to where the result and the original agree.
//
// The search is a minimum cut on a coarse grid, in a band just inside the selection. Outside the
// selection is always the original, deeper than the band is always the edit, and the cut between
// them goes where a step from one picture to the other shows least. Nothing outside the selection
// is ever taken in.
//
// Written for this plugin. The idea of choosing the seam by picture difference, and the use of a
// min cut for selections, were studied in PhotoCraft (https://github.com/storytold/photocraft,
// MIT OR Apache-2.0, Copyright (c) 2026 ArtCraft Team and the PhotoCraft contributors).

const { chamferDistances, ZERO } = require('./edge-blend.js');

const gridSide = 768; // cells along the longer side of the crop at most
const bandShare = 0.3; // of the depth of each selected part
const bandLimit = 32; // cells
const minDepth = 8; // cells; thinner parts keep their edge
const unit = 16; // costs are whole numbers of 1/16 level
const lengthCost = 1.5; // per cell of edge, so the edge stays smooth where nothing differs
const ghostCost = 0.25; // difference under the soft edge, which shows as a double image
const dropCost = 1; // for giving up a change as deep as the band, so that the edit itself is not cut away
const worthwhile = 0.97; // the cut only moves where that pays locally; below this nothing is gained

// Min cut on a 4-connected grid (Dinic). `source` and `sink` hold capacities per cell and
// `right`/`down` those to the next cell; cells with inside = 0 take no part. Returns 1 for
// every cell on the sink's side, as few as possible.
function gridCut(width, height, inside, source, sink, right, down) {
  const length = width * height;
  const step = [1, -1, width, -width];
  const arcs = [right, new Int32Array(length), down, new Int32Array(length)];
  for (let i = 0; i < length; i++) {
    if (right[i]) arcs[1][i + 1] = right[i];
    if (down[i]) arcs[3][i + width] = down[i];
  }
  for (let i = 0; i < length; i++) {
    const direct = Math.min(source[i], sink[i]);
    source[i] -= direct;
    sink[i] -= direct;
  }
  const level = new Int32Array(length);
  const arc = new Uint8Array(length);
  const queue = new Int32Array(length);
  const path = new Int32Array(length);
  const taken = new Uint8Array(length);
  for (;;) {
    level.fill(0);
    let tail = 0;
    let reached = false;
    for (let i = 0; i < length; i++) if (inside[i] && sink[i] > 0) { level[i] = 1; queue[tail++] = i; }
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      if (source[i] > 0) reached = true;
      for (let d = 0; d < 4; d++) {
        const from = i - step[d]; // the cell whose arc d ends here
        if (from >= 0 && from < length && !level[from] && arcs[d][from] > 0) { level[from] = level[i] + 1; queue[tail++] = from; }
      }
    }
    if (!reached) return Uint8Array.from(level, value => (value ? 1 : 0));
    arc.fill(0);
    for (let start = 0; start < length; start++) {
      if (!level[start]) continue;
      while (source[start] > 0) {
        let size = 0;
        let i = start;
        let found = false;
        for (;;) {
          if (level[i] === 1 && sink[i] > 0) { found = true; break; }
          let d = arc[i];
          for (; d < 4; d++) if (arcs[d][i] > 0 && level[i + step[d]] === level[i] - 1 && level[i] > 1) break;
          arc[i] = d;
          if (d < 4) { path[size] = i; taken[size++] = d; i += step[d]; continue; }
          if (!size) break;
          i = path[--size];
          arc[i]++;
        }
        if (!found) break;
        let flow = Math.min(source[start], sink[i]);
        for (let k = 0; k < size; k++) flow = Math.min(flow, arcs[taken[k]][path[k]]);
        source[start] -= flow;
        sink[i] -= flow;
        for (let k = 0; k < size; k++) {
          const d = taken[k];
          arcs[d][path[k]] -= flow;
          arcs[d ^ 1][path[k] + step[d]] += flow;
        }
      }
    }
  }
}

function boxMean(values, width, height, radius) {
  if (radius < 1) return values;
  const pass = (from, size, count, along, across) => {
    const out = new Float32Array(from.length);
    for (let line = 0; line < count; line++) {
      const base = line * across;
      let total = 0;
      for (let k = 0; k < Math.min(radius, size); k++) total += from[base + k * along];
      for (let k = 0; k < size; k++) {
        if (k + radius < size) total += from[base + (k + radius) * along];
        if (k - radius > 0) total -= from[base + (k - radius - 1) * along];
        out[base + k * along] = total / (Math.min(size - 1, k + radius) - Math.max(0, k - radius) + 1);
      }
    }
    return out;
  };
  return pass(pass(values, width, height, 1, width), height, width, width, 1);
}

// The depth at which each selected part stops being band: a share of its own greatest depth.
function coreDepths(depth, width, height) {
  const core = new Uint16Array(depth.length);
  const seen = new Uint8Array(depth.length);
  const queue = new Int32Array(depth.length);
  for (let start = 0; start < depth.length; start++) {
    if (seen[start] || !depth[start]) continue;
    let tail = 0;
    let deepest = 0;
    queue[tail++] = start;
    seen[start] = 1;
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      const x = i % width;
      if (depth[i] > deepest) deepest = depth[i];
      if (x > 0 && !seen[i - 1] && depth[i - 1]) { seen[i - 1] = 1; queue[tail++] = i - 1; }
      if (x < width - 1 && !seen[i + 1] && depth[i + 1]) { seen[i + 1] = 1; queue[tail++] = i + 1; }
      if (i >= width && !seen[i - width] && depth[i - width]) { seen[i - width] = 1; queue[tail++] = i - width; }
      if (i < depth.length - width && !seen[i + width] && depth[i + width]) { seen[i + width] = 1; queue[tail++] = i + width; }
    }
    const limit = deepest < minDepth * 3 ? 0 : Math.min(bandLimit * 3, Math.round(deepest * bandShare));
    for (let k = 0; k < tail; k++) core[queue[k]] = limit;
  }
  return core;
}

/**
 * Pulls `coverage` in to the least visible edge. Changes it in place.
 * @param {Uint8Array} input.coverage  selection mask, width x height
 * @param {Float32Array} input.difference  result against original in levels, dw x dh cells of `factor` pixels
 * @param {number} input.soften  width of the soft edge added afterwards, in pixels
 * @returns {{before: number, after: number}|null}  mean visible step along the edge, or null when it stays
 */
function moveEdge({ coverage, width, height, difference, dw, dh, factor, soften = 0 }) {
  const group = Math.max(1, Math.ceil(Math.max(dw, dh) / gridSide));
  const cell = factor * group;
  const gw = Math.ceil(dw / group);
  const gh = Math.ceil(dh / group);
  const length = gw * gh;
  const sums = new Float32Array(length);
  const counts = new Uint16Array(length);
  for (let y = 0; y < dh; y++) {
    const row = Math.floor(y / group) * gw;
    for (let x = 0; x < dw; x++) { const i = row + Math.floor(x / group); sums[i] += difference[y * dw + x]; counts[i]++; }
  }
  for (let i = 0; i < length; i++) sums[i] /= counts[i];

  const selected = new Uint8Array(length);
  const column = new Int32Array(width);
  for (let x = 0; x < width; x++) column[x] = Math.floor(x / cell);
  let partial = 0, crossings = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const target = Math.floor(y / cell) * gw;
    for (let x = 0; x < width; x++) {
      const value = coverage[row + x];
      if (!value) continue;
      if (value < 255) partial++;
      if (value < 128) continue;
      selected[target + column[x]] = 1;
      if ((x > 0 && coverage[row + x - 1] < 128) || (x < width - 1 && coverage[row + x + 1] < 128) ||
          (y > 0 && coverage[row - width + x] < 128) || (y < height - 1 && coverage[row + width + x] < 128)) crossings++;
    }
  }
  if (!crossings || partial / crossings > 6) return null; // nothing to move, or the user feathered it

  const depth = chamferDistances(gw, gh, selected, ZERO, 4 * bandLimit);
  const core = coreDepths(depth, gw, gh);
  const ghost = boxMean(sums, gw, gh, Math.max(1, Math.round(soften / cell / 2)));
  // Where either picture's cell equals the other's, the step from one to the other cannot be seen.
  const edgeCost = (a, b) => Math.round(unit * (lengthCost + Math.min(sums[a], sums[b]) + ghostCost * (ghost[a] + ghost[b]) / 2));
  const inside = new Uint8Array(length);
  const source = new Int32Array(length);
  const sink = new Int32Array(length);
  const right = new Int32Array(length);
  const down = new Int32Array(length);
  const giveUp = i => Math.round(unit * (0.1 + dropCost * sums[i] * 3 / core[i])); // core is in thirds of a cell
  const isCore = i => depth[i] >= core[i];
  let band = 0;
  for (let i = 0; i < length; i++) if (depth[i] && !isCore(i)) { inside[i] = 1; band++; source[i] = giveUp(i); }
  if (!band) return null;
  let oldCost = 0, oldStep = 0, oldEdges = 0;
  const link = (a, b, next) => {
    if (!depth[a] && !depth[b]) return;
    const cost = edgeCost(a, b);
    if (!depth[a] || !depth[b]) {
      const i = depth[a] ? a : b;
      if (!inside[i]) return; // a part that keeps its edge
      sink[i] += cost;
      oldCost += cost;
      oldStep += Math.min(sums[a], sums[b]);
      oldEdges++;
    } else if (inside[a] && inside[b]) next[a] = cost;
    else if (inside[a]) source[a] += cost;
    else if (inside[b]) source[b] += cost;
  };
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (x < gw - 1) link(i, i + 1, right);
      if (y < gh - 1) link(i, i + gw, down);
    }
  }
  if (!oldEdges) return null;
  const dropped = gridCut(gw, gh, inside, source, sink, right.slice(), down.slice());

  let newCost = 0, newStep = 0, newEdges = 0;
  const kept = i => depth[i] > 0 && !dropped[i];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (dropped[i]) newCost += giveUp(i);
      for (const j of [x < gw - 1 ? i + 1 : -1, y < gh - 1 ? i + gw : -1]) {
        if (j < 0 || kept(i) === kept(j) || !(inside[i] || inside[j])) continue;
        newCost += edgeCost(i, j);
        newStep += Math.min(sums[i], sums[j]);
        newEdges++;
      }
    }
  }
  if (!newEdges || newCost > oldCost * worthwhile) return null;

  // Carry the cut back to pixels. Unselected cells next to a dropped one count as dropped too, or
  // a sliver of the old edge would stay.
  const away = new Float32Array(length);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (dropped[i]) { away[i] = 1; continue; }
      if (depth[i]) continue;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(gh - 1, y + 2) && !away[i]; yy++) {
        for (let xx = Math.max(0, x - 2); xx <= Math.min(gw - 1, x + 2); xx++) if (dropped[yy * gw + xx]) { away[i] = 1; break; }
      }
    }
  }
  const smooth = boxMean(away, gw, gh, 1);
  const x0s = new Int32Array(width), x1s = new Int32Array(width), ts = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const gx = Math.max(0, Math.min(gw - 1, (x + 0.5) / cell - 0.5));
    x0s[x] = Math.floor(gx); x1s[x] = Math.min(gw - 1, x0s[x] + 1); ts[x] = gx - x0s[x];
  }
  const ramp = Math.min(0.45, 0.35 / cell); // about one pixel wide
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0, Math.min(gh - 1, (y + 0.5) / cell - 0.5));
    const top = Math.floor(gy) * gw, bottom = Math.min(gh - 1, Math.floor(gy) + 1) * gw, t = gy - Math.floor(gy);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!coverage[i]) continue;
      const a = smooth[top + x0s[x]] + (smooth[top + x1s[x]] - smooth[top + x0s[x]]) * ts[x];
      const b = smooth[bottom + x0s[x]] + (smooth[bottom + x1s[x]] - smooth[bottom + x0s[x]]) * ts[x];
      const value = a + (b - a) * t;
      if (value <= 0.5 - ramp) continue;
      coverage[i] = value >= 0.5 + ramp ? 0 : Math.round(coverage[i] * (0.5 + ramp - value) / (2 * ramp));
    }
  }
  return { before: oldStep / oldEdges, after: newStep / newEdges };
}

module.exports = { moveEdge, gridCut };
