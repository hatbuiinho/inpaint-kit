// Style presets, shared with the Photoshop panel. That panel writes its list to settings.json; what is
// written here goes to style-presets.json, which it reads. Each side writes only its own file, and of a
// preset that both have the one saved last counts.
const fs = require('fs');
const connector = require('./connector.js');
const { makeFolder } = require('./chapter.js');

const url = path => 'file:' + path;
const maxStyleLength = 8000;
const listKey = 'ttpq.style-presets.v1';
const ownFile = () => connector.defaultRoot() + '/style-presets.json';
// The same as in plugin/presets.js, and the one for who has none of their own.
const builtIn = [
  { id: 'ttpq-novel', name: 'Tiểu thuyết hình ảnh · Có sẵn', style: 'Premium hand-drawn 2D graphic novel, clean line, soft cel shading, painted storybook background.' },
  { id: 'ttpq-comic-blend-draft', name: 'TTPQ Comic Blend · Bản nháp', style: 'Painterly comic illustration with natural directional lighting, warm muted midtones, readable silhouettes and restrained linework. Keep textures subtle and preserve the material and form of illustrated objects.' },
];

function readJson(path) {
  try { return JSON.parse(fs.readFileSync(url(path), 'utf-8')) || {}; } catch { return {}; }
}
const isPreset = one => Boolean(one && typeof one.id === 'string' && one.id.startsWith('custom-') && typeof one.name === 'string' && typeof one.style === 'string');
const usable = list => (Array.isArray(list) ? list.filter(isPreset) : []);
const ownPresets = () => usable(readJson(ownFile()).presets);

function photoshopValues() {
  const { values } = readJson(connector.defaultRoot() + '/settings.json');
  return values && typeof values === 'object' ? values : {};
}

function merge(first, second) {
  const result = first.map(one => ({ ...one }));
  for (const one of second) {
    const at = result.findIndex(({ id }) => id === one.id);
    if (at < 0) result.push({ ...one });
    else if ((one.at || 0) > (result[at].at || 0)) result[at] = { ...one };
  }
  return result;
}

// { list, usual, profiles }: own presets first; usual is the one to use until another is chosen.
function read() {
  const values = photoshopValues();
  let theirs = [];
  try { theirs = usable(JSON.parse(values[listKey] || '[]')); } catch { /* none */ }
  const custom = merge(theirs, ownPresets());
  const list = [...custom, ...builtIn];
  const usual = (custom.find(({ id }) => id === values['ttpq.preset']) || list[0]).id;
  return { list, usual, profiles: values['ttpq.profile-folder-path'] || '' };
}

// Returns the id. Without one, or for a built-in preset, a new preset is made.
async function save(id, name, style) {
  name = name.trim();
  style = style.trim();
  if (!name || !style) throw new Error('Nhập tên và chỉ dẫn phong cách.');
  if (name.length > 80) throw new Error('Tên preset tối đa 80 ký tự.');
  if (style.length > maxStyleLength) throw new Error(`Chỉ dẫn phong cách tối đa ${maxStyleLength} ký tự.`);
  if (!String(id || '').startsWith('custom-')) id = 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const presets = ownPresets().filter(one => one.id !== id);
  presets.push({ id, name, style, at: Date.now() });
  await makeFolder(connector.defaultRoot());
  fs.writeFileSync(url(ownFile()), JSON.stringify({ version: 1, presets }, null, 2), 'utf-8');
  return id;
}

module.exports = { read, save, merge, isOwn: id => String(id || '').startsWith('custom-'), maxStyleLength };
