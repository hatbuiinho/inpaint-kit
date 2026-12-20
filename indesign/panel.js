const fs = require('fs');
const { storage, shell, versions } = require('uxp');
const { pairScripts } = require('./script-text.js');
const { layouts, isDark, textHeight, checkPlan, keep, ownPage, leadSide, isCalm, isPair, pairLayouts, cardIds, dropCard, scenesOf, pairUp, capacityOf, setLayout, draftPlan, wideCard } = require('./plan.js');
const accounts = require('./account.js');
const patience = require('./patience.js');
const { arrange } = require('./arrange.js');
const engine = require('./engine.js');
const connector = require('./connector.js');
const chapters = require('./chapter.js');
const draw = require('./draw.js');
const styles = require('./styles.js');
const { englishPath, freePath, finishedChapters, scriptFile, readParagraphs } = require('./translate.js');
const board = require('./storyboard.js');
const { pictureCode, chapterLabel, chapterCode, readChapter, readCode, chapterInName, findChapters, readBook, bookWarning } = require('./volume.js');

const byId = id => document.getElementById(id);
const storeKey = 'ttpq-layout';
const layoutIds = Object.keys(layouts);
const fields = ['volume', 'chapter', 'target', 'wish', 'first'];
const buttons = ['check-pictures', 'translate', 'open-en', 'number-one', 'pick-book', 'number', 'pick-vi', 'pick-en', 'pick-folder', 'pick-book-folder', 'pick-book-file', 'clear-book', 'pick-board', 'clear-board', 'key-auto', 'key-yes', 'key-no', 'primary', 'second', 'connect', 'stop-connector', 'open-folder', 'open-file', 'new-chapter', 'export-plan', 'pack', 'brain-codex', 'brain-claude', 'painter-codex', 'painter-flow', 'pick-profiles', 'shared-profiles'];
buttons.push('claude-install', 'claude-login', 'claude-info');
buttons.push('update-check', 'update-install', 'update-open-ccx', 'update-releases');
let claudeStatus = null;

// paths are kept between sessions; script and heights are read again from the files.
// chapter: the folder of built pages this plan belongs to, { folder, code, savedAt, savedBy }, or null.
// desk: the folder of a chapter that is not laid out yet, { folder, code, savedAt, savedBy, planned }, or null.
// board: the storyboard, { name, cards } with the paragraphs they belong to, or null.
// key: what the team says about a key chapter (auto, yes, no); verdict: what the AI answered.
const state = {
  paths: { vi: '', en: '', folder: '', book: '' }, script: null, heights: null, spreads: [], links: [], verdict: null, key: 'auto', source: '', brain: 'codex', model: '', effort: '', claudeModel: '', claudeEffort: '', painter: 'codex', flowSize: '2k', asideNotes: true, preset: '', profiles: '', text: '', chapter: null, desk: null, board: null,
};
const weightNames = { 'then-chot': 'Then chốt' }; // the only weight worth a mark in the list
let busy = false;
let cancelled = false;
let waitingOnAI = false; // busy, but InDesign is free to be looked at
let opened = -1; // the spread whose details are shown
let choosing = -1; // the built spread whose templates are shown
let readAll = false; // the text of the open spread is shown in full
let asking = null; // a question in the status line: { text, bad } to put back, { yes, no, action }
let waiting = null; // the saved plan while it could not be shown yet; save() must not write over it
let editing = true; // the script card is open
let work = []; // the chapters at work, as chapter.js finds them
let allDrafts = false; // the older drafts are in the list too
let listing = null; // the list opened or closed by the user; null: open while there is no plan
let book = null; // the chapters found for "Ghép tập", with their page ranges once numbered

const code = () => chapterCode(byId('volume').value, byId('chapter').value);
const spreadName = index => `Trang đôi ${index + 1}`;

const told = { text: '', bad: false, note: '', clock: 0 };
function say(text, bad = false) {
  Object.assign(told, { text, bad });
  const all = [text, told.note].filter(Boolean).join('\n');
  byId('status').textContent = all;
  byId('status').className = bad ? 'bad' : '';
  show('status', Boolean(all));
}

// A word beside what the running work says of itself, gone after a while.
function remark(text) {
  clearTimeout(told.clock);
  told.note = text;
  told.clock = setTimeout(() => { told.note = ''; say(told.text, told.bad); }, 6000);
  say(told.text, told.bad);
}

function show(id, visible) {
  byId(id).classList[visible ? 'remove' : 'add']('hide');
}

// Buttons are divs, as in the Photoshop panel: the native ones have wide padding and wrap their text.
function enable(node, value) {
  if (node.tagName.toLowerCase() === 'sp-button') node.disabled = !value;
  else node.setAttribute('aria-disabled', value ? 'false' : 'true');
}

function onPress(node, action) {
  node.addEventListener('click', event => {
    event.stopPropagation();
    if (node.getAttribute('aria-disabled') !== 'true') action();
  });
  node.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && node.getAttribute('aria-disabled') !== 'true') { event.preventDefault(); event.stopPropagation(); action(); }
  });
}

const valuesOf = () => Object.fromEntries(fields.map(id => [id, byId(id).value || '']));

function save() {
  saveChapter();
  const { paths, spreads, links, verdict, key, source, text, chapter, desk, board: cards } = waiting ? { text: '', chapter: null, ...waiting } : state;
  localStorage.setItem(storeKey, JSON.stringify({ paths, values: valuesOf(), spreads, links, verdict, key, source, text, brain: state.brain, model: state.model, effort: state.effort, claudeModel: state.claudeModel, claudeEffort: state.claudeEffort, painter: state.painter, flowSize: state.flowSize, asideNotes: state.asideNotes, preset: state.preset, profiles: state.profiles, chapter, desk, board: cards }));
  showWorkHead();
}

// What another person needs to go on with this plan.
function planContent() {
  const { wish, target } = valuesOf();
  const [vi, en] = state.script ? state.text.split('\u0000') : [readText(state.paths.vi), state.paths.en ? readText(state.paths.en) : ''];
  const place = state.chapter || state.desk;
  return {
    code: place ? place.code : code(), title: state.script ? state.script.title : { vi: readParagraphs(vi).title, en: '' }, key: state.key, verdict: state.verdict, wish, target,
    script: { vi, en, viName: chapters.baseName(state.paths.vi), enName: chapters.baseName(state.paths.en) }, spreads: state.spreads, links: state.links, board: state.board,
    work: { book: state.paths.book, preset: state.preset, profiles: state.profiles, opened }, // where this chapter was left
  };
}

// The folder of the chapter holds the plan, always up to date.
function saveChapter() {
  const chapter = state.chapter || state.desk;
  if (waiting || !chapter || chapter.blocked || ((state.chapter || chapter.planned) && !planned())) return;
  try {
    chapter.savedAt = chapters.writeChapter(chapter.folder, state.chapter ? planContent() : { ...planContent(), unbuilt: true }, chapter.savedAt);
    chapter.planned = planned();
    chapter.savedBy = '';
  } catch (error) {
    chapter.blocked = true; // said once, not after every edit
    setTimeout(() => say(error.message, true), 0);
  }
}

// Gives a chapter that is not laid out its own folder, and names it again when its number changes.
// early: also before there is a plan.
async function keepDesk(early = false) {
  const { folder: parent } = state.paths;
  if (waiting || state.chapter || !parent || !code() || !state.paths.vi || (!planned() && !early && !state.desk)) return;
  if (state.desk && state.desk.blocked) return;
  const sameParent = state.desk && chapters.parentOf(state.desk.folder).normalize('NFC') === chapters.clean(parent).normalize('NFC');
  if (state.desk && state.desk.code === code() && sameParent) return;
  const { script } = planContent();
  const old = state.desk;
  let folder = '';
  if (old && sameParent) {
    const next = chapters.draftPath(parent, code());
    try { await fs.rename('file:' + old.folder, 'file:' + next); folder = next; } catch { /* in use: a new one then */ }
  }
  const renamed = Boolean(folder);
  if (!folder) folder = await chapters.newDraft(parent, code());
  state.desk = { folder, code: code(), savedAt: renamed ? old.savedAt : '', savedBy: '' };
  Object.assign(state.paths, await chapters.writeScripts(folder, script));
  save();
  showPaths();
  showStep();
  if (planned()) render();
  await showWork();
}

function showPaths() {
  show('translate', Boolean(state.paths.vi));
  show('open-en', Boolean(state.paths.en));
  byId('translate').textContent = state.paths.en ? 'Dịch lại bằng AI' : 'Dịch sang tiếng Anh bằng AI';
  show('clear-book', Boolean(state.paths.book));
  show('clear-board', Boolean(state.board));
  byId('board-name').textContent = state.board ? state.board.name : 'Chưa chọn file Word .docx';
  byId('board-name').setAttribute('title', state.board ? state.board.name : '');
  byId('board-name').className = 'grow cut' + (state.board ? '' : ' empty');
  byId('board-tag').className = 'tag' + (state.board ? ' set' : '');
  for (const key of ['vi', 'en', 'folder', 'book']) {
    const name = state.paths[key].split(/[\\/]/).pop();
    byId(key + '-name').textContent = name || { vi: 'Chưa chọn file .txt', en: 'Chưa chọn file .txt', folder: 'Chưa chọn thư mục', book: 'Chưa chọn' }[key];
    byId(key + '-name').className = 'grow cut' + (name ? '' : ' empty');
    byId(key + '-name').setAttribute('title', state.paths[key]);
    byId(key + '-tag').className = 'tag' + (name ? ' set' : '');
  }
}

// What the panel offers next: plan first, then build.
function showStep() {
  const planned = Boolean(state.script && state.spreads.length);
  show('plan-view', planned);
  show('setup-toggle', planned);
  show('setup-summary', planned && !editing);
  show('setup', !planned || editing);
  byId('setup-toggle').textContent = editing ? 'Thu gọn' : 'Sửa';
  showCode();
  showKey();
  byId('setup-summary').textContent = [code() || 'Chưa có số tập, số chương',
    state.paths.folder ? '' : 'chưa chọn nơi lưu'].filter(Boolean).join(' · ');
  const redo = changedSpreads();
  byId('primary').setAttribute('title', asking || !state.chapter ? '' : redo.inPlace ? 'Chỉ dàn lại các trang đã đổi, ngay trong file InDesign này' : 'Dựng lại cả chương vào thư mục mới, tranh đã vẽ được mang sang');
  byId('primary').textContent = asking ? asking.yes : planned ? (state.chapter ? (redo.inPlace ? `Dàn lại ${redo.list.length} trang đã đổi` : 'Dàn lại cả chương') : 'Dàn trang') : waiting ? 'Mở lại kế hoạch' : 'Chia trang bằng AI';
  show('pack', Boolean(state.chapter));
  byId('second').textContent = asking ? asking.no : planned || waiting ? 'Chia lại' : 'Chia nháp';
  byId('second').setAttribute('title', asking ? '' : planned ? 'AI chia lại cả chương' : 'Chia theo độ dài chữ, không dùng AI');
}

function showKey() {
  for (const id of ['auto', 'yes', 'no']) byId('key-' + id).className = 'btn' + (id === 'no' ? ' last' : '') + (state.key === id ? ' on' : '');
  const { verdict } = state;
  byId('plan-key').textContent = verdict ? `${verdict.decided ? 'Cả nhóm chọn' : 'AI đề xuất'}: ${verdict.key ? 'chương trọng điểm' : 'không phải chương trọng điểm'}. ${verdict.reason}` : '';
  show('plan-key', Boolean(verdict));
}

function showCode() {
  const named = chapterInName(state.paths.vi.split(/[\\/]/).pop());
  const other = code() && named && chapterCode(byId('volume').value, named) !== code();
  byId('code').textContent = other ? `Mã chương: ${code()}, nhưng tên file kịch bản là chương ${named}. Hãy xem lại số chương.`
    : code() ? `Mã chương: ${code()}. Hình trong chương: ${pictureCode(code(), 1)}, ${pictureCode(code(), 2)}…` : 'Điền số tập và số chương. Tập 54 chương 1 là T54_C1, hình đầu là T54_C1.01.';
  byId('code').className = other ? 'sub warning' : 'sub';
}

function setBusy(value) {
  busy = value;
  waitingOnAI = false;
  for (const id of buttons) enable(byId(id), !value);
  if (!value) show('cancel', false);
  show('second', byId('cancel').classList.contains('hide'));
}

function allowCancel() {
  cancelled = false;
  waitingOnAI = true;
  enable(byId('cancel'), true);
  show('cancel', true);
  show('second', false);
}

// Runs one action at a time and shows what went wrong.
const stillBusy = () => remark(waitingOnAI ? 'Panel làm mỗi lúc một việc. Đợi việc này xong, hoặc bấm Hủy, rồi bấm lại.' : 'InDesign đang bận. Đợi việc này xong rồi bấm lại.');
async function run(work) {
  if (busy) { stillBusy(); return; }
  setBusy(true);
  try {
    await work();
  } catch (error) {
    console.error(error);
    if (/chưa nối được với InDesign/.test(error.message || '')) cannotReach(error.message);
    else say(patience.explain(error), true);
  } finally {
    setBusy(false);
  }
}

// Only looks at something and changes nothing, so it need not wait for a drawing. work() returns what to say.
async function justLook(work) {
  if (!busy) { await run(async () => say(await work())); return; }
  if (!waitingOnAI) { stillBusy(); return; }
  try {
    remark(await work());
  } catch (error) {
    console.error(error);
    remark(patience.explain(error));
  }
}

// ---- Connector ----

const effortNames = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'X-High', max: 'Max', ultra: 'Ultra' };
const effortName = id => effortNames[id] || id;
// state: searching | off | starting | stopping | checking | ready | login | old | failed
const connection = { state: 'searching', session: '', status: null, error: '' };
let checking = null;

function showConnection() {
  const { state: now, status, error } = connection;
  const [text, tone, action, note] = {
    searching: ['Đang tìm Connector…', '', ''],
    off: ['Connector chưa chạy', 'warn', 'Mở Connector'],
    starting: ['Đang mở Connector…', '', ''],
    stopping: ['Đang dừng Connector…', '', ''],
    checking: ['Đang kiểm tra tài khoản…', '', ''],
    ready: ['', 'good', ''],
    login: ['Chưa đăng nhập ChatGPT', 'warn', 'Kiểm tra lại', 'Đăng nhập trong Cài đặt của panel Photoshop, rồi bấm Kiểm tra lại.'],
    old: ['Connector bản cũ', 'warn', 'Cập nhật', 'Dừng và mở lại không tự cập nhật Connector.'],
    failed: ['Chưa kiểm tra được Connector', 'warn', 'Kiểm tra lại', error],
  }[now];
  const models = (status && status.models) || [];
  showModels(models);
  const model = models.find(item => state.model ? item.id === state.model : item.isDefault);
  const claude = status?.claudeOptions;
  const claudeModel = claude?.models.find(option => option.id === state.claudeModel)?.label;
  const thinker = state.brain === 'claude' ? ['Claude', claudeModel, effortName(state.claudeEffort)].filter(Boolean).join(' · ') : 'Codex' + (model ? ' · ' + (model.label || model.id) + ' · ' + effortName(state.effort || usualEffort(model)) : '');
  const artist = state.painter === 'flow' ? 'Flow ' + flowSizeName() : 'Codex';
  const independent = state.brain === 'claude' && state.painter === 'flow' && now === 'login' && status?.claudeBrain;
  byId('connection').textContent = (independent ? '' : text) || 'Suy nghĩ: ' + thinker + ' · Ảnh: ' + artist;
  byId('dot').className = independent ? 'good' : tone;
  byId('connect').textContent = action;
  show('connect', Boolean(action));
  byId('connection-note').textContent = note || '';
  show('connection-note', Boolean(note) && !independent);
  show('stop-connector', ['ready', 'login', 'old', 'failed'].includes(now));
  for (const id of ['codex', 'claude']) {
    const button = byId('brain-' + id);
    button.className = 'btn' + (id === 'claude' ? ' last' : '') + (state.brain === id ? ' on' : '');
    button.setAttribute('aria-pressed', String(state.brain === id));
  }
  show('brain-codex-settings', state.brain === 'codex');
  show('brain-claude-settings', state.brain === 'claude');
  fillDropdown('claudeModel', [['', 'Tự động'], ...(claude?.models.map(({ id, label }) => [id, label]) || [])], state.claudeModel);
  fillDropdown('claudeEffort', [['', 'Tự động'], ...(claude?.efforts.map(id => [id, effortName(id)]) || [])], state.claudeEffort);
  byId('claudeModel').disabled = byId('claudeEffort').disabled = !claude;
  byId('model-note').textContent = state.brain === 'claude'
    ? status && !claude ? 'Cập nhật Connector để chọn model và effort cho Claude.'
      : 'Tự động dùng mặc định của Claude Code. Effort thực tế tùy model và giới hạn tài khoản.'
    : (models.length ? '' : 'Danh sách model hiện khi Codex đã đăng nhập. ') +
      'Dùng để chia trang, dịch, nghĩ ý tưởng, viết prompt và soát tranh. Không đổi model tạo ảnh.';
  showClaudeSetup();
  if (settingsOpen() && settingsTab === 'update') showUpdates();
}

function showClaudeSetup() {
  show('claude-setup', state.brain === 'claude');
  byId('claude-status').textContent = connection.status && !connection.status.claudeSetup
    ? 'Cập nhật Connector để cài và đăng nhập từ panel.'
    : !claudeStatus ? 'Chưa kiểm tra Claude Code.'
      : !claudeStatus.installed ? 'Chưa cài Claude Code.'
        : !claudeStatus.authAvailable ? 'Bản Claude Code hiện tại không hỗ trợ kiểm tra đăng nhập. Hãy cài bản mới.'
          : claudeStatus.signedIn ? 'Claude Code đã đăng nhập.' : 'Đã cài Claude Code, chưa đăng nhập.';
  byId('claude-install').textContent = claudeStatus?.installed ? 'Cập nhật Claude Code' : 'Cài Claude Code';
  show('claude-install', !claudeStatus?.authAvailable);
  show('claude-login', !claudeStatus || claudeStatus.authAvailable && !claudeStatus.signedIn);
}

const claudeStep = type => run(async () => {
  allowCancel();
  await needConnector();
  if (!connection.status?.claudeSetup) throw new Error('Cập nhật Connector để cài và đăng nhập Claude Code từ panel.');
  const messages = {
    'claude-info': 'Đang kiểm tra Claude Code…',
    'claude-install': 'Đang tải và cài Claude Code…',
    'claude-login': 'Hoàn tất đăng nhập Anthropic trong trình duyệt đang mở…',
  };
  say(messages[type]);
  claudeStatus = await connector.send({ type }, { timeoutMs: 7 * 60_000, isCancelled: () => cancelled });
  showClaudeSetup();
  say(byId('claude-status').textContent);
});

const usualEffort = model => !model || model.efforts.includes('medium') ? 'medium' : model.defaultEffort;

function setConnection(now, more) {
  Object.assign(connection, { state: now, error: '' }, more);
  showConnection();
  if (more && more.status) accountRead = Date.now();
  if (settingsOpen() && settingsTab === 'account') showAccount();
  if (now === 'ready' || now === 'login') drawing.makeSmalls();
}

function fillDropdown(id, options, current) {
  const menu = byId(id).querySelector('sp-menu');
  menu.innerHTML = '';
  options.forEach(([value, label]) => {
    const item = element('sp-menu-item', '', label);
    if (value === current) item.setAttribute('selected', '');
    menu.appendChild(item);
  });
  byId(id).choices = options.map(([value]) => value);
  byId(id).selectedIndex = Math.max(0, options.findIndex(([value]) => value === current));
}

// The list comes from the account. Until it is known, a saved choice stays as it is.
function showModels(models) {
  const known = models.length > 0;
  if (known && state.model && !models.some(model => model.id === state.model)) { state.model = ''; state.effort = ''; save(); }
  const usual = models.find(model => model.isDefault);
  const chosen = state.model ? models.find(model => model.id === state.model) : usual;
  if (known && state.effort && !(chosen && chosen.efforts.includes(state.effort))) { state.effort = ''; save(); }
  fillDropdown('model', [['', 'Tự động' + (usual ? ` (${usual.label || usual.id})` : '')],
    ...(known ? models.map(model => [model.id, model.label || model.id]) : state.model ? [[state.model, state.model]] : [])], state.model);
  fillDropdown('effort', [['', `Tự động (${effortName(usualEffort(chosen))})`],
    ...(chosen ? chosen.efforts : state.effort ? [state.effort] : []).map(id => [id, effortName(id)])], state.effort);
  byId('model').disabled = byId('effort').disabled = !known;
}

// Asks a running Connector once what it can do and who is signed in.
function checkSession(session) {
  if (checking) return checking;
  setConnection('checking', { session, status: null });
  checking = connector.send({ type: 'status' }, { timeoutMs: 60_000 }).then(
    status => setConnection(!status.staging || !status.arranging || !status.pairing || !status.moving || !status.leading || !status.melting || !status.small || !status.folding || !status.siding || !status.roomy || !status.cornering ? 'old' : status.auth === 'chatgpt' ? 'ready' : 'login', { status }),
    error => setConnection('failed', { error: error.message }),
  ).then(() => { checking = null; });
  return checking;
}

async function watchConnection() {
  try {
    if (!checking && connection.state !== 'stopping') {
      const session = await connector.findSession(connector.defaultRoot());
      if (session !== connection.session) await checkSession(session);
    }
  } catch {
    if (!['starting', 'stopping', 'off'].includes(connection.state)) setConnection('off', { session: '', status: null });
  }
  setTimeout(watchConnection, 3000);
}

// Starts the Connector when needed. Each provider checks its own sign-in.
async function needConnector({ forUpdate = false } = {}) {
  let session;
  try {
    session = await connector.findSession(connector.defaultRoot());
  } catch {
    setConnection('starting', { session: '', status: null });
    say('Đang mở Connector… lần đầu có thể mất 1–2 phút để tải Codex.');
    try {
      await connector.open();
      session = await connector.waitForSession({ isCancelled: () => cancelled });
    } catch (error) {
      setConnection('off');
      throw error;
    }
  }
  if (checking) await checking;
  if (session !== connection.session || connection.state !== 'ready') await checkSession(session);
  if (connection.state === 'failed') throw new Error('Chưa kiểm tra được Connector: ' + connection.error);
  if (cancelled) throw new Error('Đã hủy.');
  if (forUpdate) return session;
  if (state.brain === 'claude' && connection.status && !connection.status.claudeOptions &&
      (state.claudeModel || state.claudeEffort)) {
    throw new Error('Cập nhật Connector để áp dụng model và effort đã chọn cho Claude.');
  }
  if (state.brain === 'claude' && connection.status && !connection.status.claudeBrain) {
    throw new Error('Connector chưa hỗ trợ Claude. Cập nhật và mở lại Connector rồi thử lại.');
  }
  if (connection.state === 'old') throw new Error('Connector đang chạy là bản cũ. Mở Cài đặt › Cập nhật để cập nhật Connector.');
  return session;
}

// ---- Who paints: Codex, or Google Flow in a Chrome window of its own, as in the Photoshop panel ----

const flowSizes = [['fast', '⚡ 1K', 'Nhanh nhất'], ['1k', '1K', 'Nghĩ kỹ hơn, ảnh 1K'], ['2k', '2K', 'Nét nhất, cần gói Google AI. Nên dùng cho tranh in']];
const flowSizeName = () => flowSizes.find(([id]) => id === state.flowSize)[1];
let flow = null; // what the Connector last said: { chrome, allowed, signedIn }

const chosenModel = () => state.brain === 'claude'
  ? { brain: 'claude', model: state.claudeModel || undefined, effort: state.claudeEffort || undefined }
  : { model: state.model || undefined, effort: state.effort || undefined };

const painter = () => (state.painter === 'flow'
  ? { provider: 'flow', size: state.flowSize === '2k' ? '2k' : '1k', thinking: state.flowSize === 'fast' ? 'low' : 'medium' } : {});

// Returns how many pictures can be drawn at once. Stops here when Flow has not been set up.
async function needPainter() {
  if (state.painter === 'codex' && connection.state === 'login') {
    throw new Error('Tạo ảnh bằng Codex cần đăng nhập ChatGPT trong Cài đặt của panel Photoshop. Bạn cũng có thể chọn Flow.');
  }
  if (state.painter === 'flow') {
    flow = await connector.send({ type: 'flow-info' }, { timeoutMs: 60_000, isCancelled: () => cancelled });
    showPainter();
    if (!flow.signedIn) {
      openSettings('paint');
      throw new Error(flow.chrome ? 'Google Flow chưa sẵn sàng. Làm 3 bước thiết lập Flow ở đây, rồi vẽ lại.' : 'Google Flow cần Google Chrome. Cài Chrome rồi thử lại.');
    }
  }
  return connection.status.pictureLimits[state.painter] || 1;
}

// ---- Cài đặt: in the place of the form, as in the Photoshop panel. Work in progress goes on below it. ----

const settingsTabs = ['model', 'paint', 'library', 'account', 'update'];
let settingsTab = 'model';
const panelVersion = versions?.plugin || '';
const releasesPage = 'https://github.com/hatbuiinho/inpaint-kit/releases';
let updateInfo = null;
let updateText = '';
let editingStyle = null; // the preset in the editor: its id, or '' for a new one
const settingsOpen = () => document.body.classList.contains('settings-open');

function showTab(tab) {
  settingsTab = tab;
  for (const id of settingsTabs) {
    show('page-' + id, id === tab);
    byId('tab-' + id).className = 'btn' + (id === tab ? ' on' : '');
  }
  byId('settings-pages').scrollTop = 0;
  if (tab === 'account') { showAccount(); if (Date.now() - accountRead > 60_000) readAccount(); }
  if (tab === 'update') {
    showUpdates();
    if (!updateInfo && !busy && connection.status?.indesignUpdates) checkInDesignUpdate(false);
  }
}

function showUpdates() {
  const connectorVersion = connection.status?.connectorVersion || updateInfo?.connectorVersion;
  byId('update-versions').textContent = [
    'Panel đang chạy: ' + (panelVersion || 'không rõ'),
    'Connector: ' + (connectorVersion || 'chưa kết nối'),
    ...(updateInfo?.latest ? ['Panel mới nhất: ' + updateInfo.latest] : []),
  ].join(' · ');
  const supported = connection.status?.indesignUpdates;
  const available = supported && updateInfo && !updateInfo.blocker && !updateInfo.checkError &&
    (updateInfo.needsConnector || updateInfo.newer && !updateInfo.pendingVersion);
  show('update-install', Boolean(available));
  show('update-open-ccx', Boolean(updateInfo?.manualCcx));
  byId('update-install').textContent = updateInfo?.needsConnector ? 'Cập nhật Connector' : 'Cập nhật panel';
  byId('update-status').textContent = updateText ||
    (connection.status && !supported ? 'Connector này chưa hỗ trợ cập nhật InDesign từ panel. Mở trang tải để cài Connector mới.'
      : !updateInfo ? 'Chưa kiểm tra bản phát hành.'
        : updateInfo.checkError || updateInfo.blocker ||
          (updateInfo.needsConnector ? 'Panel cần Connector ' + updateInfo.minConnector + ' trở lên.'
            : updateInfo.pendingVersion ? 'Adobe đã cài panel ' + updateInfo.pendingVersion + '. Lưu tài liệu, thoát InDesign rồi mở lại.'
              : updateInfo.manualCcx ? 'Đã tải gói. Mở bộ cài .ccx để cài qua Creative Cloud.'
                : !updateInfo.latest ? 'Bản phát hành hiện tại chưa có gói InDesign.'
                  : updateInfo.newer ? 'Có bản panel mới.' : 'Panel đang chạy là bản mới nhất.'));
}

const updateRequest = (type, extra, timeoutMs) => connector.send({ type, version: panelVersion, ...extra }, {
  timeoutMs, isCancelled: () => cancelled,
  onStage: stage => {
    const messages = { downloading: 'Đang tải gói cập nhật…', installing: 'Đang cài đặt…', restarting: 'Đang khởi động lại Connector…' };
    if (messages[stage]) { updateText = messages[stage]; showUpdates(); }
  },
});

function inDesignUpdateTask(work) {
  return run(async () => {
    allowCancel();
    updateText = 'Đang kiểm tra bản phát hành…';
    showUpdates();
    try {
      const session = await needConnector({ forUpdate: true });
      if (!connection.status?.indesignUpdates) return;
      await work(session);
    } finally {
      updateText = '';
      showUpdates();
    }
  });
}

const checkInDesignUpdate = force => inDesignUpdateTask(async () => {
  updateInfo = await updateRequest('indesign-update-info', { force }, 60_000);
});

const installInDesignUpdate = () => inDesignUpdateTask(async previous => {
  let result = await updateRequest('indesign-update', {}, 15 * 60_000);
  if (result.connectorUpdated) {
    updateText = 'Đang khởi động lại Connector…';
    showUpdates();
    const session = await connector.waitForSession({ previous, isCancelled: () => cancelled });
    if (checking) await checking;
    await checkSession(session);
    if (!connection.status?.indesignUpdates || connection.status.connectorVersion !== result.version) {
      throw new Error('Chưa xác nhận được Connector mới. Mở lại Connector rồi kiểm tra bản mới.');
    }
    updateInfo = await updateRequest('indesign-update-info', { force: false }, 60_000);
    if (!updateInfo.newer || updateInfo.pendingVersion) return;
    result = await updateRequest('indesign-update', {}, 15 * 60_000);
  }
  updateInfo = { ...updateInfo, manualCcx: result.manualCcx, pendingVersion: result.pendingRestart ? result.version : null };
});

// What the ChatGPT account has used of Codex, as in the Photoshop panel. It comes with the status of the
// Connector; asked again here, as drawing goes on and changes it.
let accountRead = 0; // when the numbers on show were read
let accountBusy = false;
let accountError = '';

async function readAccount() {
  const { session } = connection;
  if (accountBusy || !session || !connection.status) return;
  accountBusy = true;
  accountError = '';
  showAccount();
  try {
    const { auth, plan, email, workspace, limits } = await connector.send({ type: 'status' }, { timeoutMs: 60_000 });
    if (connection.session === session && connection.status) {
      Object.assign(connection.status, { auth, plan, email, workspace, limits });
      accountRead = Date.now();
    }
  } catch (error) {
    accountError = 'Chưa đọc lại được: ' + error.message;
  } finally {
    accountBusy = false;
    showAccount();
  }
}

function showAccount() {
  const { status } = connection;
  const signedIn = Boolean(status && status.auth === 'chatgpt');
  const limits = signedIn && status.limits && status.limits.windows.length ? status.limits : null;
  const account = signedIn ? [status.email, accounts.planName(status.plan), status.workspace].filter(Boolean).join(' · ') : '';
  byId('account-name').textContent = account;
  byId('account-name').setAttribute('title', account);
  const list = byId('account-limits');
  list.innerHTML = '';
  for (const { name, used, level, reset } of accounts.rows(limits)) {
    const row = element('div', 'limit');
    const head = element('div', 'line');
    head.appendChild(element('span', 'grow', `${name} · đã dùng ${used}%`));
    head.appendChild(element('span', 'sub', reset ? 'đặt lại ' + reset : ''));
    const track = element('div', 'used-track');
    const fill = element('div', 'used-fill ' + level);
    fill.style.width = used + '%';
    track.appendChild(fill);
    row.appendChild(head);
    row.appendChild(track);
    list.appendChild(row);
  }
  const spent = Boolean(limits && limits.allowed === false);
  byId('account-note').className = 'sub' + (spent || accountError ? ' warning' : '');
  byId('account-note').textContent = accountBusy ? 'Đang đọc hạn mức…' : accountError || (!status ? 'Cần Connector đang chạy để xem hạn mức.'
    : !signedIn ? 'Chưa đăng nhập ChatGPT. Đăng nhập trong Cài đặt của panel Photoshop, rồi bấm Làm mới.'
      : !limits ? 'Codex chưa trả về hạn mức. Bấm Làm mới để thử lại.'
        : (spent ? 'Đã hết hạn mức Codex. Chờ tới giờ đặt lại để làm tiếp. ' : '') + 'Các tác vụ chạy bằng Codex dùng chung hạn mức này với panel Photoshop. Claude và Flow dùng tài khoản riêng.'
          + (accountRead ? ' Đọc lúc ' + accounts.clock(accountRead) + '.' : ''));
  enable(byId('account-refresh'), Boolean(status) && !accountBusy);
}

function openSettings(tab = settingsTab) {
  document.body.classList.add('settings-open');
  byId('settings-toggle').className = 'btn quiet on';
  showTab(tab);
  showLibrary(); // also takes what was changed in the Photoshop panel meanwhile
}

function closeSettings() {
  if (!settingsOpen()) return;
  document.body.classList.remove('settings-open');
  byId('settings-toggle').className = 'btn quiet';
  render(); // its text boxes get their height, and the cards what was chosen
}

async function showLibrary() {
  const { presets, choices, profiles, sharedProfiles, count } = await drawing.reload();
  const [chosen] = presets;
  fillDropdown('style', choices.map(({ id, name }) => [id, name]), chosen.id);
  byId('style-text').textContent = chosen.style;
  byId('style-edit').textContent = styles.isOwn(chosen.id) ? 'Sửa preset' : 'Tạo bản sao để sửa';
  byId('profiles-name').textContent = profiles || 'Chưa chọn';
  byId('profiles-name').setAttribute('title', profiles);
  byId('profiles-note').textContent = !profiles ? 'Thư mục có ảnh mỗi nhân vật một file, tên file có tên nhân vật.'
    : `${count ? count + ' ảnh' : 'Không thấy ảnh nào trong thư mục này'}${state.profiles ? '' : ' · theo panel Photoshop'}`;
  byId('profiles-note').className = 'sub' + (profiles && !count ? ' warning' : '');
  show('shared-profiles', Boolean(state.profiles && sharedProfiles && sharedProfiles !== state.profiles));
  return chosen;
}

function countStyle() {
  const { length } = byId('style-words').value.trim();
  byId('style-count').textContent = `${length} / ${styles.maxStyleLength} ký tự`;
  byId('style-count').className = 'sub' + (length > styles.maxStyleLength ? ' warning' : '');
}

function openStyle(id, name, words) {
  editingStyle = id;
  byId('style-name').value = name;
  byId('style-words').value = words;
  show('style-editor', true);
  countStyle();
}
const closeStyle = () => { editingStyle = null; show('style-editor', false); };

// Not through run(): a style may be changed while pictures are being drawn.
async function saveStyle() {
  try {
    state.preset = await styles.save(editingStyle, byId('style-name').value || '', byId('style-words').value || '');
  } catch (error) {
    byId('style-count').textContent = error.message;
    byId('style-count').className = 'sub warning';
    return;
  }
  save();
  closeStyle();
  await showLibrary();
  if (!busy) say('Đã lưu Style Preset. Tranh vẽ từ bây giờ dùng phong cách này.');
}

async function setProfiles(path) {
  state.profiles = path;
  save();
  await showLibrary();
}

// The user signs in and allows the connection in Chrome; the panel only opens the right page.
const flowStep = (type, before, after) => run(async () => {
  allowCancel();
  await needConnector();
  say(before);
  flow = await connector.send({ type }, { timeoutMs: 8 * 60_000, isCancelled: () => cancelled });
  if (type !== 'flow-connect' && type !== 'flow-info') flow.signedIn = false;
  showPainter();
  say(after(flow), type === 'flow-connect' && !flow.signedIn);
});

function showNotes() {
  byId('notes-aside').className = 'btn' + (state.asideNotes ? ' on' : '');
  byId('notes-stay').className = 'btn last' + (state.asideNotes ? '' : ' on');
}

const moveNotes = () => run(async () => {
  if (!state.chapter) throw new Error('Chưa có chương đã dàn trang.');
  await engine.ready();
  const { moved, saved } = await draw.asideNotes(await draw.chapter(state.chapter), state.spreads.map(({ picture }) => picture).filter(Boolean));
  say(moved ? `Đã dời ${moved} khung ghi chú ra bên trái trang đôi.${saved ? '' : ' File đang có chỗ bạn chưa lưu, hãy bấm Save.'}` : 'Không còn khung ghi chú nào nằm trên trang.');
});

function showPainter() {
  const flowing = state.painter === 'flow';
  for (const id of ['codex', 'flow']) byId('painter-' + id).className = 'btn' + (id === 'flow' ? ' last' : '') + (state.painter === id ? ' on' : '');
  const box = byId('flow');
  box.innerHTML = '';
  show('flow', flowing);
  if (!flowing) return;
  const sizes = element('div', 'segments');
  sizes.style.margin = '6px 0';
  flowSizes.forEach(([id, label, hint]) => sizes.appendChild(button(label, () => { state.flowSize = id; save(); showPainter(); showConnection(); }, { on: state.flowSize === id, hint })));
  sizes.lastChild.classList.add('last');
  box.appendChild(sizes);
  box.appendChild(element('div', 'sub' + (flow && !flow.signedIn ? ' warning' : ''), !flow ? 'Flow: chưa kiểm tra.' : !flow.chrome ? 'Chưa có Google Chrome.' : flow.signedIn ? '✓ Flow đã sẵn sàng. Để cửa sổ Chrome đó mở khi vẽ.' : 'Flow chưa đăng nhập. Làm lần lượt 3 bước, chỉ cần một lần; đã làm ở panel Photoshop thì chỉ cần Kiểm tra.'));
  const steps = element('div', 'actions');
  steps.style.marginTop = '5px';
  steps.appendChild(button('1 · Đăng nhập', () => flowStep('flow-login', 'Đang mở cửa sổ Flow… lần đầu cần tải thêm một thành phần nhỏ.',
    () => 'Đăng nhập Google trong cửa sổ Chrome vừa mở tới khi thấy trang Flow, rồi sang bước 2.'), { hint: 'Mở cửa sổ Chrome riêng để đăng nhập Google' }));
  steps.appendChild(button('2 · Cho phép', () => flowStep('flow-allow', 'Đang mở trang hướng dẫn…',
    ({ allowed }) => (allowed ? '✓ Cửa sổ Flow đã cho phép kết nối. Bấm 3 · Kết nối.' : 'Làm theo trang hướng dẫn vừa mở trong cửa sổ Flow, rồi bấm 3 · Kết nối.')), { hint: 'Mở trang hướng dẫn cho phép kết nối trong cửa sổ Flow' }));
  steps.appendChild(button('3 · Kết nối', () => flowStep('flow-connect', 'Đang kết nối… Chrome sẽ hỏi, bấm cho phép trong cửa sổ Flow.',
    ({ signedIn }) => (signedIn ? '✓ Flow đã sẵn sàng. Để cửa sổ Chrome đó mở khi vẽ.' : 'Đã kết nối nhưng chưa thấy tài khoản trong cửa sổ Flow. Làm lại bước 1.')), { hint: 'Kết nối Connector với cửa sổ Flow' }));
  steps.appendChild(button('Kiểm tra', () => flowStep('flow-info', 'Đang kiểm tra Flow…',
    ({ signedIn }) => (signedIn ? '✓ Flow đã sẵn sàng.' : 'Flow chưa sẵn sàng, làm lần lượt 3 bước.'))));
  box.appendChild(steps);
  box.appendChild(element('div', 'sub', 'Ảnh có thể có watermark tùy khu vực và gói. Ảnh gửi đi và kết quả nằm trong các dự án “TTPQ AI Studio” trên Flow. Tự động hóa trang Flow có thể trái điều khoản của Google và khiến tài khoản bị hạn chế.'));
}

const connect = () => run(async () => {
  allowCancel();
  await needConnector();
  say('Connector đã sẵn sàng.');
});

// The Connector is shared with the Photoshop panel, so jobs at work are asked about first.
const stopConnector = () => run(async () => {
  let jobs = await connector.countJobs();
  if (jobs) { // a short question from the Photoshop panel is over in a moment
    await new Promise(resolve => setTimeout(resolve, 1500));
    jobs = await connector.countJobs();
  }
  if (!jobs) { await stopNow(); return; }
  if (asking) answer(false);
  ask(`Connector đang làm ${jobs} việc, có thể là của panel Photoshop. Dừng bây giờ thì các việc đó bị hủy.`, 'Dừng Connector', 'Để chạy tiếp', () => run(stopNow));
});
async function stopNow() {
  say('Đang dừng Connector…');
  setConnection('stopping');
  try {
    await connector.stop();
  } catch (error) {
    setConnection('failed', { error: error.message });
    throw error;
  }
  setConnection('off', { session: '', status: null });
  say('Đã dừng Connector. Khi cần, bấm Mở Connector, hoặc panel tự mở khi dùng đến AI.');
}

function fileExists(path) {
  try { fs.lstatSync('file:' + path); return true; } catch { return false; }
}

const translate = () => run(async () => {
  if (!state.paths.vi) throw new Error('Chọn file tiếng Việt trước.');
  const { title, paragraphs } = readParagraphs(readText(state.paths.vi));
  if (!paragraphs.length) throw new Error('File tiếng Việt cần dòng đầu là tiêu đề, các dòng sau là nội dung.');
  allowCancel();
  await needConnector();
  const references = await finishedChapters(state.paths.vi);
  const started = Date.now();
  const about = references.length ? `, theo cách dịch của ${references.length} chương đã có` : '';
  const clock = setInterval(() => say(`AI đang dịch ${paragraphs.length} đoạn${about}… ${Math.round((Date.now() - started) / 1000)} giây`), 1000);
  try {
    const reply = await connector.send({
      type: 'script-translate', title, paragraphs, references: references.map(({ vi, en }) => ({ vi, en })),
      ...chosenModel(),
    }, { isCancelled: () => cancelled });
    const path = freePath(state.paths.vi);
    fs.writeFileSync('file:' + path, scriptFile(reply.title, reply.paragraphs, paragraphs), 'utf-8');
    asking = null;
    state.paths.en = path;
    dropPlan();
    editing = true;
    showPaths();
    render();
    save();
    say(`Đã dịch ${paragraphs.length} đoạn${about}, lưu thành ${path.split(/[\\/]/).pop()}. Bấm Mở để sửa để đọc lại, lưu file, rồi bấm Chia trang bằng AI.`);
  } finally {
    clearInterval(clock);
  }
});

const openEnglish = () => run(async () => {
  const failure = await shell.openPath(state.paths.en, 'Mở bản tiếng Anh để đọc và sửa');
  if (failure) throw new Error('Không mở được file: ' + failure);
});

// The plan leaves the panel; one that has a folder stays there.
function dropPlan() {
  if (waiting || state.chapter || (state.desk && state.desk.planned)) state.desk = null;
  Object.assign(state, { script: null, spreads: [], links: [], verdict: null, chapter: null });
  waiting = null;
  opened = -1;
}

async function pick(key, kind = key) {
  const system = storage.localFileSystem;
  const entry = kind === 'folder' ? await system.getFolder() : await system.getFileForOpening({ types: ['txt'] });
  if (!entry) return;
  asking = null;
  state.paths[key] = entry.nativePath;
  if (key === 'vi' || key === 'en') dropPlan();
  // A new script is another chapter: never keep the number of the last one by accident.
  // The same goes for its English file, which is taken when it lies next to the Vietnamese one.
  if (key === 'vi') {
    state.desk = null;
    state.board = null;
    state.key = 'auto';
    byId('chapter').value = String(chapterInName(entry.name) || '');
    const english = englishPath(state.paths.vi);
    state.paths.en = fileExists(english) ? english : '';
  }
  showPaths();
  showStep();
  render();
  save();
  if (key === 'folder') { await keepDesk(); await showWork(); }
}

const readText = path => fs.readFileSync('file:' + path, 'utf-8');

// The plan belongs to exactly this text; changed files need a new plan.
async function loadScript() {
  if (!state.paths.vi) throw new Error('Chọn file tiếng Việt trước.');
  if (!state.paths.en) throw new Error('Chưa có bản tiếng Anh. Chọn file có sẵn, hoặc bấm Dịch sang tiếng Anh bằng AI.');
  const [vi, en] = [readText(state.paths.vi), readText(state.paths.en)];
  const source = vi + '\u0000' + en;
  if (state.script && state.text === source) return;
  const script = pairScripts(vi, en);
  say('Đang đo chữ trong InDesign…');
  await new Promise(resolve => setTimeout(resolve, 50));
  await engine.ready();
  state.heights = engine.measure(script.pairs);
  state.script = script;
  state.text = source;
  if (state.board) state.board.cards = board.locate(state.board.cards, script.pairs.map(({ vi: one }) => one.text));
}

// ---- Storyboard ----

// Gives the spreads their cards and says what came of it.
function placeCards() {
  const { cards } = state.board;
  const rest = board.place(cards, state.spreads, layouts);
  for (const spread of state.spreads) {
    const card = cards.find(one => one.id === spread.card);
    if (card) board.dress(spread, card);
    else if (cardIds(spread).length) board.dressPair(spread, cards);
  }
  const strong = rest.filter(card => card.priority === 'A' && card.at).length;
  return `Storyboard: ${cards.length - rest.length}/${cards.length} thẻ đã có trang.` + (strong ? ` ${strong} thẻ ưu tiên A chưa có trang, xem ở đầu Kế hoạch trang.` : '');
}

const pickBoard = () => run(async () => {
  if (!state.paths.vi) throw new Error('Chọn file tiếng Việt trước, để biết thẻ hình nào thuộc đoạn nào.');
  const entry = await storage.localFileSystem.getFileForOpening({ types: ['docx'] });
  if (!entry) return;
  allowCancel();
  await needConnector();
  say('Đang đọc storyboard…');
  const { cards } = await connector.send({ type: 'storyboard', input: entry.nativePath }, { isCancelled: () => cancelled });
  const located = board.locate(cards, textsOf(readText(state.paths.vi)));
  const hits = located.filter(card => card.at).length;
  if (hits < cards.length / 2) throw new Error(`Storyboard này là của tập ${cards[0].volume} chương ${cards[0].chapter}, chỉ ${hits}/${cards.length} thẻ khớp với kịch bản đang chọn. Hãy chọn đúng file của chương này.`);
  state.board = { name: entry.name, cards: located };
  if (waiting) waiting.board = state.board;
  const found = `Đã đọc ${cards.length} thẻ hình, ${hits} thẻ khớp với đoạn trong kịch bản.`;
  const placed = planned() ? placeCards() : '';
  showPaths();
  render();
  save();
  say([found, placed || 'Bấm Chia trang bằng AI để chia theo storyboard.', placed ? 'Cách chia trang được giữ. Muốn AI chia theo storyboard thì bấm Chia lại.' : ''].filter(Boolean).join('\n'));
});
const textsOf = text => readParagraphs(text).paragraphs.map(one => one.text);

const cardHome = card => board.homeOf(card, state.spreads);
function showBoard() {
  const cards = state.board ? state.board.cards : [];
  const rest = board.left(cards, state.spreads);
  const lost = rest.filter(card => !card.at).map(card => card.id);
  byId('board-note').textContent = !cards.length ? '' : `Storyboard: ${cards.length - rest.length}/${cards.length} thẻ đã có trang.`
    + (lost.length ? ` Không khớp đoạn nào: ${lost.join(', ')}.` : '') + (rest.length > lost.length ? ' Chưa có trang, bấm để xem:' : '');
  show('board-note', cards.length > 0);
  const list = byId('board-left');
  list.innerHTML = '';
  rest.filter(card => card.at).forEach(card => list.appendChild(button(`${card.id} · ưu tiên ${card.priority} · đôi ${cardHome(card) + 1}`, () => {
    opened = cardHome(card);
    render();
    scrollToOpen();
  }, { hint: card.title, free: true })));
  show('board-left', rest.length > lost.length);
}

// The cards whose text is on this spread, or that it shows.
function cardParts(part, spread, index) {
  if (!state.board) return;
  const usable = layouts[spread.layout].picture && !layouts[spread.layout].sides && !isCalm(spread);
  const { cards } = state.board;
  const own = cardIds(spread);
  cards.filter(card => own.includes(card.id) || cardHome(card) === index).forEach(card => {
    const here = own.includes(card.id);
    const other = here ? -1 : state.spreads.findIndex(one => cardIds(one).includes(card.id));
    const scene = isPair(spread) ? spread.scenes.find(one => one.card === card.id) : null;
    const node = part(`Thẻ ${card.id}${scene ? (scene.side === 'trai' ? ' · cảnh trái' : ' · cảnh phải') : ''} · ưu tiên ${card.priority}${card.hero ? ' · ảnh chủ' : ''}${card.double ? ' · trang đôi' : ''}`, element('div', 'link-text', card.title));
    if (here) {
      node.appendChild(element('div', 'sub', state.chapter && spread.picture ? 'Sửa ở đây thì Prompt hình đổi theo, trừ khi bạn đã tự sửa prompt.' : 'Dàn trang xong, các mục này thành Prompt hình. Sửa được ngay ở đây, file Word giữ nguyên.'));
      for (const [field, name] of board.fields) {
        const text = element('textarea');
        text.setAttribute('data-key', `the|${card.id}|${field}`);
        text.value = board.fieldOf(card, field);
        if (field === 'link') text.setAttribute('placeholder', 'Trước và sau hình này là gì. Chỉ dùng cho Đạo diễn cả chương');
        else if (field === 'avoid') text.setAttribute('placeholder', 'Thẻ không ghi. Thêm nếu có điều không được vẽ');
        fitText(text);
        // At every key, so that a button pressed right away already sees it.
        text.addEventListener('input', () => { drawing.editCard(card, field, text.value); fitText(text); });
        text.addEventListener('change', () => { drawing.editCard(card, field, text.value); drawing.keepCard(card); save(); });
        part(name, text);
      }
    } else if (card.message) node.appendChild(element('div', 'sub', card.message));
    if (!here) node.appendChild(element('div', 'sub', other >= 0 ? `Đang dùng ở đôi ${other + 1}.` : 'Chưa có trang nào dùng.'));
    if (here && !drawing.canUse(spread, card.id)) return;
    const row = element('div', 'actions');
    row.style.marginTop = '4px';
    if (here) {
      row.appendChild(button('Lấy lại prompt từ thẻ', () => { drawing.useCard(spread, card.id); render(); say(`Đã điền Prompt hình từ thẻ ${card.id}. Bấm Hoàn tác ở ô prompt để lấy lại bản trước.`); }, { hint: 'Thay nội dung ô Prompt hình bằng nội dung thẻ' }));
    } else {
      const take = target => {
        dropCard(state.spreads, card.id);
        target.card = card.id;
        board.dress(target, card);
      };
      if (usable) row.appendChild(button('Dùng thẻ này', () => change(() => { take(spread); drawing.useCard(spread); }), { hint: 'Hình của trang này vẽ theo thẻ, Prompt hình được điền lại từ thẻ' }));
      // Two scenes side by side: into a frame of this spread, or next to the card it has.
      if (isPair(spread)) {
        for (const scene of scenesOf(spread)) {
          const side = scene.side === 'trai' ? 'trái' : 'phải';
          row.appendChild(button(`Cho cảnh ${side}`, () => change(() => {
            dropCard(state.spreads, card.id);
            spread.scenes = scenesOf(spread).map(one => (one.side === scene.side ? { side: one.side, description: '', characters: [], card: card.id } : one));
            board.dressPair(spread, cards);
          }), { hint: scene.card ? `Thay thẻ ${scene.card} ở cảnh ${side}` : `Cảnh ${side} vẽ theo thẻ này` }));
        }
      } else if (usable && spread.card && spread.card !== card.id && !layouts[spread.layout].opening && spread.from) {
        const height = textHeight(spread, state.heights);
        const first = cards.find(({ id }) => id === spread.card);
        const id = pairLayouts.find(one => height <= capacityOf(one));
        if (id && first && !first.hero && !card.hero) {
          row.appendChild(button(`Ghép với ${first.id} thành hai cảnh`, () => change(() => {
            pairUp(state.spreads, index, card.id, cards, id);
            board.dressPair(spread, cards);
          }), { hint: `Đổi sang kiểu ${layouts[id].name}: hai cảnh, mỗi cảnh một trang, hòa vào nền chung. Hợp với hai cảnh có quan hệ: trước và sau, đáp lại nhau, hoặc cùng lúc` }));
        }
      }
      if (other < 0 && spread.from) {
        row.appendChild(button('Thêm trang toàn hình cho thẻ', () => change(() => {
          const added = { from: 0, to: 0, layout: 'tran-hinh', dark: 'khong', scenes: [] };
          state.spreads.splice(index + 1, 0, added);
          take(added);
          opened = index + 1;
          scrollToOpen();
        }), { hint: 'Một trang đôi chỉ có hình, ngay sau trang này' }));
      }
    }
    if (row.childNodes.length) node.appendChild(row);
  });
}

// The words may have been corrected since the pages were divided. Returns what to tell the user.
function compareText(before) {
  if (!before || before === state.text) return '';
  const changed = chapters.changedParagraphs(pairScripts(...before.split('\u0000')).pairs, state.script.pairs);
  if (!changed) throw new Error('Số đoạn của kịch bản đã khác lúc chia trang. Hãy chia trang lại.');
  return changed.length ? `Lời truyện đã đổi ở đoạn ${changed.join(', ')}. Cách chia trang được giữ${state.chapter ? ', bấm Dàn lại để đưa lời mới vào trang' : ''}.` : '';
}

function fingerprint(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return text.length + '-' + hash;
}

// chapter, desk: null for a new plan; the old one stays in its folder. open: the spread to show at once.
function takePlan(spreads, { links = [], verdict = null, warning = '', chapter = null, desk = null, open = -1, fresh = false } = {}) {
  if (fresh && !waiting && !state.chapter && state.desk && !state.desk.planned) ({ desk } = state);
  waiting = null;
  state.chapter = chapter;
  state.desk = desk;
  state.spreads = spreads;
  Object.assign(state, { links, verdict });
  const placed = fresh && state.board ? placeCards() : '';
  state.source = fingerprint(state.text);
  opened = spreads[open] ? open : -1;
  listing = null;
  editing = !state.paths.folder || !code();
  render();
  save();
  if (opened < 0) setTimeout(() => { byId('view').scrollTop = 0; }, 50);
  else scrollToOpen();
  const wanted = Number(byId('target').value) || 0;
  say([chapter ? 'Bấm vào từng trang đôi để chỉnh hoặc vẽ tranh.' : 'Xem từng trang đôi, bấm vào để chỉnh, rồi bấm Dàn trang.',
    wanted && Math.abs(wanted - spreads.length) > 1 ? `Bạn muốn ${wanted} trang đôi, nhưng chữ không vừa hoặc không đủ cho số đó.` : '',
    placed, warning, state.script.warning].filter(Boolean).join('\n'));
}

// told: how the chapter reads, from the AI; without it only the cards of the storyboard and the text decide.
function divide({ pictures = [], together = [], turns = [], pairs = [], grounds = [], keyChapter = false } = {}) {
  const cards = state.board ? state.board.cards : [];
  const known = pictures.map(picture => {
    const card = cards.find(({ id }) => id === picture.card);
    if (card) card.at = picture.at; // the paragraph the moment is really in
    return card ? { ...picture, priority: card.priority, hero: card.hero, double: card.double, small: wideCard(card) } : picture;
  });
  return arrange({
    paragraphs: state.script.pairs.map(({ vi }) => vi), heights: state.heights, pictures: known, together, turns, pairs, grounds, key: keyChapter, target: Number(byId('target').value) || 0,
  });
}

const planWithAI = () => run(async () => {
  await loadScript();
  const paragraphs = state.script.pairs.map(({ vi }) => vi.text);
  const volume = state.paths.book ? await readBook(state.paths.book) : [];
  const { key } = state;
  allowCancel();
  await needConnector();
  const started = Date.now();
  const clock = setInterval(() => say(`AI đang đọc ${volume.length ? 'cả tập' : 'chương'}${state.board ? ', storyboard' : ''} để tìm mạch truyện… ${Math.round((Date.now() - started) / 1000)} giây`), 1000);
  try {
    const told = await connector.send({
      type: 'layout-plan', title: state.script.title.vi, wish: byId('wish').value || '', target: Number(byId('target').value) || undefined,
      ...chosenModel(),
      storyboard: state.board ? board.forPlanning(state.board.cards) : undefined,
      book: volume, chapter: readChapter(byId('chapter').value) || undefined, key,
      paragraphs: state.script.pairs.map(({ vi }) => ({ text: vi.text, dialogue: vi.dialogue })),
    }, { isCancelled: () => cancelled });
    if (!told.pictures) throw new Error('Connector đang chạy là bản cũ. Bấm Dừng ở đầu panel, mở lại rồi thử lại.');
    const { links, keyChapter, keyReason } = told;
    takePlan(divide({ ...told, keyChapter: key === 'auto' ? keyChapter : key === 'yes' }), {
      fresh: true, links, verdict: { key: key === 'auto' ? keyChapter : key === 'yes', reason: keyReason, decided: key !== 'auto' }, warning: volume.length ? bookWarning(volume, paragraphs) : '',
    });
    await keepDesk();
  } finally {
    clearInterval(clock);
  }
});

const planDraft = () => run(async () => {
  await loadScript();
  const cards = state.board ? state.board.cards.filter(card => card.at) : [];
  takePlan(cards.length ? divide({ pictures: cards.map(board.asPicture) }) : draftPlan(state.heights), { fresh: true });
  await keepDesk();
});

const buildPages = () => run(async () => {
  if (!state.paths.folder) throw new Error('Chọn thư mục để lưu bản dàn trang.');
  if (!code()) throw new Error('Điền số tập và số chương ở phần Kịch bản.');
  await loadScript();
  if (state.source !== fingerprint(state.text)) throw new Error('Kịch bản đã đổi sau khi chia trang. Hãy chia trang lại.');
  const broken = checkPlan(state.spreads, state.heights).filter(problem => problem.fatal);
  if (broken.length) throw new Error(broken.map(problem => problem.text).join('\n'));
  say(`Đang dàn ${state.spreads.length} trang đôi… InDesign sẽ đứng yên khoảng nửa phút.`);
  await new Promise(resolve => setTimeout(resolve, 100));
  await keepDesk();
  const before = state.chapter;
  const into = state.desk && !state.desk.blocked ? state.desk.folder : '';
  const { folder, reports, pictures, book: style, startPage } = await engine.build({ script: state.script, spreads: state.spreads, links: state.links, folder: state.paths.folder, code: code(), into });
  const carried = [];
  state.spreads.forEach((spread, index) => {
    const built = chapters.signature(spread, state.script.pairs);
    const picture = pictures.find(one => one.spread === index + 1);
    if (spread.picture && picture) carried.push({ old: spread.picture, name: picture.name, same: spread.built === built });
    delete spread.picture;
    delete spread.pictureBefore;
    if (picture) spread.picture = picture.name;
    spread.built = built;
    spread.at = index + 1;
  });
  state.chapter = { folder, code: code(), savedBy: '' };
  state.desk = null;
  state.paths = { ...state.paths, ...await chapters.writeScripts(folder, planContent().script) };
  state.chapter.savedAt = chapters.writeChapter(folder, { book: style, startPage, pictures, ...planContent() });
  save();
  let moved = { moved: 0, check: [], problems: [] };
  if (before && carried.length) {
    say('Đang mang tranh đã vẽ sang bản mới…');
    moved = await draw.carry(before, state.chapter, carried, { aside: state.asideNotes });
  }
  await drawing.refresh();
  showPaths();
  render();
  await showWork();
  reports.forEach((report, index) => { report.name = spreadName(index); });
  const over = reports.filter(report => report.overflow.length);
  const tight = reports.filter(report => report.notes.length);
  say([
    `Đã dàn ${reports.length} trang đôi, có ${pictures.length} hình. Mở từng trang đôi để vẽ.`,
    moved.moved ? `Đã mang ${moved.moved} tranh từ bản trước sang${moved.check.length ? `, cần kiểm lại với chữ: ${moved.check.join(', ')}` : ''}.` : '',
    ...moved.problems,
    over.length ? 'Chữ còn tràn, cần bạn sửa: ' + over.map(report => `${report.name} (${report.overflow.join(', ')})`).join('; ') : 'Không trang nào tràn chữ.',
    tight.length ? 'Đã nới khung hoặc ép chữ: ' + tight.map(report => report.name).join('; ') : '',
    'Lưu tại: ' + folder,
  ].filter(Boolean).join('\n'), over.length > 0);
});

// The spreads that are no longer as they stand in InDesign, and whether they can be laid out again in the same
// file: not when spreads were added, taken away or put in another order.
function changedSpreads() {
  if (!state.chapter || !state.script) return { list: [], inPlace: false };
  const list = state.spreads.flatMap((spread, index) => (spread.built !== chapters.signature(spread, state.script.pairs) ? [index] : []));
  return { list, inPlace: list.length > 0 && state.spreads.every((spread, index) => spread.at === index + 1) };
}

let wholeAgain = ''; // why only the whole chapter can be laid out again
const askWhole = why => ask(`${why} Bản mới nằm ở thư mục mới, tranh đã vẽ được mang sang. Chỗ bạn chỉnh tay trong InDesign ở bản này không sang theo.`, 'Dàn lại cả chương', 'Thôi', buildPages);
async function rebuildPages() {
  wholeAgain = '';
  await rebuildChanged();
  if (wholeAgain) askWhole(wholeAgain);
}

const rebuildChanged = () => run(async () => {
  await loadScript();
  if (state.source !== fingerprint(state.text)) throw new Error('Kịch bản đã đổi sau khi chia trang. Hãy chia trang lại.');
  const { list, inPlace } = changedSpreads();
  if (!inPlace) throw new Error('Số trang đôi đã đổi. Hãy bấm Dàn lại cả chương.');
  const broken = checkPlan(state.spreads, state.heights).filter(problem => problem.fatal);
  if (broken.length) throw new Error(broken.map(problem => problem.text).join('\n'));
  const numbers = list.map(index => index + 1).join(', ');
  say(`Đang dàn lại trang đôi ${numbers}…`);
  await engine.ready();
  const current = await draw.chapter(state.chapter);
  const names = state.spreads.map(spread => spread.picture || spread.pictureBefore || '');
  let result;
  try {
    result = await engine.rebuild(current, { script: state.script, spreads: state.spreads, links: state.links, code: state.chapter.code, list, names });
  } catch (error) {
    if (!/Cần dàn lại cả chương/.test(error.message)) throw error;
    wholeAgain = error.message;
    return;
  }
  const { reports, pictures } = result;
  for (const index of list) {
    const spread = state.spreads[index];
    const picture = pictures.find(one => one.spread === index + 1);
    if (picture) { spread.picture = picture.name; delete spread.pictureBefore; }
    else if (spread.picture) { spread.pictureBefore = spread.picture; delete spread.picture; } // with its drawings, for when it gets a picture again
    spread.built = chapters.signature(spread, state.script.pairs);
  }
  const check = await draw.relaid(current, pictures.map(one => one.name), { aside: state.asideNotes });
  state.chapter.savedAt = chapters.writeChapter(state.chapter.folder, { ...planContent(), pictures: mergePictures(pictures, list) }, state.chapter.savedAt);
  save();
  await drawing.refresh();
  render();
  const over = reports.filter(report => report.overflow.length);
  say([`Đã dàn lại trang đôi ${numbers}. Các trang khác giữ nguyên.`,
    check.length ? `Tranh đã vẽ vẫn còn. Mở trang rồi bấm Kiểm lại với chữ mới: ${check.join(', ')}.` : '',
    over.length ? 'Chữ còn tràn, cần bạn sửa: ' + over.map(report => `đôi ${report.spread} (${report.overflow.join(', ')})`).join('; ') : 'Không trang nào tràn chữ.',
  ].filter(Boolean).join('\n'), over.length > 0);
});

function mergePictures(pictures, list) {
  let old = [];
  try { old = JSON.parse(readText(`${state.chapter.folder}/${chapters.planName}`)).pictures || []; } catch { /* only for the record */ }
  return [...old.filter(one => !list.includes(one.spread - 1)), ...pictures].sort((one, two) => one.spread - two.spread);
}

// ---- A chapter from somebody else, or from last week ----

// path: a chapter folder or a plan file. withPages: also opens the InDesign file and looks after its links.
async function openChapter(path, withPages) {
  try {
    await readChapterInto(path, withPages);
  } catch (error) { // nothing half open: an edit would go into the wrong folder
    Object.assign(state, { script: null, spreads: [], chapter: null, desk: null });
    render();
    drawWork();
    throw error;
  }
}

async function readChapterInto(path, withPages) {
  await engine.ready();
  // Only chapters of the first version need their document for the words.
  const { plan, folder, unbuilt, paths, text } = await chapters.read(path, async (place, old) => draw.scriptOf(await draw.chapter({ folder: place, code: old.code }), old));
  const number = readCode(plan.code);
  Object.assign(state, { script: null, spreads: [], chapter: null, desk: null });
  const left = (folder && plan.work) || {};
  state.board = plan.board && Array.isArray(plan.board.cards) ? plan.board : null;
  Object.assign(state.paths, paths, { book: left.book && chapters.exists(left.book) ? left.book : '' }, folder ? { folder: chapters.parentOf(folder) } : {});
  byId('volume').value = number ? String(number.volume) : '';
  byId('chapter').value = number ? String(number.chapter) : '';
  byId('wish').value = plan.wish || '';
  byId('target').value = plan.target || '';
  state.key = plan.key || 'auto';
  if (left.profiles && chapters.exists(left.profiles)) state.profiles = left.profiles;
  if (left.preset && draw.readSettings({ preset: '', profiles: '' }).choices.some(({ id }) => id === left.preset)) state.preset = left.preset;
  const place = folder ? { folder, code: plan.code, savedAt: plan.savedAt || '', savedBy: plan.savedBy || '', planned: plan.spreads.length > 0 } : null;
  if (!plan.spreads.length) { // left before its pages were divided
    waiting = null;
    state.desk = place;
    editing = true;
    listing = null;
    await drawing.refresh();
    showPaths();
    render();
    save();
    say('Chương này chưa chia trang. Các file đã chọn vẫn còn, bấm Chia trang bằng AI để làm tiếp.');
    await showWork();
    return;
  }
  await loadScript();
  // Moments no longer stand on the template for text over a ground; in a plan without pages that can still change.
  if (unbuilt) for (const spread of plan.spreads) if (layouts[spread.layout] && layouts[spread.layout].old && textHeight(spread, state.heights) <= capacityOf('canh-rong')) setLayout(plan.spreads, plan.spreads.indexOf(spread), 'canh-rong');
  if (!unbuilt) state.chapter = place;
  const { chapter } = state;
  const notes = [compareText(text)];
  if (chapter && withPages) {
    const found = await draw.settle(await draw.chapter(chapter));
    if (found.fonts.length) notes.push(`Máy này thiếu font: ${found.fonts.join(', ')}. Cài font rồi mở lại file, nếu không chữ sẽ chạy dòng khác.`);
    if (found.missing.length) notes.push(`Không thấy tranh: ${found.missing.join(', ')}.`);
  }
  await drawing.refresh();
  showPaths();
  if (plan.savedBy) notes.unshift(`${plan.savedBy} lưu lần cuối ${when(plan.savedAt)}.`);
  takePlan(plan.spreads, { links: plan.links || [], verdict: plan.verdict || null, warning: notes.filter(Boolean).join('\n'), chapter, desk: unbuilt ? place : null, open: left.opened });
  await keepDesk();
  await showWork();
}

function when(time) {
  const date = new Date(time);
  const two = value => String(value).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())} ngày ${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
}

const pickChapter = kind => run(async () => {
  const system = storage.localFileSystem;
  const entry = kind === 'folder' ? await system.getFolder() : await system.getFileForOpening({ types: ['json'] });
  if (!entry) return;
  say('Đang mở chương…');
  await openChapter(entry.nativePath, true);
});

// Puts the present chapter away, then does next(). Asks when something would be lost, or when the
// InDesign file has changes of the user that are not saved.
async function leave(next, early = true) {
  if (busy) { stillBusy(); return; }
  let ready = false;
  let doc = null;
  await run(async () => {
    const started = state.board || valuesOf().wish.trim();
    if (!waiting && state.paths.vi && (planned() || (early && started))) await keepDesk(true);
    save();
    const { chapter } = waiting || state;
    if (chapter) { await engine.ready(); doc = await engine.unsaved(`${chapter.folder}/${chapter.code}.indd`); }
    ready = true;
  });
  if (!ready) return;
  const place = waiting ? waiting.chapter || waiting.desk : state.chapter || state.desk;
  if ((planned() || waiting) && (!place || place.blocked)) {
    ask(place ? 'Chuyển chương? Người khác vừa lưu chương này, nên phần bạn mới sửa chưa được ghi. Muốn giữ thì Xuất kế hoạch trước.'
      : `Chuyển chương? Kế hoạch đang có chưa lưu được vì chưa ${state.paths.folder ? 'điền số tập, số chương' : 'chọn Nơi lưu bản dàn trang'}, và sẽ mất.`, 'Vẫn chuyển', 'Ở lại', next);
  } else if (doc) {
    ask(`File InDesign của chương ${place.code} còn chỗ chưa lưu.`, 'Lưu rồi chuyển', 'Ở lại', async () => {
      let saved = false;
      await run(async () => { await doc.save(); saved = true; });
      if (saved) next();
    });
  } else next();
}

// ---- The chapters at work ----

const placesKey = storeKey + '-places';
function placesOf() {
  let known = [];
  try { known = JSON.parse(localStorage.getItem(placesKey)) || []; } catch { /* none yet */ }
  const all = [state.paths.folder, ...known].filter(Boolean).map(path => chapters.clean(path).normalize('NFC'));
  const places = [...new Set(all)].slice(0, 8);
  localStorage.setItem(placesKey, JSON.stringify(places));
  return places;
}

const hereNow = () => (waiting ? waiting.chapter || waiting.desk : state.chapter || state.desk) || null;
const sameFolder = (one, two) => chapters.clean(one).normalize('NFC') === chapters.clean(two).normalize('NFC');
const draftOf = folder => { const match = /_ban-nhap-(\d+)$/.exec(chapters.baseName(folder)); return match ? `bản ${match[1]}` : chapters.baseName(folder); };
const listOpen = () => (listing === null ? !planned() : listing);

function showWorkHead() {
  const here = hereNow();
  byId('work-now').textContent = here ? `${here.code} · ${draftOf(here.folder)} · ${here.blocked ? 'chưa lưu được' : `đã lưu ${here.savedAt ? when(here.savedAt) : ''}`}`
    : planned() || waiting ? 'Kế hoạch đang mở chưa có thư mục. Chọn nơi lưu, điền số tập và số chương' : 'Bấm một chương để làm tiếp';
  byId('work-now').className = 'sub cut' + (here ? (here.blocked ? ' warning' : '') : planned() ? ' warning' : '');
  byId('work-now').setAttribute('title', here ? here.folder : '');
  byId('work-toggle').textContent = listOpen() ? 'Thu gọn' : 'Chuyển chương';
  show('work', listOpen());
}

function progress(one) {
  if (one.unbuilt) return one.spreads ? `Đã chia ${one.spreads} trang đôi, chưa dàn` : 'Chưa chia trang';
  return [`${one.pictures} hình`, one.done ? `${one.done} bản đẹp đã đặt` : '', one.rough ? `${one.rough} đang phác hoặc chờ duyệt` : '',
    one.done || one.rough ? '' : 'chưa vẽ'].filter(Boolean).join(' · ');
}

function workRow(one, older) {
  const here = hereNow();
  const mine = Boolean(here && sameFolder(here.folder, one.folder));
  const row = element('div', 'line file work-row' + (older ? ' older' : ''));
  row.setAttribute('title', one.folder);
  const words = element('div', 'grow');
  words.appendChild(element('div', 'cut', [one.code, draftOf(one.folder), one.title].filter(Boolean).join(' · ')));
  words.appendChild(element('div', 'sub cut', `${progress(one)}${one.savedAt ? ` · ${when(one.savedAt)}` : ''}`));
  row.appendChild(words);
  row.appendChild(mine ? element('span', 'tag set', 'ĐANG MỞ')
    : button('Mở', () => leave(() => run(async () => { say(`Đang mở ${one.code}…`); await openChapter(one.folder, true); })), { hint: 'Cất chương đang làm rồi mở chương này' }));
  return row;
}

// Where the listed chapters are, a line for each place. The end of a path says the most.
function placeRow(path) {
  const row = element('div', 'line work-place');
  row.setAttribute('title', path);
  const parts = path.split('/').filter(Boolean);
  row.appendChild(element('span', 'grow cut sub', 'Lưu ở: ' + (parts.length > 2 ? '…/' : '/') + parts.slice(-2).join('/')));
  row.appendChild(button('Xem thư mục', () => run(async () => {
    const failure = await shell.openPath(path, 'Mở thư mục chứa các chương');
    if (failure) throw new Error(`Không mở được thư mục. Nơi lưu: ${path}`);
  }), { hint: 'Mở bằng Finder: ' + path }));
  return row;
}

async function showWork() {
  const here = hereNow();
  work = await chapters.findWork(placesOf(), here ? here.folder : '');
  drawWork();
}
function drawWork() {
  const list = byId('work-list');
  list.innerHTML = '';
  for (const one of work) {
    list.appendChild(workRow(one, false));
    if (allDrafts) one.older.forEach(old => list.appendChild(workRow(old, true)));
  }
  const places = byId('work-places');
  places.innerHTML = '';
  [...new Set(work.flatMap(one => [one, ...one.older]).map(one => chapters.parentOf(one.folder)))].forEach(path => places.appendChild(placeRow(path)));
  const older = work.reduce((sum, one) => sum + one.older.length, 0);
  show('work-none', !work.length);
  show('work-older', older > 0);
  byId('work-older').textContent = allDrafts ? 'Ẩn bản cũ' : `Hiện ${older} bản cũ`;
  showWorkHead();
}

// An empty form. Where to save, the style and the profiles stay.
function newChapter() {
  dropPlan();
  Object.assign(state, { desk: null, board: null, key: 'auto', text: '', source: '' });
  Object.assign(state.paths, { vi: '', en: '' });
  for (const id of ['chapter', 'target', 'wish']) byId(id).value = '';
  editing = true;
  listing = false;
  showPaths();
  render();
  save();
  drawWork();
  say('Chọn file tiếng Việt của chương mới.');
}

const exportPlan = () => run(async () => {
  const content = planContent();
  const file = await storage.localFileSystem.getFileForSaving(`${content.code || 'chuong'}-ke-hoach.json`, { types: ['json'] });
  if (!file) return;
  fs.writeFileSync('file:' + file.nativePath, chapters.exportPlan(content), 'utf-8');
  say(`Đã xuất ${chapters.baseName(file.nativePath)}, có lời truyện và cách chia trang, không có tranh.\nNgười nhận bấm Nhận file kế hoạch… ở Chương đang làm để mở.`);
});

const packChapter = () => run(async () => {
  await engine.ready();
  say('Đang gom ảnh vào thư mục chương…');
  const { folder } = state.chapter;
  const references = await draw.gatherReferences(state.chapter);
  const links = await draw.gatherLinks(await draw.chapter(state.chapter));
  save();
  await drawing.refresh();
  render();
  const missing = [...references.missing, ...links.missing];
  say([
    missing.length ? `Còn thiếu: ${missing.join(', ')}. Tìm lại các ảnh này trước khi gửi.` : 'Thư mục chương đã đủ để gửi.',
    references.copied || links.copied ? `Đã chép thêm ${references.copied} ảnh tham chiếu, ${links.copied} tranh đang link từ nơi khác.` : '',
    links.unsaved ? 'File InDesign còn chỗ chưa lưu, hãy bấm Save trước khi gửi.' : '',
    'Gửi cả thư mục: ' + folder, 'Nén thư mục nếu cần. Người nhận bấm Nhận thư mục chương… ở Chương đang làm để mở. Font không gửi kèm.',
  ].filter(Boolean).join('\n'), missing.length > 0 || links.unsaved);
});

// ---- The whole volume ----

function showBook() {
  const list = byId('chapters');
  list.textContent = '';
  (book ? book.chapters : []).forEach((item, index) => {
    const row = element('div', 'line file');
    row.setAttribute('title', item.path);
    row.appendChild(element('span', 'tag set', 'C' + item.chapter));
    row.appendChild(element('span', 'grow cut', item.name));
    const range = book.ranges && book.ranges[index];
    if (range) row.appendChild(element('span', 'range', `trang ${range.from}–${range.to}`));
    list.appendChild(row);
  });
  byId('book-note').textContent = book && book.missing.length
    ? `Chưa có: ${book.missing.map(chapterLabel).join(', ')}. Số trang các chương sau sẽ còn đổi khi có đủ chương.` : '';
  show('book-note', Boolean(book && book.missing.length));
  show('number', Boolean(book));
}

// The start comes from the team; the answer says what to tell whoever has the next chapter.
const numberOne = () => run(async () => {
  const first = Number(byId('single').value);
  if (!(first > 0) || first % 2) throw new Error('Điền trang đầu của chương, là số chẵn. Ví dụ 34.');
  const { name, from, to, saved } = await engine.renumberActive(first);
  say(`Đã đánh số ${name}: trang ${from}–${to}. Chương kế tiếp bắt đầu từ trang ${to + 1}.`
    + (saved ? '' : '\nFile đang có chỗ bạn chưa lưu, hãy bấm Save để giữ số trang mới.'));
});

const pickBook = () => run(async () => {
  const folder = await storage.localFileSystem.getFolder();
  if (!folder) return;
  book = null;
  showBook();
  book = await findChapters(folder.nativePath, byId('volume').value);
  showBook();
  say(`Tập ${book.volume}: ${book.chapters.length} chương, mỗi chương lấy bản nháp mới nhất. Xem lại danh sách rồi bấm Đánh số cả tập.`);
});

const numberBook = () => run(async () => {
  const first = Number(byId('first').value);
  if (!(first > 0) || first % 2) throw new Error('Điền trang đầu của tập, là số chẵn. Ví dụ 6.');
  book.ranges = null;
  showBook();
  say(`Đang đánh số ${book.chapters.length} chương…`);
  await new Promise(resolve => setTimeout(resolve, 100));
  book.ranges = await engine.renumber(book.chapters, first);
  showBook();
  say(`Đã đánh số và lưu ${book.chapters.length} chương, từ trang ${first} đến trang ${book.ranges[book.ranges.length - 1].to}.`);
});

// ---- Are the pictures sharp enough? ----

const checkPictures = () => run(async () => {
  const list = byId('pictures');
  list.textContent = '';
  const { name, pictures } = await engine.checkPictures((index, count) => say(`Đang xem tranh ${index}/${count}…`));
  if (!pictures.length) throw new Error(`${name} chưa có tranh nào.`);
  const found = pictures.filter(picture => picture.kind !== 'good');
  for (const picture of found) {
    const row = element('div', 'file');
    const head = element('div', 'line');
    head.appendChild(element('span', 'tag warn', picture.tag));
    head.appendChild(element('span', 'grow cut', `${picture.pages} · ${picture.name}`));
    row.appendChild(head);
    row.appendChild(element('div', 'sub', picture.text));
    list.appendChild(row);
  }
  const guessed = pictures.filter(picture => picture.kind === 'good' && !picture.measured).length;
  say([
    `${name}: ${found.length ? `${found.length}/${pictures.length} tranh cần xem, liệt kê ở phần Độ nét tranh.` : `cả ${pictures.length} tranh đủ nét để in.`}`,
    guessed ? `${guessed} tranh chỉ xem được dpi, chưa đo được nét thật.` : '',
  ].filter(Boolean).join('\n'));
});

// ---- The list of spreads ----

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// free: changes nothing, so it also works while something is running.
function button(text, action, { disabled = false, on = false, hint = '', free = false } = {}) {
  const node = element('div', 'btn' + (on ? ' on' : ''), text);
  node.setAttribute('role', 'button');
  node.setAttribute('tabindex', '0');
  if (hint) node.setAttribute('title', hint);
  enable(node, !disabled);
  onPress(node, () => { if (busy && !free) stillBusy(); else action(); });
  return node;
}

// A small drawing of the spread: lines of text, the picture behind them, the spine.
// source: the picture drawn for the spread; the lines of text then lie over it where the template has them.
function thumb(id, spread, source = '') {
  const night = side => Boolean(spread && layouts[id].picture && isDark(spread, side));
  const node = element('div', 'thumb' + (night('trai') || night('phai') ? ' dark' : '') + (source ? ' with-picture' : ''));
  if (source) {
    const image = element('img');
    image.setAttribute('src', source);
    node.appendChild(image);
  }
  const box = (className, left, top, width, height) => {
    const part = element('div', className);
    Object.assign(part.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    node.appendChild(part);
  };
  const text = (top, bottom, inset = 0) => {
    for (let y = top; y <= bottom; y += 3) { box('ink', 5, y, 16 - inset, 1); box('ink', 31 + inset, y, 16 - inset, 1); }
  };
  if (id === 'tran-hinh') box('art', 0, 0, 52, 36);
  if (id === 'canh-rong') { box('art', 0, 20, 52, 16); text(5, 17); }
  if (id === 'chu-tren-nen') { box('art', 0, 0, 52, 36); text(5, 32); }
  if (id === 'canh-tren') { box('art', 0, 0, 52, 18); text(20, 32); }
  if (id === 'nen-tinh') { box('art calm', 0, 0, 52, 36); text(5, 32); }
  if (id === 'canh-lon') { box('art', 0, 13, 52, 23); text(5, 10); }
  if (id === 'so-le') { box('art', 0, 0, 25, 16); box('art', 26, 20, 26, 16); for (let y = 0; y < 5; y++) { box('ink', 5, 19 + 3 * y, 16, 1); box('ink', 31, 5 + 3 * y, 16, 1); } }
  if (id === 'so-le-nguoc') { box('art', 0, 20, 25, 16); box('art', 26, 0, 26, 16); for (let y = 0; y < 5; y++) { box('ink', 5, 5 + 3 * y, 16, 1); box('ink', 31, 19 + 3 * y, 16, 1); } }
  if (id === 'hai-canh-duoi') { box('art', 0, 0, 24, 18); box('art', 28, 0, 24, 18); text(20, 32); }
  if (id === 'mot-goc' || id === 'hai-canh-lon') {
    const side = leadSide(spread && spread.layout === id ? spread : { layout: id });
    const beside = page => side === page || side === 'hai-ben';
    if (id === 'mot-goc') box('art', 0, 24, 52, 12); else { box('art', 0, 22, 24, 14); box('art', 28, 22, 24, 14); }
    text(5, 14);
    for (let y = 17; y <= 23; y += 3) { box('ink', beside('trai') ? 12 : 5, y, beside('trai') ? 9 : 16, 1); box('ink', 31, y, beside('phai') ? 9 : 16, 1); }
    if (beside('trai')) box('figure', -5, 15, 15, 24);
    if (beside('phai')) box('figure', 42, 15, 15, 24);
  }
  if (id === 'ghep-canh') { box('art', 0, 20, 16, 16); box('art', 18, 20, 16, 16); box('art', 36, 20, 16, 16); text(5, 17); }
  if (id === 'hai-goc') { text(5, 17); for (let y = 20; y <= 32; y += 3) { box('ink', 12, y, 9, 1); box('ink', 31, y, 9, 1); } box('figure', -5, 19, 15, 22); box('figure', 42, 19, 15, 22); }
  if (id === 'hai-canh') { box('art', 0, 20, 24, 16); box('art', 28, 20, 24, 16); text(5, 17); }
  if (id === 'chu-duoi') { box('art', 0, 0, 52, 22); text(25, 31); }
  if (id === 'nhan-vat') { text(5, 14); text(17, 32, 5); box('figure', 17, 16, 18, 20); }
  if (id === 'chi-chu') text(5, 32);
  if (id === 'mo-chuong-hinh') box('art', 0, 28, 52, 8);
  if (layouts[id].opening) { box('ink', 9, 9, 8, 2); box('ink', 35, 9, 8, 2); text(16, id === 'mo-chuong' ? 32 : 25); }
  if (id !== 'tran-hinh') box('spine', 25, 0, 1, 36);
  return node;
}

// UXP text boxes do not scroll with the wheel and report no scrollHeight, so the box grows with its
// text: a hidden block with the same width and font tells the height. Sizes are known only after UXP
// has drawn the list, hence the waiting.
async function fitText(box) {
  const ruler = byId('ruler');
  for (let wait = 0; wait < 10; wait++) {
    await new Promise(resolve => setTimeout(resolve, 40));
    const width = box.offsetWidth;
    if (!width) continue;
    const line = document.createElement('div'); // one per box, so two pictures do not share a size
    line.style.width = (width - 24) + 'px';
    line.textContent = box.value + ' ';
    ruler.appendChild(line);
    await new Promise(resolve => setTimeout(resolve, 40));
    const height = line.offsetHeight;
    line.remove();
    if (!height) continue;
    box.style.height = Math.max(54, height + 22) + 'px';
    return;
  }
}

// Puts the opened spread at the top of the list. UXP lays out the new list, its pictures and its text
// boxes little by little, so the place is looked up again until it stands still or the user scrolls.
let scrolling = 0;
let seeking = 0; // scrollToOpen() at work
const stopScrolling = () => { scrolling++; };
async function scrollToOpen(at = opened) {
  const mine = ++scrolling;
  seeking = mine;
  const view = byId('view');
  for (let tries = 0, still = 0; tries < 20 && still < 5; tries++) {
    await new Promise(resolve => setTimeout(resolve, 70));
    const node = byId('spreads').children[at];
    if (mine !== scrolling || !node) break;
    if (!node.offsetHeight) continue; // not laid out yet
    const before = view.scrollTop;
    const away = node.getBoundingClientRect().top - view.getBoundingClientRect().top - 8;
    if (Math.abs(away) > 2) view.scrollTop = before + away;
    still = Math.abs(view.scrollTop - before) > 2 ? 0 : still + 1; // also at the end of the list
  }
  if (seeking === mine) seeking = 0;
}

// The list is drawn again from scratch, so two things are put back. The caret, when somebody is typing: leaving the
// box first lets it save what was written. And the open spread, which stays where it is on the screen although
// what stands above it may have become longer or shorter; not when the user works in the part above the list.
let inList = true;
let held = null;
function keepPlace() {
  const view = byId('view');
  const box = document.activeElement;
  const key = box && box.getAttribute && box.getAttribute('data-key');
  let from = 0;
  let to = 0;
  if (key) { from = box.selectionStart; to = box.selectionEnd; box.blur(); }
  const at = opened;
  const node = byId('spreads').children[at];
  const rect = node && node.offsetHeight ? node.getBoundingClientRect() : null;
  const limits = view.getBoundingClientRect();
  const busyScrolling = seeking === scrolling && seeking > 0;
  if (!held || held.at !== at || held.mine !== scrolling) held = inList && !busyScrolling && rect && rect.top < limits.bottom && rect.bottom > limits.top ? { at, mine: scrolling, top: rect.top } : null;
  const place = held;
  return async () => {
    if (key) {
      const next = [...view.querySelectorAll('textarea')].find(one => one.getAttribute('data-key') === key);
      if (next) {
        next.focus({ preventScroll: true });
        try { next.setSelectionRange(from, to); } catch { /* the caret is at the end then */ }
      }
    }
    for (let tries = 0; place && tries < 8; tries++) {
      const one = byId('spreads').children[at];
      if (held !== place || place.mine !== scrolling || opened !== at || !one) break;
      if (one.offsetHeight) {
        const away = one.getBoundingClientRect().top - place.top;
        if (Math.abs(away) > 2) view.scrollTop += away;
      }
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    if (held === place) held = null;
  };
}

// Keeps the head of the open spread in sight while the user is further down in it. Showing it makes the list
// shorter from above, so the list is moved by as much and nothing jumps.
function pinHead() {
  const pin = byId('pinned');
  const node = opened < 0 ? null : byId('spreads').children[opened];
  const shown = pin.classList.contains('shown');
  if (node && (settingsOpen() || !node.offsetHeight)) return; // hidden, or not laid out yet
  const view = byId('view');
  const height = shown ? pin.offsetHeight : 0;
  const top = view.getBoundingClientRect().top - height; // of the list without the pinned head
  const box = node && node.getBoundingClientRect();
  const wanted = Boolean(box) && box.top < top - 4 && box.bottom > top + 90;
  if (wanted === shown) return;
  const before = view.scrollTop;
  pin.classList.toggle('shown', wanted);
  view.scrollTop = wanted ? before + pin.offsetHeight : Math.max(0, before - height);
}
// Small pictures that are ready now take the place of the templates, without drawing the list again.
function showSmalls() {
  const heads = [...byId('spreads').children].map((node, index) => [node.querySelector('.thumb'), index]);
  for (const [old, index] of [...heads, [byId('pinned').querySelector('.thumb'), opened]]) {
    const spread = state.spreads[index];
    const source = old && spread && !old.classList.contains('with-picture') && drawing.smallPicture(spread);
    if (source) old.parentNode.replaceChild(thumb(spread.layout, spread, source), old);
  }
}
function fillPinned(problems) {
  const pin = byId('pinned');
  pin.innerHTML = '';
  const spread = state.spreads[opened];
  if (spread) {
    const own = problems.filter(({ index }) => index === opened);
    pin.appendChild(headOf(spread, opened, own));
    const tabs = drawing.tabs(spread, pageTitle(own), () => scrollToOpen()); // to the top of the tab that was chosen
    if (tabs) pin.appendChild(tabs);
  }
  pinHead();
}

// Shows a spread in the window of InDesign.
const showPages = index => justLook(async () => {
  const spread = state.spreads[index];
  if (!state.chapter || !spread || !spread.at) throw new Error('Trang này chưa có trong InDesign. Bấm Dàn trang trước.');
  await engine.ready();
  const pages = await draw.visit(state.chapter, { picture: spread.picture, at: spread.at });
  return `${spreadName(index)}: trang ${pages} trong InDesign.`;
});

const hasText = spread => spread.from > 0;
function neighbour(index) { // the next spread with text
  for (let i = index + 1; i < state.spreads.length; i++) if (hasText(state.spreads[i])) return i;
  return -1;
}

function change(work) {
  work();
  render();
  save();
}

function card(spread, index, problems) {
  const open = index === opened;
  const node = element('div', 'spread' + (open ? ' open' : '') + (problems.some(({ kind }) => !kind) ? ' bad' : ''));
  node.appendChild(headOf(spread, index, problems));
  if (open) node.appendChild(details(spread, index, problems));
  return node;
}

function headOf(spread, index, problems) {
  const layout = layouts[spread.layout];
  const open = index === opened;
  const filled = hasText(spread) ? Math.round(100 * textHeight(spread, state.heights) / layout.capacity) : 0;
  const head = element('div', 'line spread-head');
  head.setAttribute('role', 'button');
  head.setAttribute('tabindex', '0');
  onPress(head, () => { opened = open ? -1 : index; render(); scrollToOpen(index); });
  head.appendChild(thumb(spread.layout, spread, drawing.smallPicture(spread)));
  const info = element('div', 'spread-info');
  const title = element('div', 'line');
  title.appendChild(element('span', 'pages', spreadName(index)));
  title.appendChild(element('span', 'spread-name grow cut', layout.name));
  if (hasText(spread)) title.appendChild(element('span', 'fill' + (filled > 100 ? ' over' : ''), filled + '%'));
  info.appendChild(title);
  const scene = layout.picture && spread.scenes.find(item => item.description);
  const below = element('div', 'line'); // where the work stands, then what it is about
  if (weightNames[spread.weight]) below.appendChild(element('span', 'weight', weightNames[spread.weight]));
  const drawn = drawing.tag(spread);
  if (drawn) below.appendChild(element('span', 'drawn', drawn));
  if (problems.some(({ kind, kept }) => kind && !kept)) below.appendChild(element('span', 'advice', 'Gợi ý'));
  below.appendChild(element('div', 'spread-text grow cut', scene ? cardIds(spread).map(id => id + ' · ').join('') + scene.description : hasText(spread) ? state.script.pairs[spread.from - 1].vi.text : 'Chưa có mô tả hình'));
  info.appendChild(below);
  if (hasText(spread)) {
    const track = element('div', 'track');
    const bar = element('div', 'bar' + (filled > 100 ? ' over' : ''));
    bar.style.width = Math.min(100, filled) + '%';
    track.appendChild(bar);
    info.appendChild(track);
  }
  head.appendChild(info);
  if (state.chapter && spread.at) {
    const jump = button('Tới trang', () => showPages(index), { free: true, hint: 'Hiện trang đôi này trong cửa sổ InDesign' });
    jump.classList.add('jump');
    head.appendChild(jump);
  }
  return head;
}

// The button that moves the last paragraph of a spread to the next one.
function giveButton(spread, index) {
  const next = neighbour(index);
  const last = next < 0;
  return button(last ? 'Đây là trang cuối, không có trang sau' : spread.to === spread.from ? 'Trang này chỉ còn 1 đoạn, không chuyển đi được'
    : `Chuyển đoạn ${spread.to} sang trang đôi ${next + 1}  ↓`, () => change(() => { spread.to--; state.spreads[next].from--; }),
  { disabled: last || spread.to === spread.from, hint: 'Đoạn cuối của trang này thành đoạn đầu của trang sau. Dùng khi trang này quá đầy.' });
}

const pageTitle = problems => (problems.some(({ kind, kept }) => kind && !kept) ? 'Trang · gợi ý' : 'Trang');
function details(spread, index, problems) {
  const layout = layouts[spread.layout];
  const body = element('div', 'spread-body');
  // What is wrong stands above everything; a mere suggestion waits in the tab "Trang", which says so.
  const advice = element('div');
  problems.filter(({ kept }) => !kept).forEach(problem => {
    const node = element('div', problem.kind ? 'remark' : 'problem', (problem.kind ? 'Gợi ý · ' : '') + problem.text);
    if (problem.kind) {
      const row = element('div', 'actions');
      row.style.marginTop = '5px';
      if (problem.kind === 'narrow') row.appendChild(button('Đưa hình sang trang riêng', () => change(() => {
        state.spreads = ownPage(state.spreads, index);
        opened = index + 1;
        scrollToOpen();
      }), { hint: 'Trang này thành trang chữ, hình cùng thẻ của nó thành trang toàn hình ngay sau. Không dùng AI' }));
      if ((problem.kind === 'small' || problem.kind === 'tight') && !problem.wide) row.appendChild(button('Đưa hình sang trang riêng', () => change(() => { state.spreads = ownPage(state.spreads, index); opened = index + 1; scrollToOpen(); }), { hint: 'Trang này thành trang chữ, hình cùng thẻ của nó thành trang toàn hình ngay sau. Không dùng AI' }));
      if (problem.kind === 'idle' || problem.wide) row.appendChild(button(`Đổi sang ${layouts[isPair(spread) ? 'hai-canh' : 'canh-rong'].name}`, () => change(() => setLayout(state.spreads, index, isPair(spread) ? 'hai-canh' : 'canh-rong')), { hint: 'Tranh đã vẽ vẫn giữ. Sau đó dàn lại trang này' }));
      row.appendChild(button('Giữ như vậy', () => change(() => keep(spread, problem.kind)), { hint: 'Ẩn gợi ý này. Đổi chữ hay kiểu trang thì panel xét lại' }));
      node.appendChild(row);
    }
    (problem.kind ? advice : body).appendChild(node);
  });
  if (state.chapter && spread.at && spread.built !== chapters.signature(spread, state.script.pairs)) {
    const { list, inPlace } = changedSpreads();
    const node = element('div', 'remark', 'Trang này đã đổi, trong InDesign vẫn là bản cũ.');
    const row = element('div', 'actions');
    row.style.marginTop = '5px';
    row.appendChild(button(inPlace ? (list.length > 1 ? `Dàn lại ${list.length} trang đã đổi` : 'Dàn lại trang này') : 'Dàn lại cả chương', inPlace ? rebuildPages : () => askWhole('Số trang đôi đã đổi.'),
      { on: true, hint: inPlace ? 'Chỉ dựng lại các trang đã đổi trong file InDesign này. Chỗ chỉnh tay trên các trang đó mất, trang khác giữ nguyên' : 'Đã thêm hoặc bớt trang đôi nên cần dựng lại cả chương' }));
    node.appendChild(row);
    body.appendChild(node);
  }
  if (problems.some(({ kept }) => kept)) advice.appendChild(button('Hiện lại gợi ý đã ẩn', () => change(() => { delete spread.kept; })));
  const canGive = hasText(spread) && neighbour(index) >= 0 && spread.to > spread.from;
  const own = cardIds(spread);
  drawing.focused(body, spread, {
    title: pageTitle(problems),
    content: node => { if (advice.childNodes.length) node.appendChild(advice); content(node, spread, index); },
    scene: layout.picture ? { title: own.length ? `Thẻ storyboard · ${own.join(', ')}` : 'Mô tả cảnh trong kế hoạch', fill: node => describe(node, spread, index) } : null,
    give: canGive ? () => giveButton(spread, index) : null,
    open: at => { opened = at; render(); scrollToOpen(); },
  });
  return body;
}

// The templates to choose from, as small pictures.
function layoutPart(part, spread, index) {
  const choices = layoutIds.filter(id => id !== 'tran-hinh' && (!layouts[id].old || id === spread.layout) && Boolean(layouts[id].opening) === (index === 0));
  if (!hasText(spread) || (choices.length < 2 && choices[0] === spread.layout)) return;
  const list = element('div', 'choices');
  for (const id of choices) {
    const choice = element('div', 'choice' + (id === spread.layout ? ' on' : ''));
    choice.setAttribute('role', 'button');
    choice.setAttribute('tabindex', '0');
    choice.setAttribute('title', layouts[id].name);
    choice.appendChild(thumb(id, spread));
    onPress(choice, () => {
      if (id === spread.layout) return;
      if (busy) { stillBusy(); return; }
      choosing = -1;
      change(() => setLayout(state.spreads, index, id));
    });
    list.appendChild(choice);
  }
  part('Kiểu trang: ' + layouts[spread.layout].name, list);
  leadPart(part, spread);
}

// On which page the one large figure stands.
const leadNames = { trai: 'Trang trái', phai: 'Trang phải', 'hai-ben': 'Cả hai' };
function leadPart(part, spread) {
  const { leads } = layouts[spread.layout];
  if (!leads) return;
  const row = element('div', 'actions');
  for (const side of leads) {
    row.appendChild(button(leadNames[side], () => change(() => { spread.lead = side; }), { on: side === leadSide(spread), hint: 'Nhân vật đứng lớn ở mép ngoài trang này, chữ ôm theo' }));
  }
  part('Nhân vật lớn ở', row);
}

// Once the pages are built: only the name of the template, which opens the others on a click.
function foldedLayouts(body, spread, index) {
  let list = null;
  const extra = [];
  layoutPart((label, content) => { if (list) extra.push([label, content]); else list = content; }, spread, index);
  if (!list) return;
  const shown = choosing === index;
  const head = element('div', 'line fold' + (shown ? ' open' : ''));
  head.setAttribute('role', 'button');
  head.setAttribute('tabindex', '0');
  head.setAttribute('aria-expanded', String(shown));
  head.setAttribute('title', shown ? 'Thu gọn' : 'Bấm để chọn kiểu trang khác, rồi dàn lại trang này. Tranh đã vẽ vẫn giữ');
  head.appendChild(element('span', 'grow cut', 'Kiểu trang: ' + layouts[spread.layout].name));
  head.appendChild(element('span', 'fold-mark', shown ? '–' : '+'));
  onPress(head, () => { choosing = shown ? -1 : index; render(); });
  body.appendChild(head);
  if (!shown) return;
  const box = element('div', 'fold-body');
  box.appendChild(list);
  extra.forEach(([label, content]) => partsIn(box)(label, content));
  body.appendChild(box);
}

const partsIn = body => (label, content) => {
  const node = element('div', 'part');
  node.appendChild(element('span', 'label', label));
  if (content) node.appendChild(content);
  body.appendChild(node);
  return node;
};

// What the picture of a spread shall show: its storyboard card, and the words the plan has for the scene.
function describe(body, spread, index) {
  const part = partsIn(body);
  cardParts(part, spread, index);
  const scenes = scenesOf(spread);
  (drawing.tellsGround(spread) ? [] : scenes).forEach(scene => { // a ground has one box, next to its button
    const side = (scenes.length === 3 ? { trai: 'Cảnh trái', giua: 'Cảnh giữa', phai: 'Cảnh phải' } : { trai: 'Hình trang trái', phai: 'Hình trang phải' })[scene.side] || (isCalm(spread) ? 'Nền sau chữ' : spread.card ? 'Cách dàn vào trang đôi' : 'Hình cả trang đôi');
    const text = element('textarea');
    text.value = scene.description;
    fitText(text);
    text.setAttribute('data-key', `canh|${spread.from}|${scene.side || ''}`);
    text.addEventListener('input', () => { scene.description = text.value; spread.scenes = scenes; fitText(text); });
    text.addEventListener('change', () => save());
    const node = part(side + (scene.characters.length ? ' · ' + scene.characters.join(', ') : ''), text);
    if (isCalm(spread)) node.appendChild(element('div', 'sub', 'Chỉ là không khí, không có người. Khi vẽ, màu và ánh sáng lấy theo tranh của trang hình bên cạnh.'));
    if (spread.card || scene.card) node.appendChild(element('div', 'sub', 'Tóm tắt của AI để chừa chỗ cho chữ. Nội dung tranh lấy từ thẻ ở trên, không lấy từ ô này.'));
  });
}

// The page itself: its text, its template, where it begins and ends.
function content(body, spread, index) {
  const layout = layouts[spread.layout];
  const part = partsIn(body);
  if (state.chapter) foldedLayouts(body, spread, index);

  if (spread.why) part('Vì sao AI chọn trang này', element('div', 'link-text', spread.why));
  if (hasText(spread)) {
    const text = element('div', 'script');
    // No scrolling box inside the list: in UXP it keeps the mouse wheel and the list stands still.
    for (let i = spread.from; i <= spread.to; i++) {
      if (!readAll && i > spread.from && i < spread.to) continue;
      const { vi } = state.script.pairs[i - 1];
      const row = element('div', 'paragraph');
      row.appendChild(element('span', 'number', String(i)));
      row.appendChild(element('div', 'grow' + (readAll ? '' : ' cut'), (vi.dialogue ? '– ' : '') + vi.text));
      text.appendChild(row);
    }
    text.appendChild(button(readAll ? 'Thu gọn' : `Xem hết ${spread.to - spread.from + 1} đoạn`, () => { readAll = !readAll; render(); }, { free: true }));
    part(`Chữ trên trang này: đoạn ${spread.from}–${spread.to}`, text);
  }
  if (!state.chapter) layoutPart(part, spread, index); // else one line at the top, see details()
  if (!layout.picture) cardParts(part, spread, index);

  state.links.filter(link => link.paragraph >= spread.from && link.paragraph <= spread.to).forEach(link => {
    const node = part(`Nối với chương ${link.chapter}`, element('div', 'link-text', `${link.note} (“${link.quote}”, đoạn ${link.paragraph})`));
    const row = element('div', 'actions');
    row.style.marginTop = '4px';
    row.appendChild(button('Bỏ liên kết này', () => change(() => { state.links = state.links.filter(one => one !== link); }),
      { hint: 'Không ghi liên kết này vào bản dàn trang nữa. Mô tả hình giữ nguyên, bạn sửa ở ô phía trên nếu cần.' }));
    node.appendChild(row);
  });

  const next = neighbour(index);
  const pages = at => `đôi ${at + 1}`;
  if (hasText(spread)) {
    const move = element('div', 'stack');
    const last = next < 0;
    move.appendChild(giveButton(spread, index));
    if (!last) {
      move.appendChild(button(`Lấy đoạn ${state.spreads[next].from} từ trang ${pages(next)} về đây  ↑`, () => change(() => {
        spread.to++;
        state.spreads[next].from++;
        if (state.spreads[next].from > state.spreads[next].to) state.spreads.splice(next, 1);
      }), { hint: 'Đoạn đầu của trang sau về cuối trang này. Dùng khi trang này còn trống. Nếu trang sau hết chữ thì trang đó được bỏ.' }));
    }
    part('Dời chữ giữa hai trang', move);
  }

  const actions = element('div', 'actions');
  if (hasText(spread)) {
    actions.appendChild(button('Tách thành 2 trang đôi', () => change(() => {
      const middle = Math.floor((spread.from + spread.to) / 2);
      state.spreads.splice(index + 1, 0, { from: middle + 1, to: spread.to, layout: 'canh-rong', dark: 'khong', scenes: [] });
      spread.to = middle;
    }), { disabled: spread.to === spread.from, hint: 'Nửa đầu số đoạn ở lại, nửa sau sang một trang đôi mới ngay phía sau.' }));
    actions.appendChild(button('Thêm trang toàn hình', () => change(() => {
      state.spreads.splice(index + 1, 0, { from: 0, to: 0, layout: 'tran-hinh', dark: 'khong', scenes: [] });
      opened = index + 1;
      scrollToOpen();
    }), { hint: 'Chèn một trang đôi chỉ có hình, không chữ, ngay sau trang này.' }));
  } else {
    actions.appendChild(button('Bỏ trang hình này', () => change(() => { state.spreads.splice(index, 1); opened = -1; }), { hint: 'Không ảnh hưởng đến chữ.' }));
  }
  if (layout.picture && hasText(spread)) {
    for (const [side, label] of [['trai', 'Nền tối trang trái'], ['phai', 'Nền tối trang phải']]) {
      const other = isDark(spread, side === 'trai' ? 'phai' : 'trai');
      const on = isDark(spread, side);
      actions.appendChild(button(label, () => change(() => {
        spread.dark = on ? (other ? (side === 'trai' ? 'phai' : 'trai') : 'khong') : other ? 'ca-hai' : side;
      }), { on, hint: 'Chữ trên trang này thành màu sáng. Dùng cho cảnh đêm hoặc trong nhà tối. Bấm lần nữa để tắt.' }));
    }
  }
  part('Trang đôi', actions);
}

function render() {
  const list = byId('spreads');
  const view = byId('view');
  const top = view.scrollTop; // drawing the list again must not move it
  const restore = keepPlace();
  list.innerHTML = '';
  showStep();
  if (!state.script || !state.spreads.length) { byId('pinned').classList.remove('shown'); return; }
  showBoard();
  show('chapter-draw', drawing.chapterPart(byId('chapter-draw')));
  const problems = checkPlan(state.spreads, state.heights, state.board ? state.board.cards : [], state.spreads.map(spread => drawing.shotOf(spread)));
  const [wrong, advice] = [problems.filter(({ kind }) => !kind).length, problems.filter(({ kind, kept }) => kind && !kept).length];
  const pictures = state.spreads.filter(spread => layouts[spread.layout].picture).length;
  const changed = changedSpreads().list.length;
  byId('plan-place').textContent = !state.chapter ? (state.desk ? `${chapters.baseName(state.desk.folder)} · chưa dàn trang` : 'Chưa dàn trang')
    : chapters.baseName(state.chapter.folder) + (changed ? ` · ${changed} trang đã đổi, cần dàn lại` : ` · ${state.chapter.code}.indd`);
  byId('plan-place').className = 'sub cut' + (changed ? ' warning' : '');
  byId('plan-place').setAttribute('title', state.chapter || state.desk ? (state.chapter || state.desk).folder : '');
  byId('plan-summary').textContent = [`${state.spreads.length} trang đôi`, `${pictures} hình`,
    wrong ? `${wrong} chỗ cần sửa` : 'vừa chữ', advice ? `${advice} gợi ý` : ''].filter(Boolean).join(' · ');
  state.spreads.forEach((spread, index) => list.appendChild(card(spread, index, problems.filter(problem => problem.index === index))));
  view.scrollTop = top;
  fillPinned(problems);
  restore();
  drawing.makeSmalls();
}

function restore() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(storeKey));
  } catch {
    // Start empty.
  }
  if (!saved) return;
  Object.assign(state.paths, saved.paths);
  state.key = saved.key || 'auto';
  state.brain = saved.brain === 'claude' ? 'claude' : 'codex';
  state.model = saved.model || '';
  state.effort = saved.effort || '';
  state.claudeModel = saved.claudeModel || '';
  state.claudeEffort = saved.claudeEffort || '';
  state.painter = saved.painter === 'flow' ? 'flow' : 'codex';
  state.asideNotes = saved.asideNotes !== false;
  showNotes();
  state.flowSize = flowSizes.some(([id]) => id === saved.flowSize) ? saved.flowSize : '2k';
  showPainter();
  state.board = saved.board || null;
  fields.forEach(id => { byId(id).value = (saved.values && saved.values[id]) || ''; });
  const old = /^T(\d+)_C(\d+)$/.exec((saved.values && saved.values.code) || ''); // the first versions kept "T53_C01"
  if (old && !code()) { byId('volume').value = String(Number(old[1])); byId('chapter').value = String(chapterInName(state.paths.vi.split(/[\\/]/).pop()) || Number(old[2])); }
  showStep();
  showPaths();
  if (!saved.spreads || !saved.spreads.length) {
    if (saved.desk && !saved.desk.planned && chapters.exists(saved.desk.folder)) state.desk = { ...saved.desk, savedAt: chapters.savedAt(saved.desk.folder), blocked: false };
    return;
  }
  waiting = saved;
  showStep();
  showWaiting();
}

// Shows the last plan. It stays saved as it is when InDesign or a file cannot be reached.
const showWaiting = () => run(async () => {
  const saved = waiting;
  const place = saved.chapter || saved.desk;
  if (place && chapters.exists(place.folder + '/' + chapters.planName)) { await openChapter(place.folder, false); return; }
  await loadScript();
  if (!saved.text && saved.source !== fingerprint(state.text)) throw new Error('Kịch bản đã đổi từ lần trước. Hãy chia trang lại.');
  takePlan(saved.spreads.map(({ picture, built, at, ...spread }) => spread), { links: saved.links, verdict: saved.verdict, warning: compareText(saved.text) });
  await keepDesk(); // plans of before had no folder until they were laid out
});

for (const key of ['vi', 'en']) onPress(byId('pick-' + key), () => leave(() => run(() => pick(key)), false));
onPress(byId('pick-folder'), () => run(() => pick('folder')));
onPress(byId('pick-book-folder'), () => run(() => pick('book', 'folder')));
onPress(byId('pick-book-file'), () => run(() => pick('book')));
onPress(byId('clear-book'), () => { state.paths.book = ''; showPaths(); save(); });
onPress(byId('pick-board'), pickBoard);
onPress(byId('clear-board'), () => { state.board = null; if (waiting) waiting.board = null; state.spreads.forEach(spread => cardIds(spread).forEach(id => dropCard([spread], id))); showPaths(); render(); save(); });
for (const key of ['auto', 'yes', 'no']) onPress(byId('key-' + key), () => { state.key = key; showKey(); save(); });
const planned = () => Boolean(state.script && state.spreads.length);
function ask(text, yes, no, action) {
  closeSettings(); // its buttons are the ones at the bottom of the form
  asking = { text: byId('status').textContent, bad: byId('status').className === 'bad', yes, no, action };
  say(text);
  byId('status').className = 'ask';
  showStep();
}
function answer(accepted) {
  const before = asking;
  asking = null;
  showStep();
  say(before.text, before.bad);
  if (accepted) before.action();
}
// Planning again throws away the plan and what was edited in it, so the panel asks first.
const askPlan = () => ask('Chia lại cả chương? AI sẽ tạo kế hoạch mới, thay kế hoạch đang có và các chỗ bạn đã chỉnh.'
  + (state.chapter ? ' Bản đã dàn và tranh đã vẽ vẫn nằm trong thư mục cũ, nhưng không tự sang kế hoạch mới.' : state.desk ? ' Kế hoạch cũ vẫn mở lại được ở Chương đang làm › Hiện bản cũ.' : ''), 'Bỏ và chia lại', 'Giữ kế hoạch', () => { say('Đang chuẩn bị chia lại…'); planWithAI(); });
byId('primary').addEventListener('click', () => {
  if (busy) return;
  if (asking) answer(true);
  else if (planned() && changedSpreads().inPlace) rebuildPages();
  else if (planned()) buildPages();
  else if (waiting) showWaiting();
  else planWithAI();
});
onPress(byId('second'), () => {
  if (asking) answer(false);
  else if (planned() || waiting) askPlan();
  else planDraft();
});
onPress(byId('cancel'), () => { cancelled = true; enable(byId('cancel'), false); });
onPress(byId('connect'), () => connection.state === 'old' ? openSettings('update') : connect());
onPress(byId('stop-connector'), stopConnector);
onPress(byId('account-refresh'), async () => {
  const was = connection.status && connection.status.auth;
  await readAccount();
  if (connection.status && connection.status.auth !== was) checkSession(connection.session); // signed in or out meanwhile
});
onPress(byId('settings-toggle'), () => (settingsOpen() ? closeSettings() : openSettings()));
onPress(byId('settings-back'), closeSettings);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSettings(); });
for (const id of settingsTabs) onPress(byId('tab-' + id), () => showTab(id));
onPress(byId('update-check'), () => checkInDesignUpdate(true));
onPress(byId('update-install'), installInDesignUpdate);
onPress(byId('update-open-ccx'), () => run(async () => {
  if (!updateInfo?.manualCcx) return;
  const failure = await shell.openPath(updateInfo.manualCcx, 'Mở bộ cài TTPQ Dàn trang bằng Adobe Creative Cloud');
  if (failure) throw new Error(failure);
}));
onPress(byId('update-releases'), () => run(async () => {
  const failure = await shell.openExternal(releasesPage, 'Mở trang tải TTPQ');
  if (failure) throw new Error(failure);
}));
byId('style').addEventListener('change', () => {
  const id = (byId('style').choices || [])[byId('style').selectedIndex];
  if (!id || id === state.preset) return;
  state.preset = id;
  save();
  closeStyle();
  showLibrary();
});
onPress(byId('style-edit'), async () => {
  const { id, name, style } = await showLibrary();
  if (styles.isOwn(id)) openStyle(id, name, style);
  else openStyle('', name.split(' · ')[0] + ' · Bản của tôi', style);
});
onPress(byId('style-new'), () => openStyle('', '', ''));
onPress(byId('style-save'), saveStyle);
onPress(byId('style-cancel'), closeStyle);
byId('style-words').addEventListener('input', countStyle);
onPress(byId('pick-profiles'), () => run(async () => {
  const folder = await storage.localFileSystem.getFolder();
  if (folder) await setProfiles(folder.nativePath);
}));
onPress(byId('shared-profiles'), () => setProfiles(''));
for (const [id, on] of [['notes-aside', true], ['notes-stay', false]]) onPress(byId(id), () => { state.asideNotes = on; save(); showNotes(); });
onPress(byId('notes-now'), moveNotes);
for (const id of ['codex', 'flow']) onPress(byId('painter-' + id), () => { state.painter = id; save(); showPainter(); showConnection(); });
for (const id of ['codex', 'claude']) onPress(byId('brain-' + id), () => { state.brain = id; save(); showConnection(); });
for (const id of ['claude-install', 'claude-login', 'claude-info']) onPress(byId(id), () => claudeStep(id));
onPress(byId('setup-toggle'), () => { editing = !editing; showStep(); });
for (const id of ['model', 'effort', 'claudeModel', 'claudeEffort']) {
  byId(id).addEventListener('change', () => {
    const value = (byId(id).choices || [])[byId(id).selectedIndex];
    if (value === undefined || value === state[id]) return;
    state[id] = value;
    save();
    showConnection(); // each model has its own efforts
  });
}
fields.forEach(id => byId(id).addEventListener('change', () => {
  save();
  if ((id === 'volume' || id === 'chapter') && code()) run(() => keepDesk());
  if (id === 'first') { if (book) { book.ranges = null; showBook(); } } else showStep();
}));
for (const id of ['volume', 'chapter']) byId(id).addEventListener('input', showCode);
onPress(byId('book-toggle'), () => {
  const closed = byId('book').classList.contains('hide');
  show('book', closed);
  byId('book-toggle').textContent = closed ? 'Thu gọn' : 'Mở';
});
for (const type of ['wheel', 'mousedown']) byId('view').addEventListener(type, stopScrolling);
byId('view').addEventListener('mousedown', event => { inList = byId('spreads').contains(event.target); });
byId('view').addEventListener('scroll', pinHead);
setInterval(pinHead, 400); // pictures that load late, and scrolling that UXP does not tell of
onPress(byId('translate'), translate);
let before = null; // what the panel said when a dialog got in the way
patience.watch({
  isCancelled: () => cancelled,
  changed: () => {
    if (patience.isWaiting()) { if (told.text !== patience.closeIt) before = { text: told.text, bad: told.bad }; say(patience.closeIt, true); }
    else if (before && told.text === patience.closeIt) { say(before.text, before.bad); before = null; }
  },
});

const drawing = require('./draw-view.js')({
  showPages, showSmalls, connected: () => ['ready', 'login'].includes(connection.state),
  openSpread: at => { opened = at; render(); scrollToOpen(); },
  element, button, onPress, fitText, run, justLook, isBusy: () => busy, say, needConnector, needPainter, painter, allowCancel, isCancelled: () => cancelled, state, render, savePlan: () => save(),
  chosenModel,
  openSettings,
  focusOn: name => { if (state.spreads[opened] && state.spreads[opened].picture === name) scrollToOpen(); },
});

// A wide panel shows the picture and the content of a placed page side by side. Two limits, so that it does
// not flicker while the panel is dragged around one.
let wide = false;
function layoutPanel() {
  const width = document.body.clientWidth;
  const { classList } = document.body;
  if (width) classList[width >= (classList.contains('settings-wide') ? 420 : 440) ? 'add' : 'remove']('settings-wide');
  if (!width || wide === (width >= (wide ? 640 : 660))) return;
  wide = !wide;
  classList[wide ? 'add' : 'remove']('wide');
  const typing = document.activeElement && /^(textarea|input)$/i.test(document.activeElement.tagName || '');
  if (!typing) render(); // the text boxes of a tab that was away get their height
}
window.addEventListener('resize', layoutPanel);
setInterval(layoutPanel, 500); // in case UXP does not report a resize of the panel
onPress(byId('open-folder'), () => leave(() => pickChapter('folder')));
onPress(byId('open-file'), () => leave(() => pickChapter('file')));
onPress(byId('new-chapter'), () => leave(newChapter));
onPress(byId('work-older'), () => { allDrafts = !allDrafts; drawWork(); });
onPress(byId('work-toggle'), () => { listing = !listOpen(); showWorkHead(); if (listing) run(showWork); });
onPress(byId('export-plan'), exportPlan);
onPress(byId('pack'), packChapter);
onPress(byId('reload'), reloadPage);
onPress(byId('open-en'), openEnglish);
onPress(byId('check-pictures'), checkPictures);
onPress(byId('number-one'), numberOne);
onPress(byId('pick-book'), pickBook);
onPress(byId('number'), numberBook);
// Now and then the panel gets an empty InDesign module that never fills, however long it waits.
// Loading the page again helps, sometimes only after a few tries; then the user gets a button.
const reloadKey = storeKey + '-reloads';
const waits = [500, 2000, 5000, 5000, 5000];
function reloadPage() {
  say('Đang tải lại panel…');
  setTimeout(() => window.location.reload(), 100);
}
function cannotReach(message) {
  say(message.replace(/Hãy đóng rồi mở lại panel/, 'Bấm Tải lại panel') + (waiting ? '\nKế hoạch trang của bạn vẫn được giữ, sẽ hiện lại khi nối được.' : ''), true);
  show('reload', true);
}

async function start() {
  showPaths();
  showStep();
  say('Chọn hai file .txt khớp nhau từng đoạn: dòng đầu là tiêu đề, mỗi dòng sau là một đoạn, lời thoại bắt đầu bằng “-”.');
  showConnection();
  showPainter();
  showNotes();
  try {
    await engine.ready();
    localStorage.removeItem(reloadKey);
  } catch (error) {
    let tries = { count: 0, at: 0 };
    try { tries = JSON.parse(localStorage.getItem(reloadKey)) || tries; } catch { /* start over */ }
    if (Date.now() - tries.at > 120_000) tries.count = 0;
    if (tries.count < waits.length) {
      localStorage.setItem(reloadKey, JSON.stringify({ count: tries.count + 1, at: Date.now() }));
      say('Đang nối với InDesign…');
      setTimeout(() => window.location.reload(), waits[tries.count]);
      return;
    }
    cannotReach(error.message);
  }
  try { // the first pictures already need these two
    const { preset, profiles } = JSON.parse(localStorage.getItem(storeKey)) || {};
    Object.assign(state, { preset: preset || '', profiles: profiles || '' });
  } catch { /* as in the Photoshop panel */ }
  await drawing.refresh();
  restore();
  try { await showWork(); } catch (error) { console.error(error); }
  watchConnection();
}

start();
