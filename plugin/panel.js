const { action, app, constants, core, imaging } = require('photoshop');
const { localFileSystem, formats } = require('uxp').storage;
const { shell } = require('uxp');
const savedSettings = require('./settings-file.js');
const stylePresets = require('./presets.js');
const { morphMask, softenEdges, chamferDistances, NONZERO } = require('./edge-blend.js');
const colorMatch = require('./color-match.js');
const psTools = require('./ps-tools.js');
const cropFrame = require('./crop-frame.js');
const upscale = require('./upscale.js');
const fixRequest = require('./fix-request.js');
const byId = id => document.getElementById(id);
const profile = 'sRGB IEC61966-2.1';
const connectionKey = 'ttpq.connection-folder.v1';
const modelKey = 'ttpq.model.v1';
const effortKey = 'ttpq.effort.v1';
const profileFolderKey = 'ttpq.profile-folder.v1';
const profilePathKey = 'ttpq.profile-folder-path'; // the token above is lost when the plugin is installed again
const presetKey = 'ttpq.preset';
const promptLimit = 2400;
let bridge;
let connectedSession;
let busy = false;
let activeJob;
let cancelRequested = false;
let editMode = true;
let toolsMode = false;
let selectedPreset = savedSettings.get(presetKey) ?? '';
let presetChoices = [];
let models = [];
let modelId = '';
let effort = '';
let references = [];
let characterProfiles = [];
let referenceButtons = [];
let maxReferences = 0;
let imageGuidance = false;
const referenceRoles = [
  { id: '', name: 'Tham chiếu chung' },
  { id: 'subject', name: 'Sản phẩm / Nhân vật' },
  { id: 'composition', name: 'Bố cục' },
  { id: 'lighting', name: 'Màu & ánh sáng' },
  { id: 'style', name: 'Phong cách' },
];
const aspectRatios = [null, [1, 1], [2, 3], [3, 2]];
const referenceLimit = 4;
const modelInputSide = 1024;
// Side of the square picture each model returns, in pixels; another shape has as many pixels.
// Only Flow at 2K draws finer lines
// when it is also sent a larger picture; Codex answers at the same size whatever it gets.
const answerSides = { codex: 1254, chatgpt: 1254, antigravity: 1024, flow: 1024 };
const largeSide = 2048;
const softEnlargement = 1.5; // above this an edit stays visibly softer than the photo
const paddingRim = 6; // model pixels between the picture and its padding bars

function errorMessage(error) {
  // Photoshop puts "Error: " before what was thrown in its modal state.
  if (typeof error?.message === 'string' && error.message.trim()) return error.message.replace(/^(?:Error: )+/, '');
  if (typeof error === 'string' && error.trim()) return error.replace(/^(?:Error: )+/, '');
  return 'Photoshop hoặc Connector không trả chi tiết lỗi. Xem Console trong UXP Developer Tool.';
}

function connectorMissing(message) {
  const error = new Error(message);
  error.connectorMissing = true;
  return error;
}

async function findSession() {
  if (!bridge) throw connectorMissing('Chưa tìm thấy thư mục Connector. Mở TTPQ Connector hoặc bấm Kết nối để chọn thư mục.');
  const entries = await bridge.getEntries();
  let newest;
  let latest = Date.now() - 10_000;
  for (const entry of entries) {
    if (!entry.isFolder || !/^session-[a-z0-9]+$/i.test(entry.name)) continue;
    const timestamp = await entry.getEntry('heartbeat')
      .then(file => file.read())
      .then(Number)
      .catch(() => 0);
    if (timestamp > latest && timestamp <= Date.now() + 1000) {
      latest = timestamp;
      newest = entry;
    }
  }
  if (!newest) throw connectorMissing('Connector chưa chạy.');
  return newest;
}

const callDeadlines = { status: 20_000, 'codex-info': 45_000, logout: 30_000, login: 16 * 60_000,
  'codex-update': 15 * 60_000, 'codex-rollback': 15 * 60_000, image: 360_000, 'antigravity-info': 60_000, 'antigravity-login': 30_000, 'antigravity-install': 11 * 60_000, 'flow-info': 30_000, 'flow-login': 7 * 60_000, 'flow-allow': 30_000, 'flow-connect': 7 * 60_000, 'chat-info': 30_000, 'chat-login': 7 * 60_000, 'chat-allow': 30_000, 'chat-connect': 7 * 60_000, 'copy-image': 90_000, 'ps-agent': 45 * 60_000, rewrite: 120_000 };

// The Connector runs these alone, so they wait until no image is being made.
const exclusiveJobs = new Set(['login', 'logout', 'codex-update', 'codex-rollback', 'app-update', 'app-rollback',
  'plugin-install', 'photoshop-restart', 'antigravity-install', 'antigravity-login', 'flow-login', 'flow-allow', 'flow-connect', 'chat-login', 'chat-allow', 'chat-connect', 'ps-agent']);
const quietJobs = new Set(['image', 'status', 'codex-info', 'antigravity-info', 'antigravity-login', 'antigravity-install', 'flow-info', 'flow-login', 'flow-allow', 'flow-connect', 'chat-info', 'chat-login', 'chat-allow', 'chat-connect']);

async function call(payload, session, hooks) {
  if (!exclusiveJobs.has(payload.type)) return sendJob(payload, session, hooks);
  await imageTasksDone();
  exclusiveRunning++;
  try {
    return await sendJob(payload, session, hooks);
  } finally {
    exclusiveRunning--;
    pumpTasks();
  }
}

async function sendJob(payload, session, hooks) {
  const target = session ?? await findSession();
  const job = await target.createFolder('job-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  let completed = false;
  let queued = false;
  try {
    if (payload.files) {
      // Binary attachments for the Connector (e.g. raw pixels for copy-image).
      for (const [name, bytes] of Object.entries(payload.files)) {
        const attachment = await job.createFile(name);
        await attachment.write(bytes, { format: formats.binary });
      }
      payload = { ...payload, files: undefined };
    }
    const request = await job.createFile('request.json');
    await request.write(JSON.stringify(payload));
    const ready = await job.createFile('ready');
    queued = true;
    await ready.write('ready');
    hooks?.onJob?.(job);
    if (!quietJobs.has(payload.type)) {
      activeJob = job;
      cancelRequested = false;
      byId('cancel').disabled = false;
    }
    const patience = callDeadlines[payload.type] ?? 360_000;
    let deadline = Date.now() + patience;
    let progress = '';
    while (Date.now() < deadline) {
      const files = await job.getEntries();
      // Each new stage gets the full time, and the Connector itself limits how long it waits for the user.
      const seen = files.map(file => file.name).sort().join();
      if (payload.type === 'image' && seen !== progress) {
        progress = seen;
        deadline = Date.now() + (seen.includes('wait-') ? Math.max(patience, 12 * 60_000) : patience);
      }
      const response = files.find(file => file.name === 'response.json');
      if (response) {
        completed = true;
        const result = JSON.parse(await response.read());
        if (result.error) {
          const error = new Error(result.error);
          error.needsLogin = result.needsLogin === true;
          error.needsGoogleLogin = result.needsGoogleLogin === true;
          error.needsFlowLogin = result.needsFlowLogin === true;
          error.needsChatLogin = result.needsChatLogin === true;
          throw error;
        }
        if (result.image) {
          const image = await job.getEntry('result.png');
          const first = await image.read({ format: formats.binary });
          if (!payload.count) return first;
          const all = [first];
          for (let number = 2; number <= (result.count ?? 1); number++) {
            all.push(await (await job.getEntry('result-' + number + '.png')).read({ format: formats.binary }));
          }
          return all;
        }
        return result;
      }
      if (hooks?.onPoll && (payload.type === 'image' || !cancelRequested)) await hooks.onPoll(new Set(files.map(file => file.name)), job);
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    const marker = await job.createFile('cancel', { overwrite: true });
    await marker.write('cancel');
    throw new Error('Helper không phản hồi. Kiểm tra Terminal và chọn đúng thư mục của lần chạy hiện tại.');
  } finally {
    if (activeJob === job) {
      activeJob = undefined;
      byId('cancel').disabled = true;
    }
    if (completed || !queued) {
      try {
        for (const file of await job.getEntries()) await file.delete();
        await job.delete();
      } catch (error) {
        console.warn('Không dọn được tệp tạm:', error.message);
      }
    }
  }
}

function cropAxis(start, end, side, limit) {
  const offset = Math.max(0, Math.min(limit - side, Math.floor((start + end - side) / 2)));
  return [offset, offset + side];
}

// rgb: the crop as it is sent, width × height pixels, to be centered in outerWidth × outerHeight.
async function encodeFrame({ rgb, width, height }, outerWidth, outerHeight) {
  const { bytes, left, top } = cropFrame.padPixels(rgb, width, height, outerWidth, outerHeight, paddingRim);
  const imageData = await createImageData(bytes, {
    width: outerWidth, height: outerHeight, components: 3, chunky: true, colorSpace: 'RGB', colorProfile: profile,
  });
  try {
    const source = await imaging.encodeImageData({ imageData, base64: true });
    return { source, left, top, width, height, outerWidth, outerHeight, padded: width !== outerWidth || height !== outerHeight };
  } finally {
    imageData.dispose();
  }
}

async function encodeSelectionGuide(selection) {
  const { crop, sent, coverage } = selection;
  const cropWidth = crop.right - crop.left;
  const cropHeight = crop.bottom - crop.top;
  const bytes = new Uint8Array(sent.outerWidth * sent.outerHeight * 3);
  const scaleX = sent.width / cropWidth;
  const scaleY = sent.height / cropHeight;
  // Forward-map every covered pixel so narrow and disconnected selections stay
  // visible in the downscaled guide.
  const column = new Int32Array(cropWidth);
  for (let x = 0; x < cropWidth; x++) column[x] = Math.min(sent.width - 1, Math.floor(x * scaleX)) * 3;
  for (let y = 0; y < cropHeight; y++) {
    const row = ((sent.top + Math.min(sent.height - 1, Math.floor(y * scaleY))) * sent.outerWidth + sent.left) * 3;
    const base = y * cropWidth;
    for (let x = 0; x < cropWidth; x++) {
      if (coverage[base + x] < 128) continue;
      const pixel = row + column[x];
      bytes[pixel] = 255; bytes[pixel + 1] = 255; bytes[pixel + 2] = 255;
    }
  }
  const imageData = await createImageData(bytes, {
    width: sent.outerWidth, height: sent.outerHeight, components: 3, chunky: true,
    colorSpace: 'RGB', colorProfile: profile,
  });
  try {
    return await imaging.encodeImageData({ imageData, base64: true });
  } finally {
    imageData.dispose();
  }
}

function selectionSize(bounds) {
  return { width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
}

function selectionWarning(doc, bounds) {
  if (bounds.left < 0 || bounds.top < 0 || bounds.right > doc.width || bounds.bottom > doc.height) {
    return 'Vùng chọn phải nằm hoàn toàn trong canvas.';
  }
  return '';
}

function modelSides(provider = currentProvider()) {
  return provider === 'flow' && flowSize === '2k' ? { input: largeSide, answer: largeSide }
    : { input: modelInputSide, answer: answerSides[provider] };
}

function ruleFor(provider = currentProvider()) {
  return cropFrame.frameRule(provider, { flowShapes: account?.editShapes === true });
}

function planCrop(doc, selection, context, provider) {
  return cropFrame.planFrame({
    doc: { width: doc.width, height: doc.height }, selection, context, rule: ruleFor(provider), answerSide: modelSides(provider).answer,
  });
}

// Codex and ChatGPT were measured at their full answer size only for long pictures; a square gains nothing from it.
function inputSide(provider, { width, height }) {
  const { input, answer } = modelSides(provider);
  return width !== height && ruleFor(provider).kind === 'free' ? answer : input;
}

const times = value => value.toFixed(1).replace('.', ',') + '×';

function plannedCrop(doc, { width, height }, context = Number(byId('context-amount').value) / 100) {
  const grow = 2 * Math.max(0, Number(byId('mask-amount').value));
  return planCrop(doc, { width: Math.min(doc.width, width + grow), height: Math.min(doc.height, height + grow) }, context);
}

// Why the context that is sent can be less than the one that was set; empty when it is not.
function contextNote(asked, used) {
  const percent = Math.round(used * 100);
  return percent < asked ? 'đặt ' + asked + '%, tự giảm còn ' + percent + '% vì vùng chọn lớn so với ảnh model trả về hoặc canvas; kéo cao hơn không đổi ảnh gửi' : '';
}

// The context that will really be sent, next to the one that was set.
// needless: the model already answers this selection in full detail with the usual least context.
function showContext(used, needless) {
  const asked = Number(byId('context-amount').value);
  const text = asked + '%' + (used !== undefined && Math.round(used * 100) < asked ? ' → dùng ' + Math.round(used * 100) + '%' : '');
  if (byId('context-value').textContent !== text) byId('context-value').textContent = text;
  const low = asked >= 100 * cropFrame.narrowContext ? ''
    : needless ? 'vùng chọn này không phải phóng nên giảm dưới 20% không nét hơn, chỉ dễ lệch màu ở mép'
      : 'nét hơn với vùng lớn, nhưng dễ lệch màu ở mép';
  const note = low || (used === undefined ? '' : contextNote(asked, used));
  const line = note ? note.charAt(0).toUpperCase() + note.slice(1) + '.' : '';
  if (byId('context-note').textContent !== line) byId('context-note').textContent = line;
}

function refreshSelectionSize() {
  if (!editMode || busy) return;
  let label = 'Chưa có ảnh đang mở';
  let name = 'Chưa mở ảnh';
  let warning = '';
  let advice = '';
  let used;
  let needless = false;
  try {
    if (app.documents.length) {
      const doc = app.activeDocument;
      name = doc.name;
      const bounds = doc.selection.bounds;
      label = 'Chưa có vùng chọn · dùng Marquee hoặc Lasso để chọn';
      if (bounds) {
        const { width, height } = selectionSize(bounds);
        warning = selectionWarning(doc, bounds);
        label = width + ' × ' + height + ' px' + (warning ? ' · ' + warning : '');
        const plan = warning ? null : plannedCrop(doc, { width, height });
        const enlarged = plan?.enlarged ?? 0;
        used = plan?.context;
        needless = Boolean(plan) && plannedCrop(doc, { width, height }, cropFrame.narrowContext).enlarged <= 1;
        if (enlarged >= softEnlargement) {
          label += ' · phóng ' + times(enlarged) + ', sẽ mềm';
          advice = 'Vùng này lớn hơn ảnh model trả về nên phải phóng ' + times(enlarged) + ' khi ghép. Khoanh vùng nhỏ hơn' +
            (modelSides().answer < largeSide ? ' hoặc chọn Flow 2K' : '') + ' để nét hơn.';
        }
        if (plan && width > height * cropFrame.longest && ruleFor().kind === 'free' && account?.flow && account.editShapes) {
          label += ' · dài hơn 3:1, nên dùng Flow 2K';
          advice = (advice ? advice + ' ' : '') + 'Codex và ChatGPT chỉ giữ đúng tỉ lệ đến 3:1 nên phải gửi thêm nhiều cảnh trên dưới. Flow 2K nhận đến 8:1 nên nét hơn.';
        }
      }
    }
  } catch {
    label = 'Chưa đọc được vùng chọn';
  }
  showContext(used, needless);
  if (upscaling()) renderUpscale();
  const size = byId('selection-size');
  const message = (compact ? '' : 'Vùng chọn: ') + label;
  if (size.textContent !== message) size.textContent = message;
  size.setAttribute('data-warning', String(Boolean(warning)));
  if ((size.getAttribute('title') ?? '') !== advice) size.setAttribute('title', advice);
  const title = byId('document-name');
  if (title.textContent !== name) {
    title.textContent = name;
    title.setAttribute('title', name);
  }
}

const lastSelectionChannel = 'TTPQ · Vùng chọn gần nhất';

async function saveSelectionChannel(doc) {
  // Keep one reusable copy of the last selection (Select > Load Selection).
  try {
    for (const channel of Array.from(doc.channels)) {
      if (channel.name === lastSelectionChannel) await channel.remove();
    }
    await action.batchPlay([{
      _obj: 'duplicate',
      _target: [{ _ref: 'channel', _property: 'selection' }],
      name: lastSelectionChannel,
      _options: { dialogOptions: 'dontDisplay' },
    }], {});
  } catch (error) {
    console.warn('[TTPQ AI Studio] Không lưu được vùng chọn:', error);
  }
}

// Box average, with colors weighted by alpha so empty pixels do not bleed in.
function shrinkPixels(source, width, height, components, outWidth, outHeight) {
  const out = new Uint8Array(outWidth * outHeight * components);
  for (let y = 0, to = 0; y < outHeight; y++) {
    const fromY = Math.floor(y * height / outHeight);
    const toY = Math.floor((y + 1) * height / outHeight);
    for (let x = 0; x < outWidth; x++, to += components) {
      const fromX = Math.floor(x * width / outWidth);
      const toX = Math.floor((x + 1) * width / outWidth);
      let red = 0, green = 0, blue = 0, weight = 0;
      for (let sy = fromY; sy < toY; sy++) {
        for (let from = (sy * width + fromX) * components, sx = fromX; sx < toX; sx++, from += components) {
          const alpha = components === 4 ? source[from + 3] : 255;
          red += source[from] * alpha; green += source[from + 1] * alpha; blue += source[from + 2] * alpha;
          weight += alpha;
        }
      }
      if (weight) {
        out[to] = Math.round(red / weight); out[to + 1] = Math.round(green / weight); out[to + 2] = Math.round(blue / weight);
      }
      if (components === 4) out[to + 3] = Math.round(weight / ((toX - fromX) * (toY - fromY)));
    }
  }
  return out;
}

// Never ask getPixels to crop and shrink at once (sourceBounds + targetSize): when Photoshop
// answers from a reduced cache level it also divides the crop's position by that level, and
// returns another part of the document. Read at document resolution and shrink here instead.
async function readPixels(options, maxSide) {
  const pixels = await imaging.getPixels(options);
  const { width, height, components } = pixels.imageData;
  const scale = maxSide / Math.max(width, height);
  if (scale >= 1) return pixels;
  try {
    if (components !== 3 && components !== 4) throw new Error('Không đọc được dữ liệu RGB của ảnh.');
    const size = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
    const source = await pixels.imageData.getData({ chunky: true });
    const imageData = await createImageData(shrinkPixels(source, width, height, components, size.width, size.height), {
      ...size, components, chunky: true, colorSpace: 'RGB', colorProfile: profile,
    });
    return { imageData, sourceBounds: pixels.sourceBounds, level: pixels.level };
  } finally {
    pixels.imageData.dispose();
  }
}

// Photoshop trims empty margins, so the pixels are placed back in the exact crop
// before generating the JPEG. transparency stays undefined for a fully opaque crop.
async function encodeCrop(pixels, crop, { outerWidth, outerHeight, width: outWidth, height: outHeight }) {
  const { left, top, right, bottom } = pixels.sourceBounds;
  const { width, height, components } = pixels.imageData;
  if (pixels.level || width !== right - left || height !== bottom - top ||
      left < crop.left || top < crop.top || right > crop.right || bottom > crop.bottom ||
      (components !== 3 && components !== 4)) {
    throw new Error('Không xác định được vị trí ảnh gốc trong vùng cắt.');
  }
  const cropWidth = crop.right - crop.left;
  const cropHeight = crop.bottom - crop.top;
  const source = await pixels.imageData.getData({ chunky: true });
  const rgb = new Uint8Array(outWidth * outHeight * 3);
  const transparency = new Uint8Array(cropWidth * cropHeight);
  let transparent = false;
  // Average into the model crop and track transparency at document resolution
  // so feathering can keep empty canvas fully covered.
  for (let y = 0; y < outHeight; y++) {
    const fromY = Math.floor(y * cropHeight / outHeight);
    const toY = Math.floor((y + 1) * cropHeight / outHeight);
    for (let x = 0; x < outWidth; x++) {
      const fromX = Math.floor(x * cropWidth / outWidth);
      const toX = Math.floor((x + 1) * cropWidth / outWidth);
      let red = 0, green = 0, blue = 0;
      for (let sy = fromY; sy < toY; sy++) {
        const docY = sy + crop.top;
        for (let sx = fromX; sx < toX; sx++) {
          const docX = sx + crop.left;
          const inside = docX >= left && docX < right && docY >= top && docY < bottom;
          const offset = ((docY - top) * width + docX - left) * components;
          const alpha = inside ? (components === 4 ? source[offset + 3] : 255) : 0;
          const index = sy * cropWidth + sx;
          transparency[index] = 255 - alpha;
          if (alpha !== 255) transparent = true;
          const matte = 128 * (255 - alpha);
          red += alpha ? source[offset] * alpha + matte : matte;
          green += alpha ? source[offset + 1] * alpha + matte : matte;
          blue += alpha ? source[offset + 2] * alpha + matte : matte;
        }
      }
      const divisor = (toX - fromX) * (toY - fromY) * 255;
      const offset = (y * outWidth + x) * 3;
      rgb[offset] = Math.round(red / divisor);
      rgb[offset + 1] = Math.round(green / divisor);
      rgb[offset + 2] = Math.round(blue / divisor);
    }
  }
  const content = { rgb, width: outWidth, height: outHeight };
  return { sent: await encodeFrame(content, outerWidth, outerHeight), content, transparency: transparent ? transparency : undefined };
}

// Where the selection's center is in the picture that is sent, in percent.
function centerOf({ bounds, crop, sent }) {
  const at = (from, to, start, end, offset, size, outer) =>
    Math.round(100 * (offset + (from + to - 2 * start) * size / (2 * (end - start))) / outer);
  return {
    x: at(bounds.left, bounds.right, crop.left, crop.right, sent.left, sent.width, sent.outerWidth),
    y: at(bounds.top, bounds.bottom, crop.top, crop.bottom, sent.top, sent.height, sent.outerHeight),
  };
}

// The selection as another model can take it: as it was sent the first time, or with bars around it.
// The crop itself stays, because the document may have changed since.
async function reframeSelection(selection, provider) {
  const { content, frame, crop } = selection;
  const rule = ruleFor(provider);
  if (cropFrame.acceptedRatio(rule, frame.width, frame.height)) return selection;
  const size = { width: crop.right - crop.left, height: crop.bottom - crop.top };
  // A huge "document" leaves the shape to the model's limits alone.
  const plan = { frame: cropFrame.frameAround(rule, size.width, size.height, { width: Infinity, height: Infinity }), crop: size };
  // Never larger than the pixels that were kept.
  const kept = Math.sqrt(plan.frame.width * plan.frame.height) * content.width / size.width;
  const out = cropFrame.sentSize(plan, Math.min(kept, inputSide(provider, plan.frame)));
  out.width = Math.min(out.width, content.width, out.outerWidth);
  out.height = Math.min(out.height, content.height, out.outerHeight);
  return core.executeAsModal(async () => {
    const rgb = out.width === content.width && out.height === content.height ? content.rgb
      : shrinkPixels(content.rgb, content.width, content.height, 3, out.width, out.height);
    const next = { ...selection, frame: plan.frame };
    next.sent = await encodeFrame({ rgb, width: out.width, height: out.height }, out.outerWidth, out.outerHeight);
    if (selection.guide) next.guide = await encodeSelectionGuide(next);
    return Object.assign(next, centerOf(next));
  }, { commandName: 'InpaintKit: Chuẩn bị ảnh cho model khác' });
}

// The pictures of an edit and, for Flow, the shape to ask for.
function framePayload({ sent, guide, frame }, provider) {
  const ratio = cropFrame.acceptedRatio(ruleFor(provider), frame.width, frame.height);
  return {
    source: sent.source, selectionGuide: guide,
    aspectRatio: provider === 'flow' && account?.editShapes && Array.isArray(ratio) ? ratio : undefined,
  };
}

async function captureSelection({ withGuide, context, maskAmount, keepSelection = true, provider = 'codex' }) {
  return core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh cần sửa trong Photoshop.');
    const doc = app.activeDocument;
    if (doc.mode !== constants.DocumentMode.RGB || doc.bitsPerChannel !== constants.BitsPerChannelType.EIGHT) {
      throw new Error('Bản thử chỉnh vùng chọn hỗ trợ tài liệu RGB 8 bit.');
    }
    const selected = doc.selection.bounds;
    if (!selected) throw new Error('Tạo vùng chọn trước khi sửa.');
    const warning = selectionWarning(doc, selected);
    if (warning) throw new Error(warning);
    const mask = await readSelectionMask(doc);
    // Photoshop's bounds can leave out the soft part of a feathered selection; a crop
    // that cut through it would end the edit in a straight line.
    const soft = maskExtent(mask) ?? selected;
    const grow = Math.max(0, maskAmount);
    const bounds = {
      left: Math.max(0, Math.min(selected.left, soft.left) - grow), top: Math.max(0, Math.min(selected.top, soft.top) - grow),
      right: Math.min(doc.width, Math.max(selected.right, soft.right) + grow),
      bottom: Math.min(doc.height, Math.max(selected.bottom, soft.bottom) + grow),
    };
    const { width, height } = selectionSize(bounds);
    // Limit extra context, not the selection itself. Keep this geometry in
    // document pixels so the generated edit can be aligned to the original mask.
    // Even a huge selection keeps a rim of surroundings to line the result up with.
    const plan = planCrop(doc, { width, height }, context, provider);
    const { width: cropWidth, height: cropHeight } = plan.crop;
    const [left, right] = cropAxis(bounds.left, bounds.right, cropWidth, doc.width);
    const [top, bottom] = cropAxis(bounds.top, bounds.bottom, cropHeight, doc.height);
    const crop = { left, top, right, bottom };
    const coverage = maskForCrop({ crop, ...mask });
    morphMask(coverage, cropWidth, cropHeight, maskAmount);
    let covered = false;
    for (let index = 0; index < coverage.length && !covered; index++) covered = coverage[index] !== 0;
    if (!covered) throw new Error('Vùng chọn trống sau khi thu nhỏ mask.');
    const pixelOptions = {
      documentID: doc.id, sourceBounds: crop,
      colorSpace: 'RGB', colorProfile: profile, componentSize: 8, applyAlpha: false,
    };
    const pixels = await imaging.getPixels(pixelOptions);
    let encoded;
    try {
      encoded = await encodeCrop(pixels, crop, cropFrame.sentSize(plan, inputSide(provider, plan.frame)));
    } finally {
      pixels.imageData.dispose();
    }
    const { sent, content, transparency } = encoded;
    const selection = {
      id: doc.id, width: doc.width, height: doc.height, frame: plan.frame, crop, sent, content, coverage, transparency,
      selectionWidth: width, selectionHeight: height, bounds, usedContext: plan.context,
    };
    Object.assign(selection, centerOf(selection));
    if (withGuide || transparency) selection.guide = await encodeSelectionGuide(selection);
    if (keepSelection) await saveSelectionChannel(doc);
    return selection;
  }, { commandName: 'InpaintKit: Đọc vùng chọn' });
}

async function readSelectionMask(doc) {
  const { imageData, sourceBounds } = await imaging.getSelection({ documentID: doc.id });
  try {
    const { width, height } = imageData;
    return { mask: new Uint8Array(await imageData.getData()), maskWidth: width, maskHeight: height, maskBounds: sourceBounds };
  } finally {
    imageData.dispose();
  }
}

// Where the selection is strong enough to see, in document pixels.
function maskExtent({ mask, maskWidth, maskHeight, maskBounds }) {
  let left = maskWidth, top = -1, right = 0, bottom = 0;
  for (let y = 0; y < maskHeight; y++) {
    const row = y * maskWidth;
    let first = 0;
    while (first < maskWidth && mask[row + first] < 8) first++;
    if (first === maskWidth) continue;
    let last = maskWidth - 1;
    while (mask[row + last] < 8) last--;
    if (first < left) left = first;
    if (last >= right) right = last + 1;
    if (top < 0) top = y;
    bottom = y + 1;
  }
  return top < 0 ? null : {
    left: maskBounds.left + left, top: maskBounds.top + top, right: maskBounds.left + right, bottom: maskBounds.top + bottom,
  };
}

function maskForCrop({ crop, mask, maskBounds, maskWidth, maskHeight }) {
  if (mask.length !== maskWidth * maskHeight) throw new Error('Dữ liệu mask vùng chọn không hợp lệ.');
  if (Math.min(crop.right, maskBounds.left + maskWidth) <= Math.max(crop.left, maskBounds.left) ||
      Math.min(crop.bottom, maskBounds.top + maskHeight) <= Math.max(crop.top, maskBounds.top)) {
    throw new Error('Mask không giao với vùng ảnh cần ghép.');
  }
  return placeMask(crop, { data: mask, bounds: maskBounds, width: maskWidth, height: maskHeight }, 0);
}

// Photoshop on Windows accepts only Uint8Array, Uint16Array or Float32Array here (macOS also
// takes Uint8ClampedArray), so view any other byte array as a Uint8Array without copying.
function createImageData(pixels, options) {
  const data = pixels instanceof Uint8Array || pixels instanceof Uint16Array || pixels instanceof Float32Array
    ? pixels : new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  return imaging.createImageDataFromBuffer(data, options);
}

async function harmonizeResult(imageData, coverage, original, options) {
  const { width, height, components } = imageData;
  const pixels = new Uint8Array(await imageData.getData({ chunky: true }));
  if ((components !== 3 && components !== 4) || pixels.length !== coverage.length * components) {
    throw new Error('Không đọc được dữ liệu RGB của ảnh kết quả.');
  }
  // The whole crop stays on the layer; only the Photoshop mask hides it, so the
  // mask can be painted wider later. Partial coverage lives only in that mask.
  const { rgba, report } = colorMatch.harmonize({
    width, height, coverage, options,
    rendered: { data: pixels, components },
    original,
  });
  const result = await createImageData(rgba, {
    width, height, components: 4, chunky: true, colorSpace: 'RGB', colorProfile: profile,
  });
  return { imageData: result, report };
}

async function readOriginalCrop(selection) {
  let imageData;
  try {
    ({ imageData } = await imaging.getPixels({
      documentID: selection.id, sourceBounds: selection.crop,
      colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
    }));
    const { width, height, components } = imageData;
    if (width !== selection.crop.right - selection.crop.left ||
        height !== selection.crop.bottom - selection.crop.top || (components !== 3 && components !== 4)) return null;
    const data = new Uint8Array(await imageData.getData({ chunky: true }));
    return data.length === width * height * components ? { data, components } : null;
  } catch {
    return null; // Still import the edit if the source cannot be sampled.
  } finally {
    imageData?.dispose();
  }
}

async function importGeneration(file, { ratio, targetId, exactRatio }, context) {
  const result = await app.open(file);
  let placementFile;
  let placed = false;
  try {
    const [ratioWidth, ratioHeight] = ratio ?? [result.width, result.height];
    const units = Math.floor(Math.min(result.width / ratioWidth, result.height / ratioHeight));
    const width = exactRatio && units ? units * ratioWidth
      : Math.max(1, Math.min(result.width, Math.round(result.height * ratioWidth / ratioHeight)));
    const height = exactRatio && units ? units * ratioHeight
      : Math.max(1, Math.min(result.height, Math.round(result.width * ratioHeight / ratioWidth)));
    const cropped = width !== result.width || height !== result.height;
    if (cropped) {
      const left = Math.floor((result.width - width) / 2);
      const top = Math.floor((result.height - height) / 2);
      await result.crop({ left, top, right: left + width, bottom: top + height });
    }
    const size = result.width + ' × ' + result.height + ' px';
    if (targetId == null) return 'Đã mở ảnh mới · ' + size;

    const target = Array.from(app.documents).find(doc => doc.id === targetId);
    if (!target) return 'Tài liệu đích đã đóng. Đã mở ảnh riêng · ' + size;
    try {
      if (cropped) {
        const folder = await localFileSystem.getTemporaryFolder();
        placementFile = await folder.createFile('place-' + file.name.replace(/\.[^.]+$/, '') + '.png');
        await result.saveAs.png(placementFile, {}, true);
      }
      const token = localFileSystem.createSessionToken(placementFile ?? file);
      app.activeDocument = target;
      const previousLayers = new Set(Array.from(target.activeLayers, layer => layer.id));
      const history = await context.hostControl.suspendHistory({ documentID: target.id, name: 'InpaintKit: Đặt ảnh tạo' });
      let commit = false;
      try {
        const [response] = await action.batchPlay([{
          _obj: 'placeEvent',
          null: { _path: token, _kind: 'local' },
          linked: false,
          freeTransformCenterState: { _enum: 'quadCenterState', _value: 'QCSAverage' },
          _options: { dialogOptions: 'dontDisplay' },
        }], {});
        if (response?._obj === 'error') throw new Error(response.message || 'Photoshop không đặt được ảnh.');
        const [layer] = target.activeLayers;
        if (!layer || previousLayers.has(layer.id) || layer.kind !== constants.LayerKind.SMARTOBJECT) {
          throw new Error('Kết quả đặt ảnh không phải Smart Object mới.');
        }
        layer.name = 'InpaintKit · Ảnh tạo';
        commit = true;
      } finally {
        await context.hostControl.resumeHistory(history, commit);
      }
      placed = true;
      return 'Đã đặt Smart Object · ' + size;
    } catch (error) {
      return 'Đã mở ảnh riêng · ' + size + '. Không đặt được Smart Object: ' + error.message;
    }
  } finally {
    try {
      if (placed) await result.closeWithoutSaving();
      else app.activeDocument = result;
    } finally {
      await placementFile?.delete();
    }
  }
}

// Photoshop refuses plugin work while the user is in a dialog, a transform or another plugin.
// Nothing has run yet in that case, so wait and try again.
const modalPatienceMs = 10 * 60_000;

async function modalWhenFree(work, commandName, onWait) {
  const deadline = Date.now() + modalPatienceMs;
  for (;;) {
    let entered = false;
    try {
      return await core.executeAsModal(context => { entered = true; return work(context); }, { commandName });
    } catch (error) {
      if (entered || Date.now() > deadline) throw error;
      onWait?.();
      // Do not hold up the panel meanwhile; take the turn back once it is idle.
      importing = false;
      do await new Promise(resolve => setTimeout(resolve, 1500)); while (busy && !waitingForTasks);
      importing = true;
    }
  }
}

// Bring the user back to the document they were in.
function activateDocument(id) {
  const doc = Array.from(app.documents).find(item => item.id === id);
  if (doc && app.activeDocument?.id !== id) app.activeDocument = doc;
}

// Results arrive while the user works: the next brush stroke must still go to the layer they chose.
function selectLayers(doc, ids) {
  try {
    const layers = [];
    const visit = list => { for (const layer of Array.from(list)) { layers.push(layer); if (layer.layers) visit(layer.layers); } };
    visit(doc.layers);
    if (!layers.some(layer => ids.has(layer.id))) return;
    for (const layer of layers) if (ids.has(layer.id)) layer.selected = true;
    for (const layer of layers) if (!ids.has(layer.id) && layer.selected) layer.selected = false;
  } catch (error) {
    console.warn('[TTPQ AI Studio] Không chọn lại được layer:', error);
  }
}

function selectedLayerIds(doc) {
  return new Set(Array.from(doc.activeLayers, layer => layer.id));
}

// A new layer on top with its own mask; the user's chosen layers stay chosen. target is the active document.
async function addMaskedLayer(context, target, { history: historyName, name, imageData, mask, bounds }) {
  const history = await context.hostControl.suspendHistory({ documentID: target.id, name: historyName });
  let commit = false;
  const chosen = selectedLayerIds(target);
  try {
    const top = target.layers[0];
    const layer = await target.createLayer({ name });
    if (top && target.layers[0].id !== layer.id) layer.move(top, constants.ElementPlacement.PLACEBEFORE);
    await imaging.putPixels({ documentID: target.id, layerID: layer.id, imageData, targetBounds: bounds });
    await imaging.putLayerMask({ documentID: target.id, layerID: layer.id, imageData: mask, targetBounds: bounds });
    selectLayers(target, chosen);
    commit = true;
    return layer.id;
  } finally {
    await context.hostControl.resumeHistory(history, commit);
  }
}

async function importImage(bytes, selection, generation) {
  const folder = await localFileSystem.getTemporaryFolder();
  // Nano Banana returns JPEG; Photoshop picks the reader from the extension.
  const head = new Uint8Array(bytes, 0, 2);
  const extension = head[0] === 0xff && head[1] === 0xd8 ? '.jpg' : '.png';
  const file = await folder.createFile('inpaintkit-' + Date.now() + extension);
  try {
    await file.write(bytes, { format: formats.binary });
    return await modalWhenFree(async context => {
      if (!selection) {
        const before = app.activeDocument?.id;
        const message = await importGeneration(file, generation, context);
        // A new document comes to the front; a placed Smart Object does not move the user.
        if (message.startsWith('Đã đặt')) activateDocument(before);
        return message;
      }
      let layerId;
      let summary = '';
      let misaligned = false;
      const timings = {};
      let mark = Date.now();
      const lap = name => { const now = Date.now(); timings[name] = now - mark; mark = now; };
      const target = Array.from(app.documents).find(doc => doc.id === selection.id);
      if (!target || target.width !== selection.width || target.height !== selection.height) {
        throw new Error('Tài liệu gốc đã đóng hoặc đổi kích thước.');
      }
      if (!psTools.isRgb8(target)) throw new Error('Tài liệu gốc không còn là RGB 8 bit.');
      const before = app.activeDocument?.id;
      const result = await app.open(file);
      try {
        const { crop, sent, frame } = selection;
        if (!cropFrame.sameShape(result, frame)) {
          throw new Error('Ảnh trả về sai tỉ lệ (' + result.width + '×' + result.height + ', cần tỉ lệ ' + frame.width + '×' + frame.height +
            '); không ghép để tránh làm méo ảnh. Chạy lại hoặc chọn model khác.');
        }
        const enlarged = Math.sqrt(frame.width * frame.height / (result.width * result.height));
        if (result.width !== frame.width || result.height !== frame.height) await result.resizeImage(frame.width, frame.height);
        lap('open');
        const width = crop.right - crop.left;
        const height = crop.bottom - crop.top;
        const left = Math.min(frame.width - width, Math.round(sent.left * frame.width / sent.outerWidth));
        const top = Math.min(frame.height - height, Math.round(sent.top * frame.height / sent.outerHeight));
        const pixels = await imaging.getPixels({
          documentID: result.id,
          sourceBounds: { left, top, right: left + width, bottom: top + height },
          colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
        });
        let mask;
        let protectedPixels;
        try {
          if (pixels.imageData.width !== width || pixels.imageData.height !== height) {
            throw new Error('Không thể đưa ảnh kết quả về kích thước vùng cắt.');
          }
          const coverage = selection.coverage.slice();
          const options = selection.blend;
          const original = options.align || options.colorMatch || options.grain || options.sharpness || options.smartEdge
            ? selection.original ?? await readOriginalCrop(selection) : null;
          lap('read');
          let report;
          ({ imageData: protectedPixels, report } = await harmonizeResult(pixels.imageData, coverage, original, options));
          if (selection.transparency && options.soften) {
            for (let index = 0; index < coverage.length; index++) {
              const floor = Math.round(selection.coverage[index] * selection.transparency[index] / 255);
              coverage[index] = Math.max(coverage[index], floor);
            }
          }
          summary = [enlarged >= 1.15 ? 'phóng ' + times(enlarged) + (enlarged >= softEnlargement ? ' nên còn mềm hơn ảnh gốc' : '') : '',
            colorMatch.describeReport(report)].filter(Boolean).join(' · ');
          misaligned = Boolean(report.misaligned);
          Object.assign(timings, report.timings);
          mark = Date.now();
          mask = await createImageData(coverage, {
            width, height, components: 1,
            colorSpace: 'Grayscale', colorProfile: 'Gray Gamma 2.2',
          });
          app.activeDocument = target;
          layerId = await addMaskedLayer(context, target, {
            history: 'InpaintKit: Sửa vùng chọn', name: generation?.layerName ?? 'InpaintKit · Vùng chỉnh sửa',
            imageData: protectedPixels, mask, bounds: selection.crop,
          });
          lap('write');
        } finally {
          pixels.imageData.dispose();
          protectedPixels?.dispose();
          mask?.dispose();
        }
      } finally {
        app.activeDocument = result;
        await result.closeWithoutSaving();
        activateDocument(before);
      }
      lap('close');
      return { misaligned, message: 'Đã thêm layer có mask.' + (summary ? ' ' + summary.charAt(0).toUpperCase() + summary.slice(1) + '.' : ''), layerId, timings };
    }, 'InpaintKit: Nhập kết quả', generation?.onWait);
  } finally {
    await file.delete();
  }
}

async function run(action) {
  if (busy) return;
  busy = true;
  const buttons = ['connect', 'edit', 'generate', 'submit', 'preview-send', 'customize', 'save-preset', 'paste-preset', 'choose-profile-folder',
    'aspect-ratio', 'output-target', 'selection-guide', 'smart-edge', 'edge-blend', 'color-match', 'align-result', 'sharpness-match', 'grain-match',
    'cast-shadow', 'context-amount', 'mask-amount', 'recolor', 'restore-selection', 'copy-image', 'history-clear', 'preset',
    'tools', 'tool-copy', 'tool-restore', 'tool-rgb', 'agent-confirm', 'cmyk-check', 'cmyk-select', 'cmyk-convert',
    'cmyk-profile', 'cmyk-intent', 'swap-action', 'fill-action', 'upscale-action', 'recent-toggle', 'provider-toggle', 'variant-toggle'].map(byId)
    .concat(variantButtons, providerButtons);
  for (const button of buttons) button.disabled = true;
  syncModelControls();
  syncReferenceControls();
  renderHistory();
  byId('profile-suggestions').hidden = true;
  showStatus('Đang xử lý…');
  try {
    while (importing) await new Promise(resolve => setTimeout(resolve, 100));
    showStatus(await action());
  } catch (error) {
    console.error('[TTPQ AI Studio]', error);
    showStatus(errorAction(error));
  } finally {
    for (const button of buttons) button.disabled = false;
    busy = false;
    if (toolsMode) renderToolsDocument();
    renderHistory();
    syncModelControls();
    syncReferenceControls();
    renderAccount();
    renderCodex();
    renderAntigravity();
    renderFlow();
    renderChatWeb();
    renderVersion();
  }
}

// Offer the one step that fixes an error, next to the message.
function errorAction(error) {
  const text = errorMessage(error);
  if (error?.action) return { text, action: error.action };
  if (error?.needsLogin) {
    if (account) account.auth = null;
    updateHeader();
    return { text, action: { label: 'Đăng nhập lại', onClick: () => startLogin('browser') } };
  }
  if (error?.needsGoogleLogin) {
    if (antigravity) antigravity.signedIn = false;
    updateHeader();
    return { text, action: { label: 'Đăng nhập Google', onClick: startGoogleLogin } };
  }
  if (error?.needsFlowLogin) {
    if (flow) flow.signedIn = false;
    updateHeader();
    return { text, action: { label: 'Thiết lập Flow', onClick: () => showSettings(true, 'flow') } };
  }
  if (error?.needsChatLogin) {
    if (chatWeb) chatWeb.signedIn = false;
    updateHeader();
    return { text, action: { label: 'Thiết lập ChatGPT', onClick: () => showSettings(true, 'chat') } };
  }
  if (error?.connectorMissing) {
    return { text, action: bridge ? { label: 'Mở Connector', onClick: openConnector } : { label: 'Kết nối', onClick: chooseConnectionFolder } };
  }
  return text;
}

// A task returns either plain text or { text, details }: the details stay folded under "Chi tiết".
let statusAction;

function showStatus(result) {
  const text = typeof result === 'string' ? result : result?.text ?? '';
  const details = typeof result === 'string' ? '' : result?.details ?? '';
  statusAction = typeof result === 'string' ? undefined : result?.action;
  byId('status-action').hidden = !statusAction;
  byId('status-action').textContent = statusAction?.label ?? '';
  byId('status').textContent = text;
  byId('status-details').textContent = details;
  byId('status-details').hidden = true;
  byId('status-more').hidden = !details;
  byId('status-more').setAttribute('aria-expanded', 'false');
  byId('status-more').textContent = 'Chi tiết';
}

function setStage(text) {
  const phase = byId('job-phase');
  if (phase.textContent !== text) phase.textContent = text;
}

// Codex and ChatGPT keep a long shape when told its ratio and size; Flow is also set to it in its menu.
function framePrompt({ frame, sent }, provider) {
  if (frame.width === frame.height) return 'Keep the crop square and preserve its pixel framing. ';
  const rule = ruleFor(provider);
  const ratio = cropFrame.acceptedRatio(rule, frame.width, frame.height);
  const size = cropFrame.answerSize(frame.width, frame.height, modelSides(provider).answer);
  return 'Keep the exact ' + (Array.isArray(ratio) ? ratio.join(':') : size.width + ':' + size.height) +
    ' width-to-height ratio of attachment 1' + (rule.kind === 'free' ? ' (' + size.width + ' x ' + size.height + ' pixels)' : '') +
    ' in the output image and preserve its pixel framing: do not make it square, do not crop it, and do not extend it. ' +
    (sent.padded ? '' : 'Do not add bars or borders. ');
}

function editPrompt(selection, prompt, shadow, provider) {
  let text = framePrompt(selection, provider);
  if (selection.sent.padded) {
    text += 'Any flat solid-color padding bars are alignment guides: keep them in place and do not edit them. ';
  }
  text += `The selected area's center is about ${selection.x}% from the left and ${selection.y}% from the top. `;
  text += 'Everything outside the edit area is context only: reproduce it unchanged, with the same white balance, ' +
    'exposure, contrast, saturation, noise/grain and sharpness. Do not color-grade, relight, re-crop, zoom, or shift the image. ' +
    'New content in the edit area must match the surrounding light direction, color temperature, shadows, perspective, ' +
    'depth of field and grain so it blends seamlessly with the untouched pixels around it. ';
  if (shadow) {
    text += 'If an object is added, give it a contact shadow and cast shadow consistent with the scene lighting, ' +
      'kept inside the edit area. ';
  }
  return text + prompt;
}

async function groupVariants(documentId, layerIds) {
  await modalWhenFree(async () => {
    const doc = Array.from(app.documents).find(item => item.id === documentId);
    if (!doc) return;
    const layers = layerIds.map(id => Array.from(doc.layers).find(layer => layer.id === id)).filter(Boolean);
    if (layers.length < 2) return;
    const before = app.activeDocument?.id;
    const chosen = selectedLayerIds(doc);
    activateDocument(documentId);
    try {
      await doc.createLayerGroup({ name: 'InpaintKit · Biến thể', fromLayers: layers });
      // The newest variant sits on top; show it and hide the rest for comparison.
      layers.forEach((layer, index) => { layer.visible = index === layers.length - 1; });
      selectLayers(doc, chosen);
    } finally {
      activateDocument(before);
    }
  }, 'InpaintKit: Gom biến thể');
}

// Typical time for one image; the bar follows it and holds at 99% until the image really arrives.
function expectedImageMs(provider = currentProvider()) {
  if (provider === 'flow') return flowSize === 'fast' ? 28000 : 36000;
  if (provider === 'chatgpt') return chatLevel === 'instant' ? 30000 : 40000;
  return provider === 'codex' ? 45000 : 50000;
}

function clock(ms) {
  const seconds = Math.round(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function characterBindings(refs, skip = []) {
  const profiles = refs.flatMap((reference, index) => !skip.includes(index) && reference.character && reference.role === 'subject'
    ? [JSON.stringify(reference.character) + ' uses Reference ' + (index + 1) + ' for character identity, distinguishing features, clothing, and visible head-to-body proportions. Do not use the profile image for framing or overall scale.']
    : []);
  return profiles.length ? '\n\nCharacter profile bindings:\n' + profiles.join('\n') : '';
}

// Everything an edit sends to the model; the preview shows the result of this same function.
async function buildEditRequest({ instruction, fill, swap, context, maskAmount, keepSelection }) {
  const softenEdges = byId('edge-blend').checked;
  const shadowWanted = byId('cast-shadow').checked;
  let selection;
  try {
    selection = await captureSelection({ withGuide: byId('selection-guide').checked, context, maskAmount, keepSelection, provider: currentProvider() });
  } catch (error) {
    throw new Error('Không đọc được vùng chọn: ' + errorMessage(error), { cause: error });
  }
  const canvasContext = selection.transparency
    ? (fill ? transparentCanvasPrompt + ' Lấp phần trống nằm trong vùng chỉnh sửa và nối liền với ảnh gốc. ' : transparentCanvasPrompt + ' ')
    : '';
  // Kept with the task, so the same area can be run again with other words.
  const preset = selectedPreset;
  const refs = [...references];
  const { sent, frame, x, y } = selection;
  // Not the selection itself: a task that has let go of its pictures must not be kept alive by this.
  const view = { sent: { padded: sent.padded }, frame, x, y };
  const swapped = swap ? swapTargets(instruction, refs) : [];
  const promptFor = (text, provider = currentProvider(), shown = view) => {
    // Words changed later ("✎") may leave the name out; it is still the same swap.
    const targets = !swap ? [] : /(?:^|[\s(])@/.test(text) ? swapTargets(text, refs) : swapped;
    const request = targets.length
      ? characterSwapPrompt(text, targets.map(index => ({ name: refs[index].character, number: index + 1 })))
      : selectionEditPrompt(text, fill);
    return editPrompt(shown, canvasContext +
      stylePresets.compose(request, targets.length || !text ? '' : preset) + (text ? characterBindings(refs, targets) : ''),
    shadowWanted && !targets.length && Boolean(text), provider);
  };
  const opaque = !selection.transparency;
  selection.blend = {
    colorMatch: opaque && byId('color-match').checked,
    align: opaque && byId('align-result').checked,
    sharpness: opaque && byId('sharpness-match').checked,
    grain: opaque && byId('grain-match').checked,
    smartEdge: opaque && byId('smart-edge').checked,
    soften: softenEdges
      ? Math.min(24, Math.floor(Math.min(selection.selectionWidth, selection.selectionHeight) * 0.035)) : 0,
  };
  const payload = {
    ...framePayload(selection, currentProvider()),
    prompt: promptFor(instruction),
    // The swap prompt defines exactly which traits to take from the target profile.
    ...(swapped.length ? { referenceRoles: refs.map((ref, index) => swapped.includes(index) ? '' : ref.role ?? '') } : {}),
  };
  return { selection, payload, promptFor };
}

// ---- "Xem ảnh sẽ gửi": the exact pictures of the next edit, without spending a run ----
function closeSendPreview() {
  byId('send-preview').hidden = true;
  byId('send-preview-images').textContent = '';
}

function listSendImages(images) {
  const list = byId('send-preview-images');
  images.forEach(({ src, label }, index) => {
    const caption = (index + 1) + ' · ' + label;
    list.appendChild(el('div', { class: 'send-image' },
      src ? el('img', { src, alt: caption }) : null, el('span', { class: 'card-sub' }, caption)));
  });
}

async function showSendPreview() {
  closeSendPreview();
  const instruction = (byId('prompt').value ?? '').trim();
  const fill = activeSelectionAction === 'fill';
  const swap = activeSelectionAction === 'swap';
  attachMentions(instruction, swap);
  if (activeSelectionAction === 'upscale') return showUpscalePreview();
  const { selection, payload } = await buildEditRequest({
    instruction, fill, swap,
    context: Number(byId('context-amount').value) / 100, maskAmount: Number(byId('mask-amount').value),
    keepSelection: false,
  });
  const images = [{ src: 'data:image/jpeg;base64,' + payload.source, label: 'Ảnh gốc' }];
  if (payload.selectionGuide) {
    images.push({ src: 'data:image/jpeg;base64,' + payload.selectionGuide, label: 'Bản đồ vùng sửa (trắng = được sửa)' });
  }
  references.forEach((ref, index) => images.push({ src: ref.preview, label: 'Tham chiếu ' + (index + 1) + ': ' + ref.name }));
  listSendImages(images);
  const { crop } = selection;
  byId('send-preview-info').textContent = images.length + ' ảnh · vùng cắt ' + (crop.right - crop.left) + '×' + (crop.bottom - crop.top) +
    ' px, từ điểm (' + crop.left + ', ' + crop.top + ') · gửi ở ' + selection.sent.outerWidth + '×' + selection.sent.outerHeight +
    ' px · ngữ cảnh ' + (contextNote(Number(byId('context-amount').value), selection.usedContext) || byId('context-amount').value + '%') +
    '. Đổi vùng chọn hoặc cài đặt khác thì bấm xem lại.';
  byId('send-preview').hidden = false;
  return '';
}

// Everything the model sees is copied here, so the composer can change while the image is made.
async function snapshotReferences() {
  if (references.length > maxReferences) throw new Error('Connector chưa hỗ trợ ảnh tham chiếu. Hãy khởi động lại Connector.');
  const attachments = [];
  for (const [index, reference] of references.entries()) {
    const bytes = await reference.read();
    if (bytes.byteLength > 8 * 1024 * 1024) throw new Error('Mỗi ảnh tham chiếu tối đa 8 MB: ' + reference.name);
    attachments.push({ name: 'ref-' + (index + 1) + (/\.png$/i.test(reference.name) ? '.png' : '.jpg'), bytes });
  }
  return attachments;
}

// Other results may land on this area before this one arrives, so remember how it looked.
// Very large crops are read again at import instead of filling the memory.
const originalsLimit = 400 * 1024 * 1024;

function heldBytes() {
  const buffers = new Set(); // runs of the same area share these
  for (const { selection } of tasks) {
    for (const buffer of [selection?.original?.data, selection?.content?.rgb, selection?.coverage, selection?.transparency]) if (buffer) buffers.add(buffer);
  }
  return [...buffers].reduce((sum, buffer) => sum + buffer.length, 0);
}

// Finished tasks keep their request so it can be run again, until a new one needs the room: oldest first.
function makeRoom(needed) {
  const finished = tasks.filter(task => task.settled && task.selection && !task.editor && task.units.every(unit => unit.state !== 'failed'));
  for (const task of finished.reverse()) {
    if (heldBytes() + needed <= originalsLimit) return;
    forgetRequest(task);
  }
}

function forgetRequest(task) {
  task.payload = undefined;
  task.request = undefined;
  task.promptFor = undefined;
  task.selection = undefined;
  for (const unit of task.units) unit.payload = undefined;
}

async function keepOriginal(selection) {
  const { crop, blend } = selection;
  const size = (crop.right - crop.left) * (crop.bottom - crop.top) * 4;
  makeRoom(size);
  if (!blend.align && !blend.colorMatch && !blend.grain && !blend.sharpness && !blend.smartEdge) return;
  if (heldBytes() + size > originalsLimit) return;
  selection.original = await core.executeAsModal(() => readOriginalCrop(selection), { commandName: 'InpaintKit: Đọc ảnh gốc' });
}

function overlapsActive({ id, bounds: a }) {
  return tasks.some(other => taskActive(other) && other.selection?.id === id &&
    a.left < other.selection.bounds.right && other.selection.bounds.left < a.right && a.top < other.selection.bounds.bottom && other.selection.bounds.top < a.bottom);
}

// Reads the document and the panel, then hands the work to the task list.
async function createImage(edit) {
  const instruction = (byId('prompt').value ?? '').trim();
  const selectionAction = edit ? activeSelectionAction : '';
  const fill = selectionAction === 'fill';
  const swap = selectionAction === 'swap';
  if (selectionAction === 'upscale') return createUpscale(instruction);
  if (!fill && !swap && !instruction) throw new Error(edit ? 'Nhập mô tả chỉnh sửa.' : 'Nhập mô tả ảnh.');
  if (tasks.filter(taskActive).length >= taskLimit) {
    throw new Error('Danh sách đã có ' + taskLimit + ' tác vụ chưa xong. Chờ bớt hoặc hủy một tác vụ.');
  }
  attachMentions(instruction, swap);
  const swapped = swap ? swapTargets(instruction, references).map(index => references[index].character) : [];
  if (!bridge) throw connectorMissing('Chưa tìm thấy thư mục Connector.');
  const session = await findSession();
  if (session.name !== connectedSession) await checkConnection(session);
  byId('prompt').blur?.();
  const context = Number(byId('context-amount').value) / 100;
  const maskAmount = Number(byId('mask-amount').value);
  if (edit) await ensureRgbDocument('Sửa vùng chọn');
  const task = {
    edit, title: edit ? selectionActionLabels[selectionAction] : 'Tạo ảnh mới', instruction, fill,
    provider: currentProvider(), providerLabel: providerName(),
    swap: swapped.length ? { name: swapped.join(', ') } : undefined,
    timing: { capture: 0, model: 0, import: 0 },
  };
  let payload;
  let warning = '';
  if (edit) {
    showStatus('Đang đọc vùng chọn…');
    // Let the panel render before Photoshop takes modal control to read pixels.
    await new Promise(resolve => setTimeout(resolve, 32));
    const captureStart = Date.now();
    const request = await buildEditRequest({ instruction, fill, swap, context, maskAmount });
    task.timing.capture = Date.now() - captureStart;
    task.selection = request.selection;
    task.promptFor = request.promptFor;
    await keepOriginal(task.selection);
    task.preview = 'data:image/jpeg;base64,' + request.payload.source;
    task.documentName = Array.from(app.documents).find(doc => doc.id === request.selection.id)?.name ?? '';
    const { crop } = request.selection;
    task.note = 'Vùng cắt ' + (crop.right - crop.left) + '×' + (crop.bottom - crop.top) + ' px · ngữ cảnh ' +
      Math.round(Math.min(context, request.selection.usedContext) * 100) + '% · mask ' + (maskAmount > 0 ? '+' : '') + maskAmount + ' px';
    payload = request.payload;
    if (task.provider === 'flow' && cropFrame.touchesWatermark({ coverage: task.selection.coverage, frame: task.selection.frame,
      crop: { width: crop.right - crop.left, height: crop.bottom - crop.top } })) {
      warning += ' ⚠ Vùng chọn phủ chỗ Flow đóng dấu ngôi sao (góc dưới phải ảnh gửi), dấu có thể dính vào kết quả.';
    }
    if (overlapsActive(task.selection)) {
      warning += ' ⚠ Vùng này chồng lên một tác vụ chưa xong, ảnh mới sẽ không thấy kết quả đó.';
    }
  } else {
    const ratioIndex = generationChoice['aspect-ratio'];
    const useCanvas = ratioIndex === aspectRatios.length;
    const placeIntoDocument = generationChoice['output-target'] === 1;
    if ((useCanvas || placeIntoDocument) && !app.documents.length) {
      throw new Error('Mở tài liệu Photoshop để dùng tỉ lệ canvas hoặc đặt Smart Object.');
    }
    const document = useCanvas || placeIntoDocument ? app.activeDocument : null;
    task.generation = {
      ratio: useCanvas ? [document.width, document.height] : aspectRatios[ratioIndex],
      exactRatio: !useCanvas, targetId: placeIntoDocument ? document.id : null,
    };
    task.documentName = placeIntoDocument ? document.name : '';
    const preset = selectedPreset;
    const bindings = characterBindings([...references]);
    task.promptFor = text => stylePresets.compose(text, preset) + bindings;
    payload = {
      prompt: task.promptFor(instruction),
      aspectRatio: task.generation.ratio ?? undefined,
    };
  }
  const attachments = await snapshotReferences();
  const roles = payload.referenceRoles ?? references.map(reference => reference.role ?? '');
  if ((payload.selectionGuide || payload.aspectRatio || roles.some(Boolean)) && !imageGuidance) {
    throw new Error('Dừng rồi mở lại Connector để dùng bản đồ vùng chọn, vai trò ref hoặc tỉ lệ ảnh.');
  }
  task.request = {
    type: 'image', ...payload, ...(roles.some(Boolean) ? { referenceRoles: roles } : {}),
    ...(attachments.length ? { references: attachments.map(file => file.name),
      files: Object.fromEntries(attachments.map(file => [file.name, file.bytes])) } : {}),
  };
  task.referenceNames = references.map(reference => reference.character ?? '');
  task.payload = { ...task.request, ...providerSettings() };
  addTask(task, edit ? variantChoice : 1);
  return 'Đã thêm tác vụ.' + warning;
}

// ---- Upscale: the area is drawn as overlapping tiles, all at once, and joined into one layer ----
const upscaleProviders = ['codex', 'chatgpt', 'flow'];
const overviewSide = 768;
const readAtOnce = 4096 * 4096; // pixels
// The original stays in memory until the tiles are back, 3 to 4 bytes a pixel, and joining needs as much again.
const upscaleAreaLimit = 50_000_000;

// Pixels of `area` as RGB, empty canvas in gray. alpha only when some of it is empty. A large area is read in
// bands, none larger than what a single edit reads at once.
async function readArea(doc, area) {
  const across = area.right - area.left;
  const count = across * (area.bottom - area.top);
  const rgb = new Uint8Array(count * 3).fill(128);
  const alpha = new Uint8Array(count);
  const band = Math.max(1, Math.floor(readAtOnce / across));
  let filled = 0;
  for (let top = area.top; top < area.bottom; top += band) {
    const { imageData, sourceBounds } = await imaging.getPixels({
      documentID: doc.id, sourceBounds: { ...area, top, bottom: Math.min(area.bottom, top + band) },
      colorSpace: 'RGB', colorProfile: profile, componentSize: 8, applyAlpha: false,
    });
    try {
      const { width, height, components } = imageData;
      if ((components !== 3 && components !== 4) || width !== sourceBounds.right - sourceBounds.left || height !== sourceBounds.bottom - sourceBounds.top) {
        throw new Error('Không đọc được dữ liệu RGB của ảnh.');
      }
      const source = await imageData.getData({ chunky: true });
      for (let y = 0, from = 0; y < height; y++) {
        let to = (sourceBounds.top - area.top + y) * across + sourceBounds.left - area.left;
        for (let x = 0; x < width; x++, from += components, to++) {
          const opacity = components === 4 ? source[from + 3] : 255;
          alpha[to] = opacity;
          if (opacity === 255) filled++;
          for (let c = 0; c < 3; c++) rgb[to * 3 + c] = Math.round((source[from + c] * opacity + 128 * (255 - opacity)) / 255);
        }
      }
    } finally {
      imageData.dispose();
    }
  }
  return { rgb, alpha: filled < count ? alpha : undefined };
}

async function encodeOverview(rgb, width, height) {
  const scale = Math.min(1, overviewSide / Math.max(width, height));
  const size = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  const imageData = await createImageData(shrinkPixels(rgb, width, height, 3, size.width, size.height), {
    ...size, components: 3, chunky: true, colorSpace: 'RGB', colorProfile: profile,
  });
  try {
    return new Uint8Array(await imaging.encodeImageData({ imageData, base64: false }));
  } finally {
    imageData.dispose();
  }
}

// What an upscale of the selection would cost, without reading any pixels; null when there is none to make.
// The number of pictures shown to the user is also the most that a run may take.
function quoteUpscale(choice) {
  const provider = currentProvider();
  if (!app.documents.length || !upscaleProviders.includes(provider)) return null;
  const doc = app.activeDocument;
  const selected = doc.selection.bounds;
  if (selected && selectionWarning(doc, selected)) return null;
  const grow = Math.max(0, Number(byId('mask-amount').value)) + 1;
  const plan = upscale.planTiles({
    doc: { width: doc.width, height: doc.height }, rule: ruleFor(provider), answerSide: modelSides(provider).answer, starred: provider === 'flow',
    area: selected ? {
      left: Math.max(0, selected.left - grow), top: Math.max(0, selected.top - grow),
      right: Math.min(doc.width, selected.right + grow), bottom: Math.min(doc.height, selected.bottom + grow),
    } : { left: 0, top: 0, right: doc.width, bottom: doc.height },
    most: upscale.tileLimits[choice],
  });
  const { width, height } = selectionSize(plan.covers);
  return { ...plan, count: plan.tiles.length, small: plan.single <= upscale.worthwhile, large: width * height > upscaleAreaLimit };
}

// The selection, or the whole canvas when nothing is selected, cut into tiles as they are sent.
// An error keeps only its text on the way out of Photoshop's modal state, so the step that helps goes around it.
async function captureUpscale(provider, maskAmount, keepSelection, most) {
  let help;
  return core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh cần upscale trong Photoshop.');
    const doc = app.activeDocument;
    if (!psTools.isRgb8(doc)) throw new Error('Upscale cần tài liệu RGB 8 bit.');
    const selected = doc.selection.bounds;
    let bounds = { left: 0, top: 0, right: doc.width, bottom: doc.height };
    let mask;
    if (selected) {
      const warning = selectionWarning(doc, selected);
      if (warning) throw new Error(warning);
      mask = await readSelectionMask(doc);
      const soft = maskExtent(mask) ?? selected;
      // One empty pixel around the selection: shrinking and softening measure from there.
      const grow = Math.max(0, maskAmount) + 1;
      bounds = {
        left: Math.max(0, Math.min(selected.left, soft.left) - grow), top: Math.max(0, Math.min(selected.top, soft.top) - grow),
        right: Math.min(doc.width, Math.max(selected.right, soft.right) + grow), bottom: Math.min(doc.height, Math.max(selected.bottom, soft.bottom) + grow),
      };
    }
    const { width, height } = selectionSize(bounds);
    const { answer } = modelSides(provider);
    const plan = upscale.planTiles({
      doc: { width: doc.width, height: doc.height }, area: bounds, rule: ruleFor(provider), answerSide: answer, starred: provider === 'flow', most,
    });
    if (plan.single <= upscale.worthwhile) {
      const factor = Math.max(2, Math.min(4, Math.ceil(1.5 / plan.single)));
      help = { label: 'Tạo bản sao ×' + factor, onClick: () => run(() => enlargedCopy(doc.id, selected ? { left: selected.left, top: selected.top, right: selected.right, bottom: selected.bottom } : null, factor)) };
      throw new Error('Vùng ' + width + '×' + height + ' px đã vừa một ảnh của ' + providerName(provider) +
        ', chia ô không nét hơn. Tạo bản sao phóng to ×' + factor + ' (gộp layer, giữ nguyên file gốc) rồi chạy Upscale trên đó, hoặc chọn vùng lớn hơn.');
    }
    const area = plan.covers;
    const across = area.right - area.left;
    const down = area.bottom - area.top;
    if (across * down > upscaleAreaLimit) {
      throw new Error('Vùng upscale quá lớn (' + width + '×' + height + ' px; tối đa khoảng 50 triệu điểm ảnh, ví dụ 8600×5800). Chia thành vài vùng chọn nhỏ hơn.');
    }
    let coverage = new Uint8Array(width * height).fill(255);
    if (mask) {
      coverage = maskForCrop({ crop: bounds, ...mask });
      morphMask(coverage, width, height, maskAmount);
      if (!coverage.some(Boolean)) throw new Error('Vùng chọn trống sau khi thu nhỏ mask.');
    }
    const { rgb, alpha } = await readArea(doc, area);
    const { width: frameWidth, height: frameHeight } = plan.frame;
    const tiles = [];
    for (const crop of plan.tiles) {
      const size = { width: crop.right - crop.left, height: crop.bottom - crop.top };
      const out = cropFrame.sentSize({ frame: plan.frame, crop: size }, answer);
      const sent = await encodeFrame({
        rgb: shrinkPixels(upscale.cut(rgb, 3, area, crop), size.width, size.height, 3, out.width, out.height), width: out.width, height: out.height,
      }, out.outerWidth, out.outerHeight);
      tiles.push({ crop, sent });
    }
    const overview = await encodeOverview(rgb, across, down);
    if (keepSelection && selected) await saveSelectionChannel(doc);
    return {
      id: doc.id, width: doc.width, height: doc.height, bounds, crop: bounds, area, coverage, transparency: alpha,
      original: { data: rgb, components: 3 }, plan, tiles, overview, frame: { width: frameWidth, height: frameHeight }, name: doc.name,
      soften: mask && byId('edge-blend').checked ? Math.min(24, Math.floor(Math.min(width, height) * 0.035)) : 0,
    };
  }, { commandName: 'InpaintKit: Đọc vùng upscale' }).catch(error => {
    throw help ? Object.assign(new Error(errorMessage(error)), { action: help }) : error;
  });
}


const copyAreaLimit = 100_000_000; // pixels; a larger copy takes gigabytes, so only the part around the selection is copied

async function enlargedCopy(documentId, bounds, factor) {
  let cropped = false;
  await core.executeAsModal(async () => {
    const doc = Array.from(app.documents).find(item => item.id === documentId);
    if (!doc) throw new Error('Tài liệu gốc đã đóng.');
    app.activeDocument = doc;
    const copy = await doc.duplicate(doc.name.replace(/\.[^.]+$/, '') + ' ×' + factor, true);
    app.activeDocument = copy;
    if (bounds && copy.width * copy.height * factor * factor > copyAreaLimit) {
      const rim = Math.ceil(Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) * 0.2);
      const part = {
        left: Math.max(0, bounds.left - rim), top: Math.max(0, bounds.top - rim),
        right: Math.min(copy.width, bounds.right + rim), bottom: Math.min(copy.height, bounds.bottom + rim),
      };
      await copy.crop(part);
      bounds = { left: bounds.left - part.left, top: bounds.top - part.top, right: bounds.right - part.left, bottom: bounds.bottom - part.top };
      cropped = true;
    }
    await copy.resizeImage(copy.width * factor, copy.height * factor);
    // A selection comes back as its box; its exact outline stays in the original document.
    if (bounds) {
      await copy.selection.selectRectangle({
        left: bounds.left * factor, top: bounds.top * factor, right: bounds.right * factor, bottom: bounds.bottom * factor,
      }, constants.SelectionType.REPLACE, 0);
    }
  }, { commandName: 'InpaintKit: Tạo bản sao phóng to' });
  return '✓ Đã tạo bản sao ×' + factor + (cropped ? ' của phần quanh vùng chọn (cả ảnh thì quá lớn)' : '') + (bounds ? ' và chọn khung chữ nhật quanh vùng cũ' : '') + '. Bấm Upscale để vẽ thêm chi tiết.';
}

function upscalePrompt(selection, tile, provider, note, overview, refs) {
  const { frame, plan } = selection;
  let text = framePrompt({ frame, sent: tile.sent }, provider);
  if (tile.sent.padded) text += 'Any flat solid-color padding bars are alignment guides: keep them in place and do not edit them. ';
  text += 'This is a faithful detail enhancement, not a redesign. Attachment 1 is one of ' + plan.tiles.length +
    ' overlapping tiles of a larger picture and will be joined with its neighbours, so every contour, face, hand, letter and object must stay exactly ' +
    'where it is, with the same shape, size, expression and identity. Redraw attachment 1 at full output resolution: crisp edges, and fine texture ' +
    'that suits each material and the original medium (photo, painting or line art). Remove blur and compression artifacts. ' +
    'Do not add, remove, move or replace anything. Do not change colors, contrast, lighting or depth of field; areas that are out of focus on purpose stay so. ' +
    'Objects cut by the border stay cut at the same place. ';
  if (overview) {
    text += 'Reference 1 is a small overview of the larger picture, only for understanding what attachment 1 shows. Never return the overview or its framing. ';
  }
  if (note) text += 'Extra wish for the texture and detail, within these limits: ' + note;
  // The overview comes before the user's own references.
  return text + characterBindings(overview ? [{}, ...refs] : refs);
}

// Everything that is sent for each tile; the preview shows the result of this same function.
async function buildUpscale(note, keepSelection) {
  const provider = currentProvider();
  if (!upscaleProviders.includes(provider)) throw new Error('Upscale chạy với Codex, ChatGPT hoặc Flow. Đổi model rồi chạy lại.');
  const refs = [...references];
  const attachments = await snapshotReferences();
  let selection;
  try {
    const quote = quoteUpscale(upscaleChoice);
    selection = await captureUpscale(provider, Number(byId('mask-amount').value), keepSelection, quote?.count ?? upscale.tileLimits[upscaleChoice]);
  } catch (error) {
    if (error?.action) throw error;
    throw new Error('Không đọc được vùng upscale: ' + errorMessage(error), { cause: error });
  }
  const { overview, frame, tiles } = selection;
  selection.overview = undefined;
  const withOverview = attachments.length < maxReferences;
  const files = [...(withOverview ? [{ name: 'ref-1.jpg', bytes: overview }] : []), ...attachments]
    .map(({ name, bytes }, index) => ({ name: 'ref-' + (index + 1) + name.slice(name.lastIndexOf('.')), bytes })); // the Connector wants them numbered
  const roles = [...(withOverview ? [''] : []), ...refs.map(ref => ref.role ?? '')];
  const payloads = tiles.map(tile => ({
    type: 'image', ...framePayload({ sent: tile.sent, frame }, provider),
    prompt: upscalePrompt(selection, tile, provider, note, withOverview, refs),
    ...(files.length ? { references: files.map(file => file.name), files: Object.fromEntries(files.map(file => [file.name, file.bytes])) } : {}),
    ...(roles.some(Boolean) ? { referenceRoles: roles } : {}),
    ...providerSettings(provider),
  }));
  return { provider, selection, payloads, refs };
}

function describeUpscale({ plan, bounds }) {
  const { width, height } = selectionSize(bounds);
  return 'vùng ' + width + '×' + height + ' px · ' + plan.columns + '×' + plan.rows + ' ô · phóng ' + times(plan.single) + ' → ' + times(plan.enlarged);
}

async function showUpscalePreview() {
  const { selection, refs } = await buildUpscale((byId('prompt').value ?? '').trim(), false);
  listSendImages([
    ...selection.tiles.map(({ sent }, index) => ({ src: 'data:image/jpeg;base64,' + sent.source, label: 'Ô ' + (index + 1) })),
    ...refs.map((ref, index) => ({ src: ref.preview, label: 'Tham chiếu ' + (index + 1) + ': ' + ref.name })),
  ]);
  const { sent } = selection.tiles[0];
  byId('send-preview-info').textContent = 'Upscale · ' + describeUpscale(selection) + ' · mỗi ô gửi ở ' + sent.outerWidth + '×' + sent.outerHeight +
    ' px kèm ảnh thu nhỏ toàn vùng và ảnh tham chiếu · tốn ' + selection.tiles.length + ' lượt ảnh.';
  byId('send-preview').hidden = false;
  return '';
}

async function createUpscale(note) {
  if (tasks.filter(taskActive).length >= taskLimit) {
    throw new Error('Danh sách đã có ' + taskLimit + ' tác vụ chưa xong. Chờ bớt hoặc hủy một tác vụ.');
  }
  if (!bridge) throw connectorMissing('Chưa tìm thấy thư mục Connector.');
  const session = await findSession();
  if (session.name !== connectedSession) await checkConnection(session);
  byId('prompt').blur?.();
  await ensureRgbDocument('Upscale');
  showStatus('Đang đọc vùng upscale…');
  await new Promise(resolve => setTimeout(resolve, 32));
  const start = Date.now();
  const { provider, selection, payloads } = await buildUpscale(note, true);
  const task = {
    edit: true, upscale: true, title: selectionActionLabels.upscale, instruction: note, provider, providerLabel: providerName(provider),
    selection, documentName: selection.name, preview: 'data:image/jpeg;base64,' + payloads[0].source,
    note: 'Upscale ' + upscaleChoices[upscaleChoice] + ' · ' + describeUpscale(selection), timing: { capture: Date.now() - start, model: 0, import: 0 },
  };
  for (const tile of selection.tiles) tile.sent = { ...tile.sent, source: undefined }; // the requests hold the pictures now
  makeRoom(selection.original.data.length + selection.coverage.length);
  if (heldBytes() + selection.original.data.length > originalsLimit) throw new Error('Các tác vụ đang chờ giữ quá nhiều ảnh lớn. Chờ bớt rồi chạy lại.');
  const overlapping = overlapsActive(task.selection);
  addTask(task, payloads.length, payloads);
  return 'Đã thêm Upscale ' + payloads.length + ' ô (' + payloads.length + ' lượt ảnh).' +
    (overlapping ? ' ⚠ Vùng này chồng lên một tác vụ chưa xong; Upscale sẽ không thấy kết quả đó và có thể che mất nó.' : '') +
    (selection.plan.enlarged >= softEnlargement ? ' ⚠ Vùng rất lớn nên mỗi ô vẫn phải phóng ' + times(selection.plan.enlarged) + '; chọn ' +
      (upscaleChoice === 'saving' ? 'Nét nhất hoặc ' : '') + 'vùng nhỏ hơn sẽ nét hơn.' : '');
}

// Once every tile is here they are joined in one go. A tile that does not fit is asked for again alone.
function joinWhenReady(task) {
  if (!task.units.every(unit => unit.state === 'ready')) return;
  for (const unit of task.units) Object.assign(unit, { state: 'importing', stage: 'Chờ đến lượt ghép ô…' });
  const stage = text => { for (const unit of task.units) unit.stage = text; };
  whenPhotoshopFree(async () => {
    const start = Date.now();
    stage('Đang ghép ' + task.units.length + ' ô…');
    renderTasks();
    const result = await importTiles(task, () => stage('Photoshop đang bận, sẽ tự thử lại…'));
    task.units.forEach((unit, index) => Object.assign(unit, {
      state: 'done', bytes: undefined, payload: undefined, placedAt: Date.now(), importMs: Date.now() - start,
      result: index ? { message: 'đã ghép' } : result,
    }));
  }).catch(error => {
    console.error('[TTPQ AI Studio]', error);
    task.units.forEach((unit, index) => {
      if (!error.tiles) Object.assign(unit, { state: 'failed', error });
      else if (error.tiles.includes(index)) Object.assign(unit, { state: 'failed', error, bytes: undefined });
      else unit.state = 'ready';
    });
  }).then(() => settleTask(task)).then(renderTasks);
}

const isBetween = (value, from, to) => value >= from && value < to;

// The answer in document `result`, resized to `box` and put into the tile. What it does not reach is flagged
// and filled from the original. box and crop are in document pixels.
async function tilePixels(result, box, crop, before) {
  const { width: boxWidth, height: boxHeight } = selectionSize(box);
  if (result.width !== boxWidth || result.height !== boxHeight) await result.resizeImage(boxWidth, boxHeight);
  const { width, height } = selectionSize(crop);
  const part = {
    left: Math.max(crop.left, box.left), top: Math.max(crop.top, box.top), right: Math.min(crop.right, box.right), bottom: Math.min(crop.bottom, box.bottom),
  };
  const size = selectionSize(part);
  if (size.width < 1 || size.height < 1) return null;
  const { imageData } = await imaging.getPixels({
    documentID: result.id,
    sourceBounds: { left: part.left - box.left, top: part.top - box.top, right: part.right - box.left, bottom: part.bottom - box.top },
    colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
  });
  try {
    const { components } = imageData;
    if (imageData.width !== size.width || imageData.height !== size.height || (components !== 3 && components !== 4)) return null;
    const source = await imageData.getData({ chunky: true });
    const rgb = before.slice();
    const flags = new Uint8Array(width * height).fill(upscale.missing);
    for (let y = 0, from = 0; y < size.height; y++) {
      let to = (part.top - crop.top + y) * width + part.left - crop.left;
      for (let x = 0; x < size.width; x++, from += components, to++) {
        flags[to] = upscale.good;
        rgb[to * 3] = source[from]; rgb[to * 3 + 1] = source[from + 1]; rgb[to * 3 + 2] = source[from + 2];
      }
    }
    return { rgb, flags };
  } finally {
    imageData.dispose();
  }
}

// Where an answer lies that does not have the frame it was asked for, in document pixels; null when it is lost.
async function fitTile(result, box, { area, original }) {
  const { imageData } = await imaging.getPixels({
    documentID: result.id, sourceBounds: { left: 0, top: 0, right: result.width, bottom: result.height },
    colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
  });
  try {
    const { width, height, components } = imageData;
    const found = upscale.fitAnswer({ data: await imageData.getData({ chunky: true }), components, width, height },
      { ...original, width: area.right - area.left, height: area.bottom - area.top },
      { left: box.left - area.left, top: box.top - area.top, right: box.right - area.left, bottom: box.bottom - area.top });
    return found && {
      left: found.left + area.left, top: found.top + area.top, right: found.right + area.left, bottom: found.bottom + area.top,
    };
  } finally {
    imageData.dispose();
  }
}

// One tile as it came back: at document size, lined up with the original and in its tones; null when it
// shows something else.
async function readTile(folder, unit, tile, selection, provider) {
  const { frame, area, original } = selection;
  const { crop, sent } = tile;
  const { width, height } = selectionSize(crop);
  const head = new Uint8Array(unit.bytes, 0, 2);
  const file = await folder.createFile('inpaintkit-tile-' + Date.now() + '-' + Math.random().toString(36).slice(2) + (head[0] === 0xff && head[1] === 0xd8 ? '.jpg' : '.png'));
  let result;
  try {
    await file.write(unit.bytes, { format: formats.binary });
    result = await app.open(file);
    const before = upscale.cut(original.data, 3, area, crop);
    const left = crop.left - Math.min(frame.width - width, Math.round(sent.left * frame.width / sent.outerWidth));
    const top = crop.top - Math.min(frame.height - height, Math.round(sent.top * frame.height / sent.outerHeight));
    const asked = { left, top, right: left + frame.width, bottom: top + frame.height };
    // Models often keep the scene but not the shape, so that is measured before a paid picture is refused.
    const shaped = cropFrame.sameShape(result, frame);
    let picture = null;
    for (const fitted of shaped ? [false, true] : [true]) {
      // Plain sky cannot be measured, and a small stretch does not show in it either.
      const box = !fitted ? asked : await fitTile(result, asked, selection) ??
        (upscale.likeness(before, before, width, height) === null ? asked : null);
      const pixels = box && await tilePixels(result, box, crop, before);
      if (!pixels) continue;
      const { rgb, flags } = pixels;
      // Nothing is marked as edited: the whole tile should show what the original shows.
      const { rgba, report } = colorMatch.harmonize({
        width, height, coverage: new Uint8Array(width * height), original: { data: before, components: 3 },
        rendered: { data: rgb, components: 3 }, options: { align: true, colorMatch: true },
      });
      if (report.misaligned) continue;
      if ((upscale.likeness(rgb, before, width, height) ?? 1) < upscale.surelyFits) continue;
      for (let i = 0; i < flags.length; i++) {
        if (rgba[i * 4 + 3] < 255) flags[i] = upscale.missing;
        for (let c = 0; c < 3; c++) rgb[i * 3 + c] = flags[i] ? before[i * 3 + c] : rgba[i * 4 + c];
      }
      // Before the tones are locked: those of the original over other things would only smear.
      const restored = upscale.restoreRedrawn(rgb, before, width, height, flags);
      if (restored > upscale.mostRedrawn) continue;
      upscale.lockTones(rgb, before, width, height);
      if (provider === 'flow') {
        const { width: across, height: down } = selectionSize(box);
        const mark = cropFrame.watermarkBox({ frame: { width: across, height: down }, crop: { width: across, height: down } });
        for (let y = 0; y < height; y++) {
          if (!isBetween(crop.top + y - box.top, mark.top, mark.bottom)) continue;
          const from = Math.max(0, mark.left + box.left - crop.left), to = Math.min(width, mark.right + box.left - crop.left);
          if (to > from) flags.fill(upscale.star, y * width + from, y * width + to);
        }
      }
      picture = { ...crop, rgb, flags, restored: restored > 0 };
      break;
    }
    return picture;
  } finally {
    if (result) {
      app.activeDocument = result;
      await result.closeWithoutSaving();
    }
    await file.delete();
  }
}

async function importTiles(task, onWait) {
  const { selection, provider, units } = task;
  const folder = await localFileSystem.getTemporaryFolder();
  let lost = [];
  return modalWhenFree(async context => {
    const target = Array.from(app.documents).find(doc => doc.id === selection.id);
    if (!target || target.width !== selection.width || target.height !== selection.height) throw new Error('Tài liệu gốc đã đóng hoặc đổi kích thước.');
    if (!psTools.isRgb8(target)) throw new Error('Tài liệu gốc không còn là RGB 8 bit.');
    const before = app.activeDocument?.id;
    let pixels;
    let mask;
    try {
      const joiner = upscale.tileJoiner(selection.plan);
      let joined = null;
      lost = [];
      const restored = [];
      for (const [index, tile] of selection.tiles.entries()) {
        const picture = await readTile(folder, units[index], tile, selection, provider);
        if (picture?.restored) restored.push(index + 1);
        if (!picture) lost.push(index);
        else if (!lost.length) joined = joiner.add(picture); // after a lost one the rest is only checked
      }
      if (lost.length) {
        throw new Error('Ô ' + lost.map(index => index + 1).join(', ') + ' vẽ khác ảnh gốc quá nhiều nên không ghép được.' +
          (lost.length < units.length ? ' Các ô khác được giữ; bấm ↻ để chỉ chạy lại ô này.' : ' Bấm ↻ để chạy lại.'));
      }
      const { bounds, area, transparency } = selection;
      const width = bounds.right - bounds.left;
      const height = bounds.bottom - bounds.top;
      const coverage = selection.coverage.slice();
      const flags = upscale.cut(joined.flags, 1, joined, bounds);
      const starred = flags.some((flag, index) => flag === upscale.star && coverage[index]);
      softenEdges(coverage, width, height, selection.soften);
      if (transparency) {
        const alpha = upscale.cut(transparency, 1, area, bounds);
        for (let index = 0; index < coverage.length; index++) coverage[index] = Math.round(coverage[index] * alpha[index] / 255);
      }
      pixels = await createImageData(upscale.cut(joined.rgb, 3, joined, bounds), {
        width, height, components: 3, chunky: true, colorSpace: 'RGB', colorProfile: profile,
      });
      mask = await createImageData(coverage, { width, height, components: 1, colorSpace: 'Grayscale', colorProfile: 'Gray Gamma 2.2' });
      app.activeDocument = target;
      const layerId = await addMaskedLayer(context, target, {
        history: 'InpaintKit: Upscale', name: 'InpaintKit · Upscale', imageData: pixels, mask, bounds,
      });
      return {
        layerId, message: 'Đã ghép ' + units.length + ' ô thành một layer có mask.' +
          (restored.length ? ' Ô ' + restored.join(', ') + ' có chỗ model vẽ lệch nên giữ nguyên ảnh gốc ở đó.' : '') +
          (starred ? ' ⚠ Góc dưới phải có thể dính dấu ngôi sao của Flow.' : '') + ' Giảm Opacity của layer nếu chi tiết quá gắt.',
      };
    } finally {
      pixels?.dispose();
      mask?.dispose();
      activateDocument(before);
    }
  }, 'InpaintKit: Ghép upscale', onWait).catch(error => {
    throw lost.length ? Object.assign(new Error(errorMessage(error)), { tiles: lost }) : error;
  });
}

// ---- "✨ Tối ưu prompt": Codex turns a short wish into a clear description, shown in the box before anything runs ----
// button starts and stops it; result is the line under the field with Codex's note and the way back.
// gather() returns what Codex should look at; it runs after the wish was read.
function createRewriter({ field, button, result, gather, grow }) {
  const label = button.textContent;
  let state; // { original, rewritten, note, shown }
  let working = false;

  function paint() {
    syncPromptHint();
    result.textContent = '';
    result.hidden = !state;
    if (!state) return;
    const original = state.shown === 'original';
    result.appendChild(el('p', { class: 'hint' }, original ? 'Đang dùng câu gốc.' : state.note || 'Đã tối ưu. Xem lại rồi chạy.'));
    const back = el('sp-action-button', { class: 'chip', title: original ? 'Dùng lại bản Codex viết' : 'Quay về câu bạn đã gõ' },
      original ? '↪ Bản tối ưu' : '↩ Câu gốc');
    back.addEventListener('click', () => {
      // Changes made by hand stay with the version they were made in.
      state[state.shown] = field.value ?? '';
      state.shown = original ? 'rewritten' : 'original';
      field.value = state[state.shown];
      paint();
    });
    result.appendChild(back);
  }

  function reset() {
    if (!state) return;
    state = undefined;
    grow?.(null);
    paint();
  }

  function use(original, reply) {
    state = { original, rewritten: reply.prompt, note: reply.understood ?? '', shown: 'rewritten' };
    field.value = reply.prompt;
    grow?.(reply.prompt);
    paint();
  }

  async function rewrite() {
    const typed = field.value ?? '';
    const wish = typed.trim();
    if (!wish) throw new Error('Gõ vài chữ về điều bạn muốn trước, ví dụ "cho áo đẹp hơn".');
    if (!bridge) throw connectorMissing('Chưa tìm thấy thư mục Connector.');
    const session = await findSession();
    if (session.name !== connectedSession || !account?.rewrite) await checkConnection(session);
    if (!account?.rewrite) throw new Error('Connector chưa hỗ trợ Tối ưu prompt. Cập nhật trong Cài đặt → Hệ thống.');
    if (account.auth !== 'chatgpt') {
      const error = new Error('Tối ưu prompt dùng Codex, cần đăng nhập ChatGPT trước.');
      error.needsLogin = true;
      throw error;
    }
    cancelRequested = false;
    showStatus('Codex đang xem ảnh và viết lại…');
    let reply;
    try {
      const request = await gather();
      if (cancelRequested) return 'Đã dừng. Câu của bạn vẫn giữ nguyên.';
      reply = await call({ type: 'rewrite', text: wish, ...request }, session);
    } catch (error) {
      if (cancelRequested) return 'Đã dừng. Câu của bạn vẫn giữ nguyên.';
      throw error;
    }
    if (field.value !== typed) {
      const now = field.value ?? '';
      return { text: 'Bạn đã sửa mô tả trong lúc chờ nên panel giữ câu của bạn.', action: { label: 'Dùng bản tối ưu', onClick: () => { use(now, reply); showStatus(''); } } };
    }
    use(typed, reply);
    return '';
  }

  button.addEventListener('click', () => {
    if (working) {
      cancelRequested = true;
      void requestCancel();
      return;
    }
    if (busy) return;
    working = true;
    button.textContent = 'Dừng';
    void run(rewrite).finally(() => {
      working = false;
      button.textContent = label;
    });
  });
  return { reset };
}

// A Connector from before 0.12.3 does not know the swap mode.
function rewriteMode(action) {
  return action === 'swap' ? (account?.rewriteSwap ? 'swap' : 'edit') : action === 'fill' ? 'fill' : 'edit';
}

async function gatherForRewrite() {
  swapAuto = false; // the new wording must not switch the mode off again
  attachMentions((byId('prompt').value ?? '').trim(), activeSelectionAction === 'swap');
  const attachments = await snapshotReferences();
  const request = {
    mode: !editMode ? 'generate' : rewriteMode(activeSelectionAction),
    referenceRoles: references.map(reference => reference.role ?? ''),
    referenceNames: references.map(reference => reference.character ?? ''),
    references: attachments.map(file => file.name),
    files: Object.fromEntries(attachments.map(file => [file.name, file.bytes])),
  };
  if (!editMode) return request;
  await ensureRgbDocument('Tối ưu prompt');
  let selection;
  try {
    // The map is always sent: "cái này" only makes sense together with it.
    selection = await captureSelection({
      withGuide: true, context: Number(byId('context-amount').value) / 100,
      maskAmount: Number(byId('mask-amount').value), keepSelection: false,
    });
  } catch (error) {
    throw new Error('Không đọc được vùng chọn: ' + errorMessage(error), { cause: error });
  }
  return { ...request, source: selection.sent.source, selectionGuide: selection.guide };
}

// The pictures of a task as they were sent the first time.
function rewriteRequestOf(task) {
  const { source, selectionGuide, references: names = [], referenceRoles, files } = task.request;
  return {
    mode: !task.edit ? 'generate' : rewriteMode(task.fill ? 'fill' : task.swap ? 'swap' : ''),
    ...(source ? { source, ...(selectionGuide ? { selectionGuide } : {}) } : {}),
    references: names, files, referenceNames: task.referenceNames ?? [],
    ...(referenceRoles ? { referenceRoles } : {}),
  };
}

// ---- Task list: several images at once, each with its own copy of the request ----
// A task is one press of the run button; each variant in it is a unit with its own state:
//   queued, running (with the model), importing (has bytes, waiting for or using Photoshop),
//   done, failed (keeps bytes when only the import failed), cancelled
// The units of an upscale are its tiles; "ready" is a tile that waits for the others to be joined with.
const taskLimit = 8;
const finishedTaskLimit = 5;
let tasks = [];
let taskCounter = 0;
let importing = false;
let importQueue = Promise.resolve();
let waitingForTasks = 0;
let exclusiveRunning = 0;

function unitActive(unit) {
  return unit.state === 'queued' || unit.state === 'running' || unit.state === 'importing';
}

function taskActive(task) {
  return !task.settled;
}

function unitLimit(provider) {
  // Connectors from before 0.9 run one job at a time.
  return account?.parallelImages?.[provider] ?? (account?.parallelImages ? 1 : 0);
}

// payloads: for an upscale, what each tile sends.
function addTask(task, count, payloads) {
  task.id = ++taskCounter;
  task.addedAt = Date.now();
  task.units = Array.from({ length: count }, (_, index) => ({ state: 'queued', stage: '', payload: payloads?.[index] }));
  task.settled = false;
  buildTaskCard(task);
  tasks.unshift(task);
  if (!selectedTask?.editor) selectedTask = task;
  pumpTasks();
}

// Start whatever fits, oldest task first.
function pumpTasks() {
  if (exclusiveRunning) return renderTasks();
  const running = tasks.flatMap(task => task.units.filter(unit => unit.state === 'running').map(() => task.provider));
  for (const task of [...tasks].reverse()) {
    for (const unit of task.units) {
      if (unit.state !== 'queued') continue;
      const limit = unitLimit(task.provider);
      const used = limit ? running.filter(provider => provider === task.provider).length : running.length;
      if (used >= (limit || 1)) continue;
      // Flow draws up to four variants in one run, so the request is prepared and sent only once.
      const batch = task.provider === 'flow' && !task.upscale ? task.units.filter(item => item.state === 'queued').slice(0, 4) : [unit];
      for (const item of batch) {
        running.push(task.provider);
        item.state = 'running';
      }
      runUnits(task, batch).catch(error => console.error('[TTPQ AI Studio]', error));
    }
  }
  renderTasks();
}

// What a task is waiting for the user to do in TTPQ's Chrome window. It goes on by itself afterwards.
const userSteps = {
  allow: '⏸ Chờ bạn bấm Allow trong cửa sổ Chrome của TTPQ',
  verify: '⏸ Chờ bạn xác minh trong cửa sổ Chrome của TTPQ',
  rights: '⏸ Chờ bạn xác nhận quyền dùng ảnh trong cửa sổ Chrome của TTPQ',
  project: '⏸ Chờ bạn mở một dự án mới trong cửa sổ Flow',
  question: '⏸ Chờ bạn trả lời Flow trong cửa sổ Chrome của TTPQ',
};

async function runUnits(task, units) {
  const now = Date.now();
  task.startedAt ??= now;
  for (const unit of units) Object.assign(unit, { startedAt: now, stage: 'Đang gửi yêu cầu…', waiting: false, error: undefined });
  // Units of one run are only ever cancelled together.
  const [lead] = units;
  try {
    const payload = task.upscale ? lead.payload : task.provider === 'flow' ? { ...task.payload, count: units.length } : task.payload;
    const result = await call(payload, undefined, {
      onJob(job) {
        lead.job = job;
        if (lead.cancelled) markCancelled(lead);
      },
      onPoll(names) {
        if (lead.cancelled) return;
        const wait = [...names].find(name => name.startsWith('wait-'));
        const retries = [...names].filter(name => name.startsWith('retry-')).length;
        const stage = wait ? userSteps[wait.slice(5)] ?? userSteps.question
          : names.has('delivering') ? 'Đang nhận ảnh…'
          : names.has('submitted') ? task.providerLabel + (names.has('slow') ? ' đang vẽ… (không ở Instant nên chậm hơn)' : ' đang vẽ…')
          : names.has('connecting') ? ({ antigravity: 'Đang kết nối Antigravity…', flow: retries ? 'Flow chưa sẵn sàng, đang tự thử lại lần ' + retries + '…' : 'Đang đưa Flow về màn sẵn sàng…', chatgpt: 'Đang gửi ảnh vào ChatGPT…' }[task.provider] ?? 'Đang kết nối Codex…')
          : 'Đang chờ Connector…';
        // Only the user can go on from here, so the task comes forward; a form being filled in stays.
        if (wait && !lead.waiting && !selectedTask?.editor) selectedTask = task;
        for (const unit of units) Object.assign(unit, { stage, waiting: Boolean(wait) });
      },
    });
    const images = Array.isArray(result) ? result : [result];
    units.forEach((unit, index) => {
      unit.modelMs = Date.now() - now;
      unit.bytes = images[index];
      unit.state = unit.cancelled ? 'cancelled' : !unit.bytes ? 'failed' : task.upscale ? 'ready' : 'importing';
      if (unit.state === 'failed') unit.error = new Error('Flow chỉ trả ' + images.length + '/' + units.length + ' ảnh.');
    });
  } catch (error) {
    if (!lead.cancelled) console.error('[TTPQ AI Studio]', error);
    for (const unit of units) {
      unit.state = unit.cancelled ? 'cancelled' : 'failed';
      unit.error = error;
    }
  } finally {
    lead.job = undefined;
  }
  for (const unit of units) if (unit.state === 'importing') queueImport(task, unit);
  if (task.upscale) joinWhenReady(task);
  settleTask(task);
  pumpTasks();
}

// Photoshop does one thing at a time, so results are placed one by one, and never in the
// middle of something the user started from the panel.
function whenPhotoshopFree(work) {
  const turn = importQueue.then(async () => {
    while (busy && !waitingForTasks) await new Promise(resolve => setTimeout(resolve, 150));
    importing = true;
    try {
      return await work();
    } finally {
      importing = false;
    }
  });
  importQueue = turn.catch(() => {});
  return turn;
}

function queueImport(task, unit, separately = false) {
  unit.state = 'importing';
  unit.stage = 'Chờ đến lượt đưa vào Photoshop…';
  whenPhotoshopFree(async () => {
    const start = Date.now();
    unit.stage = 'Đang đưa vào Photoshop…';
    renderTasks();
    const onWait = () => { unit.stage = 'Photoshop đang bận, sẽ tự thử lại…'; };
    const number = task.units.indexOf(unit) + 1;
    const result = separately ? await importImage(unit.bytes, null, { ratio: null, targetId: null, onWait })
      : task.edit ? await importImage(unit.bytes, task.selection, {
        layerName: 'InpaintKit · ' + (task.compared ? task.providerLabel + ' · ' : '') + (task.units.length > 1 ? 'Biến thể ' + number : task.title), onWait,
      }) : await importImage(unit.bytes, null, { ...task.generation, onWait });
    unit.result = typeof result === 'string' ? { message: result } : result;
    unit.placedAt = Date.now();
    unit.importMs = unit.placedAt - start;
    unit.state = 'done';
    unit.bytes = undefined;
  }).catch(error => {
    console.error('[TTPQ AI Studio]', error);
    unit.state = 'failed';
    unit.error = error;
  }).then(() => settleTask(task)).then(renderTasks);
}

async function settleTask(task) {
  if (task.settled || task.settling || task.units.some(unitActive)) return;
  task.settling = true;
  const done = task.units.filter(unit => unit.state === 'done');
  const layers = done.filter(unit => unit.result.layerId != null && !unit.grouped)
    .sort((a, b) => a.placedAt - b.placedAt);
  if (layers.length > 1) {
    layers.forEach(unit => { unit.grouped = true; });
    await whenPhotoshopFree(() => groupVariants(task.selection.id, layers.map(unit => unit.result.layerId)))
      .catch(error => console.error('[TTPQ AI Studio] Không gom được biến thể:', error));
  }
  task.settling = false;
  task.settled = true;
  task.duration = Date.now() - (task.startedAt ?? task.addedAt);
  if (done.length && !task.remembered) {
    task.remembered = true;
    rememberRun(task.instruction, task.edit, task.duration, task.fill ? 'fill' : task.swap ? 'swap' : task.upscale ? 'upscale' : '');
  }
  const last = task.units.filter(unit => unit.error && unit.state === 'failed').pop();
  task.failure = last ? errorAction(last.error) : undefined;
  // A failure needs a decision, so it comes forward; a form being filled in stays.
  if (last && !selectedTask?.editor) selectedTask = task;
  makeRoom(0);
  const finished = tasks.filter(item => item.settled && !item.editor);
  for (const old of finished.slice(finishedTaskLimit)) removeTask(old);
  renderTasks();
}

function retryTask(task) {
  for (const unit of task.units) {
    if (unit.state !== 'failed' && !(task.upscale && unit.state === 'cancelled')) continue;
    if (unit.bytes && task.upscale) Object.assign(unit, { state: 'ready', error: undefined });
    else if (unit.bytes) queueImport(task, unit);
    else Object.assign(unit, { state: 'queued', stage: '', cancelled: false, error: undefined });
  }
  task.startedAt = undefined;
  task.settled = false;
  if (task.upscale) joinWhenReady(task);
  pumpTasks();
}

// ---- Run a task again on the same area, with other words or other models ----
function openRerun(task) {
  const field = el('textarea', { class: 'rerun-prompt', maxlength: '2400', 'aria-label': 'Mô tả cho lượt chạy lại' });
  field.value = task.instruction;
  const choices = providerChoices();
  const chosen = new Set([choices.some(choice => choice.id === task.provider) ? task.provider : currentProvider()]);
  let count = task.edit ? task.units.length : 1;
  const models = el('div', { class: 'seg-group', role: 'group', 'aria-label': 'Model chạy lại' });
  const counts = el('div', { class: 'seg-group', role: 'radiogroup', 'aria-label': 'Số biến thể mỗi model' });
  const actions = el('div', { class: 'task-actions' });
  const paint = () => {
    models.textContent = '';
    for (const choice of choices) {
      const on = chosen.has(choice.id);
      const node = el('div', { class: 'seg' + (on ? ' is-selected' : ''), role: 'checkbox', tabindex: '0', 'aria-checked': String(on), title: choice.title }, choice.label);
      const toggle = () => {
        if (!on) chosen.add(choice.id);
        else if (chosen.size > 1) chosen.delete(choice.id);
        paint();
      };
      node.addEventListener('click', toggle);
      node.addEventListener('keydown', event => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        toggle();
      });
      models.appendChild(node);
    }
    const total = chosen.size * count;
    actions.textContent = '';
    actions.appendChild(cardButton('Chạy ' + total + ' ảnh', () => run(() => rerunTask(task, (field.value ?? '').trim(), [...chosen], count)),
      { secondary: true, title: total + ' lượt tạo ảnh trên đúng vùng và ảnh tham chiếu lúc đầu' }));
    actions.appendChild(cardButton('Đóng', () => closeRerun(task)));
  };
  segmentedControl(counts, [1, 2, 3, 4].map(value => ({ id: value, label: '×' + value, title: value + ' ảnh mỗi model' })), count, value => {
    count = value;
    paint();
  }, { check: false });
  paint();
  const clearer = [];
  const button = el('sp-action-button', { class: 'chip', title: 'Codex xem ảnh của tác vụ này và viết ý của bạn thành chỉ dẫn rõ cho model. Không tạo ảnh.' }, '✨ Tối ưu prompt');
  const result = el('div', { class: 'rewrite-result' });
  result.hidden = true;
  createRewriter({ field, button, result, gather: () => {
    if (!task.request) throw new Error('Tác vụ này không còn giữ ảnh gốc. Chọn lại vùng rồi chạy mới.');
    return rewriteRequestOf(task);
  }, grow: text => { field.style.height = text ? rewriteHeight(field, text, 56) + 'px' : ''; } });
  clearer.push(result, button);
  task.editor = el('div', { class: 'task-rerun' }, field, ...clearer, el('span', { class: 'task-stage' }, 'Model (chọn được nhiều)'), models,
    ...(task.edit ? [el('span', { class: 'task-stage' }, 'Biến thể mỗi model'), counts] : []), actions);
  task.view.root.appendChild(task.editor);
  selectedTask = task;
  renderTasks();
  field.focus?.();
}

function closeRerun(task) {
  task.editor?.remove();
  task.editor = undefined;
  renderTasks();
}

// Every model gets a task of its own, so one that fails or waits does not hold up the others.
async function rerunTask(task, instruction, providers, count) {
  if (!task.request) throw new Error('Tác vụ này không còn giữ ảnh gốc. Chọn lại vùng rồi chạy mới.');
  if (!instruction && !task.fill && !task.swap) throw new Error(task.edit ? 'Nhập mô tả chỉnh sửa.' : 'Nhập mô tả ảnh.');
  const free = taskLimit - tasks.filter(taskActive).length;
  if (providers.length > free) throw new Error('Danh sách chỉ còn chỗ cho ' + Math.max(0, free) + ' tác vụ. Chờ bớt hoặc chọn ít model hơn.');
  // Before anything is spent: the result has to have somewhere to go.
  const targetId = task.edit ? task.selection.id : task.generation.targetId;
  const target = Array.from(app.documents).find(doc => doc.id === targetId);
  if (targetId != null && (!target || (task.edit && (target.width !== task.selection.width || target.height !== task.selection.height)))) {
    throw new Error('Tài liệu gốc đã đóng hoặc đổi kích thước. Chọn lại vùng rồi chạy mới.');
  }
  const { edit, title, fill, swap, request, referenceNames, promptFor, generation, preview, documentName, note } = task;
  // All of them are ready before the first one starts.
  const runs = [];
  for (const provider of providers) {
    const selection = edit ? await reframeSelection(task.selection, provider) : undefined;
    runs.push({ provider, selection });
  }
  for (const { provider, selection } of runs) {
    addTask({
      edit, title, fill, swap, request, referenceNames, promptFor, selection, generation, preview, documentName, note, instruction,
      provider, providerLabel: providerName(provider), compared: providers.length > 1,
      timing: { ...task.timing },
      payload: {
        ...request, ...(edit ? framePayload(selection, provider) : {}), prompt: promptFor(instruction, provider, selection), ...providerSettings(provider),
      },
    }, edit ? count : 1);
  }
  closeRerun(task);
  return 'Đã thêm ' + (providers.length > 1 ? providers.length + ' tác vụ' : 'tác vụ') + ' trên vùng cũ. Kết quả trước vẫn được giữ.';
}

function openTaskImages(task) {
  task.settled = false;
  for (const unit of task.units) if (unit.state === 'failed' && unit.bytes) queueImport(task, unit, true);
  renderTasks();
}

async function markCancelled(unit) {
  try {
    const marker = await unit.job?.createFile('cancel', { overwrite: true });
    await marker?.write('cancel');
  } catch (error) {
    console.warn('[TTPQ AI Studio] Không gửi được yêu cầu hủy:', error);
  }
}

function cancelTask(task) {
  for (const unit of task.units) {
    if (unit.state === 'queued') unit.state = 'cancelled';
    else if (unit.state === 'ready') Object.assign(unit, { state: 'cancelled', bytes: undefined });
    else if (unit.state === 'running' && !unit.cancelled) {
      unit.cancelled = true;
      unit.stage = 'Đang hủy…';
      markCancelled(unit);
    }
  }
  settleTask(task);
  pumpTasks();
}

function removeTask(task) {
  tasks = tasks.filter(item => item !== task);
  task.view.root.remove();
  task.view.tile.remove();
  if (selectedTask === task) selectedTask = null;
  renderTasks();
}

// Used before jobs the Connector runs alone. Imports may go on although the panel is busy.
async function imageTasksDone() {
  if (!tasks.some(taskActive)) return;
  waitingForTasks++;
  try {
    let left;
    while ((left = tasks.filter(taskActive).length)) {
      const text = 'Chờ ' + left + ' tác vụ ảnh xong rồi mới chạy…';
      if (byId('status').textContent !== text) showStatus(text);
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  } finally {
    waitingForTasks--;
  }
}

function buildTaskCard(task) {
  const view = {
    title: el('span', { class: 'task-title' }), time: el('span', { class: 'task-time' }),
    stage: el('span', { class: 'task-stage' }), fill: el('div', { class: 'task-bar-fill' }),
    actions: el('div', { class: 'task-actions' }), details: el('p', { class: 'task-details', hidden: true }),
  };
  view.bar = el('div', { class: 'task-bar', 'aria-hidden': 'true' }, view.fill);
  view.mark = el('span', { class: 'task-mark' });
  view.tile = el('div', { class: 'task-tile', role: 'button', tabindex: '0' },
    task.preview ? el('img', { class: 'task-image', src: task.preview, alt: '' }) : el('span', { class: 'task-name' }, (task.instruction || task.title).slice(0, 18)),
    view.mark, view.bar);
  const toggle = () => selectTask(selectedTask === task ? null : task);
  view.tile.addEventListener('click', toggle);
  view.tile.addEventListener('keydown', event => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    toggle();
  });
  view.root = el('div', { class: 'task-card' }, el('div', { class: 'task-head' }, view.title, view.time),
    el('div', { class: 'task-line' }, view.stage, view.actions), view.details);
  view.details.hidden = true;
  task.view = view;
  const strip = byId('task-strip');
  strip.insertBefore(view.tile, strip.firstChild ?? null);
  byId('task-list').appendChild(view.root);
}

// Every task is a small tile; only the chosen one shows its text and buttons.
let selectedTask = null;

function selectTask(task) {
  selectedTask = task;
  renderTasks();
}

function taskState(task) {
  if (!task.settled && task.units.some(unit => unit.state === 'running' && unit.waiting)) return 'waiting';
  if (!task.settled) return task.units.some(unit => unit.state === 'running' || unit.state === 'importing') ? 'running' : 'queued';
  if (task.units.some(unit => unit.state === 'failed')) return 'failed';
  const done = task.units.filter(unit => unit.state === 'done');
  return !done.length ? 'cancelled' : done.some(unit => unit.result.misaligned) ? 'warning' : 'done';
}

const taskMarks = { queued: '…', running: '', waiting: '!', done: '✓', warning: '!', failed: '✗', cancelled: '–' };

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function taskSummary(task) {
  const of = state => task.units.filter(unit => unit.state === state);
  const done = of('done');
  const failed = of('failed');
  const many = task.units.length > 1;
  if (!task.settled) {
    const current = task.units.find(unit => unit.state === 'importing') ?? task.units.find(unit => unit.state === 'running');
    if (!current) return task.settling ? 'Đang gom biến thể…' : done.length || failed.length ? 'Đang chờ đến lượt…' : 'Đang chờ…';
    return (many ? (done.length + failed.length + of('ready').length) + '/' + task.units.length + ' xong · ' : '') + current.stage;
  }
  const parts = [];
  if (done.length) {
    const layers = done.filter(unit => unit.result.layerId != null).length;
    parts.push('✓ ' + (!layers || task.upscale ? done[0].result.message
      : layers > 1 ? 'Đã thêm ' + layers + ' biến thể vào group.' : 'Đã thêm layer có mask.'));
  }
  if (done.some(unit => unit.result.misaligned)) parts.push('⚠ Ảnh trả về không khớp khung gốc, xem Chi tiết.');
  if (failed.length) {
    const reason = typeof task.failure === 'string' ? task.failure : task.failure?.text ?? '';
    parts.push('✗ ' + (many ? failed.length + (task.upscale ? '/' + task.units.length + ' ô lỗi: ' : ' ảnh lỗi: ') : '') + reason);
  }
  if (!done.length && !failed.length) parts.push('Đã hủy.');
  return parts.join(' ');
}

function taskDetails(task) {
  const seconds = value => ((value ?? 0) / 1000).toFixed(1) + ' s';
  const lines = [];
  if (task.swap) lines.push('Đổi thành: ' + task.swap.name);
  if (task.instruction) lines.push('Mô tả: ' + task.instruction);
  task.units.forEach((unit, index) => {
    const name = task.units.length > 1 ? (task.upscale ? 'Ô ' : 'Biến thể ') + (index + 1) + ': ' : '';
    if (unit.state === 'done') {
      lines.push(name + unit.result.message, '⏱ ' + task.providerLabel + ' ' + seconds(unit.modelMs) + ' · Đưa vào Photoshop ' + seconds(unit.importMs));
    } else if (unit.state === 'failed') lines.push(name + errorMessage(unit.error));
    else if (unit.state === 'cancelled') lines.push(name + 'đã hủy');
  });
  if (task.edit) lines.push('Đọc vùng chọn ' + seconds(task.timing.capture), task.note);
  return lines.join('\n');
}

function renderTaskActions(task) {
  const { view } = task;
  const failed = task.units.filter(unit => unit.state === 'failed');
  const cancellable = task.units.some(unit => unit.state === 'queued' || (unit.state === 'running' && !unit.cancelled));
  const key = [task.settled, cancellable, failed.length, failed.some(unit => unit.bytes), view.details.hidden, task.failure?.action?.label,
    Boolean(task.request), Boolean(task.editor)].join();
  if (view.key === key) return;
  view.key = key;
  view.actions.textContent = '';
  const add = (label, onClick, title) => view.actions.appendChild(cardButton(label, onClick, { title }));
  const addRerun = () => {
    if (task.request && !task.editor) add('✎', () => openRerun(task), 'Sửa và chạy lại · đổi mô tả hoặc model, giữ nguyên vùng chọn');
  };
  if (!task.settled) {
    addRerun();
    if (cancellable) add('✕', () => cancelTask(task), 'Hủy tác vụ');
    return;
  }
  if (failed.length) {
    const ready = failed.some(unit => unit.bytes);
    if (task.failure?.action) add(task.failure.action.label, () => { if (!busy) task.failure.action.onClick(); });
    add(ready ? '↓' : '↻', () => retryTask(task),
      ready ? 'Ghép lại vào Photoshop · ảnh đã có sẵn, không tốn thêm lượt' : 'Chạy lại · gửi lại đúng ảnh và mô tả lúc đầu');
    if (ready) add('↗', () => openTaskImages(task), 'Mở ảnh riêng · mở ảnh đã nhận thành tài liệu mới');
  }
  addRerun();
  add(view.details.hidden ? '⋯' : '▴', () => {
    view.details.textContent = taskDetails(task);
    view.details.hidden = !view.details.hidden;
    renderTasks();
  }, view.details.hidden ? 'Xem chi tiết' : 'Ẩn chi tiết');
  add('✕', () => removeTask(task), 'Bỏ khỏi danh sách, không xóa layer');
}

let taskTimer;

// Cards are built once and then only updated, so buttons keep working while times tick.
function renderTasks() {
  byId('tasks').hidden = !tasks.length;
  const units = tasks.flatMap(task => task.units);
  const running = units.filter(unit => unit.state === 'running' || unit.state === 'importing').length;
  const queued = units.filter(unit => unit.state === 'queued').length;
  setText(byId('task-count'), running || queued
    ? 'Đang chạy ' + running + (queued ? ' · Chờ ' + queued : '') : 'Tác vụ ảnh');
  byId('task-clear').hidden = !tasks.some(task => task.settled);
  for (const task of tasks) {
    const { view } = task;
    setText(view.title, [task.title + (task.units.length > 1 ? (task.upscale ? ' ' + task.units.length + ' ô' : ' ×' + task.units.length) : ''), task.providerLabel, task.documentName].filter(Boolean).join(' · '));
    const time = task.settled ? task.duration : task.startedAt ? Date.now() - task.startedAt : null;
    setText(view.time, time == null ? '' : clock(time));
    const summary = taskSummary(task);
    const state = taskState(task);
    setText(view.stage, summary);
    setText(view.mark, taskMarks[state] + (task.units.length > 1 ? '×' + task.units.length : ''));
    view.mark.style.display = view.mark.textContent ? 'block' : 'none';
    view.bar.hidden = task.settled;
    view.root.hidden = task !== selectedTask;
    const label = view.title.textContent + (task.instruction ? ' · ' + task.instruction.slice(0, 80) : '') + '\n' + summary;
    for (const [name, value] of [['data-state', state], ['aria-expanded', String(task === selectedTask)], ['title', label], ['aria-label', label]]) {
      if (view.tile.getAttribute(name) !== value) view.tile.setAttribute(name, value);
    }
    const expected = expectedImageMs(task.provider);
    const share = task.units.reduce((sum, unit) => sum + (unit.state === 'queued' ? 0
      : unit.state === 'running' ? Math.min(0.97, (Date.now() - unit.startedAt) / expected) : 1), 0) / task.units.length;
    view.fill.style.width = Math.min(99, Math.round(share * 100)) + '%';
    renderTaskActions(task);
  }
  const ticking = tasks.some(taskActive);
  if (ticking && !taskTimer) taskTimer = setInterval(renderTasks, 500);
  if (!ticking && taskTimer) {
    clearInterval(taskTimer);
    taskTimer = undefined;
  }
}

const historyKey = 'ttpq.history.v1';
const historyLimit = 8;

function loadHistory() {
  try {
    const items = JSON.parse(savedSettings.get(historyKey) ?? '[]');
    return Array.isArray(items) ? items.filter(item => typeof item?.prompt === 'string') : [];
  } catch {
    return [];
  }
}

function historySelectionAction(item) {
  if (item.swap || item.action === 'swap') return 'swap';
  if (item.action === 'upscale') return 'upscale';
  if (item.fill || item.expand || (item.edit && !item.prompt.trim())) return 'fill';
  return '';
}

// Up to 0.12 a swap was saved as separate choices; now it is one sentence.
function historyText(item) {
  if (item.swap) {
    return 'Thay ' + (item.swap.who || (item.swap.who == null && item.prompt) || 'người này') + ' bằng @' + item.swap.name +
      (item.swap.mode === 1 ? ', cả trang phục' : '') + (item.swap.who != null && item.prompt ? ', ' + item.prompt : '');
  }
  return item.expand && item.prompt ? 'Mở rộng cảnh: ' + item.prompt : item.prompt;
}

function rememberRun(prompt, edit, duration, action = '') {
  const entry = { prompt, edit, time: Date.now(), duration, ...(action === 'fill' ? { fill: true } : action ? { action } : {}) };
  const items = loadHistory().filter(item =>
    historyText(item) !== prompt || item.edit !== edit ||
    historySelectionAction(item) !== historySelectionAction(entry));
  items.unshift(entry);
  savedSettings.set(historyKey, JSON.stringify(items.slice(0, historyLimit)));
  renderHistory();
}

let historyOpen = false;

function setHistoryOpen(open) {
  historyOpen = open;
  renderHistory();
}

function renderHistory() {
  const list = byId('recent-prompts');
  list.textContent = '';
  const items = toolsMode ? [] : loadHistory().filter(item => item.edit === editMode);
  if (!items.length) historyOpen = false;
  const toggle = byId('recent-toggle');
  toggle.hidden = !items.length;
  toggle.setAttribute('aria-expanded', String(historyOpen));
  list.hidden = !historyOpen;
  for (const item of historyOpen ? items : []) {
    const button = plainButton(el('div', { class: 'btn recent-row', role: 'button', tabindex: '0' }));
    const action = historySelectionAction(item);
    const actionLabel = item.expand ? 'Mở rộng cảnh'
      : action === 'fill' ? selectionActionLabels.fill : item.action === 'swap' ? '⇄' : action === 'upscale' ? selectionActionLabels.upscale : '';
    const label = [actionLabel, item.swap ? historyText(item) : item.prompt].filter(Boolean).join(' · ') || 'Điền theo cảnh';
    const took = Number.isFinite(item.duration) ? clock(item.duration) + ' · ' : '';
    button.textContent = took + label.replace(/\s+/g, ' ').slice(0, 160);
    const when = new Date(item.time);
    const stamp = String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0');
    button.setAttribute('title', stamp + ' · Dùng lại: ' + label);
    button.disabled = busy;
    button.addEventListener('click', () => {
      if (busy) return;
      setHistoryOpen(false);
      setSelectionAction(action);
      promptRewriter.reset();
      byId('prompt').value = historyText(item);
      syncPromptHint();
      byId('prompt').focus?.();
    });
    list.appendChild(button);
  }
  byId('history-clear').disabled = busy || !loadHistory().length;
}

function placeMask(region, { data, bounds, width, height }, fill) {
  const regionWidth = region.right - region.left;
  const output = new Uint8Array(regionWidth * (region.bottom - region.top)).fill(fill);
  const left = Math.max(region.left, bounds.left);
  const top = Math.max(region.top, bounds.top);
  const right = Math.min(region.right, bounds.left + width);
  const bottom = Math.min(region.bottom, bounds.top + height);
  for (let y = top; y < bottom; y++) {
    const start = (y - bounds.top) * width + left - bounds.left;
    output.set(data.subarray(start, start + right - left), (y - region.top) * regionWidth + left - region.left);
  }
  return output;
}

const matchLayerName = 'InpaintKit · Khớp màu';

async function recolorActiveLayer() {
  return core.executeAsModal(async context => {
    if (!app.documents.length) throw new Error('Mở tài liệu có layer kết quả.');
    const doc = app.activeDocument;
    if (doc.mode !== constants.DocumentMode.RGB || doc.bitsPerChannel !== constants.BitsPerChannelType.EIGHT) {
      throw new Error('Hòa màu lại hỗ trợ tài liệu RGB 8 bit.');
    }
    const [layer] = doc.activeLayers;
    if (!layer || layer.kind !== constants.LayerKind.PIXEL) {
      throw new Error('Chọn một layer pixel có layer mask, ví dụ layer kết quả InpaintKit.');
    }
    const own = await imaging.getPixels({
      documentID: doc.id, layerID: layer.id, colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
    });
    let maskImage;
    let below;
    const history = await context.hostControl.suspendHistory({ documentID: doc.id, name: 'InpaintKit: Hòa màu lại' });
    let commit = false;
    try {
      const region = {
        left: Math.max(0, Math.round(own.sourceBounds.left)), top: Math.max(0, Math.round(own.sourceBounds.top)),
        right: Math.min(doc.width, Math.round(own.sourceBounds.right)),
        bottom: Math.min(doc.height, Math.round(own.sourceBounds.bottom)),
      };
      const width = own.imageData.width;
      const height = own.imageData.height;
      if (width !== region.right - region.left || height !== region.bottom - region.top || width < 16 || height < 16) {
        throw new Error('Layer quá nhỏ hoặc nằm ngoài canvas.');
      }
      try {
        maskImage = await imaging.getLayerMask({ documentID: doc.id, layerID: layer.id, sourceBounds: region });
      } catch {
        throw new Error('Layer đang chọn chưa có layer mask.');
      }
      const coverage = placeMask(region, {
        data: new Uint8Array(await maskImage.imageData.getData()), bounds: maskImage.sourceBounds,
        width: maskImage.imageData.width, height: maskImage.imageData.height,
      }, 255);
      const siblings = Array.from(layer.parent ? layer.parent.layers : doc.layers);
      const above = siblings[siblings.findIndex(item => item.id === layer.id) - 1];
      if (above?.name === matchLayerName && above.isClippingMask) await above.delete();
      const visible = layer.visible;
      layer.visible = false;
      try {
        below = await imaging.getPixels({
          documentID: doc.id, sourceBounds: region, colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
        });
      } finally {
        layer.visible = visible;
      }
      if (below.imageData.width !== width || below.imageData.height !== height) {
        throw new Error('Không đọc được ảnh nền bên dưới layer.');
      }
      const layerPixels = new Uint8Array(await own.imageData.getData({ chunky: true }));
      const basePixels = new Uint8Array(await below.imageData.getData({ chunky: true }));
      const lc = own.imageData.components;
      const bc = below.imageData.components;
      const distance = chamferDistances(width, height, coverage, NONZERO, 4);
      const usable = new Uint8Array(width * height);
      let count = 0;
      for (let index = 0; index < usable.length; index++) {
        if (distance[index] > 9 && (lc !== 4 || layerPixels[index * 4 + 3] === 255)) {
          usable[index] = 1;
          count++;
        }
      }
      const indices = colorMatch.sampleIndices(usable, count, 60000);
      const fit = colorMatch.fitColor(layerPixels, lc, basePixels, bc, indices);
      if (!fit) {
        throw new Error('Không đủ pixel của layer nằm ngoài mask để đo màu. Chỉ layer tạo bằng bản này (giữ cả vùng cắt) mới hòa màu lại được.');
      }
      const { before, after } = colorMatch.lutError(layerPixels, lc, basePixels, bc, indices, fit.luts);
      await action.batchPlay([{
        _obj: 'select', _target: [{ _ref: 'layer', _id: layer.id }], makeVisible: false,
        _options: { dialogOptions: 'dontDisplay' },
      }], {});
      const [response] = await action.batchPlay([{
        _obj: 'make',
        _target: [{ _ref: 'adjustmentLayer' }],
        using: {
          _obj: 'adjustmentLayer',
          name: matchLayerName,
          group: true,
          type: {
            _obj: 'curves',
            presetKind: { _enum: 'presetKindType', _value: 'presetKindCustom' },
            adjustment: fit.luts.map((lut, index) => ({
              _obj: 'curvesAdjustment',
              channel: { _ref: 'channel', _enum: 'channel', _value: ['red', 'green', 'blue'][index] },
              curve: colorMatch.lutToCurve(lut).map(point => ({ _obj: 'paint', ...point })),
            })),
          },
        },
        _options: { dialogOptions: 'dontDisplay' },
      }], {});
      if (response?._obj === 'error') throw new Error(response.message || 'Photoshop không tạo được Curves.');
      commit = true;
      return 'Đã thêm Curves "' + matchLayerName + '" clip vào layer · lệch nền ' + before.toFixed(1) + ' → ' + after.toFixed(1) + '.';
    } finally {
      await context.hostControl.resumeHistory(history, commit);
      own.imageData.dispose();
      maskImage?.imageData.dispose();
      below?.imageData.dispose();
    }
  }, { commandName: 'InpaintKit: Hòa màu lại' });
}

// ---- RGB 8 bit ----
// Editing and recoloring read and write 8-bit RGB pixels. Other modes are converted the way
// Image > Mode does it, after the user confirms (or automatically when they chose so).
const autoRgbKey = 'ttpq.auto-rgb.v1';

function renderToolsDocument() {
  const doc = app.documents.length ? app.activeDocument : null;
  byId('tools-document').textContent = doc
    ? doc.title + ' · ' + doc.width + '×' + doc.height + ' px · ' + psTools.describeMode(doc) + (psTools.isRgb8(doc) ? '' : ' (cần RGB 8 bit để sửa)')
    : 'Chưa mở ảnh';
  byId('tool-rgb').disabled = busy || !doc || psTools.isRgb8(doc);
  renderCmyk(doc);
}

async function confirmRgb(doc, purpose) {
  const notes = psTools.conversionNotes(doc);
  byId('rgb-dialog-text').textContent = purpose + ' cần ảnh RGB 8 bit. "' + doc.title + '" đang là ' + psTools.describeMode(doc) +
    '.\n' + (notes.length ? notes.join('\n') + '\n' : '') + 'Thao tác thành một bước History, hoàn tác được bằng Ctrl/Cmd+Z.';
  byId('rgb-dialog-auto').checked = false;
  const answer = await byId('rgb-dialog').uxpShowModal({ title: 'Chuyển sang RGB 8 bit', resize: 'none' });
  if (answer !== 'ok') return false;
  if (byId('rgb-dialog-auto').checked) {
    savedSettings.set(autoRgbKey, '1');
    byId('auto-rgb').checked = true;
  }
  return true;
}

async function convertDocument(doc) {
  await core.executeAsModal(context => psTools.convertToRgb8(doc, context), { commandName: 'Chuyển sang RGB 8 bit' });
  renderToolsDocument();
}

async function ensureRgbDocument(purpose) {
  if (!app.documents.length) return;
  const doc = app.activeDocument;
  if (psTools.isRgb8(doc)) return;
  const from = psTools.describeMode(doc);
  // CMYK was chosen on purpose for print: always ask before undoing it.
  const ask = savedSettings.get(autoRgbKey) !== '1' || psTools.isCmyk(doc);
  if (ask && !await confirmRgb(doc, purpose)) {
    throw new Error(purpose + ' cần ảnh RGB 8 bit; đã giữ nguyên ' + from + '.');
  }
  await convertDocument(doc);
  showStatus('Đã chuyển "' + doc.title + '" từ ' + from + ' sang RGB 8 bit.');
}

async function convertActiveToRgb() {
  if (!app.documents.length) throw new Error('Mở ảnh trong Photoshop trước.');
  const doc = app.activeDocument;
  if (psTools.isRgb8(doc)) return 'Ảnh đã là RGB 8 bit.';
  const from = psTools.describeMode(doc);
  if (!await confirmRgb(doc, 'Chuyển chế độ màu')) return 'Đã giữ nguyên ' + from + '.';
  await convertDocument(doc);
  return '✓ Đã chuyển "' + doc.title + '" từ ' + from + ' sang RGB 8 bit.';
}

// ---- CMYK for print ----
// Convert to Profile with a press profile. "Kiểm tra màu" converts a small flattened copy and back
// to measure which areas change; converting always shows that measurement before it starts.
const cmykKey = 'ttpq.cmyk.v1';
const cmykChoices = psTools.cmykProfiles.concat([{
  name: 'Profile khác…', custom: true,
  hint: 'Profile .icc của nhà in phải cài vào máy trước (macOS: ~/Library/ColorSync/Profiles; Windows: chuột phải file .icc → Install Profile), rồi gõ đúng tên hiện trong Photoshop.',
}]);
const cmykIntentKeys = ['relative', 'perceptual'];
const cmykSettings = { profile: 0, custom: '', intent: 'relative', blackPoint: true, keepCopy: false };
try { Object.assign(cmykSettings, JSON.parse(savedSettings.get(cmykKey) || '{}')); } catch { /* defaults */ }
let cmykPreview = null;

function saveCmykSettings() {
  savedSettings.set(cmykKey, JSON.stringify(cmykSettings));
}

function cmykOptions() {
  const choice = cmykChoices[cmykSettings.profile] ?? cmykChoices[0];
  return {
    profile: choice.custom ? cmykSettings.custom.trim() : choice.name,
    intent: cmykSettings.intent, blackPoint: cmykSettings.blackPoint, keepCopy: cmykSettings.keepCopy,
  };
}

// A measurement stays valid while the document, its History state and the settings are unchanged.
function cmykPreviewKey(doc, options) {
  let state = '';
  try { state = doc.activeHistoryState?.id ?? ''; } catch { /* unknown */ }
  return [doc.id, state, options.profile, options.intent, options.blackPoint].join('|');
}

function currentCmykPreview(doc) {
  return doc && cmykPreview?.key === cmykPreviewKey(doc, cmykOptions()) ? cmykPreview.result : null;
}

function renderCmyk(doc) {
  const choice = cmykChoices[cmykSettings.profile] ?? cmykChoices[0];
  byId('cmyk-custom').hidden = !choice.custom;
  byId('cmyk-custom-label').hidden = !choice.custom;
  byId('cmyk-profile-hint').textContent = choice.hint;
  byId('cmyk-intent-hint').textContent = psTools.intents[cmykSettings.intent]?.hint ?? '';
  const blocker = doc ? psTools.cmykBlocker(doc) : 'Chưa mở ảnh.';
  const preview = currentCmykPreview(doc);
  const report = byId('cmyk-report');
  report.hidden = !blocker && !preview;
  report.textContent = blocker && doc ? blocker : preview ? psTools.describePreview(preview) : '';
  const usable = !busy && !blocker && !!cmykOptions().profile;
  byId('cmyk-check').disabled = !usable;
  byId('cmyk-convert').disabled = !usable;
  byId('cmyk-select').hidden = !preview || preview.visible === 0;
  byId('cmyk-select').disabled = busy;
  byId('cmyk-profile').disabled = busy;
  byId('cmyk-intent').disabled = busy;
}

function activeCmykSource() {
  if (!app.documents.length) throw new Error('Mở ảnh trong Photoshop trước.');
  const doc = app.activeDocument;
  const blocker = psTools.cmykBlocker(doc);
  if (blocker) throw new Error(blocker);
  const options = cmykOptions();
  if (!options.profile) throw new Error('Gõ tên profile CMYK đã cài trên máy.');
  return { doc, options };
}

async function measureCmyk(doc, options) {
  const known = currentCmykPreview(doc);
  if (known) return known;
  showStatus('Đang thử chuyển trên một bản sao thu nhỏ để đo màu…');
  let result;
  try {
    result = await core.executeAsModal(() => psTools.previewCmyk(doc, options), { commandName: 'Kiểm tra màu CMYK' });
  } catch (error) {
    throw new Error('Không thử chuyển được với profile "' + options.profile + '": ' + (error?.message || error) +
      '. Kiểm tra profile đã được cài trên máy chưa.');
  }
  cmykPreview = { key: cmykPreviewKey(doc, options), result };
  return result;
}

async function checkCmykColors() {
  const { doc, options } = activeCmykSource();
  const preview = await measureCmyk(doc, options);
  return (preview.visible === 0 ? '✓ ' : '') + psTools.describePreview(preview) +
    (preview.visible > 0 ? ' Bấm "Chọn vùng đổi màu" để xem và chỉnh trước khi chuyển.' : '');
}

async function selectCmykShift() {
  const { doc, options } = activeCmykSource();
  const preview = await measureCmyk(doc, options);
  if (preview.visible === 0) return 'Không có vùng nào đổi màu thấy được.';
  await core.executeAsModal(() => psTools.selectShifted(doc, preview), { commandName: 'Chọn vùng đổi màu khi in' });
  // Selecting adds a History state; keep the measurement, the pixels did not change.
  cmykPreview = { key: cmykPreviewKey(doc, options), result: preview };
  return 'Đã chọn các vùng sẽ đổi màu khi in. Có thể giảm Saturation/Vibrance ở đó rồi kiểm tra lại.';
}

async function convertActiveToCmyk() {
  const { doc, options } = activeCmykSource();
  const from = psTools.describeMode(doc);
  const preview = await measureCmyk(doc, options);
  const intent = psTools.intents[options.intent]?.name ?? options.intent;
  const layered = Array.from(doc.layers).length > 1;
  byId('cmyk-dialog-text').textContent = '"' + doc.title + '" (' + from + ') → CMYK theo profile ' + options.profile +
    ', ' + intent + (options.blackPoint ? ' + Black Point Compensation' : '') + '.\n\n' + psTools.describePreview(preview) +
    '\n\n' + (layered ? 'Layer được giữ nguyên; adjustment layer và blend mode có thể trông khác trong CMYK.\n' : '') +
    'Tạo ảnh và sửa vùng chọn chỉ chạy trên RGB: dùng chúng sau đó sẽ phải chuyển ngược lại.\n' +
    'Thao tác thành một bước History, hoàn tác được bằng Ctrl/Cmd+Z.' +
    (options.keepCopy ? '\nMột bản RGB gốc sẽ được mở thành tài liệu riêng.' : '');
  const answer = await byId('cmyk-dialog').uxpShowModal({ title: 'Chuyển sang CMYK', resize: 'none' });
  if (answer !== 'ok') return 'Đã giữ nguyên ' + from + '.';
  const result = await core.executeAsModal(context => psTools.convertToCmyk(doc, options, context),
    { commandName: 'Chuyển sang CMYK' });
  cmykPreview = null;
  return '✓ Đã chuyển "' + doc.title + '" sang CMYK (' + options.profile + ').' +
    (result.backup ? ' Bản RGB gốc: "' + result.backup + '".' : '');
}

// ---- Codex · Photoshop ----
// Codex runs in the Connector with a fixed set of Photoshop tools. Each tool call arrives in
// the job folder as tool-<n>.json; the panel runs it here and writes tool-<n>.result.json.
let pendingPlan = null;

async function decidePlan(approve) {
  const plan = pendingPlan;
  if (!plan) return;
  pendingPlan = null;
  byId('agent-plan').hidden = true;
  setStage(approve ? 'Codex đang thực hiện…' : 'Đang hủy kế hoạch…');
  const file = await plan.job.createFile('decision', { overwrite: true });
  await file.write(approve ? 'approve' : 'reject');
}

async function runPhotoshopAgent() {
  const prompt = (byId('prompt').value ?? '').trim();
  if (!prompt) throw new Error('Nhập yêu cầu cho Codex.');
  if (!bridge) throw connectorMissing('Chưa tìm thấy thư mục Connector.');
  const session = await findSession();
  if (!account?.photoshopAgent) await checkConnection(session).catch(() => {});
  if (!account?.photoshopAgent) throw new Error('Connector chưa hỗ trợ Codex · Photoshop. Cập nhật trong Cài đặt → Hệ thống.');
  if (account.auth !== 'chatgpt') {
    const error = new Error('Cần đăng nhập ChatGPT để dùng Codex.');
    error.needsLogin = true;
    throw error;
  }
  byId('prompt').blur?.();
  const startedAt = Date.now();
  const actions = byId('actions');
  const jobState = byId('job-state');
  byId('job-title').textContent = 'Codex · Photoshop';
  setStage('Đang khởi động Codex…');
  showStatus('');
  actions.hidden = true;
  actions.style.display = 'none';
  jobState.hidden = false;
  jobState.style.display = 'flex';
  const timer = setInterval(() => { byId('elapsed').textContent = clock(Date.now() - startedAt); }, 500);
  const handled = new Set();
  const runState = { undo: null, changed: false };
  let steps = 0;
  try {
    const reply = await call({
      type: 'ps-agent', prompt, confirm: byId('agent-confirm').checked, model: modelId || null, effort: effort || null,
    }, session, {
      async onPoll(names, job) {
        if (names.has('submitted') && !steps && !pendingPlan) setStage('Codex đang xem tài liệu…');
        for (const name of names) {
          const match = /^tool-(\d+)\.json$/.exec(name);
          if (!match || handled.has(name)) continue;
          handled.add(name);
          if (names.has('tool-' + match[1] + '.result.json')) continue;
          const request = JSON.parse(await (await job.getEntry(name)).read());
          setStage('Codex: ' + psTools.toolLabel(request.tool) + '…');
          let result;
          try {
            result = { ok: true, data: await psTools.runTool(request.tool, request.arguments ?? {}, runState) };
            if (!psTools.readTools.has(request.tool)) steps++;
          } catch (error) {
            result = { ok: false, error: errorMessage(error) };
          }
          // Write under a temporary name, then rename, so the Connector never reads half a file.
          const temporary = await job.createFile('tool-' + match[1] + '.partial', { overwrite: true });
          await temporary.write(JSON.stringify(result));
          await temporary.moveTo(job, { newName: 'tool-' + match[1] + '.result.json', overwrite: true });
        }
        if (names.has('plan.json') && !pendingPlan && !handled.has('plan.json')) {
          handled.add('plan.json');
          const { plan } = JSON.parse(await (await job.getEntry('plan.json')).read());
          pendingPlan = { job };
          byId('agent-plan-text').textContent = plan || '(Codex không đưa kế hoạch)';
          byId('agent-plan').hidden = false;
          setStage('Chờ bạn duyệt kế hoạch…');
        }
      },
    });
    renderToolsDocument();
    const time = clock(Date.now() - startedAt);
    const details = (reply.plan ? 'Kế hoạch:\n' + reply.plan + '\n\n' : '') + 'Các thao tác: ' + ((reply.calls ?? []).map(psTools.toolLabel).join(', ') || 'không có');
    if (reply.cancelled) return { text: reply.summary, details };
    const text = '✓ Codex xong sau ' + time + (steps ? ' · ' + steps + ' thao tác' : '') + '. ' + (reply.summary || '');
    if (!runState.changed) return { text, details };
    return { text, details, action: { label: 'Hoàn tác', onClick: () => run(() => psTools.undoRun(runState)) } };
  } finally {
    clearInterval(timer);
    pendingPlan = null;
    byId('agent-plan').hidden = true;
    jobState.hidden = true;
    jobState.style.display = 'none';
    actions.hidden = false;
    actions.style.display = 'flex';
  }
}

// "Chép ảnh": the visible composite of the selection (outside it transparent) or of the whole
// canvas. UXP cannot put images on the clipboard, so the Connector encodes and copies a PNG.
const maxCopySide = 4096;

async function readCopyPixels() {
  return core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh trong Photoshop trước khi chép.');
    const doc = app.activeDocument;
    let selected = null;
    try { selected = doc.selection.bounds; } catch { /* no selection */ }
    const region = selected ? {
      left: Math.max(0, Math.floor(selected.left)), top: Math.max(0, Math.floor(selected.top)),
      right: Math.min(doc.width, Math.ceil(selected.right)), bottom: Math.min(doc.height, Math.ceil(selected.bottom)),
    } : { left: 0, top: 0, right: doc.width, bottom: doc.height };
    const regionWidth = region.right - region.left;
    const regionHeight = region.bottom - region.top;
    if (regionWidth < 1 || regionHeight < 1) throw new Error('Vùng chọn nằm ngoài canvas.');
    const scale = Math.min(1, maxCopySide / Math.max(regionWidth, regionHeight));
    const pixels = await readPixels({
      documentID: doc.id, sourceBounds: region, colorSpace: 'RGB', colorProfile: profile, componentSize: 8,
    }, maxCopySide);
    let mask;
    try {
      const { width, height, components } = pixels.imageData;
      const source = new Uint8Array(await pixels.imageData.getData({ chunky: true }));
      const level = 2 ** (pixels.level ?? 0);
      const got = pixels.sourceBounds;
      const span = { left: got.left * level, top: got.top * level, right: got.right * level, bottom: got.bottom * level };
      let selection = null;
      if (selected) {
        mask = await imaging.getSelection({ documentID: doc.id });
        selection = { data: new Uint8Array(await mask.imageData.getData()), bounds: mask.sourceBounds,
          width: mask.imageData.width, height: mask.imageData.height };
      }
      // Selection coverage under each output pixel (doc pixels sampled at its centre).
      const coverageAt = (x, y) => {
        if (!selection) return 255;
        const px = Math.floor(span.left + (x + 0.5) * (span.right - span.left) / width) - selection.bounds.left;
        const py = Math.floor(span.top + (y + 0.5) * (span.bottom - span.top) / height) - selection.bounds.top;
        return px < 0 || py < 0 || px >= selection.width || py >= selection.height ? 0 : selection.data[py * selection.width + px];
      };
      let partial = components === 4;
      if (!partial && selection) {
        for (let y = 0; y < height && !partial; y++) {
          for (let x = 0; x < width && !partial; x++) partial = coverageAt(x, y) < 255;
        }
      }
      const out = new Uint8Array(width * height * (partial ? 4 : 3));
      for (let y = 0, index = 0; y < height; y++) {
        for (let x = 0; x < width; x++, index++) {
          const from = index * components;
          if (!partial) {
            out[index * 3] = source[from]; out[index * 3 + 1] = source[from + 1]; out[index * 3 + 2] = source[from + 2];
            continue;
          }
          const alpha = components === 4 ? source[from + 3] : 255;
          out[index * 4] = source[from]; out[index * 4 + 1] = source[from + 1]; out[index * 4 + 2] = source[from + 2];
          out[index * 4 + 3] = Math.round(alpha * coverageAt(x, y) / 255);
        }
      }
      return { pixels: out, width, height, components: partial ? 4 : 3, selected: Boolean(selected), scaled: scale < 1 };
    } finally {
      pixels.imageData.dispose();
      mask?.imageData.dispose();
    }
  }, { commandName: 'TTPQ AI Studio: Chép ảnh' });
}

async function copyImageToClipboard() {
  const session = await findSession();
  if (!account?.clipboard) await checkConnection(session).catch(() => {});
  if (!account?.clipboard) throw new Error('Connector chưa hỗ trợ Chép ảnh. Cập nhật trong Cài đặt → Hệ thống.');
  const capture = await readCopyPixels();
  await call({
    type: 'copy-image', width: capture.width, height: capture.height, components: capture.components,
    files: { 'pixels.raw': capture.pixels.buffer },
  }, session);
  return '✓ Đã chép ' + (capture.selected ? 'vùng chọn' : 'cả canvas') + ' (' + capture.width + '×' + capture.height + ' px' +
    (capture.scaled ? ', thu nhỏ còn tối đa ' + maxCopySide + ' px' : '') + ') vào clipboard.';
}

async function restoreSelection() {
  return core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở tài liệu trước.');
    const doc = app.activeDocument;
    if (!Array.from(doc.channels).some(channel => channel.name === lastSelectionChannel)) {
      throw new Error('Tài liệu này chưa có vùng chọn đã gửi trước đó.');
    }
    const [response] = await action.batchPlay([{
      _obj: 'set',
      _target: [{ _ref: 'channel', _property: 'selection' }],
      to: { _ref: 'channel', _name: lastSelectionChannel },
      _options: { dialogOptions: 'dontDisplay' },
    }], {});
    if (response?._obj === 'error') throw new Error(response.message || 'Không nạp được vùng chọn.');
    return 'Đã nạp lại vùng chọn lần trước.';
  }, { commandName: 'InpaintKit: Nạp vùng chọn cũ' });
}

function renderMenu(menuId, choices, selected) {
  const menu = byId(menuId);
  menu.textContent = '';
  for (const choice of choices) {
    const item = document.createElement('sp-menu-item');
    item.textContent = choice.name;
    if (choice.id === selected) item.setAttribute('selected', '');
    menu.appendChild(item);
  }
}

function syncModelControls() {
  byId('model').disabled = busy || !models.length;
}

const effortNames = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'X-High', max: 'Max', ultra: 'Ultra' };
const effortHints = {
  none: 'Không suy luận thêm, nhanh nhất.', minimal: 'Suy luận tối thiểu, rất nhanh.', low: 'Nhanh, ít suy luận.',
  medium: 'Cân bằng tốc độ và độ kỹ.', high: 'Kỹ hơn, chậm hơn.', xhigh: 'Rất kỹ, chậm.', max: 'Kỹ nhất, chậm nhất.',
  ultra: 'Kỹ nhất, chậm nhất.',
};

function effortLabel(value) {
  if (!value) return '';
  return effortNames[value] ?? value.charAt(0).toUpperCase() + value.slice(1);
}

// A row of selectable chips with a clear selected state (sp-action-button barely shows one in UXP).
// Each chip keeps a writable .disabled so run() can lock it like a Spectrum button.
function segmentedControl(group, choices, selected, onSelect, { check = true } = {}) {
  group.textContent = '';
  let current = selected;
  const nodes = [];
  const paint = () => nodes.forEach((node, index) => {
    const on = choices[index].id === current;
    node.setAttribute('class', 'seg' + (on ? ' is-selected' : '') + (node.disabled ? ' is-disabled' : ''));
    node.setAttribute('aria-checked', String(on));
    node.textContent = (on && check ? '✓ ' : '') + choices[index].label;
  });
  choices.forEach((choice, index) => {
    const node = document.createElement('div');
    node.setAttribute('role', 'radio');
    node.setAttribute('tabindex', '0');
    if (choice.title) node.setAttribute('title', choice.title);
    let disabled = false;
    Object.defineProperty(node, 'disabled', {
      get: () => disabled,
      set: value => {
        disabled = Boolean(value);
        node.setAttribute('aria-disabled', String(disabled));
        node.setAttribute('tabindex', disabled ? '-1' : '0');
        paint();
      },
    });
    const pick = () => {
      if (disabled || busy || choice.id === current) return;
      current = choice.id;
      paint();
      onSelect(choice.id);
    };
    node.addEventListener('click', pick);
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); return; }
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      nodes[(index + step + nodes.length) % nodes.length].focus?.();
    });
    nodes.push(node);
    group.appendChild(node);
  });
  paint();
  return nodes;
}

// What can be set for the chosen image model, shown next to the estimated time. Each model keeps its own choice.
function imageLevels() {
  const provider = currentProvider();
  if (provider === 'flow') {
    return {
      current: flowSize, label: flowSizeLabel(), hint: '⚡ 1K nhanh nhất. 2K nét hơn, cần gói Google AI.',
      choices: [
        { id: 'fast', label: '⚡ 1K', title: 'Nhanh · ảnh 1K, Thinking Low · yêu cầu phức tạp có thể kém chính xác hơn' },
        { id: '1k', label: '1K', title: 'Ảnh 1K, Thinking Medium · nhiều lượt mỗi ngày hơn 2K' },
        { id: '2k', label: '2K', title: 'Ảnh 2K, Thinking Medium · cần gói Google AI' },
      ],
      pick(id) {
        flowSize = id;
        savedSettings.set('ttpq.flow-size', id);
      },
    };
  }
  if (provider === 'chatgpt') {
    const names = [...(chatWeb?.levels ?? [])];
    if (chatLevel && chatLevel !== 'instant' && !names.includes(chatLevel)) names.push(chatLevel);
    return {
      current: chatLevel, label: chatLevel === '' ? 'Chrome' : chatLevelLabel(),
      hint: chatWeb?.levels?.length ? 'Instant nhanh nhất. ChatGPT nhớ mức này cho cả các đoạn chat mới của bạn.'
        : 'Để có thêm mức: Cài đặt → Tài khoản → ChatGPT → 3 · Kết nối.',
      choices: [
        { id: 'instant', label: 'Instant', title: 'Nhanh nhất' },
        ...names.map(name => ({ id: name, label: name, title: name + ' · suy nghĩ trước khi vẽ, chậm hơn Instant' })),
        { id: '', label: 'Theo cửa sổ Chrome', title: 'Giữ mức đang chọn trong cửa sổ Chrome của TTPQ' },
      ],
      pick(id) {
        chatLevel = id;
        savedSettings.set('ttpq.chat-level', id);
      },
    };
  }
  const model = models.find(item => item.id === modelId);
  if (provider !== 'codex' || !model?.efforts?.length) return null;
  return {
    current: effort, label: effortLabel(effort) || 'Auto', title: (model.label || model.id) + ' · đổi model trong Cài đặt → Tạo ảnh',
    hint: 'Mức cao hơn chờ lâu hơn, chưa chắc ảnh đẹp hơn.',
    choices: [
      { id: '', label: 'Auto', title: model.efforts.includes('low') ? 'Dùng mức ' + effortLabel('low') + ' để có ảnh nhanh nhất.'
        : 'Mức mặc định của model' + (model.defaultEffort ? ': ' + effortLabel(model.defaultEffort) : '') + '.' },
      ...model.efforts.map(value => ({ id: value, label: effortLabel(value), title: effortHints[value] })),
    ],
    pick(id) {
      effort = id;
      savedSettings.set(modelKey, modelId);
      savedSettings.set(effortKey, effort);
    },
  };
}

let levelOpen = false;

function setLevelOpen(open) {
  levelOpen = open;
  if (open) optionOpen = null;
  renderLevel();
  syncOptions();
}

// ---- Narrow panel: one row of buttons for model, variants and level; a wide one shows every choice ----
let compact = false;
let optionOpen = null; // 'provider' or 'variant', only in a narrow panel

const compactLabels = {
  'restore-selection': ['↺ Vùng chọn cũ', '↺'], 'copy-image': ['⧉ Chép ảnh', '⧉'], 'preview-send': ['Xem ảnh sẽ gửi', '👁'],
  'add-selection-reference': ['+ Vùng chọn', '+ Vùng'], 'add-document-reference': ['+ Toàn ảnh', '+ Ảnh'], 'add-reference': ['+ Tệp…', '+ Tệp'],
};

function syncOptions() {
  const choices = Boolean(account?.antigravity);
  if (!compact) optionOpen = null;
  byId('options-row').hidden = !compact || toolsMode;
  byId('provider-row').hidden = toolsMode || !choices || (compact && optionOpen !== 'provider');
  byId('variant-row').hidden = toolsMode || (compact && (optionOpen !== 'variant' || !editMode));
  // The row stays for the level and the time; the number of variants means nothing for an upscale.
  byId('variant-buttons').hidden = !editMode || upscaling();
  byId('variant-label').textContent = editMode && !upscaling() ? 'Biến thể' : 'Mức';
  byId('upscale-row').hidden = !upscaling();
  byId('upscale-note').hidden = !upscaling();
  if (!compact) return;
  const provider = providerChoices().find(item => item.id === currentProvider());
  const paint = (id, hidden, open, label, title) => {
    const node = byId(id);
    node.hidden = hidden;
    node.textContent = label + ' ▾';
    node.setAttribute('title', title);
    node.setAttribute('aria-expanded', String(open));
  };
  paint('provider-toggle', !choices, optionOpen === 'provider', provider?.label ?? providerName(), 'Đổi model ảnh: ' + providerName());
  paint('variant-toggle', !editMode || upscaling(), optionOpen === 'variant', '×' + variantChoice, 'Số biến thể: ' + variantChoice);
}

function setOptionOpen(option) {
  optionOpen = option;
  levelOpen = false;
  renderLevel();
  syncOptions();
}

// Also when the choice already in use is pressed: it was looked at, and the row closes.
function closeOnPick(nodes) {
  for (const node of nodes) node.addEventListener('click', () => { if (optionOpen && !busy) setOptionOpen(null); });
}

// Two limits, so that it does not flicker while the panel is dragged around one.
function layoutPanel() {
  const width = document.body.getBoundingClientRect().width;
  if (!width) return; // hidden
  if (!byId('settings-view').hidden) layoutSettings(width);
  const next = width < (compact ? 380 : 360);
  if (next === compact) return;
  compact = next;
  document.body.setAttribute('data-size', compact ? 'compact' : '');
  (compact ? byId('options-row') : byId('variant-row')).appendChild(byId('level-toggle'));
  for (const [id, labels] of Object.entries(compactLabels)) {
    byId(id).textContent = labels[compact ? 1 : 0];
    byId(id).setAttribute('aria-label', labels[0]);
  }
  paintModeTabs();
  updateHeader();
  updatePromptComposer();
  syncOptions();
}

function renderLevel() {
  const levels = toolsMode ? null : imageLevels();
  if (!levels) levelOpen = false;
  const toggle = byId('level-toggle');
  const limit = unitLimit(currentProvider()) || 1;
  byId('level-time').textContent = '≈ ' + clock(expectedImageMs() * (upscaling() ? Math.ceil((upscaleQuotes[upscaleChoice]?.count ?? upscale.tileLimits.saving) / limit) : useFlow() ? 1 : Math.ceil((editMode ? variantChoice : 1) / limit)));
  byId('level-name').textContent = levels?.label ?? '';
  byId('level-arrow').hidden = !levels;
  toggle.setAttribute('class', levels ? 'can-open' : '');
  toggle.setAttribute('aria-expanded', String(levelOpen));
  toggle.setAttribute('tabindex', levels ? '0' : '-1');
  toggle.setAttribute('title', levels ? 'Đổi mức: ' + levels.label + (levels.title ? ' · ' + levels.title : '') : 'Thời gian ước tính');
  byId('level-picker').hidden = !levelOpen;
  if (!levelOpen) return;
  byId('level-hint').textContent = levels.hint;
  segmentedControl(byId('level-buttons'), levels.choices, levels.current, id => {
    levels.pick(id);
    setLevelOpen(false);
  }, { check: false });
}

for (const option of ['provider', 'variant']) {
  byId(option + '-toggle').addEventListener('click', () => { if (!busy) setOptionOpen(optionOpen === option ? null : option); });
}
const toggleLevel = () => { if (!busy && imageLevels()) setLevelOpen(!levelOpen); };
byId('recent-toggle').addEventListener('click', () => { if (!busy) setHistoryOpen(!historyOpen); });
for (const id of ['settings-toggle', 'connect', 'generate', 'edit', 'tools', 'restore-selection', 'copy-image', 'add-selection-reference', 'add-layer-reference',
  'add-document-reference', 'add-reference', 'fill-action', 'swap-action', 'upscale-action', 'rewrite', 'preview-send', 'recent-toggle',
  'provider-toggle', 'variant-toggle']) plainButton(byId(id));
byId('level-toggle').addEventListener('click', toggleLevel);
byId('level-toggle').addEventListener('keydown', event => {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  toggleLevel();
});

function chooseEffort(preferred) {
  const model = models.find(item => item.id === modelId);
  effort = model?.efforts?.includes(preferred) ? preferred : '';
  renderLevel();
  syncModelControls();
}

function syncReferenceControls() {
  const disabled = busy || references.length >= referenceLimit;
  for (const id of ['add-selection-reference', 'add-reference', 'add-document-reference',
    'add-layer-reference']) {
    byId(id).disabled = disabled;
  }
  for (const button of referenceButtons) button.disabled = busy;
}

function renderReferences() {
  const gallery = byId('references');
  gallery.textContent = '';
  referenceButtons = [];
  references.forEach((file, index) => {
    const card = document.createElement('div');
    card.setAttribute('class', 'reference-card');
    const image = document.createElement('img');
    image.setAttribute('class', 'reference-preview');
    image.setAttribute('alt', 'Ảnh ' + (index + 1));
    if (file.preview) image.setAttribute('src', file.preview);
    const label = document.createElement('span');
    label.setAttribute('class', 'reference-label');
    label.setAttribute('title', file.name);
    label.textContent = (index + 1) + ' · ' + file.name + (file.character ? ' · Profile' : '');
    const remove = document.createElement('sp-action-button');
    remove.setAttribute('class', 'reference-remove');
    remove.setAttribute('quiet', '');
    remove.setAttribute('aria-label', 'Gỡ ảnh ' + file.name);
    remove.textContent = 'Gỡ';
    remove.addEventListener('click', () => {
      if (busy) return;
      references = references.filter(item => item !== file);
      renderReferences();
    });
    card.appendChild(image);
    card.appendChild(label);
    const role = document.createElement('sp-dropdown');
    role.setAttribute('aria-label', 'Vai trò ảnh ' + (index + 1));
    role.setAttribute('placeholder', referenceRoles[0].name);
    const menu = document.createElement('sp-menu');
    menu.setAttribute('slot', 'options');
    for (const choice of referenceRoles) {
      const option = document.createElement('sp-menu-item');
      option.textContent = choice.name;
      if (choice.id === (file.role ?? '')) option.setAttribute('selected', '');
      menu.appendChild(option);
    }
    role.appendChild(menu);
    role.addEventListener('change', event => {
      if (!busy) file.role = referenceRoles[event.target.selectedIndex]?.id ?? '';
    });
    card.appendChild(role);
    const controls = document.createElement('div');
    controls.setAttribute('class', 'row reference-actions');
    for (const direction of [-1, 1]) {
      const destination = index + direction;
      if (destination < 0 || destination >= references.length) continue;
      const move = document.createElement('sp-action-button');
      move.setAttribute('quiet', '');
      move.setAttribute('aria-label', direction < 0 ? 'Đưa ảnh lên trước' : 'Đưa ảnh ra sau');
      move.textContent = direction < 0 ? '←' : '→';
      move.addEventListener('click', () => {
        if (busy) return;
        references.splice(index, 1);
        references.splice(destination, 0, file);
        renderReferences();
      });
      controls.appendChild(move);
      referenceButtons.push(move);
    }
    controls.appendChild(remove);
    card.appendChild(controls);
    gallery.appendChild(card);
    referenceButtons.push(role, remove);
  });
  byId('reference-label').textContent = 'Ảnh tham chiếu · ' + references.length + '/' + referenceLimit;
  byId('reference-note').textContent = connectedSession && !maxReferences
    ? 'Có thể chọn ảnh ngay. Dừng rồi mở lại Connector trước khi gửi kèm ảnh.'
    : '';
  syncReferenceControls();
}

function loadModels(catalog) {
  models = Array.isArray(catalog) ? catalog : [];
  const saved = savedSettings.get(modelKey);
  const chosen = models.find(model => model.id === saved) || models.find(model => model.isDefault) || models[0];
  modelId = chosen?.id ?? '';
  renderMenu('model-menu', models.map(model => ({ id: model.id, name: model.label || model.id })), modelId);
  chooseEffort(chosen?.id === saved ? savedSettings.get(effortKey) : '');
}

function renderPresets() {
  presetChoices = [{ id: '', name: 'Không áp dụng', style: '' }, ...stylePresets.list()];
  renderMenu('preset-menu', presetChoices, selectedPreset);
  showPreset();
}

// Presets made or changed in the InDesign panel. Never while one is being edited here.
async function syncPresets() {
  if (byId('preset-editor').hidden && await stylePresets.sync() && byId('preset-editor').hidden) renderPresets();
}

function showPreset() {
  const preset = presetChoices.find(item => item.id === selectedPreset);
  byId('preset-note').textContent = preset?.style ?? '';
  byId('preset-name').value = preset?.id.startsWith('custom-') ? preset.name : '';
  byId('preset-style').value = preset?.style ?? '';
  updatePresetCount();
}

function updatePresetCount() {
  const length = (byId('preset-style').value ?? '').trim().length;
  byId('preset-count').textContent = length + ' / ' + stylePresets.maxStyleLength + ' ký tự';
}

function paintModeTabs() {
  const tabs = [['edit', editMode, compact ? 'Sửa vùng' : 'Sửa vùng chọn'], ['generate', !editMode && !toolsMode, 'Tạo ảnh'], ['tools', toolsMode, 'Công cụ']];
  for (const [id, active, label] of tabs) {
    byId(id).setAttribute('aria-pressed', String(active));
    byId(id + '-tab').setAttribute('class', active ? 'mode-tab mode-tab-active' : 'mode-tab');
    byId(id).textContent = label;
  }
}

// Tabs: Sửa vùng chọn (edit), Tạo ảnh, Công cụ (tools: Photoshop-only tools and Codex · Photoshop).
function setMode(edit, tools = false) {
  editMode = edit && !tools;
  toolsMode = tools;
  edit = editMode;
  if (!edit) setSelectionAction('');
  promptRewriter.reset();
  paintModeTabs();
  updatePromptComposer();
  byId('context-card').hidden = !edit;
  byId('preview-send').hidden = !edit;
  closeSendPreview();
  levelOpen = false;
  optionOpen = null;
  syncOptions();
  byId('selection-actions').hidden = !edit;
  byId('generation-controls').hidden = edit || tools;
  byId('tools-view').hidden = !tools;
  for (const id of ['reference-section', 'preset-section']) byId(id).hidden = tools;
  if (tools) renderToolsDocument();
  setHistoryOpen(false);
  updateSubmitLabel();
  refreshSelectionSize();
}

// ---- Connector, account and Codex ----
let account = null;
let accountTools = false;
let checkedSession;
let loginState = null;
let codexInfo = null;
let codexStage = '';
let codexError = '';
let connectorState = 'searching';

function applyStatus(reply, session) {
  const { auth, models: catalog, maxReferences: limit, imageGuidance: guidance } = reply;
  // Not tied to the ChatGPT sign-in: Nano Banana works without it.
  imageGuidance = guidance === true;
  loadModels(catalog);
  maxReferences = limit ?? 0;
  account = {
    auth, plan: reply.plan ?? null, email: reply.email ?? null, workspace: reply.workspace ?? null,
    limits: reply.limits ?? null, codexVersion: reply.codexVersion ?? null,
    connectorVersion: reply.connectorVersion ?? null, installed: reply.installed ?? null,
    pluginInstall: reply.pluginInstall ?? null, pluginTools: Boolean(reply.pluginTools), clipboard: Boolean(reply.clipboard), photoshopRestart: Boolean(reply.photoshopRestart), photoshopAgent: Boolean(reply.photoshopAgent), rewrite: Boolean(reply.rewrite), rewriteSwap: Boolean(reply.rewriteSwap), editShapes: Boolean(reply.editShapes),
    flow: Boolean(reply.flow), chatWeb: Boolean(reply.chatWeb), antigravity: Boolean(reply.antigravity), antigravityInstall: Boolean(reply.antigravityInstall),
    parallelImages: reply.parallelImages ?? null,
  };
  accountTools = reply.accountTools === true;
  connectorState = 'ready';
  checkedSession = session.name;
  connectedSession = session.name;
  renderProvider();
  renderVariantButtons();
  updateSubmitLabel();
  renderReferences();
  updateHeader();
  renderAccount();
  renderCodex();
  renderAntigravity();
  renderFlow();
  renderChatWeb();
  renderVersion();
}

async function checkConnection(session) {
  const reply = await call({ type: 'status' }, session);
  applyStatus(reply, session);
  if (reply.auth === 'chatgpt' && !Array.isArray(reply.models)) {
    return 'Connector đang dùng bản cũ. Khởi động lại Connector để chọn model và effort.';
  }
  if (reply.auth === 'chatgpt') {
    if (pluginBehind()) {
      const action = pluginAction();
      return action ? { text: pluginNote(), action } : pluginNote();
    }
    return connectorOutdated()
      ? { text: 'Connector cũ hơn plugin, một số tính năng sẽ không chạy.', action: { label: 'Xem', onClick: () => showSettings(true, 'system') } }
      : '';
  }
  if (currentProvider() !== 'codex') return '';
  return accountTools
    ? { text: 'Chưa đăng nhập ChatGPT.', action: { label: 'Đăng nhập', onClick: () => startLogin('browser') } }
    : 'Connector bản cũ chưa hỗ trợ đăng nhập trong panel. Cập nhật Connector, hoặc chạy probe.mjs login.';
}

function planLabel(plan) {
  if (!plan || plan === 'unknown') return 'ChatGPT';
  return 'ChatGPT ' + plan.charAt(0).toUpperCase() + plan.slice(1).replace(/_/g, ' ');
}

function updateHeader() {
  const label = byId('connection');
  const action = byId('connect');
  const google = useAntigravity();
  const flowing = useFlow();
  const chatting = useChatWeb();
  const signedIn = chatting ? chatWeb?.signedIn === true : flowing ? flow?.signedIn === true : google ? antigravity?.signedIn !== false : account?.auth === 'chatgpt';
  let text;
  let next = '';
  if (connectorState === 'searching') text = providerName() + ' · Đang tìm Connector…';
  else if (connectorState === 'no-folder') { text = providerName() + ' · Chưa tìm thấy Connector'; next = 'Kết nối'; }
  else if (connectorState === 'no-session') { text = providerName() + ' · Connector chưa chạy'; next = 'Mở Connector'; }
  else if (google) {
    text = 'Nano Banana 3 · ' + (!antigravity ? 'Antigravity' : !antigravity.installed ? 'Chưa cài Antigravity CLI'
      : signedIn ? 'Tài khoản Google' : 'Chưa đăng nhập Google');
    if (antigravity?.installed && !signedIn) next = 'Đăng nhập';
  }
  else if (flowing) {
    text = 'Google Flow · ' + (!flow ? 'Chưa kiểm tra' : signedIn ? 'Đã đăng nhập' : 'Chưa đăng nhập');
    if (flow && !signedIn) next = 'Đăng nhập';
  }
  else if (chatting) {
    text = 'ChatGPT web · ' + (!chatWeb ? 'Chưa kiểm tra' : signedIn ? 'Đã đăng nhập' : 'Chưa đăng nhập');
    if (chatWeb && !signedIn) next = 'Đăng nhập';
  }
  else if (!signedIn) { text = 'Codex · Chưa đăng nhập'; next = accountTools ? 'Đăng nhập' : ''; }
  else text = 'Codex · ' + planLabel(account.plan);
  // A narrow header has room for the name; the dot or the button beside it says the rest.
  label.textContent = compact && connectorState === 'ready' && (signedIn || next) ? text.split(' · ')[0] : text;
  label.setAttribute('title', text + ' · Mở tài khoản trong Cài đặt');
  byId('connection-dot').setAttribute('data-connected', String(connectorState === 'ready' && signedIn));
  action.textContent = next;
  action.hidden = !next;
  action.style.display = next ? '' : 'none';
}

// ---- Image provider: GPT Image through a ChatGPT chat or through Codex, or Nano Banana through the Antigravity CLI ----
const antigravityGuide = 'https://antigravity.google/docs';

function useAntigravity() {
  return imageProvider === 'antigravity' && account?.antigravity !== false;
}

function useFlow() {
  return imageProvider === 'flow' && account?.flow !== false;
}

function useChatWeb() {
  return imageProvider === 'chatgpt' && account?.chatWeb !== false;
}

function chatLevelLabel() {
  return { instant: 'Instant', '': 'Theo cửa sổ Chrome' }[chatLevel] ?? chatLevel;
}

function flowSizeLabel() {
  return flowSize === 'fast' ? '⚡ 1K' : flowSize.toUpperCase();
}

function currentProvider() {
  return useChatWeb() ? 'chatgpt' : useFlow() ? 'flow' : useAntigravity() ? 'antigravity' : 'codex';
}

function providerName(provider = currentProvider()) {
  return { flow: 'Google Flow', antigravity: 'Nano Banana 3', chatgpt: 'ChatGPT' }[provider] ?? 'Codex';
}

function providerSettings(provider = currentProvider()) {
  return { flow: { provider: 'flow', size: flowSize === '2k' ? '2k' : '1k', thinking: flowSize === 'fast' ? 'low' : 'medium' }, antigravity: { provider: 'antigravity' }, chatgpt: { provider: 'chatgpt', level: chatLevel } }[provider] ??
    { model: modelId || null, effort: effort || null };
}

// Short labels; the full name and what it uses are in the tooltip.
function providerChoices() {
  return [
    ...(account?.chatWeb ? [{ id: 'chatgpt', label: 'ChatGPT', title: 'GPT Image · chat trên trang ChatGPT qua cửa sổ Chrome (thử nghiệm)' }] : []),
    { id: 'codex', label: 'Codex', title: 'GPT Image · tài khoản ChatGPT qua Codex' },
    ...(account?.antigravity ? [{ id: 'antigravity', label: 'NB3', title: 'Nano Banana 3 · tài khoản Google qua Antigravity CLI · ảnh khoảng 1K' }] : []),
    ...(account?.flow ? [{ id: 'flow', label: 'Flow', title: 'Nano Banana 3 · Google Flow qua cửa sổ Chrome · 1K/2K · có thể có watermark (thử nghiệm)' }] : []),
  ];
}

function renderProvider() {
  providerButtons = segmentedControl(byId('provider-buttons'), providerChoices(), currentProvider(), id => {
    imageProvider = id;
    savedSettings.set('ttpq.image-provider', id);
    updateHeader();
    levelOpen = false;
    optionOpen = null;
    updateSubmitLabel();
    renderVariantButtons();
    syncOptions();
    if (useAntigravity() && !antigravity?.signedIn) loadAntigravity();
    if (useFlow() && !flow?.signedIn) loadFlow();
    if (useChatWeb() && !chatWeb?.signedIn) loadChatWeb();
  }, { check: false });
  closeOnPick(providerButtons);
  syncOptions();
}

// ---- Google Flow: a Chrome window of its own that the user signs in to ----
async function loadFlow() {
  if (busy || !account?.flow) return;
  await run(async () => {
    flow = await call({ type: 'flow-info' }, await findSession());
    updateHeader();
    if (!useFlow() || flow.signedIn) return '';
    return flow.chrome ? { text: 'Google Flow chưa sẵn sàng.', action: { label: 'Thiết lập Flow', onClick: () => showSettings(true, 'flow') } }
      : 'Google Flow cần Google Chrome. Cài Chrome rồi bấm Kiểm tra lại.';
  });
}

// The user signs in and allows the connection in Chrome; the panel only opens the right page.
async function startFlowLogin() {
  await run(async () => {
    showStatus('Đang mở cửa sổ Flow… lần đầu cần tải thêm một thành phần nhỏ.');
    flow = await call({ type: 'flow-login' }, await findSession());
    flow.signedIn = false;
    updateHeader();
    return 'Đăng nhập Google trong cửa sổ Chrome vừa mở tới khi thấy trang Flow, rồi sang bước 2.';
  });
}

async function allowFlow() {
  await run(async () => {
    flow = { ...await call({ type: 'flow-allow' }, await findSession()), signedIn: false };
    return flow.allowed ? '✓ Cửa sổ Flow đã cho phép kết nối. Bấm 3 · Kết nối.'
      : 'Làm theo trang hướng dẫn vừa mở trong cửa sổ Flow, rồi bấm 3 · Kết nối.';
  });
}

async function connectFlow() {
  await run(async () => {
    showStatus('Đang kết nối… Chrome sẽ hỏi, bấm cho phép trong cửa sổ Flow.');
    flow = await call({ type: 'flow-connect' }, await findSession());
    updateHeader();
    return flow.signedIn ? '✓ Flow đã sẵn sàng. Để cửa sổ Chrome đó mở khi tạo ảnh.'
      : 'Đã kết nối nhưng chưa thấy tài khoản trong cửa sổ Flow. Nếu bạn đã đăng nhập, gửi nhật ký Connector; nếu chưa, làm lại bước 1.';
  });
}

function renderFlow() {
  const card = byId('flow-card');
  card.textContent = '';
  card.hidden = !account?.flow || connectorState !== 'ready';
  if (card.hidden) return;
  card.appendChild(el('span', { class: 'card-title' }, 'Google Flow (thử nghiệm)'));
  card.appendChild(el('span', { class: 'card-sub' }, 'Nano Banana 3 bằng hạn mức Flow của gói Google AI. Chạy trong một cửa sổ Chrome riêng, cần để mở khi tạo ảnh.'));
  if (flow) {
    card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Tài khoản'),
      el('span', { class: 'kv-value' }, !flow.chrome ? 'Chưa có Google Chrome' : flow.signedIn ? 'Đã đăng nhập' : 'Chưa đăng nhập')));
  }
  card.appendChild(el('span', { class: 'card-note' }, 'Google có thể đóng watermark nhìn thấy được tùy khu vực và gói; TTPQ giữ nguyên ảnh Flow trả về. ' +
    'Ảnh gửi đi và ảnh kết quả được lưu trong dự án “TTPQ AI Studio” trên Flow.'));
  card.appendChild(el('span', { class: 'card-note warn' }, 'Tự động hóa trang Flow có thể trái điều khoản của Google và khiến tài khoản bị hạn chế.'));
  if (!flow?.signedIn) {
    card.appendChild(el('span', { class: 'card-note' }, 'Làm lần lượt: 1. đăng nhập Google; 2. cho phép kết nối trong Chrome (từ bản 144); 3. kết nối và bấm cho phép khi Chrome hỏi.'));
  }
  const actions = el('div', { class: 'card-actions' },
    cardButton((flow?.signedIn ? '✓ ' : '') + '1 · Đăng nhập', startFlowLogin, { disabled: busy, title: 'Mở cửa sổ Chrome của Flow để đăng nhập Google' }),
    cardButton((flow?.allowed ? '✓ ' : '') + '2 · Cho phép', allowFlow, { disabled: busy, title: 'Mở trang hướng dẫn cho phép kết nối trong cửa sổ Flow' }),
    cardButton('3 · Kết nối', connectFlow, { disabled: busy, title: 'Kết nối Connector với cửa sổ Flow' }),
    cardButton('↻', loadFlow, { disabled: busy, title: 'Kiểm tra lại' }));
  card.appendChild(actions);
}

// ---- ChatGPT web: a tab in the same Chrome window as Flow ----
async function loadChatWeb() {
  if (busy || !account?.chatWeb) return;
  await run(async () => {
    chatWeb = await call({ type: 'chat-info' }, await findSession());
    updateHeader();
    if (!useChatWeb() || chatWeb.signedIn) return '';
    return chatWeb.chrome ? { text: 'ChatGPT web chưa sẵn sàng.', action: { label: 'Thiết lập ChatGPT', onClick: () => showSettings(true, 'chat') } }
      : 'ChatGPT web cần Google Chrome. Cài Chrome rồi bấm Kiểm tra lại.';
  });
}

async function startChatLogin() {
  await run(async () => {
    showStatus('Đang mở ChatGPT trong cửa sổ Chrome của TTPQ…');
    chatWeb = { ...await call({ type: 'chat-login' }, await findSession()), signedIn: false };
    updateHeader();
    return 'Đăng nhập ChatGPT trong cửa sổ Chrome vừa mở, rồi sang bước 2.';
  });
}

async function allowChatWeb() {
  await run(async () => {
    chatWeb = { ...await call({ type: 'chat-allow' }, await findSession()), signedIn: false };
    return chatWeb.allowed ? '✓ Cửa sổ Chrome đã cho phép kết nối. Bấm 3 · Kết nối.'
      : 'Làm theo trang hướng dẫn vừa mở trong cửa sổ Chrome, rồi bấm 3 · Kết nối.';
  });
}

async function connectChatWeb() {
  await run(async () => {
    showStatus('Đang kết nối… Chrome sẽ hỏi, bấm cho phép trong cửa sổ Chrome của TTPQ.');
    chatWeb = await call({ type: 'chat-connect' }, await findSession());
    updateHeader();
    return chatWeb.signedIn ? '✓ ChatGPT web đã sẵn sàng. Để cửa sổ Chrome đó mở khi tạo ảnh.'
      : 'Đã kết nối nhưng ChatGPT chưa đăng nhập. Đăng nhập trong cửa sổ Chrome đó rồi bấm lại 3 · Kết nối.';
  });
}

function renderChatWeb() {
  renderLevel(); // the list of levels comes with the connection
  const card = byId('chat-card');
  card.textContent = '';
  card.hidden = !account?.chatWeb || connectorState !== 'ready';
  if (card.hidden) return;
  card.appendChild(el('span', { class: 'card-title' }, 'ChatGPT web (thử nghiệm)'));
  card.appendChild(el('span', { class: 'card-sub' }, 'GPT Image trong một đoạn chat trên trang ChatGPT. Dùng chung cửa sổ Chrome riêng với Google Flow, cần để mở khi tạo ảnh.'));
  if (chatWeb) {
    card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Tài khoản'),
      el('span', { class: 'kv-value' }, !chatWeb.chrome ? 'Chưa có Google Chrome' : chatWeb.signedIn ? 'Đã đăng nhập' : 'Chưa đăng nhập')));
  }
  card.appendChild(el('span', { class: 'card-note' }, (chatWeb?.levels?.length ? '' : 'Bấm 3 · Kết nối để đọc thêm các mức trả lời tài khoản này có. ') +
    'Chọn mức trả lời ở màn hình chính, cạnh thời gian ước tính.'));
  card.appendChild(el('span', { class: 'card-note' }, 'Mỗi ảnh là một đoạn chat mới, lưu trong lịch sử ChatGPT của bạn.'));
  card.appendChild(el('span', { class: 'card-note warn' }, 'Điều khoản của OpenAI cấm lấy kết quả ChatGPT bằng cách tự động. Tài khoản có thể bị hạn chế, kể cả phần Codex nếu dùng cùng tài khoản.'));
  if (!chatWeb?.signedIn) {
    card.appendChild(el('span', { class: 'card-note' }, 'Làm lần lượt: 1. đăng nhập ChatGPT; 2. cho phép kết nối trong Chrome (bỏ qua nếu đã làm cho Flow); 3. kết nối và bấm cho phép khi Chrome hỏi.'));
  }
  card.appendChild(el('div', { class: 'card-actions' },
    cardButton((chatWeb?.signedIn ? '✓ ' : '') + '1 · Đăng nhập', startChatLogin, { disabled: busy, title: 'Mở ChatGPT trong cửa sổ Chrome của TTPQ để đăng nhập' }),
    cardButton((chatWeb?.allowed ? '✓ ' : '') + '2 · Cho phép', allowChatWeb, { disabled: busy, title: 'Mở trang hướng dẫn cho phép kết nối trong cửa sổ Chrome của TTPQ' }),
    cardButton('3 · Kết nối', connectChatWeb, { disabled: busy, title: 'Kết nối Connector với ChatGPT' }),
    cardButton('↻', loadChatWeb, { disabled: busy, title: 'Kiểm tra lại' })));
}

async function loadAntigravity() {
  if (busy || !account?.antigravity) return;
  await run(async () => {
    antigravity = await call({ type: 'antigravity-info' }, await findSession());
    updateHeader();
    if (!useAntigravity()) return '';
    if (!antigravity.installed) {
      return { text: 'Chưa cài Antigravity CLI trên máy này.', action: installAction() };
    }
    if (!antigravity.signedIn) {
      return { text: antigravity.error || 'Chưa đăng nhập Google cho Nano Banana 3.', action: { label: 'Đăng nhập Google', onClick: startGoogleLogin } };
    }
    return '';
  });
}

// Older Connectors cannot install it, so they only get the link to Google's guide.
function installAction() {
  return account?.antigravityInstall
    ? { label: 'Cài Antigravity CLI', onClick: installAntigravity }
    : { label: 'Xem cách cài', onClick: openAntigravityGuide };
}

async function installAntigravity() {
  await run(async () => {
    showStatus('Đang tải và cài Antigravity CLI từ Google, có thể mất vài phút…');
    antigravity = await call({ type: 'antigravity-install' }, await findSession());
    updateHeader();
    if (antigravity.signedIn) return 'Đã cài Antigravity CLI. Nano Banana 3 đã sẵn sàng.';
    await call({ type: 'antigravity-login' }, await findSession());
    return { text: 'Đã cài Antigravity CLI và mở cửa sổ đăng nhập. Đăng nhập Google trong trình duyệt, chọn gói nếu cửa sổ lệnh hỏi, rồi bấm Kiểm tra lại.',
      action: { label: 'Kiểm tra lại', onClick: loadAntigravity } };
  });
}

async function openAntigravityGuide() {
  await run(async () => {
    const failure = await shell.openExternal(antigravityGuide, 'Mở hướng dẫn cài Antigravity CLI trong trình duyệt');
    if (failure) throw new Error('Không mở được trình duyệt. Truy cập ' + antigravityGuide);
    return { text: 'Cài Antigravity CLI xong thì bấm Kiểm tra lại.', action: { label: 'Kiểm tra lại', onClick: loadAntigravity } };
  });
}

async function startGoogleLogin() {
  await run(async () => {
    await call({ type: 'antigravity-login' }, await findSession());
    return { text: 'Đã mở cửa sổ đăng nhập. Đăng nhập trong trình duyệt, chọn gói nếu cửa sổ lệnh hỏi, rồi bấm Kiểm tra lại.',
      action: { label: 'Kiểm tra lại', onClick: loadAntigravity } };
  });
}

function renderAntigravity() {
  const card = byId('antigravity-card');
  card.textContent = '';
  card.hidden = !account?.antigravity || connectorState !== 'ready';
  if (card.hidden) return;
  card.appendChild(el('span', { class: 'card-title' }, 'Nano Banana 3 · Google'));
  const actions = el('div', { class: 'card-actions' });
  const check = cardButton(antigravity ? 'Kiểm tra lại' : 'Kiểm tra', loadAntigravity, { disabled: busy });
  if (!antigravity) {
    card.appendChild(el('span', { class: 'card-sub' }, 'Tạo ảnh bằng tài khoản Google cá nhân qua Antigravity CLI, không cần API key.'));
    actions.appendChild(check);
  } else if (!antigravity.installed) {
    card.appendChild(el('span', { class: 'card-note warn' }, 'Chưa cài Antigravity CLI (agy) trên máy này.'));
    if (account.antigravityInstall) {
      card.appendChild(el('span', { class: 'card-note' }, 'Tải từ Google và cài cho riêng người dùng này, không cần quyền Administrator. Antigravity CLI là phần mềm của Google, có điều khoản sử dụng riêng.'));
    }
    const install = installAction();
    actions.appendChild(cardButton(install.label, install.onClick, { cta: true, disabled: busy }));
    if (account.antigravityInstall) actions.appendChild(cardButton('Hướng dẫn của Google', openAntigravityGuide, { disabled: busy }));
    actions.appendChild(check);
  } else {
    card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Antigravity CLI'),
      el('span', { class: 'kv-value' }, antigravity.version || 'không rõ')));
    card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Tài khoản Google'),
      el('span', { class: 'kv-value' }, antigravity.signedIn ? 'Đã đăng nhập' : 'Chưa đăng nhập')));
    if (antigravity.error) card.appendChild(el('span', { class: 'card-note error' }, antigravity.error));
    for (const limit of antigravity.signedIn ? antigravity.limits ?? [] : []) {
      if (!Number.isFinite(limit.remaining)) continue;
      card.appendChild(el('div', { class: 'kv' },
        el('span', { class: 'kv-key' }, limit.window === '5h' ? 'Hạn mức 5 giờ' : limit.window === 'weekly' ? 'Hạn mức tuần' : limit.window),
        el('span', { class: 'kv-value' }, 'còn ' + Math.round(limit.remaining * 100) + '%' +
          (limit.resetsAt ? ' · đặt lại ' + formatReset(limit.resetsAt) : ''))));
    }
    if (!antigravity.signedIn) actions.appendChild(cardButton('Đăng nhập Google', startGoogleLogin, { cta: true, disabled: busy }));
    actions.appendChild(check);
    if (antigravity.signedIn) actions.appendChild(cardButton('Đổi tài khoản', startGoogleLogin, { disabled: busy }));
    card.appendChild(el('span', { class: 'card-note' }, 'Google có thể giới hạn riêng số lượt tạo ảnh mà không hiện trong hạn mức ở trên.'));
  }
  card.appendChild(actions);
}

async function useConnectionFolder(folder) {
  bridge = folder;
  try {
    savedSettings.set(connectionKey, await localFileSystem.createPersistentToken(folder));
  } catch {
    // Full access can reopen the default folder without a token.
  }
}

// The Connector writes to ~/TTPQ AI Studio Connection unless told otherwise; with full file
// access the panel opens it without asking the user to find it.
async function findDefaultFolder() {
  try {
    const home = require('os').homedir();
    if (!home) return null;
    const path = home.replace(/\\/g, '/').replace(/\/$/, '') + '/TTPQ AI Studio Connection';
    const entry = await localFileSystem.getEntryWithUrl('file:' + (path.startsWith('/') ? '' : '/') + path);
    if (!entry?.isFolder) return null;
    await entry.getEntries();
    return entry;
  } catch {
    return null;
  }
}

async function chooseConnectionFolder() {
  if (busy) return;
  await run(async () => {
    const folder = await localFileSystem.getFolder();
    if (!folder) return 'Chưa chọn thư mục kết nối.';
    const previous = bridge;
    bridge = folder;
    let session;
    try {
      session = await findSession();
    } catch (error) {
      const empty = !(await folder.getEntries()).some(entry => entry.name === 'connector.json' || /^session-/i.test(entry.name));
      if (empty) {
        bridge = previous;
        throw new Error('Chọn thư mục TTPQ AI Studio Connection mà Connector in ra, không chọn thư mục session-… bên trong.');
      }
    }
    await useConnectionFolder(folder);
    if (!session) {
      connectorState = 'no-session';
      updateHeader();
      return { text: 'Đã nhận thư mục. Connector chưa chạy.', action: { label: 'Mở Connector', onClick: openConnector } };
    }
    return checkConnection(session);
  });
}

async function readConnectorInfo() {
  try {
    const file = await bridge.getEntry('connector.json');
    return JSON.parse(await file.read());
  } catch {
    return null;
  }
}

async function waitForSession(previousName, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const session = await findSession();
      if (session.name !== previousName) return session;
    } catch {
      // Not up yet.
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return null;
}

async function openConnector() {
  if (busy) return;
  await run(async () => {
    if (!bridge) {
      const folder = await findDefaultFolder();
      if (folder) await useConnectionFolder(folder);
    }
    if (!bridge) throw new Error('Chưa từng chạy Connector trên máy này. Mở TTPQ Connector (shortcut trên Desktop hoặc trong thư mục cài) một lần.');
    const info = await readConnectorInfo();
    const target = info?.macApp || info?.windowsLauncher;
    if (!target) throw new Error('Chưa biết Connector nằm ở đâu. Mở TTPQ Connector bằng shortcut một lần; lần sau panel tự mở được.');
    const failure = await shell.openPath(target, 'Mở TTPQ Connector để kết nối Photoshop với ChatGPT');
    if (failure) throw new Error('Không mở được Connector: ' + failure);
    showStatus('Đang mở Connector… lần đầu có thể mất 1–2 phút để tải Codex.');
    const session = await waitForSession(undefined, 180_000);
    if (!session) throw new Error('Connector chưa sẵn sàng sau 3 phút. Xem connector.log trong thư mục kết nối.');
    return checkConnection(session);
  });
}

function connectAction() {
  if (connectorState === 'ready' && (useFlow() || useChatWeb())) return showSettings(true, providerPage());
  if (connectorState === 'ready' && useAntigravity()) return startGoogleLogin();
  if (connectorState === 'no-folder') return chooseConnectionFolder();
  if (connectorState === 'no-session') return openConnector();
  return startLogin('browser');
}

// ---- Sign-in ----
async function openLink(url) {
  if (!url) return false;
  try {
    const failure = await shell.openExternal(url, 'Mở trang đăng nhập ChatGPT trong trình duyệt');
    return !failure;
  } catch {
    return false;
  }
}

async function copyText(text, done) {
  try {
    await navigator.clipboard.setContent({ 'text/plain': text });
    showStatus(done);
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      showStatus(done);
    } catch {
      showStatus('Không sao chép được. Hãy chọn và sao chép thủ công.');
    }
  }
}

async function startLogin(method) {
  showSettings(true, 'codex');
  if (busy) return;
  await run(async () => {
    const session = await findSession();
    if (checkedSession !== session.name) await checkConnection(session);
    if (!accountTools) throw new Error('Connector đang chạy bản cũ chưa hỗ trợ đăng nhập trong panel. Dừng rồi mở lại Connector bản mới.');
    loginState = { method, startedAt: Date.now(), info: null, opened: false };
    renderAccount();
    const timer = setInterval(renderLoginWait, 1000);
    try {
      const reply = await call({ type: 'login', method }, session, {
        onPoll: async (names, job) => {
          if (!loginState || loginState.info || !names.has('login.json')) return;
          loginState.info = JSON.parse(await (await job.getEntry('login.json')).read());
          renderAccount();
          const url = method === 'device' ? loginState.info.verificationUrl : loginState.info.authUrl;
          loginState.opened = await openLink(url);
          renderAccount();
        },
      });
      if (cancelRequested) return 'Đã hủy đăng nhập.';
      loginState = null;
      applyStatus(reply, session);
      return reply.auth === 'chatgpt'
        ? '✓ Đã đăng nhập ' + (reply.email || 'ChatGPT') + '.'
        : 'Chưa đăng nhập được ChatGPT.';
    } catch (error) {
      if (cancelRequested) return 'Đã hủy đăng nhập.';
      throw error;
    } finally {
      clearInterval(timer);
      loginState = null;
      renderAccount();
    }
  });
}

async function signOut(thenSignIn) {
  if (busy) return;
  await run(async () => {
    const session = await findSession();
    const reply = await call({ type: 'logout' }, session);
    applyStatus(reply, session);
    return 'Đã đăng xuất ChatGPT.';
  });
  if (thenSignIn && account?.auth !== 'chatgpt') await startLogin('browser');
}

async function requestCancel() {
  try {
    if (activeJob) {
      const job = activeJob;
      cancelRequested = true;
      byId('cancel').disabled = true;
      setStage('Đang yêu cầu hủy…');
      const marker = await job.createFile('cancel', { overwrite: true });
      await marker.write('cancel');
    }
  } catch (error) {
    if (activeJob) {
      cancelRequested = false;
      byId('cancel').disabled = false;
      showStatus(error.message);
    }
  }
}

// ---- Settings cards ----
// A button drawn by the panel (class btn): keyboard, and a writable .disabled that run() can lock it with.
// .disabled only shows here; what the button does has to check it, or busy.
function plainButton(node) {
  let disabled = false;
  Object.defineProperty(node, 'disabled', {
    get: () => disabled,
    set: value => {
      disabled = Boolean(value);
      node.setAttribute('aria-disabled', String(disabled));
      node.setAttribute('tabindex', disabled ? '-1' : '0');
    },
  });
  node.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (!disabled) node.click();
  });
  return node;
}

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === false || value == null) continue;
    node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function cardButton(label, onClick, options = {}) {
  const filled = options.cta || options.secondary;
  const node = el(filled ? 'sp-button' : 'sp-action-button', {
    variant: options.cta ? 'cta' : options.secondary ? 'secondary' : null,
    size: filled ? 's' : null,
    quiet: !filled || null, title: options.title, 'aria-label': options.title,
  }, label);
  node.addEventListener('click', () => { if (!node.disabled) onClick(); });
  node.disabled = Boolean(options.disabled);
  return node;
}

function formatReset(ms) {
  if (!ms) return '';
  const date = new Date(ms);
  const time = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
  if (date.toDateString() === new Date().toDateString()) return time;
  return time + ' ' + String(date.getDate()).padStart(2, '0') + '/' + String(date.getMonth() + 1).padStart(2, '0');
}

function windowLabel(minutes) {
  if (!minutes) return 'Hạn mức';
  if (minutes % 1440 === 0) return 'Hạn mức ' + (minutes / 1440) + ' ngày';
  if (minutes % 60 === 0) return 'Hạn mức ' + (minutes / 60) + ' giờ';
  return 'Hạn mức ' + minutes + ' phút';
}

function renderLimits(limits) {
  if (!limits?.windows?.length) return [];
  return limits.windows.map(window => {
    const used = Math.max(0, Math.min(100, Math.round(window.usedPercent ?? 0)));
    return el('div', { class: 'limit' },
      el('div', { class: 'limit-head' },
        el('span', {}, windowLabel(window.windowMinutes) + ' · đã dùng ' + used + '%'),
        el('span', {}, window.resetsAt ? 'đặt lại ' + formatReset(window.resetsAt) : '')),
      el('div', { class: 'limit-track' },
        el('div', { class: 'limit-fill' + (used >= 100 ? ' full' : used >= 80 ? ' high' : ''), style: 'width: ' + used + '%' })));
  });
}

function renderLoginWait() {
  const wait = byId('login-wait');
  if (!wait || !loginState) return;
  const seconds = Math.floor((Date.now() - loginState.startedAt) / 1000);
  wait.textContent = (loginState.info ? 'Đang chờ xác nhận trên trình duyệt… ' : 'Đang chuẩn bị đăng nhập… ') +
    Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function renderAccount() {
  const card = byId('account-card');
  card.textContent = '';
  if (loginState) {
    const info = loginState.info;
    const device = loginState.method === 'device';
    card.appendChild(el('span', { class: 'card-title' }, device ? 'Đăng nhập bằng mã thiết bị' : 'Đăng nhập ChatGPT'));
    if (!info) {
      card.appendChild(el('span', { class: 'card-sub' }, 'Connector đang chuẩn bị phiên đăng nhập…'));
    } else if (device) {
      card.appendChild(el('span', { class: 'card-sub' }, 'Mở trang dưới đây, đăng nhập ChatGPT rồi nhập mã:'));
      card.appendChild(el('div', { class: 'login-code', title: 'Mã xác minh' }, info.userCode ?? ''));
      card.appendChild(el('span', { class: 'login-link' }, (info.verificationUrl ?? '').replace(/^https?:\/\//, '')));
      card.appendChild(el('div', { class: 'card-actions' },
        cardButton('Mở trang', () => openLink(info.verificationUrl), { cta: true }),
        cardButton('Sao chép mã', () => copyText(info.userCode, 'Đã sao chép mã.')),
        cardButton('Sao chép link', () => copyText(info.verificationUrl, 'Đã sao chép link.'))));
    } else {
      card.appendChild(el('span', { class: 'card-sub' }, loginState.opened
        ? 'Trình duyệt đã mở trang đăng nhập. Đăng nhập xong, panel tự kết nối.'
        : 'Không tự mở được trình duyệt. Bấm Mở trang, hoặc sao chép link vào trình duyệt trên máy này.'));
      card.appendChild(el('div', { class: 'card-actions' },
        cardButton('Mở trang', () => openLink(info.authUrl), { cta: !loginState.opened, secondary: loginState.opened }),
        cardButton('Sao chép link', () => copyText(info.authUrl, 'Đã sao chép link đăng nhập. Không chia sẻ link này.'))));
    }
    card.appendChild(el('span', { id: 'login-wait', class: 'login-wait' }));
    card.appendChild(el('div', { class: 'card-actions' }, cardButton('Hủy', requestCancel)));
    if (!device && info) {
      card.appendChild(el('span', { class: 'card-note' },
        'Trình duyệt báo lỗi hoặc không quay lại được? Hủy rồi chọn “Dùng mã thiết bị”.'));
    }
    renderLoginWait();
    return;
  }
  if (connectorState !== 'ready') {
    card.appendChild(el('span', { class: 'card-title' }, 'Tài khoản ChatGPT'));
    card.appendChild(el('span', { class: 'card-sub' }, connectorState === 'searching' ? 'Đang tìm Connector…'
      : 'Cần Connector đang chạy để đăng nhập và tạo ảnh.'));
    if (connectorState !== 'searching') {
      card.appendChild(el('div', { class: 'card-actions' }, connectorState === 'no-folder'
        ? cardButton('Chọn thư mục kết nối', chooseConnectionFolder, { cta: true, disabled: busy })
        : cardButton('Mở Connector', openConnector, { cta: true, disabled: busy })));
    }
    return;
  }
  if (account?.auth !== 'chatgpt') {
    card.appendChild(el('span', { class: 'card-title' }, 'Đăng nhập ChatGPT'));
    card.appendChild(el('span', { class: 'card-sub' }, 'Dùng GPT Image bằng tài khoản ChatGPT, không cần API key. Phiên đăng nhập lưu trên máy này.'));
    if (!accountTools) {
      card.appendChild(el('span', { class: 'card-note warn' }, 'Connector đang chạy bản cũ. Dừng rồi mở lại Connector để đăng nhập ngay trong panel.'));
      return;
    }
    card.appendChild(el('div', { class: 'card-actions' },
      cardButton('Đăng nhập bằng trình duyệt', () => startLogin('browser'), { cta: true, disabled: busy }),
      cardButton('Dùng mã thiết bị', () => startLogin('device'), { disabled: busy,
        title: 'Dùng khi trình duyệt không quay lại được Connector' })));
    return;
  }
  const name = account.email || planLabel(account.plan);
  card.appendChild(el('div', { class: 'account-head' },
    el('div', { class: 'account-avatar', 'aria-hidden': 'true' }, name.charAt(0).toUpperCase()),
    el('div', { class: 'account-text' },
      el('span', { class: 'account-email', title: name }, name),
      el('span', { class: 'card-sub' }, 'Đã đăng nhập · ' + planLabel(account.plan) + (account.workspace ? ' · ' + account.workspace : '')))));
  for (const row of renderLimits(account.limits)) card.appendChild(row);
  if (account.limits?.allowed === false) {
    card.appendChild(el('span', { class: 'card-note warn' }, 'Đã hết hạn mức Codex. Chờ tới giờ đặt lại để tạo ảnh tiếp.'));
  }
  card.appendChild(el('div', { class: 'card-actions' },
    cardButton('Làm mới', refreshAccount, { disabled: busy }),
    cardButton('Đổi tài khoản', () => signOut(true), { disabled: busy }),
    cardButton('Đăng xuất', () => signOut(false), { disabled: busy })));
}

async function refreshAccount() {
  if (busy) return;
  await run(async () => checkConnection(await findSession()));
}

function renderCodex() {
  const card = byId('codex-card');
  card.textContent = '';
  card.appendChild(el('span', { class: 'card-title' }, 'Connector & Codex'));
  const connectorText = { searching: 'Đang tìm…', 'no-folder': 'Chưa tìm thấy', 'no-session': 'Chưa chạy', ready: 'Đang chạy' }[connectorState];
  card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Connector'),
    el('span', { class: 'kv-value' }, connectorText)));
  if (connectorState !== 'ready') return;
  const current = codexInfo?.current ?? account?.codexVersion;
  if (!accountTools || !current) {
    card.appendChild(el('span', { class: 'card-note warn' }, 'Connector bản cũ chưa hỗ trợ cập nhật Codex trong panel.'));
    return;
  }
  const verified = codexInfo?.verified;
  const badge = !verified ? null : current === verified ? el('span', { class: 'badge ok' }, 'đã kiểm chứng')
    : el('span', { class: 'badge warn' }, 'chưa kiểm chứng');
  card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Codex CLI'),
    el('span', { class: 'kv-value' }, current, badge)));
  const latest = codexInfo?.latest;
  if (latest) {
    card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Mới nhất'),
      el('span', { class: 'kv-value' }, latest + (latest === current ? ' · đang dùng' : ''))));
  }
  if (codexStage) card.appendChild(el('span', { class: 'card-note' }, codexStage));
  if (codexError) card.appendChild(el('span', { class: 'card-note error' }, codexError));
  if (codexInfo?.checkError) card.appendChild(el('span', { class: 'card-note warn' }, codexInfo.checkError));
  const actions = el('div', { class: 'card-actions' });
  if (latest && latest !== current) {
    if (codexInfo.latestSupported === false) {
      card.appendChild(el('span', { class: 'card-note warn' },
        'Codex ' + latest + ' cần Node ' + codexInfo.latestEngines + ', Connector đang chạy Node ' + codexInfo.node + '. Cài lại bộ cài mới để cập nhật.'));
    } else {
      actions.appendChild(cardButton('Cập nhật lên ' + latest, () => switchCodex('update', latest), { cta: true, disabled: busy }));
    }
  }
  if (verified && verified !== current && verified !== latest) {
    actions.appendChild(cardButton('Dùng bản kiểm chứng ' + verified, () => switchCodex('update', verified), { secondary: true, disabled: busy }));
  }
  if (codexInfo?.previous && codexInfo.previous !== current) {
    actions.appendChild(cardButton('Quay lại ' + codexInfo.previous, () => switchCodex('rollback', codexInfo.previous), { disabled: busy }));
  }
  actions.appendChild(cardButton('Kiểm tra bản mới', () => loadCodexInfo(true), { disabled: busy }));
  card.appendChild(actions);
  if (latest && latest !== current && latest !== verified && codexInfo.latestSupported !== false) {
    card.appendChild(el('span', { class: 'card-note' },
      'Bản mới chưa được kiểm chứng với plugin. Connector tải về và chạy thử trước (không tốn lượt tạo ảnh); nếu lỗi vẫn giữ bản đang dùng. Có thể quay lại bản cũ bất cứ lúc nào.'));
  }
  if (codexInfo?.checkedAt) {
    card.appendChild(el('span', { class: 'card-note' }, 'Kiểm tra lúc ' + formatReset(codexInfo.checkedAt) + ' · Node ' + codexInfo.node));
  }
}

async function loadCodexInfo(force) {
  if (busy || connectorState !== 'ready' || !accountTools) return;
  await run(async () => {
    codexError = '';
    codexInfo = await call({ type: 'codex-info', force: Boolean(force) }, await findSession());
    renderCodex();
    renderVersion();
    return force ? (codexInfo.checkError || 'Đã kiểm tra phiên bản Codex.') : '';
  });
}

async function switchCodex(kind, version) {
  if (busy) return;
  await run(async () => {
    const session = await findSession();
    const before = codexInfo?.current ?? account?.codexVersion ?? '';
    codexError = '';
    codexStage = 'Đang tải và chạy thử Codex ' + version + '… (có thể mất vài phút)';
    renderCodex();
    renderVersion();
    try {
      const reply = await call(kind === 'rollback' ? { type: 'codex-rollback' } : { type: 'codex-update', version }, session, {
        onPoll: names => {
          const stage = names.has('restarting') ? 'Chạy thử đạt. Đang khởi động lại Connector…' : codexStage;
          if (stage !== codexStage) { codexStage = stage; renderCodex(); }
        },
      });
      if (cancelRequested) return 'Đã hủy. Vẫn dùng Codex ' + before + '.';
      codexStage = 'Đang chờ Connector mới khởi động…';
      renderCodex();
    renderVersion();
      const next = await waitForSession(session.name, 180_000);
      if (!next) throw new Error('Connector chưa khởi động lại sau 3 phút. Mở lại TTPQ Connector; Codex ' + reply.version + ' đã được chọn.');
      await checkConnection(next);
      codexInfo = await call({ type: 'codex-info' }, next);
      return '✓ Đã chuyển sang Codex ' + reply.version + '.';
    } catch (error) {
      if (cancelRequested) return 'Đã hủy. Vẫn dùng Codex ' + before + '.';
      codexError = errorMessage(error);
      throw error;
    } finally {
      codexStage = '';
      renderCodex();
    renderVersion();
    }
  });
}

// ---- Plugin / Connector versions and updates (GitHub Releases) ----
const minConnectorVersion = '0.6.0';
const releasesPage = 'https://github.com/hatbuiinho/inpaint-kit/releases';
let appUpdateInfo = null;
let appStage = '';
let appError = '';

function pluginVersion() {
  try {
    return require('uxp').versions?.plugin || '?';
  } catch {
    return '?';
  }
}

function versionBelow(version, minimum) {
  const parse = value => String(value ?? '0').split('-')[0].split('.').map(Number);
  const [a, b] = [parse(version), parse(minimum)];
  for (let index = 0; index < 3; index++) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) < (b[index] || 0);
  }
  return false;
}

// The Connector installs the plugin on update, but Photoshop keeps running the old plugin
// until it restarts (or until the .ccx is installed by hand when Adobe's installer failed).
function pluginBehind() {
  const plugin = pluginVersion();
  return connectorState === 'ready' && Boolean(account?.connectorVersion) && plugin !== '?' &&
    versionBelow(plugin, account.connectorVersion);
}

// Windows installs the plugin with Administrator rights (Creative Cloud cannot on some
// machines), so its prompt has to be accepted; a .ccx double-click hits the same Adobe error.
function onWindows() {
  try { return require('os').platform() === 'win32'; } catch { return false; }
}

function afterQuit(version) {
  return 'Tắt hẳn Photoshop: Connector sẽ tự cài plugin ' + version +
    (onWindows() ? ' (Windows hỏi quyền Administrator: chọn Yes)' : '') + ', rồi mở lại Photoshop.';
}

function manualPluginHint(path) {
  return onWindows()
    ? 'Bấm Cài lại plugin và chọn Yes khi Windows hỏi quyền, hoặc chạy lại Setup TTPQ AI Studio.'
    : 'Tắt Photoshop rồi nhấp đúp ' + (path || 'file plugin.ccx trong thư mục Connector') + '.';
}

function pluginNote() {
  const target = account.connectorVersion;
  const state = account.pluginInstall?.version === target ? account.pluginInstall : null;
  const running = 'Plugin đang chạy ' + pluginVersion() + '. ';
  if (state?.state === 'restarting') return running + 'Đang chờ Photoshop tắt để cài plugin ' + target + '.';
  if (state?.state === 'failed') {
    return 'Chưa cài được plugin ' + target + (state.error ? ' (' + state.error + ')' : '') + '. ' +
      (account.photoshopRestart ? 'Bấm Khởi động lại Photoshop để thử lại, hoặc: ' : '') + manualPluginHint(state.manualCcx);
  }
  if (!account.photoshopRestart) {
    return state?.state === 'waiting' ? running + afterQuit(target)
      : 'Plugin đang chạy ' + pluginVersion() + ' nhưng Connector đã lên ' + target + '. Bấm Cài lại plugin rồi tắt hẳn Photoshop và mở lại.';
  }
  if (state?.state === 'installed' || state?.early) {
    return running + (state.reopened ? 'Photoshop mở lại trước khi cài xong plugin ' + target : 'Đã cài plugin ' + target) +
      '. Khởi động lại Photoshop để dùng.';
  }
  return running + (state?.missed ? 'Photoshop mở lại trước khi Connector kịp cài plugin ' + target + '. ' : '') +
    'Bấm Khởi động lại Photoshop: Connector sẽ tắt Photoshop, cài plugin ' + target +
    (onWindows() ? ' (chọn Yes khi Windows hỏi quyền)' : '') + ' rồi mở lại.';
}

// The one step left to run the plugin that matches the Connector; null while it is under way.
function pluginAction() {
  const state = account?.pluginInstall;
  if (account?.photoshopRestart) {
    return state?.state === 'restarting' && state.version === account.connectorVersion ? null
      : { label: 'Khởi động lại Photoshop', onClick: restartPhotoshop };
  }
  return state?.state === 'waiting' ? null : { label: 'Cài lại plugin', onClick: reinstallPlugin };
}

async function restartPhotoshop() {
  if (busy) return;
  await run(async () => {
    const session = await findSession();
    const reply = await call({ type: 'photoshop-restart' }, session);
    return 'Đang tắt Photoshop để cài plugin ' + reply.version + ', xong sẽ tự mở lại' +
      (onWindows() ? ' (chọn Yes khi Windows hỏi quyền)' : '') +
      '. Nếu Photoshop hỏi lưu file, hãy trả lời; nếu không tự tắt, hãy tắt bằng tay. Bấm Cancel để ở lại.';
  });
}

async function reinstallPlugin() {
  if (busy) return;
  if (account?.pluginTools) {
    await run(async () => {
      const session = await findSession();
      const reply = await call({ type: 'plugin-install' }, session);
      await checkConnection(session).catch(() => {});
      if (reply.pluginPending) return afterQuit(reply.version);
      if (reply.pluginInstalled) return '✓ Đã cài plugin ' + reply.version + '. Khởi động lại Photoshop.';
      return 'Chưa cài được plugin' + (reply.problem ? ' (' + reply.problem + ')' : '') + '. ' + manualPluginHint(reply.manualCcx);
    });
    return;
  }
  const info = await readConnectorInfo();
  if (!info?.appDir) {
    showStatus('Không tìm thấy thư mục Connector. Tải bộ cài mới nhất và chạy lại.');
    return;
  }
  const separator = info.appDir.includes('\\') ? '\\' : '/';
  const path = info.appDir.replace(/[\\/]+$/, '') + separator + 'plugin.ccx';
  const failure = await shell.openPath(path, 'Mở file plugin để Creative Cloud cài đặt');
  showStatus(failure
    ? 'Không mở được ' + path + ': ' + failure
    : 'Creative Cloud đang cài plugin ' + account.connectorVersion + '. Xong thì khởi động lại Photoshop.');
}

function connectorOutdated() {
  return connectorState === 'ready' && (!account?.connectorVersion || versionBelow(account.connectorVersion, minConnectorVersion));
}

function renderVersion() {
  const card = byId('version-card');
  card.textContent = '';
  card.appendChild(el('span', { class: 'card-title' }, 'Phiên bản'));
  card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Plugin'),
    el('span', { class: 'kv-value' }, pluginVersion())));
  const connector = connectorState === 'ready' ? account?.connectorVersion || 'bản cũ' : '—';
  card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Connector'),
    el('span', { class: 'kv-value' }, connector, account?.installed === false ? el('span', { class: 'badge' }, 'mã nguồn') : null)));
  const info = appUpdateInfo;
  const behind = pluginBehind();
  if (info?.latest) {
    const state = info.newer ? el('span', { class: 'badge ok' }, 'có bản mới')
      : behind ? el('span', { class: 'badge warn' }, 'plugin chưa cập nhật') : ' · đang dùng';
    card.appendChild(el('div', { class: 'kv' }, el('span', { class: 'kv-key' }, 'Mới nhất'),
      el('span', { class: 'kv-value' }, info.latest, state)));
  }
  if (behind) {
    card.appendChild(el('span', { class: 'card-note warn' }, pluginNote()));
  }
  if (connectorOutdated()) {
    card.appendChild(el('span', { class: 'card-note warn' },
      'Connector cũ hơn plugin (cần ' + minConnectorVersion + '+). ' +
      (account?.connectorVersion ? 'Bấm Cập nhật bên dưới.' : 'Tải bộ cài mới và chạy lại một lần.')));
  }
  if (appStage) card.appendChild(el('span', { class: 'card-note' }, appStage));
  if (appError) card.appendChild(el('span', { class: 'card-note error' }, appError));
  if (info?.checkError) card.appendChild(el('span', { class: 'card-note warn' }, info.checkError));
  if (info?.newer && info.notes) {
    const notes = info.notes.split('\n').filter(Boolean).slice(0, 6).join('\n');
    card.appendChild(el('span', { class: 'card-note release-notes' }, notes));
  }
  if (info?.newer && info.blocker) card.appendChild(el('span', { class: 'card-note warn' }, info.blocker));
  const actions = el('div', { class: 'card-actions' });
  const pluginStep = behind ? pluginAction() : null;
  if (pluginStep) actions.appendChild(cardButton(pluginStep.label, pluginStep.onClick, { cta: true, disabled: busy }));
  const canUpdate = connectorState === 'ready' && account?.connectorVersion;
  if (info?.newer && !info.blocker && canUpdate) {
    actions.appendChild(cardButton('Cập nhật lên ' + info.latest, () => updateApp('update'), { cta: true, disabled: busy }));
  }
  if (info?.newer || (connectorOutdated() && !account?.connectorVersion)) {
    actions.appendChild(cardButton(info?.newer && !info.blocker && canUpdate ? 'Xem thay đổi' : 'Tải bộ cài mới',
      () => openLink(info?.releaseUrl || releasesPage), { secondary: !(info?.newer && canUpdate && !info.blocker) }));
  }
  if (info?.previous && canUpdate) {
    actions.appendChild(cardButton('Quay lại ' + info.previous, () => updateApp('rollback'), { disabled: busy }));
  }
  if (canUpdate) actions.appendChild(cardButton('Kiểm tra bản mới', () => loadAppInfo(true), { disabled: busy }));
  actions.appendChild(cardButton('Sao chép chẩn đoán', copyDiagnostics, { disabled: busy }));
  card.appendChild(actions);
}

async function loadAppInfo(force, announce) {
  if (busy || connectorState !== 'ready' || !account?.connectorVersion) return;
  await run(async () => {
    appError = '';
    appUpdateInfo = await call({ type: 'app-info', force: Boolean(force) }, await findSession());
    renderVersion();
    if (announce) {
      return appUpdateInfo.newer
        ? { text: 'Có bản TTPQ AI Studio ' + appUpdateInfo.latest + '.', action: { label: 'Xem', onClick: () => showSettings(true, 'system') } }
        : '';
    }
    return force ? (appUpdateInfo.checkError || (appUpdateInfo.newer ? 'Có bản ' + appUpdateInfo.latest + '.' : 'Đang dùng bản mới nhất.')) : '';
  });
}

async function updateApp(kind) {
  if (busy) return;
  await run(async () => {
    const session = await findSession();
    appError = '';
    appStage = kind === 'rollback' ? 'Đang quay lại bản trước…' : 'Đang tải bản ' + appUpdateInfo.latest + '…';
    renderVersion();
    try {
      const reply = await call({ type: kind === 'rollback' ? 'app-rollback' : 'app-update' }, session, {
        onPoll: names => {
          const stage = names.has('restarting') ? 'Đang khởi động lại Connector…'
            : names.has('installing') ? 'Đang cài plugin và Connector…' : appStage;
          if (stage !== appStage) { appStage = stage; renderVersion(); }
        },
      });
      if (cancelRequested) return 'Đã hủy cập nhật.';
      appStage = 'Đang chờ Connector mới khởi động…';
      renderVersion();
      const next = await waitForSession(session.name, 180_000);
      if (next) {
        await checkConnection(next);
        appUpdateInfo = await call({ type: 'app-info' }, next);
      }
      const done = (kind === 'rollback' ? '✓ Đã quay lại bản ' : '✓ Đã cập nhật lên ') + reply.version + '. ';
      if (next && account?.photoshopRestart && (reply.pluginPending || reply.pluginInstalled)) {
        return {
          text: done + (reply.pluginInstalled ? 'Khởi động lại Photoshop để dùng plugin mới.'
            : 'Khởi động lại Photoshop để cài plugin mới' + (onWindows() ? ' (chọn Yes khi Windows hỏi quyền)' : '') + '.'),
          action: { label: 'Khởi động lại Photoshop', onClick: restartPhotoshop },
        };
      }
      if (reply.pluginPending) {
        return done + afterQuit(reply.version);
      }
      if (!reply.pluginInstalled && reply.manualCcx && onWindows()) {
        return {
          text: done + 'Chưa cài được plugin' + (reply.problem ? ' (' + reply.problem + ')' : '') + '. ' + manualPluginHint(),
          action: { label: 'Cài lại plugin', onClick: () => reinstallPlugin() },
        };
      }
      if (!reply.pluginInstalled && reply.manualCcx) {
        const path = reply.manualCcx;
        return {
          text: done + 'Bấm Cài plugin (hoặc nhấp đúp file .ccx trong Downloads), rồi khởi động lại Photoshop.',
          action: { label: 'Cài plugin', onClick: async () => {
            const failure = await shell.openPath(path, 'Mở file plugin để Creative Cloud cài đặt');
            showStatus(failure ? 'Không mở được: ' + failure : 'Creative Cloud đang cài plugin. Khởi động lại Photoshop khi xong.');
          } },
        };
      }
      return done + 'Khởi động lại Photoshop để dùng plugin mới.' + (next ? '' : ' Connector chưa tự chạy lại; mở TTPQ Connector.');
    } catch (error) {
      if (cancelRequested) return 'Đã hủy cập nhật.';
      appError = errorMessage(error);
      throw error;
    } finally {
      appStage = '';
      renderVersion();
    }
  });
}

async function copyDiagnostics() {
  if (busy) return;
  await run(async () => {
    let connector = null;
    if (connectorState === 'ready' && account?.connectorVersion) {
      try {
        connector = await call({ type: 'diagnostics' }, await findSession());
      } catch (error) {
        connector = { error: errorMessage(error) };
      }
    }
    let host = '?';
    let system = '?';
    try { host = app.version; } catch { /* unknown */ }
    try { const os = require('os'); system = os.platform() + ' ' + os.release() + ' ' + (os.arch?.() ?? ''); } catch { /* unknown */ }
    const lines = [
      'TTPQ AI Studio · chẩn đoán ' + new Date().toISOString(),
      'Plugin: ' + pluginVersion() + ' · Photoshop: ' + host + ' · Hệ điều hành: ' + system,
      'Connector: ' + ({ searching: 'đang tìm', 'no-folder': 'chưa tìm thấy thư mục', 'no-session': 'chưa chạy', ready: 'đang chạy' }[connectorState]) +
        (account?.connectorVersion ? ' ' + account.connectorVersion : ''),
      'Đăng nhập: ' + (account?.auth === 'chatgpt' ? planLabel(account.plan) : 'chưa'),
    ];
    if (connector?.error) lines.push('Lỗi đọc Connector: ' + connector.error);
    else if (connector) {
      if (connector.plugin) lines.push('Cài plugin: ' + JSON.stringify(connector.plugin));
      lines.push('Codex: ' + connector.codex + ' · Node: ' + connector.node + ' · OS (Connector): ' + connector.os +
        ' · Cài bằng bộ cài: ' + (connector.installed ? 'có' : 'không'));
      lines.push('', '--- connector.log (60 dòng cuối) ---', connector.log || '(trống)');
    }
    const status = byId('status').textContent;
    if (status) lines.splice(4, 0, 'Trạng thái panel: ' + status);
    await copyText(lines.join('\n'), 'Đã sao chép chẩn đoán. Dán vào tin nhắn gửi người hỗ trợ.');
    return 'Đã sao chép chẩn đoán. Dán vào tin nhắn gửi người hỗ trợ.';
  });
}

async function refreshConnection() {
  if (busy) return;
  if (!bridge) {
    const folder = await findDefaultFolder();
    if (!folder || busy || bridge) return;
    await useConnectionFolder(folder);
  }
  const folder = bridge;
  try {
    const session = await findSession();
    if (busy || bridge !== folder) return;
    if (checkedSession !== session.name) await run(() => checkConnection(session));
  } catch {
    if (busy || bridge !== folder) return;
    const changed = connectorState !== 'no-session';
    connectorState = 'no-session';
    checkedSession = undefined;
    connectedSession = undefined;
    maxReferences = 0;
    if (changed) {
      renderReferences();
      updateHeader();
      renderAccount();
      renderCodex();
    renderVersion();
    }
  }
}

byId('connect').addEventListener('click', () => connectAction());
byId('connection').addEventListener('click', () => showSettings(true, connectorState === 'ready' ? providerPage() : 'codex'));
byId('status-action').addEventListener('click', () => { const action = statusAction; if (action && !busy) action.onClick(); });
byId('edit').addEventListener('click', () => !busy && setMode(true));
byId('generate').addEventListener('click', () => !busy && setMode(false));
byId('tools').addEventListener('click', () => !busy && setMode(false, true));
byId('preview-send').addEventListener('click', () => run(showSendPreview));
byId('task-clear').addEventListener('click', () => { for (const task of tasks.filter(item => item.settled)) removeTask(task); });
byId('send-preview-close').addEventListener('click', closeSendPreview);
byId('submit').addEventListener('click', () => run(() => toolsMode ? runPhotoshopAgent() : createImage(editMode)));
for (const [id, key, fallback] of [
  ['smart-edge', 'ttpq.smart-edge', true], ['edge-blend', 'ttpq.edge-blend', true], ['color-match', 'ttpq.color-match', true],
  ['align-result', 'ttpq.align', true], ['sharpness-match', 'ttpq.sharpness', true],
  ['grain-match', 'ttpq.grain', true], ['cast-shadow', 'ttpq.shadow', false],
  ['selection-guide', 'ttpq.selection-guide', true],
]) {
  const saved = savedSettings.get(key);
  byId(id).checked = saved ? saved !== 'off' : fallback;
  byId(id).addEventListener('change', event => savedSettings.set(key, event.target.checked ? 'on' : 'off'));
}
const generationChoice = { 'aspect-ratio': 0, 'output-target': 0 }; // index in each menu
for (const [id, key] of [['aspect-ratio', 'ttpq.aspect-ratio'], ['output-target', 'ttpq.output-target']]) {
  const names = Array.from(byId(id + '-menu').children).map(item => item.textContent);
  const saved = Number(savedSettings.get(key));
  if (names[saved] && saved) {
    generationChoice[id] = saved;
    renderMenu(id + '-menu', names.map((name, index) => ({ id: index, name })), saved);
  }
  byId(id).addEventListener('change', event => {
    generationChoice[id] = event.target.selectedIndex;
    savedSettings.set(key, String(event.target.selectedIndex));
  });
}
for (const [id, key, labelId, format] of [
  ['context-amount', 'ttpq.context', 'context-value', value => value + '%'],
  ['mask-amount', 'ttpq.mask-amount', 'mask-value', value => (value > 0 ? '+' : '') + value + ' px'],
]) {
  const input = byId(id);
  const saved = savedSettings.get(key);
  if (saved !== null && Number.isFinite(Number(saved))) input.value = saved;
  const show = () => { byId(labelId).textContent = format(Number(input.value)); };
  input.addEventListener('input', show);
  input.addEventListener('change', () => {
    savedSettings.set(key, String(input.value));
    show();
    if (!busy && !byId('send-preview').hidden) void run(showSendPreview); // an open preview follows the sliders
  });
  show();
}
byId('recolor').addEventListener('click', () => run(async () => {
  await ensureRgbDocument('Hòa màu lại');
  return recolorActiveLayer();
}));
byId('tool-copy').addEventListener('click', () => run(copyImageToClipboard));
byId('tool-restore').addEventListener('click', () => run(restoreSelection));
byId('tool-rgb').addEventListener('click', () => run(convertActiveToRgb));
byId('auto-rgb').addEventListener('change', event => {
  savedSettings.set(autoRgbKey, event.target.checked ? '1' : '0');
});
byId('auto-rgb').checked = savedSettings.get(autoRgbKey) === '1';
byId('rgb-dialog-ok').addEventListener('click', () => byId('rgb-dialog').close('ok'));
byId('cmyk-dialog-ok').addEventListener('click', () => byId('cmyk-dialog').close('ok'));
byId('cmyk-dialog-cancel').addEventListener('click', () => byId('cmyk-dialog').close('cancel'));
renderMenu('cmyk-profile-menu', cmykChoices.map((choice, index) => ({ id: index, name: choice.name })),
  cmykChoices[cmykSettings.profile] ? cmykSettings.profile : 0);
byId('cmyk-custom').value = cmykSettings.custom;
byId('cmyk-bpc').checked = cmykSettings.blackPoint;
byId('cmyk-keep').checked = cmykSettings.keepCopy;
byId('cmyk-intent').selectedIndex = Math.max(0, cmykIntentKeys.indexOf(cmykSettings.intent));
byId('cmyk-profile').addEventListener('change', event => {
  if (event.target.selectedIndex < 0) return;
  cmykSettings.profile = event.target.selectedIndex;
  saveCmykSettings();
  renderToolsDocument();
});
byId('cmyk-custom').addEventListener('input', event => {
  cmykSettings.custom = event.target.value;
  saveCmykSettings();
  renderToolsDocument();
});
byId('cmyk-intent').addEventListener('change', event => {
  cmykSettings.intent = cmykIntentKeys[event.target.selectedIndex] ?? 'relative';
  saveCmykSettings();
  renderToolsDocument();
});
byId('cmyk-bpc').addEventListener('change', event => {
  cmykSettings.blackPoint = event.target.checked;
  saveCmykSettings();
  renderToolsDocument();
});
byId('cmyk-keep').addEventListener('change', event => {
  cmykSettings.keepCopy = event.target.checked;
  saveCmykSettings();
});
byId('cmyk-check').addEventListener('click', () => run(checkCmykColors));
byId('cmyk-select').addEventListener('click', () => run(selectCmykShift));
byId('cmyk-convert').addEventListener('click', () => run(convertActiveToCmyk));
byId('rgb-dialog-cancel').addEventListener('click', () => byId('rgb-dialog').close('cancel'));
byId('agent-approve').addEventListener('click', () => decidePlan(true));
byId('agent-reject').addEventListener('click', () => decidePlan(false));
byId('restore-selection').addEventListener('click', () => run(restoreSelection));
byId('copy-image').addEventListener('click', () => run(copyImageToClipboard));
byId('history-clear').addEventListener('click', () => {
  if (busy) return;
  savedSettings.remove(historyKey);
  renderHistory();
});
// ---- Settings: four tabs, the accounts with one entry per provider ----
// The composer below is hidden meanwhile; tasks keep running and the status line stays.
const settingsTabs = [
  { id: 'accounts', label: 'Tài khoản', pages: ['codex', 'chat', 'flow', 'antigravity'] },
  { id: 'create', label: 'Tạo ảnh', pages: ['model', 'edit'] },
  { id: 'library', label: 'Thư viện', pages: ['preset', 'profile', 'history'] },
  { id: 'system', label: 'Hệ thống', pages: ['system'] },
];
const settingsAccounts = [
  { id: 'codex', label: 'Codex', name: 'Codex · ChatGPT' },
  { id: 'chat', label: 'ChatGPT', name: 'ChatGPT web', card: 'chat-card' },
  { id: 'flow', label: 'Flow', name: 'Google Flow', card: 'flow-card' },
  { id: 'antigravity', label: 'NB3', name: 'Nano Banana 3 · Google', card: 'antigravity-card' },
];
const settingsTabKey = 'ttpq.settings-tab';
let settingsTab = settingsTabs.find(tab => tab.id === savedSettings.get(settingsTabKey))?.id ?? 'accounts';
let settingsAccount = null; // the provider in use until one is picked
let settingsShown = '';

// Where to go for the provider in use: its account page.
function providerPage() {
  return useFlow() ? 'flow' : useChatWeb() ? 'chat' : useAntigravity() ? 'antigravity' : 'codex';
}

// [text, tone]: the mark on an entry, and what its tooltip says.
function settingsState(page) {
  const ready = connectorState === 'ready';
  if (page === 'codex') {
    if (!ready) return connectorState === 'searching' ? ['Đang tìm…', ''] : ['Chưa có Connector', 'warn'];
    if (loginState) return ['Đang đăng nhập…', ''];
    return account?.auth === 'chatgpt' ? [planLabel(account.plan), 'ok'] : ['Chưa đăng nhập', 'warn'];
  }
  if (page === 'chat') return !chatWeb ? ['Chưa kiểm tra', ''] : !chatWeb.chrome ? ['Chưa có Chrome', 'warn'] : chatWeb.signedIn ? ['Đã kết nối', 'ok'] : ['Chưa kết nối', 'warn'];
  if (page === 'flow') return !flow ? ['Chưa kiểm tra', ''] : !flow.chrome ? ['Chưa có Chrome', 'warn'] : flow.signedIn ? ['Đã kết nối', 'ok'] : ['Chưa kết nối', 'warn'];
  if (page === 'antigravity') return !antigravity ? ['Chưa kiểm tra', ''] : !antigravity.installed ? ['Chưa cài', 'warn'] : antigravity.signedIn === false ? ['Chưa đăng nhập', 'warn'] : ['Sẵn sàng', 'ok'];
  if (page === 'system') {
    if (!ready) return connectorState === 'searching' ? ['Đang tìm…', ''] : ['Connector chưa chạy', 'warn'];
    if (connectorOutdated()) return ['Cần cập nhật Connector', 'warn'];
    return appUpdateInfo?.newer ? ['Có bản ' + appUpdateInfo.latest, 'warn'] : ['Plugin ' + pluginVersion(), ''];
  }
  return ['', ''];
}

// The entries are made once and only updated: replacing one between mousedown and mouseup would lose the click.
function settingsItem(label, open) {
  const mark = el('span', { class: 'settings-mark', 'aria-hidden': 'true' });
  const node = el('div', { class: 'settings-item', role: 'button', tabindex: '0' }, el('span', {}, label), mark);
  node.addEventListener('click', open);
  node.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    open();
  });
  return { node, mark };
}
for (const tab of settingsTabs) {
  tab.item = settingsItem(tab.label, () => openSettings(tab.id));
  tab.item.node.setAttribute('data-tab', tab.id);
  byId('settings-tabs').appendChild(tab.item.node);
}
for (const entry of settingsAccounts) {
  entry.item = settingsItem(entry.label, () => openSettings('accounts', entry.id));
  entry.item.node.setAttribute('data-account', entry.id);
  byId('settings-accounts').appendChild(entry.item.node);
}

function paintSettingsItem({ node, mark }, selected, [text, tone] = ['', ''], name = '') {
  node.setAttribute('class', selected ? 'settings-item is-selected' : 'settings-item');
  node.setAttribute('aria-pressed', String(selected));
  const title = [name, text].filter(Boolean).join(': ');
  node.title = title;
  if (title) node.setAttribute('aria-label', title);
  mark.textContent = tone === 'ok' ? '✓' : tone === 'warn' ? '!' : '';
  mark.setAttribute('data-tone', tone);
}

function syncSettings() {
  if (byId('settings-view').hidden) return;
  const column = byId('settings-body').getAttribute('data-layout') === 'column';
  // A provider the Connector does not offer (or not yet) has nothing to show; its choice is kept for later.
  const offered = entry => !entry.card || !byId(entry.card).hidden;
  const wanted = settingsAccounts.find(entry => entry.id === (settingsAccount ?? providerPage()));
  const account = offered(wanted) ? wanted.id : 'codex';
  const onAccounts = settingsTab === 'accounts';
  for (const tab of settingsTabs) {
    // In the column every account shows its own mark, and the selected one stands for the tab.
    const state = tab.id === 'system' ? settingsState('system') : tab.id === 'accounts' && !column ? settingsState(providerPage()) : undefined;
    paintSettingsItem(tab.item, tab.id === settingsTab && !(column && onAccounts),
      state?.[1] === 'warn' ? state : undefined, tab.label);
  }
  for (const entry of settingsAccounts) {
    entry.item.node.hidden = !offered(entry);
    paintSettingsItem(entry.item, onAccounts && entry.id === account, settingsState(entry.id), entry.name);
  }
  byId('settings-accounts').hidden = !column && !onAccounts;
  const pages = onAccounts ? [account] : settingsTabs.find(tab => tab.id === settingsTab).pages;
  for (const page of settingsTabs.flatMap(tab => tab.pages)) byId('settings-' + page).hidden = !pages.includes(page);
  if (pages.join() !== settingsShown) byId('settings-detail').scrollTop = 0;
  settingsShown = pages.join();
}

// Tabs on top in a narrow panel, at the left in a wide one. Two limits, so that it does not flicker while the
// panel is dragged around one. Only the accounts change place: the open page keeps its fields and its scroll.
function layoutSettings(width) {
  const body = byId('settings-body');
  const layout = body.getAttribute('data-layout');
  const next = width >= (layout === 'column' ? 420 : 440) ? 'column' : 'row';
  if (next === layout) return;
  body.setAttribute('data-layout', next);
  if (next === 'column') byId('settings-tabs').insertBefore(byId('settings-accounts'), settingsTabs[1].item.node);
  else byId('settings-nav').appendChild(byId('settings-accounts'));
  syncSettings();
}

function openSettings(tab, account) {
  settingsTab = tab;
  if (account) settingsAccount = account;
  savedSettings.set(settingsTabKey, tab);
  syncSettings();
}

// page: open straight at that entry; without it, at the tab used last.
function showSettings(open, page = null) {
  const wasOpen = !byId('settings-view').hidden;
  open = Boolean(open);
  byId('main-view').hidden = open;
  byId('settings-view').hidden = !open;
  document.body.setAttribute('class', open ? 'settings-open' : '');
  byId('settings-toggle').setAttribute('aria-pressed', String(open));
  if (open && !wasOpen) {
    renderAccount();
    renderCodex();
    renderVersion();
    if (!codexInfo) loadCodexInfo(false).then(() => { if (!appUpdateInfo) loadAppInfo(false); });
    else if (!appUpdateInfo) loadAppInfo(false);
  }
  if (!open) {
    byId('form-scroll').scrollTop = 0;
    return;
  }
  if (!wasOpen) settingsAccount = null;
  if (!wasOpen) syncPresets();
  layoutPanel();
  const tab = settingsTabs.find(item => item.pages.includes(page));
  openSettings(tab?.id ?? settingsTab, tab?.id === 'accounts' ? page : undefined);
}

// Every card that changes refreshes the marks too, and so does the state in the header.
renderAccount = afterRender(renderAccount);
renderCodex = afterRender(renderCodex);
renderVersion = afterRender(renderVersion);
renderFlow = afterRender(renderFlow);
renderChatWeb = afterRender(renderChatWeb);
renderAntigravity = afterRender(renderAntigravity);
updateHeader = afterRender(updateHeader);
function afterRender(render) {
  return (...args) => {
    const result = render(...args);
    syncSettings();
    return result;
  };
}

byId('settings-toggle').addEventListener('click', () => showSettings(byId('settings-view').hidden));
byId('settings-back').addEventListener('click', () => showSettings(false));
window.addEventListener('resize', layoutPanel);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || byId('settings-view').hidden) return;
  // Esc belongs to a field, an open menu or a dialog first.
  if (/^(INPUT|TEXTAREA|SP-DROPDOWN|SP-MENU|SP-MENU-ITEM)$/.test(event.target?.tagName ?? '') || event.target?.closest?.('dialog')) return;
  showSettings(false);
});
byId('status-more').addEventListener('click', () => {
  const details = byId('status-details');
  details.hidden = !details.hidden;
  byId('status-more').setAttribute('aria-expanded', String(!details.hidden));
  byId('status-more').textContent = details.hidden ? 'Chi tiết' : 'Ẩn';
});
byId('model').addEventListener('change', event => {
  const choice = models[event.target.selectedIndex];
  if (!choice || choice.id === modelId) return;
  modelId = choice.id;
  savedSettings.set(modelKey, modelId);
  savedSettings.set(effortKey, '');
  chooseEffort('');
});
function addReferences(files, character) {
  const known = new Set(references.map(file => file.key));
  const added = [];
  for (const file of files) {
    if (file.isFolder || !/\.(png|jpe?g)$/i.test(file.name)) throw new Error('Chỉ hỗ trợ ảnh PNG hoặc JPG.');
    const isEntry = typeof file.read === 'function';
    const key = isEntry ? localFileSystem.getFsUrl(file) : (file.key ?? JSON.stringify([file.name, file.size, file.lastModified]));
    if (known.has(key)) continue;
    known.add(key);
    added.push({ file, key, isEntry });
  }
  if (references.length + added.length > referenceLimit) throw new Error('Chỉ dùng tối đa ' + referenceLimit + ' ảnh tham chiếu cho một yêu cầu.');
  for (const { file, key, isEntry } of added) {
    if (isEntry) {
      references.push({
        name: file.name, key, preview: key, character, role: character ? 'subject' : undefined,
        read: () => file.read({ format: formats.binary }),
      });
      continue;
    }
    references.push({
      name: file.name, key, preview: file.preview,
      read: () => file.arrayBuffer(),
    });
  }
  renderReferences();
  return '';
}

async function pickReferences() {
  const files = await localFileSystem.getFileForOpening({ allowMultiple: true, types: ['png', 'jpg', 'jpeg'] });
  return files?.length ? addReferences(files) : '';
}

function normalizeProfileName(name) {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd');
}

let profileFolder;

async function loadProfileFolder(folder) {
  characterProfiles = (await folder.getEntries())
    .filter(entry => entry.isFile && /\.(png|jpe?g)$/i.test(entry.name))
    .map(file => ({ file, name: file.name.replace(/\.[^.]+$/, '') }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const counts = new Map();
  for (const { name } of characterProfiles) {
    const key = name.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const profile of characterProfiles) {
    profile.mention = counts.get(profile.name.toLowerCase()) > 1 ? profile.file.name : profile.name;
    profile.search = normalizeProfileName(profile.name);
  }
  profileFolder = folder;
  if (folder.nativePath && savedSettings.get(profilePathKey) !== folder.nativePath) savedSettings.set(profilePathKey, folder.nativePath);
  byId('profile-folder-status').textContent = folder.name + ' · ' + characterProfiles.length + ' profile';
}

function profileQuery(prompt) {
  const value = prompt.value ?? '';
  const end = Number.isInteger(prompt.selectionStart) ? prompt.selectionStart : value.length;
  const match = /(?:^|[\s(])@([^@\n,;!?()]*)$/.exec(value.slice(0, end));
  if (!match) return null;
  const query = normalizeProfileName(match[1].trim());
  // The name is complete and the sentence goes on.
  if (/\s$/.test(match[1]) && query && mentionNames().some(({ plain }) => plain === query)) return null;
  return { value, end, start: end - match[1].length - 1, query };
}

const recentProfilesKey = 'ttpq.swap-recent';

function recentProfiles() {
  try {
    const keys = JSON.parse(savedSettings.get(recentProfilesKey) ?? '[]');
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
}

// Everything "@name" can stand for: characters already attached first, then the profile folder.
function mentionNames(refs = references, profiles = characterProfiles) {
  const names = refs.filter(ref => ref.character).map(ref => ({ name: ref.character, key: ref.key }));
  for (const profile of profiles) {
    const key = localFileSystem.getFsUrl(profile.file);
    if (!names.some(item => item.key === key)) names.push({ name: profile.mention, key, profile });
  }
  return names.map(item => ({ ...item, plain: normalizeProfileName(item.name) }));
}

// "thay … bằng @Lan", "đổi … thành @Lan": the character after these words takes someone's place.
// "đổi áo thành áo của @Lan" does not match: there the character is only a reference.
const swapWords = /(?:^|[^a-z])(?:thay|doi|replace|swap)(?![a-z])[^.!?\n]*[^a-z](?:bang|thanh|sang|with)\s+(?:(?:nhan vat|nguoi|(?:khuon |guong )?mat)\s+(?:cua\s+)?)?$/;

// Each "@" of the text with the longest name that fits there, accents optional.
function mentionsIn(text, names) {
  const plain = normalizeProfileName(text);
  const exact = text.normalize('NFC').toLowerCase();
  const typed = text.split('@').slice(1);
  const found = [];
  let count = -1;
  for (let at = plain.indexOf('@'); at >= 0; at = plain.indexOf('@', at + 1)) {
    count += 1;
    if (at && !/[\s(]/.test(plain[at - 1])) continue;
    const rest = plain.slice(at + 1);
    const fits = names.filter(item => item.plain && rest.startsWith(item.plain) && !/[a-z0-9]/.test(rest[item.plain.length] ?? ''))
      .sort((a, b) => b.plain.length - a.plain.length);
    const longest = fits.filter(item => item.plain.length === fits[0].plain.length);
    found.push({
      match: longest.find(item => exact.includes('@' + item.name.normalize('NFC').toLowerCase())) ?? longest[0],
      swap: swapWords.test(plain.slice(0, at)), typed: /^\S*/.exec(typed[count] ?? '')[0],
    });
  }
  return found;
}

// Which attached pictures take someone's place: those after "thay … bằng", or else every one named.
function swapTargets(text, refs) {
  const mentions = mentionsIn(text, mentionNames(refs, []));
  const lost = mentions.find(({ match }) => !match);
  if (lost?.typed) throw new Error('Không có ảnh của nhân vật @' + lost.typed + '. Gõ @ rồi chọn trong danh sách.');
  if (lost || !mentions.length) throw new Error('Chọn nhân vật thay vào: gõ @ trong ô mô tả rồi chọn trong danh sách.');
  const said = mentions.filter(({ swap }) => swap);
  return [...new Set((said.length ? said : mentions).map(({ match }) => refs.findIndex(ref => ref.key === match.key)))];
}

// The text decides: a name typed by hand or taken from history is attached, and a character that
// came in through "@" leaves again when the text no longer names it.
function stillNamed(text) {
  const plain = normalizeProfileName(text);
  return references.filter(ref => !ref.fromMention || plain.includes(normalizeProfileName(ref.character)));
}

function attachMentions(text, checkSwap) {
  const before = references;
  try {
    references = stillNamed(text);
    for (const { match } of mentionsIn(text, mentionNames())) if (match?.profile) attachProfile(match.profile);
    if (checkSwap) swapTargets(text, references);
  } catch (error) {
    references = before;
    throw error;
  } finally {
    renderReferences();
  }
}

function attachProfile(profile) {
  const key = localFileSystem.getFsUrl(profile.file);
  const existing = references.find(reference => reference.key === key);
  if (existing) {
    existing.character = profile.mention;
    existing.role = 'subject';
    renderReferences();
  } else {
    addReferences([profile.file], profile.mention);
    markMention(key);
  }
}

function markMention(key) {
  const added = references.find(reference => reference.key === key);
  if (added) added.fromMention = true;
  savedSettings.set(recentProfilesKey, JSON.stringify([key, ...recentProfiles().filter(item => item !== key)].slice(0, 12)));
}

// Put "@name" where the user typed "@", after attach() has added its picture.
function insertMention(range, name, attach) {
  const prompt = byId('prompt');
  if (prompt.value !== range.value) return;
  const suffix = range.value.slice(range.end);
  const mention = (/[^\s(]$/.test(range.value.slice(0, range.start)) ? ' @' : '@') + name + (suffix.startsWith(' ') ? '' : ' ');
  const value = range.value.slice(0, range.start) + mention + suffix;
  if (value.length > promptLimit) throw new Error('Mô tả tối đa ' + promptLimit + ' ký tự.');
  references = stillNamed(value);
  attach();
  renderReferences();
  prompt.value = value;
  byId('profile-suggestions').hidden = true;
  syncSwap();
  prompt.focus();
  const caret = range.start + mention.length;
  prompt.selectionStart = caret;
  prompt.selectionEnd = caret;
}

let profilesReadAt = 0;

// opened: where to put the name when the list was opened by the button instead of by "@".
function renderProfileSuggestions(opened) {
  const list = byId('profile-suggestions');
  list.textContent = '';
  list.hidden = true;
  const prompt = byId('prompt');
  const range = opened && opened.value === (prompt.value ?? '') ? opened : profileQuery(prompt);
  if (busy || !range) return;
  // Pictures added to the folder since last time show up without choosing it again.
  if (profileFolder && !range.query && Date.now() - profilesReadAt > 3000) {
    profilesReadAt = Date.now();
    loadProfileFolder(profileFolder).then(() => renderProfileSuggestions(opened))
      .catch(error => console.warn('[TTPQ AI Studio] Không đọc lại được thư mục profile:', error));
  }

  const recent = recentProfiles();
  const rank = item => { const at = recent.indexOf(item.key); return at < 0 ? recent.length : at; };
  const matches = mentionNames().filter(item => item.plain.includes(range.query))
    .sort((a, b) => a.plain.indexOf(range.query) - b.plain.indexOf(range.query) || rank(a) - rank(b)).slice(0, 8);
  for (const { name, key, profile } of matches) {
    const option = el('sp-action-button', { quiet: '', 'aria-label': profile?.file.name ?? name }, name);
    option.addEventListener('click', () => {
      if (busy) return;
      try {
        insertMention(range, name, () => { if (profile) attachProfile(profile); });
        byId('status').textContent = 'Đã gắn nhân vật: ' + name;
      } catch (error) {
        byId('status').textContent = error.message;
      }
    });
    const src = profile ? key : references.find(ref => ref.key === key)?.preview ?? key;
    list.appendChild(el('div', { class: 'profile-option' }, el('img', { class: 'profile-thumbnail', alt: '', src }), option));
  }
  const empty = !characterProfiles.length && !matches.length && !/\s/.test(range.query);
  if (!range.query || empty) {
    if (empty) list.appendChild(el('p', { class: 'hint' }, 'Chưa có nhân vật. Lấy ảnh từ:'));
    const source = (label, title, action) => {
      const button = plainButton(el('div', { class: 'btn chip', role: 'button', tabindex: '0', title }, label));
      button.addEventListener('click', () => run(() => action(range)));
      return button;
    };
    list.appendChild(el('div', { class: 'chip-row profile-sources' },
      source('+ Từ máy', 'Chọn ảnh nhân vật PNG hoặc JPG từ máy', mentionFile),
      source('+ Layer', 'Dùng layer đang chọn trong Photoshop làm ảnh nhân vật', mentionLayer),
      source('Thư mục…', 'Chọn thư mục chứa ảnh các nhân vật', async () => {
        const message = await chooseProfileFolder();
        setTimeout(() => { byId('prompt').focus(); renderProfileSuggestions(range); }, 0);
        return message;
      })));
  }
  list.hidden = !list.firstChild;
}

function mentionImage(range, image, key) {
  const name = image.name.replace(/\.[^.]+$/, '').replace(/@/g, '').trim();
  insertMention(range, name, () => {
    references = references.filter(ref => ref.key !== key || !ref.fromMention); // the layer may have changed
    addReferences([image], name);
    const added = references.find(ref => ref.key === key);
    added.character = name;
    added.role = 'subject';
    markMention(key);
    renderReferences();
  });
  return 'Đã gắn nhân vật: ' + name;
}

async function mentionFile(range) {
  const file = await localFileSystem.getFileForOpening({ types: ['png', 'jpg', 'jpeg'] });
  return file ? mentionImage(range, file, localFileSystem.getFsUrl(file)) : '';
}

async function mentionLayer(range) {
  const image = await core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh có layer nhân vật trong Photoshop trước.');
    const doc = app.activeDocument;
    const layers = Array.from(doc.activeLayers);
    if (layers.length !== 1) throw new Error('Chọn đúng một layer chứa ảnh nhân vật trong bảng Layers.');
    return captureReference(doc, layers[0]);
  }, { commandName: 'TTPQ: Đọc ảnh profile' });
  return mentionImage(range, image, image.key);
}

async function captureReference(document, layer, region) {
  const label = region ? 'Vùng chọn ' + (region.right - region.left) + '×' + (region.bottom - region.top)
    : layer?.name || document.name.replace(/\.[^.]+$/, '');
  const bounds = region ?? layer?.bounds;
  const width = bounds ? bounds.right - bounds.left : document.width;
  const height = bounds ? bounds.bottom - bounds.top : document.height;
  if (width <= 0 || height <= 0) throw new Error('Layer “' + label + '” không có vùng pixel để làm ảnh tham chiếu.');
  const { imageData } = await readPixels({
    documentID: document.id, ...(layer ? { layerID: layer.id } : {}), ...(region ? { sourceBounds: region } : {}),
    colorSpace: 'RGB', colorProfile: profile, componentSize: 8, applyAlpha: true,
  }, modelInputSide);
  try {
    const base64 = await imaging.encodeImageData({ imageData, base64: true });
    const size = base64.length * 3 / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
    return {
      name: label + '.jpg',
      key: region ? 'photoshop:' + document.id + ':selection:' + [region.left, region.top, region.right, region.bottom].join(',')
        : layer ? 'photoshop:' + document.id + ':' + layer.id : undefined,
      size,
      preview: 'data:image/jpeg;base64,' + base64,
      arrayBuffer: () => decodeReference(base64, size),
    };
  } finally {
    imageData.dispose();
  }
}

async function addPhotoshopReferences(fromLayers, fromSelection) {
  const images = await core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh tham chiếu trong Photoshop trước.');
    const doc = app.activeDocument;
    if (fromSelection) {
      const bounds = doc.selection.bounds;
      if (!bounds) throw new Error('Tạo vùng chọn quanh phần ảnh muốn làm tham chiếu.');
      const region = {
        left: Math.max(0, Math.floor(bounds.left)), top: Math.max(0, Math.floor(bounds.top)),
        right: Math.min(doc.width, Math.ceil(bounds.right)), bottom: Math.min(doc.height, Math.ceil(bounds.bottom)),
      };
      if (references.some(reference => reference.key === 'photoshop:' + doc.id + ':selection:' +
        [region.left, region.top, region.right, region.bottom].join(','))) return [];
      return [await captureReference(doc, undefined, region)];
    }
    if (!fromLayers) return [await captureReference(doc)];
    const selected = Array.from(doc.activeLayers);
    if (!selected.length) throw new Error('Chọn ít nhất một layer trong bảng Layers.');
    const existing = new Set(references.map(reference => reference.key));
    const layers = selected.filter(layer => !existing.has('photoshop:' + doc.id + ':' + layer.id));
    if (layers.length + references.length > referenceLimit) {
      throw new Error('Chỉ dùng tối đa ' + referenceLimit + ' ảnh tham chiếu. Chọn ít layer hơn hoặc gỡ bớt ảnh.');
    }
    const captured = [];
    for (const layer of layers) {
      try {
        captured.push(await captureReference(doc, layer));
      } catch (error) {
        throw new Error('Không đọc được layer “' + layer.name + '”: ' + error.message);
      }
    }
    return captured;
  }, { commandName: 'TTPQ: Đọc ảnh tham chiếu' });
  if (images.length) addReferences(images);
  return images.length ? 'Đã thêm ' + images.length + ' ảnh tham chiếu.' : 'Ảnh này đã có trong danh sách tham chiếu.';
}

async function openSavedProfiles() {
  const token = savedSettings.get(profileFolderKey);
  const path = savedSettings.get(profilePathKey)?.replace(/\\/g, '/');
  const ways = [
    token && (() => localFileSystem.getEntryForPersistentToken(token)),
    path && (() => localFileSystem.getEntryWithUrl('file:' + (path.startsWith('/') ? '' : '/') + path)),
  ].filter(Boolean);
  for (const open of ways) {
    try {
      await loadProfileFolder(await open());
      return;
    } catch { /* moved, or the token is from another installation */ }
  }
  if (ways.length) byId('profile-folder-status').textContent = 'Chọn lại thư mục profile để cấp quyền.';
}

async function chooseProfileFolder() {
  const folder = await localFileSystem.getFolder();
  if (!folder) return '';
  await loadProfileFolder(folder);
  savedSettings.set(profileFolderKey, await localFileSystem.createPersistentToken(folder));
  return characterProfiles.length ? 'Đã có ' + characterProfiles.length + ' nhân vật.' : 'Thư mục chưa có ảnh PNG hoặc JPG.';
}

byId('choose-profile-folder').addEventListener('click', () => run(chooseProfileFolder));
byId('prompt').addEventListener('input', () => {
  if (!(byId('prompt').value ?? '').trim()) promptRewriter.reset();
  renderProfileSuggestions();
  syncSwap();
});
byId('prompt').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !byId('profile-suggestions').hidden) {
    const first = byId('profile-suggestions').firstChild?.firstChild?.nextSibling;
    if (first) {
      event.preventDefault();
      first.click();
      return;
    }
  }
  if (event.key === 'Escape') byId('profile-suggestions').hidden = true;
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (!busy) run(() => toolsMode ? runPhotoshopAgent() : createImage(editMode));
  }
});
byId('add-reference').addEventListener('click', () => !byId('add-reference').disabled && run(pickReferences));
byId('add-layer-reference').addEventListener('click', () => !byId('add-layer-reference').disabled && run(() => addPhotoshopReferences(true)));
byId('add-document-reference').addEventListener('click', () => !byId('add-document-reference').disabled && run(() => addPhotoshopReferences(false)));
byId('add-selection-reference').addEventListener('click', () => !byId('add-selection-reference').disabled && run(() => addPhotoshopReferences(false, true)));

function decodeReference(base64, size) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = new Uint8Array(size);
  for (let input = 0, output = 0; input < base64.length && output < size; input += 4) {
    const a = alphabet.indexOf(base64[input]);
    const b = alphabet.indexOf(base64[input + 1]);
    const c = alphabet.indexOf(base64[input + 2]);
    const d = alphabet.indexOf(base64[input + 3]);
    bytes[output++] = (a << 2) | (b >> 4);
    if (output < size) bytes[output++] = (b << 4) | (c >> 2);
    if (output < size) bytes[output++] = (c << 6) | d;
  }
  return bytes.buffer;
}

byId('preset').addEventListener('change', event => {
  selectedPreset = presetChoices[event.target.selectedIndex]?.id ?? '';
  savedSettings.set(presetKey, selectedPreset);
  showPreset();
});
byId('customize').addEventListener('click', () => {
  const editor = byId('preset-editor');
  editor.hidden = !editor.hidden;
  byId('customize').setAttribute('aria-expanded', String(!editor.hidden));
});
byId('preset-style').addEventListener('input', updatePresetCount);
byId('paste-preset').addEventListener('click', () => run(async () => {
  const text = await navigator.clipboard.readText();
  if (!text?.trim()) throw new Error('Clipboard không có văn bản. Hãy sao chép đoạn chỉ dẫn rồi thử lại.');
  const field = byId('preset-style');
  field.value = text.replace(/\r\n?/g, '\n');
  updatePresetCount();
  return field.value.trim().length > stylePresets.maxStyleLength
    ? 'Đã dán nguyên văn. Rút gọn chỉ dẫn trước khi lưu preset.'
    : 'Đã dán chỉ dẫn phong cách.';
}));
byId('save-preset').addEventListener('click', () => run(() => {
  selectedPreset = stylePresets.save(selectedPreset,
    (byId('preset-name').value ?? '').trim(), (byId('preset-style').value ?? '').trim());
  savedSettings.set(presetKey, selectedPreset);
  renderPresets();
  byId('preset-editor').hidden = true;
  byId('customize').setAttribute('aria-expanded', 'false');
  return 'Đã lưu Style Preset.';
}));
byId('cancel').addEventListener('click', requestCancel);

// ---- Composer: selection actions, variants, prompt height ----
const selectionActionLabels = { '': 'Sửa vùng chọn', fill: 'Generative fill', swap: 'Đổi nhân vật', upscale: 'Upscale' };
let activeSelectionAction = '';
const upscaleChoices = { saving: 'Tiết kiệm', sharpest: 'Nét nhất' };
let upscaleChoice = savedSettings.get('ttpq.upscale-tiles') === 'sharpest' ? 'sharpest' : 'saving';
let upscaleQuotes = {}; // choice -> what quoteUpscale() gave last
let upscaleShown = '';
const upscaling = () => editMode && !toolsMode && activeSelectionAction === 'upscale';

const transparentCanvasPrompt = 'Trong ảnh đầu vào, màu xám dùng để biểu thị phần canvas trong suốt.';

function selectionEditPrompt(instruction, fill) {
  if (!fill) {
    return 'Chỉ thực hiện thay đổi được mô tả. Giữ nguyên các chi tiết hiện có trong vùng chọn mà yêu cầu không đề cập. ' + instruction;
  }
  if (instruction) return instruction + '\nNối liền đường nét, bề mặt và phối cảnh qua mép vùng chọn.';
  return 'Điền vùng chọn theo cảnh xung quanh. Nối liền đường nét, bề mặt, phối cảnh, ánh sáng và bóng đổ qua mép vùng chọn. Giữ bố cục và tránh thêm vật thể nổi bật.';
}

// The profile says who the person is; everything about how they look in this picture comes from the original.
function characterSwapPrompt(wish, characters) {
  return [
    'Đổi nhân vật trong vùng chỉnh sửa theo yêu cầu này: ' + wish.replace(/[.\s]+$/, '') + '.',
    'Yêu cầu đó quyết định thay ai và thay những gì, và được ưu tiên khi khác với các ý dưới đây. Chỉ thay người được nói tới, giữ nguyên những người khác.',
    'Nhân vật thay vào: ' + characters.map(({ name, number }) => JSON.stringify(name) + ' (Reference ' + number + ')').join(', ') + '.',
    'Chỉ dùng ảnh profile để biết nhân vật trông như thế nào, không cắt dán từ nó. Không lấy ánh sáng, bóng đổ, biểu cảm, góc mặt, tư thế, khung hình, phông nền hay độ nét của ảnh profile.',
    'Vẽ lại nhân vật theo đúng góc nhìn của ảnh gốc, giữ nhận dạng của profile: hình dáng khuôn mặt, mắt, lông mày, mũi, miệng, tai, râu, độ tuổi, đường chân tóc, kiểu và màu tóc. Phần không thấy trong profile thì suy ra cho hợp với góc nhìn.',
    'Giữ từ ảnh gốc: góc quay, độ nghiêng và kích thước đầu, biểu cảm, hướng nhìn, vị trí cổ, tỷ lệ đầu–thân, tư thế, động tác và các điểm tiếp xúc với cảnh. Nối tự nhiên ở mép tóc, đường hàm và cổ.',
    'Trang phục: yêu cầu không nhắc tới thì giữ trang phục và phụ kiện của ảnh gốc. Yêu cầu đổi cả trang phục thì dùng trang phục và phụ kiện đặc trưng trong profile, chỉnh phom áo và nếp vải theo tư thế gốc, và nối lại phần nền lộ ra khi đường bao thay đổi.',
    'Vẽ bằng đúng phong cách của ảnh gốc (ảnh chụp, tranh hoặc truyện), gồm nét, cách lên màu, chất liệu và độ chi tiết, kể cả khi profile có phong cách khác.',
    'Ánh sáng và bóng trên mặt, tóc theo nguồn sáng của cảnh gốc. Màu da liền với phần cổ, tay còn lại của nhân vật.',
    'Giữ các vật thể tiền cảnh đang che nhân vật ở đúng vị trí. Để tóc và đường bao mới nằm gọn trong vùng chỉnh sửa. Xóa viền tóc, áo hoặc phụ kiện cũ còn sót.',
  ].join(' ');
}

// A sentence like "thay người này bằng @Lan" switches the mode on by itself, and off again when it
// goes away. Switched off by hand, it stays off for as long as that sentence is there.
let swapAuto = false;
let swapDismissed = false;

function syncSwap() {
  if (!editMode || toolsMode || activeSelectionAction === 'fill' || activeSelectionAction === 'upscale') return;
  if (mentionsIn(byId('prompt').value ?? '', mentionNames()).some(({ swap }) => swap)) {
    if (activeSelectionAction || swapDismissed) return;
    swapAuto = true;
    switchAction('swap');
    return;
  }
  swapDismissed = false;
  if (activeSelectionAction === 'swap' && swapAuto) switchAction('');
}

let variantChoice = 1;
let variantButtons = [];
let providerButtons = [];
let imageProvider = ['antigravity', 'flow', 'chatgpt'].find(id => id === savedSettings.get('ttpq.image-provider')) ?? 'codex';
let antigravity = null;
let flow = null;
let chatWeb = null;
let chatLevel = savedSettings.get('ttpq.chat-level') ?? 'instant'; // '' keeps what the Chrome window is set to
let flowSize = ['fast', '1k'].find(id => id === savedSettings.get('ttpq.flow-size')) ?? '2k';

// Tall enough to read the new description without scrolling; UXP has no reliable scrollHeight.
function rewriteHeight(field, text, least) {
  const perLine = Math.max(20, ((field.getBoundingClientRect?.().width || 270) - 20) / 6.4);
  return Math.max(least, Math.min(180, text.split('\n').reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / perLine)), 0) * 17 + 18));
}

let heightBeforeRewrite;
const promptRewriter = createRewriter({
  field: byId('prompt'), button: byId('rewrite'), result: byId('rewrite-result'), gather: gatherForRewrite,
  grow(text) {
    const { style } = byId('prompt');
    heightBeforeRewrite ??= style.height;
    style.height = text ? rewriteHeight(byId('prompt'), text, parseInt(heightBeforeRewrite, 10) || 64) + 'px' : heightBeforeRewrite;
    if (!text) heightBeforeRewrite = undefined;
  },
});

// Stays while the first words are typed: the footer grows upward, so hiding it then would move the field.
function syncPromptHint() {
  syncSwap();
  byId('prompt-hint').hidden = activeSelectionAction !== 'swap' && !upscaling() && Boolean((byId('prompt').value ?? '').trim());
}
// Not while the mouse is still down: the field loses focus on mousedown, and the buttons above it
// (✨ Tối ưu prompt) would move before mouseup, so the click that blurred it would miss them.
let hintLater;
byId('prompt').addEventListener('blur', () => {
  clearTimeout(hintLater);
  const sync = () => {
    clearTimeout(hintLater);
    document.removeEventListener('mouseup', sync, true);
    // After this click's own handlers.
    setTimeout(syncPromptHint, 0);
  };
  document.addEventListener('mouseup', sync, true);
  hintLater = setTimeout(sync, 1500); // focus left by keyboard: no mouseup comes
});

function updatePromptComposer() {
  byId('rewrite').hidden = toolsMode || upscaling();
  const fill = activeSelectionAction === 'fill';
  byId('prompt-label').textContent = toolsMode ? (compact ? 'Yêu cầu' : 'Yêu cầu cho Codex · Photoshop')
    : upscaling() ? (compact ? 'Ghi chú (nếu cần)' : 'Ghi chú cho Upscale (không bắt buộc)')
    : fill ? (compact ? 'Mô tả (nếu cần)' : 'Mô tả nội dung điền (không bắt buộc)')
      : compact ? 'Mô tả' : !editMode ? 'Mô tả ảnh' : activeSelectionAction === 'swap' ? 'Thay ai bằng ai' : 'Mô tả chỉnh sửa';
  byId('prompt-label').setAttribute('title', byId('prompt-label').textContent);
  paintPromptHint();
  syncPromptHint();
}

function paintPromptHint() {
  const hint = byId('prompt-hint');
  hint.textContent = toolsMode ? 'Ví dụ: gom các layer InpaintKit vào một group'
    : !editMode ? 'Ví dụ: khung truyện trong sân chùa lúc bình minh'
      : upscaling() ? 'Vẽ lại vùng chọn thành nhiều ô cho nét hơn, mỗi ô tốn một lượt ảnh. Không chọn vùng thì làm cả ảnh.'
      : activeSelectionAction === 'fill' ? 'Để trống để điền theo cảnh xung quanh'
        : activeSelectionAction === 'swap' ? 'Ví dụ: thay người bên trái bằng @Lan. Đổi cả quần áo thì ghi thêm: cả trang phục.'
          : 'Ví dụ: đổi chiếc cốc bên trái sang xanh cobalt';
  hint.setAttribute('class', (activeSelectionAction === 'swap' || upscaling()) && editMode ? 'hint wrap' : 'hint');
  hint.setAttribute('title', hint.textContent);
}

function setSelectionAction(action) {
  swapAuto = false;
  promptRewriter.reset();
  switchAction(action);
}

function switchAction(action) {
  activeSelectionAction = action;
  for (const choice of ['fill', 'swap', 'upscale']) {
    byId(choice + '-action').setAttribute('aria-pressed', String(action === choice));
    byId(choice + '-action').setAttribute('data-active', String(action === choice));
  }
  updatePromptComposer();
  if (upscaling()) renderUpscale();
  updateSubmitLabel();
  syncOptions();
}

for (const action of ['fill', 'swap', 'upscale']) {
  byId(action + '-action').addEventListener('click', () => {
    if (busy) return;
    const off = activeSelectionAction === action;
    swapDismissed = off && action === 'swap';
    setSelectionAction(off ? '' : action);
    byId('profile-suggestions').hidden = true;
    const prompt = byId('prompt');
    prompt.focus?.();
    if (off || action !== 'swap') return;
    const value = prompt.value ?? '';
    if (!mentionsIn(value, mentionNames()).some(({ match }) => match)) {
      const open = /(?:^|[\s(])@$/.test(value) ? value.length - 1 : value.length;
      renderProfileSuggestions({ value, start: open, end: value.length, query: '' });
    }
  });
}

// A place to repair, sent by the InDesign panel: the PSD comes up with the area selected and the words filled
// in. The user looks at both and starts it. Waits until nothing else is being done here.
const fixDoneKey = 'ttpq.fix-request-done'; // of this computer only, not a setting
let fixBusy = false;
async function takeFixRequest() {
  if (busy || fixBusy || importing) return;
  fixBusy = true;
  try {
    const request = fixRequest.accept(await savedSettings.readShared(fixRequest.fileName), localStorage.getItem(fixDoneKey));
    if (!request || busy || importing) return;
    let ready = true;
    await run(async () => {
      try {
        ready = await fixRequest.prepare(request);
      } catch (error) {
        localStorage.setItem(fixDoneKey, request.id); // not again and again
        throw new Error('Không mở được ' + request.name + ' để sửa: ' + errorMessage(error), { cause: error });
      }
      if (!ready) return 'Đang chờ mở ' + request.name + '.psd…';
      localStorage.setItem(fixDoneKey, request.id);
      showSettings(false);
      setMode(true);
      setSelectionAction('');
      if (request.prompt) byId('prompt').value = request.prompt;
      updatePromptComposer();
      return {
        text: request.region
          ? request.name + ': ' + request.issue + ' Xem lại vùng chọn (phủ cả chỗ cũ và chỗ mới, không cắt ngang mặt hay tay) và mô tả, rồi bấm Sửa vùng chọn. Xong thì lưu PSD và bấm Cho chữ ôm lại theo tranh trong InDesign.'
          : request.name + ': ' + (request.issue ? request.issue + ' ' : '') + 'Khoanh vùng cần sửa rồi mô tả. Đường gióng là khung chữ và gáy sách. Xong thì lưu PSD và bấm Cho chữ ôm lại theo tranh trong InDesign.',
      };
    });
  } finally {
    fixBusy = false;
  }
}

function updateSubmitLabel() {
  renderLevel();
  if (toolsMode) {
    byId('submit').textContent = 'Giao cho Codex';
    return;
  }
  const base = editMode ? selectionActionLabels[activeSelectionAction] : 'Tạo ảnh mới';
  const quote = upscaling() ? upscaleQuotes[upscaleChoice] : null;
  byId('submit').textContent = quote && !quote.small && !quote.large ? base + ' · ' + quote.count + ' lượt'
    : editMode && variantChoice > 1 && !upscaling() ? base + ' ×' + variantChoice : base;
}

// Follows the selection: how many pictures each choice takes is shown before anything is spent.
function renderUpscale() {
  try {
    for (const choice of Object.keys(upscaleChoices)) upscaleQuotes[choice] = quoteUpscale(choice);
  } catch {
    upscaleQuotes = {};
  }
  const quote = upscaleQuotes[upscaleChoice];
  const usable = quote && !quote.small && !quote.large;
  const count = choice => (usable ? ' · ' + upscaleQuotes[choice].count + ' lượt' : '');
  const { saving, sharpest } = upscaleQuotes;
  const note = !quote ? 'Mỗi ô tốn một lượt ảnh. Mở ảnh và chọn vùng để biết số lượt.'
    : quote.small ? 'Vùng này đã vừa một ảnh của ' + providerName() + ', chia ô không nét hơn. Bấm Upscale để tạo bản sao phóng to (chưa tốn lượt ảnh).'
      : quote.large ? 'Vùng quá lớn (tối đa khoảng 50 triệu điểm ảnh, ví dụ 8600×5800 px). Chọn vùng nhỏ hơn.'
        : 'Tốn ' + quote.count + ' lượt ảnh · ' + quote.columns + '×' + quote.rows + ' ô · ' +
          (quote.enlarged <= upscale.enough ? 'đủ nét' : 'mỗi ô còn phóng ' + times(quote.enlarged) + (quote.enlarged >= softEnlargement ? ', sẽ mềm' : ', hơi mềm')) +
          (saving.count === sharpest.count ? '. Vùng này hai mức như nhau.' : '.');
  const key = [upscaleChoice, count('saving'), count('sharpest'), note, currentProvider()].join('|');
  if (key === upscaleShown) return;
  upscaleShown = key;
  segmentedControl(byId('upscale-buttons'), Object.entries(upscaleChoices).map(([id, name]) => ({
    id, label: name + count(id), title: name + ' · tối đa ' + upscale.tileLimits[id] + ' ô, mỗi ô một lượt ảnh. Panel dùng ít ô hơn khi đã đủ nét.',
  })), upscaleChoice, id => {
    upscaleChoice = id;
    savedSettings.set('ttpq.upscale-tiles', id);
    renderUpscale();
  }, { check: false });
  byId('upscale-note').textContent = note;
  updateSubmitLabel();
}

function renderVariantButtons() {
  variantButtons = segmentedControl(byId('variant-buttons'), [1, 2, 3, 4].map(count => ({
    id: count, label: String(count), title: count === 1 ? '1 ảnh' : count + ' ảnh · ' + (useFlow() ? 'tạo cùng lúc trong một lượt ' : count + ' lượt ') + providerName(),
  })), variantChoice, count => {
    variantChoice = count;
    optionOpen = null;
    updateSubmitLabel();
    syncOptions();
  }, { check: false });
  closeOnPick(variantButtons);
  syncOptions();
}

function setupPromptGrip() {
  const prompt = byId('prompt');
  const grip = byId('prompt-grip');
  const key = 'ttpq.prompt-height';
  const fallback = 64;
  const clamp = value => Math.max(48, Math.min(360, Math.round(value)));
  const apply = value => { prompt.style.height = clamp(value) + 'px'; };
  apply(Number(savedSettings.get(key)) || fallback);
  let drag = null;
  const move = event => {
    if (!drag) return;
    apply(drag.height + drag.y - event.clientY);
  };
  const stop = () => {
    if (!drag) return;
    drag = null;
    savedSettings.set(key, String(parseInt(prompt.style.height, 10) || fallback));
  };
  const start = event => {
    drag = { y: event.clientY, height: prompt.getBoundingClientRect().height || fallback };
    event.preventDefault?.();
  };
  // The footer grows upward, so dragging the grip up makes the prompt taller.
  for (const [down, over, up] of [['pointerdown', 'pointermove', 'pointerup'], ['mousedown', 'mousemove', 'mouseup']]) {
    grip.addEventListener(down, event => { if (!drag) start(event); });
    document.addEventListener(over, move);
    document.addEventListener(up, stop);
  }
  grip.addEventListener('dblclick', () => { apply(fallback); savedSettings.set(key, String(fallback)); });
}

renderVariantButtons();
renderProvider();
setupPromptGrip();
renderPresets();
syncPresets();
chooseEffort('');
renderReferences();
renderHistory();
setMode(true);
updateHeader();
renderAccount();
renderCodex();
run(async () => {
  await openSavedProfiles();
  const token = savedSettings.get(connectionKey);
  if (token) {
    try {
      bridge = await localFileSystem.getEntryForPersistentToken(token);
      await bridge.getEntries();
    } catch {
      bridge = undefined;
    }
  }
  if (!bridge) {
    const folder = await findDefaultFolder();
    if (folder) await useConnectionFolder(folder);
  }
  if (!bridge) {
    connectorState = 'no-folder';
    updateHeader();
    renderAccount();
    renderCodex();
    renderVersion();
    return { text: 'Chưa tìm thấy Connector. Mở TTPQ Connector một lần, hoặc chọn thư mục kết nối.',
      action: { label: 'Kết nối', onClick: chooseConnectionFolder } };
  }
  try {
    return await checkConnection(await findSession());
  } catch (error) {
    if (error.connectorMissing) {
      connectorState = 'no-session';
      updateHeader();
      renderAccount();
      renderCodex();
    renderVersion();
    }
    throw error;
  }
}).then(() => useChatWeb() ? loadChatWeb() : useFlow() ? loadFlow() : useAntigravity() ? loadAntigravity() : undefined).then(() => loadAppInfo(false, true));
setInterval(refreshConnection, 15_000);
setInterval(takeFixRequest, 2500);
setInterval(refreshSelectionSize, 350);
layoutPanel();
setInterval(layoutPanel, 350); // in case UXP does not report a resize of the panel
