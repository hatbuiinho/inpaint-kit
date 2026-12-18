// The panel's settings as Photoshop stores them on disk: one LevelDB folder per Photoshop version.
// Plugins before 0.12.4 kept no copy of their own, so the Connector reads that store (never writes
// into it) and makes the first settings.json. Nothing is asked of the user.
import { cp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appDir, root } from './connector-config.mjs';

const pluginId = 'com.inpaintkit.chatgpt';
const settingsPath = join(root, 'settings.json'); // read and written by plugin/settings-file.js
const storageRoot = process.platform === 'win32'
  ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Adobe', 'UXP', 'PluginsStorage', 'PHSP')
  : join(homedir(), 'Library', 'Application Support', 'Adobe', 'UXP', 'PluginsStorage', 'PHSP');
const profileToken = 'ttpq.profile-folder.v1';
const notSettings = new Set([profileToken, 'ttpq.connection-folder.v1', 'ttpq.settings-file.v1']);

// ---- LevelDB, reading only ----
function varint(data, at) {
  let value = 0;
  for (let shift = 1; ; shift *= 128) {
    if (at >= data.length) throw new Error('truncated');
    const byte = data[at++];
    value += (byte & 127) * shift;
    if (byte < 128) return [value, at];
  }
}

export function unsnappy(data) {
  let [size, at] = varint(data, 0);
  if (size > 64 * 1024 * 1024) throw new Error('too large');
  const out = Buffer.alloc(size);
  let to = 0;
  while (at < data.length) {
    const tag = data[at++];
    const kind = tag & 3;
    if (!kind) {
      let length = tag >> 2;
      if (length >= 60) {
        const bytes = length - 59;
        length = data.readUIntLE(at, bytes);
        at += bytes;
      }
      length += 1;
      data.copy(out, to, at, at + length);
      at += length;
      to += length;
      continue;
    }
    const length = kind === 1 ? ((tag >> 2) & 7) + 4 : (tag >> 2) + 1;
    const offset = kind === 1 ? ((tag >> 5) << 8) | data[at] : kind === 2 ? data.readUInt16LE(at) : data.readUInt32LE(at);
    at += kind === 1 ? 1 : kind === 2 ? 2 : 4;
    if (!offset || offset > to || to + length > size) throw new Error('damaged');
    for (let index = 0; index < length; index++, to++) out[to] = out[to - offset]; // may overlap
  }
  if (to !== size) throw new Error('damaged');
  return out;
}

function block(file, offset, size) {
  if (offset + size + 1 > file.length) throw new Error('truncated');
  const data = file.subarray(offset, offset + size);
  const kind = file[offset + size];
  if (kind > 1) throw new Error('unknown compression');
  return kind ? unsnappy(data) : data;
}

function* blockEntries(data) {
  const end = data.length - 4 - 4 * data.readUInt32LE(data.length - 4);
  let key = Buffer.alloc(0);
  for (let at = 0; at < end;) {
    let shared, own, size;
    [shared, at] = varint(data, at);
    [own, at] = varint(data, at);
    [size, at] = varint(data, at);
    key = Buffer.concat([key.subarray(0, shared), data.subarray(at, at + own)]);
    at += own;
    yield [key, data.subarray(at, at + size)];
    at += size;
  }
}

function* tableEntries(file) {
  let at = file.length - 48;
  if (at < 0) return;
  [, at] = varint(file, at);
  [, at] = varint(file, at);
  let offset, size;
  [offset, at] = varint(file, at);
  [size] = varint(file, at);
  for (const [, handle] of blockEntries(block(file, offset, size))) {
    const [from, next] = varint(handle, 0);
    for (const [key, value] of blockEntries(block(file, from, varint(handle, next)[0]))) {
      const tag = key.readBigUInt64LE(key.length - 8);
      yield { key: key.subarray(0, -8).toString(), value: tag & 255n ? value.toString() : null, order: tag >> 8n };
    }
  }
}

function* logEntries(file) {
  let parts = [];
  for (let at = 0; at + 7 <= file.length;) {
    const left = 32768 - at % 32768;
    if (left < 7) { at += left; continue; }
    const size = file.readUInt16LE(at + 4);
    const kind = file[at + 6];
    if (!kind || at + 7 + size > file.length) return; // not written to the end
    if (kind <= 2) parts = [];
    parts.push(file.subarray(at + 7, at + 7 + size));
    at += 7 + size;
    if (kind !== 1 && kind !== 4) continue;
    const batch = Buffer.concat(parts);
    let order = batch.readBigUInt64LE(0);
    for (let next = 12; next < batch.length; order++) {
      const put = batch[next++];
      let size;
      [size, next] = varint(batch, next);
      const key = batch.subarray(next, next += size).toString();
      let value = null;
      if (put) {
        [size, next] = varint(batch, next);
        value = batch.subarray(next, next += size).toString();
      }
      yield { key, value, order };
    }
  }
}

// Latest value of every key. A file that cannot be read is left out, not fatal.
export async function readStore(folder) {
  const latest = new Map();
  for (const name of await readdir(folder).catch(() => [])) {
    const entries = /\.(ldb|sst)$/.test(name) ? tableEntries : /\.log$/.test(name) ? logEntries : null;
    if (!entries) continue;
    try {
      for (const item of entries(await readFile(join(folder, name)))) {
        if (!(latest.get(item.key)?.order > item.order)) latest.set(item.key, item);
      }
    } catch (error) {
      console.log('[TTPQ] Bỏ qua ' + name + ' trong kho cài đặt: ' + error.message);
    }
  }
  return new Map([...latest.values()].filter(item => item.value !== null).map(item => [item.key.replace(/^\//, ''), item.value]));
}

async function inUse(folder) {
  return (await readdir(join(folder, 'LocalStorage')).catch(() => [])).some(name => /\.(ldb|log|sst)$/.test(name));
}

async function stores(storage) {
  const found = [];
  for (const version of await readdir(storage).catch(() => [])) {
    const folder = join(storage, version, 'External', pluginId);
    if (!await inUse(folder)) continue;
    const local = join(folder, 'LocalStorage');
    const times = await Promise.all((await readdir(local)).map(name => stat(join(local, name)).then(info => info.mtimeMs, () => 0)));
    found.push({ version, folder, time: Math.max(...times) });
  }
  return found.sort((a, b) => b.time - a.time);
}

async function storedSettings(storage) {
  const values = {};
  for (const [index, { folder }] of (await stores(storage)).entries()) {
    const local = await readStore(join(folder, 'LocalStorage'));
    const mine = {};
    for (const [key, value] of local) if (key.startsWith('ttpq.') && !notSettings.has(key)) mine[key] = value;
    // The token only works in that installation; the folder it stands for works everywhere.
    if (local.get(profileToken) && !mine['ttpq.profile-folder-path']) {
      try {
        const path = JSON.parse((await readStore(join(folder, 'SettingsStorage'))).get(local.get(profileToken))).path;
        if (typeof path === 'string' && path) mine['ttpq.profile-folder-path'] = path;
      } catch { /* the folder is chosen again */ }
    }
    if (index) delete mine['ttpq.history.v1']; // cleared in the newest Photoshop stays cleared
    for (const [key, value] of Object.entries(mine)) values[key] ??= value;
  }
  return values;
}

// Makes settings.json, and refreshes it until the panel has written it itself.
export async function rescueSettings({ storage = storageRoot, target = settingsPath } = {}) {
  let before = null;
  try {
    before = JSON.parse(await readFile(target, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  if (before && before.source !== 'connector') return false;
  const found = await storedSettings(storage);
  if (!Object.keys(found).length) return false;
  const values = { ...before?.values, ...found };
  await writeFile(target + '.tmp', JSON.stringify({ version: 1, source: 'connector', values }, null, 2), { mode: 0o600 });
  await rename(target + '.tmp', target);
  console.log('[TTPQ] Đã lưu bản sao ' + Object.keys(values).length + ' cài đặt của panel.');
  return true;
}

// Removing the plugin can also empty its store. Photoshop is closed here, so the store is copied
// first and put back if it is gone afterwards. The copy stays.
export async function keepPluginStorage({ storage = storageRoot, copies = join(appDir, 'plugin-storage') } = {}) {
  const kept = [];
  for (const { version, folder } of await stores(storage)) {
    const copy = join(copies, version);
    await rm(copy, { recursive: true, force: true });
    await cp(folder, copy, { recursive: true });
    kept.push({ folder, copy });
  }
  return async () => {
    for (const { folder, copy } of kept) {
      if (await inUse(folder)) continue;
      await rm(folder, { recursive: true, force: true });
      await cp(copy, folder, { recursive: true });
      console.log('[TTPQ] Đã đặt lại cài đặt của plugin sau khi cài.');
    }
  };
}
