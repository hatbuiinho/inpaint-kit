// Writes a flat placeholder PSD: plain rectangles that show where text lies and where to draw.
// InDesign links it from the start; the finished picture is saved over it later.

function packRow(values) { // PackBits for rows made of a few long runs
  const out = [];
  for (let i = 0; i < values.length;) {
    let run = 1;
    while (run < 128 && i + run < values.length && values[i + run] === values[i]) run++;
    if (run === 1) out.push(0, values[i]);
    else out.push(257 - run, values[i]);
    i += run;
  }
  return out;
}

// rectangles: [{ left, top, right, bottom, color: [r, g, b] }] in pixels, later ones on top.
function placeholderPsd({ width, height, dpi, background, rectangles }) {
  const cache = new Map();
  const rows = [[], [], []];
  for (let y = 0; y < height; y++) {
    const hit = rectangles.filter(box => y >= box.top && y < box.bottom);
    const key = hit.map(box => rectangles.indexOf(box)).join();
    if (!cache.has(key)) {
      cache.set(key, [0, 1, 2].map(channel => {
        const row = new Uint8Array(width).fill(background[channel]);
        for (const box of hit) row.fill(box.color[channel], Math.max(0, box.left), Math.min(width, box.right));
        return packRow(row);
      }));
    }
    cache.get(key).forEach((row, channel) => rows[channel].push(row));
  }
  const all = rows[0].concat(rows[1], rows[2]);
  const resolution = 16;
  const size = 26 + 4 + 4 + 12 + resolution + 4 + 2 + all.length * 2 + all.reduce((sum, row) => sum + row.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const text = value => { for (const char of value) bytes[at++] = char.charCodeAt(0); };
  const u16 = value => { view.setUint16(at, value); at += 2; };
  const u32 = value => { view.setUint32(at, value); at += 4; };
  text('8BPS'); u16(1); at += 6; u16(3); u32(height); u32(width); u16(8); u16(3);
  u32(0); // color mode data
  u32(12 + resolution);
  text('8BIM'); u16(1005); u16(0); u32(resolution);
  u32(dpi * 65536); u16(1); u16(1); u32(dpi * 65536); u16(1); u16(1);
  u32(0); // layers
  u16(1); // RLE
  for (const row of all) u16(row.length);
  for (const row of all) { bytes.set(row, at); at += row.length; }
  return bytes;
}

module.exports = { placeholderPsd };
