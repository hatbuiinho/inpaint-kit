const savedSettings = require('./settings-file.js');

module.exports = (() => {
  const storageKey = 'ttpq.style-presets.v1';
  const maxStyleLength = 8000;
  const builtIn = {
    id: 'ttpq-comic-blend-draft',
    name: 'TTPQ Comic Blend · Bản nháp',
    style: 'Painterly comic illustration with natural directional lighting, warm muted midtones, readable silhouettes and restrained linework. Keep textures subtle and preserve the material and form of illustrated objects.',
  };

  function loadCustom() {
    try {
      const saved = JSON.parse(savedSettings.get(storageKey) || '[]');
      return Array.isArray(saved) ? saved.filter(preset =>
        typeof preset?.id === 'string' && preset.id.startsWith('custom-') &&
        typeof preset.name === 'string' && typeof preset.style === 'string') : [];
    } catch {
      return [];
    }
  }

  function list() {
    return [builtIn, ...loadCustom()];
  }

  function save(id, name, style) {
    const presets = loadCustom();
    const preset = presets.find(item => item.id === id);
    if (!name || !style) throw new Error('Nhập tên và chỉ dẫn phong cách.');
    if (name.length > 80) throw new Error('Tên preset tối đa 80 ký tự.');
    if (style.length > maxStyleLength) {
      throw new Error('Chỉ dẫn phong cách tối đa ' + maxStyleLength + ' ký tự.');
    }
    if (preset) {
      Object.assign(preset, { name, style, at: Date.now() });
    } else {
      id = 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
      presets.push({ id, name, style, at: Date.now() });
    }
    savedSettings.set(storageKey, JSON.stringify(presets));
    return id;
  }

  // Takes the presets written in the InDesign panel (indesign/styles.js); of one that both have, the one
  // saved last. True when something changed.
  async function sync() {
    const theirs = (await savedSettings.readShared('style-presets.json'))?.presets;
    if (!Array.isArray(theirs)) return false;
    const presets = loadCustom();
    let changed = false;
    for (const { id, name, style, at } of theirs.filter(Boolean)) {
      if (typeof id !== 'string' || !id.startsWith('custom-') || typeof name !== 'string' || typeof style !== 'string') continue;
      const mine = presets.find(preset => preset.id === id);
      if (mine && (at || 0) <= (mine.at || 0)) continue;
      if (mine) Object.assign(mine, { name, style, at });
      else presets.push({ id, name, style, at });
      changed = true;
    }
    if (changed) savedSettings.set(storageKey, JSON.stringify(presets));
    return changed;
  }

  function compose(prompt, id) {
    const preset = list().find(item => item.id === id);
    if (!preset) return prompt;
    return prompt + '\n\nStyle guidance (apply only where compatible with the requested change): ' + preset.style;
  }

  return { list, save, sync, compose, maxStyleLength };
})();
