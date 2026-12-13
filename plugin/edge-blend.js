function inwardDistances(coverage, width, height, radius) {
  const limit = radius + 1;
  const distance = new Uint8Array(coverage.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (!coverage[index]) continue;
      const left = x ? distance[index - 1] + 1 : limit;
      const above = y ? distance[index - width] + 1 : limit;
      distance[index] = Math.min(limit, left, above);
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const index = y * width + x;
      if (!distance[index]) continue;
      const right = x + 1 < width ? distance[index + 1] + 1 : limit;
      const below = y + 1 < height ? distance[index + width] + 1 : limit;
      distance[index] = Math.min(distance[index], right, below);
    }
  }
  return distance;
}

function estimateShift(coverage, distance, radius, rendered, original) {
  const shift = [0, 0, 0];
  if (!original) return shift;
  const band = Math.max(2, Math.floor(radius / 2));
  let samples = 0;
  for (let index = 0; index < coverage.length; index++) {
    if (coverage[index] < 192 || distance[index] > band) continue;
    const dst = index * rendered.components;
    const src = index * original.components;
    if ((rendered.components === 4 && rendered.data[dst + 3] !== 255) ||
        (original.components === 4 && original.data[src + 3] !== 255)) continue;

    const red = original.data[src] - rendered.data[dst];
    const green = original.data[src + 1] - rendered.data[dst + 1];
    const blue = original.data[src + 2] - rendered.data[dst + 2];
    // Exclude large differences where the model may have replaced an object.
    if (Math.max(Math.abs(red), Math.abs(green), Math.abs(blue)) > 40) continue;
    shift[0] += red;
    shift[1] += green;
    shift[2] += blue;
    samples++;
  }
  return samples >= 8 ? shift.map(total => Math.max(-18, Math.min(18, total / samples))) : [0, 0, 0];
}

function blendEdges(coverage, width, height, radius, rendered, original) {
  const distance = inwardDistances(coverage, width, height, radius);
  const shift = estimateShift(coverage, distance, radius, rendered, original);
  const opacity = new Uint8Array(radius + 1);
  const strength = new Float32Array(radius + 1);
  for (let step = 1; step <= radius; step++) {
    const t = step / (radius + 1);
    const ramp = t * t * (3 - 2 * t);
    opacity[step] = Math.round(255 * ramp);
    strength[step] = 1 - ramp;
  }
  for (let index = 0; index < coverage.length; index++) {
    const step = distance[index];
    if (!step || step > radius) continue;
    coverage[index] = Math.min(coverage[index], opacity[step]);
    const offset = index * rendered.components;
    for (let channel = 0; channel < 3; channel++) {
      rendered.data[offset + channel] = Math.max(0, Math.min(255,
        Math.round(rendered.data[offset + channel] + shift[channel] * strength[step])));
    }
  }
}

module.exports = { blendEdges };
