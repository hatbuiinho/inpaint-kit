// Settings live in localStorage, which Photoshop may empty: when the plugin is removed and installed
// again, and for every new major version of Photoshop. A copy is kept in the Connector's folder
// (~/TTPQ AI Studio Connection/settings.json) and put back when localStorage is found empty.
const { localFileSystem } = require('uxp').storage;

const fileName = 'settings.json';
const markKey = 'ttpq.settings-file.v1'; // present = this localStorage was already compared with the copy
const known = new Map(); // every key read or written since the panel opened; null = removed
// Access tokens belong to one installation and are useless in another.
const skipped = new Set(['ttpq.connection-folder.v1', 'ttpq.profile-folder.v1']);
let timer = null;
let writing = Promise.resolve();

function get(key) {
  const value = localStorage.getItem(key);
  // Missing is not the same as removed: a copy that could not be read yet must not be emptied.
  if (value !== null) known.set(key, value);
  return value;
}

function set(key, value) {
  localStorage.setItem(key, value);
  known.set(key, String(value));
  save();
}

function remove(key) {
  localStorage.removeItem(key);
  known.set(key, null);
  save();
}

async function connectorFolder() {
  const home = require('os').homedir();
  if (!home) return null;
  const path = home.replace(/\\/g, '/').replace(/\/$/, '') + '/TTPQ AI Studio Connection';
  const entry = await localFileSystem.getEntryWithUrl('file:' + (path.startsWith('/') ? '' : '/') + path);
  return entry?.isFolder ? entry : null;
}

// Another file of the Connector's folder, or null.
async function readShared(name) {
  try {
    const file = (await (await connectorFolder())?.getEntries())?.find(entry => entry.isFile && entry.name === name);
    return file ? JSON.parse(await file.read()) : null;
  } catch {
    return null;
  }
}

// Null when there is no file; throws when the folder cannot be read.
async function readValues(folder) {
  const file = (await folder.getEntries()).find(entry => entry.isFile && entry.name === fileName);
  if (!file) return null;
  try {
    const values = JSON.parse(await file.read())?.values;
    return values && typeof values === 'object' ? values : null;
  } catch {
    return null; // damaged: the next save replaces it
  }
}

async function write() {
  const folder = await connectorFolder();
  if (!folder) return;
  const values = await readValues(folder) ?? {};
  for (const [key, value] of known) {
    if (skipped.has(key)) continue;
    if (value === null) delete values[key];
    else values[key] = value;
  }
  // Written beside the old copy first, so a crash never leaves half a file.
  const part = await folder.createFile(fileName + '.part', { overwrite: true });
  await part.write(JSON.stringify({ version: 1, values }, null, 2));
  await part.moveTo(folder, { newName: fileName, overwrite: true });
}

// Never in the way: without the folder the settings still work from localStorage.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    writing = writing.then(write).catch(error => console.warn('[TTPQ AI Studio] Không lưu được bản sao cài đặt:', error));
  }, 800);
}

// True when localStorage was empty and settings were put back. Never replaces a value that is there.
async function restore() {
  if (localStorage.getItem(markKey)) return false;
  // No folder yet (the Connector never ran): tried again next time.
  const folder = await connectorFolder();
  if (!folder) return false;
  const values = await readValues(folder);
  let restored = false;
  for (const [key, value] of Object.entries(values ?? {})) {
    if (!key.startsWith('ttpq.') || skipped.has(key) || typeof value !== 'string' || localStorage.getItem(key) !== null) continue;
    localStorage.setItem(key, value);
    restored = true;
  }
  localStorage.setItem(markKey, '1');
  return restored;
}

module.exports = { get, set, remove, save, restore, readShared };
