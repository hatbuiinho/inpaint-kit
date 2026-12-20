// "Sửa trong Photoshop" of the InDesign panel. It leaves a request in the Connector's folder (sua-anh.json,
// made by indesign/repair.js): the PSD, the area that is wrong, where text lies, what to write. This opens
// the PSD, selects the area and marks the text with guides. Nothing is drawn until the user starts it.
const { app, constants, core } = require('photoshop');
const { localFileSystem } = require('uxp').storage;

const fileName = 'sua-anh.json';
const oldest = 30 * 60_000; // Photoshop may have to start first
const waitForOpening = 12_000; // InDesign asks the system to open the PSD; after that this does it

const plain = path => String(path).normalize('NFC').replace(/\\/g, '/').replace(/^\/private\//, '/').toLowerCase();
const share = value => typeof value === 'number' && value >= 0 && value <= 1;
const isBox = box => Boolean(box) && ['left', 'top', 'right', 'bottom'].every(side => share(box[side])) && box.right > box.left && box.bottom > box.top;

// The request when it is whole, recent and not the one done last; else null.
function accept(request, done, now = Date.now()) {
  if (request?.format !== 'ttpq-sua-anh' || typeof request.id !== 'string' || request.id === done) return null;
  if (!(now - request.at < oldest) || typeof request.psd !== 'string' || !/\/hinh\/[^/]+\.psd$/i.test(request.psd.replace(/\\/g, '/'))) return null;
  return {
    id: request.id, at: request.at, psd: request.psd, name: String(request.name ?? '').slice(0, 60),
    issue: String(request.issue ?? '').slice(0, 300), prompt: String(request.prompt ?? '').slice(0, 2000),
    region: isBox(request.region) ? request.region : null, text: (Array.isArray(request.text) ? request.text : []).filter(isBox).slice(0, 4),
  };
}

const pixels = (box, { width, height }) => ({
  left: Math.round(box.left * width), top: Math.round(box.top * height), right: Math.round(box.right * width), bottom: Math.round(box.bottom * height),
});

// Guides around the text and at the spine: [['x' or 'y', pixel]], each once.
function guidesFor(text, size) {
  const lines = new Map([['x' + Math.round(size.width / 2), ['x', Math.round(size.width / 2)]]]);
  for (const box of text.map(one => pixels(one, size))) {
    for (const [axis, value] of [['x', box.left], ['x', box.right], ['y', box.top], ['y', box.bottom]]) lines.set(axis + value, [axis, value]);
  }
  return [...lines.values()];
}

const findOpen = path => Array.from(app.documents).find(doc => { try { return plain(doc.path) === plain(path); } catch { return false; } });

// False while the PSD is still being opened by the system.
async function prepare(request, now = Date.now()) {
  let doc = findOpen(request.psd);
  if (!doc && now - request.at < waitForOpening) return false;
  await core.executeAsModal(async () => {
    if (!doc) {
      const path = request.psd.replace(/\\/g, '/');
      doc = await app.open(await localFileSystem.getEntryWithUrl('file:' + (path.startsWith('/') ? '' : '/') + path));
    }
    app.activeDocument = doc;
    const size = { width: doc.width, height: doc.height };
    // Guides are only a help: never a reason to stop, and never twice in one place.
    try {
      const there = Array.from(doc.guides).map(guide => [guide.direction === constants.Direction.VERTICAL ? 'x' : 'y', guide.coordinate]);
      for (const [axis, value] of guidesFor(request.text, size)) {
        if (there.some(([other, at]) => other === axis && Math.abs(at - value) < 3)) continue;
        doc.guides.add(axis === 'x' ? constants.Direction.VERTICAL : constants.Direction.HORIZONTAL, value);
      }
    } catch (error) {
      console.warn('[TTPQ AI Studio] Không đặt được đường gióng:', error);
    }
    if (request.region) await doc.selection.selectRectangle(pixels(request.region, size), constants.SelectionType.REPLACE, 0);
  }, { commandName: 'TTPQ: Mở chỗ cần sửa' });
  return true;
}

module.exports = { fileName, accept, guidesFor, pixels, prepare };
