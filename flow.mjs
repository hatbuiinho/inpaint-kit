// Nano Banana through the Google Flow website, in a visible Chrome window with its own profile where
// the user signs in by hand, with nothing attached to it. The Connector can only attach after the user
// has allowed that in Chrome itself (chrome://inspect/#remote-debugging), and Chrome then shows that it
// is being controlled. Nothing here hides the automation or answers Google's checks: when Flow
// asks for a sign-in, a consent or a verification, the job stops and the window comes to the front.
// Pictures are delivered exactly as Flow returns them, visible watermark included.
//
// How Flow's page is driven (control names, upload and tile handling) is adapted from flow-mcp,
// https://github.com/GTAI-1/flow-mcp:
//
// ISC License. Copyright (c) 2026 GTAI-1
// Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee
// is hereby granted, provided that the above copyright notice and this permission notice appear in all
// copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
// SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR
// BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER
// RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
// TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
import { spawn } from 'node:child_process';
import { access, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { npmCli } from './connector-config.mjs';

// Outside the Photoshop connection folder: the profile holds the user's Google session.
const home = process.env.TTPQ_FLOW_HOME || join(homedir(), '.ttpq-flow');
const profile = join(home, 'chrome-profile');
const stateFile = join(home, 'state.json');
const site = process.env.TTPQ_FLOW_URL || 'https://flow.google.com';
const playwrightVersion = '1.66.0';
const ratios = [[1, 1], [5, 4], [4, 5], [4, 3], [3, 4], [3, 2], [2, 3], [16, 9], [9, 16], [21, 9], [4, 1], [1, 4], [8, 1], [1, 8]];
const model = /nano banana 3(?![\w.]| lite)/i;

const exists = path => access(path).then(() => true, () => false);

async function readState() {
  try {
    return JSON.parse(await readFile(stateFile, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

async function saveState(update) {
  await mkdir(home, { recursive: true, mode: 0o700 });
  await writeFile(stateFile + '.tmp', JSON.stringify({ ...await readState(), ...update }), { mode: 0o600 });
  await rename(stateFile + '.tmp', stateFile);
}

// ---- Chrome and the library that talks to it ----
async function findChrome() {
  const windows = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(folder => join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  for (const path of process.platform === 'win32' ? windows
    : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')]) {
    if (await exists(path)) return path;
  }
  return null;
}

const libraryFolder = join(home, 'lib');
const hasLibrary = async () => {
  try {
    return JSON.parse(await readFile(join(libraryFolder, 'node_modules', 'playwright-core', 'package.json'), 'utf8')).version === playwrightVersion;
  } catch {
    return false;
  }
};

async function installLibrary(signal) {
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
  if (code !== 0 || !await hasLibrary()) throw new Error('Không cài được thành phần cho Flow. ' + errors.trim().slice(-300));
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
let connection = null;

const connected = () => connection?.isConnected() === true;

export async function disconnect() {
  const old = connection;
  connection = null;
  await old?.close().catch(() => {}); // drops the connection; the window stays open
}

async function connect() {
  if (connected()) return connection;
  const address = await debugAddress();
  if (!address) return null;
  const { chromium } = createRequire(join(libraryFolder, 'package.json'))('playwright-core');
  try {
    connection = await chromium.connectOverCDP(address, { timeout: 60_000 });
  } catch (error) {
    throw flowError('Chrome chưa cho phép Connector kết nối. Bấm cho phép khi Chrome hỏi trong cửa sổ Flow, rồi thử lại. (' +
      error.message.split('\n')[0].slice(0, 160) + ')', true);
  }
  return connection;
}

// An ordinary start. When this profile is already open, Chrome just shows the pages in that window.
async function showChrome(...pages) {
  const chrome = await findChrome();
  if (!chrome) throw new Error('Không tìm thấy Google Chrome. Cài Chrome rồi thử lại.');
  await mkdir(profile, { recursive: true, mode: 0o700 });
  spawn(chrome, ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    // Keep drawing while the window sits behind Photoshop.
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1280,860',
    ...pages], { detached: true, stdio: 'ignore' }).on('error', console.error).unref();
}

async function openChrome(signal) {
  const ready = await connect();
  if (ready) return ready;
  await showChrome(site + '/?hl=en');
  if (await waitFor(debugAddress, 15_000, signal, 500)) return connect();
  throw flowError('Cửa sổ Flow chưa cho phép Connector kết nối. Mở Cài đặt → Google Flow và làm theo các bước.', true);
}

const onFlow = page => page.url().startsWith(site);

async function flowPage(browser) {
  const [context] = browser.contexts();
  const pages = context.pages();
  return pages.find(onFlow) ?? context.newPage();
}

const button = (page, name, exact = true) => page.getByRole('button', { name, exact }).first();
const visible = locator => locator.isVisible().catch(() => false);

async function waitFor(check, timeoutMs, signal, every = 120) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    signal?.throwIfAborted();
    const value = await check();
    if (value) return value;
    if (Date.now() > end) return null;
    await new Promise(resolve => setTimeout(resolve, every));
  }
}

const newProject = page => page.getByRole('button', { name: /new project/i }).first();

// The home page has several layouts, and "New project" can be missing until it is scrolled to,
// so the account button counts as well. Signed out, Flow goes to /about.
async function signedIn(page) {
  if (!onFlow(page) || new URL(page.url()).pathname.startsWith('/about')) return false;
  for (const item of [page.getByRole('button', { name: /^(Google Account:|Account details)/i }).first(), newProject(page), button(page, 'Settings trigger')]) {
    if (await visible(item)) return true;
  }
  return false;
}

// For connector.log when the page is not what was expected. Leaves account names out.
async function describe(page) {
  const names = await page.getByRole('button').evaluateAll(nodes => nodes.map(node =>
    (node.getAttribute('aria-label') || node.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40))).catch(() => []);
  console.log('[TTPQ] Trang Flow: ' + new URL(page.url()).pathname.replace(/[0-9a-f-]{36}/, '…') + ' · nút: ' +
    names.filter(name => name && !/@|^Google Account/i.test(name)).slice(0, 30).join(' | '));
}

// ---- Account ----
// Never opens a window and never makes Chrome ask anything.
export async function flowInfo() {
  const state = await readState();
  const info = {
    chrome: Boolean(await findChrome()), installed: await hasLibrary(),
    allowed: connected() || Boolean(await debugAddress()), connected: connected(), signedIn: state.signedIn === true,
  };
  if (info.connected) {
    const page = connection.contexts()[0]?.pages().find(onFlow);
    if (page) info.signedIn = await waitFor(() => signedIn(page), 3000) === true;
    if (info.signedIn !== state.signedIn) await saveState({ signedIn: info.signedIn });
  }
  return info;
}

// Opens the window for the user to sign in, with nothing attached to it.
export async function flowLogin(signal) {
  if (!await findChrome()) throw new Error('Không tìm thấy Google Chrome. Cài Chrome rồi thử lại.');
  await installLibrary(signal);
  await disconnect();
  await showChrome(site + '/?hl=en');
  return flowInfo();
}

// Only the user can allow the connection, on Chrome's own settings page. Chrome ignores chrome://
// addresses that another program asks it to open, so this opens a page that explains the steps.
const allowPage = `<!doctype html><html lang="vi"><meta charset="utf-8"><title>★ CỬA SỔ FLOW CỦA TTPQ</title>
<style>body{font:17px/1.6 system-ui,sans-serif;max-width:680px;margin:36px auto;padding:0 24px;color:#1f2430}h1{color:#1a56c4;font-size:26px;margin:0 0 4px}
li{margin:0 0 20px;padding-left:6px}code{background:#eef2fb;padding:5px 9px;border-radius:6px;font-size:16px;user-select:all}
button{font:600 16px system-ui,sans-serif;margin-left:8px;padding:7px 16px;border:0;border-radius:7px;background:#1a56c4;color:#fff;cursor:pointer}
kbd{border:1px solid #b9c0cf;border-bottom-width:2px;border-radius:5px;padding:1px 7px;background:#fff}
.box{display:block;margin-top:8px;padding:12px 16px;border:1px solid #cfd5e2;border-radius:8px}.box b{color:#1a73e8}.note{color:#6a4a00;background:#fff6dd;padding:12px 16px;border-radius:8px}</style>
<h1>★ Cho phép TTPQ kết nối với cửa sổ này</h1><p>Chỉ cần làm một lần. Làm ngay trong cửa sổ Chrome đang hiện trang này.</p>
<ol><li>Bấm <b>Sao chép</b>:<br><code id="a">chrome://inspect/#remote-debugging</code><button id="c">Sao chép</button></li>
<li>Mở tab mới (<kbd>${process.platform === 'darwin' ? '⌘ T' : 'Ctrl T'}</kbd>), dán địa chỉ (<kbd>${process.platform === 'darwin' ? '⌘ V' : 'Ctrl V'}</kbd>) rồi nhấn <kbd>Enter</kbd>.</li>
<li>Đánh dấu vào ô này:<span class="box"><b>☑</b> Allow remote debugging for this browser instance</span></li>
<li>Quay lại Photoshop, bấm <b>3 · Kết nối</b>. Khi Chrome hỏi thì bấm <b>Allow</b>.</li></ol>
<p class="note">Chỉ bật ở cửa sổ này, không bật ở Chrome bạn dùng hằng ngày: làm vậy sẽ cho phần mềm khác xin kết nối vào mọi trang bạn đang đăng nhập. Muốn tắt thì bỏ dấu ở chính ô đó.</p>
<script>document.getElementById('c').onclick=async e=>{const t=document.getElementById('a').textContent;let ok=true;try{await navigator.clipboard.writeText(t)}catch{getSelection().selectAllChildren(document.getElementById('a'));ok=document.execCommand('copy')}e.target.textContent=ok?'✓ Đã chép':'Nhấn Ctrl/⌘ C'}</script></html>`;

export async function flowAllow() {
  if (!await debugAddress()) {
    const guide = join(home, 'guide.html');
    await mkdir(home, { recursive: true, mode: 0o700 });
    await writeFile(guide, allowPage);
    await showChrome(pathToFileURL(guide).href);
  }
  return flowInfo();
}

// After both: attach, which makes Chrome ask the user, and look whether Flow is signed in.
export async function flowConnect(signal) {
  await installLibrary(signal);
  const browser = await openChrome(signal);
  const page = await flowPage(browser);
  // Always loaded afresh: the page the sign-in ends on has another layout and may be in another language.
  await page.goto(site + '/?hl=en', { waitUntil: 'domcontentloaded' });
  const ready = await waitFor(() => signedIn(page), 25_000, signal, 300) === true;
  await saveState({ signedIn: ready });
  if (!ready) {
    await describe(page);
    await disconnect();
  } else {
    page.setDefaultTimeout(15_000);
    await openProject(page, signal); // so a problem shows now and not on the first picture
  }
  return { ...await flowInfo(), signedIn: ready };
}

// ---- One image ----
function nearestRatio([width, height]) {
  const distance = ([w, h]) => Math.abs(Math.log(width / height) - Math.log(w / h));
  return ratios.reduce((best, ratio) => distance(ratio) < distance(best) ? ratio : best).join(':');
}

function flowError(message, needsFlowLogin = false) {
  return Object.assign(new Error(message), { needsFlowLogin });
}

// Anything only the user may answer: stop, and show them the window.
async function checkBlocked(page) {
  if (await page.locator('iframe[title*="challenge"]').locator('visible=true').count().catch(() => 0)) {
    await page.bringToFront();
    throw flowError('Google yêu cầu xác minh trong cửa sổ Flow. Tự hoàn tất xác minh rồi chạy lại.');
  }
  if (await visible(page.getByRole('dialog', { name: /rights to use/i }))) {
    await page.bringToFront();
    throw flowError('Flow cần bạn xác nhận quyền dùng ảnh tải lên. Đọc và trả lời trong cửa sổ Flow rồi chạy lại.');
  }
}

// Nothing left over from an earlier run or from the user: the page can be used as it is.
async function isClean(page) {
  return !(await page.locator('flow-project-page flow-prompt-box .ProseMirror').first().innerText()).trim() &&
    await ingredients(page).count() === 0 && !await visible(page.getByRole('dialog')) && !await settingsOpen(page) &&
    !await visible(page.getByRole('listbox', { name: 'Asset list' }));
}

const ingredients = page => page.getByRole('button', { name: /^ingredient/i });

async function openProject(page, signal) {
  const ready = () => visible(button(page, 'Settings trigger'));
  let { project, adopt } = await readState();
  // After "press New project yourself": use the project the user opened.
  if (adopt) {
    const opened = connection.contexts()[0].pages().filter(onFlow).map(item => item.url().match(/\/project\/([0-9a-f-]{36})/)?.[1]).find(Boolean);
    if (opened) {
      project = opened;
      await saveState({ project, adopt: false });
    }
  }
  if (/^[0-9a-f-]{36}$/.test(project ?? '')) {
    if (page.url().includes('/project/' + project) && await ready() && await isClean(page).catch(() => false)) return;
    // Loading the page again also clears whatever an interrupted run left in the prompt box.
    await page.goto(site + '/project/' + project + '?hl=en', { waitUntil: 'domcontentloaded' });
    if (await waitFor(ready, 20_000, signal) && page.url().includes(project)) return;
  }
  await page.goto(site + '/?hl=en', { waitUntil: 'domcontentloaded' });
  if (!await waitFor(() => signedIn(page), 25_000, signal, 300)) {
    await checkBlocked(page);
    await describe(page);
    await saveState({ signedIn: false });
    await page.bringToFront();
    await disconnect(); // the user signs in with nothing attached
    throw flowError('Chưa đăng nhập Google Flow. Đăng nhập trong cửa sổ Chrome của Flow rồi chạy lại.', true);
  }
  let found = await waitFor(() => visible(newProject(page)), 4000, signal);
  for (let step = 0; step < 8 && !found; step++) {
    const size = await page.evaluate(() => [innerWidth, innerHeight]);
    await page.mouse.move(size[0] / 2, size[1] / 2);
    await page.mouse.wheel(0, size[1] * 0.8);
    found = await waitFor(() => visible(newProject(page)), 1200, signal);
  }
  if (!found) {
    await checkBlocked(page);
    await describe(page);
    await saveState({ adopt: true });
    await page.bringToFront();
    throw flowError('Đã đăng nhập Flow nhưng không thấy nút New project. Tự mở một dự án mới trong cửa sổ Flow, để trang dự án mở rồi thử lại.');
  }
  await newProject(page).click();
  await page.waitForURL(/\/project\/[0-9a-f-]{36}/, { timeout: 30_000 });
  if (!await waitFor(ready, 30_000, signal)) throw flowError('Flow không mở được dự án mới.');
  await saveState({ project: page.url().match(/\/project\/([0-9a-f-]{36})/)[1] });
  const name = page.getByRole('textbox', { name: 'Editable text' }).first();
  await name.fill('TTPQ AI Studio').then(() => name.press('Enter')).catch(() => {});
}

const settingsOpen = page => visible(page.getByRole('radio', { name: 'Image', exact: true }));

async function toggleSettings(page, open) {
  for (let attempt = 0; attempt < 3 && await settingsOpen(page) !== open; attempt++) {
    if (open) await button(page, 'Settings trigger').click();
    else await page.keyboard.press('Escape');
    await waitFor(async () => await settingsOpen(page) === open, 1500);
  }
  if (await settingsOpen(page) !== open) throw flowError('Không mở được phần cài đặt tạo ảnh của Flow. Có thể Flow vừa đổi giao diện.');
}

const option = (page, name) => page.getByRole('radio', { name, exact: true }).first();

async function pick(page, name) {
  const radio = option(page, name);
  if (!await waitFor(() => visible(radio), 1500)) throw flowError('Flow không còn lựa chọn “' + name + '”. Có thể Flow vừa đổi giao diện.');
  if (await radio.isChecked()) return;
  await radio.click();
  await waitFor(() => radio.isChecked().catch(() => false), 1500);
}

async function setUp(page, { ratio, size, thinking, count }) {
  await toggleSettings(page, true);
  await pick(page, 'Image');
  const family = button(page, 'Select model family');
  if (!model.test(await family.innerText())) {
    await family.click();
    const items = page.getByRole('menuitem');
    await items.first().waitFor({ state: 'visible' });
    const index = (await items.allInnerTexts()).findIndex(text => model.test(text.replace(/\s+/g, ' ')));
    if (index < 0) throw flowError('Tài khoản này không có Nano Banana 3 trong Flow.');
    await items.nth(index).click();
    await page.waitForTimeout(500);
    await toggleSettings(page, true);
  }
  const aspect = page.getByRole('button', { name: /^Aspect ratio:/ }).first();
  if (!(await aspect.getAttribute('aria-label') ?? '').endsWith(' ' + ratio)) {
    await aspect.click();
    await page.getByRole('menuitemradio', { name: new RegExp('^' + ratio + '(\\s|$)') }).first().click();
    await page.waitForTimeout(400);
    await toggleSettings(page, true);
  }
  const choices = [size, thinking, 'x' + count];
  for (const name of choices) await pick(page, name);
  // Read everything back: changing one option can reset another, and only free images are allowed.
  const pane = page.locator('.cdk-overlay-pane').filter({ hasText: 'Generating will use' }).last();
  let credits;
  // The price may be worked out again after a change, so it has to read the same twice.
  for (let last = null, attempt = 0; attempt < 8; attempt++) {
    credits = /Generating will use\s*(\d+)\s*credit/i.exec((await pane.innerText()).replace(/\s+/g, ' '))?.[1];
    if (credits !== undefined && credits === last) break;
    last = credits;
    await page.waitForTimeout(250);
  }
  if (credits !== '0') throw flowError('Flow báo lượt này tốn ' + (credits ?? 'không rõ bao nhiêu') + ' credit nên Connector đã dừng, chưa tạo ảnh.');
  const checked = await Promise.all(choices.map(name => option(page, name).isChecked()));
  if (!model.test(await family.innerText()) || !(await aspect.getAttribute('aria-label') ?? '').endsWith(' ' + ratio) || checked.includes(false)) {
    throw flowError('Flow không giữ đúng cài đặt tạo ảnh. Chưa tạo ảnh; hãy chạy lại.');
  }
  await toggleSettings(page, false);
}

const tiles = page => page.locator('flow-grid-tile-container');
const mediaIds = page => page.locator('flow-grid-tile-container [data-media-id]')
  .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-media-id')));

// Uploads everything first, then adds the pictures to the prompt in the order the prompt numbers them.
async function attach(page, paths, signal) {
  for (let sent = 0; sent < paths.length;) {
    await button(page, 'Add media menu').click();
    const chooser = page.waitForEvent('filechooser', { timeout: 10_000 });
    chooser.catch(() => {});
    await page.getByRole('menuitem', { name: 'Upload', exact: true }).click();
    const opened = await chooser;
    const batch = opened.isMultiple() ? paths.slice(sent) : [paths[sent]];
    await opened.setFiles(batch);
    sent += batch.length;
    await waitFor(async () => { await checkBlocked(page); return true; }, 0, signal);
  }
  const names = paths.map(path => basename(path));
  const uploaded = name => page.locator('flow-grid-tile-container[aria-label="' + name + '"]:has([data-media-id])').first().count();
  if (!await waitFor(async () => {
    await checkBlocked(page);
    return !(await Promise.all(names.map(uploaded))).includes(0);
  }, 75_000, signal, 250)) throw flowError('Flow chưa nhận xong ảnh tải lên. Thử lại sau.');

  const list = page.getByRole('listbox', { name: 'Asset list' });
  for (const [index, name] of names.entries()) {
    for (let attempt = 0; attempt < 3 && !await visible(list); attempt++) {
      if (attempt) await page.keyboard.press('Escape');
      await button(page, 'Add ingredients to the prompt box').click();
      await waitFor(() => visible(list), 4000, signal);
    }
    // The picker reopens on the tab used last.
    const all = page.getByRole('tab', { name: 'All', exact: true });
    if (await visible(all) && await all.getAttribute('aria-selected') !== 'true') await all.click();
    await list.getByRole('option', { name: new RegExp('^' + name.replaceAll('.', '\\.')) }).first().click();
    const add = button(page, 'Add to prompt');
    await waitFor(async () => await visible(add) || !await visible(list), 1500, signal);
    if (await visible(add)) await add.click();
    await list.waitFor({ state: 'hidden', timeout: 10_000 });
    if (!await waitFor(async () => await ingredients(page).count() > index, 5000, signal)) {
      throw flowError('Flow chỉ gắn được ' + index + '/' + names.length + ' ảnh. Chưa tạo ảnh.');
    }
  }
}

// Returns the new pictures, fewer than asked for when Flow failed some of them.
async function waitForImages(page, before, count, errorsBefore, signal) {
  let ids = [];
  await waitFor(async () => {
    await checkBlocked(page);
    ids = [...new Set(await mediaIds(page))].filter(id => !before.has(id));
    const failed = await page.locator('flow-error-tile').count() - errorsBefore;
    if (ids.length + Math.max(0, failed) >= count) return true;
    const notice = (await page.locator('.mat-mdc-snack-bar-label, [role="alert"]').allInnerTexts().catch(() => [])).join(' ').replace(/\s+/g, ' ');
    if (!ids.length && /limit|quota|too (many|quickly)/i.test(notice)) {
      throw flowError('Flow báo đã chạm giới hạn tạo ảnh: ' + notice.slice(0, 200));
    }
    return false;
  }, 200_000, signal, 300);
  if (ids.length) return ids.slice(0, count);
  if (await page.locator('flow-error-tile').count() > errorsBefore) {
    const text = (await page.locator('flow-error-tile').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    throw flowError('Flow không tạo được ảnh này.' + (text ? ' Phản hồi: ' + text.slice(0, 240) : ''));
  }
  throw flowError('Flow không trả ảnh sau hơn 3 phút. Ảnh có thể vẫn xuất hiện trong dự án TTPQ AI Studio trên Flow.');
}

// Always through this picture's own tile: the project also holds earlier pictures and the uploads.
async function pressDownload(page, tile) {
  const own = tile.getByRole('button', { name: /download/i }).first();
  if (await visible(own)) return own.click();
  await tile.click({ button: 'right' });
  const item = page.getByRole('menuitem', { name: /download/i }).first();
  if (await waitFor(() => visible(item), 2500)) return item.click();
  await page.keyboard.press('Escape');
  const shared = page.getByRole('button', { name: 'Download', exact: true });
  if ((await mediaIds(page)).length === 1 && await shared.count() === 1) return shared.click();
  throw flowError('không thấy nút Download của ảnh.');
}

// Chrome saves straight into the job's own folder. Set before every picture, because another tool that
// was attached to this Chrome resets it when it leaves, and the file would land in the user's Downloads.
async function download(page, id, workspace, signal) {
  const tile = tiles(page).filter({ has: page.locator('[data-media-id="' + id + '"]') }).first();
  const session = await connection.newBrowserCDPSession();
  let file;
  let failed = false;
  session.on('Browser.downloadProgress', event => {
    if (event.state === 'completed' && /^[\w-]+$/.test(event.guid)) file = join(workspace, event.guid);
    if (event.state === 'canceled') failed = true;
  });
  try {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      if (attempt) await page.waitForTimeout(1000);
      file = undefined;
      failed = false;
      try {
        await session.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: workspace, eventsEnabled: true });
        await tile.hover();
        await pressDownload(page, tile);
        // Some pictures offer a size menu first; the original is the one that was generated.
        const original = page.getByRole('menuitem', { name: /original/i }).first();
        if (await waitFor(async () => file ? 'file' : await visible(original) && 'menu', 8000, signal) === 'menu') await original.click();
        await waitFor(() => file || failed, 45_000, signal);
        if (!file) throw flowError('Chrome không tải xong tệp.');
        const bytes = await readFile(file);
        const head = bytes.subarray(0, 8).toString('hex');
        if (!head.startsWith('ffd8ff') && head !== '89504e470d0a1a0a') throw flowError('Flow trả về tệp không phải PNG/JPG.');
        return bytes;
      } catch (error) {
        signal?.throwIfAborted();
        if (attempt >= 2) throw flowError('Ảnh đã tạo xong trong dự án TTPQ AI Studio trên Flow nhưng không tải về được: ' + error.message.split('\n')[0]);
        await page.keyboard.press('Escape').catch(() => {});
      }
    }
  } finally {
    await session.detach().catch(() => {});
  }
}

// images: absolute paths inside workspace, in the attachment order the prompt uses.
// Returns one to `count` pictures from a single run of Flow.
export async function flowImage({ workspace, prompt, images, ratio, size = '2k', thinking = 'Medium', count = 1, signal, onStarted }) {
  if (!await hasLibrary()) throw flowError('Chưa thiết lập Google Flow. Mở Cài đặt → Google Flow → Đăng nhập.', true);
  const times = [];
  let mark = Date.now();
  const lap = name => {
    times.push(name + ' ' + ((Date.now() - mark) / 1000).toFixed(1) + 's');
    mark = Date.now();
  };
  const browser = await openChrome(signal);
  try {
    lap('kết nối');
    const page = await flowPage(browser);
    page.setDefaultTimeout(15_000);
    await openProject(page, signal);
    if ((await readState()).signedIn !== true) await saveState({ signedIn: true });
    await checkBlocked(page);
    lap('mở dự án');
    await setUp(page, { ratio: nearestRatio(ratio), size, thinking, count });
    lap('cài đặt');
    if (images.length) {
      const run = randomUUID().slice(0, 8);
      const copies = images.map((path, index) => join(workspace, 'ttpq-' + run + '-' + (index + 1) + extname(path)));
      await Promise.all(images.map((path, index) => copyFile(path, copies[index])));
      await attach(page, copies, signal);
      lap('gửi ' + images.length + ' ảnh');
    }
    const box = page.locator('flow-project-page flow-prompt-box .ProseMirror').first();
    await box.click();
    // Enter submits in Flow, so the prompt goes in as one line.
    const text = prompt.replace(/\s*\n+\s*/g, ' ').trim();
    await page.keyboard.insertText(text);
    const wanted = text.replace(/\s+/g, '');
    if (!await waitFor(async () => (await box.innerText()).replace(/\s+/g, '').includes(wanted), 3000, signal)) {
      throw flowError('Flow không nhận đủ mô tả (có thể quá dài). Chưa tạo ảnh.');
    }
    if (await ingredients(page).count() < images.length) throw flowError('Flow không giữ đủ ảnh đã gắn. Chưa tạo ảnh.');
    const start = button(page, 'Start generation');
    if (!await waitFor(() => start.isEnabled(), 10_000, signal)) throw flowError('Flow chưa cho bấm tạo ảnh. Xem cửa sổ Flow.');
    // A picture from a cancelled run may still be on its way; let it land first so it is not taken for this one.
    const pending = page.locator('flow-grid-tile-container:not(:has([data-media-id])):not(:has(flow-error-tile))').filter({ hasText: /\d+\s*%|Queued/ });
    if (!await waitFor(async () => await pending.count() === 0, 90_000, signal)) {
      throw flowError('Flow đang bận một lượt tạo khác trong dự án TTPQ AI Studio. Chờ lượt đó xong rồi chạy lại.');
    }
    const before = new Set(await mediaIds(page));
    const errorsBefore = await page.locator('flow-error-tile').count();
    signal?.throwIfAborted();
    lap('nhập mô tả');
    await start.click(); // once, never repeated: a second click would spend more images
    onStarted?.();
    const ids = await waitForImages(page, before, count, errorsBefore, signal);
    lap('tạo ' + ids.length + '/' + count + ' ảnh');
    const results = [];
    for (const id of ids) {
      try {
        results.push(await download(page, id, workspace, signal));
      } catch (error) {
        // Keep what did arrive; the rest stays in the Flow project.
        if (signal?.aborted || !results.length) throw error;
        console.error('[TTPQ] ' + error.message);
      }
    }
    lap('tải về');
    console.log('[TTPQ] Flow ' + size + ' ' + thinking + ' x' + count + ': ' + times.join(', '));
    return results;
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error.name === 'TimeoutError') {
      throw flowError('Flow không phản hồi như mong đợi, có thể vừa đổi giao diện. Chi tiết: ' + error.message.split('\n')[0]);
    }
    throw error;
  }
}
