// The Chrome window that Google Flow and ChatGPT share: an ordinary window with its own profile, where
// the user signs in by hand, with nothing attached to it. The Connector can only attach after the user
// has allowed that in Chrome itself (chrome://inspect/#remote-debugging), and Chrome then shows that it
// is being controlled. Nothing here hides the automation.
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { npmCli } from './connector-config.mjs';

// Outside the Photoshop connection folder: the profile holds the user's Google session.
const home = process.env.TTPQ_FLOW_HOME || join(homedir(), '.ttpq-flow');
const profile = join(home, 'chrome-profile');
const stateFile = join(home, 'state.json');
const playwrightVersion = '1.66.0';

const exists = path => access(path).then(() => true, () => false);

export async function readState() {
  try {
    return JSON.parse(await readFile(stateFile, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

let saving = Promise.resolve();

// One at a time: Flow and ChatGPT may both be working and keep their notes in the same file.
export function saveState(update) {
  const turn = saving.then(async () => {
    await mkdir(home, { recursive: true, mode: 0o700 });
    await writeFile(stateFile + '.tmp', JSON.stringify({ ...await readState(), ...update }), { mode: 0o600 });
    await rename(stateFile + '.tmp', stateFile);
  });
  saving = turn.catch(() => {});
  return turn;
}

// ---- Chrome and the library that talks to it ----
export async function findChrome() {
  const windows = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(folder => join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  for (const path of process.platform === 'win32' ? windows
    : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]) {
    if (await exists(path)) return path;
  }
  return null;
}

const libraryFolder = join(home, 'lib');
export const hasLibrary = async () => {
  try {
    return JSON.parse(await readFile(join(libraryFolder, 'node_modules', 'playwright-core', 'package.json'), 'utf8')).version === playwrightVersion;
  } catch {
    return false;
  }
};

export async function installLibrary(signal) {
  if (await hasLibrary()) return;
  await mkdir(libraryFolder, { recursive: true, mode: 0o700 });
  await writeFile(join(libraryFolder, 'package.json'), '{"name":"ttpq-flow","private":true}');
  const npm = await npmCli();
  let errors = '';
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', 'playwright-core@' + playwrightVersion],
      { cwd: libraryFolder, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], signal, timeout: 5 * 60_000 });
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-600); });
    child.once('error', reject);
    child.once('close', resolve);
  });
  if (code !== 0 || !await hasLibrary()) throw new Error('Không cài được thành phần điều khiển Chrome. ' + errors.trim().slice(-300));
}

// Where Chrome listens once the user has turned remote debugging on; null when it is off or closed.
async function debugAddress() {
  try {
    const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n').map(line => line.trim());
    if (!/^\d+$/.test(port) || !path?.startsWith('/devtools/browser')) return null;
    await new Promise((resolve, reject) => {
      const socket = createConnection({ host: '127.0.0.1', port: Number(port), timeout: 2000 });
      socket.once('connect', () => { socket.destroy(); resolve(); });
      socket.once('timeout', () => { socket.destroy(); reject(new Error('timeout')); });
      socket.once('error', reject);
    });
    return 'ws://127.0.0.1:' + port + path;
  } catch {
    return null;
  }
}

// Chrome asks the user about every connection, so one is kept for as long as both sides run.
export let connection = null;

export const connected = () => connection?.isConnected() === true;

export async function disconnect() {
  const old = connection;
  connection = null;
  await old?.close().catch(() => {}); // drops the connection; the window stays open
}

// Asked for by two jobs at once, it is still one connection and one question from Chrome.
let connecting = null;

function connect() {
  if (connected()) return connection;
  connecting ??= attach().finally(() => { connecting = null; });
  return connecting;
}

async function attach() {
  const address = await debugAddress();
  if (!address) return null;
  const { chromium } = createRequire(join(libraryFolder, 'package.json'))('playwright-core');
  try {
    connection = await chromium.connectOverCDP(address, { timeout: 180_000 });
  } catch (error) {
    throw new Error('Chrome chưa cho phép Connector kết nối. Bấm cho phép khi Chrome hỏi trong cửa sổ Chrome của TTPQ, rồi thử lại. (' +
      error.message.split('\n')[0].slice(0, 160) + ')');
  }
  return connection;
}

// An ordinary start. When this profile is already open, Chrome just shows the pages in that window.
export async function showChrome(...pages) {
  const chrome = await findChrome();
  if (!chrome) throw new Error('Không tìm thấy Google Chrome. Cài Chrome rồi thử lại.');
  await mkdir(profile, { recursive: true, mode: 0o700 });
  spawn(chrome, ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    // Keep drawing while the window sits behind Photoshop.
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1280,860',
    ...pages], { detached: true, stdio: 'ignore' }).on('error', console.error).unref();
}

// Chrome may be asking the user; the caller can say so, and can be cancelled meanwhile.
async function connectAsking(signal, onAsk) {
  const work = Promise.resolve(connect());
  work.catch(() => {}); // it may fail after the caller has gone
  let asked = false;
  const timer = setTimeout(() => { asked = true; onAsk?.(true); }, 2500);
  let cancel;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal?.addEventListener('abort', cancel, { once: true });
    })]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    if (asked) onAsk?.(false);
  }
}

// setupError makes the error that sends the user back to the setup steps of the service being used.
export async function openChrome(url, setupError, signal, onAsk) {
  try {
    const ready = await connectAsking(signal, onAsk);
    if (ready) return ready;
    await showChrome(url);
    if (await waitFor(debugAddress, 15_000, signal, 500)) return await connectAsking(signal, onAsk);
  } catch (error) {
    signal?.throwIfAborted();
    throw setupError(error.message);
  }
  throw setupError('Cửa sổ Chrome của TTPQ chưa cho phép Connector kết nối. Mở Cài đặt và làm theo các bước thiết lập.');
}

// Image jobs using the window now. One of them must not drop the connection the other still needs.
export const using = new Set();

export const button = (page, name, exact = true) => page.getByRole('button', { name, exact }).first();
export const visible = locator => locator.isVisible().catch(() => false);

export async function waitFor(check, timeoutMs, signal, every = 120) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    signal?.throwIfAborted();
    const value = await check();
    if (value) return value;
    if (Date.now() > end) return null;
    await new Promise(resolve => setTimeout(resolve, every));
  }
}

// Only the user can allow the connection, on Chrome's own settings page. Chrome ignores chrome://
// addresses that another program asks it to open, so this opens a page that explains the steps.
const allowPage = `<!doctype html><html lang="vi"><meta charset="utf-8"><title>★ CỬA SỔ CHROME CỦA TTPQ</title>
<style>body{font:17px/1.6 system-ui,sans-serif;max-width:680px;margin:36px auto;padding:0 24px;color:#1f2430}h1{color:#1a56c4;font-size:26px;margin:0 0 4px}
li{margin:0 0 20px;padding-left:6px}code{background:#eef2fb;padding:5px 9px;border-radius:6px;font-size:16px;user-select:all}
button{font:600 16px system-ui,sans-serif;margin-left:8px;padding:7px 16px;border:0;border-radius:7px;background:#1a56c4;color:#fff;cursor:pointer}
kbd{border:1px solid #b9c0cf;border-bottom-width:2px;border-radius:5px;padding:1px 7px;background:#fff}
.box{display:block;margin-top:8px;padding:12px 16px;border:1px solid #cfd5e2;border-radius:8px}.box b{color:#1a73e8}.note{color:#6a4a00;background:#fff6dd;padding:12px 16px;border-radius:8px}</style>
<h1>★ Cho phép TTPQ kết nối với cửa sổ này</h1><p>Chỉ cần làm một lần. Làm ngay trong cửa sổ Chrome đang hiện trang này.</p>
<ol><li>Bấm <b>Sao chép</b>:<br><code id="a">chrome://inspect/#remote-debugging</code><button id="c">Sao chép</button></li>
<li>Mở tab mới (<kbd>${process.platform === 'darwin' ? '⌘ T' : 'Ctrl T'}</kbd>), dán địa chỉ (<kbd>${process.platform === 'darwin' ? '⌘ V' : 'Ctrl V'}</kbd>) rồi nhấn <kbd>Enter</kbd>.</li>
<li>Đánh dấu vào ô này:<span class="box"><b>☑</b> Allow remote debugging for this browser instance</span></li>
<li>Quay lại panel TTPQ, bấm <b>3 · Kết nối</b>. Khi Chrome hỏi thì bấm <b>Allow</b>.</li></ol>
<p class="note">Chỉ bật ở cửa sổ này, không bật ở Chrome bạn dùng hằng ngày: làm vậy sẽ cho phần mềm khác xin kết nối vào mọi trang bạn đang đăng nhập. Muốn tắt thì bỏ dấu ở chính ô đó.</p>
<script>document.getElementById('c').onclick=async e=>{const t=document.getElementById('a').textContent;let ok=true;try{await navigator.clipboard.writeText(t)}catch{getSelection().selectAllChildren(document.getElementById('a'));ok=document.execCommand('copy')}e.target.textContent=ok?'✓ Đã chép':'Nhấn Ctrl/⌘ C'}</script></html>`;

export async function allowChrome() {
  if (await debugAddress()) return;
  const guide = join(home, 'guide.html');
  await mkdir(home, { recursive: true, mode: 0o700 });
  await writeFile(guide, allowPage);
  await showChrome(pathToFileURL(guide).href);
}

// What both services report about the window itself.
export async function chromeInfo() {
  return {
    chrome: Boolean(await findChrome()), installed: await hasLibrary(),
    allowed: connected() || Boolean(await debugAddress()), connected: connected(),
  };
}
