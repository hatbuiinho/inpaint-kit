'use strict';

// Photoshop-only operations: color mode conversion for the panel, and the tools Codex calls
// through the Connector ("Codex · Photoshop"). Tool names and arguments match ps-agent.mjs.

const { action, app, constants, core, imaging } = require('photoshop');

const readTools = new Set(['get_document_info', 'list_layers']);

const toolLabels = {
  get_document_info: 'đọc thông tin ảnh', list_layers: 'đọc danh sách layer', select_layers: 'chọn layer',
  set_layer: 'đổi thuộc tính layer', duplicate_layer: 'nhân đôi layer', delete_layers: 'xóa layer',
  group_layers: 'gom group', move_layer: 'di chuyển layer', merge_layers: 'gộp layer', new_layer: 'tạo layer',
  add_layer_mask: 'thêm mask', select_all: 'chọn tất cả', deselect: 'bỏ chọn', invert_selection: 'đảo vùng chọn',
  select_rectangle: 'chọn hình chữ nhật', select_subject: 'Select Subject', modify_selection: 'sửa vùng chọn',
  add_adjustment_layer: 'thêm adjustment layer', apply_filter: 'áp filter', resize_image: 'đổi cỡ ảnh',
  resize_canvas: 'đổi cỡ canvas', crop: 'cắt ảnh', rotate_canvas: 'xoay canvas', flip_canvas: 'lật canvas',
  convert_to_rgb8: 'chuyển RGB 8 bit', flatten_image: 'gộp phẳng ảnh',
};

function toolLabel(name) {
  return toolLabels[name] ?? name;
}

// ---- Color mode ----

const modeNames = new Map([
  [constants.DocumentMode.BITMAP, 'Bitmap'], [constants.DocumentMode.GRAYSCALE, 'Grayscale'],
  [constants.DocumentMode.INDEXEDCOLOR, 'Indexed Color'], [constants.DocumentMode.RGB, 'RGB'],
  [constants.DocumentMode.CMYK, 'CMYK'], [constants.DocumentMode.LAB, 'Lab'],
  [constants.DocumentMode.MULTICHANNEL, 'Multichannel'], [constants.DocumentMode.DUOTONE, 'Duotone'],
]);
const depthNames = new Map([
  [constants.BitsPerChannelType.ONE, 1], [constants.BitsPerChannelType.EIGHT, 8],
  [constants.BitsPerChannelType.SIXTEEN, 16], [constants.BitsPerChannelType.THIRTYTWO, 32],
]);

function modeName(doc) {
  return modeNames.get(doc.mode) ?? String(doc.mode);
}

function bitDepth(doc) {
  return depthNames.get(doc.bitsPerChannel) ?? Number(doc.bitsPerChannel) ?? 0;
}

function describeMode(doc) {
  return modeName(doc) + ' ' + bitDepth(doc) + ' bit';
}

function isRgb8(doc) {
  return doc.mode === constants.DocumentMode.RGB && doc.bitsPerChannel === constants.BitsPerChannelType.EIGHT;
}

// What converting will do beyond the mode change, for the confirmation text.
function conversionNotes(doc) {
  const notes = [];
  if (doc.mode === constants.DocumentMode.CMYK) notes.push('Màu CMYK đổi sang RGB, có thể khác nhẹ khi in.');
  if (doc.mode === constants.DocumentMode.BITMAP) notes.push('Ảnh Bitmap chuyển qua Grayscale trước.');
  if (doc.mode === constants.DocumentMode.MULTICHANNEL) notes.push('Chỉ chuyển được khi ảnh có đúng 3 kênh.');
  if (doc.bitsPerChannel === constants.BitsPerChannelType.THIRTYTWO) notes.push('Ảnh 32 bit sẽ được gộp layer khi hạ xuống 8 bit.');
  if (doc.bitsPerChannel === constants.BitsPerChannelType.SIXTEEN) notes.push('Hạ 16 bit xuống 8 bit làm mất bớt dải màu.');
  return notes;
}

// Image > Mode > RGB Color and 8 Bits/Channel, as one History step. Must run inside executeAsModal.
async function convertToRgb8(doc, context) {
  if (isRgb8(doc)) return false;
  if (doc.mode === constants.DocumentMode.MULTICHANNEL && Array.from(doc.channels).length !== 3) {
    throw new Error('Ảnh Multichannel phải có đúng 3 kênh mới chuyển sang RGB được.');
  }
  const history = await context.hostControl.suspendHistory({ documentID: doc.id, name: 'Chuyển sang RGB 8 bit' });
  let commit = false;
  try {
    if (doc.mode === constants.DocumentMode.BITMAP) await doc.changeMode(constants.ChangeMode.GRAYSCALE);
    if (doc.mode !== constants.DocumentMode.RGB) await doc.changeMode(constants.ChangeMode.RGB);
    if (doc.bitsPerChannel !== constants.BitsPerChannelType.EIGHT) doc.bitsPerChannel = constants.BitsPerChannelType.EIGHT;
    commit = true;
  } finally {
    await context.hostControl.resumeHistory(history, commit);
  }
  if (!isRgb8(doc)) throw new Error('Photoshop không chuyển được ảnh sang RGB 8 bit (đang là ' + describeMode(doc) + ').');
  return true;
}

// ---- CMYK for print ----
// Edit > Convert to Profile with a press profile. Colors inside the press gamut keep their look;
// colors outside it cannot be printed and move to the nearest printable color. A preview on a
// small flattened copy measures how much of the image will visibly change before converting.

const cmykProfiles = [
  { name: 'Japan Color 2001 Coated', hint: 'Giấy couche, in offset phổ biến ở Việt Nam' },
  { name: 'Japan Color 2001 Uncoated', hint: 'Giấy không tráng phủ (Ford, giấy in sách)' },
  { name: 'Coated FOGRA39 (ISO 12647-2:2004)', hint: 'Chuẩn châu Âu, giấy couche' },
  { name: 'Coated GRACoL 2006 (ISO 12647-2:2004)', hint: 'Chuẩn Mỹ, in tờ rời chất lượng cao' },
  { name: 'U.S. Web Coated (SWOP) v2', hint: 'Mặc định của Photoshop bản Mỹ' },
];

const intents = {
  relative: { value: () => constants.Intent.RELATIVECOLORIMETRIC, name: 'Relative Colorimetric',
    hint: 'Màu in được giữ chính xác; chỉ màu ngoài dải in bị kéo về màu gần nhất.' },
  perceptual: { value: () => constants.Intent.PERCEPTUAL, name: 'Perceptual',
    hint: 'Co cả dải màu để chuyển sắc mượt; mọi màu lệch nhẹ. Hợp ảnh nhiều màu rực.' },
};

const cmykBlocked = new Set([constants.DocumentMode.BITMAP, constants.DocumentMode.INDEXEDCOLOR,
  constants.DocumentMode.MULTICHANNEL, constants.DocumentMode.DUOTONE]);

function isCmyk(doc) {
  return doc.mode === constants.DocumentMode.CMYK;
}

function cmykBlocker(doc) {
  if (isCmyk(doc)) return 'Ảnh đã là CMYK.';
  if (cmykBlocked.has(doc.mode)) return 'Ảnh ' + modeName(doc) + ' phải chuyển sang RGB trước.';
  if (doc.bitsPerChannel === constants.BitsPerChannelType.THIRTYTWO) return 'Ảnh 32 bit phải hạ xuống 8 hoặc 16 bit trước.';
  return '';
}

function intentOf(key) {
  return (intents[key] ?? intents.relative).value();
}

async function convertProfileOf(doc, profileName, intentKey, blackPoint) {
  await doc.convertProfile(profileName, intentOf(intentKey), blackPoint, true);
}

// sRGB (8 bit) to CIE Lab D65, for color differences the eye sees.
const linear = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function labOf(r, g, b) {
  const R = linear[r], G = linear[g], B = linear[b];
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const visibleShift = 6;
const strongShift = 15;

async function readRgb(doc) {
  const { imageData } = await imaging.getPixels({
    documentID: doc.id, colorSpace: 'RGB', colorProfile: 'sRGB IEC61966-2.1', componentSize: 8,
  });
  try {
    return { data: new Uint8Array(await imageData.getData({ chunky: true })), width: imageData.width,
      height: imageData.height, components: imageData.components };
  } finally {
    imageData.dispose();
  }
}

// Converts a flattened, downsized copy to the press profile and back, and compares the colors.
// Must run inside executeAsModal; leaves the original document untouched and active.
async function previewCmyk(doc, options, maxSide = 1200) {
  const blocker = cmykBlocker(doc);
  if (blocker) throw new Error(blocker);
  const sourceProfile = doc.colorProfileName;
  const copy = await doc.duplicate('TTPQ CMYK preview', true);
  try {
    await copy.flatten();
    if (copy.bitsPerChannel !== constants.BitsPerChannelType.EIGHT) copy.bitsPerChannel = constants.BitsPerChannelType.EIGHT;
    const scale = Math.min(1, maxSide / Math.max(copy.width, copy.height));
    if (scale < 1) await copy.resizeImage(Math.max(1, Math.round(copy.width * scale)), Math.max(1, Math.round(copy.height * scale)));
    const before = await readRgb(copy);
    await convertProfileOf(copy, options.profile, options.intent, options.blackPoint);
    try {
      await copy.convertProfile(sourceProfile || 'sRGB IEC61966-2.1', constants.Intent.RELATIVECOLORIMETRIC, true, false);
    } catch {
      await copy.convertProfile('sRGB IEC61966-2.1', constants.Intent.RELATIVECOLORIMETRIC, true, false);
    }
    const after = await readRgb(copy);
    return compareColors(before, after);
  } finally {
    await copy.closeWithoutSaving();
    app.activeDocument = doc;
  }
}

function compareColors(before, after) {
  const { width, height } = before;
  const count = width * height;
  const shift = new Uint8Array(count);
  let visible = 0, strong = 0, max = 0, sum = 0;
  for (let i = 0; i < count; i++) {
    const a = i * before.components, b = i * after.components;
    const p = labOf(before.data[a], before.data[a + 1], before.data[a + 2]);
    const q = labOf(after.data[b], after.data[b + 1], after.data[b + 2]);
    const delta = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    sum += delta;
    if (delta > max) max = delta;
    if (delta >= visibleShift) visible++;
    if (delta >= strongShift) strong++;
    shift[i] = Math.min(255, Math.round(delta * 8));
  }
  return { width, height, shift, visible: visible / count, strong: strong / count, max, mean: sum / count };
}

function describePreview(preview) {
  const percent = value => (value * 100 < 0.1 && value > 0 ? '< 0,1' : (value * 100).toFixed(1).replace('.', ',')) + '%';
  if (preview.visible === 0) return 'Mọi màu đều nằm trong dải in: ảnh gần như không đổi (lệch tối đa ΔE ' + preview.max.toFixed(1).replace('.', ',') + ').';
  return percent(preview.visible) + ' diện tích ảnh đổi màu thấy được (ΔE ≥ ' + visibleShift + '), trong đó ' +
    percent(preview.strong) + ' đổi rõ (ΔE ≥ ' + strongShift + '). Lệch lớn nhất ΔE ' + preview.max.toFixed(0) +
    '. Thường là các màu rực: xanh lá, xanh dương, cam, hồng neon.';
}

// Selects the areas whose color shifts visibly, scaled up from the preview grid.
async function selectShifted(doc, preview) {
  const { width, height, shift } = preview;
  const threshold = visibleShift * 8;
  // Grow each changed cell by one so scattered pixels become selectable areas.
  const grid = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (shift[y * width + x] < threshold) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height) grid[ny * width + nx] = 255;
        }
      }
    }
  }
  const fullWidth = Math.round(doc.width), fullHeight = Math.round(doc.height);
  if (fullWidth * fullHeight > 150e6) throw new Error('Ảnh quá lớn để tạo vùng chọn (trên 150 megapixel).');
  const mask = new Uint8Array(fullWidth * fullHeight);
  const columns = new Uint32Array(fullWidth).map((_, x) => Math.min(width - 1, Math.floor(x * width / fullWidth)));
  for (let y = 0; y < fullHeight; y++) {
    const row = Math.min(height - 1, Math.floor(y * height / fullHeight)) * width;
    const offset = y * fullWidth;
    for (let x = 0; x < fullWidth; x++) mask[offset + x] = grid[row + columns[x]];
  }
  const imageData = await imaging.createImageDataFromBuffer(mask, {
    width: fullWidth, height: fullHeight, components: 1, chunky: true, colorSpace: 'Grayscale', colorProfile: 'Gray Gamma 2.2',
  });
  try {
    await imaging.putSelection({ documentID: doc.id, imageData });
  } finally {
    imageData.dispose();
  }
}

// The conversion itself, as one History step (plus an optional RGB copy left open beside it).
// Must run inside executeAsModal.
async function convertToCmyk(doc, options, context) {
  const blocker = cmykBlocker(doc);
  if (blocker) throw new Error(blocker);
  let backup = null;
  if (options.keepCopy) {
    backup = await doc.duplicate(doc.title.replace(/\.[^.]+$/, '') + ' (RGB gốc)');
    app.activeDocument = doc;
  }
  const history = await context.hostControl.suspendHistory({ documentID: doc.id, name: 'Chuyển sang CMYK (' + options.profile + ')' });
  let commit = false;
  try {
    await convertProfileOf(doc, options.profile, options.intent, options.blackPoint);
    commit = true;
  } finally {
    await context.hostControl.resumeHistory(history, commit);
  }
  if (!isCmyk(doc)) throw new Error('Photoshop không chuyển được sang CMYK. Profile "' + options.profile + '" có được cài trên máy không?');
  return { backup: backup?.title ?? null };
}

// ---- Helpers for tools ----

function activeDocument() {
  if (!app.documents.length) throw new Error('No document is open in Photoshop.');
  return app.activeDocument;
}

function allLayers(container, out = []) {
  for (const layer of Array.from(container.layers ?? [])) {
    out.push(layer);
    if (layer.layers) allLayers(layer, out);
  }
  return out;
}

function findLayer(doc, id) {
  const layer = allLayers(doc).find(item => item.id === id);
  if (!layer) throw new Error('No layer with id ' + id + '. Call list_layers for current ids.');
  return layer;
}

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function boundsOf(value) {
  if (!value) return null;
  return { left: round(value.left), top: round(value.top), right: round(value.right), bottom: round(value.bottom) };
}

function number(value, name, min, max) {
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(name + ' must be a number.');
  if (result < min || result > max) throw new Error(name + ' must be between ' + min + ' and ' + max + '.');
  return result;
}

function rectangle(args, doc) {
  const box = {
    left: number(args.left, 'left', -1e6, 1e6), top: number(args.top, 'top', -1e6, 1e6),
    right: number(args.right, 'right', -1e6, 1e6), bottom: number(args.bottom, 'bottom', -1e6, 1e6),
  };
  if (box.right <= box.left || box.bottom <= box.top) throw new Error('right/bottom must be greater than left/top.');
  if (doc && (box.right <= 0 || box.bottom <= 0 || box.left >= doc.width || box.top >= doc.height)) {
    throw new Error('The rectangle is outside the canvas (' + doc.width + '×' + doc.height + ' px).');
  }
  return box;
}

async function play(descriptors) {
  const results = await action.batchPlay(descriptors.map(item => ({ ...item, _options: { dialogOptions: 'dontDisplay' } })), {});
  const failed = results.find(result => result?._obj === 'error');
  if (failed) throw new Error(failed.message || 'Photoshop refused the command.');
  return results;
}

async function selectLayers(ids) {
  await play(ids.map((id, index) => ({
    _obj: 'select', _target: [{ _ref: 'layer', _id: id }], makeVisible: false,
    ...(index ? { selectionModifier: { _enum: 'selectionModifierType', _value: 'addToSelection' } } : {}),
  })));
}

function layerSummary(layer, depth = 0) {
  const item = {
    id: layer.id, name: layer.name, kind: String(layer.kind), visible: layer.visible,
    opacity: round(layer.opacity), blendMode: String(layer.blendMode), bounds: boundsOf(layer.bounds),
  };
  try { item.fillOpacity = round(layer.fillOpacity); } catch { /* not for every kind */ }
  try { item.locked = Boolean(layer.allLocked); } catch { /* background */ }
  if (layer.isBackgroundLayer) item.background = true;
  if (layer.isClippingMask) item.clipped = true;
  if (layer.layers && depth < 8) item.children = Array.from(layer.layers).map(child => layerSummary(child, depth + 1));
  return item;
}

function hexColor(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? '').trim());
  if (!match) throw new Error('Color must be a hex value like #ff8800.');
  const number = parseInt(match[1], 16);
  return { _obj: 'RGBColor', red: number >> 16, grain: (number >> 8) & 255, blue: number & 255 };
}

const blendModes = ['normal', 'multiply', 'screen', 'overlay', 'softLight', 'hardLight', 'colorDodge', 'colorBurn',
  'darken', 'lighten', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];

function blendMode(name) {
  if (!blendModes.includes(name)) throw new Error('Unknown blendMode ' + name + '. Use one of: ' + blendModes.join(', ') + '.');
  const value = constants.BlendMode[name.toUpperCase()];
  if (!value) throw new Error('This Photoshop has no blend mode ' + name + '.');
  return value;
}

const custom = { _enum: 'presetKindType', _value: 'presetKindCustom' };
const composite = { _ref: 'channel', _enum: 'channel', _value: 'composite' };

function adjustmentType(kind, settings = {}) {
  const value = (key, fallback, min, max) => settings[key] == null ? fallback : number(settings[key], key, min, max);
  switch (kind) {
    case 'brightnessContrast':
      return { _obj: 'brightnessEvent', brightness: value('brightness', 0, -150, 150), center: value('contrast', 0, -50, 100), useLegacy: false };
    case 'hueSaturation':
      return {
        _obj: 'hueSaturation', presetKind: custom, colorize: false,
        adjustment: [{ _obj: 'hueSatAdjustmentV2', hue: value('hue', 0, -180, 180), saturation: value('saturation', 0, -100, 100), lightness: value('lightness', 0, -100, 100) }],
      };
    case 'vibrance':
      return { _obj: 'vibrance', vibrance: value('vibrance', 0, -100, 100), saturation: value('saturation', 0, -100, 100) };
    case 'exposure':
      return { _obj: 'exposure', presetKind: custom, exposure: value('exposure', 0, -20, 20), offset: value('offset', 0, -0.5, 0.5), gammaCorrection: value('gamma', 1, 0.01, 9.99) };
    case 'levels': {
      const black = value('inputBlack', 0, 0, 253);
      const white = value('inputWhite', 255, black + 2, 255);
      return {
        _obj: 'levels', presetKind: custom,
        adjustment: [{ _obj: 'levelsAdjustment', channel: composite, input: [black, white], gamma: value('gamma', 1, 0.1, 9.99), output: [value('outputBlack', 0, 0, 255), value('outputWhite', 255, 0, 255)] }],
      };
    }
    case 'curves': {
      const points = Array.isArray(settings.points) ? settings.points : [];
      if (points.length < 2 || points.length > 14) throw new Error('curves needs 2 to 14 points [[input, output], ...].');
      const curve = points.map(point => ({ _obj: 'paint', horizontal: number(point?.[0], 'input', 0, 255), vertical: number(point?.[1], 'output', 0, 255) }))
        .sort((a, b) => a.horizontal - b.horizontal);
      return { _obj: 'curves', presetKind: custom, adjustment: [{ _obj: 'curvesAdjustment', channel: composite, curve }] };
    }
    default:
      throw new Error('Unknown adjustment kind ' + kind + '.');
  }
}

const anchors = ['topLeft', 'topCenter', 'topRight', 'middleLeft', 'middleCenter', 'middleRight', 'bottomLeft', 'bottomCenter', 'bottomRight'];

// ---- Tools ----

const tools = {
  async get_document_info() {
    const doc = activeDocument();
    let selection = null;
    try { selection = boundsOf(doc.selection.bounds); } catch { /* none */ }
    return {
      name: doc.title, width: doc.width, height: doc.height, resolution: round(doc.resolution),
      mode: modeName(doc), bitsPerChannel: bitDepth(doc), selection,
      activeLayers: Array.from(doc.activeLayers).map(layer => ({ id: layer.id, name: layer.name })),
      layerCount: allLayers(doc).length, openDocuments: app.documents.length,
    };
  },
  async list_layers() {
    const doc = activeDocument();
    const layers = Array.from(doc.layers).map(layer => layerSummary(layer));
    return allLayers(doc).length > 400 ? { note: 'Large document: showing all layers may be slow.', layers } : layers;
  },
  async select_layers(args, doc) {
    const ids = (args.layerIds ?? []).map(id => findLayer(doc, id).id);
    if (!ids.length) throw new Error('layerIds is empty.');
    await selectLayers(ids);
    return { activeLayers: ids };
  },
  async set_layer(args, doc) {
    const layer = findLayer(doc, args.layerId);
    if (args.name != null) layer.name = String(args.name).slice(0, 255);
    if (args.visible != null) layer.visible = Boolean(args.visible);
    if (args.opacity != null) layer.opacity = number(args.opacity, 'opacity', 0, 100);
    if (args.fillOpacity != null) layer.fillOpacity = number(args.fillOpacity, 'fillOpacity', 0, 100);
    if (args.blendMode != null) layer.blendMode = blendMode(args.blendMode);
    if (args.locked != null) layer.allLocked = Boolean(args.locked);
    return layerSummary(layer, 8);
  },
  async duplicate_layer(args, doc) {
    const copy = await findLayer(doc, args.layerId).duplicate();
    if (args.name) copy.name = String(args.name).slice(0, 255);
    return { layerId: copy.id, name: copy.name };
  },
  async delete_layers(args, doc) {
    const layers = (args.layerIds ?? []).map(id => findLayer(doc, id));
    for (const layer of layers) layer.delete();
    return { deleted: layers.length };
  },
  async group_layers(args, doc) {
    const layers = (args.layerIds ?? []).map(id => findLayer(doc, id));
    if (!layers.length) throw new Error('layerIds is empty.');
    const group = await doc.createLayerGroup({ name: args.name ? String(args.name).slice(0, 255) : 'Group', fromLayers: layers });
    return { layerId: group.id, name: group.name };
  },
  async move_layer(args, doc) {
    const layer = findLayer(doc, args.layerId);
    const target = findLayer(doc, args.targetLayerId);
    const placement = { above: constants.ElementPlacement.PLACEBEFORE, below: constants.ElementPlacement.PLACEAFTER, inside: constants.ElementPlacement.PLACEINSIDE }[args.placement];
    if (!placement) throw new Error('placement must be above, below or inside.');
    if (args.placement === 'inside' && !target.layers) throw new Error('inside needs a group as target.');
    layer.move(target, placement);
    return { ok: true };
  },
  async merge_layers(args, doc) {
    const ids = (args.layerIds ?? []).map(id => findLayer(doc, id).id);
    if (ids.length < 2) throw new Error('merge_layers needs at least two layers.');
    await selectLayers(ids);
    await play([{ _obj: 'mergeLayersNew' }]);
    const [merged] = Array.from(doc.activeLayers);
    return { layerId: merged?.id, name: merged?.name };
  },
  async new_layer(args, doc) {
    const top = doc.layers[0];
    const layer = await doc.createLayer({ name: args.name ? String(args.name).slice(0, 255) : 'Layer' });
    if (top && doc.layers[0].id !== layer.id) layer.move(top, constants.ElementPlacement.PLACEBEFORE);
    if (args.fillColor) {
      await selectLayers([layer.id]);
      await play([{
        _obj: 'fill', using: { _enum: 'fillContents', _value: 'color' }, color: hexColor(args.fillColor),
        opacity: { _unit: 'percentUnit', _value: 100 }, mode: { _enum: 'blendMode', _value: 'normal' },
      }]);
    }
    return { layerId: layer.id, name: layer.name };
  },
  async add_layer_mask(args, doc) {
    const layer = findLayer(doc, args.layerId);
    const using = { selection: 'revealSelection', revealAll: 'revealAll', hideAll: 'hideAll' }[args.mode];
    if (!using) throw new Error('mode must be selection, revealAll or hideAll.');
    if (args.mode === 'selection') {
      let bounds = null;
      try { bounds = doc.selection.bounds; } catch { /* none */ }
      if (!bounds) throw new Error('There is no selection to build the mask from.');
    }
    await selectLayers([layer.id]);
    await play([{ _obj: 'make', new: { _class: 'channel' }, at: { _ref: 'channel', _enum: 'channel', _value: 'mask' }, using: { _enum: 'userMaskEnabled', _value: using } }]);
    return { ok: true };
  },
  async select_all(args, doc) { await doc.selection.selectAll(); return { selection: boundsOf(doc.selection.bounds) }; },
  async deselect(args, doc) { await doc.selection.deselect(); return { ok: true }; },
  async invert_selection(args, doc) { await doc.selection.inverse(); return { selection: boundsOf(doc.selection.bounds) }; },
  async select_rectangle(args, doc) {
    const box = rectangle(args, doc);
    await doc.selection.selectRectangle(box, constants.SelectionType.REPLACE, args.feather ? number(args.feather, 'feather', 0, 1000) : 0);
    return { selection: boundsOf(doc.selection.bounds) };
  },
  async select_subject(args, doc) {
    await play([{ _obj: 'autoCutout', sampleAllLayers: false }]);
    let bounds = null;
    try { bounds = boundsOf(doc.selection.bounds); } catch { /* none */ }
    if (!bounds) throw new Error('Select Subject found nothing.');
    return { selection: bounds };
  },
  async modify_selection(args, doc) {
    let current = null;
    try { current = doc.selection.bounds; } catch { /* none */ }
    if (!current) throw new Error('There is no selection to modify.');
    const pixels = number(args.pixels, 'pixels', 0, 500);
    const method = { expand: 'expand', contract: 'contract', feather: 'feather', smooth: 'smooth' }[args.action];
    if (!method) throw new Error('action must be expand, contract, feather or smooth.');
    await doc.selection[method](pixels);
    return { selection: boundsOf(doc.selection.bounds) };
  },
  async add_adjustment_layer(args, doc) {
    const type = adjustmentType(args.kind, args.settings ?? {});
    const clip = args.clipToLayerId != null ? findLayer(doc, args.clipToLayerId) : null;
    const anchor = clip ?? doc.layers[0];
    if (anchor) await selectLayers([anchor.id]);
    await play([{
      _obj: 'make', _target: [{ _ref: 'adjustmentLayer' }],
      using: { _obj: 'adjustmentLayer', ...(args.name ? { name: String(args.name).slice(0, 255) } : {}), ...(clip ? { group: true } : {}), type },
    }]);
    const [created] = Array.from(doc.activeLayers);
    return { layerId: created?.id, name: created?.name };
  },
  async apply_filter(args, doc) {
    const layer = findLayer(doc, args.layerId);
    if (layer.kind !== constants.LayerKind.PIXEL) throw new Error('Filters need a pixel layer; rasterize or pick another layer.');
    const settings = args.settings ?? {};
    const value = (key, fallback, min, max) => settings[key] == null ? fallback : number(settings[key], key, min, max);
    switch (args.filter) {
      case 'gaussianBlur': await layer.applyGaussianBlur(value('radius', 2, 0.1, 1000)); break;
      case 'unsharpMask': await layer.applyUnSharpMask(value('amount', 80, 1, 500), value('radius', 1, 0.1, 1000), value('threshold', 0, 0, 255)); break;
      case 'highPass': await layer.applyHighPass(value('radius', 3, 0.1, 1000)); break;
      case 'addNoise': await layer.applyAddNoise(value('amount', 3, 0.1, 400), constants.NoiseDistribution.GAUSSIAN, Boolean(settings.monochromatic)); break;
      default: throw new Error('Unknown filter ' + args.filter + '.');
    }
    return { ok: true };
  },
  async resize_image(args, doc) {
    let width = args.width != null ? number(args.width, 'width', 1, 300000) : null;
    let height = args.height != null ? number(args.height, 'height', 1, 300000) : null;
    if (args.percent != null) {
      const percent = number(args.percent, 'percent', 1, 1000) / 100;
      width = doc.width * percent;
      height = doc.height * percent;
    }
    if (width == null && height == null) throw new Error('Give width, height or percent.');
    if (width == null) width = doc.width * height / doc.height;
    if (height == null) height = doc.height * width / doc.width;
    await doc.resizeImage(Math.round(width), Math.round(height));
    return { width: doc.width, height: doc.height };
  },
  async resize_canvas(args, doc) {
    const anchor = args.anchor ?? 'middleCenter';
    if (!anchors.includes(anchor)) throw new Error('anchor must be one of ' + anchors.join(', ') + '.');
    await doc.resizeCanvas(Math.round(number(args.width, 'width', 1, 300000)), Math.round(number(args.height, 'height', 1, 300000)),
      constants.AnchorPosition[anchor.toUpperCase()]);
    return { width: doc.width, height: doc.height };
  },
  async crop(args, doc) {
    const box = rectangle(args, doc);
    await doc.crop(box);
    return { width: doc.width, height: doc.height };
  },
  async rotate_canvas(args, doc) {
    await doc.rotate(number(args.angle, 'angle', -360, 360));
    return { width: doc.width, height: doc.height };
  },
  async flip_canvas(args) {
    const axis = { horizontal: 'horizontal', vertical: 'vertical' }[args.direction];
    if (!axis) throw new Error('direction must be horizontal or vertical.');
    await play([{ _obj: 'flip', _target: [{ _ref: 'document', _enum: 'ordinal', _value: 'targetEnum' }], axis: { _enum: 'orientation', _value: axis } }]);
    return { ok: true };
  },
  async convert_to_rgb8(args, doc, context) {
    const changed = await convertToRgb8(doc, context);
    return { changed, mode: describeMode(doc) };
  },
  async flatten_image(args, doc) {
    await doc.flatten();
    return { ok: true };
  },
};

// Run one tool. Changes are recorded as one History step named after the tool; the first
// change remembers the History state so the whole Codex run can be undone at once.
async function runTool(name, args, run) {
  const tool = tools[name];
  if (!tool) throw new Error('Unknown tool ' + name);
  return core.executeAsModal(async context => {
    if (readTools.has(name)) return tool(args ?? {});
    const doc = activeDocument();
    if (!run.undo) run.undo = { documentId: doc.id, stateId: doc.activeHistoryState?.id ?? null };
    if (name === 'convert_to_rgb8') {
      const result = await tool(args ?? {}, doc, context);
      if (result.changed) run.changed = true;
      return result;
    }
    const history = await context.hostControl.suspendHistory({ documentID: doc.id, name: 'Codex: ' + toolLabel(name) });
    let commit = false;
    try {
      const result = await tool(args ?? {}, doc, context);
      commit = true;
      run.changed = true;
      return result;
    } finally {
      await context.hostControl.resumeHistory(history, commit);
    }
  }, { commandName: 'Codex: ' + toolLabel(name) });
}

// Go back to the History state from before the Codex run.
async function undoRun(run) {
  return core.executeAsModal(async () => {
    const doc = Array.from(app.documents).find(item => item.id === run.undo?.documentId);
    if (!doc) throw new Error('Tài liệu đã đóng.');
    const state = Array.from(doc.historyStates).find(item => item.id === run.undo.stateId);
    if (!state) throw new Error('Không còn bước History trước khi Codex chạy (có thể đã vượt giới hạn History).');
    doc.activeHistoryState = state;
    return 'Đã hoàn tác các thay đổi của Codex.';
  }, { commandName: 'Hoàn tác Codex' });
}

module.exports = {
  cmykBlocker, cmykProfiles, convertToCmyk, describePreview, intents, isCmyk, previewCmyk, selectShifted,
  convertToRgb8, conversionNotes, describeMode, isRgb8, readTools, runTool, toolLabel, undoRun,
};
