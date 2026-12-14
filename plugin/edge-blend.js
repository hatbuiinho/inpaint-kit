'use strict';

// Pixel tests for chamferDistances: which pixels are the distance targets.
const NONZERO = 0;
const ZERO = 1;
const SOLID = 2; // >= 128
const WEAK = 3; // < 128

// Chamfer 3-4 distance transform. Returns, for every pixel, the distance in
// thirds of a pixel to the nearest target pixel of `values` (see the tests
// above), capped a little above `limit` pixels. The border is not a target.
function chamferDistances(width, height, values, test, limit) {
  const cap = Math.min(65535, Math.ceil(limit * 3) + 4);
  const length = width * height;
  const distance = new Uint16Array(length);
  if (test === NONZERO) for (let i = 0; i < length; i++) distance[i] = values[i] !== 0 ? 0 : cap;
  else if (test === ZERO) for (let i = 0; i < length; i++) distance[i] = values[i] === 0 ? 0 : cap;
  else if (test === SOLID) for (let i = 0; i < length; i++) distance[i] = values[i] >= 128 ? 0 : cap;
  else for (let i = 0; i < length; i++) distance[i] = values[i] < 128 ? 0 : cap;
  const last = width - 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      let v = distance[i];
      if (v === 0) continue;
      let n;
      if (x > 0 && (n = distance[i - 1] + 3) < v) v = n;
      if (y > 0) {
        const up = i - width;
        if ((n = distance[up] + 3) < v) v = n;
        if (x > 0 && (n = distance[up - 1] + 4) < v) v = n;
        if (x < last && (n = distance[up + 1] + 4) < v) v = n;
      }
      distance[i] = v;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = last; x >= 0; x--) {
      const i = row + x;
      let v = distance[i];
      if (v === 0) continue;
      let n;
      if (x < last && (n = distance[i + 1] + 3) < v) v = n;
      if (y < height - 1) {
        const down = i + width;
        if ((n = distance[down] + 3) < v) v = n;
        if (x < last && (n = distance[down + 1] + 4) < v) v = n;
        if (x > 0 && (n = distance[down - 1] + 4) < v) v = n;
      }
      distance[i] = v;
    }
  }
  return distance;
}

// Bounding box of non-zero pixels, grown by `pad` and clipped to the image.
function coveredBox(values, width, height, pad) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let first = -1;
    for (let x = 0; x < width; x++) if (values[row + x] !== 0) { first = x; break; }
    if (first < 0) continue;
    let lastX = first;
    for (let x = width - 1; x > first; x--) if (values[row + x] !== 0) { lastX = x; break; }
    if (first < left) left = first;
    if (lastX > right) right = lastX;
    if (y < top) top = y;
    bottom = y;
  }
  if (right < 0) return null;
  return {
    left: Math.max(0, left - pad), top: Math.max(0, top - pad),
    right: Math.min(width, right + 1 + pad), bottom: Math.min(height, bottom + 1 + pad),
  };
}

// Fade the mask over `radius` pixels inside the selection edge (smoothstep).
// Only the covered bounding box is processed.
function softenEdges(coverage, width, height, radius) {
  if (!(radius >= 1)) return;
  const box = coveredBox(coverage, width, height, 1);
  if (!box) return;
  const bw = box.right - box.left;
  const bh = box.bottom - box.top;
  const local = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    local.set(coverage.subarray((box.top + y) * width + box.left, (box.top + y) * width + box.right), y * bw);
  }
  const distance = chamferDistances(bw, bh, local, ZERO, radius + 1);
  const ramp = new Uint8Array(Math.ceil(radius * 3) + 1);
  for (let d = 0; d < ramp.length; d++) {
    const t = d / 3 / (radius + 1);
    ramp[d] = Math.round(255 * t * t * (3 - 2 * t));
  }
  const limit = ramp.length - 1;
  for (let y = 0; y < bh; y++) {
    const row = (box.top + y) * width + box.left;
    for (let x = 0; x < bw; x++) {
      const d = distance[y * bw + x];
      if (d === 0 || d > limit) continue;
      const index = row + x;
      if (ramp[d] < coverage[index]) coverage[index] = ramp[d];
    }
  }
}

// Grow (amount > 0) or shrink (amount < 0) the mask by whole pixels. The solid
// core (>= 128) is measured, so a user feather beyond the grown area survives.
function morphMask(coverage, width, height, amount) {
  if (!amount) return;
  const reach = Math.abs(amount);
  const grow = amount > 0;
  const distance = chamferDistances(width, height, coverage, grow ? SOLID : WEAK, reach + 1);
  const limit = reach * 3;
  const value = grow ? 255 : 0;
  for (let index = 0; index < coverage.length; index++) {
    if (distance[index] <= limit) coverage[index] = value;
  }
}

module.exports = { chamferDistances, coveredBox, softenEdges, morphMask, NONZERO, ZERO, SOLID, WEAK };
