// Pixel work for "Vẽ bằng AI" in the InDesign panel, which has no way to read pixels itself:
// the page diagram, cutting the sheet of four sketches, finding what stands in the way of the text,
// and adding a finished picture to the chapter's PSD as a layer. No AI here.
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { run } from './clipboard.mjs';
import { codexLooks, findFigures, lookAt, maskOf } from './figures.mjs';

// An image is { width, height, data }: 8-bit RGB without padding. One read from a PNG with
// transparency also has alpha, one byte per pixel.

// ---- PNG ----

const crcTable = Int32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc(bytes) {
  let value = -1;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ -1) >>> 0;
}

export function readPng(bytes) {
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Ảnh không phải PNG.');
  const parts = [];
  let width, height, channels;
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = { 0: 1, 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || !channels || body[12]) throw new Error('Kiểu PNG này chưa được hỗ trợ.');
    } else if (type === 'IDAT') parts.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const lines = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? lines[to + x - channels] : 0;
      const up = y ? lines[to + x - stride] : 0;
      const corner = y && x >= channels ? lines[to + x - stride - channels] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      lines[to + x] = raw[from + x] + guess;
    }
  }
  if (channels === 3) return { width, height, data: lines };
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) data[3 * i + c] = lines[channels * i + (channels === 1 ? 0 : c)];
  if (channels === 1) return { width, height, data };
  return { width, height, data, alpha: Buffer.from(Uint8Array.from({ length: width * height }, (_, i) => lines[4 * i + 3])) };
}

export function writePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 1; // "sub" keeps smooth pictures small
    for (let x = 0; x < width * 3; x++) raw[row + 1 + x] = data[y * width * 3 + x] - (x > 2 ? data[y * width * 3 + x - 3] : 0);
  }
  const chunk = (type, body) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, body.length + 8)), body.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// Flow may return a JPEG. The system turns it into a PNG, the only kind read here.
const windowsConvert = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$image = [Drawing.Image]::FromFile($env:TTPQ_PICTURE_IN)
$image.Save($env:TTPQ_PICTURE_OUT, [Drawing.Imaging.ImageFormat]::Png)
$image.Dispose()
`;
export async function toPng(bytes, workspace) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return bytes;
  const [from, to] = [join(workspace, 'convert.jpg'), join(workspace, 'convert.png')];
  await writeFile(from, bytes, { mode: 0o600 });
  try {
    if (process.platform === 'win32') {
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(windowsConvert, 'utf16le').toString('base64')],
        { TTPQ_PICTURE_IN: from, TTPQ_PICTURE_OUT: to });
    } else {
      await run('/usr/bin/sips', ['-s', 'format', 'png', from, '--out', to]);
    }
    return await readFile(to);
  } catch (error) {
    throw new Error('Không đổi được ảnh JPG sang PNG: ' + error.message);
  } finally {
    await Promise.all([from, to].map(path => rm(path, { force: true })));
  }
}

// ---- Geometry ----

export function crop({ width, height, data }, left, top, w, h) {
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const from = (Math.min(height - 1, top + y) * width + left) * 3;
    data.copy(out, y * w * 3, from, from + w * 3);
  }
  return { width: w, height: h, data: out };
}

// Lanczos in both directions. Good for enlarging line art; shrinking widens the filter.
export function resize(image, width, height) {
  const pass = (data, from, to, lines, pixel, line) => {
    const scale = Math.max(1, from / to);
    const out = new Float32Array(to * lines * 3);
    for (let i = 0; i < to; i++) {
      const centre = (i + 0.5) * from / to - 0.5;
      const weights = [];
      let sum = 0;
      for (let j = Math.ceil(centre - 3 * scale); j <= Math.floor(centre + 3 * scale); j++) {
        const d = (j - centre) / scale;
        const weight = d === 0 ? 1 : 3 * Math.sin(Math.PI * d) * Math.sin(Math.PI * d / 3) / (Math.PI * d) ** 2;
        weights.push([Math.min(from - 1, Math.max(0, j)), weight]);
        sum += weight;
      }
      for (let k = 0; k < lines; k++) {
        const target = 3 * pixel(i, k, to, lines);
        for (const [j, weight] of weights) {
          const source = 3 * line(j, k, from, lines);
          for (let c = 0; c < 3; c++) out[target + c] += data[source + c] * weight / sum;
        }
      }
    }
    return out;
  };
  const across = (i, k, n) => k * n + i;
  const down = (i, k, n, lines) => i * lines + k;
  const wide = pass(image.data, image.width, width, image.height, across, across);
  const full = pass(wide, image.height, height, width, down, down);
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, Math.round(full[i])));
  return { width, height, data };
}

// Fills width × height completely; what sticks out is cut evenly on both sides.
export function cover(image, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const w = Math.min(image.width, Math.round(width / scale));
  const h = Math.min(image.height, Math.round(height / scale));
  return resize(crop(image, (image.width - w) >> 1, (image.height - h) >> 1, w, h), width, height);
}

// Cuts a picture to the shape of the spread, the same way as cover() will when it is placed.
export function fitArea(image, area) {
  const wanted = (area.width + 2 * area.bleed) / (area.height + 2 * area.bleed);
  const w = Math.min(image.width, Math.round(image.height * wanted));
  const h = Math.min(image.height, Math.round(image.width / wanted));
  if (image.width - w < 3 && image.height - h < 3) return image;
  return crop(image, (image.width - w) >> 1, (image.height - h) >> 1, w, h);
}

// Moves the picture down and mirrors the calm area above its old top edge, so that its material goes on
// without a seam. The outermost rows are left out: they may hold the border of the sheet. Only for sketches.
export function lower(image, rows) {
  const { width, height, data } = image;
  const out = Buffer.alloc(data.length);
  const skip = Math.min(Math.max(2, Math.round(height * 0.012)), height - rows - 1);
  for (let y = 0; y < height; y++) {
    const from = y - rows >= skip ? y - rows : Math.min(height - 1, skip + (skip + rows - y));
    data.copy(out, y * width * 3, from * width * 3, (from + 1) * width * 3);
  }
  return { width, height, data: out };
}

// Takes off the remains of a white gap: outer lines that are nearly white while the picture a little further in is not.
function trim(image) {
  const { width, height, data } = image;
  const pale = (index, vertical) => {
    const length = vertical ? height : width;
    let count = 0;
    for (let i = 0; i < length; i += 2) {
      const at = 3 * (vertical ? i * width + index : index * width + i);
      if (Math.min(data[at], data[at + 1], data[at + 2]) > 200) count++;
    }
    return count * 2 / length;
  };
  const cut = (vertical, end) => {
    const size = vertical ? width : height;
    const most = Math.round(size * 0.015);
    const line = i => (end ? size - 1 - i : i);
    if (pale(line(most + 2), vertical) > 0.4) return 0;
    let lines = 0;
    while (lines < most && pale(line(lines), vertical) > 0.6) lines++;
    return lines && lines + 2; // and its soft border
  };
  const [left, right, top, bottom] = [cut(true, false), cut(true, true), cut(false, false), cut(false, true)];
  return left || right || top || bottom ? crop(image, left, top, width - left - right, height - top - bottom) : image;
}

// Cuts a panel to the shape of the spread. A sheet is seldom divided evenly, so much may have to go: taken line
// by line from the side where less is drawn, the sky rather than the feet.
export function toShape(image, area) {
  const wanted = (area.width + 2 * area.bleed) / (area.height + 2 * area.bleed);
  const { width, height, data } = image;
  const w = Math.min(width, Math.round(height * wanted));
  const h = Math.min(height, Math.round(width / wanted));
  const ends = (size, keep, vertical) => {
    const length = vertical ? height : width;
    const at = (line, i) => 3 * (vertical ? i * width + line : line * width + i);
    const drawn = Array.from({ length: size }, (_, line) => { // how much changes along the line
      let sum = 0;
      for (let i = 4; i < length; i += 4) sum += Math.abs(data[at(line, i) + 1] - data[at(line, i - 4) + 1]);
      return sum;
    });
    const near = (line, step) => { let sum = 0; for (let i = 0; i < 12; i++) sum += drawn[line + i * step] || 0; return sum; };
    let [from, to] = [0, size];
    while (to - from > keep) if (near(from, 1) <= near(to - 1, -1)) from++; else to--;
    return from;
  };
  if (width - w < 3 && height - h < 3) return image;
  return w < width ? crop(image, ends(width, w, true), 0, w, height) : crop(image, 0, ends(height, h, false), width, h);
}

// The four panels of a sheet. The white gaps are looked for, because they are seldom exactly in the middle:
// the AI makes the upper panels higher when they need much sky. doubtful: no gap was found, so it was cut there.
export function cutSheet(sheet) {
  const { width, height, data } = sheet;
  const white = (index, vertical, level = 222) => {
    const length = vertical ? height : width;
    let bright = 0;
    for (let i = 0; i < length; i += 2) {
      const at = 3 * (vertical ? i * width + index : index * width + i);
      if (data[at] > level && data[at + 1] > level && data[at + 2] > level) bright++;
    }
    return bright * 2 / length > 0.9;
  };
  let doubtful = false;
  const gap = vertical => {
    const size = vertical ? width : height;
    const middle = size >> 1;
    // Purest white first: a pale sky right below the gap would otherwise count as part of it.
    for (const [level, reach] of [[250, 0.25], [240, 0.25], [222, 0.08], [222, 0.25]]) {
      let best = null;
      for (let i = Math.round(size * (0.5 - reach)); i < size * (0.5 + reach); i++) {
        if (!white(i, vertical, level)) continue;
        let end = i;
        while (end + 1 < size && white(end + 1, vertical, level)) end++;
        if (end - i < size * 0.06 && (!best || Math.abs(i + end - 2 * middle) < Math.abs(best[0] + best[1] - 2 * middle))) best = [i, end];
        i = end;
      }
      if (best) return best;
    }
    doubtful = true;
    return [middle, middle - 1];
  };
  const edges = vertical => {
    const size = vertical ? width : height;
    let from = 0;
    let to = size - 1;
    while (from < size * 0.05 && white(from, vertical, 250)) from++;
    while (to > size * 0.95 && white(to, vertical, 250)) to--;
    const [a, b] = gap(vertical);
    const inset = from || to < size - 1 || b >= a ? 2 : 0; // the soft border of the gap
    return [[from + (from ? inset : 0), a - 1 - inset], [b + 1 + inset, to - (to < size - 1 ? inset : 0)]];
  };
  const columns = edges(true);
  const rows = edges(false);
  return rows.flatMap(([top, bottom]) => columns.map(([left, right]) => ({ ...trim(crop(sheet, left, top, right - left + 1, bottom - top + 1)), doubtful })));
}

// ---- What stands in the way of the text ----

const linear = Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const luminance = (r, g, b) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

// area: { width, height, bleed } of the spread in points, without bleed. columns: [{ page, left, right,
// top, bottom, ink: [r, g, b] }]. For each column, a row per point of height from its top to the end of the page:
// where something drawn begins seen from the left, and from the right (null: the row is clear).
export function obstacles(image, area, columns) {
  const full = { width: Math.round(area.width + 2 * area.bleed), height: Math.round(area.height + 2 * area.bleed) };
  const small = resize(image, full.width, full.height); // one pixel per point
  const at = (x, y) => 3 * (Math.min(full.height - 1, Math.max(0, y)) * full.width + Math.min(full.width - 1, Math.max(0, x)));
  return columns.map(column => {
    const left = Math.round(column.left + area.bleed);
    const right = Math.round(column.right + area.bleed);
    const top = Math.round(column.top + area.bleed);
    const ink = luminance(...column.ink);
    const width = right - left;
    const last = full.height - Math.round(area.bleed);
    // The quiet ground: the middle value of the first lines, then followed downwards row by row.
    const ground = [0, 1, 2].map(c => {
      const values = [];
      for (let y = top; y < top + 12; y++) for (let x = left; x < right; x++) values.push(small.data[at(x, y) + c]);
      return values.sort((a, b) => a - b)[values.length >> 1];
    });
    const busy = [];
    let worst = Infinity;
    for (let y = top; y < last; y++) {
      const row = new Uint8Array(width);
      const calm = [[], [], []];
      for (let x = 0; x < width; x++) {
        const i = at(left + x, y);
        const pixel = [small.data[i], small.data[i + 1], small.data[i + 2]];
        const far = Math.max(...pixel.map((value, c) => Math.abs(value - ground[c])));
        const unreadable = contrast(luminance(...pixel), ink) < 3;
        const edge = Math.max(...[0, 1, 2].map(c => Math.max(
          Math.abs(small.data[at(left + x + 2, y) + c] - small.data[at(left + x - 2, y) + c]),
          Math.abs(small.data[at(left + x, y + 2) + c] - small.data[at(left + x, y - 2) + c]))));
        if (far > 46 || edge > 40 || unreadable) row[x] = 1;
        else pixel.forEach((value, c) => calm[c].push(value));
        if (y < column.bottom + area.bleed) worst = Math.min(worst, contrast(luminance(...pixel), ink));
      }
      if (calm[0].length > width * 0.15) {
        calm.forEach((values, c) => { values.sort((a, b) => a - b); ground[c] += Math.max(-3, Math.min(3, values[values.length >> 1] - ground[c])); });
      }
      busy.push(row);
    }
    // Single specks (a star, a leaf tip) do not count: at least a third of a 9 × 9 pt square must be drawn.
    const sum = [new Int32Array(width + 1)];
    for (const row of busy) {
      const line = new Int32Array(width + 1);
      for (let x = 0, run = 0; x < width; x++) { run += row[x]; line[x + 1] = sum[sum.length - 1][x + 1] + run; }
      sum.push(line);
    }
    const rows = busy.map((_, y) => {
      const [y0, y1] = [Math.max(0, y - 4), Math.min(busy.length, y + 5)];
      let first = null;
      let final = null;
      for (let x = 0; x < width; x++) {
        const [x0, x1] = [Math.max(0, x - 4), Math.min(width, x + 5)];
        const count = sum[y1][x1] - sum[y0][x1] - sum[y1][x0] + sum[y0][x0];
        if (count * 3 < (x1 - x0) * (y1 - y0)) continue;
        if (first === null) first = x;
        final = x;
      }
      return first === null ? null : [first, final];
    });
    return { page: column.page, worst: Math.round(worst * 10) / 10, rows };
  });
}

// The people and things found in a picture, as seen from each column: per point of height from its top to
// the end of the page the stretches [from, to] that are taken, in points from the left of the column.
// masks: pictures of the same shape, white where something is. null: nothing is known.
export function figureRows(masks, area, columns) {
  const full = { width: Math.round(area.width + 2 * area.bleed), height: Math.round(area.height + 2 * area.bleed) };
  const taken = new Uint8Array(full.width * full.height);
  let known = false;
  for (const mask of masks) {
    const { data } = resize(mask, full.width, full.height);
    let count = 0;
    for (let i = 0; i < taken.length; i++) if (data[3 * i] > 90) count++;
    if (count > taken.length * 0.75) continue; // took the whole scene for one thing
    known = true;
    for (let i = 0; i < taken.length; i++) if (data[3 * i] > 90) taken[i] = 1;
  }
  if (!known) return null;
  return columns.map(column => {
    const [left, right, top] = [column.left, column.right, column.top].map(value => Math.round(value + area.bleed));
    const rows = [];
    for (let y = top; y < full.height - Math.round(area.bleed); y++) {
      const row = [];
      for (let x = Math.max(0, left); x < Math.min(full.width, right); x++) {
        if (!taken[y * full.width + x]) continue;
        const last = row[row.length - 1];
        if (last && last[1] >= x - left - 3) last[1] = x - left + 1; else row.push([x - left, x - left + 1]);
      }
      rows.push(row.filter(([from, to]) => to - from > 2));
    }
    return { page: column.page, rows };
  });
}

async function figuresIn(path, area, columns) {
  const masks = (await findFigures(path)).map(readPng);
  return masks.length ? figureRows(masks, area, columns) : null;
}

// ---- The page diagram that goes with a drawing job ----

// shapes: [{ left, top, right, bottom, color: [r, g, b] }] in points of the spread, later ones on top.
function diagram(area, { background, shapes }, width) {
  const scale = width / (area.width + 2 * area.bleed);
  const height = Math.round((area.height + 2 * area.bleed) * scale);
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) data.set(background, 3 * i);
  for (const { left, top, right, bottom, color, oval = false } of shapes) {
    const limit = (value, max) => Math.max(0, Math.min(max, Math.round((value + area.bleed) * scale)));
    for (let y = limit(top, height); y < limit(bottom, height); y++) {
      // An oval is as wide at this height as its edge allows.
      const off = oval ? ((y + 0.5) / scale - area.bleed - (top + bottom) / 2) / ((bottom - top) / 2) : 0;
      const inset = oval ? (right - left) / 2 * (1 - Math.sqrt(Math.max(0, 1 - off * off))) : 0;
      for (let x = limit(left + inset, width); x < limit(right - inset, width); x++) data.set(color, 3 * (y * width + x));
    }
  }
  return { width, height, data };
}

function sheetOf(panels, gap = 12) {
  const { width, height } = panels[0];
  const sheet = { width: 2 * width + gap, height: 2 * height + gap };
  sheet.data = Buffer.alloc(sheet.width * sheet.height * 3, 255);
  panels.forEach((panel, index) => {
    const left = (index % 2) * (width + gap);
    const top = (index >> 1) * (height + gap);
    for (let y = 0; y < height; y++) panel.data.copy(sheet.data, 3 * ((top + y) * sheet.width + left), 3 * y * width, 3 * (y + 1) * width);
  });
  return sheet;
}

// The page as it will be cut, with its text: what the panel shows small, for an image viewer.
export function pageView(image, text, area, width) {
  const height = Math.round(width * area.height / area.width);
  const [x, y] = [area.bleed / (area.width + 2 * area.bleed), area.bleed / (area.height + 2 * area.bleed)];
  const [left, top] = [Math.round(x * image.width), Math.round(y * image.height)];
  const page = resize(crop(image, left, top, image.width - 2 * left, image.height - 2 * top), width, height);
  if (!text.alpha) throw new Error('Lớp chữ không có nền trong suốt.');
  // Colours are weighted by their alpha before resizing, or the letters would get a dark edge.
  const ink = Buffer.alloc(text.data.length);
  const cover = Buffer.alloc(ink.length);
  for (let i = 0; i < text.alpha.length; i++) {
    for (let c = 0; c < 3; c++) {
      ink[3 * i + c] = Math.round(text.data[3 * i + c] * text.alpha[i] / 255);
      cover[3 * i + c] = text.alpha[i];
    }
  }
  const letters = resize({ ...text, data: ink }, width, height).data;
  const covered = resize({ ...text, data: cover }, width, height).data;
  const data = Buffer.alloc(page.data.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, Math.round(page.data[i] * (1 - covered[i] / 255) + letters[i]));
  return { width, height, data };
}

// ---- PSD ----

function packBits(row) {
  const out = [];
  for (let i = 0; i < row.length;) {
    let run = 1;
    while (run < 128 && i + run < row.length && row[i + run] === row[i]) run++;
    if (run > 2) { out.push(257 - run, row[i]); i += run; continue; }
    const start = i;
    while (i < row.length && i - start < 128 && !(row[i] === row[i + 1] && row[i] === row[i + 2])) i++;
    out.push(i - start - 1, ...row.subarray(start, i));
  }
  return Buffer.from(out);
}

const u16 = value => { const b = Buffer.alloc(2); b.writeUInt16BE(value & 0xffff); return b; };
const u32 = value => { const b = Buffer.alloc(4); b.writeUInt32BE(value); return b; };
const i32 = value => { const b = Buffer.alloc(4); b.writeInt32BE(value); return b; };

// Three channels as { counts, rows }, packed once and used for the layer and for the merged picture.
function packImage({ width, height, data }) {
  return [0, 1, 2].map(c => {
    const rows = [];
    const line = Buffer.alloc(width);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) line[x] = data[3 * (y * width + x) + c];
      rows.push(packBits(line));
    }
    return { counts: Buffer.concat(rows.map(row => u16(row.length))), rows: Buffer.concat(rows) };
  });
}

// The channels of the merged picture at the end of a PSD, packed like those of packImage().
function mergedChannels(bytes, at, channelCount, width, height) {
  const method = bytes.readUInt16BE(at);
  if (method > 1) throw new Error('Không đọc được kênh alpha trong PSD. Hãy mở PSD bằng Photoshop, lưu lại rồi thử.');
  let row = at + 2 + (method ? 2 * height * channelCount : 0);
  return Array.from({ length: channelCount }, (_, c) => {
    if (!method) {
      const rows = Array.from({ length: height }, (__, y) => packBits(bytes.subarray(row + y * width, row + (y + 1) * width)));
      row += width * height;
      return { counts: Buffer.concat(rows.map(one => u16(one.length))), rows: Buffer.concat(rows) };
    }
    const counts = bytes.subarray(at + 2 + 2 * height * c, at + 2 + 2 * height * (c + 1));
    let length = 0;
    for (let y = 0; y < height; y++) length += counts.readUInt16BE(2 * y);
    row += length;
    return { counts, rows: bytes.subarray(row - length, row) };
  });
}

// left, top: where it stands on the canvas. A layer may reach beyond the canvas, nothing of it is lost there.
function layerOf(name, width, height, channels, { left = 0, top = 0 } = {}) {
  const short = Buffer.from(name.normalize('NFD').replace(/[^\x20-\x7e]/g, '').slice(0, 31), 'latin1');
  const pascal = Buffer.alloc(Math.ceil((short.length + 1) / 4) * 4);
  pascal[0] = short.length;
  short.copy(pascal, 1);
  const wide = Buffer.concat([u32(name.length), ...Array.from({ length: name.length }, (_, i) => u16(name.charCodeAt(i)))]);
  const unicode = Buffer.concat([wide, Buffer.alloc((4 - wide.length % 4) % 4)]);
  const extra = Buffer.concat([u32(0), u32(0), pascal, Buffer.from('8BIMluni'), u32(unicode.length), unicode]);
  const pixels = channels.map(channel => Buffer.concat([u16(1), channel.counts, channel.rows]));
  const record = Buffer.concat([
    ...[top, left, top + height, left + width].map(i32), u16(3), ...pixels.flatMap((bytes, index) => [u16(index), u32(bytes.length)]),
    Buffer.from('8BIMnorm'), Buffer.from([255, 0, 0, 0]), u32(extra.length), extra,
  ]);
  return { record, pixels: Buffer.concat(pixels) };
}

export function psdSize(bytes) {
  if (bytes.toString('latin1', 0, 4) !== '8BPS' || bytes.readUInt16BE(4) !== 1) throw new Error('File tranh không phải PSD.');
  if (bytes.readUInt16BE(22) !== 8 || bytes.readUInt16BE(24) !== 3) throw new Error('PSD cần là RGB 8 bit. Hãy đổi trong Photoshop rồi thử lại.');
  return { width: bytes.readUInt32BE(18), height: bytes.readUInt32BE(14) };
}

// The picture of a saved PSD as InDesign shows it: all visible layers together, kept at the end of the file.
export function mergedPicture(bytes) {
  const { width, height } = psdSize(bytes);
  const channelCount = bytes.readUInt16BE(12);
  let at = 26;
  at += 4 + bytes.readUInt32BE(at); // colour table
  const resources = at + 4 + bytes.readUInt32BE(at);
  for (at += 4; at + 12 <= resources && bytes.toString('latin1', at, at + 4) === '8BIM';) {
    const id = bytes.readUInt16BE(at + 4);
    at += 6 + Math.ceil((bytes[at + 6] + 1) / 2) * 2; // the name, padded
    const size = bytes.readUInt32BE(at);
    // Version info: Photoshop writes an empty white picture when "Maximize Compatibility" is off.
    if (id === 1057 && bytes[at + 8] === 0) throw new Error('PSD này được lưu không kèm ảnh gộp. Trong Photoshop, bật Settings › File Handling › Maximize PSD and PSB File Compatibility: Always, lưu lại PSD rồi thử.');
    at += 4 + size + size % 2;
  }
  at = resources + 4 + bytes.readUInt32BE(resources); // after the layers
  const method = bytes.readUInt16BE(at);
  if (method > 1 || channelCount < 3) throw new Error('Không đọc được ảnh gộp trong PSD. Hãy mở PSD bằng Photoshop, lưu lại rồi thử.');
  const data = Buffer.alloc(width * height * 3);
  let pointer = at + 2 + (method ? 2 * height * channelCount : 0);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < height; y++) {
      let target = 3 * y * width + c;
      const last = target + 3 * width;
      if (!method) { for (; target < last; target += 3) data[target] = bytes[pointer++]; continue; }
      const end = pointer + bytes.readUInt16BE(at + 2 + 2 * (c * height + y));
      while (pointer < end) {
        const head = bytes[pointer++];
        if (head < 128) { for (let i = 0; i <= head && target < last; i++, target += 3) data[target] = bytes[pointer + i]; pointer += head + 1; }
        else if (head > 128) { for (let i = 0; i < 257 - head && target < last; i++, target += 3) data[target] = bytes[pointer]; pointer++; }
      }
      pointer = end;
    }
  }
  return { width, height, data };
}

// What differs between two versions of one picture. boxes: [{ page, left, top, right, bottom }] in points.
// any: something somewhere; pages: the boxes in which it does. after has the
// shape of the PSD. Compared at two points per pixel, so that the traces of scaling do not count.
export function changedPages(before, after, area, boxes) {
  const width = Math.round((area.width + 2 * area.bleed) / 2);
  const height = Math.round((area.height + 2 * area.bleed) / 2);
  // Cut as it was when it went into the PSD: one pixel beside that, and every fine line differs.
  const [one, two] = [cover(before, after.width, after.height), after].map(image => resize(image, width, height).data);
  const count = (left, top, right, bottom) => {
    let sum = 0;
    for (let y = Math.max(0, top); y < Math.min(height, bottom); y++) {
      for (let x = Math.max(0, left); x < Math.min(width, right); x++) {
        const i = 3 * (y * width + x);
        if (Math.max(Math.abs(one[i] - two[i]), Math.abs(one[i + 1] - two[i + 1]), Math.abs(one[i + 2] - two[i + 2])) > 20) sum++;
      }
    }
    return sum;
  };
  const least = 6;
  const pages = boxes.filter(box => count(...[box.left, box.top, box.right, box.bottom].map(value => Math.round((value + area.bleed) / 2))) >= least).map(({ page }) => page);
  return { pages, any: pages.length > 0 || count(0, 0, width, height) >= least };
}

// A sketch is in the PSD only to be looked at: the next picture takes its place instead of covering it. But not
// once Photoshop has saved the file (it writes many resources, the panel one of 28 bytes): somebody may have
// painted on it.
export const sketchLayer = 'Phác thô, chưa in';
export const groundLayer = 'Phác thô, nền bù tạm'; // under a sketch that was moved
const layerName = record => {
  const at = record.lastIndexOf('8BIMluni', undefined, 'latin1');
  if (at < 0) return '';
  const length = record.readUInt32BE(at + 12); // letters, after the size of the block
  return Buffer.from(record.subarray(at + 16, at + 16 + 2 * length)).swap16().toString('utf16le');
};

// A sketch for the PSD, whole: { image, layers } for addLayer(). Only its place changes, what stands beyond the
// edge of the page stays in the layer. down: pixels of the canvas. The ground below it repeats the calm strip at
// the top of the sketch, so that no hole shows when the sketch is moved or made smaller by hand.
export function sketchLayers(sketch, width, height, down) {
  const scale = Math.max(width / sketch.width, height / sketch.height);
  const whole = resize(sketch, Math.max(width, Math.round(sketch.width * scale)), Math.max(height, Math.round(sketch.height * scale)));
  const left = -((whole.width - width) >> 1);
  const top = down - ((whole.height - height) >> 1);
  const strip = Math.max(2, Math.min(whole.height >> 1, Math.max(top, Math.round(height * 0.06))));
  const skip = Math.min(Math.round(whole.height * 0.012), strip - 1); // may hold the border of the sheet
  const ground = Buffer.alloc(3 * width * height);
  const row = (source, y) => source.data.subarray(3 * (y * source.width - left), 3 * (y * source.width - left + width));
  for (let y = 0; y < height; y++) {
    const turn = Math.abs(top - 1 - y) % (2 * strip);
    row(whole, Math.min(whole.height - 1, skip + (turn < strip ? turn : 2 * strip - 1 - turn))).copy(ground, 3 * y * width);
  }
  const data = Buffer.from(ground);
  for (let y = Math.max(0, top); y < Math.min(height, top + whole.height); y++) row(whole, y - top).copy(data, 3 * y * width);
  return { image: { width, height, data }, layers: [{ name: groundLayer, image: { width, height, data: ground }, left: 0, top: 0 }, { name: sketchLayer, image: whole, left, top }] };
}

// Puts a picture on top as a new layer. Everything already in the file stays, in its order; only the
// merged picture at the end is replaced, which the new layer covers completely.
// layers: [{ name, image, left, top }] from the lowest up, when it is made of several; image is how they look together.
export function addLayer(bytes, image, name, layers = null) {
  const { width, height } = psdSize(bytes);
  const channelCount = bytes.readUInt16BE(12);
  let at = 26;
  at += 4 + bytes.readUInt32BE(at); // colour table
  const untouched = bytes.readUInt32BE(at) === 28;
  at += 4 + bytes.readUInt32BE(at); // resources
  const front = bytes.subarray(0, at);
  const sectionLength = bytes.readUInt32BE(at);
  const merged = at + 4 + sectionLength;
  const channels = packImage(image);
  const added = layers ? layers.map(one => layerOf(one.name, one.image.width, one.image.height, packImage(one.image), one)) : [layerOf(name, width, height, channels)];

  let extra = [];
  let count = 0;
  let records = Buffer.alloc(0);
  let pixels = Buffer.alloc(0);
  let rest = Buffer.alloc(4); // no global mask
  const infoLength = sectionLength ? bytes.readUInt32BE(at + 4) : 0;
  if (infoLength) {
    const info = at + 8;
    const signed = bytes.readInt16BE(info);
    count = Math.abs(signed);
    // Saved selections, such as "TTPQ · Vùng chọn gần nhất" of the Photoshop panel, stay. The transparency of
    // the merged picture goes: the new layer covers everything.
    extra = mergedChannels(bytes, merged, channelCount, width, height).slice(signed < 0 ? 4 : 3);
    let pointer = info + 2;
    let data = 0;
    const begins = []; // of every layer
    for (let i = 0; i < count; i++) {
      begins.push({ pointer, data });
      const own = bytes.readUInt16BE(pointer + 16);
      for (let c = 0; c < own; c++) data += bytes.readUInt32BE(pointer + 18 + 6 * c + 2);
      pointer += 18 + 6 * own + 12;
      pointer += 4 + bytes.readUInt32BE(pointer);
    }
    records = bytes.subarray(info + 2, pointer);
    pixels = bytes.subarray(pointer, pointer + data);
    if (pixels.length !== data || pointer + data > info + infoLength) throw new Error('Không đọc được các layer trong PSD.');
    rest = bytes.subarray(info + infoLength, merged);
    for (const old of untouched ? [sketchLayer, groundLayer] : []) {
      const top = begins[count - 1];
      if (count < 2 || layerName(bytes.subarray(top.pointer, count < begins.length ? begins[count].pointer : pointer)) !== old) break;
      count--;
      records = bytes.subarray(info + 2, top.pointer);
      pixels = bytes.subarray(pointer, pointer + top.data);
    }
  } else {
    if (channelCount !== 3 || bytes.readUInt16BE(merged) !== 1) throw new Error('PSD này chưa có layer và không phải hình tạm của plugin. Hãy mở bằng Photoshop, lưu lại có layer rồi thử.');
    // The flat placeholder becomes the bottom layer.
    let row = merged + 2 + 6 * height;
    const old = [0, 1, 2].map(c => {
      const counts = bytes.subarray(merged + 2 + 2 * height * c, merged + 2 + 2 * height * (c + 1));
      let length = 0;
      for (let y = 0; y < height; y++) length += counts.readUInt16BE(2 * y);
      const rows = bytes.subarray(row, row + length);
      row += length;
      return { counts, rows };
    });
    const base = layerOf('Vùng vẽ tạm', width, height, old);
    count = 1;
    records = base.record;
    pixels = base.pixels;
  }
  let info = Buffer.concat([u16(count + added.length), records, ...added.map(one => one.record), pixels, ...added.map(one => one.pixels)]);
  info = Buffer.concat([info, Buffer.alloc((4 - info.length % 4) % 4)]);
  const head = Buffer.from(front);
  head.writeUInt16BE(3 + extra.length, 12);
  const all = [...channels, ...extra];
  return Buffer.concat([
    head, u32(4 + info.length + rest.length), u32(info.length), info, rest,
    u16(1), ...all.map(channel => channel.counts), ...all.map(channel => channel.rows),
  ]);
}

// "picture-look", for Windows: Codex says where the people in a finished picture are. A job of its own,
// because it takes long and the quick work on other pictures must not wait for it.
export async function lookJob({ payload, workspace, signal }) {
  const { area, around } = payload;
  const bounds = value => value && [value.left, value.top, value.right, value.bottom].every(Number.isFinite);
  if (!(area?.width > 0 && area.height > 0 && area.bleed >= 0) || !Array.isArray(around) || !around.length || !around.every(bounds)) throw new Error('Vùng chữ không hợp lệ.');
  const image = readPng(await readFile(await inChapter(payload.input, 've', '.png')));
  const width = Math.min(image.width, 1400);
  const path = join(workspace, 'picture.png');
  await writeFile(path, writePng(resize(image, width, Math.round(image.height * width / image.width))), { mode: 0o600 });
  const figures = await lookAt({ path, payload, workspace, signal });
  return { figures: figureRows([maskOf(figures, Math.round(area.width + 2 * area.bleed), Math.round(area.height + 2 * area.bleed))], area, around), count: figures.length };
}

// ---- Jobs ----

// The panel names files by path. Only files of a chapter folder made by the panel are touched:
// pictures in "ve", PSDs in "hinh", both next to ke-hoach.json.
export async function inChapter(path, folder, extension) {
  if (typeof path !== 'string' || !isAbsolute(path) || normalize(path) !== path || !path.toLowerCase().endsWith(extension) ||
      basename(dirname(path)) !== folder) throw new Error('Đường dẫn tranh không hợp lệ.');
  const plan = await lstat(join(dirname(dirname(path)), 'ke-hoach.json')).catch(() => null);
  if (!plan?.isFile()) throw new Error('Không thấy ke-hoach.json của chương cạnh thư mục tranh.');
  return path;
}

async function replace(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.tmp';
  await writeFile(temporary, bytes);
  await rename(temporary, path);
}

export async function pictureJob(payload) {
  const { action, area, columns = [] } = payload;
  const number = value => Number.isFinite(value) && Math.abs(value) < 20_000;
  if (action !== 'place' && !(area && [area.width, area.height, area.bleed].every(number) && area.width > 0 && area.height > 0)) {
    throw new Error('Khổ trang không hợp lệ.');
  }
  const bounds = value => value && [value.left, value.top, value.right, value.bottom].every(number);
  const color = value => Array.isArray(value) && value.length === 3 && value.every(part => Number.isInteger(part) && part >= 0 && part < 256);
  const { around = [] } = payload; // where the text might go, for the figures
  if (!Array.isArray(columns) || !columns.every(column => bounds(column) && color(column.ink)) || !Array.isArray(around) || !around.every(bounds)) throw new Error('Vùng chữ không hợp lệ.');

  if (action === 'diagram') {
    const { pages } = payload;
    if (!Array.isArray(pages) || ![1, 4].includes(pages.length) || !pages.every(one => color(one.background) &&
        Array.isArray(one.shapes) && one.shapes.length < 100 && one.shapes.every(shape => bounds(shape) && color(shape.color)))) throw new Error('Sơ đồ trang không hợp lệ.');
    const panels = pages.map(one => diagram(area, one, pages.length === 1 ? 1500 : 820));
    await replace(await inChapter(payload.output, 've', '.png'), writePng(panels.length === 1 ? panels[0] : sheetOf(panels)));
    return { ok: true };
  }
  if (action === 'cut') {
    const sheet = readPng(await readFile(await inChapter(payload.input, 've', '.png')));
    const { outputs } = payload;
    // each: for four different pages, the text of every panel; a panel without an output is not used.
    const each = payload.each ?? Array(4).fill({ columns, around });
    if (!Array.isArray(outputs) || outputs.length !== 4) throw new Error('Danh sách hình nháp không hợp lệ.');
    if (!Array.isArray(each) || each.length !== 4 || !each.every(one => Array.isArray(one?.columns) && one.columns.every(column => bounds(column) && color(column.ink)) &&
        Array.isArray(one.around) && one.around.every(bounds))) throw new Error('Vùng chữ không hợp lệ.');
    const found = [];
    await Promise.all(cutSheet(sheet).map(async ({ doubtful, ...whole }, index) => {
      const panel = toShape(whole, area);
      const lost = 1 - panel.width * panel.height / (whole.width * whole.height);
      if (outputs[index] === null) { found[index] = null; return; }
      const path = await inChapter(outputs[index], 've', '.png');
      const { columns: text, around: space } = each[index];
      await replace(path, writePng(panel));
      found[index] = { columns: obstacles(panel, area, text), figures: space.length ? await figuresIn(path, area, space) : null, doubtful, lost: Math.round(lost * 100) };
    }));
    return { panels: found };
  }
  if (action === 'part') { // the two pages of a picture, each a little over the spine; boxes: where they stand
    const { outputs, boxes } = payload;
    if (!Array.isArray(outputs) || outputs.length !== 2 || !Array.isArray(boxes) || boxes.length !== 2 || !boxes.every(bounds)) throw new Error('Vị trí của hai cảnh không hợp lệ.');
    const image = readPng(await readFile(await inChapter(payload.input, 've', '.png')));
    const scale = image.width / (area.width + 2 * area.bleed);
    const at = (value, most) => Math.max(0, Math.min(most, Math.round((value + area.bleed) * scale)));
    for (const [index, box] of boxes.entries()) {
      const [left, right, top, bottom] = [at(box.left, image.width), at(box.right, image.width), at(box.top, image.height), at(box.bottom, image.height)];
      await replace(await inChapter(outputs[index], 've', '.png'), writePng(crop(image, left, top, right - left, bottom - top)));
    }
    return { ok: true };
  }
  if (action === 'measure') {
    const path = await inChapter(payload.input, 've', '.png');
    const image = readPng(await readFile(path));
    const fitted = payload.fit === true ? fitArea(image, area) : image; // a picture just drawn, in a shape the model chose
    if (fitted !== image) await replace(path, writePng(fitted));
    return { columns: obstacles(fitted, area, columns), figures: around.length ? await figuresIn(path, area, around) : null, look: codexLooks };
  }
  if (action === 'edited') { // the PSD as it was saved last, next to the picture the text was measured with
    const before = readPng(await readFile(await inChapter(payload.input, 've', '.png')));
    const merged = mergedPicture(await readFile(await inChapter(payload.psd, 'hinh', '.psd')));
    const width = Math.min(merged.width, 2400); // enough to look at; the PSD itself is what gets printed
    const image = width === merged.width ? merged : resize(merged, width, Math.round(merged.height * width / merged.width));
    await replace(await inChapter(payload.output, 've', '.png'), writePng(image));
    return changedPages(before, image, area, around);
  }
  if (action === 'lower') { // a sketch only; a finished picture is never moved
    const image = readPng(await readFile(await inChapter(payload.input, 've', '.png')));
    const rows = Math.round(payload.points / (area.height + 2 * area.bleed) * image.height);
    if (!(rows > 0 && rows < image.height / 4)) throw new Error('Khoảng dịch hình nháp không hợp lệ.');
    const moved = lower(image, rows);
    await replace(await inChapter(payload.output, 've', '.png'), writePng(moved));
    return { columns: obstacles(moved, area, columns) };
  }
  if (action === 'small') { // for the heads of the spreads in the panel, without the bleed
    const { pages } = payload;
    if (!Array.isArray(pages) || !pages.length || pages.length > 8) throw new Error('Danh sách tranh cần xem không hợp lệ.');
    const failed = [];
    for (const [index, one] of pages.entries()) {
      const output = await inChapter(one?.output, 've', '.png');
      try {
        const image = readPng(await readFile(await inChapter(one.input, 've', '.png')));
        const edge = Math.round(area.bleed / (area.width + 2 * area.bleed) * image.width);
        await replace(output, writePng(cover(crop(image, edge, edge, image.width - 2 * edge, image.height - 2 * edge), 156, 108)));
      } catch { failed.push(index); } // one broken file must not keep the others from being shown
    }
    return { failed };
  }
  if (action === 'view') { // one picture large, or the four sketches on one sheet
    const { pages } = payload;
    if (!Array.isArray(pages) || ![1, 4].includes(pages.length)) throw new Error('Danh sách tranh cần xem không hợp lệ.');
    const views = [];
    for (const one of pages) {
      const [image, text] = await Promise.all([one?.file, one?.text].map(async path => readPng(await readFile(await inChapter(path, 've', '.png')))));
      views.push(pageView(image, text, area, pages.length === 1 ? 2400 : 1200));
    }
    await replace(await inChapter(payload.output, 've', '.png'), writePng(views.length === 1 ? views[0] : sheetOf(views)));
    return { ok: true };
  }
  if (action === 'join') { // two pages as the one picture of the spread; where they lie over each other one melts into the other
    const { parts } = payload;
    if (!Array.isArray(parts) || parts.length !== 2 || !parts.every(one => bounds(one?.box) && one.box.right - one.box.left > 20 && one.box.bottom - one.box.top > 20)) throw new Error('Vị trí của hai cảnh không hợp lệ.');
    const images = await Promise.all(parts.map(async one => readPng(await readFile(await inChapter(one.input, 've', '.png')))));
    const whole = area.width + 2 * area.bleed;
    // As large as the sharper of the two, so that neither loses detail.
    const width = Math.min(4000, Math.round(Math.max(...images.map((image, index) => {
      const { box } = parts[index];
      return Math.min(image.width / (box.right - box.left), image.height / (box.bottom - box.top)) * whole;
    }))));
    const scale = width / whole;
    const height = Math.round((area.height + 2 * area.bleed) * scale);
    const data = Buffer.alloc(width * height * 3);
    let end = 0; // of the left page
    images.forEach((image, index) => {
      const { box } = parts[index];
      const at = (value, most) => Math.max(0, Math.min(most, Math.round((value + area.bleed) * scale)));
      const [left, right, top, bottom] = [at(box.left, width), at(box.right, width), at(box.top, height), at(box.bottom, height)];
      const fitted = cover(image, right - left, bottom - top);
      const shared = index ? Math.max(0, end - left) : 0;
      for (let y = 0; y < fitted.height; y++) {
        const [row, from] = [3 * ((top + y) * width + left), 3 * y * fitted.width];
        for (let x = 0; x < shared; x++) {
          const t = (x + 0.5) / shared;
          const part = t * t * (3 - 2 * t);
          for (let c = 0; c < 3; c++) data[row + 3 * x + c] = Math.round(data[row + 3 * x + c] * (1 - part) + fitted.data[from + 3 * x + c] * part);
        }
        fitted.data.copy(data, row + 3 * shared, from + 3 * shared, from + 3 * fitted.width);
      }
      end = right;
    });
    await replace(await inChapter(payload.output, 've', '.png'), writePng({ width, height, data }));
    return { ok: true };
  }
  if (action === 'place') {
    const path = await inChapter(payload.psd, 'hinh', '.psd');
    const image = readPng(await readFile(await inChapter(payload.input, 've', '.png')));
    if (typeof payload.name !== 'string' || !payload.name.trim()) throw new Error('Thiếu tên layer.');
    const bytes = await readFile(path);
    const { width, height } = psdSize(bytes);
    if (payload.down !== undefined) { // a sketch, whole and only moved
      if (!(Number.isFinite(payload.down) && payload.down >= 0 && payload.down < area.height / 2)) throw new Error('Khoảng dịch hình nháp không hợp lệ.');
      const { image: seen, layers } = sketchLayers(image, width, height, Math.round(payload.down / (area.height + 2 * area.bleed) * height));
      await replace(path, addLayer(bytes, seen, sketchLayer, layers));
      return { ok: true };
    }
    await replace(path, addLayer(bytes, cover(image, width, height), payload.name.trim().slice(0, 100)));
    return { ok: true, enlarged: Math.round(100 * Math.max(width / image.width, height / image.height)) / 100 };
  }
  throw new Error('Việc xử lý tranh không hợp lệ.');
}
