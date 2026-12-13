const { action, app, constants, core, imaging } = require('photoshop');
const { localFileSystem, formats } = require('uxp').storage;
const stylePresets = require('./presets.js');
const { blendEdges } = require('./edge-blend.js');
const byId = id => document.getElementById(id);
const profile = 'sRGB IEC61966-2.1';
const connectionKey = 'ttpq.connection-folder.v1';
const modelKey = 'ttpq.model.v1';
const effortKey = 'ttpq.effort.v1';
const profileFolderKey = 'ttpq.profile-folder.v1';
const promptLimit = 2400;
let bridge;
let connectedSession;
let busy = false;
let activeJob;
let cancelRequested = false;
let editMode = true;
let selectedPreset = '';
let presetChoices = [];
let models = [];
let modelId = '';
let effort = '';
let effortChoices = [];
let effortButtons = [];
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

async function findSession() {
  if (!bridge) throw new Error('Chọn thư mục kết nối được in trong Terminal.');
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
  if (!newest) throw new Error('Connector chưa chạy. Mở Connector rồi thử lại; không cần chọn lại thư mục.');
  return newest;
}

async function call(payload, session) {
  const target = session ?? await findSession();
  const job = await target.createFolder('job-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  let completed = false;
  let queued = false;
  try {
    if (payload.type === 'image') {
      const roles = references.map(reference => reference.role ?? '');
      const needsGuidance = payload.selectionGuide || payload.aspectRatio || roles.some(Boolean);
      if ((needsGuidance || references.length) && target.name !== connectedSession) await checkConnection(target);
      if (needsGuidance && !imageGuidance) {
        throw new Error('Dừng rồi mở lại Connector để dùng bản đồ vùng chọn, vai trò ref hoặc tỉ lệ ảnh.');
      }
      if (roles.some(Boolean)) payload.referenceRoles = roles;
    }
    if (payload.type === 'image' && references.length) {
      if (references.length > maxReferences) throw new Error('Connector chưa hỗ trợ ảnh tham chiếu. Hãy khởi động lại Connector.');
      const names = [];
      for (const [index, reference] of references.entries()) {
        const bytes = await reference.read();
        if (bytes.byteLength > 8 * 1024 * 1024) throw new Error('Mỗi ảnh tham chiếu tối đa 8 MB: ' + reference.name);
        const name = 'ref-' + (index + 1) + (/\.png$/i.test(reference.name) ? '.png' : '.jpg');
        const attachment = await job.createFile(name);
        await attachment.write(bytes, { format: formats.binary });
        names.push(name);
      }
      payload.references = names;
    }
    const request = await job.createFile('request.json');
    await request.write(JSON.stringify(payload));
    const ready = await job.createFile('ready');
    queued = true;
    await ready.write('ready');
    if (payload.type === 'image') {
      activeJob = job;
      cancelRequested = false;
      byId('status').textContent = 'Đang chờ Connector…';
      byId('cancel').disabled = false;
    }
    const deadline = Date.now() + (payload.type === 'status' ? 20_000 : 360_000);
    while (Date.now() < deadline) {
      const files = await job.getEntries();
      const response = files.find(file => file.name === 'response.json');
      if (response) {
        completed = true;
        const result = JSON.parse(await response.read());
        if (result.error) throw new Error(result.error);
        if (result.image) {
          byId('status').textContent = 'Đang nhận ảnh…';
          const image = await job.getEntry('result.png');
          return await image.read({ format: formats.binary });
        }
        return result;
      }
      if (payload.type === 'image' && !cancelRequested) {
        const names = new Set(files.map(file => file.name));
        const stage = names.has('delivering') ? 'Đang chuẩn bị trả ảnh…'
          : names.has('submitted') ? 'Đang chờ GPT Image…'
          : names.has('connecting') ? 'Đang kết nối Codex…' : '';
        if (stage && byId('status').textContent !== stage) byId('status').textContent = stage;
      }
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    const marker = await job.createFile('cancel', { overwrite: true });
    await marker.write('cancel');
    throw new Error('Helper không phản hồi. Kiểm tra Terminal và chọn đúng thư mục của lần chạy hiện tại.');
  } finally {
    activeJob = undefined;
    byId('cancel').disabled = true;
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

async function encodeSquareCrop(imageData) {
  const { width, height, components } = imageData;
  const side = Math.max(width, height);
  const left = Math.floor((side - width) / 2);
  const top = Math.floor((side - height) / 2);
  let padded;
  try {
    if (width !== height) {
      const source = await imageData.getData({ chunky: true });
      const bytes = new Uint8Array(side * side * components).fill(128);
      if (components === 4) {
        for (let alpha = 3; alpha < bytes.length; alpha += 4) bytes[alpha] = 255;
      }
      const stride = width * components;
      for (let row = 0; row < height; row++) {
        bytes.set(source.subarray(row * stride, (row + 1) * stride), ((top + row) * side + left) * components);
      }
      padded = await imaging.createImageDataFromBuffer(bytes, {
        width: side, height: side, components, chunky: true, colorSpace: 'RGB', colorProfile: profile,
      });
    }
    const source = await imaging.encodeImageData({ imageData: padded ?? imageData, base64: true });
    return { source, left, top, width, height, side };
  } finally {
    padded?.dispose();
  }
}

async function encodeSelectionGuide(selection) {
  const { crop, square, mask, maskBounds, maskWidth, maskHeight } = selection;
  const bytes = new Uint8Array(square.side * square.side * 3);
  const scaleX = square.width / (crop.right - crop.left);
  const scaleY = square.height / (crop.bottom - crop.top);
  // Keep narrow and disconnected selections visible in the downscaled guide.
  for (let row = 0; row < maskHeight; row++) {
    const y = Math.floor((maskBounds.top + row - crop.top) * scaleY);
    if (y < 0 || y >= square.height) continue;
    for (let column = 0; column < maskWidth; column++) {
      if (!mask[row * maskWidth + column]) continue;
      const x = Math.floor((maskBounds.left + column - crop.left) * scaleX);
      if (x < 0 || x >= square.width) continue;
      const pixel = ((square.top + y) * square.side + square.left + x) * 3;
      bytes.fill(255, pixel, pixel + 3);
    }
  }
  const imageData = await imaging.createImageDataFromBuffer(bytes, {
    width: square.side, height: square.side, components: 3, chunky: true,
    colorSpace: 'RGB', colorProfile: profile,
  });
  try {
    return await imaging.encodeImageData({ imageData, base64: true });
  } finally {
    imageData.dispose();
  }
}

async function captureSelection(withGuide) {
  return core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh cần sửa trong Photoshop.');
    const doc = app.activeDocument;
    if (doc.mode !== constants.DocumentMode.RGB || doc.bitsPerChannel !== constants.BitsPerChannelType.EIGHT) {
      throw new Error('Bản thử chỉnh vùng chọn hỗ trợ tài liệu RGB 8 bit.');
    }
    const bounds = doc.selection.bounds;
    if (!bounds) throw new Error('Tạo vùng chọn trước khi sửa.');
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    const extent = Math.ceil(Math.max(width, height));
    const side = Math.min(Math.max(doc.width, doc.height), extent + Math.max(32, Math.ceil(extent * 0.35)), 4096);
    const cropWidth = Math.min(side, doc.width);
    const cropHeight = Math.min(side, doc.height);
    if (width > cropWidth || height > cropHeight ||
        bounds.left < 0 || bounds.top < 0 || bounds.right > doc.width || bounds.bottom > doc.height) {
      throw new Error('Vùng chọn quá lớn cho bản thử. Hãy chọn vùng nhỏ hơn.');
    }
    const [left, right] = cropAxis(bounds.left, bounds.right, cropWidth, doc.width);
    const [top, bottom] = cropAxis(bounds.top, bounds.bottom, cropHeight, doc.height);
    const crop = { left, top, right, bottom };
    const mask = await imaging.getSelection({ documentID: doc.id });
    try {
      const pixels = await imaging.getPixels({
        documentID: doc.id, sourceBounds: crop,
        targetSize: cropWidth >= cropHeight ? { width: Math.min(side, 1024) } : { height: Math.min(side, 1024) },
        colorSpace: 'RGB', colorProfile: profile, componentSize: 8, applyAlpha: true,
      });
      try {
        const scale = 2 ** (pixels.level ?? 0);
        if (Object.keys(crop).some(key => Math.abs(pixels.sourceBounds[key] * scale - crop[key]) >= scale)) {
          throw new Error('Vùng cắt có phần trống. Bản thử cần ảnh nền phủ hết vùng cắt.');
        }
        const square = await encodeSquareCrop(pixels.imageData);
        const x = Math.round(100 * (square.left + (bounds.left + bounds.right - 2 * left) * square.width / (2 * cropWidth)) / square.side);
        const y = Math.round(100 * (square.top + (bounds.top + bounds.bottom - 2 * top) * square.height / (2 * cropHeight)) / square.side);
        const selection = {
          id: doc.id, width: doc.width, height: doc.height, side, crop, square, x, y,
          mask: new Uint8Array(await mask.imageData.getData()),
          maskWidth: mask.imageData.width, maskHeight: mask.imageData.height,
          maskBounds: mask.sourceBounds,
        };
        if (withGuide) selection.guide = await encodeSelectionGuide(selection);
        return selection;
      } finally {
        pixels.imageData.dispose();
      }
    } finally {
      mask.imageData.dispose();
    }
  }, { commandName: 'InpaintKit: Đọc vùng chọn' });
}

function maskForCrop(selection) {
  const { crop, mask, maskBounds, maskWidth, maskHeight } = selection;
  const width = crop.right - crop.left;
  const height = crop.bottom - crop.top;
  if (mask.length !== maskWidth * maskHeight) throw new Error('Dữ liệu mask vùng chọn không hợp lệ.');
  const coverage = new Uint8Array(width * height);
  const left = Math.max(crop.left, maskBounds.left);
  const top = Math.max(crop.top, maskBounds.top);
  const right = Math.min(crop.right, maskBounds.left + maskWidth);
  const bottom = Math.min(crop.bottom, maskBounds.top + maskHeight);
  if (right <= left || bottom <= top) throw new Error('Mask không giao với vùng ảnh cần ghép.');
  for (let y = top; y < bottom; y++) {
    const start = (y - maskBounds.top) * maskWidth + left - maskBounds.left;
    coverage.set(mask.subarray(start, start + right - left), (y - crop.top) * width + left - crop.left);
  }
  return coverage;
}

async function protectOutsideSelection(imageData, coverage, original, featherRadius = 0) {
  const { width, height, components } = imageData;
  const pixels = await imageData.getData({ chunky: true });
  if ((components !== 3 && components !== 4) || pixels.length !== coverage.length * components) {
    throw new Error('Không đọc được dữ liệu RGB của ảnh kết quả.');
  }
  if (featherRadius) blendEdges(coverage, width, height, featherRadius, { data: pixels, components }, original);
  const rgba = new Uint8Array(coverage.length * 4);
  for (let pixel = 0; pixel < coverage.length; pixel++) {
    if (coverage[pixel] === 0) continue;
    const input = pixel * components;
    const output = pixel * 4;
    rgba[output] = pixels[input];
    rgba[output + 1] = pixels[input + 1];
    rgba[output + 2] = pixels[input + 2];
    rgba[output + 3] = components === 4 ? pixels[input + 3] : 255;
  }
  // Partial coverage stays in the editable Photoshop mask to avoid applying feathering twice.
  return imaging.createImageDataFromBuffer(rgba, {
    width, height, components: 4, chunky: true, colorSpace: 'RGB', colorProfile: profile,
  });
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
    return null; // Feather the mask even if the source cannot be sampled.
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
        placementFile = await folder.createFile('place-' + file.name);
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

async function importImage(bytes, selection, generation) {
  const folder = await localFileSystem.getTemporaryFolder();
  const file = await folder.createFile('inpaintkit-' + Date.now() + '.png');
  try {
    await file.write(bytes, { format: formats.binary });
    return await core.executeAsModal(async context => {
      if (!selection) return importGeneration(file, generation, context);
      const target = Array.from(app.documents).find(doc => doc.id === selection.id);
      if (!target || target.width !== selection.width || target.height !== selection.height) {
        throw new Error('Tài liệu gốc đã đóng hoặc đổi kích thước.');
      }
      const result = await app.open(file);
      try {
        if (result.width !== result.height) throw new Error('Ảnh trả về không vuông; không ghép để tránh làm méo ảnh.');
        if (result.width !== selection.side) await result.resizeImage(selection.side, selection.side);
        const { crop, square, side } = selection;
        const width = crop.right - crop.left;
        const height = crop.bottom - crop.top;
        const left = Math.min(side - width, Math.round(square.left * side / square.side));
        const top = Math.min(side - height, Math.round(square.top * side / square.side));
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
          const coverage = maskForCrop(selection);
          const featherRadius = selection.blendEdges
            ? Math.min(24, Math.floor(Math.min(selection.maskWidth, selection.maskHeight) * 0.035)) : 0;
          const original = featherRadius ? await readOriginalCrop(selection) : null;
          protectedPixels = await protectOutsideSelection(pixels.imageData, coverage, original, featherRadius);
          mask = await imaging.createImageDataFromBuffer(coverage, {
            width, height, components: 1,
            colorSpace: 'Grayscale', colorProfile: 'Gray Gamma 2.2',
          });
          app.activeDocument = target;
          const history = await context.hostControl.suspendHistory({ documentID: target.id, name: 'InpaintKit: Sửa vùng chọn' });
          let commit = false;
          try {
            const top = target.layers[0];
            const layer = await target.createLayer({ name: 'InpaintKit · Vùng chỉnh sửa' });
            if (top && target.layers[0].id !== layer.id) {
              layer.move(top, constants.ElementPlacement.PLACEBEFORE);
            }
            await imaging.putPixels({
              documentID: target.id, layerID: layer.id, imageData: protectedPixels, targetBounds: selection.crop,
            });
            await imaging.putLayerMask({
              documentID: target.id, layerID: layer.id, imageData: mask, targetBounds: selection.crop,
            });
            commit = true;
          } finally {
            await context.hostControl.resumeHistory(history, commit);
          }
        } finally {
          pixels.imageData.dispose();
          protectedPixels?.dispose();
          mask?.dispose();
        }
      } finally {
        app.activeDocument = result;
        await result.closeWithoutSaving();
      }
      return 'Đã thêm layer có mask.';
    }, { commandName: 'InpaintKit: Nhập kết quả' });
  } finally {
    await file.delete();
  }
}

async function run(action) {
  if (busy) return;
  busy = true;
  const buttons = ['connect', 'edit', 'generate', 'submit', 'customize', 'save-preset', 'paste-preset', 'choose-profile-folder',
    'aspect-ratio', 'output-target', 'selection-guide', 'edge-blend'].map(byId);
  for (const button of buttons) button.disabled = true;
  syncModelControls();
  syncReferenceControls();
  byId('profile-suggestions').hidden = true;
  byId('status').textContent = 'Đang xử lý…';
  try {
    byId('status').textContent = await action();
  } catch (error) {
    byId('status').textContent = error.message;
  } finally {
    for (const button of buttons) button.disabled = false;
    busy = false;
    syncModelControls();
    syncReferenceControls();
  }
}

async function createImage(edit) {
  const instruction = (byId('prompt').value ?? '').trim();
  if (!instruction) throw new Error('Nhập mô tả ảnh.');
  if (!bridge) throw new Error('Chọn thư mục kết nối được in trong Terminal.');
  byId('prompt').blur?.();
  const edgeBlendEnabled = byId('edge-blend').checked;
  const withGuide = byId('selection-guide').checked;
  let generation;
  if (!edit) {
    const ratioIndex = byId('aspect-ratio').selectedIndex;
    const useCanvas = ratioIndex === aspectRatios.length;
    const placeIntoDocument = byId('output-target').selectedIndex === 1;
    if ((useCanvas || placeIntoDocument) && !app.documents.length) {
      throw new Error('Mở tài liệu Photoshop để dùng tỉ lệ canvas hoặc đặt Smart Object.');
    }
    const document = useCanvas || placeIntoDocument ? app.activeDocument : null;
    generation = {
      ratio: useCanvas ? [document.width, document.height] : aspectRatios[ratioIndex],
      exactRatio: !useCanvas,
      targetId: placeIntoDocument ? document.id : null,
    };
  }
  const startedAt = Date.now();
  const elapsed = byId('elapsed');
  const actions = byId('actions');
  const jobState = byId('job-state');
  byId('status').textContent = edit ? 'Đang đọc vùng chọn…' : 'Đang chuẩn bị yêu cầu…';
  byId('job-title').textContent = edit ? 'Sửa vùng chọn' : 'Tạo ảnh mới';
  elapsed.textContent = '0:00';
  actions.hidden = true;
  actions.style.display = 'none';
  jobState.hidden = false;
  jobState.style.display = 'flex';
  const timer = setInterval(() => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    elapsed.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }, 1000);
  try {
    // Let the panel render before Photoshop takes modal control to read pixels.
    if (edit) await new Promise(resolve => setTimeout(resolve, 32));
    let prompt = stylePresets.compose(instruction, selectedPreset);
    const profiles = references.flatMap((reference, index) => reference.character && reference.role === 'subject'
      ? [`${JSON.stringify(reference.character)} uses Reference ${index + 1} for character identity, distinguishing features, clothing, and visible head-to-body proportions. Do not use the profile image for framing or overall scale.`]
      : []);
    if (profiles.length) prompt += '\n\nCharacter profile bindings:\n' + profiles.join('\n');
    const selection = edit ? await captureSelection(withGuide) : null;
    if (selection) selection.blendEdges = edgeBlendEnabled;
    const payload = selection ? {
      source: selection.square.source,
      selectionGuide: selection.guide,
      prompt: `Keep the crop square and preserve its pixel framing. Any flat gray padding bars are alignment guides: keep them in place and do not edit them. The selected area's center is about ${selection.x}% from the left and ${selection.y}% from the top. ${prompt}`,
    } : { prompt, aspectRatio: generation.ratio ?? undefined };
    const bytes = await call({ type: 'image', ...payload, model: modelId || null, effort: effort || null });
    if (cancelRequested) return 'Đã hủy. Không nhập ảnh vào Photoshop.';
    byId('status').textContent = edit ? 'Đang nhập layer và mask…' : 'Đang nhập ảnh vào Photoshop…';
    return await importImage(bytes, selection, generation);
  } finally {
    clearInterval(timer);
    jobState.hidden = true;
    jobState.style.display = 'none';
    actions.hidden = false;
    actions.style.display = 'flex';
  }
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
  for (const button of effortButtons) button.disabled = busy || effortChoices.length < 2;
}

function effortLabel(value) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

function updateConfigSummary() {
  const model = models.find(item => item.id === modelId);
  const summary = (model?.label || model?.id || 'Model mặc định') + ' · ' + (effortLabel(effort) || 'Auto');
  byId('config-summary').textContent = summary;
  byId('config-summary').setAttribute('title', summary);
}

function renderEfforts(preferred) {
  const model = models.find(item => item.id === modelId);
  effortChoices = [
    { id: '', name: 'Auto' },
    ...(model?.efforts ?? []).map(value => ({ id: value, name: effortLabel(value) })),
  ];
  effort = effortChoices.some(choice => choice.id === preferred) ? preferred : '';
  const group = byId('effort-buttons');
  group.textContent = '';
  effortButtons = model ? effortChoices.map(choice => {
    const button = document.createElement('sp-action-button');
    button.textContent = choice.name;
    button.setAttribute('aria-pressed', String(choice.id === effort));
    if (!choice.id && model.defaultEffort) button.setAttribute('title', 'Mặc định: ' + effortLabel(model.defaultEffort));
    button.addEventListener('click', () => {
      if (busy || button.disabled) return;
      effort = choice.id;
      localStorage.setItem(modelKey, modelId);
      localStorage.setItem(effortKey, effort);
      updateConfigSummary();
      for (const [index, item] of effortButtons.entries()) {
        item.setAttribute('aria-pressed', String(effortChoices[index].id === effort));
      }
    });
    group.appendChild(button);
    return button;
  }) : [];
  byId('effort-label').hidden = !model;
  updateConfigSummary();
  syncModelControls();
}

function syncReferenceControls() {
  const disabled = busy || references.length >= referenceLimit;
  for (const id of ['reference-source-toggle', 'add-reference', 'add-document-reference',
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
  const saved = localStorage.getItem(modelKey);
  const chosen = models.find(model => model.id === saved) || models.find(model => model.isDefault) || models[0];
  modelId = chosen?.id ?? '';
  renderMenu('model-menu', models.map(model => ({ id: model.id, name: model.label || model.id })), modelId);
  renderEfforts(chosen?.id === saved ? localStorage.getItem(effortKey) : '');
}

function renderPresets() {
  presetChoices = [{ id: '', name: 'Không áp dụng', style: '' }, ...stylePresets.list()];
  renderMenu('preset-menu', presetChoices, selectedPreset);
  showPreset();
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

function setMode(edit) {
  editMode = edit;
  byId('edit').setAttribute('aria-pressed', String(edit));
  byId('generate').setAttribute('aria-pressed', String(!edit));
  byId('edit-tab').setAttribute('class', edit ? 'mode-tab mode-tab-active' : 'mode-tab');
  byId('generate-tab').setAttribute('class', edit ? 'mode-tab' : 'mode-tab mode-tab-active');
  byId('edit').textContent = edit ? '✓ Sửa vùng chọn' : 'Sửa vùng chọn';
  byId('generate').textContent = edit ? 'Tạo ảnh' : '✓ Tạo ảnh';
  byId('submit').textContent = edit ? 'Sửa vùng chọn' : 'Tạo ảnh mới';
  byId('prompt-label').textContent = edit ? 'Mô tả chỉnh sửa' : 'Mô tả ảnh';
  byId('prompt').placeholder = edit
    ? 'Ví dụ: Đổi chiếc cốc bên trái sang xanh cobalt'
    : 'Ví dụ: Một khung truyện trong sân chùa lúc bình minh';
  byId('mode-note').textContent = edit
    ? 'Gửi vùng chọn trong ảnh đang mở. Kết quả nằm trên layer có mask.'
    : 'Không gửi ảnh trong tài liệu đang mở.';
  byId('edge-controls').hidden = !edit;
  byId('generation-controls').hidden = edit;
}

async function checkConnection(session) {
  const { auth, plan, models: catalog, maxReferences: limit, imageGuidance: guidance } = await call({ type: 'status' }, session);
  imageGuidance = auth === 'chatgpt' && guidance === true;
  loadModels(catalog);
  maxReferences = auth === 'chatgpt' ? (limit ?? 0) : 0;
  byId('connection-dot').setAttribute('data-connected', String(auth === 'chatgpt'));
  connectedSession = auth === 'chatgpt' ? session.name : undefined;
  renderReferences();
  byId('connection').textContent = auth === 'chatgpt'
    ? 'GPT Image · ChatGPT' + (plan ? ' ' + plan : '')
    : 'GPT Image · Chưa đăng nhập';
  if (auth === 'chatgpt' && !Array.isArray(catalog)) {
    return 'Connector đang dùng bản cũ. Khởi động lại Connector để chọn model và effort.';
  }
  return auth === 'chatgpt' ? '' : 'Chạy probe.mjs login để đăng nhập ChatGPT.';
}

async function refreshConnection() {
  if (busy || !bridge) return;
  const folder = bridge;
  try {
    const session = await findSession();
    if (busy || bridge !== folder) return;
    if (connectedSession !== session.name) {
      await run(() => checkConnection(session));
    }
  } catch {
    if (busy || bridge !== folder) return;
    connectedSession = undefined;
    byId('connection-dot').setAttribute('data-connected', 'false');
    maxReferences = 0;
    renderReferences();
    byId('connection').textContent = 'GPT Image · Chưa kết nối Connector';
  }
}

byId('connect').addEventListener('click', () => run(async () => {
  const folder = await localFileSystem.getFolder();
  if (!folder) return 'Chưa chọn thư mục kết nối.';
  const previous = bridge;
  bridge = folder;
  let session;
  try {
    session = await findSession();
    localStorage.setItem(connectionKey, await localFileSystem.createPersistentToken(folder));
  } catch {
    bridge = previous;
    throw new Error('Chọn thư mục kết nối cố định được Connector đang chạy in ra.');
  }
  connectedSession = undefined;
  return checkConnection(session);
}));
byId('edit').addEventListener('click', () => setMode(true));
byId('generate').addEventListener('click', () => setMode(false));
byId('submit').addEventListener('click', () => run(() => createImage(editMode)));
byId('edge-blend').checked = localStorage.getItem('ttpq.edge-blend') !== 'off';
byId('edge-blend').addEventListener('change', event => {
  localStorage.setItem('ttpq.edge-blend', event.target.checked ? 'on' : 'off');
});
byId('config-toggle').addEventListener('click', () => {
  const fields = byId('config-fields');
  const expanded = fields.hidden;
  fields.hidden = !expanded;
  byId('config-toggle').setAttribute('aria-expanded', String(expanded));
  byId('config-toggle').textContent = expanded ? 'Cấu hình ▴' : 'Cấu hình ▾';
});
byId('model').addEventListener('change', event => {
  const choice = models[event.target.selectedIndex];
  if (!choice || choice.id === modelId) return;
  modelId = choice.id;
  localStorage.setItem(modelKey, modelId);
  localStorage.setItem(effortKey, '');
  renderEfforts('');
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
  byId('profile-folder-status').textContent = folder.name + ' · ' + characterProfiles.length + ' profile';
}

function profileQuery(prompt) {
  const value = prompt.value ?? '';
  const end = Number.isInteger(prompt.selectionStart) ? prompt.selectionStart : value.length;
  const match = /(?:^|[\s(])@([^@\n,;!?()]*)$/.exec(value.slice(0, end));
  if (!match) return null;
  return { value, end, start: end - match[1].length - 1, query: normalizeProfileName(match[1].trim()) };
}

function renderProfileSuggestions() {
  const list = byId('profile-suggestions');
  list.textContent = '';
  list.hidden = true;
  const prompt = byId('prompt');
  const range = profileQuery(prompt);
  if (busy || !range) return;

  const matches = characterProfiles.filter(profile => profile.search.includes(range.query))
    .sort((a, b) => a.search.indexOf(range.query) - b.search.indexOf(range.query)).slice(0, 8);
  for (const profile of matches) {
    const row = document.createElement('div');
    row.setAttribute('class', 'profile-option');
    const option = document.createElement('sp-action-button');
    option.setAttribute('quiet', '');
    option.setAttribute('aria-label', profile.file.name);
    const thumbnail = document.createElement('img');
    thumbnail.setAttribute('class', 'profile-thumbnail');
    thumbnail.setAttribute('alt', '');
    const key = localFileSystem.getFsUrl(profile.file);
    thumbnail.setAttribute('src', key);
    option.textContent = profile.mention;
    option.addEventListener('click', () => {
      if (busy || prompt.value !== range.value) return;
      try {
        const suffix = range.value.slice(range.end);
        const mention = '@' + profile.mention + (suffix.startsWith(' ') ? '' : ' ');
        const value = range.value.slice(0, range.start) + mention + suffix;
        if (value.length > promptLimit) throw new Error('Mô tả tối đa ' + promptLimit + ' ký tự.');
        const existing = references.find(reference => reference.key === key);
        if (existing) {
          existing.character = profile.mention;
          existing.role = 'subject';
          renderReferences();
        } else {
          addReferences([profile.file], profile.mention);
        }
        prompt.value = value;
        list.hidden = true;
        prompt.focus();
        const caret = range.start + mention.length;
        prompt.selectionStart = caret;
        prompt.selectionEnd = caret;
        byId('status').textContent = 'Đã gắn profile: ' + profile.mention;
      } catch (error) {
        byId('status').textContent = error.message;
      }
    });
    row.appendChild(thumbnail);
    row.appendChild(option);
    list.appendChild(row);
  }
  list.hidden = !matches.length;
}

function showReferenceSources(expanded) {
  byId('reference-sources').hidden = !expanded;
  byId('reference-source-toggle').setAttribute('aria-expanded', String(expanded));
}

async function captureReference(document, layer) {
  const label = layer?.name || document.name.replace(/\.[^.]+$/, '');
  const bounds = layer?.bounds;
  const width = bounds ? bounds.right - bounds.left : document.width;
  const height = bounds ? bounds.bottom - bounds.top : document.height;
  if (width <= 0 || height <= 0) throw new Error('Layer “' + label + '” không có vùng pixel để làm ảnh tham chiếu.');
  const targetSize = width >= height
    ? { width: Math.max(1, Math.min(Math.ceil(width), 1024)) }
    : { height: Math.max(1, Math.min(Math.ceil(height), 1024)) };
  const { imageData } = await imaging.getPixels({
    documentID: document.id, ...(layer ? { layerID: layer.id } : {}),
    targetSize, colorSpace: 'RGB', colorProfile: profile, componentSize: 8, applyAlpha: true,
  });
  try {
    const base64 = await imaging.encodeImageData({ imageData, base64: true });
    const size = base64.length * 3 / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
    return {
      name: label + '.jpg',
      key: layer ? 'photoshop:' + document.id + ':' + layer.id : undefined,
      size,
      preview: 'data:image/jpeg;base64,' + base64,
      arrayBuffer: () => decodeReference(base64, size),
    };
  } finally {
    imageData.dispose();
  }
}

async function addPhotoshopReferences(fromLayers) {
  const images = await core.executeAsModal(async () => {
    if (!app.documents.length) throw new Error('Mở ảnh tham chiếu trong Photoshop trước.');
    const doc = app.activeDocument;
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
  return images.length ? 'Đã thêm ' + images.length + ' ảnh tham chiếu.' : 'Các layer đã chọn có trong danh sách.';
}

byId('reference-source-toggle').addEventListener('click', () => {
  showReferenceSources(byId('reference-sources').hidden);
});
byId('choose-profile-folder').addEventListener('click', () => run(async () => {
  const folder = await localFileSystem.getFolder();
  if (!folder) return '';
  await loadProfileFolder(folder);
  localStorage.setItem(profileFolderKey, await localFileSystem.createPersistentToken(folder));
  return characterProfiles.length ? 'Gõ @ trong mô tả để chọn profile.' : 'Thư mục chưa có ảnh PNG hoặc JPG.';
}));
byId('prompt').addEventListener('input', renderProfileSuggestions);
byId('prompt').addEventListener('keydown', event => {
  if (event.key === 'Escape') byId('profile-suggestions').hidden = true;
});
byId('add-reference').addEventListener('click', () => run(async () => {
  const message = await pickReferences();
  showReferenceSources(false);
  return message;
}));
byId('add-layer-reference').addEventListener('click', () => run(async () => {
  const message = await addPhotoshopReferences(true);
  showReferenceSources(false);
  return message;
}));
byId('add-document-reference').addEventListener('click', () => run(async () => {
  const message = await addPhotoshopReferences(false);
  showReferenceSources(false);
  return message;
}));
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
  renderPresets();
  byId('preset-editor').hidden = true;
  byId('customize').setAttribute('aria-expanded', 'false');
  return 'Đã lưu Style Preset.';
}));
byId('cancel').addEventListener('click', async () => {
  try {
    if (activeJob) {
      const job = activeJob;
      cancelRequested = true;
      byId('cancel').disabled = true;
      byId('status').textContent = 'Đang yêu cầu hủy…';
      const marker = await job.createFile('cancel', { overwrite: true });
      await marker.write('cancel');
    }
  } catch (error) {
    if (activeJob) {
      cancelRequested = false;
      byId('cancel').disabled = false;
      byId('status').textContent = error.message;
    }
  }
});
renderPresets();
renderEfforts('');
renderReferences();
setMode(true);
run(async () => {
  const profileToken = localStorage.getItem(profileFolderKey);
  if (profileToken) {
    try {
      await loadProfileFolder(await localFileSystem.getEntryForPersistentToken(profileToken));
    } catch {
      byId('profile-folder-status').textContent = 'Chọn lại thư mục profile để cấp quyền.';
    }
  }
  const token = localStorage.getItem(connectionKey);
  if (!token) return '';
  try {
    bridge = await localFileSystem.getEntryForPersistentToken(token);
    await bridge.getEntries();
  } catch {
    bridge = undefined;
    return 'Không còn quyền vào thư mục cũ. Bấm Kết nối để chọn lại.';
  }
  try {
    return await checkConnection(await findSession());
  } catch (error) {
    return error.message;
  }
});
setInterval(refreshConnection, 15_000);
