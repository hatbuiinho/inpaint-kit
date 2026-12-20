// Are the pictures of a chapter sharp enough to print? No InDesign here.
// The dpi InDesign reports is not enough: our PSDs are made at full size, so a small picture enlarged
// inside one still reports 300. detailOf() therefore looks at the pixels themselves.

const size = 256; // pixels per sample, a power of two
const maxBytes = 500e6;

function header(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 40 || view.getUint32(0) !== 0x38425053 || view.getUint16(4) !== 1) return null; // "8BPS", not PSB
  const info = { view, channels: view.getUint16(12), height: view.getUint32(14), width: view.getUint32(18), depth: view.getUint16(22), mode: view.getUint16(24) };
  let at = 26;
  at += 4 + view.getUint32(at);
  info.resources = view.getUint32(at);
  at += 4 + info.resources;
  info.layers = view.getUint32(at);
  info.image = at + 4 + info.layers;
  return info;
}

// As written by psd.js: one resource and no layers. Photoshop always writes many resources.
function isPlaceholder(bytes) {
  const info = header(bytes);
  return Boolean(info && info.resources === 28 && !info.layers);
}

// Never saved by Photoshop: everything in it was put there by the panel.
const isUntouched = bytes => { const info = header(bytes); return Boolean(info && info.resources === 28); };

// A rough sketch put into the page to look at the chapter, with nothing above it. The same name as in picture.mjs.
const sketchLayer = 'Phác thô, chưa in';
function isSketch(bytes) {
  const info = header(bytes);
  if (!info || !info.layers) return false;
  const { view } = info;
  const start = info.image - info.layers;
  if (!view.getUint32(start)) return false;
  const count = Math.abs(view.getInt16(start + 4));
  let at = start + 6;
  let top = at;
  for (let i = 0; i < count; i++) {
    top = at;
    at += 18 + 6 * view.getUint16(at + 16) + 12;
    at += 4 + view.getUint32(at);
  }
  let name = '';
  for (let i = top; i < at - 12; i++) {
    if (view.getUint32(i) !== 0x3842494d || view.getUint32(i + 4) !== 0x6c756e69) continue; // "8BIM" "luni"
    const length = view.getUint32(i + 12);
    name = '';
    for (let k = 0; k < length && i + 18 + 2 * k <= at; k++) name += String.fromCharCode(view.getUint16(i + 16 + 2 * k));
  }
  return name.replace(/\0+$/, '') === sketchLayer;
}

// About 150 rows of one channel of the merged picture; null when the file is of another kind.
function sampleRows(bytes) {
  const info = header(bytes);
  if (!info || info.depth !== 8 || ![1, 3, 4].includes(info.mode)) return null; // gray, RGB, CMYK
  const { view, width, height, image } = info;
  const channel = info.mode === 1 ? 0 : 1; // green or magenta carries most of the drawing
  const packed = view.getUint16(image);
  if (packed > 1) return null;
  const rows = [];
  const step = Math.max(1, Math.floor(height / 150));
  if (!packed) {
    for (let y = 4; y < height - 4; y += step) {
      const from = image + 2 + (channel * height + y) * width;
      rows.push(bytes.subarray(from, from + width));
    }
    return rows;
  }
  let at = image + 2 + 2 * height * info.channels;
  for (let i = 0; i < channel * height; i++) at += view.getUint16(image + 2 + 2 * i);
  for (let y = 0; y < height - 4; y++) {
    const length = view.getUint16(image + 2 + 2 * (channel * height + y));
    if (y >= 4 && (y - 4) % step === 0) {
      const row = new Uint8Array(width);
      for (let from = at, x = 0; from < at + length && x < width;) {
        const code = bytes[from++];
        if (code < 128) { for (let i = 0; i <= code && x < width; i++) row[x++] = bytes[from++]; }
        else if (code > 128) { row.fill(bytes[from++], x, x + 257 - code); x += 257 - code; }
      }
      rows.push(row);
    }
    at += length;
  }
  return rows;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let span = 2; span <= n; span *= 2) {
    for (let k = 0; k < span / 2; k++) {
      const c = Math.cos(-2 * Math.PI * k / span);
      const s = Math.sin(-2 * Math.PI * k / span);
      for (let a = k; a < n; a += span) {
        const b = a + span / 2;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  }
}

const middle = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

// How much of the resolution is really used: 1 for a picture never enlarged, about 0.5 for one
// enlarged twice. Enlarging leaves the finest frequencies empty, so the spectrum falls off early.
// The limits (16 dB, 0.4) come from pictures of volume 53 enlarged 1.25, 1.6 and 2.2 times; the
// result is good to about 15%. null: too little drawing to tell.
function detailOf(rows) {
  const samples = [];
  for (const row of rows || []) {
    for (let x = 0; x + size <= row.length; x += size) {
      const re = new Float64Array(size);
      const im = new Float64Array(size);
      let mean = 0;
      for (let i = 0; i < size; i++) mean += row[x + i] / size;
      for (let i = 0; i < size; i++) re[i] = (row[x + i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1)));
      fft(re, im);
      const power = new Float64Array(size / 2);
      for (let i = 0; i < size / 2; i++) power[i] = re[i] * re[i] + im[i] * im[i];
      samples.push({ power, strength: power.subarray(8, 40).reduce((sum, value) => sum + value, 0) });
    }
  }
  if (samples.length < 20) return null;
  samples.sort((a, b) => b.strength - a.strength); // sky and mist say nothing
  const drawn = samples.slice(0, Math.ceil(samples.length * 0.4));
  const level = [];
  for (let i = 0; i < size / 2; i++) level.push(10 * Math.log10(middle(drawn.map(sample => sample.power[i])) + 1e-3));
  const around = i => level.slice(i - 3, i + 4).reduce((sum, value) => sum + value, 0) / 7;
  const start = around(Math.round(0.1 * size));
  if (start < 25) return null;
  for (let i = Math.round(0.1 * size); i < size / 2 - 4; i++) {
    if (around(i) < start - 16) return Math.min(1, i / size / 0.4);
  }
  return 1;
}

// picture: { status, ppi, widthPt, placeholder, detail }. Below "soft" the print visibly lacks detail;
// between the two the estimate is not exact enough to bother anybody.
function judge({ status, ppi, widthPt, placeholder, sketch = false, detail }, { dpi, soft }) {
  const need = Math.round(widthPt / 72 * dpi);
  if (status === 'LINK_MISSING') return { kind: 'missing', tag: 'MẤT', text: 'Không tìm thấy file tranh.' };
  if (placeholder) return { kind: 'empty', tag: 'TẠM', text: 'Vẫn là hình tạm, chưa có tranh.' };
  if (sketch) return { kind: 'empty', tag: 'PHÁC', text: 'Mới là phác thô để xem tổng thể, chưa có bản đẹp.' };
  if (status === 'LINK_OUT_OF_DATE') return { kind: 'stale', tag: 'CŨ', text: 'File tranh đã đổi. Hãy Update trong panel Links rồi kiểm lại.' };
  if (!(ppi > 0)) return { kind: 'unknown', tag: '?', text: 'Không đọc được độ phân giải.' };
  const real = Math.round(ppi * (detail || 1));
  if (Math.round(ppi) < dpi) {
    return { kind: 'low', tag: String(Math.min(real, Math.round(ppi))), text: `Chỉ ${Math.round(ppi)} dpi: rộng ${Math.round(widthPt / 72 * ppi)} px, cần ${need} px.` };
  }
  if (real < soft) {
    return { kind: 'soft', tag: '~' + real, text: `File đủ ${Math.round(ppi)} dpi nhưng nét chỉ cỡ ${real} dpi, có thể do phóng to. Nên có tranh gốc rộng từ ${Math.round(widthPt / 72 * soft)} px, tốt nhất ${need} px.` };
  }
  return { kind: 'good', measured: detail !== null && detail !== undefined };
}

module.exports = { isPlaceholder, isUntouched, isSketch, sketchLayer, sampleRows, detailOf, judge, maxBytes };
