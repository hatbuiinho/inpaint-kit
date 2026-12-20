// Talks to TTPQ Connector through its folder, like the Photoshop panel does: one folder per job,
// request.json + ready going in, response.json coming back.
const fs = require('fs');
const os = require('os');
const { shell } = require('uxp');

const url = path => 'file:' + path;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const defaultRoot = () => os.homedir().replace(/[\\/]$/, '') + '/TTPQ AI Studio Connection';

// Every Connector that is running, the one heard from last first.
async function sessions(root) {
  let names;
  try {
    names = await fs.readdir(url(root));
  } catch {
    throw new Error('Chưa thấy TTPQ Connector. Hãy mở Connector rồi thử lại.');
  }
  const found = [];
  for (const name of names.filter(item => /^session-/.test(item))) {
    try {
      const beat = Number(fs.readFileSync(url(`${root}/${name}/heartbeat`), 'utf-8'));
      if (Date.now() - beat < 10_000) found.push({ path: `${root}/${name}`, beat });
    } catch {
      // A session that is starting or already gone.
    }
  }
  if (!found.length) throw new Error('TTPQ Connector chưa chạy. Hãy mở Connector rồi thử lại.');
  return found.sort((a, b) => b.beat - a.beat).map(({ path }) => path);
}

const findSession = async root => (await sessions(root))[0];
const running = root => sessions(root).catch(() => []);

// Jobs that are waiting or at work, also those of the Photoshop panel.
async function countJobs(root = defaultRoot()) {
  let count = 0;
  for (const session of await running(root)) {
    try {
      for (const job of (await fs.readdir(url(session))).filter(name => /^job-/.test(name))) {
        const names = await fs.readdir(url(`${session}/${job}`));
        if (names.includes('ready') && !names.includes('response.json')) count++;
      }
    } catch {
      // Finished while looking.
    }
  }
  return count;
}

// The same sign "Dừng" of the Connector app gives; it removes its folder when it is done.
async function stop(root = defaultRoot()) {
  for (const session of await running(root)) {
    try { fs.writeFileSync(url(session + '/stop'), '', 'utf-8'); } catch { /* gone already */ }
  }
  const deadline = Date.now() + 30_000;
  while ((await running(root)).length) {
    if (Date.now() > deadline) throw new Error('Connector chưa dừng sau 30 giây. Xem connector.log trong thư mục “TTPQ AI Studio Connection”.');
    await pause(300);
  }
}

const copy = (from, to) => fs.writeFileSync(url(to), new Uint8Array(fs.readFileSync(url(from))));

// Starts the Connector that ran last on this computer; it writes its place into connector.json.
async function open(root = defaultRoot()) {
  let info;
  try {
    info = JSON.parse(fs.readFileSync(url(root + '/connector.json'), 'utf-8'));
  } catch {
    throw new Error('Chưa từng chạy Connector trên máy này. Hãy mở TTPQ Connector một lần; lần sau panel tự mở được.');
  }
  const target = info.macApp || info.windowsLauncher;
  if (!target) throw new Error('Chưa biết Connector nằm ở đâu. Hãy mở TTPQ Connector một lần; lần sau panel tự mở được.');
  const failure = await shell.openPath(target, 'Mở TTPQ Connector để chia trang bằng AI');
  if (failure) throw new Error('Không mở được Connector: ' + failure);
}

async function waitForSession({ root = defaultRoot(), previous, timeoutMs = 180_000, isCancelled = () => false } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isCancelled()) throw new Error('Đã hủy.');
    try {
      const session = await findSession(root);
      if (session !== previous) return session;
    } catch {
      // Not up yet.
    }
    await pause(1000);
  }
  throw new Error('Connector chưa sẵn sàng sau 3 phút. Xem connector.log trong thư mục “TTPQ AI Studio Connection”.');
}

// Trying the next picture would end the same way.
const hopeless = /giới hạn|hạn mức|quota|limit|Connector đã dừng|không phản hồi/i;
const failure = (message, reply = {}) => Object.assign(new Error(message), { stop: Boolean(reply.needsLogin || reply.needsFlowLogin) || hopeless.test(message) });

// files: { name in the job: path to read }; keep: { name of a result: path to write it to }.
// onStage: called with how far a picture is: '' (in the queue), connecting, sending, submitted (being
// drawn), saving, or wait-… for what the user has to do in the Chrome window (see flow.mjs).
const stages = ['restarting', 'installing', 'downloading', 'saving', 'submitted', 'sending', 'connecting'];
async function send(payload, { root = defaultRoot(), timeoutMs = 21 * 60_000, isCancelled = () => false, files = {}, keep = {}, onStage = () => {} } = {}) {
  const session = await findSession(root);
  const job = `${session}/job-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await fs.mkdir(url(job));
  for (const [name, path] of Object.entries(files)) copy(path, `${job}/${name}`);
  fs.writeFileSync(url(job + '/request.json'), JSON.stringify(payload), 'utf-8');
  fs.writeFileSync(url(job + '/ready'), 'ready', 'utf-8');
  const deadline = Date.now() + timeoutMs;
  let cancelled = false;
  let stage = null;
  for (;;) {
    let names;
    try {
      names = await fs.readdir(url(job));
    } catch {
      throw failure('Connector đã dừng giữa chừng. Hãy mở lại Connector rồi thử lại.');
    }
    const now = names.find(name => name.startsWith('wait-')) || stages.find(name => names.includes(name)) || '';
    if (now !== stage) { stage = now; onStage(now); }
    if (names.includes('response.json')) {
      const reply = JSON.parse(fs.readFileSync(url(job + '/response.json'), 'utf-8'));
      if (!cancelled && !reply.error) for (const [name, path] of Object.entries(keep)) copy(`${job}/${name}`, path);
      await remove(job, names);
      if (cancelled) throw new Error('Đã hủy.');
      if (reply.error) throw failure(explain(reply, payload), reply);
      return reply;
    }
    if (!cancelled && (isCancelled() || Date.now() > deadline)) {
      cancelled = true;
      fs.writeFileSync(url(job + '/cancel'), 'cancel', 'utf-8');
      if (Date.now() > deadline) throw failure('Connector không phản hồi. Hãy thử lại.');
    }
    await pause(500);
  }
}

// A Connector from before this plugin treats the job as a picture without a prompt.
function explain(reply, payload) {
  if (payload.type === 'layout-plan' && reply.error === 'Prompt hoặc ảnh không hợp lệ.') {
    return 'Connector đang chạy là bản cũ, chưa biết chia trang. Bấm Dừng ở đầu panel rồi mở lại.';
  }
  if (payload.type === 'script-translate' && reply.error === 'Prompt hoặc ảnh không hợp lệ.') {
    return 'Connector đang chạy là bản cũ, chưa biết dịch. Bấm Dừng ở đầu panel rồi mở lại.';
  }
  if (reply.needsFlowLogin) return 'Google Flow chưa sẵn sàng. Mở Cài đặt › Tạo ảnh rồi làm 3 bước thiết lập Flow.\n' + reply.error;
  return reply.needsLogin ? reply.error + ' Hãy đăng nhập ChatGPT trong Cài đặt của panel Photoshop.' : reply.error;
}

async function remove(job, names) {
  try {
    for (const name of names) await fs.unlink(url(job + '/' + name));
    await fs.rmdir(url(job));
  } catch {
    // The Connector clears its session folder when it stops.
  }
}

module.exports = { send, open, stop, countJobs, waitForSession, findSession, defaultRoot };
