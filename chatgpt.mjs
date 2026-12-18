// GPT Image through an ordinary chat on the ChatGPT website, in the Chrome window described in
// chrome.mjs. Every picture is one new chat: attach the images, send the request once, wait, read the
// picture. When ChatGPT asks for a sign-in or a verification, the job stops and the window comes to
// the front; nothing here answers those for the user.
//
// The page is found by its data- attributes where it has them, because button names follow the
// account's language.
import { copyFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extname, join } from 'node:path';
import {
  allowChrome, chromeInfo, connection, disconnect, findChrome, hasLibrary, installLibrary, openChrome, readState, saveState,
  showChrome, using, visible, waitFor,
} from './chrome.mjs';

const site = process.env.TTPQ_CHATGPT_URL || 'https://chatgpt.com';
// The form is another one at Instant than at the slower levels.
const form = page => page.locator('form[data-chatgpt-composer], form[data-thread-find-composer]').locator('visible=true').first();
const composer = page => form(page).locator('[contenteditable="true"][role="textbox"]').first();
const sendButton = page => form(page).locator('button[type="submit"]').first();
const stopButton = page => form(page).getByRole('button', { name: /^(stop|dừng)/i }).first();
const levelButton = page => form(page).locator('button[data-composer-navigation-target="reasoning"]:not([disabled])').first();
const thumbnails = page => form(page).locator('img');
const turn = '[data-turn-key]';

function chatError(message, needsChatLogin = false) {
  return Object.assign(new Error(message), { needsChatLogin });
}

const setupError = message => chatError(message, true);

const onChat = page => page.url().startsWith(site);

// The Connector works in tabs of its own, so a chat the user has open in this window is left alone.
// A tab is known by its window name, which also finds it again after the Connector restarts.
const tabName = 'ttpq-chatgpt';
const taken = new Set();
const prepared = new Map(); // page -> promise of when an empty chat had loaded in it, ready for the next picture
let taking = Promise.resolve();

function takeTab(browser) {
  const turn = taking.then(async () => {
    const [context] = browser.contexts();
    for (const page of context.pages()) {
      if (taken.has(page) || !onChat(page)) continue;
      if (!prepared.has(page) && await page.evaluate(() => window.name).catch(() => '') !== tabName) continue;
      taken.add(page);
      return page;
    }
    const page = await context.newPage();
    taken.add(page);
    return page;
  });
  taking = turn.catch(() => {});
  return turn;
}

async function openHome(page) {
  prepared.delete(page);
  await page.goto(site + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(name => { window.name = name; }, tabName).catch(() => {});
}

// After a picture: load the next empty chat now, so the next job does not have to wait for all of it.
function releaseTab(page, prepare) {
  if (prepare) {
    const loading = openHome(page).then(() => Date.now(), () => 0);
    prepared.set(page, loading);
  }
  taken.delete(page);
}

// Both tabs share ChatGPT's unsent draft, so only one message is put together at a time.
let composing = Promise.resolve();

function compose(work) {
  const turn = composing.then(work);
  composing = turn.catch(() => {});
  return turn;
}

// true, false, or null while the page is still loading. A guest also gets a message box, so the box
// only counts once no sign-in control has shown up next to it.
async function signedIn(page) {
  if (!onChat(page)) return false;
  const guest = page.locator('form[data-logged-out], a[href*="/auth/login"], [data-testid="login-button"]').first();
  if (await guest.count().catch(() => 0)) return false;
  if (!await visible(composer(page))) return null;
  if ((await readState()).chatSignedIn === true) return true; // seen before: no need to wait for a late control
  await page.waitForTimeout(1200);
  return await guest.count().catch(() => 0) ? false : true;
}

async function checkSignedIn(page, timeoutMs, signal) {
  let state = null;
  await waitFor(async () => {
    state = await signedIn(page).catch(() => null); // the page may be moving to another address
    return state !== null;
  }, timeoutMs, signal, 250);
  return state === true;
}

// For connector.log when the page is not what was expected: control ids only, no chat or account text.
async function describe(page) {
  const found = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-testid], form button, input[type=file]')]
    .map(node => node.dataset.testid || (node.type === 'file' ? 'file ' + node.accept : Object.keys(node.dataset).join(',') || node.type)))].slice(0, 40)).catch(() => []);
  console.log('[TTPQ] Trang ChatGPT: ' + new URL(page.url()).pathname.replace(/[0-9a-f-]{30,}/, '…') + ' · ' + found.join(' | '));
}

// Anything only the user may answer: stop, and show them the window.
async function checkBlocked(page) {
  if (await page.locator('iframe[src*="challenges.cloudflare.com"]').locator('visible=true').count().catch(() => 0)) {
    await page.bringToFront();
    throw chatError('ChatGPT yêu cầu xác minh trong cửa sổ Chrome của TTPQ. Tự hoàn tất xác minh rồi chạy lại.');
  }
}

// ---- Account ----
// Never opens a window and never makes Chrome ask anything.
export async function chatInfo() {
  const known = (await readState()).chatSignedIn === true;
  const info = { ...await chromeInfo(), signedIn: known, levels: (await readState()).chatLevels ?? [] };
  if (info.connected && !taken.size) {
    const page = connection.contexts()[0]?.pages().find(onChat);
    if (page) info.signedIn = await checkSignedIn(page, 4000);
    if (info.signedIn !== known) await saveState({ chatSignedIn: info.signedIn });
  }
  return info;
}

// Opens the window for the user to sign in, with nothing attached to it.
export async function chatLogin(signal) {
  if (!await findChrome()) throw new Error('Không tìm thấy Google Chrome. Cài Chrome rồi thử lại.');
  await installLibrary(signal);
  await disconnect();
  await showChrome(site + '/');
  return chatInfo();
}

export async function chatAllow() {
  await allowChrome();
  return chatInfo();
}

export async function chatConnect(signal) {
  await installLibrary(signal);
  const page = await takeTab(await openChrome(site + '/', setupError, signal));
  let ready = false;
  try {
    await openHome(page);
    ready = await checkSignedIn(page, 25_000, signal);
    await saveState({ chatSignedIn: ready });
    if (!ready) {
      await describe(page);
      await checkBlocked(page);
      await page.bringToFront();
      await disconnect(); // the user signs in with nothing attached
    } else {
      page.setDefaultTimeout(15_000);
      // Without the list the panel still offers Instant and the window's own choice.
      await readLevels(page, signal).then(levels => saveState({ chatLevels: levels }))
        .catch(error => console.error('[TTPQ] Không đọc được các mức trả lời của ChatGPT: ' + error.message.split('\n')[0]));
    }
  } finally {
    releaseTab(page, false);
  }
  return { ...await chatInfo(), signedIn: ready };
}

// ---- How long ChatGPT thinks ----
// A slider whose steps depend on the account and change with ChatGPT's models, so they go by the name
// ChatGPT shows. Instant is the step that does not think. ChatGPT keeps the choice for the whole account.
const slider = page => page.locator('[data-reasoning-slider]').first();

async function openLevels(page, signal) {
  // Right after the page has loaded a click can come too early to open the menu.
  for (let attempt = 0; attempt < 6 && !await slider(page).count(); attempt++) {
    await levelButton(page).click();
    await waitFor(() => slider(page).count(), 700, signal);
  }
  if (!await slider(page).count()) throw chatError('Không mở được phần chọn mức trả lời của ChatGPT. Có thể ChatGPT vừa đổi giao diện.');
  await slider(page).focus();
  const value = page.locator('[role="menu"] [role="slider"]').first();
  const position = async () => Number(await value.getAttribute('aria-valuenow'));
  return {
    position,
    last: Number(await value.getAttribute('aria-valuemax')),
    name: async () => (await page.locator('[data-model-picker-view-toggle]').first().innerText()).replace(/\s+/g, ' ').trim(),
    async go(target) {
      for (let now = await position(); now !== target; now = await position()) {
        const from = now;
        await page.keyboard.press(now < target ? 'ArrowRight' : 'ArrowLeft');
        if (!await waitFor(async () => await position() !== from, 1500, signal, 40)) throw chatError('Không đổi được mức trả lời của ChatGPT.');
      }
      await page.waitForTimeout(80); // the name follows the slider
    },
    async close() {
      await page.keyboard.press('Escape');
      await waitFor(async () => await slider(page).count() === 0, 2000, signal);
    },
  };
}

async function currentLevel(page) {
  const button = levelButton(page);
  await button.waitFor();
  return { instant: await button.getAttribute('data-selected-reasoning-effort') === 'none', name: (await button.innerText()).replace(/\s+/g, ' ').trim() };
}

// The names of every level but Instant. Leaves the account on the level it was on.
async function readLevels(page, signal) {
  await levelButton(page).waitFor();
  const menu = await openLevels(page, signal);
  const before = await menu.position();
  const names = [];
  try {
    for (let step = 1; step <= menu.last; step++) {
      await menu.go(step);
      names.push(await menu.name());
    }
  } finally {
    await menu.go(before);
    await menu.close();
  }
  return names;
}

// level: 'instant', a name from readLevels, or nothing to keep what the window is set to.
async function setLevel(page, level, signal) {
  const matches = async () => {
    const now = await currentLevel(page);
    return level === 'instant' ? now.instant : now.name === level;
  };
  if (!level || await matches()) return;
  const menu = await openLevels(page, signal);
  const before = await menu.position();
  let found = level === 'instant';
  if (found) await menu.go(0);
  for (let step = 1; !found && step <= menu.last; step++) {
    await menu.go(step);
    found = await menu.name() === level;
  }
  if (!found) await menu.go(before);
  await menu.close();
  if (!found) throw chatError('ChatGPT không còn mức trả lời “' + level + '”. Chưa gửi yêu cầu. Mở Cài đặt → Tài khoản → ChatGPT, bấm 3 · Kết nối để đọc lại danh sách rồi chọn mức khác.');
  if (!await waitFor(() => matches().catch(() => false), 4000, signal)) throw chatError('ChatGPT không giữ đúng mức trả lời đã chọn. Chưa gửi yêu cầu; hãy chạy lại.');
}

// ---- One image ----
async function newChat(page, signal) {
  // Loaded afresh unless an empty chat is waiting here that nobody has used since.
  const loadedAt = await prepared.get(page) ?? 0;
  const fresh = Date.now() - loadedAt < 10 * 60_000 && new URL(page.url()).pathname === '/' && await page.locator(turn).count() === 0;
  prepared.delete(page);
  if (!fresh) await openHome(page);
  if (!await checkSignedIn(page, 25_000, signal)) {
    await checkBlocked(page);
    await describe(page);
    await saveState({ chatSignedIn: false });
    await page.bringToFront();
    if (using.size < 2) await disconnect();
    throw setupError('Chưa đăng nhập ChatGPT trong cửa sổ Chrome của TTPQ. Đăng nhập trong cửa sổ đó rồi chạy lại.');
  }
  if (!await waitFor(() => visible(composer(page)), 15_000, signal)) {
    await describe(page);
    throw chatError('Không thấy ô nhập của ChatGPT. Có thể ChatGPT vừa đổi giao diện.');
  }
  // ChatGPT can bring back an unsent draft, pictures included.
  if ((await composer(page).innerText()).trim()) {
    await composer(page).click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
  }
  for (let left = await thumbnails(page).count(); left > 0; left--) {
    await form(page).getByRole('button', { name: /^(remove|xóa|gỡ) /i }).first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(150);
  }
}

async function attach(page, paths, run, signal) {
  // Pictures only; never the input that opens a camera.
  const input = form(page).locator('input[type="file"][accept="image/*"][multiple]:not([capture])').first();
  if (!await input.count()) {
    await describe(page);
    throw chatError('Không thấy chỗ đính kèm ảnh của ChatGPT. Có thể ChatGPT vừa đổi giao diện.');
  }
  await input.setInputFiles(paths); // all at once, so they keep the order the prompt numbers them in
  // A picture that has been uploaded turns into a button, named after the file, that opens it.
  const uploaded = form(page).locator('button[aria-haspopup="dialog"][aria-label^="' + run + '"]');
  if (!await waitFor(async () => {
    await checkBlocked(page);
    const refused = form(page).locator('[role="alert"][aria-label^="' + run + '"]').first();
    if (await refused.count()) {
      throw chatError('ChatGPT từ chối ảnh đính kèm (' + (await refused.innerText().catch(() => '')).trim().slice(0, 120) + '). Chưa gửi yêu cầu.');
    }
    return await uploaded.count() >= paths.length;
  }, 60_000, signal, 150)) {
    await describe(page);
    throw chatError('ChatGPT chỉ nhận ' + await uploaded.count() + '/' + paths.length + ' ảnh đính kèm. Chưa gửi yêu cầu.');
  }
  const names = await uploaded.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
  if (names.some((name, index) => !new RegExp('^' + run + '-' + (index + 1) + '(?!\\d)').test(name))) {
    throw chatError('ChatGPT xếp sai thứ tự ảnh đính kèm. Chưa gửi yêu cầu.');
  }
}

// What the only turn of this chat shows now. The user's own pictures are outside the gallery.
const readChat = page => page.evaluate(selector => {
  const turn = [...document.querySelectorAll(selector)].at(-1);
  if (!turn) return null;
  const images = [...turn.querySelectorAll('[data-testid="generated-image-gallery"] img')].filter(image => image.complete && image.naturalWidth > 0);
  const own = turn.querySelector('[data-accepted-prompt-id]')?.innerText ?? '';
  return {
    done: Boolean(turn.querySelector('[data-talvt-turn-state="complete"]')),
    image: images.at(-1)?.src ?? null,
    text: turn.innerText.replace(own, '').replace(/\s+/g, ' ').trim(),
  };
}, turn);

async function waitForImage(page, timeoutMs, signal) {
  let seen = '';
  let since = Date.now();
  const found = await waitFor(async () => {
    await checkBlocked(page);
    if (page.isClosed()) throw new Error('Tab has been closed');
    const chat = await readChat(page).catch(() => null); // the address changes once the chat is saved
    if (!chat) return null;
    const state = JSON.stringify(chat);
    if (state !== seen) {
      seen = state;
      since = Date.now();
    }
    const quiet = Date.now() - since;
    if (!chat.done) return null;
    // The state also reads complete for a moment before the reply starts, hence the long wait without a picture.
    return quiet >= (chat.image ? 400 : 15_000) && chat;
  }, timeoutMs, signal, 200);
  if (found?.image) return found.image;
  await describe(page);
  if (found) throw chatError('ChatGPT không trả ảnh. Phản hồi: ' + (found.text.slice(0, 300) || 'không có nội dung.'));
  throw chatError('ChatGPT không trả ảnh kịp trong 5 phút rưỡi. Ảnh có thể vẫn xuất hiện trong đoạn chat ở cửa sổ Chrome của TTPQ.');
}

// The file behind the picture, as ChatGPT serves it. Photoshop gets PNG or JPG, so WebP is redrawn as PNG.
async function readImage(page, source) {
  const encoded = await page.evaluate(async address => {
    const response = await fetch(address);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    let blob = await response.blob();
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (!(head[0] === 0xff && head[1] === 0xd8) && !(head[0] === 0x89 && head[1] === 0x50)) {
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      blob = await canvas.convertToBlob({ type: 'image/png' });
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }, source);
  const bytes = Buffer.from(encoded, 'base64');
  const head = bytes.subarray(0, 8).toString('hex');
  if (!head.startsWith('ffd8ff') && head !== '89504e470d0a1a0a') throw new Error('tệp không phải PNG/JPG');
  return bytes;
}

// Puts the message together and sends it, once.
async function send(page, { workspace, prompt, images, level, signal, onSlow }) {
  signal?.throwIfAborted();
  await newChat(page, signal);
  if ((await readState()).chatSignedIn !== true) await saveState({ chatSignedIn: true });
  await setLevel(page, level, signal);
  if (!level && !await currentLevel(page).then(now => now.instant, () => true)) onSlow?.();
  if (images.length) {
    const run = 'ttpq-' + randomUUID().slice(0, 8);
    const copies = images.map((path, index) => join(workspace, run + '-' + (index + 1) + extname(path)));
    await Promise.all(images.map((path, index) => copyFile(path, copies[index])));
    await attach(page, copies, run, signal);
  }
  // Enter would send the message, so the prompt goes in as one line.
  const text = ('Generate exactly one image with the image tool, right away. Do not ask questions, do not use code, and do not describe the result. ' +
    prompt).replace(/\s*\n+\s*/g, ' ').trim();
  await composer(page).click();
  await page.keyboard.insertText(text);
  const wanted = text.replace(/\s+/g, '');
  if (!await waitFor(async () => (await composer(page).innerText()).replace(/\s+/g, '') === wanted, 4000, signal)) {
    throw chatError('ChatGPT không nhận đủ mô tả (có thể quá dài). Chưa gửi yêu cầu.');
  }
  if (await thumbnails(page).count() !== images.length) throw chatError('Ô nhập của ChatGPT còn ảnh khác hoặc thiếu ảnh. Chưa gửi yêu cầu; xem cửa sổ Chrome của TTPQ.');
  const button = sendButton(page);
  if (!await waitFor(async () => await visible(button) && await button.isEnabled(), 20_000, signal)) {
    await describe(page);
    throw chatError('ChatGPT chưa cho gửi, có thể đã chạm giới hạn. Xem cửa sổ Chrome của TTPQ.');
  }
  signal?.throwIfAborted();
  await button.click(); // never repeated: a second click would spend another picture
  if (!await waitFor(async () => await page.locator(turn).count() > 0, 20_000)) {
    await checkBlocked(page);
    await describe(page);
    throw chatError('ChatGPT không bắt đầu trả lời. Xem cửa sổ Chrome của TTPQ trước khi chạy lại.');
  }
}

// images: absolute paths inside workspace, in the attachment order the prompt uses.
// onSlow: the window's own choice is not Instant, so the picture will take longer.
export async function chatImage({ workspace, prompt, images, level, signal, onStarted, onSlow }) {
  if (!await hasLibrary()) throw setupError('Chưa thiết lập ChatGPT web. Mở Cài đặt → Tài khoản → ChatGPT → Đăng nhập.');
  const end = Date.now() + 330_000; // the panel gives up after six minutes
  const times = [];
  let mark = Date.now();
  const lap = name => {
    times.push(name + ' ' + ((Date.now() - mark) / 1000).toFixed(1) + 's');
    mark = Date.now();
  };
  let page;
  let finished = false;
  try {
    page = await takeTab(await openChrome(site + '/', setupError, signal));
    page.setDefaultTimeout(15_000);
    lap('kết nối');
    await compose(() => {
      lap('chờ lượt gửi');
      return send(page, { workspace, prompt, images, level, signal, onSlow });
    });
    lap('gửi ' + images.length + ' ảnh và mô tả');
    onStarted?.();
    const source = await waitForImage(page, Math.max(10_000, end - Date.now()), signal);
    lap('tạo ảnh');
    const bytes = await readImage(page, source).catch(error => {
      throw chatError('Ảnh đã tạo xong trong đoạn chat ở cửa sổ Chrome của TTPQ nhưng không tải về được: ' + error.message.split('\n')[0]);
    });
    lap('tải về');
    console.log('[TTPQ] ChatGPT web (' + (level || 'theo cửa sổ') + '): ' + times.join(', '));
    finished = true;
    return bytes;
  } catch (error) {
    if (signal?.aborted) {
      if (page && await page.locator(turn).count().catch(() => 0)) await stopButton(page).click({ timeout: 1500 }).catch(() => {});
      throw signal.reason;
    }
    if ('needsChatLogin' in error) throw error; // already explained
    if (page?.isClosed() || /has been closed|Target closed/i.test(error.message)) {
      throw chatError('Tab ChatGPT hoặc cửa sổ Chrome của TTPQ đã bị đóng khi đang tạo ảnh. Chạy lại để Connector tự mở; ảnh có thể vẫn nằm trong lịch sử ChatGPT.');
    }
    if (error.name === 'TimeoutError') {
      throw chatError('ChatGPT không phản hồi như mong đợi, có thể vừa đổi giao diện. Chi tiết: ' + error.message.split('\n')[0]);
    }
    throw error;
  } finally {
    // After a failure the tab stays as it is, for the user to look at.
    if (page) releaseTab(page, finished);
  }
}
