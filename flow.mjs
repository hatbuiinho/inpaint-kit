// Nano Banana through the Google Flow website, in a visible Chrome window with its own profile where
// the user signs in by hand, with nothing attached to it. The Connector can only attach after the user
// has allowed that in Chrome itself (chrome://inspect/#remote-debugging), and Chrome then shows that it
// is being controlled. Nothing here hides the automation or answers Google's checks: when Flow
// asks for a consent or a verification, the window comes to the front and the job waits for the user.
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
import { copyFile, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, join } from 'node:path';
import {
  allowChrome, button, chromeInfo, connected, connection, disconnect, findChrome, hasLibrary, installLibrary, openChrome, readState, saveState,
  showChrome, using, visible, waitFor,
} from './chrome.mjs';

const site = process.env.TTPQ_FLOW_URL || 'https://flow.google.com';
const ratios = [[1, 1], [5, 4], [4, 5], [4, 3], [3, 4], [3, 2], [2, 3], [16, 9], [9, 16], [21, 9], [4, 1], [1, 4], [8, 1], [1, 8]];
const model = /nano banana 3(?![\w.]| lite)/i;

const onFlow = page => page.url().startsWith(site);

// The Connector works in tabs of its own, so a project the user has open is left alone. They are known by
// their window name, which also finds them again after the Connector restarts. Runs side by side each have
// a place: a tab and a Flow project that no other run touches, so pictures can not be mixed up.
export const flowPlaces = 3;
const taken = new Set();
const placeOf = new WeakMap(); // tab -> its place, 0 for the first
const warm = new Map(); // place -> { page, key, timer }: opened and set up beforehand, see flowWarm()
const tabName = place => 'ttpq-flow' + (place ? '-' + (place + 1) : '');
const projectKey = place => 'project' + (place ? place + 1 : '');
const narrowed = new WeakSet(); // tabs that were given a fixed size, see prepare()

const nameOf = page => Promise.race([page.evaluate(() => window.name).catch(() => ''), new Promise(resolve => setTimeout(resolve, 1500, ''))]);

// fresh: start over in a new tab. adopt: the window was opened for this, so its Flow home tab can be used.
async function ownTab(browser, place, { fresh = false, adopt = false } = {}) {
  const [context] = browser.contexts();
  const pages = context.pages().filter(onFlow);
  const names = await Promise.all(pages.map(nameOf));
  const own = pages.filter((_, index) => names[index] === tabName(place));
  let page = fresh ? undefined : own.find(item => !narrowed.has(item));
  if (!page && adopt) page = pages.find((item, index) => !names[index] && !item.url().includes('/project/'));
  page ??= await context.newPage(); // before closing the old one: without tabs the window would close
  for (const old of own) if (old !== page) await old.close().catch(() => {});
  placeOf.set(page, place);
  page.setDefaultTimeout(15_000);
  return page;
}

async function go(page, path) {
  await page.goto(site + path + '?hl=en', { waitUntil: 'domcontentloaded' });
  await page.evaluate(([name, text]) => {
    window.name = name;
    const note = document.createElement('div');
    note.id = 'ttpq-note';
    note.setAttribute('aria-hidden', 'true');
    note.textContent = text;
    Object.assign(note.style, { position: 'fixed', top: '0', left: '50%', transform: 'translateX(-50%)', zIndex: '2147483647', pointerEvents: 'none',
      padding: '5px 14px', borderRadius: '0 0 8px 8px', background: '#1a56c4', color: '#fff', font: '600 13px system-ui, sans-serif', whiteSpace: 'nowrap' });
    document.body.append(note);
  }, [tabName(placeOf.get(page) ?? 0), 'TTPQ đang dùng tab này, vui lòng không thao tác']).catch(() => {});
}

const removeNote = page => page.evaluate(() => document.getElementById('ttpq-note')?.remove()).catch(() => {});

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

// For connector.log when the page is not what was expected. Leaves out account names and the pictures'
// titles, which Flow writes from the prompt.
async function describe(page) {
  const names = await page.getByRole('button').evaluateAll(nodes => nodes
    .filter(node => node.checkVisibility() && !node.closest('flow-grid-tile-container'))
    .map(node => (node.getAttribute('aria-label') || node.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40))).catch(() => []);
  const width = await page.evaluate(() => innerWidth).catch(() => '?');
  console.log('[TTPQ] Trang Flow: ' + page.url().replace(/^https?:\/\/([^/]+)/, '$1').replace(/[?#].*$/, '').replace(/[0-9a-f-]{36}/, '…') + ' · rộng ' + width + ' · nút: ' +
    names.filter(name => name && !/@|^Google Account|^Edit project/i.test(name)).slice(0, 30).join(' | '));
}

// ---- Account ----
// Never opens a window and never makes Chrome ask anything.
export async function flowInfo() {
  const state = await readState();
  const info = { ...await chromeInfo(), signedIn: state.signedIn === true };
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

export async function flowAllow() {
  await allowChrome();
  return flowInfo();
}

// After both: attach, which makes Chrome ask the user, and bring Flow to the point where it can draw,
// so a problem shows now and not on the first picture.
export async function flowConnect(signal) {
  await installLibrary(signal);
  await prepare({ signal, userWaitMs: 4 * 60_000, adopt: true }, page => removeNote(page)).catch(error => {
    if (!error.signedOut) throw error;
  });
  return flowInfo();
}

// ---- One image ----
function nearestRatio([width, height]) {
  const distance = ([w, h]) => Math.abs(Math.log(width / height) - Math.log(w / h));
  return ratios.reduce((best, ratio) => distance(ratio) < distance(best) ? ratio : best).join(':');
}

function flowError(message, details = {}) {
  return Object.assign(new Error(message), details);
}

const setupError = message => flowError(message, { needsFlowLogin: true, final: true });
const finalError = message => flowError(message, { final: true }); // trying again would not help

// For the log: Playwright names what it was waiting for further down in its message.
const reason = error => (error.message.split('\n')[0] + (/waiting for .*/.exec(error.message)?.[0] ?? '')).slice(0, 260);

// ---- What only the user may answer ----
// The window comes to the front and the job waits; it goes on by itself once `done` is true.
async function waitForUser(page, job, kind, done, message) {
  if (job.quiet) throw finalError(message);
  await page.bringToFront().catch(() => {});
  job.onWait?.(kind);
  try {
    if (!await waitFor(done, job.userWaitMs ?? 10 * 60_000, job.signal, 400)) throw finalError(message);
  } finally {
    job.onWait?.(null);
  }
  return true;
}

const challenge = async page => await page.locator('iframe[title*="challenge"]').locator('visible=true').count().catch(() => 0) > 0;
const rightsDialog = page => page.getByRole('dialog', { name: /rights to use/i });

// true when the user had to do something first.
async function checkBlocked(page, job) {
  if (await challenge(page)) {
    return waitForUser(page, job, 'verify', async () => !await challenge(page), 'Google yêu cầu xác minh trong cửa sổ Flow. Tự hoàn tất xác minh rồi chạy lại.');
  }
  if (await visible(rightsDialog(page))) {
    return waitForUser(page, job, 'rights', async () => !await visible(rightsDialog(page)),
      'Flow cần bạn xác nhận quyền dùng ảnh tải lên. Đọc và trả lời trong cửa sổ Flow rồi chạy lại.');
  }
  return false;
}

// News and tips are closed. Anything that does not go away by closing it is a question for the user.
async function closeDialogs(page, job) {
  await checkBlocked(page, job);
  const modal = page.locator('[role="dialog"][aria-modal="true"], mat-dialog-container, dialog[open]').locator('visible=true').first();
  for (let attempt = 0; attempt < 3 && await visible(modal); attempt++) {
    await page.keyboard.press('Escape');
    if (await waitFor(async () => !await visible(modal), 600, job.signal)) return;
    const close = modal.getByRole('button', { name: /^(close|dismiss|skip|not now|maybe later|no thanks|got it)$/i }).first();
    if (await visible(close)) await close.click({ timeout: 2000 }).catch(() => {});
    await waitFor(async () => !await visible(modal), 600, job.signal);
  }
  if (await visible(modal)) {
    await waitForUser(page, job, 'question', async () => !await visible(modal), 'Flow đang hỏi bạn trong cửa sổ Chrome của TTPQ. Đọc và trả lời rồi chạy lại.');
  }
}

// ---- The page, ready to draw ----
const ingredients = page => page.getByRole('button', { name: /^ingredient/i });

const settingsButton = page => button(page, 'Settings trigger');
const promptBox = page => page.locator('flow-project-page flow-prompt-box .ProseMirror').first();

// In a window from about 900 px wide, Flow starts with its Agent: a side panel, or the same box in
// another mode, where the picture settings do not exist. Flow remembers the mode.
async function leaveAgent(page) {
  const panel = page.locator('flow-agent-panel').getByRole('button', { name: 'Close', exact: true }).first();
  if (await visible(panel)) return panel.click({ timeout: 3000 }).catch(() => {});
  const agent = button(page, 'Flow Agent');
  if (await visible(agent) && await agent.getAttribute('aria-pressed') === 'true') await agent.click({ timeout: 3000 }).catch(() => {});
}

const projectIn = page => page.url().match(/\/project\/([0-9a-f-]{36})/)?.[1];

// Waits for an open project to show the picture settings. False when this project does not open.
async function projectReady(page, job, timeoutMs) {
  let state;
  await waitFor(async () => {
    if (!projectIn(page)) return state = onFlow(page) ? 'gone' : 'away'; // Flow sends a missing project to /404
    if (await visible(settingsButton(page))) return state = 'ready';
    if (await checkBlocked(page, job)) return false;
    await leaveAgent(page);
    return false;
  }, timeoutMs, job.signal, 250);
  return state === 'ready';
}

async function signedOut(page) {
  await describe(page);
  await saveState({ signedIn: false });
  await page.bringToFront().catch(() => {});
  if (using.size < 2) await disconnect(); // the user signs in with nothing attached
  throw flowError('Chưa đăng nhập Google Flow. Đăng nhập trong cửa sổ Chrome của Flow rồi chạy lại.', { needsFlowLogin: true, final: true, signedOut: true });
}

async function createProject(page, job) {
  await go(page, '/');
  const start = Date.now();
  const away = () => !onFlow(page) || new URL(page.url()).pathname.startsWith('/about');
  if (await waitFor(async () => await signedIn(page) ? 'in' : away() && Date.now() - start > 4000 && 'out', 25_000, job.signal, 300) !== 'in') {
    await checkBlocked(page, job);
    if (away()) await signedOut(page);
    throw flowError('Trang Flow tải chưa xong.');
  }
  await closeDialogs(page, job);
  // A narrow window lists the projects right away; a wide one keeps them behind a tab.
  const look = timeoutMs => waitFor(async () => {
    if (await visible(newProject(page))) return true;
    const tab = page.getByRole('tab', { name: /projects/i }).first();
    if (await visible(tab) && await tab.getAttribute('aria-selected') !== 'true') await tab.click({ timeout: 3000 }).catch(() => {});
    return false;
  }, timeoutMs, job.signal, 250);
  let found = await look(8000);
  for (let step = 0; step < 4 && !found; step++) {
    const size = await page.evaluate(() => [innerWidth, innerHeight]);
    await page.mouse.move(size[0] / 2, size[1] / 2);
    await page.mouse.wheel(0, size[1] * 0.8);
    found = await look(1200);
  }
  if (found) {
    await newProject(page).click();
    await page.waitForURL(/\/project\/[0-9a-f-]{36}/, { timeout: 30_000 });
    if (!await projectReady(page, job, 30_000)) throw flowError('Flow không mở được dự án mới.');
    await saveState({ [projectKey(job.place)]: projectIn(page) });
    const name = page.getByRole('textbox', { name: 'Editable text' }).first();
    await name.fill('TTPQ AI Studio' + (job.place ? ' ' + (job.place + 1) : ''), { timeout: 3000 }).then(() => name.press('Enter')).catch(() => {});
    return;
  }
  await describe(page);
  // Any project the user opens in this window will do.
  let opened;
  const usable = item => onFlow(item) && (item === page || !placeOf.has(item)); // not the tab of another run
  const known = new Set(connection.contexts()[0].pages().filter(onFlow).map(projectIn));
  await waitForUser(page, job, 'project', () => {
    opened = connection?.contexts()[0].pages().filter(usable).map(projectIn).find(id => id && !known.has(id));
    return opened;
  }, 'Đã đăng nhập Flow nhưng không thấy nút New project. Tự mở một dự án mới trong cửa sổ Flow rồi chạy lại.');
  await saveState({ [projectKey(job.place)]: opened });
  await go(page, '/project/' + opened);
  if (!await projectReady(page, job, 30_000)) throw flowError('Flow không mở được dự án vừa tạo.');
}

// Every job starts here, whatever the tab shows: the project loaded afresh, nothing open, nothing filled in.
async function readyScreen(page, job, startNew) {
  const project = (await readState())[projectKey(job.place)];
  let open = false;
  if (!startNew && /^[0-9a-f-]{36}$/.test(project ?? '')) {
    await go(page, '/project/' + project);
    open = await projectReady(page, job, 20_000);
    // Still the project's own address: the page has a problem, not the project.
    if (!open && projectIn(page) === project) throw flowError('Dự án trên Flow mở chưa xong.');
  }
  if (!open) await createProject(page, job);
  await closeDialogs(page, job);
  const box = promptBox(page);
  if ((await box.innerText()).trim()) {
    await box.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
  }
  if ((await box.innerText()).trim() || await ingredients(page).count()) throw flowError('Ô mô tả của Flow còn nội dung cũ.');
}

// Nothing before the click on "Start generation" costs anything, so all of it is simply done again when
// something is not as expected, each time from further back: same tab, new tab, then a new tab of a
// fixed size with a new project. `work` does the rest up to that click.
async function prepare(job, work) {
  if (!await hasLibrary()) throw setupError('Chưa thiết lập Google Flow. Mở Cài đặt → Tài khoản → Flow → Đăng nhập.');
  const tries = 4;
  job.place ??= 0;
  for (let attempt = 0; ; attempt++) {
    let page;
    job.step = 'kết nối';
    if (!attempt && job.ready) {
      page = job.ready.page;
      const usable = connected() && !page.isClosed() && projectIn(page) && await visible(settingsButton(page)) &&
        !(await promptBox(page).innerText().catch(() => 'x')).trim() && !await ingredients(page).count();
      if (usable) {
        try {
          job.lap('đã mở sẵn');
          return await work(page, true);
        } catch (error) {
          job.signal?.throwIfAborted();
          if (error.final) { await removeNote(page); throw error; }
          console.log('[TTPQ] Tab Flow mở sẵn không dùng được ở bước ' + job.step + ', mở lại: ' + reason(error));
        }
      }
    }
    if (attempt) job.onRetry?.(attempt);
    try {
      const adopt = !job.place && (job.adopt || !connected());
      const browser = await openChrome(site + '/?hl=en', setupError, job.signal, asking => job.onWait?.(asking ? 'allow' : null));
      page = await ownTab(browser, job.place, { fresh: attempt >= 2, adopt: adopt && !attempt });
      if (attempt === tries - 1) {
        narrowed.add(page);
        await page.setViewportSize({ width: 720, height: 800 });
      }
      job.lap?.('kết nối');
      job.step = 'mở dự án';
      await readyScreen(page, job, attempt === tries - 1);
      if ((await readState()).signedIn !== true) await saveState({ signedIn: true });
      job.lap?.('mở dự án');
      return await work(page);
    } catch (error) {
      job.signal?.throwIfAborted();
      console.log('[TTPQ] Flow lần ' + (attempt + 1) + '/' + tries + ' dừng ở bước ' + job.step + ': ' + reason(error));
      if (page && !page.isClosed() && !error.signedOut) await describe(page);
      if (error.final || job.quiet || attempt === tries - 1) {
        if (page) await removeNote(page);
        if (error.final || error.name !== 'TimeoutError') throw error;
        throw flowError('Flow không phản hồi như mong đợi ở bước ' + job.step + ', có thể vừa đổi giao diện. Đã tự thử ' + tries + ' lần, chưa tạo ảnh.');
      }
    }
  }
}

const settingsOpen = page => visible(page.getByRole('radio', { name: 'Image', exact: true }));

async function toggleSettings(page, open) {
  for (let attempt = 0; attempt < 3 && await settingsOpen(page) !== open; attempt++) {
    if (open) await settingsButton(page).click();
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
    if (index < 0) throw finalError('Tài khoản này không có Nano Banana 3 trong Flow.');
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
  if (credits === undefined) throw flowError('Không đọc được số credit của lượt này trên Flow. Chưa tạo ảnh.');
  if (credits !== '0') throw finalError('Flow báo lượt này tốn ' + credits + ' credit nên Connector đã dừng, chưa tạo ảnh.');
  const checked = await Promise.all(choices.map(name => option(page, name).isChecked()));
  if (!model.test(await family.innerText()) || !(await aspect.getAttribute('aria-label') ?? '').endsWith(' ' + ratio) || checked.includes(false)) {
    throw flowError('Flow không giữ đúng cài đặt tạo ảnh. Chưa tạo ảnh.');
  }
  await toggleSettings(page, false);
}

const tiles = page => page.locator('flow-grid-tile-container');
// In the order shown, newest first. Flow only keeps the pictures around the visible part on the page.
const media = page => page.locator('flow-grid-tile-container [data-media-id]').evaluateAll(nodes => nodes.map(node => ({
  id: node.getAttribute('data-media-id'),
  upload: /\.(jpe?g|png|webp)$/i.test(node.closest('flow-grid-tile-container').getAttribute('aria-label') ?? ''),
})));

const showNewest = page => page.evaluate(() => {
  for (let node = document.querySelector('flow-grid-tile-container'); node; node = node.parentElement) if (node.scrollTop) node.scrollTop = 0;
});

// The user may have gone to another page in this tab: no point in waiting for anything there.
function checkProject(page) {
  if (page.isClosed() || !projectIn(page)) throw flowError('tab Flow đã đóng hoặc chuyển sang trang khác.');
}

// Uploads everything first, then adds the pictures to the prompt in the order the prompt numbers them.
async function attach(page, paths, job) {
  const { signal } = job;
  for (let sent = 0; sent < paths.length;) {
    await button(page, 'Add media menu').click();
    const chooser = page.waitForEvent('filechooser', { timeout: 10_000 });
    chooser.catch(() => {});
    await page.getByRole('menuitem', { name: 'Upload', exact: true }).click();
    const opened = await chooser;
    const batch = opened.isMultiple() ? paths.slice(sent) : [paths[sent]];
    await opened.setFiles(batch);
    sent += batch.length;
    await checkBlocked(page, job);
  }
  const names = paths.map(path => basename(path));
  const uploaded = name => page.locator('flow-grid-tile-container[aria-label="' + name + '"]:has([data-media-id])').first().count();
  const arrived = async () => {
    checkProject(page);
    return !(await Promise.all(names.map(uploaded))).includes(0);
  };
  let asked = false;
  let done = await waitFor(async () => (asked = await checkBlocked(page, job)) || await arrived(), 75_000, signal, 250);
  // Flow may or may not go on with the upload after the user has answered.
  if (asked) done = await waitFor(arrived, 25_000, signal, 250);
  if (!done) throw flowError('Flow chưa nhận xong ảnh tải lên. Thử lại sau.');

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
    // Flow sometimes adds the picture by itself right then; the count below is what decides.
    if (await visible(add)) await add.click({ timeout: 2500 }).catch(() => {});
    if (!await waitFor(async () => !await visible(list), 4000, signal)) await page.keyboard.press('Escape');
    if (!await waitFor(async () => await ingredients(page).count() > index, 5000, signal)) {
      throw flowError('Flow chỉ gắn được ' + index + '/' + names.length + ' ảnh. Chưa tạo ảnh.');
    }
  }
}

const errorTiles = page => page.locator('flow-error-tile').count();

// The generation is running at Flow whatever happens to the tab, so a tab that was closed or moved
// elsewhere is opened again at the project. Nothing is ever generated a second time.
async function reopen(tab, job) {
  const browser = await openChrome(site + '/?hl=en', setupError, job.signal, asking => job.onWait?.(asking ? 'allow' : null));
  tab.page = await ownTab(browser, job.place);
  await load(tab, job);
}

// A page opened while the picture is still being made is not told when it is done: only a fresh load shows it.
async function load(tab, job) {
  await go(tab.page, '/project/' + tab.project);
  await waitFor(() => tiles(tab.page).count(), 15_000, job.signal, 250);
  tab.loaded = Date.now();
}

// Only pictures above the newest one there was before count. Anything further down is older, also when
// this is the first time the page shows it, and must not be taken for this job's.
async function newImages({ page, before }) {
  const shown = await media(page);
  const known = shown.findIndex(item => before.has(item.id));
  if (known < 0 && before.size) {
    await showNewest(page); // scrolled away from the top
    return [];
  }
  return [...new Set(shown.slice(0, known < 0 ? undefined : known).filter(item => !item.upload).map(item => item.id))];
}

// Returns the new pictures, fewer than asked for when Flow failed some of them.
async function waitForImages(tab, count, job) {
  let ids = [];
  let lost = 0;
  let end = Date.now() + 200_000;
  while (Date.now() < end) {
    job.signal?.throwIfAborted();
    try {
      if (tab.page.isClosed() || projectIn(tab.page) !== tab.project) throw flowError('tab Flow đã đóng hoặc chuyển trang');
      const start = Date.now();
      if (await checkBlocked(tab.page, job)) end += Date.now() - start;
      ids = await newImages(tab);
      if (!ids.length && tab.loaded && Date.now() - tab.loaded > 15_000) await load(tab, job);
      const failed = await errorTiles(tab.page) - tab.errorsBefore;
      if (ids.length + Math.max(0, failed) >= count) break;
      const notice = (await tab.page.locator('.mat-mdc-snack-bar-label, [role="alert"]').allInnerTexts()).join(' ').replace(/\s+/g, ' ');
      if (!ids.length && /limit|quota|too (many|quickly)/i.test(notice)) throw finalError('Flow báo đã chạm giới hạn tạo ảnh: ' + notice.slice(0, 200));
    } catch (error) {
      job.signal?.throwIfAborted();
      if (error.final || ++lost > 3) throw error;
      console.log('[TTPQ] Mở lại dự án Flow để lấy ảnh: ' + error.message.split('\n')[0].slice(0, 160));
      await reopen(tab, job).catch(problem => { if (problem.final) throw problem; });
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (ids.length) return ids.slice(0, count);
  if (await errorTiles(tab.page) > tab.errorsBefore) {
    const text = (await tab.page.locator('flow-error-tile').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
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
  if ((await media(page)).length === 1 && await shared.count() === 1) return shared.click();
  throw flowError('không thấy nút Download của ảnh.');
}

// Chrome saves straight into the job's own folder. Set before every picture, because another tool that
// was attached to this Chrome resets it when it leaves, and the file would land in the user's Downloads.
// The folder belongs to the whole browser, so runs side by side save one after the other.
let saving = Promise.resolve();
function download(...details) {
  const turn = saving.then(() => save(...details));
  saving = turn.catch(() => {});
  return turn;
}

async function save(tab, id, workspace, job) {
  const { signal } = job;
  let session;
  let file;
  let failed = false;
  const listen = async () => {
    await session?.detach().catch(() => {});
    session = await connection.newBrowserCDPSession();
    session.on('Browser.downloadProgress', event => {
      if (event.state === 'completed' && /^[\w-]+$/.test(event.guid)) file = join(workspace, event.guid);
      if (event.state === 'canceled') failed = true;
    });
  };
  try {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      file = undefined;
      failed = false;
      try {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 1000));
        if (tab.page.isClosed() || !connected() || projectIn(tab.page) !== tab.project) await reopen(tab, job);
        const { page } = tab;
        const tile = tiles(page).filter({ has: page.locator('[data-media-id="' + id + '"]') }).first();
        if (!session || attempt) await listen();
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
        await tab.page.keyboard.press('Escape').catch(() => {});
      }
    }
  } finally {
    await session?.detach().catch(() => {});
  }
}

// The free place to use: for a picture one that is ready with the same settings, if there is one.
// Waits while every place is busy; null when that takes too long.
async function takePlace(key, timeoutMs, signal) {
  const place = await waitFor(() => {
    const free = Array.from({ length: flowPlaces }, (_, index) => index).filter(index => !taken.has(index));
    const ready = free.filter(index => warm.has(index));
    const best = key === null ? free.find(index => !warm.has(index)) : ready.find(index => warm.get(index).key === key) ?? free.find(index => !warm.has(index)) ?? ready[0];
    if (best === undefined) return false;
    taken.add(best); // at once, so that no other run gets it
    return { index: best };
  }, timeoutMs, signal);
  return place ? place.index : null;
}

function takeWarm(place) {
  const ready = warm.get(place);
  warm.delete(place);
  clearTimeout(ready?.timer);
  return ready;
}

const keyOf = settings => JSON.stringify(settings);

// Opens a project and sets it up while the AI is still thinking about the picture. Spends nothing, asks the
// user nothing and may fail: the picture then goes the usual way.
export async function flowWarm({ ratio, size, thinking, signal }) {
  if (!await hasLibrary()) return { warm: false };
  const settings = { ratio: nearestRatio(ratio), size, thinking, count: 1 };
  // Connect before taking a place: Chrome may be asking the user, and a picture must not wait for a place then.
  await openChrome(site + '/?hl=en', setupError, signal);
  const place = await takePlace(null, 30_000, signal);
  if (place === null) return { warm: false };
  try {
    const page = await prepare({ signal, place, quiet: true }, async opened => { await setUp(opened, settings); return opened; });
    // Nobody may come for it, when the AI failed or the user cancelled.
    const timer = setTimeout(() => { warm.delete(place); void removeNote(page); }, 10 * 60_000);
    timer.unref();
    warm.set(place, { page, key: keyOf(settings), timer });
    return { warm: true };
  } finally {
    taken.delete(place);
  }
}

// images: absolute paths inside workspace, in the attachment order the prompt uses.
// Returns one to `count` pictures from a single run of Flow.
export async function flowImage({ workspace, prompt, images, ratio, size = '2k', thinking = 'Medium', count = 1, signal, onStarted, onWait, onRetry, onStep }) {
  const times = [];
  let mark = Date.now();
  const settings = { ratio: nearestRatio(ratio), size, thinking, count };
  const place = await takePlace(keyOf(settings), 5 * 60_000, signal);
  if (place === null) throw new Error('Flow đang bận ' + flowPlaces + ' lượt tạo. Chờ một lượt xong rồi chạy lại.');
  const prepared = takeWarm(place);
  const job = { signal, place, ready: prepared, onWait, onRetry, lap(name) {
    times.push(name + ' ' + ((Date.now() - mark) / 1000).toFixed(1) + 's');
    mark = Date.now();
  } };
  // Enter submits in Flow, so the prompt goes in as one line.
  const text = prompt.replace(/\s*\n+\s*/g, ' ').trim();
  const bare = value => value.replace(/\s+/g, '');
  let tab;
  try {
    tab = await prepare(job, async (page, opened) => {
      if (!opened || prepared.key !== keyOf(settings)) {
        job.step = 'cài đặt';
        await setUp(page, settings);
        job.lap('cài đặt');
      }
      onStep?.('sending');
      if (images.length) {
        job.step = 'gửi ảnh';
        const run = randomUUID().slice(0, 8);
        const copies = images.map((path, index) => join(workspace, 'ttpq-' + run + '-' + (index + 1) + extname(path)));
        await Promise.all(images.map((path, index) => copyFile(path, copies[index])));
        await attach(page, copies, job);
        job.lap('gửi ' + images.length + ' ảnh');
      }
      job.step = 'nhập mô tả';
      const box = promptBox(page);
      await box.click();
      await page.keyboard.insertText(text);
      const filled = async () => bare(await box.innerText()) === bare(text);
      if (!await waitFor(filled, 3000, signal)) throw flowError('Flow không nhận đúng mô tả (có thể quá dài). Chưa tạo ảnh.');
      const start = button(page, 'Start generation');
      if (!await waitFor(() => start.isEnabled(), 10_000, signal)) throw flowError('Flow chưa cho bấm tạo ảnh. Xem cửa sổ Flow.');
      // A picture from a cancelled run may still be on its way; let it land first so it is not taken for this one.
      const pending = page.locator('flow-grid-tile-container:not(:has([data-media-id])):not(:has(flow-error-tile))').filter({ hasText: /\d+\s*%|Queued/ });
      if (!await waitFor(async () => await pending.count() === 0, 90_000, signal)) {
        throw finalError('Flow đang bận một lượt tạo khác trong dự án TTPQ AI Studio. Chờ lượt đó xong rồi chạy lại.');
      }
      // Last look: the user may have touched this tab since. Also reads the price again.
      job.step = 'kiểm tra lần cuối';
      await setUp(page, settings);
      if (!await filled() || await ingredients(page).count() !== images.length || !await start.isEnabled()) {
        throw flowError('Nội dung trong trang Flow đã bị thay đổi trước khi tạo ảnh. Chưa tạo ảnh.');
      }
      checkProject(page);
      await waitFor(() => tiles(page).count(), 4000, signal); // none at all only in a new project
      await showNewest(page);
      await page.waitForTimeout(250);
      const ready = { page, project: projectIn(page), before: new Set((await media(page)).map(item => item.id)), errorsBefore: await errorTiles(page) };
      signal?.throwIfAborted();
      job.lap('nhập mô tả');
      // Once, never repeated: a second click would spend more images. When the click itself reports a
      // problem it may still have gone through, so this is the end of what can be tried again.
      await start.click().catch(error => { throw finalError('Không chắc Flow đã nhận lệnh tạo ảnh. Xem dự án TTPQ AI Studio trên Flow trước khi chạy lại. (' + error.message.split('\n')[0] + ')'); });
      return ready;
    });
    onStarted?.();
    job.step = 'chờ ảnh';
    const ids = await waitForImages(tab, count, job);
    job.lap('tạo ' + ids.length + '/' + count + ' ảnh');
    job.step = 'tải về';
    onStep?.('saving');
    const results = [];
    for (const id of ids) {
      try {
        results.push(await download(tab, id, workspace, job));
      } catch (error) {
        // Keep what did arrive; the rest stays in the Flow project.
        if (signal?.aborted || !results.length) throw error;
        console.error('[TTPQ] ' + error.message);
      }
    }
    job.lap('tải về');
    console.log('[TTPQ] Flow ' + size + ' ' + thinking + ' x' + count + ': ' + times.join(', '));
    return results;
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw error;
  } finally {
    if (tab) await removeNote(tab.page);
    taken.delete(place);
  }
}
