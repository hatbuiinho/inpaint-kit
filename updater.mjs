// Plugin + Connector updates from GitHub Releases, run by the Connector (the panel cannot
// start programs). Releases carry installer ZIPs and an independent InDesign CCX.
import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, release as osRelease, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  appDir, installInfo, isVersion, logPath, nodeSatisfies, productVersion, readCodexConfig, releaseRepo, root,
} from './connector-config.mjs';
import { findPhotoshop, notify, openPhotoshop, photoshopApp, processAlive, quitPhotoshop, run } from './photoshop.mjs';
import { keepPluginStorage, rescueSettings } from './plugin-storage.mjs';

const releaseJsonUrl = `https://github.com/${releaseRepo}/releases/latest/download/release.json`;
const releasesPage = `https://github.com/${releaseRepo}/releases`;
const statePath = join(root, 'app-update.json');
const indesignStatePath = join(root, 'indesign-install.json');
const backupDir = join(appDir, 'backup');
const ccxCopy = join(appDir, 'plugin.ccx');
const ccxInZip = 'TTPQ AI Studio.ccx';
const platformKey = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : null;

export function compareVersions(a, b) {
  const parse = value => String(value).split('-')[0].split('.').map(Number);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < 3; index++) {
    if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) - (right[index] || 0);
  }
  return 0;
}

async function readState() {
  try {
    return JSON.parse(await readFile(statePath, 'utf8'));
  } catch {
    return {};
  }
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchRelease() {
  const response = await fetch(releaseJsonUrl, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
  if (response.status === 404) throw new Error('Chưa có bản phát hành nào có release.json.');
  if (!response.ok) throw new Error('GitHub trả lỗi ' + response.status + '.');
  const data = await response.json();
  if (!isVersion(data?.version)) throw new Error('release.json không hợp lệ.');
  return data;
}

// Why this install cannot update itself, or '' when it can.
async function blocker(latest) {
  if (!platformKey) return 'Hệ điều hành này chưa có gói cài.';
  if (!await installInfo()) return 'Connector đang chạy từ mã nguồn. Dùng git pull để cập nhật.';
  const asset = latest?.assets?.[platformKey];
  if (latest && !asset) return 'Bản ' + latest.version + ' chưa có gói cho máy này.';
  if (latest?.minNode && !nodeSatisfies('>=' + latest.minNode)) {
    return 'Bản ' + latest.version + ' cần Node ' + latest.minNode + '+. Tải bộ cài mới để cập nhật cả Node.';
  }
  return '';
}

export async function appInfo(force) {
  const current = await productVersion();
  const state = await readState();
  let latest = state.latest ?? null;
  let checkError = null;
  if (force || !state.checkedAt || !(Date.now() - state.checkedAt < 24 * 3600_000)) {
    try {
      latest = await fetchRelease();
      await writeFile(statePath, JSON.stringify({ ...state, latest, checkedAt: Date.now() }, null, 2), { mode: 0o600 });
      state.checkedAt = Date.now();
    } catch (error) {
      checkError = 'Không kiểm tra được bản mới: ' + error.message;
    }
  }
  const newer = Boolean(latest && current && compareVersions(latest.version, current) > 0);
  const previous = await readFile(join(backupDir, 'version.json'), 'utf8').then(text => JSON.parse(text).version).catch(() => null);
  return {
    current,
    latest: latest?.version ?? null,
    newer,
    notes: latest?.notes ?? '',
    releaseUrl: latest?.url ?? releasesPage,
    blocker: newer ? await blocker(latest) : '',
    previous: isVersion(previous) ? previous : null,
    checkedAt: state.checkedAt ?? null,
    checkError,
  };
}

// Extract a ZIP (stored or deflated entries) without relying on tar/unzip being present.
async function unzip(bytes, destination) {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Gói tải về không phải file ZIP hợp lệ.');
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  const base = resolve(destination) + sep;
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP hỏng.');
    const method = bytes.readUInt16LE(offset + 10);
    const compressed = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extra = bytes.readUInt16LE(offset + 30);
    const comment = bytes.readUInt16LE(offset + 32);
    const local = bytes.readUInt32LE(offset + 42);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extra + comment;
    const target = resolve(destination, name);
    if (!target.startsWith(base)) throw new Error('ZIP chứa đường dẫn không hợp lệ.');
    if (name.endsWith('/')) continue;
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const raw = bytes.subarray(start, start + compressed);
    const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw) : null;
    if (!data) throw new Error('ZIP dùng kiểu nén chưa hỗ trợ.');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
}

async function upiaPath() {
  if (process.platform === 'darwin') {
    const path = '/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent';
    return await exists(path) ? path : null;
  }
  const relative = join('Adobe', 'Adobe Desktop Common', 'RemoteComponents', 'UPI', 'UnifiedPluginInstallerAgent', 'UnifiedPluginInstallerAgent.exe');
  for (const base of [process.env.CommonProgramW6432, process.env.CommonProgramFiles, process.env['CommonProgramFiles(x86)']]) {
    if (base && await exists(join(base, relative))) return join(base, relative);
  }
  return null;
}

const pluginStatePath = join(root, 'plugin-install.json');
const pluginName = 'TTPQ AI Studio';
const pluginId = 'com.inpaintkit.chatgpt';

async function readPluginState() {
  try {
    return JSON.parse(await readFile(pluginStatePath, 'utf8'));
  } catch {
    return null;
  }
}

async function writePluginState(state) {
  const temporary = pluginStatePath + '.tmp';
  await writeFile(temporary, JSON.stringify({ ...state, at: Date.now() }, null, 2), { mode: 0o600 });
  await rename(temporary, pluginStatePath);
}

// Versions of this plugin Adobe's installer reports (one per Photoshop version); empty when
// it cannot tell. Lines look like " Enabled    TTPQ AI Studio      0.6.1".
async function listedVersions(upia) {
  try {
    const output = await run(upia, [process.platform === 'darwin' ? '--list' : '/list', 'all'], undefined, 60_000);
    return output.split(/\r?\n/).filter(text => text.includes(pluginName))
      .map(text => text.match(/(\d+\.\d+\.\d+)\s*$/)?.[1]).filter(Boolean);
  } catch {
    return [];
  }
}

// macOS: installing while Photoshop is open can leave the old version registered next to the new
// one, and Photoshop then keeps loading the old one after every restart. Photoshop reads this list
// only when it starts, so the old entries can be dropped at any time. Their folders stay, because
// Adobe's installer keeps its own record of them. Touches this plugin's entries only.
export async function dropOldRegistrations(version) {
  if (process.platform !== 'darwin') return [];
  const uxp = join(homedir(), 'Library', 'Application Support', 'Adobe', 'UXP');
  const lists = join(uxp, 'PluginsInfo', 'v1');
  const ours = entry => entry?.pluginId === pluginId && entry.type === 'uxp';
  const dropped = new Set();
  for (const name of (await readdir(lists).catch(() => [])).filter(file => file.endsWith('.json'))) {
    const path = join(lists, name);
    const list = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(list?.plugins)) continue;
    // Reinstalling the same version can list it twice, so exactly one entry stays.
    const current = list.plugins.findLast(entry => ours(entry) && entry.versionString === version);
    if (!current) continue;
    const keep = list.plugins.filter(entry => !ours(entry) || entry === current);
    if (keep.length === list.plugins.length) continue;
    for (const entry of list.plugins) if (!keep.includes(entry)) dropped.add(entry.versionString);
    const temporary = path + '.ttpq-tmp';
    await writeFile(temporary, JSON.stringify({ ...list, plugins: keep }), { mode: (await stat(path)).mode & 0o777 });
    await rename(temporary, path);
  }
  if (dropped.size) console.log('[TTPQ] Đã gỡ đăng ký plugin thừa ' + [...dropped].join(', ') + ', giữ ' + version + '.');
  return [...dropped];
}

// Never worth failing an install or a status reply over.
async function tidyRegistrations(version) {
  if (system.install) return;
  await dropOldRegistrations(version)
    .catch(error => console.log('[TTPQ] Không gỡ được đăng ký plugin cũ: ' + error.message));
}

// Install the plugin through Adobe's installer and check the version it reports. When that
// fails, leave the .ccx in Downloads so the user can double-click it.
// Windows: Creative Cloud refuses some Photoshop installs ("Compatible app required"), so the
// plugin is unpacked into Photoshop's all-users plugin folder by install-plugin.ps1, which
// needs Administrator rights (Windows shows its permission prompt).
async function installCcxWindows(path, version, upia, signal) {
  const script = join(appDir, 'install-plugin.ps1');
  if (!await exists(script)) return 'Thiếu install-plugin.ps1 trong thư mục Connector.';
  if (upia && (await listedVersions(upia)).length) {
    await run(upia, ['/remove', pluginName], signal, 120_000).catch(() => {});
  }
  const resultFile = join(root, 'plugin-install-result.json');
  await rm(resultFile, { force: true });
  const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
  const args = `-NoProfile -ExecutionPolicy Bypass -File "${script}" -Package "${path}" -UserAppData "${process.env.APPDATA || ''}" -Result "${resultFile}"`;
  const command = `try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ${quote(args)} } catch { exit 3 }`;
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], signal, 600_000);
  } catch (error) {
    if (signal?.aborted) throw error;
    return 'Chưa được cấp quyền quản trị (Administrator) để cài plugin.';
  }
  let result = null;
  try {
    result = JSON.parse((await readFile(resultFile, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {}
  await rm(resultFile, { force: true });
  if (!result) return 'Trình cài plugin không trả kết quả.';
  if (!result.ok) return 'Cài plugin lỗi: ' + result.error;
  if (result.version !== version) return 'Đã cài plugin ' + result.version + ' thay vì ' + version + '.';
  return null;
}

async function installCcx(path, version, signal) {
  if (system.install) return system.install(version);
  const upia = await upiaPath();
  let problem = 'Không tìm thấy trình cài plugin của Adobe (Creative Cloud).';
  if (process.platform === 'win32') {
    const note = error => console.log('[TTPQ] Không giữ được cài đặt của plugin: ' + error.message);
    const putBack = await keepPluginStorage().catch(note);
    try {
      problem = await installCcxWindows(path, version, upia, signal);
    } finally {
      await putBack?.().catch(note);
    }
    if (!problem) return { pluginInstalled: true, manualCcx: null };
  } else if (upia) {
    try {
      await run(upia, [process.platform === 'darwin' ? '--install' : '/install', path], signal, 180_000);
      await tidyRegistrations(version);
      const listed = await listedVersions(upia);
      if (!listed.length || listed.includes(version)) return { pluginInstalled: true, manualCcx: null };
      problem = 'Adobe vẫn báo plugin ' + listed.join(', ') + ' sau khi cài ' + version + '.';
    } catch (error) {
      if (signal?.aborted) throw error;
      problem = 'Trình cài plugin của Adobe báo lỗi: ' + error.message;
    }
  }
  console.log('[TTPQ] ' + problem);
  const downloads = join(homedir(), 'Downloads');
  await mkdir(downloads, { recursive: true });
  const manualCcx = join(downloads, `TTPQ AI Studio ${version}.ccx`);
  await copyFile(path, manualCcx);
  return { pluginInstalled: false, manualCcx, problem };
}

// ---- Installing around a running Photoshop ----
// Photoshop loads the plugin when it starts. plugin-install.json holds where the install stands:
//   waiting     install once Photoshop (pid) quits; early = already installed while it was open,
//               so only check it then; missed = Photoshop was reopened before the install ran
//   restarting  the panel asked to quit Photoshop, install, and open `app` again
//   installing, installed (reopened = Photoshop opened before the install finished), failed

// Replaced by tests.
export const system = { findPhotoshop, notify, openPhotoshop, photoshopApp, processAlive, quitPhotoshop,
  install: null, earlyInstall: process.platform === 'darwin', quitTimeoutMs: 3 * 60_000 };

let watcher = null;
let checking = false;
let installing = false;
let settingsSaved = false;

// Not being able to tell counts as running: installing is then postponed, never lost.
async function currentPhotoshop() {
  try {
    return await system.findPhotoshop();
  } catch (error) {
    console.log('[TTPQ] Không kiểm tra được Photoshop: ' + error.message);
    return { pid: 0, app: null };
  }
}

async function verified(version) {
  if (system.install) return system.installed === version;
  const upia = await upiaPath();
  return Boolean(upia) && (await listedVersions(upia)).includes(version);
}

// macOS: Adobe's installer often accepts the plugin while Photoshop is open; a normal restart is
// then enough. Windows would ask for Administrator rights twice, so it waits.
async function installEarly(version, signal) {
  if (!system.earlyInstall) return false;
  try {
    if (system.install) await system.install(version);
    else {
      const upia = await upiaPath();
      if (!upia) return false;
      await run(upia, ['--install', ccxCopy], signal, 180_000);
      await tidyRegistrations(version);
    }
    return await verified(version);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.log('[TTPQ] Chưa cài được plugin khi Photoshop đang mở: ' + error.message);
    return false;
  }
}

// Never worth failing an install over.
async function saveSettings() {
  if (system.install) return; // tests
  await rescueSettings().catch(error => console.log('[TTPQ] Không lưu được bản sao cài đặt: ' + error.message));
}

// Photoshop is closed: install (or check the early install) and record the outcome.
async function finishInstall(state, signal) {
  const { version } = state;
  installing = true;
  try {
    await writePluginState({ ...state, state: 'installing' });
    await saveSettings(); // Photoshop has just closed: the last values
    const ready = state.early && await verified(version);
    if (ready) await tidyRegistrations(version);
    const result = ready ? { pluginInstalled: true, manualCcx: null } : await installCcx(ccxCopy, version, signal);
    const reopened = !ready && Boolean(await currentPhotoshop());
    await writePluginState({ state: result.pluginInstalled ? 'installed' : 'failed', version,
      manualCcx: result.manualCcx, error: result.problem, ...(reopened ? { reopened } : {}) });
    console.log('[TTPQ] ' + (result.pluginInstalled ? 'Đã cài plugin ' + version + '.' : 'Chưa cài được plugin ' + version + '.'));
    return { ...result, reopened, ready };
  } catch (error) {
    await writePluginState({ state: 'failed', version, error: error.message });
    throw error;
  } finally {
    installing = false;
  }
}

// With `restart`, the Connector restarts right after this and its new process does the waiting.
async function installPluginWhenClosed(version, signal, restart = false) {
  if (process.env.TTPQ_SKIP_PLUGIN_INSTALL === '1') return { pluginInstalled: false, pluginPending: false, manualCcx: null }; // tests only
  if (!system.install && !await exists(ccxCopy)) return { pluginInstalled: false, pluginPending: false, manualCcx: null };
  const photoshop = await currentPhotoshop();
  if (!photoshop) {
    const { reopened, ready, ...result } = await finishInstall({ version }, signal);
    return { ...result, pluginPending: false };
  }
  // Recorded first, so an interrupted early install is still finished later.
  await writePluginState({ state: 'waiting', version, pid: photoshop.pid });
  const early = await installEarly(version, signal);
  await writePluginState({ state: 'waiting', version, pid: photoshop.pid, early });
  console.log('[TTPQ] ' + (early ? 'Đã cài plugin ' + version + ' khi Photoshop đang mở; sẽ kiểm tra lại khi Photoshop tắt.'
    : 'Sẽ cài plugin ' + version + ' khi Photoshop được tắt.'));
  if (!restart) startPluginWatcher();
  return { pluginInstalled: early, pluginPending: !early, manualCcx: null };
}

async function checkPhotoshop() {
  const state = await readPluginState();
  if (state?.state !== 'waiting' && state?.state !== 'restarting') {
    clearInterval(watcher);
    watcher = null;
    return;
  }
  const restarting = state.state === 'restarting';
  if (state.pid && system.processAlive(state.pid)) {
    if (restarting && Date.now() - state.requestedAt > system.quitTimeoutMs) {
      console.log('[TTPQ] Photoshop chưa tắt, dừng việc khởi động lại.');
      await writePluginState({ state: state.installed ? 'installed' : 'waiting', version: state.version, pid: state.pid, early: state.early });
    }
    return;
  }
  const photoshop = await currentPhotoshop();
  if (photoshop) {
    if (!photoshop.pid || photoshop.pid === state.pid) return;
    // The Photoshop we knew has quit, and another one is open already.
    const missed = Boolean(state.pid) && !state.early && !state.installed;
    const early = state.early || (missed && await installEarly(state.version));
    if (missed) console.log('[TTPQ] Photoshop mở lại trước khi kịp cài plugin ' + state.version + '.');
    await writePluginState({ state: state.installed ? 'installed' : 'waiting', version: state.version, pid: photoshop.pid,
      early, missed: missed || state.missed });
    return;
  }
  console.log('[TTPQ] Photoshop đã tắt, đang xử lý plugin ' + state.version + '…');
  try {
    if (state.installed) {
      await tidyRegistrations(state.version);
      await writePluginState({ state: 'installed', version: state.version });
    } else {
      const result = await finishInstall({ version: state.version, early: state.early });
      if (!restarting && !result.ready) {
        system.notify(!result.pluginInstalled ? 'Chưa cài được plugin ' + state.version + '. Mở Photoshop và xem hướng dẫn trong panel.'
          : result.reopened ? 'Plugin ' + state.version + ' cài xong sau khi Photoshop đã mở. Khởi động lại Photoshop một lần nữa.'
            : 'Đã cài plugin ' + state.version + '. Có thể mở lại Photoshop.').catch(() => {});
      }
    }
  } finally {
    // Reopen even when the install failed: we are the ones who closed it.
    if (restarting) {
      await system.openPhotoshop(state.app).catch(error => {
        console.log('[TTPQ] Không mở lại được Photoshop: ' + error.message);
        return system.notify('Đã xử lý xong plugin. Mở lại Photoshop để tiếp tục.').catch(() => {});
      });
    }
  }
}

export function startPluginWatcher() {
  if (watcher) return;
  watcher = setInterval(() => {
    if (checking) return;
    checking = true;
    checkPhotoshop().catch(console.error).finally(() => { checking = false; });
  }, 1000);
  watcher.unref?.();
}

// Panel "Cài lại plugin": install the plugin that matches this Connector.
export async function pluginInstall(signal) {
  const version = await productVersion();
  if (!system.install && (!await installInfo() || !await exists(ccxCopy))) {
    throw new Error('Connector này không có sẵn file plugin. Tải bộ cài mới nhất và chạy lại.');
  }
  return { version, ...await installPluginWhenClosed(version, signal) };
}

// Panel "Khởi động lại Photoshop": quit it, install the plugin if needed, open it again.
// Replies first; the panel closes together with Photoshop.
export async function photoshopRestart() {
  const version = await productVersion();
  if (!system.install && (!await installInfo() || !await exists(ccxCopy))) {
    throw new Error('Connector này không có sẵn file plugin. Tải bộ cài mới nhất và chạy lại.');
  }
  if (installing) throw new Error('Đang cài plugin. Thử lại sau vài giây.');
  const photoshop = await system.findPhotoshop();
  if (!photoshop) throw new Error('Không thấy Photoshop đang chạy.');
  const app = await system.photoshopApp(photoshop);
  const before = await readPluginState();
  const same = before?.version === version;
  await writePluginState({ state: 'restarting', version, pid: photoshop.pid, app, requestedAt: Date.now(),
    early: same && Boolean(before.early), installed: same && (before.state === 'installed' || Boolean(before.installed)) });
  startPluginWatcher();
  setTimeout(() => {
    system.quitPhotoshop(photoshop.pid).catch(async error => {
      console.log('[TTPQ] Không yêu cầu tắt được Photoshop: ' + error.message);
      const state = await readPluginState();
      // Still reopens it if the user quits by hand soon.
      if (state?.state === 'restarting') await writePluginState({ ...state, quitFailed: true });
    }).catch(console.error);
  }, 1500);
  return { version, restarting: true };
}

export async function pluginState() {
  let state = await readPluginState();
  if (!settingsSaved) {
    settingsSaved = true; // once, when the Connector starts
    await saveSettings();
  }
  if (state?.state === 'installing' && !installing) { // the Connector stopped halfway
    state = { state: 'waiting', version: state.version, early: state.early };
    await writePluginState(state);
  }
  // Also repairs machines an older Connector left with two registered versions.
  if (!installing) await tidyRegistrations(await productVersion());
  if (state?.state === 'waiting' || state?.state === 'restarting') startPluginWatcher();
  return state;
}

async function payloadFiles(directory) {
  return (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name);
}

async function backupCurrent() {
  await rm(backupDir, { recursive: true, force: true });
  await mkdir(backupDir, { recursive: true });
  for (const name of await payloadFiles(appDir)) {
    if (name === 'install.json') continue;
    await copyFile(join(appDir, name), join(backupDir, name));
  }
}

async function writeMarker(directory, name) {
  if (directory) await writeFile(join(directory, name), '').catch(() => {});
}

async function downloadAsset(latest, asset, extension, signal) {
  if (!asset || !/^[\w.-]+$/.test(asset.name) || !asset.name.endsWith(extension) || !/^[0-9a-f]{64}$/.test(asset.sha256)) {
    throw new Error('release.json có gói không hợp lệ.');
  }
  const url = `https://github.com/${releaseRepo}/releases/download/v${latest.version}/${asset.name}`;
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]), redirect: 'follow' });
  if (!response.ok) throw new Error('Không tải được ' + asset.name + ' (' + response.status + ').');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== asset.sha256) throw new Error('Gói tải về sai mã SHA-256, đã hủy cập nhật.');
  return bytes;
}

export async function appUpdate(directory, signal, { latest, installPhotoshop = true } = {}) {
  const current = await productVersion();
  latest ??= await fetchRelease();
  if (current && compareVersions(latest.version, current) <= 0) throw new Error('Đang dùng bản mới nhất (' + current + ').');
  const reason = await blocker(latest);
  if (reason) throw new Error(reason);
  await writeMarker(directory, 'downloading');
  const bytes = await downloadAsset(latest, latest.assets[platformKey], '.zip', signal);

  const work = await mkdtemp(join(tmpdir(), 'ttpq-update-'));
  try {
    await writeMarker(directory, 'installing');
    const extracted = join(work, 'x');
    await unzip(bytes, extracted);
    const payload = join(extracted, 'payload');
    const shipped = JSON.parse(await readFile(join(payload, 'version.json'), 'utf8')).version;
    if (shipped !== latest.version) throw new Error('Gói tải về ghi phiên bản ' + shipped + ', không khớp ' + latest.version + '.');
    const ccx = join(extracted, ccxInZip);
    await stat(ccx);

    await backupCurrent();
    for (const name of await payloadFiles(payload)) await copyFile(join(payload, name), join(appDir, name));
    await copyFile(ccx, ccxCopy);
    const plugin = installPhotoshop ? await installPluginWhenClosed(latest.version, signal, true) : {};
    console.log('[TTPQ] Đã cập nhật ' + current + ' → ' + latest.version + '.');
    await writeMarker(directory, 'restarting');
    return { ok: true, version: latest.version, previous: current, ...plugin, restart: true };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

function indesignRelease(latest) {
  const panel = latest?.indesign;
  if (!panel) return null;
  if (!isVersion(panel.version) || !isVersion(panel.minConnector) ||
      compareVersions(latest.version, panel.minConnector) < 0) {
    throw new Error('Bản phát hành InDesign có thông tin phiên bản không hợp lệ.');
  }
  return panel;
}

export async function indesignUpdateInfo(panelVersion, force) {
  if (!isVersion(panelVersion)) throw new Error('Không đọc được phiên bản panel InDesign.');
  const info = await appInfo(force);
  const { latest } = await readState();
  const panel = indesignRelease(latest);
  const installed = await readFile(indesignStatePath, 'utf8').then(JSON.parse).catch(() => null);
  const pending = installed && isVersion(installed.version) && compareVersions(installed.version, panelVersion) > 0;
  const needsConnector = Boolean(panel && (!info.current || compareVersions(info.current, panel.minConnector) < 0));
  return {
    connectorVersion: info.current, latest: panel?.version ?? null,
    newer: Boolean(panel && compareVersions(panel.version, panelVersion) > 0),
    needsConnector, minConnector: panel?.minConnector ?? null,
    blocker: needsConnector ? await blocker(latest) : '',
    checkError: info.checkError,
    pendingVersion: pending && installed.state === 'installed' ? installed.version : null,
    manualCcx: pending && installed.state !== 'installed' && installed.manualCcx && await exists(installed.manualCcx)
      ? installed.manualCcx : null,
  };
}

export async function indesignUpdate(panelVersion, directory, signal) {
  if (!isVersion(panelVersion)) throw new Error('Không đọc được phiên bản panel InDesign.');
  const latest = await fetchRelease();
  const panel = indesignRelease(latest);
  if (!panel) throw new Error('Bản phát hành hiện tại chưa có gói InDesign.');
  const current = await productVersion();
  if (!current || compareVersions(current, panel.minConnector) < 0) {
    const result = await appUpdate(directory, signal, { latest, installPhotoshop: false });
    return { ...result, connectorUpdated: true };
  }
  if (compareVersions(panel.version, panelVersion) <= 0) throw new Error('Không có bản InDesign mới hơn bản đang chạy.');

  await writeMarker(directory, 'downloading');
  const bytes = await downloadAsset(latest, panel.asset, '.ccx', signal);
  const work = await mkdtemp(join(tmpdir(), 'ttpq-indesign-'));
  try {
    // Check the host and plugin ID before handing the package to Adobe.
    await unzip(bytes, work);
    const manifest = JSON.parse(await readFile(join(work, 'manifest.json'), 'utf8'));
    if (manifest.id !== 'com.inpaintkit.layout' || manifest.host?.app !== 'ID' || manifest.version !== panel.version) {
      throw new Error('Gói tải về không khớp panel TTPQ Dàn trang hoặc phiên bản công bố.');
    }
    signal.throwIfAborted();
    const downloads = join(homedir(), 'Downloads');
    await mkdir(downloads, { recursive: true });
    const manualCcx = join(downloads, `TTPQ-Dan-Trang-${panel.version}.ccx`);
    const staging = await mkdtemp(join(downloads, '.ttpq-indesign-'));
    try {
      const file = join(staging, 'panel.ccx');
      await writeFile(file, bytes, { mode: 0o600 });
      await rename(file, manualCcx);
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
    }
    const saveInstall = async state => {
      const temporary = indesignStatePath + '.tmp';
      await writeFile(temporary, JSON.stringify({ state, version: panel.version, manualCcx }), { mode: 0o600 });
      await rename(temporary, indesignStatePath);
    };
    await saveInstall('manual');
    await writeMarker(directory, 'installing');
    const upia = platformKey && await upiaPath();
    if (!upia) return { version: panel.version, manualCcx, problem: 'Không tìm thấy trình cài plugin Adobe.' };
    try {
      signal.throwIfAborted();
      await run(upia, [platformKey === 'macos' ? '--install' : '/install', manualCcx], signal, 180_000);
    } catch (error) {
      if (signal.aborted) throw error;
      return { version: panel.version, manualCcx, problem: 'Adobe chưa cài được gói. Bạn có thể mở bộ cài để thử lại.' };
    }
    await saveInstall('installed');
    return { version: panel.version, pendingRestart: true };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

export async function appRollback(directory, signal) {
  const previous = await readFile(join(backupDir, 'version.json'), 'utf8').then(text => JSON.parse(text).version).catch(() => null);
  if (!isVersion(previous)) throw new Error('Chưa có bản trước để quay lại.');
  const current = await productVersion();
  await writeMarker(directory, 'installing');
  const staged = await mkdtemp(join(tmpdir(), 'ttpq-rollback-'));
  try {
    // Swap: keep the current files so the rollback can itself be undone.
    for (const name of await payloadFiles(appDir)) {
      if (name !== 'install.json') await copyFile(join(appDir, name), join(staged, name));
    }
    for (const name of await payloadFiles(backupDir)) await copyFile(join(backupDir, name), join(appDir, name));
    await rm(backupDir, { recursive: true, force: true });
    await rename(staged, backupDir).catch(async () => {
      await mkdir(backupDir, { recursive: true });
      for (const name of await payloadFiles(staged)) await copyFile(join(staged, name), join(backupDir, name));
    });
  } finally {
    await rm(staged, { recursive: true, force: true }).catch(() => {});
  }
  const plugin = await installPluginWhenClosed(previous, signal, true);
  console.log('[TTPQ] Quay lại ' + current + ' → ' + previous + '.');
  await writeMarker(directory, 'restarting');
  return { ok: true, version: previous, previous: current, ...plugin, restart: true };
}

// Support info without account details: versions, platform and the end of the log.
export async function diagnostics() {
  const lines = (await readFile(logPath, 'utf8').catch(() => '')).split(/\r?\n/).filter(Boolean).slice(-60)
    .map(line => line.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>').replace(/(token|key|code)=\S+/gi, '$1=<ẩn>')
      .replace(/https:\/\/auth\.openai\.com\/\S+/g, '<link đăng nhập>'));
  return {
    connector: await productVersion(),
    codex: process.env.TTPQ_CODEX_VERSION || (await readCodexConfig()).version,
    node: process.versions.node,
    os: process.platform + ' ' + osRelease() + ' ' + process.arch,
    installed: Boolean(await installInfo()),
    plugin: await readPluginState(),
    log: lines.join('\n'),
  };
}
