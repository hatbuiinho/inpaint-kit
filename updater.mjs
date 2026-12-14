// Plugin + Connector updates from GitHub Releases, run by the Connector (the panel cannot
// start programs). A release carries release.json plus one installer ZIP per platform.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, release as osRelease, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  appDir, installInfo, isVersion, logPath, nodeSatisfies, productVersion, readCodexConfig, releaseRepo, root,
} from './connector-config.mjs';

const releaseJsonUrl = `https://github.com/${releaseRepo}/releases/latest/download/release.json`;
const releasesPage = `https://github.com/${releaseRepo}/releases`;
const statePath = join(root, 'app-update.json');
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

function run(command, args, signal, timeoutMs = 120_000) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output = (output + chunk).slice(-4000); });
    child.stderr.on('data', chunk => { output = (output + chunk).slice(-4000); });
    const kill = () => child.kill();
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) reject(signal.reason);
      else if (code === 0) resolveRun(output);
      else reject(new Error(output.trim().split('\n').slice(-2).join(' ') || 'mã thoát ' + code));
    });
  });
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

async function readPluginState() {
  try {
    return JSON.parse(await readFile(pluginStatePath, 'utf8'));
  } catch {
    return null;
  }
}

async function writePluginState(state) {
  await writeFile(pluginStatePath, JSON.stringify({ ...state, at: Date.now() }, null, 2), { mode: 0o600 });
}

export async function photoshopRunning() {
  if (process.env.TTPQ_PHOTOSHOP_RUNNING) return process.env.TTPQ_PHOTOSHOP_RUNNING === '1'; // tests only
  try {
    if (process.platform === 'win32') {
      return /^"Photoshop\.exe"/im.test(await run('tasklist.exe', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq Photoshop.exe']));
    }
    return (await run('/bin/ps', ['-axco', 'command'])).split('\n').some(line => line.trim().startsWith('Adobe Photoshop'));
  } catch {
    return false;
  }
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
  if (process.env.TTPQ_SKIP_PLUGIN_INSTALL === '1') return { pluginInstalled: false, manualCcx: null }; // tests only
  const upia = await upiaPath();
  let problem = 'Không tìm thấy trình cài plugin của Adobe (Creative Cloud).';
  if (process.platform === 'win32') {
    problem = await installCcxWindows(path, version, upia, signal);
    if (!problem) return { pluginInstalled: true, manualCcx: null };
  } else if (upia) {
    try {
      await run(upia, [process.platform === 'darwin' ? '--install' : '/install', path], signal, 180_000);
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

// Photoshop keeps the running plugin and Adobe's installer does not reliably replace it while
// Photoshop is open, so the plugin is installed once Photoshop has quit.
async function installPluginWhenClosed(version, signal) {
  if (!await exists(ccxCopy)) return { pluginInstalled: false, pluginPending: false, manualCcx: null };
  if (await photoshopRunning()) {
    await writePluginState({ state: 'waiting', version });
    console.log('[TTPQ] Sẽ cài plugin ' + version + ' khi Photoshop được tắt.');
    startPluginWatcher();
    return { pluginInstalled: false, pluginPending: true, manualCcx: null };
  }
  await writePluginState({ state: 'installing', version });
  const result = await installCcx(ccxCopy, version, signal);
  await writePluginState({ state: result.pluginInstalled ? 'installed' : 'failed', version, manualCcx: result.manualCcx, error: result.problem });
  return { ...result, pluginPending: false };
}

let watcher = null;
export function startPluginWatcher() {
  if (watcher) return;
  watcher = setInterval(async () => {
    if (watcher.busy) return;
    watcher.busy = true;
    try {
      const state = await readPluginState();
      if (state?.state !== 'waiting') {
        clearInterval(watcher);
        watcher = null;
        return;
      }
      if (await photoshopRunning()) return;
      console.log('[TTPQ] Photoshop đã tắt, đang cài plugin ' + state.version + '…');
      await writePluginState({ state: 'installing', version: state.version });
      const result = await installCcx(ccxCopy, state.version);
      await writePluginState({ state: result.pluginInstalled ? 'installed' : 'failed', version: state.version, manualCcx: result.manualCcx, error: result.problem });
      console.log('[TTPQ] ' + (result.pluginInstalled ? 'Đã cài plugin ' + state.version + '. Mở lại Photoshop.' : 'Chưa cài được plugin; file .ccx ở ' + result.manualCcx));
    } catch (error) {
      console.error(error);
    } finally {
      if (watcher) watcher.busy = false;
    }
  }, 4000);
  watcher.unref?.();
}

// Panel "Cài lại plugin": install the plugin that matches this Connector.
export async function pluginInstall(signal) {
  const version = await productVersion();
  if (!await installInfo() || !await exists(ccxCopy)) {
    throw new Error('Connector này không có sẵn file plugin. Tải bộ cài mới nhất và chạy lại.');
  }
  return { version, ...await installPluginWhenClosed(version, signal) };
}

export async function pluginState() {
  const state = await readPluginState();
  if (state?.state === 'waiting') startPluginWatcher();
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

export async function appUpdate(directory, signal) {
  const current = await productVersion();
  const latest = await fetchRelease();
  if (current && compareVersions(latest.version, current) <= 0) throw new Error('Đang dùng bản mới nhất (' + current + ').');
  const reason = await blocker(latest);
  if (reason) throw new Error(reason);
  const asset = latest.assets[platformKey];
  if (!/^[\w.-]+\.zip$/.test(asset.name) || !/^[0-9a-f]{64}$/.test(asset.sha256)) throw new Error('release.json có gói không hợp lệ.');

  await writeMarker(directory, 'downloading');
  const url = `https://github.com/${releaseRepo}/releases/download/v${latest.version}/${asset.name}`;
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]), redirect: 'follow' });
  if (!response.ok) throw new Error('Không tải được ' + asset.name + ' (' + response.status + ').');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== asset.sha256) throw new Error('Gói tải về sai mã SHA-256, đã hủy cập nhật.');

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
    const plugin = await installPluginWhenClosed(latest.version, signal);
    console.log('[TTPQ] Đã cập nhật ' + current + ' → ' + latest.version + '.');
    await writeMarker(directory, 'restarting');
    return { ok: true, version: latest.version, previous: current, ...plugin, restart: true };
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
  const plugin = await installPluginWhenClosed(previous, signal);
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
