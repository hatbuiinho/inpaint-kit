// Drawing inside the card of a spread: four sketches to choose from with the real text on them, and
// the finished picture. The work itself is in draw.js.
const fs = require('fs');
const { storage, shell } = require('uxp');
const engine = require('./engine.js');
const draw = require('./draw.js');
const { wrapNames, roleNames } = require('./draw-plan.js');
const { signature } = require('./chapter.js');
const { layouts, textHeight, isCalm, isPair, scenesOf, besides, leadOf, leadSide } = require('./plan.js');
const direction = require('./direction.js');
const { promptOf, peopleOf, setField } = require('./storyboard.js');
const { wanted, pool, inFours } = require('./draw-batch.js');
const patience = require('./patience.js');

const roles = Object.keys(roleNames);
const url = path => 'file:' + path;
const nameOf = path => path.split(/[\\/]/).pop();

// The helpers of panel.js, so that both parts look and behave alike. state: the one of panel.js.
// focusOn: puts the card of a picture at the top of the list, when it is the open one.
module.exports = ({ element, button, onPress, focusOn, fitText, run, justLook, isBusy, say, needConnector, needPainter, painter, allowCancel, isCancelled, chosenModel, state, render, savePlan, openSettings, openSpread, showPages, connected, showSmalls }) => {
  let settings = { presets: [], choices: [], profiles: '', sharedProfiles: '' };
  let profiles = [];
  let mood = { note: '', arc: '' }; // the spirit of the chapter, see draw.js
  let looks = {}; // by character: how they look, in words, for the whole chapter
  const records = new Map(); // by the name of the picture, for the chapter that is open
  const folds = new Map(); // "picture|part" → opened or closed by the user, until the panel closes
  const sides = new Map(); // by picture: the tab the user chose, 'hinh', 'prompt' or 'noi-dung'
  const views = new Map(); // by picture: 'phac' or 'dep', what the user chose to look at
  const fresh = new Set(); // pictures whose sketches are newer than their finished pictures
  const loaded = new Map(); // pictures already read, as data: addresses
  const smalls = new Map(); // the small ones, by the file they show
  const broken = new Set(); // files no small picture can be made of

  async function refresh() {
    records.clear();
    forget();
    batch.ticks.clear();
    batch.rows = [];
    for (const key of Object.keys(shownFrom)) shownFrom[key] = 0;
    await reload();
  }

  // After a change in Cài đặt: people who had no profile get theirs, what the user chose stays.
  async function reload() {
    looks = state.chapter ? draw.readLooks(state.chapter) : {};
    mood = state.chapter ? draw.readMood(state.chapter) : { note: '', arc: '' };
    settings = draw.readSettings({ preset: state.preset, profiles: state.profiles });
    profiles = await draw.profilesIn(settings.profiles);
    for (const record of records.values()) fillPeople(record);
    return { ...settings, count: profiles.length };
  }

  // Whoever has no picture gets one as soon as the folder of profiles holds it; never the one the user took away.
  const plainName = path => nameOf(path).normalize('NFC');
  const peopleIn = record => [record, ...Object.values(record.parts || {})].flatMap(part => part.people);
  function fillPeople(record) {
    for (const person of peopleIn(record)) {
      // Taken away on the other pages, so a page that is new does not bring it back.
      const gone = person.path && !person.picked && [...records.values()].flatMap(peopleIn).find(one => one.character === person.character && !one.path && one.refused === plainName(person.path));
      if (gone) Object.assign(person, { path: '', refused: gone.refused });
      draw.fillPerson(person, profiles, settings.profiles);
    }
  }

  function recordOf(spread) {
    if (!state.chapter || !spread || !spread.picture) return null;
    if (!records.has(spread.picture)) {
      const characters = (spread.scenes || []).flatMap(scene => scene.characters || []);
      records.set(spread.picture, draw.load(state.chapter, spread.picture, characters, profiles, settings.profiles));
      fillPeople(records.get(spread.picture));
    }
    const record = records.get(spread.picture);
    keepGround(spread, record);
    record.lead = leadOf(spread, cardOf(spread.card), record.direction);
    draw.takeShape(record, isPair(spread));
    keepParts(spread, record);
    const card = cardOf(spread.card);
    if (card && record.card !== card.id && !record.options.length && !record.finals.length) {
      const old = cardOf(record.card);
      if (!record.prompt.trim() || (old && record.prompt === promptOf(old))) fillCard(record, card);
    }
    return record;
  }

  // Two scenes on one spread: each side has its own card, prompt, people and pictures. A side that gets another
  // card starts anew; its old pictures stay in the folder.
  function keepParts(spread, record) {
    if (!isPair(spread)) return;
    record.parts = record.parts || {};
    if (!record.finals.length) record.recheck = false; // the frames are measured when they are drawn
    for (const scene of scenesOf(spread)) {
      const known = record.parts[scene.side];
      const card = cardOf(scene.card);
      if (known && known.card === (scene.card || '') && (card || known.told === scene.description)) continue;
      const old = known && cardOf(known.card);
      if (known && !card && !known.card && known.prompt !== known.told) { known.told = scene.description; continue; } // the user's own words
      if (known && old && !card && known.finals.length) { known.card = ''; known.told = scene.description; continue; }
      const people = [...new Set([...scene.characters, ...(card ? peopleOf(card).filter(name => !draw.namedIn(scene.characters.join(' '), [{ character: name }]).length) : [])])]
        .map(character => ({ character, path: draw.profilePath(character, profiles, settings.profiles) }));
      record.parts[scene.side] = { ...draw.newPart({ card: scene.card || '', prompt: card ? promptOf(card) : scene.description, people }), told: scene.description };
      fillPeople(record);
    }
  }
  const pairOf = record => { const spread = spreadOf(record); return spread && isPair(spread) ? spread.layout : ''; };

  // A calm ground is told by the words of the plan, and follows them until the user writes others. What the
  // record said before, with its card and people, comes back with another template.
  function keepGround(spread, record) {
    const words = spread.scenes.map(scene => scene.description).filter(Boolean).join('\n');
    if (!isCalm(spread)) {
      if (record.ground !== undefined) { Object.assign(record, { prompt: record.scenePrompt || '' }); delete record.ground; delete record.scenePrompt; }
    } else if (record.ground === undefined) Object.assign(record, { scenePrompt: record.prompt, prompt: words, ground: words });
    else if (record.ground !== words) { if (record.prompt === record.ground) record.prompt = words; record.ground = words; }
  }
  const spreadOf = record => state.spreads.find(({ picture }) => picture === record.name);
  const isGround = record => isCalm(spreadOf(record));
  // The picture a calm ground goes on from, and the finished one of it when there is one.
  function groundOf(spread) {
    if (!isCalm(spread)) return null;
    const [at] = besides(state.spreads, state.spreads.indexOf(spread));
    const record = at === undefined ? null : recordOf(state.spreads[at]);
    return { number: at === undefined ? 0 : at + 1, record, path: record && record.finals.length ? draw.pictureOf(currentOf(record)) : '' };
  }

  // The storyboard card of a spread becomes its prompt, once; what the user wrote is never replaced
  // without asking for it.
  const cardOf = id => (id && state.board && state.board.cards.find(card => card.id === id)) || null;
  function fillCard(record, card) {
    Object.assign(record, { card: card.id, promptUndo: record.prompt.trim() ? record.prompt : null, prompt: promptOf(card), promptWrap: 'khong', ideas: null });
    for (const character of peopleOf(card)) {
      if (!draw.namedIn(record.people.map(one => one.character).join(' '), [{ character }]).length) record.people.push({ character, path: draw.profilePath(character, profiles, settings.profiles) });
    }
    fillPeople(record);
  }
  // The part of a record that draws a card: one of its two scenes.
  const partWith = (record, id) => record && record.parts && Object.values(record.parts).find(part => id && part.card === id);
  function useCard(spread, id = spread.card) {
    const record = recordOf(spread);
    const card = cardOf(id);
    if (isPair(spread)) {
      const part = partWith(record, id);
      if (part && card) { part.prompt = promptOf(card); save(record); }
      return;
    }
    if (!record || !card || record.prompt === promptOf(card)) return;
    fillCard(record, card);
    showPrompt(record);
    save(record);
  }
  // A card is changed by hand: the prompt made from it changes too, unless the user wrote another one.
  const promptBoxes = new Map(); // by picture, those on the page
  const usersOf = card => state.spreads.filter(spread => spread.card === card.id).map(recordOf).filter(record => record && record.card === card.id);
  const pairsOf = card => state.spreads.filter(spread => isPair(spread) && spread.picture).map(recordOf).filter(record => partWith(record, card.id));
  function editCard(card, field, text) {
    const before = promptOf(card);
    const following = usersOf(card).filter(record => record.prompt === before);
    const scenes = pairsOf(card).map(record => [record, partWith(record, card.id)]).filter(([, part]) => part.prompt === before);
    setField(card, field, text);
    for (const record of following) {
      record.prompt = promptOf(card);
      const box = promptBoxes.get(record.name);
      if (box) { box.value = record.prompt; fitText(box); }
    }
    for (const [record, part] of scenes) {
      part.prompt = promptOf(card);
      const box = promptBoxes.get(record.name + '|' + card.id);
      if (box) { box.value = part.prompt; fitText(box); }
    }
  }
  const keepCard = card => [...usersOf(card), ...pairsOf(card)].forEach(save);
  const showPrompt = record => { sides.set(record.name, 'prompt'); };

  const isStale = spread => spread.built !== signature(spread, state.script.pairs);
  const openDoc = () => draw.chapter(state.chapter);

  // UXP shows no picture from a path outside the plugin, so it gets the bytes.
  function dataOf(path) {
    try {
      const bytes = new Uint8Array(fs.readFileSync(url(path)));
      let text = '';
      for (let i = 0; i < bytes.length; i += 8190) text += btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + 8190)));
      return 'data:image/png;base64,' + text;
    } catch {
      return '';
    }
  }
  function forget() { loaded.clear(); smalls.clear(); }

  // ---- The picture in the head of a spread ----

  // The file that stands for the spread now: the picture agreed to or on show, else the sketch. '' while there is
  // none, and when text or template were changed since, as it would show a page that is no more.
  function shownFile(spread) {
    const record = layouts[spread.layout].picture && spread.picture && !isStale(spread) ? recordOf(spread) : null;
    const one = record && (currentOf(record) || draw.sketchOf(record));
    return one ? draw.pictureOf(one) : '';
  }
  function smallPicture(spread) {
    const file = shownFile(spread);
    if (!file) return '';
    if (!smalls.has(file)) {
      const data = draw.hasSmall(file) ? dataOf(draw.smallOf(file)) : '';
      if (!data) return '';
      smalls.set(file, data);
    }
    return smalls.get(file);
  }
  // Makes the missing ones a few at a time, so that a drawing never waits long for them. Without a word: the
  // template is shown meanwhile.
  let making = false;
  async function makeSmalls() {
    if (making || !state.chapter || !connected()) return;
    making = true;
    try {
      for (;;) {
        const files = [...new Set(state.chapter ? state.spreads.map(shownFile) : [])].filter(file => file && !broken.has(file) && !draw.hasSmall(file)).slice(0, 4);
        if (!files.length || !connected()) break;
        (await draw.makeSmall(files)).forEach(file => broken.add(file));
        files.filter(file => !draw.hasSmall(file)).forEach(file => broken.add(file));
        showSmalls();
      }
    } catch (error) {
      console.error(error); // the next render asks again
    } finally {
      making = false;
    }
  }

  function address(path) {
    if (!loaded.has(path)) {
      const data = dataOf(path);
      if (!data) return '';
      if (loaded.size > 24) loaded.delete(loaded.keys().next().value);
      loaded.set(path, data);
    }
    return loaded.get(path);
  }

  // The picture includes 3 mm of bleed on every side, the text layer ends at the edge of the page.
  function preview(one, className) {
    const box = element('div', 'sheet ' + className);
    for (const [path, kind] of [[draw.pictureOf(one), 'under'], [one.text, 'over']]) {
      const image = element('img', kind);
      image.setAttribute('src', address(path));
      box.appendChild(image);
    }
    return box;
  }

  async function openImage(path) {
    const failure = await shell.openPath(path, 'Mở tranh bằng ứng dụng xem ảnh của máy');
    if (failure) throw new Error('Không mở được ảnh: ' + failure);
  }

  // With the text, as the page will look. list: one picture, or the four sketches.
  const openView = list => justLook(async () => {
    if (!draw.hasView(list)) {
      if (!isBusy()) { // else the Connector is at work already, and "Hủy" belongs to that work
        allowCancel();
        await needConnector();
        say('Đang ghép tranh với chữ để xem lớn…');
      }
      await draw.makeView(list);
    }
    await openImage(draw.viewOf(list));
    return 'Đã mở ảnh bằng ứng dụng xem ảnh của máy.';
  });

  // The large picture of the panel, and the ways to see it larger.
  function largeView(one) {
    const box = element('div');
    box.appendChild(preview(one, 'large'));
    const actions = element('div', 'actions');
    actions.appendChild(button('Xem lớn', () => openView([one]), { free: true, hint: 'Cả trang kèm chữ, mở bằng ứng dụng xem ảnh của máy' }));
    actions.appendChild(button('Chỉ xem tranh', () => justLook(async () => { await openImage(draw.pictureOf(one)); return one.edited ? 'Đã mở tranh đã sửa trong Photoshop.' : 'Đã mở file tranh gốc.'; }), { free: true, hint: 'File tranh, không có chữ' }));
    box.appendChild(actions);
    return box;
  }

  const save = record => draw.store(state.chapter, record).catch(error => say(error.message, true));

  // set keeps the value at every key, so that a button pressed right away already sees it.
  // key: names the box, so that the caret comes back to it when the list is drawn again; see render() in panel.js.
  function area(record, value, set, key) {
    const box = element('textarea');
    box.setAttribute('data-key', record.name + '|' + key);
    box.value = value;
    fitText(box);
    box.addEventListener('input', () => { set(box.value); fitText(box); });
    box.addEventListener('change', () => { set(box.value); save(record); });
    return box;
  }

  function part(parent, label, ...content) {
    const node = element('div', 'part');
    if (label) node.appendChild(element('span', 'label', label));
    content.forEach(one => node.appendChild(one));
    parent.appendChild(node);
    return node;
  }

  // One line that opens on a click. fill: puts the content into the node it gets, only when it is open.
  function fold(parent, key, title, fill, openAtFirst = false) {
    const open = folds.has(key) ? folds.get(key) : openAtFirst;
    const head = element('div', 'line fold' + (open ? ' open' : ''));
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.setAttribute('aria-expanded', String(open));
    head.appendChild(element('span', 'grow cut', title));
    head.appendChild(element('span', 'fold-mark', open ? '–' : '+'));
    onPress(head, () => { folds.set(key, !open); render(); });
    parent.appendChild(head);
    if (!open) return;
    const body = element('div', 'fold-body');
    fill(body);
    parent.appendChild(body);
  }

  const pickImage = async () => {
    const file = await storage.localFileSystem.getFileForOpening({ types: ['png', 'jpg', 'jpeg'] });
    return file ? file.nativePath.replace(/\\/g, '/') : '';
  };

  // Everybody of the chapter under one name, on all pages: [{ record, person }].
  const everywhere = character => state.spreads.map(recordOf).filter(Boolean).flatMap(record => [record, ...Object.values(record.parts || {})]
    .flatMap(part => part.people.filter(person => person.character === character).map(person => ({ record, person }))));
  // The picture the user chose for somebody goes to the other pages too, where none was chosen by hand.
  function choosePicture(person, path) {
    const same = everywhere(person.character).filter(one => one.person === person || !one.person.picked);
    for (const { record, person: one } of same) { Object.assign(one, { path, picked: true }); delete one.refused; save(record); }
    const pages = [...new Set(same.map(({ record }) => numberOf(record)))];
    say(`${person.character} dùng ảnh ${nameOf(path)} ở ${pages.length > 1 ? `các trang đôi ${pages.join(', ')}` : 'trang này'}.`);
  }

  // The picture shows somebody else: the AI draws this person from words, until there is a right one.
  function dropPicture(person) {
    const wrong = person.path;
    const pages = new Set();
    for (const { record, person: one } of everywhere(person.character)) {
      if (one !== person && (one.path !== wrong || one.picked)) continue;
      Object.assign(one, { path: '', refused: plainName(wrong) });
      delete one.picked;
      save(record);
      pages.add(numberOf(record));
    }
    folds.set('chuong|chua-anh', true);
    say(`Đã bỏ ảnh ${nameOf(wrong)} khỏi ${person.character} ở trang đôi ${[...pages].join(', ')}. AI vẽ theo mô tả bằng chữ; có ảnh profile thì gắn vào sau.`);
  }

  // whole: the record to save, when these are the references of one of its two scenes.
  function references(record, whole = record) {
    const list = element('div');
    const row = (tag, text, ...actions) => {
      const line = element('div', 'line file');
      line.appendChild(element('span', 'tag' + (tag ? ' set' : ' warn'), tag || '?'));
      line.appendChild(element('span', 'grow cut', text));
      actions.forEach(action => { action.classList.add('next'); line.appendChild(action); });
      list.appendChild(line);
    };
    const change = work => { work(); save(whole); render(); };
    record.people.forEach((person, index) => {
      const main = draw.isMain(person);
      row(!main ? 'Phụ' : person.path ? 'NV' : '', `${person.character}${person.path ? '' : ' · chưa có ảnh'}`,
        button(main ? 'Chính' : 'Phụ', () => change(() => { person.rank = main ? 'phu' : 'chinh'; }), { hint: main
          ? 'Gửi kèm ảnh profile. Bấm để chuyển thành Phụ: chỉ mô tả bằng chữ'
          : 'Chỉ mô tả bằng chữ, không chiếm chỗ ảnh. Cần giống thì đổi nhân vật sau trong Photoshop. Bấm để chuyển thành Chính' }),
        button(person.path ? 'Đổi' : 'Chọn…', () => run(async () => { const path = await pickImage(); if (path) change(() => choosePicture(person, path)); }), { hint: person.path ? nameOf(person.path) : 'Chọn ảnh profile' }),
        button('Bỏ', () => change(() => { record.people.splice(index, 1); }), { hint: 'Nhân vật này không có trong hình' }));
      const doubt = draw.doubtAbout(person, profiles);
      if (doubt) {
        list.appendChild(element('div', 'sub warning', `${person.character}: đang gửi ảnh “${nameOf(person.path)}”, ${doubt}. Đúng người thì bấm Đúng, sai thì Đổi hoặc Bỏ ảnh. Áp dụng cho cả chương.`));
        const answer = element('div', 'actions');
        answer.style.margin = '3px 0 6px';
        answer.appendChild(button('Đúng', () => change(() => choosePicture(person, person.path)), { hint: 'Giữ ảnh này cho nhân vật ở mọi trang của chương' }));
        answer.appendChild(button('Bỏ ảnh', () => change(() => dropPicture(person)), { hint: 'Không gửi ảnh nào cho nhân vật này, AI vẽ theo ô ngoại hình. Gắn ảnh sau khi có' }));
        list.appendChild(answer);
      }
      if (!main || !person.path) list.appendChild(look(person));
    });
    record.own.forEach((one, index) => row('REF', nameOf(one.path),
      button(roleNames[one.role], () => change(() => { one.role = roles[(roles.indexOf(one.role) + 1) % roles.length]; }), { hint: 'Bấm để đổi vai trò của ảnh này' }),
      button('Bỏ', () => change(() => { record.own.splice(index, 1); }))));
    const unknown = record.people.filter(person => !(person.path && draw.isMain(person)) && !(looks[person.character] || '').trim());
    if (unknown.length) list.appendChild(element('div', 'sub warning', `Chưa có ảnh gửi kèm hay mô tả: ${unknown.map(({ character }) => character).join(', ')}. AI sẽ tự nghĩ ngoại hình, mỗi trang có thể một khác.`));
    const actions = element('div', 'actions');
    actions.style.marginTop = '5px';
    actions.appendChild(button('+ Nhân vật', () => run(async () => {
      const path = await pickImage();
      if (path) change(() => { record.people.push({ character: nameOf(path).replace(/\.\w+$/, '').split(/\s+[—–]\s+/)[0], path, picked: true }); });
    }), { hint: 'Chọn ảnh profile của một nhân vật nữa' }));
    actions.appendChild(button('+ Ảnh tham chiếu', () => run(async () => {
      const path = await pickImage();
      if (path) change(() => { record.own.push({ path, role: 'style' }); });
    }), { hint: 'Tranh mẫu phong cách, bối cảnh, bố cục hoặc ánh sáng' }));
    list.appendChild(actions);
    const count = draw.countReferences(record, whole === record ? 1 : 0);
    const over = count > draw.maxReferences;
    list.appendChild(element('div', 'sub' + (over ? ' warning' : ''), over
      ? `Đang có ${count} ảnh, mỗi lần vẽ chỉ gửi được ${draw.maxReferences} (kể cả sơ đồ trang). Hãy chuyển người ít quan trọng sang Phụ. Đức Phật được giữ trước, rồi theo thứ tự trong danh sách.`
      : `${count}/${draw.maxReferences} ảnh${whole === record ? ', kể cả sơ đồ trang do plugin tự tạo' : ''}.`));
    return list;
  }

  // The words for somebody without a picture, the same on every page of the chapter.
  function look(person) {
    const box = element('textarea');
    box.setAttribute('data-key', 'ngoai-hinh|' + person.character);
    box.value = looks[person.character] || '';
    box.setAttribute('placeholder', 'Ngoại hình: tuổi, giới, vóc dáng, tóc, trang phục và màu. Dùng chung cho cả chương');
    box.setAttribute('maxlength', String(draw.longestLook));
    const keep = () => { looks[person.character] = box.value.slice(0, draw.longestLook); };
    box.addEventListener('input', () => { keep(); fitText(box); });
    box.addEventListener('change', () => {
      keep();
      try { draw.storeLooks(state.chapter, looks); } catch (error) { say('Chưa lưu được mô tả nhân vật: ' + error.message, true); }
    });
    fitText(box);
    return box;
  }

  const droppedNote = dropped => (dropped.length ? `\nKhông gửi được vì đủ ${draw.maxReferences} ảnh: ${dropped.map(({ path }) => nameOf(path)).join(', ')}.` : '');

  // Everything draw.js needs to work on a picture. prompts: also tells what the neighbours are going to
  // show, for pictures that are thought out at the same time.
  function jobOf(current, record, tell, { prompts = false } = {}) {
    const index = state.spreads.findIndex(({ picture }) => picture === record.name);
    const neighbours = [index - 1, index + 1].map(at => recordOf(state.spreads[at])).filter(Boolean)
      .map(one => (one.options[one.chosen] || {}).picture || (prompts ? one.prompt.trim() : '') || (one.direction ? direction.words(one.direction) : '')).filter(Boolean).map(text => text.slice(0, 400));
    const description = state.spreads[index].scenes.map(scene => scene.description).filter(Boolean).join('\n');
    return { current, record, calm: groundOf(state.spreads[index]), pair: pairOf(record), lead: pairOf(record) ? leadSide(spreadOf(record)) : '', looks, mood: mood.note.trim(), description, presets: settings.presets, neighbours, painter: painter(), aside: state.asideNotes, ...chosenModel(), say: tell, isCancelled };
  }

  // A step with the AI: opens the Connector when needed, counts the seconds, can be cancelled.
  const step = (record, work, done, { paints = false, shows = paints } = {}) => run(async () => {
    allowCancel();
    await needConnector();
    if (paints) await needPainter();
    await engine.ready();
    const started = Date.now();
    let text = '';
    const show = () => (patience.isWaiting() ? say(patience.closeIt, true) : say(`${text} ${Math.round((Date.now() - started) / 1000)} giây`));
    const clock = setInterval(show, 1000);
    try {
      const current = await openDoc();
      const result = await work(jobOf(current, record, value => { text = value; show(); }));
      clearInterval(clock);
      forget();
      if (shows && !typing()) sides.delete(record.name); // to the picture
      render();
      if (shows && !typing()) focusOn(record.name); // the card got another shape
      say(done(result || {}));
    } finally {
      clearInterval(clock);
    }
  });

  // What the user should look at: problems also go to the painter, notes are for the eye only.
  const troubles = one => [...one.problems, ...(one.notes || [])];
  function problemsOf(one) {
    return troubles(one).map(text => element('div', 'sub warning', text));
  }

  // What was drawn last is shown first.
  const draftsDone = ({ name }) => { fresh.delete(name); views.delete(name); };
  const finish = async job => {
    const result = await draw.finish(job);
    draftsDone(job.record);
    return result;
  };
  const sketch = async job => {
    const result = await draw.propose(job);
    fresh.add(job.record.name);
    views.delete(job.record.name);
    return result;
  };

  // Which of the two is looked at when a spread has sketches and finished pictures: 'phac' or 'dep'.
  function lookOf(record) {
    const sketched = record.options.length > 0 && !isGround(record);
    if (!record.finals.length) return 'phac';
    if (!sketched) return 'dep';
    return views.get(record.name) || (fresh.has(record.name) ? 'phac' : 'dep');
  }
  function lookSwitch(record, body) {
    if (!record.finals.length || !record.options.length || isGround(record)) return;
    const line = element('div', 'segments look-switch');
    const one = (id, label) => button(label, () => { views.set(record.name, id); render(); }, { on: lookOf(record) === id, free: true });
    line.appendChild(one('dep', 'Bản đẹp'));
    line.appendChild(one('phac', isRough(record) ? 'Phác thô' : '4 nháp'));
    line.lastChild.classList.add('last');
    body.appendChild(line);
  }

  // The sketch of a spread, or four to choose from, and what may be said about the next drawing.
  function options(record, body) {
    if (isRough(record)) {
      const [sketched] = record.options;
      part(body, '', largeView(sketched), ...(sketched.why ? [element('div', 'link-text', sketched.why)] : []), ...problemsOf(sketched),
        ...(draw.isRefused(record) ? [element('div', 'sub', 'Bấm Phác lại: panel tự dặn AI vẽ nhân vật nhỏ lại cho đủ chỗ chữ.')] : []));
    } else {
      const grid = element('div', 'sheets');
      record.options.forEach((option, index) => {
        const card = element('div', 'option' + (index === record.chosen ? ' on' : ''));
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.setAttribute('title', option.why);
        card.appendChild(preview(option, 'small'));
        card.appendChild(element('div', 'option-name', `${index + 1}. ${option.title}`));
        card.appendChild(element('div', 'sub' + (troubles(option).length ? ' warning' : ''), troubles(option).length ? 'Cần xem lại' : wrapNames[option.wraps.length ? option.wrap : 'khong'] || wrapNames.khong));
        const larger = button('Xem lớn', () => openView([option]), { free: true, hint: 'Mở bằng ứng dụng xem ảnh của máy, kèm chữ' });
        larger.classList.add('larger');
        larger.addEventListener('click', event => event.stopPropagation()); // not a choice
        card.appendChild(larger);
        const choose = () => { record.chosen = index === record.chosen ? -1 : index; save(record); render(); };
        card.addEventListener('click', choose);
        card.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } });
        grid.appendChild(card);
      });
      part(body, record.chosen < 0 ? 'Bấm chọn một phương án' : '', grid, ...(record.options.length === 4
        ? [button('Xem lớn cả 4 cạnh nhau', () => openView(record.options), { free: true, hint: 'Một ảnh có đủ bốn phương án kèm chữ, theo thứ tự 1 2 / 3 4' })] : []));
    }
    const option = record.options[record.chosen];
    if (!option) return;
    if (!isRough(record)) part(body, `Phương án ${record.chosen + 1}: ${option.title}`, largeView(option), element('div', 'link-text', option.why), ...problemsOf(option));
    const copy = element('div', 'actions');
    if (troubles(option).length && !option.edited) copy.appendChild(button('Dịch hình, chạy lại chữ', () => step(record, job => draw.refit(job, option), one => (one.problems.length
      ? 'Vẫn chưa đủ chỗ cho chữ. Nên sửa prompt rồi Phác lại, hoặc chuyển bớt đoạn sang trang khác.' : 'Chữ đã chạy tránh nhân vật. Xem lại hình rồi Duyệt.')),
    { hint: 'Dịch hình xuống nếu cần và cho chữ chạy tránh nhân vật. Trong PSD hình giữ nguyên vẹn. Không tốn lượt vẽ' }));
    if (option.placed) copy.appendChild(button('Cho chữ ôm lại theo PSD', () => step(record, job => draw.followSketch(job, option), seen => (seen
      ? 'Chữ đã chạy theo hình trong PSD. Bản đẹp sẽ vẽ từ hình này.' : 'PSD chưa được lưu trong Photoshop. Dịch hoặc sửa hình, lưu PSD rồi bấm lại.')),
    { hint: 'Sau khi bạn dịch, thu nhỏ hoặc sửa phác trong Photoshop và đã lưu. Không tốn lượt vẽ' }));
    copy.appendChild(button('Chép thành prompt', () => useAsPrompt(record, option), { hint: 'Chép mô tả của hình này vào ô Prompt hình để sửa rồi vẽ lại' }));
    part(body, '', copy);
    if (isRough(record) && !record.agreed) part(body, 'Muốn đổi gì khi phác lại? (không bắt buộc)', sketchWish(record));
    else part(body, 'Dặn thêm cho bản đẹp (không bắt buộc)', area(record, record.finalWish, value => { record.finalWish = value; }, 'dan-dep'));
  }
  function sketchWish(record) {
    const box = area(record, record.sketchWish || '', value => { record.sketchWish = value.slice(0, 600); }, 'dan-phac');
    box.setAttribute('placeholder', 'Ví dụ: lùi máy xa hơn, Visakha sang hẳn trang phải. Áp dụng cho lần phác tới');
    return box;
  }

  // ---- Agreeing, checking, repairing ----

  const isRough = record => record.options.length === 1 && typeof record.agreed === 'boolean';
  // Sketches that can go into the PSD now; a draft chosen out of four counts as agreed to.
  const canShow = record => Boolean(draw.sketchOf(record)) && !draw.sketchOf(record).placed && !record.finals.some(({ placed }) => placed);
  const isAgreed = record => !isRough(record) || record.agreed;
  function agreeButtons(record) {
    const actions = element('div', 'actions');
    actions.appendChild(button(record.agreed ? 'Đã duyệt' : 'Duyệt', () => { record.agreed = !record.agreed; batch.ticks.delete(record.name); save(record); render(); },
      { on: record.agreed, hint: record.agreed ? 'Bấm để bỏ duyệt' : 'Khoảnh khắc, góc máy và chỗ cho chữ đã đúng. Bản đẹp vẽ từ phác thô này' }));
    return actions;
  }

  // Opens the PSD with the area selected; the Photoshop panel fills in the words. Nothing is drawn by itself.
  const repair = (record, issue) => step(record, async job => {
    const result = await draw.repair(job, issue);
    const failure = await shell.openPath(result.psd, 'Mở PSD của trang trong Photoshop để sửa');
    if (failure) throw new Error('Không mở được PSD: ' + failure);
    return result;
  }, ({ fresh: added, selected }) => [`Đã mở ${record.name}.psd. ${selected ? 'Panel Photoshop chọn sẵn vùng và điền mô tả, bạn xem lại rồi chạy.' : 'Khoanh vùng cần sửa rồi mô tả trong panel Photoshop.'}`,
    added ? 'Tranh vừa được thêm vào PSD thành layer mới. Nếu PSD này đã mở sẵn trong Photoshop từ trước thì đóng lại (không lưu) rồi bấm lại.' : '', 'Sửa xong: lưu PSD, quay lại đây bấm Cho chữ ôm lại theo tranh.'].filter(Boolean).join('\n'));

  const inspect = record => step(record, draw.inspect, ({ issues }) => (issues.length ? `AI thấy ${issues.length} chỗ cần xem. Bạn quyết định chỗ nào cần sửa.` : 'AI không thấy lỗi rõ. Bạn vẫn nên tự xem mặt và tay.'));

  // What is wrong, each with its own way to Photoshop.
  function faults(record, final) {
    const { seen, holy, issues } = draw.faultsOf(final);
    const list = element('div');
    for (const issue of issues) {
      const line = element('div', 'line file');
      line.appendChild(element('span', 'grow warning', issue.text));
      if (issue.kind !== 'sai-canh') {
        const fix = button('Sửa trong Photoshop', () => repair(record, issue), { hint: issue.fix || 'Mở PSD, chọn sẵn vùng và điền mô tả. Phần tranh còn lại giữ nguyên' });
        fix.classList.add('next');
        line.appendChild(fix);
      }
      list.appendChild(line);
    }
    if (issues.some(({ kind }) => kind === 'sai-canh')) list.appendChild(element('div', 'sub', 'Sai khoảnh khắc thì sửa vùng không cứu được: quay lại prompt hoặc phác thô.'));
    if (holy) list.appendChild(element('div', 'sub', 'Có Đức Phật trong tranh. AI không xét dung mạo và oai nghi, bạn cần tự xem.'));
    if (!seen) list.appendChild(element('div', 'sub', final.check ? 'Tranh đã đổi sau lần kiểm, chưa kiểm lại.' : 'AI chưa soát mặt, tay và nhân vật.'));
    return list;
  }

  const approveButton = (record, final) => button(final.approved ? 'Đã duyệt in' : 'Duyệt in', () => { draw.approve(record, final); save(record); render(); },
    { on: Boolean(final.approved), hint: final.approved ? 'Bấm để bỏ duyệt' : 'Tranh này được dùng. Tranh đã duyệt đặt vào InDesign cùng lúc ở mục Duyệt tranh' });

  // What became of the text after the picture was changed in Photoshop.
  function followNote({ edited, pages, together }) {
    if (!edited && !pages.length) return 'PSD không có gì mới so với lần trước, chữ giữ nguyên. Nếu vừa sửa tranh, hãy lưu PSD trong Photoshop rồi bấm lại.';
    if (!pages.length) return 'Đã cập nhật tranh. Chỗ sửa không chạm tới chữ nên chữ giữ nguyên.';
    if (together) return 'Đã cập nhật tranh. Một trang cần thêm chỗ, nên chữ cả hai trang cùng nhích lên để dòng đầu vẫn ngang nhau.';
    return `Đã cập nhật tranh và cho chữ chạy lại ở ${pages.map(draw.sideName).join(' và ')}.${pages.length === 1 ? ' Trang kia giữ nguyên.' : ''}`;
  }

  const placeFinal = record => run(async () => {
    const layer = !record.finals[record.shown].placed;
    await engine.ready();
    allowCancel();
    await needConnector(); // reads and writes the PSD
    const { problems, flows, saved, enlarged, followed } = await draw.place({ current: await openDoc(), record, say, isCancelled, aside: state.asideNotes, ...chosenModel() });
    draftsDone(record);
    forget(); // the text over the picture may have been written anew
    render();
    focusOn(record.name);
    say([...(layer ? [`Đã đặt vào ${record.name}.psd thành layer mới và cập nhật trang.`, flows ? 'Chữ đã chạy tránh nhân vật.' : ''] : [followNote(followed)]), ...problems,
      enlarged > 1.5 ? `Tranh được phóng ${String(enlarged).replace('.', ',')} lần so với ảnh gốc, nên làm nét lại trong Photoshop trước khi in.` : '',
      saved ? '' : 'File đang có chỗ bạn chưa lưu, hãy bấm Save.'].filter(Boolean).join('\n'));
  });

  // give: the button that moves the last paragraph to the next page, for a page with too much text.
  function finals(record, body, give) {
    const final = record.finals[record.shown];
    if (!final) return;
    const move = by => { record.shown = (record.shown + by + record.finals.length) % record.finals.length; draw.followJoined(record); save(record); render(); };
    const head = element('div', 'line version');
    head.appendChild(element('span', 'label grow cut', `Bản ${record.shown + 1}/${record.finals.length}: ${final.title}${final.placed ? ' · đang ở trong trang' : ''}`));
    if (record.finals.length > 1) {
      head.appendChild(button('‹', () => move(-1), { hint: 'Bản trước' }));
      head.appendChild(button('›', () => move(1), { hint: 'Bản sau' }));
    }
    const tools = element('div', 'actions');
    tools.appendChild(button('Sửa trong Photoshop', () => repair(record, null), { hint: 'Mở PSD để tự khoanh vùng cần sửa. Đường gióng cho biết khung chữ và gáy sách' }));
    tools.appendChild(button('Kiểm lỗi', () => inspect(record), { hint: 'AI soát mặt, tay, nhân vật so với profile, chữ lạ. Không tốn lượt vẽ, không tự sửa' }));
    tools.appendChild(approveButton(record, final));
    if (give && final.problems.some(text => /Không đủ chỗ|Hình nằm dưới chữ/.test(text))) tools.appendChild(give());
    part(body, '', head, largeView(final), ...(final.shot ? [element('div', 'link-text', final.shot), ...(final.why ? [element('div', 'sub', final.why)] : [])] : []), faults(record, final), tools);
  }

  const ideaText = ({ picture, light }) => picture + (light ? '\n\nÁnh sáng: ' + light : '');
  const useAsPrompt = (record, idea) => {
    Object.assign(record, { promptUndo: record.prompt, prompt: ideaText(idea), promptWrap: idea.wrap, ideas: null });
    showPrompt(record);
    save(record);
    render();
    say('Đã chép vào ô Prompt hình.');
  };

  // The box for the user's own prompt. Left empty, the AI decides.
  function prompt(record, body) {
    const box = area(record, record.prompt, value => { record.prompt = value; }, 'prompt');
    promptBoxes.set(record.name, box);
    const tools = element('div', 'actions');
    tools.style.marginTop = '5px';
    tools.appendChild(button('Tối ưu prompt', () => step(record, draw.optimise, () => 'Đã viết xong prompt. Đọc lại, sửa nếu cần, rồi vẽ.'),
      { hint: 'Ô trống: AI viết từ nội dung trang. Có chữ: AI viết rõ hơn, giữ ý của bạn. Không tốn lượt vẽ' }));
    if (record.promptUndo !== null) {
      tools.appendChild(button('Hoàn tác', () => {
        Object.assign(record, { prompt: record.promptUndo, promptUndo: null, promptWrap: 'khong' });
        save(record);
        render();
      }, { hint: 'Trở về prompt trước đó' }));
    }
    if (record.prompt.trim()) {
      tools.appendChild(button('Xem bố cục trước', () => step(record, async job => {
        const { output, changed } = await draw.showStaging(job);
        await openImage(output);
        return { changed };
      }, ({ changed }) => 'Đã mở sơ đồ: ô trắng là chữ, bóng xám là chỗ đứng và cỡ của từng người.' + (changed ? '\n' + changed : '')),
      { hint: 'AI xếp nhân vật vào phần trang còn trống. Đây là sơ đồ gửi kèm khi vẽ thẳng bản đẹp. Không tốn lượt vẽ' }));
    }
    tools.appendChild(button('Xem prompt đầy đủ', () => run(async () => {
      await engine.ready();
      const failure = await shell.openPath(await draw.fullPrompt({ current: await openDoc(), record, looks, mood: mood.note.trim(), presets: settings.presets }), 'Mở prompt đầy đủ để đọc');
      if (failure) throw new Error('Không mở được file: ' + failure);
      say('Đã mở prompt đầy đủ bằng ứng dụng soạn văn bản.');
    }), { hint: 'Đúng những gì sẽ gửi đi: prompt, vùng chữ, nhân vật, phong cách' }));
    part(body, record.card && cardOf(record.card) && record.prompt === promptOf(cardOf(record.card)) ? `Prompt hình, lấy từ thẻ ${record.card}` : 'Prompt hình (để trống thì AI tự nghĩ)', box, tools,
      element('div', 'sub', 'Viết tiếng Việt hoặc tiếng Anh. Plugin tự thêm vùng trống cho chữ, profile và phong cách.'));
  }

  // What the chapter's director wants here. A change by hand is kept when the AI directs the chapter again.
  function directed(record, body) {
    const one = record.direction;
    const set = more => { Object.assign(one, more, { own: true }); save(record); render(); };
    const actions = element('div', 'actions');
    actions.appendChild(button(direction.sizes[one.size][0], () => set({ size: direction.nextSize(one.size) }), { hint: 'Cỡ cảnh. Bấm để đổi' }));
    actions.appendChild(button(direction.angles[one.angle][0], () => set({ angle: direction.nextAngle(one.angle) }), { hint: 'Góc máy. Bấm để đổi' }));
    if (one.own) actions.appendChild(button('Để AI quyết', () => { one.own = false; save(record); render(); }, { hint: 'Lần đạo diễn sau AI được đổi trang này' }));
    const words = (label, key) => {
      const box = area(record, one[key], value => { if (one[key] !== value) Object.assign(one, { [key]: value.slice(0, 200), own: true }); }, key);
      box.setAttribute('placeholder', label);
      return box;
    };
    part(body, '', actions, words('Ánh sáng', 'light'), words('Cảm xúc', 'feeling'));
  }

  // The four ideas in words, before they are drawn.
  function ideas(record, body) {
    record.ideas.ideas.forEach((idea, index) => {
      const copy = element('div', 'actions');
      copy.style.marginTop = '5px';
      copy.appendChild(button('Dùng làm prompt', () => useAsPrompt(record, idea), { hint: 'Chỉ lấy ý này: chép vào ô Prompt hình, bỏ ba ý còn lại' }));
      part(body, `Ý tưởng ${index + 1}: ${idea.title}`, ...(idea.why ? [element('div', 'sub', idea.why)] : []), area(record, ideaText(idea), value => {
        Object.assign(idea, { picture: value, light: '', characters: draw.namedIn(value, record.people), figures: [] }); // the places were those of the old words
      }, 'y-' + index), copy);
    });
  }

  const propose = record => step(record, sketch, ({ dropped }) => 'Có 4 phương án. Bấm chọn một, rồi vẽ bản đẹp.' + droppedNote(dropped), { paints: true });
  const think = record => step(record, draw.think, () => 'Có 4 ý tưởng. Sửa thẳng vào từng ô nếu muốn, rồi bấm Vẽ 4 ý tưởng này.', { shows: record.options.length + record.finals.length > 0 });
  const direct = record => step(record, async job => {
    if (!record.prompt.trim()) { await draw.optimise({ ...job, paints: true }); render(); } // shown also when the drawing fails
    return finish({ ...job, direct: true });
  }, ({ dropped, trouble }) => 'Đã vẽ xong bản đẹp. Xem kỹ mặt, tay và chữ, rồi bấm Đặt vào trang.' + (trouble ? '\n' + trouble : '') + droppedNote(dropped), { paints: true });

  const paintGround = record => step(record, finish, ({ dropped }) => 'Đã vẽ nền tĩnh. Xem chữ có dễ đọc không, rồi bấm Đặt vào trang.' + droppedNote(dropped), { paints: true });

  // ---- Two scenes on one spread ----

  const pairDone = ({ dropped = [], joined }) => (joined ? 'Đã ghép hai cảnh vào trang. Xem hai hình có hợp nhau không, rồi bấm Đặt vào trang.' : 'Đã vẽ xong cảnh này. Vẽ cảnh còn lại thì panel ghép cả hai vào trang.') + droppedNote(dropped);
  const drawScenes = (record, sides) => step(record, async job => { const result = await draw.finishPair(job, sides); draftsDone(record); return result; }, pairDone, { paints: true });
  const sketchPair = (record, side = '') => step(record, async job => { const result = await draw.roughPair(job, side); fresh.add(record.name); views.delete(record.name); return result; },
    ({ dropped }) => 'Đã có phác. Xem hai cảnh có hợp nhau không rồi Duyệt, hoặc sửa prompt và phác lại.' + droppedNote(dropped), { paints: true });
  const pairSketched = record => isRough(record) && Boolean(record.options[0].cuts);
  const emptySides = record => draw.pairSides.filter(side => !record.parts[side].finals.length);
  const sideTitle = side => (side === 'trai' ? 'Cảnh trái' : 'Cảnh phải');
  // The sketch of both scenes in their frames: agreed to first, then each is drawn in full.
  function pairSketch(record, body) {
    const [one] = record.options;
    const changed = draw.pairSides.filter(side => !draw.sketchedScene(record, side));
    const again = element('div', 'actions');
    for (const side of draw.pairSides) {
      const [name, other] = side === 'trai' ? ['trái', 'phải'] : ['phải', 'trái'];
      again.appendChild(button(`Chỉ phác lại cảnh ${name}`, () => sketchPair(record, side), { on: changed.length === 1 && changed[0] === side, hint: `Cảnh ${other} giữ nguyên. Tốn 1 lượt vẽ` }));
    }
    part(body, '', largeView(one), ...problemsOf(one),
      ...(changed.length ? [element('div', 'sub warning', `Prompt ${changed.length === 2 ? 'hai cảnh' : changed[0] === 'trai' ? 'cảnh trái' : 'cảnh phải'} đã đổi sau khi phác. Phác lại, nếu không bản đẹp sẽ vẽ theo prompt mới chứ không theo phác.`)] : []), again);
  }
  function pairPictures(record, body, give) {
    const empty = emptySides(record);
    if (pairSketched(record) && lookOf(record) === 'phac') pairSketch(record, body);
    else if (record.finals.length) finals(record, body, give);
    if (record.finals.length && lookOf(record) === 'phac') return;
    for (const side of draw.pairSides) {
      const scene = record.parts[side];
      const one = scene.finals[scene.shown];
      if (!one) continue;
      const actions = element('div', 'actions');
      const image = element('img', 'scene');
      image.setAttribute('src', address(one.file));
      if (scene.finals.length > 1) {
        const move = by => step(record, async job => { scene.shown = (scene.shown + by + scene.finals.length) % scene.finals.length; await draw.joinPair(job); }, () => `${sideTitle(side)}: bản ${scene.shown + 1}/${scene.finals.length}.`);
        actions.appendChild(button('‹', () => move(-1), { hint: 'Bản trước, ghép lại vào trang. Không tốn lượt vẽ' }));
        actions.appendChild(button('›', () => move(1), { hint: 'Bản sau, ghép lại vào trang. Không tốn lượt vẽ' }));
      }
      actions.appendChild(button('Vẽ lại cảnh này', () => drawScenes(record, [side]), { hint: 'Bản cũ vẫn còn. Cảnh kia giữ nguyên. Tốn 1 lượt vẽ' }));
      actions.appendChild(button('Xem lớn', () => justLook(async () => { await openImage(one.file); return 'Đã mở file tranh gốc của cảnh này.'; }), { free: true, hint: 'File tranh gốc, mở bằng ứng dụng xem ảnh của máy' }));
      part(body, `${sideTitle(side)}${scene.card ? ' · thẻ ' + scene.card : ''} · bản ${scene.shown + 1}/${scene.finals.length}${empty.length ? ' · chờ cảnh còn lại' : ''}`, image, actions);
    }
  }
  function pairPrompts(record, body) {
    for (const side of draw.pairSides) {
      const scene = record.parts[side];
      fold(body, `${record.name}|${side}`, `${sideTitle(side)}${scene.card ? ' · thẻ ' + scene.card : ''}`, node => {
        const box = area(record, scene.prompt, value => { scene.prompt = value; }, side);
        box.setAttribute('placeholder', 'Khoảnh khắc, nơi chốn, ai làm gì, góc máy, ánh sáng');
        if (scene.card) promptBoxes.set(record.name + '|' + scene.card, box);
        part(node, 'Prompt hình', box);
        part(node, 'Nhân vật và ảnh tham chiếu', references(scene, record));
      }, !scene.finals.length);
    }
    styleFold(record, body);
  }

  // ---- Many spreads at once ----

  const batch = { mode: 'board', ticks: new Map(), rows: [], running: false, started: 0 }; // ticks: what the user changed, by name
  const place = record => `Trang đôi ${state.spreads.findIndex(({ picture }) => picture === record.name) + 1}`;
  const drawable = () => state.spreads.filter(spread => layouts[spread.layout].picture && (!layouts[spread.layout].sides || isPair(spread)) && spread.picture && !isStale(spread)).map(recordOf).filter(Boolean);
  const ticked = record => {
    if (batch.ticks.has(record.name)) return batch.ticks.get(record.name);
    const calm = groundOf(spreadOf(record));
    return wanted(record, batch.mode) && (!calm || Boolean(calm.path) || Boolean(calm.record && drawable().includes(calm.record) && ticked(calm.record))); // a ground needs the picture it goes on from
  };
  const seconds = from => Math.round((Date.now() - from) / 1000);

  function batchRows(box) {
    box.innerHTML = '';
    for (const row of batch.rows) {
      const line = element('div', 'line file');
      line.appendChild(element('span', 'tag' + (row.state === 'done' ? ' set' : row.state === 'failed' ? ' warn' : ''), String(row.number)));
      line.appendChild(element('span', 'grow' + (row.state === 'failed' ? '' : ' cut'), row.state === 'running' ? `${row.text} ${seconds(row.started)} giây` : row.text));
      box.appendChild(line);
    }
  }

  const modes = [
    ['board', 'Phác thô', 'Storyboard: mỗi lượt vẽ phác 4 trang khác nhau, có chữ thật, để duyệt cả chương'],
    ['sheet', '4 nháp', 'Vẽ 4 phương án cho từng trang để bạn chọn. Nên dùng cho trang then chốt'],
    ['final', 'Bản đẹp', 'Từ phác thô đã duyệt hoặc nháp đã chọn; trang chưa có thì vẽ thẳng theo Prompt hình, ô trống thì AI viết trước'],
  ];
  const costOf = list => (batch.mode === 'board' ? inFours(list, pairOf).length : list.reduce((sum, record) => sum + (pairOf(record) ? draw.pairSides.filter(side => !record.parts[side].finals.length).length || 2 : 1), 0));

  // What the director knows of a spread before anything is drawn.
  function forDirector(record) {
    const spread = state.spreads.find(({ picture }) => picture === record.name);
    const layout = layouts[spread.layout];
    const tops = typeof layout.top === 'object' ? { ...layout.top } : { vi: layout.top, en: layout.top };
    const height = spread.from ? Math.min(layout.height, textHeight(spread, state.heights)) : 0;
    if (layout.foot) tops.vi = tops.en = layout.foot - height;
    const page = draw.pageHeight;
    const card = cardOf(spread.card);
    return {
      record, card: card ? card.id : '', link: card ? (card.link || '').slice(0, 400) : '', weight: spread.weight || '', dark: spread.dark !== 'khong', description: spread.scenes.map(scene => scene.description).filter(Boolean).join('\n'),
      passage: spread.from ? state.script.pairs.slice(spread.from - 1, spread.to).map(({ vi }) => vi.text).join('\n') : '',
      room: !height ? 'no text, the whole spread is free' : layout.foot || tops.vi > page / 2 ? `text on the lower part from ${Math.round(tops.vi / page * 100)}% of the height down` : `text on the upper part down to ${Math.round((Math.max(tops.vi, tops.en) + height) / page * 100)}% of the height` + ({
        'nhan-vat': '. One or two people stand large at the spine beside the text, which runs around them: a medium or close shot',
        'hai-goc': '. Two people stand large at the outer edges beside the text, which runs around them: a medium or close shot',
        trai: '. One person stands large at the outer edge of the left page beside the text, which runs around them: a medium or close shot. What they look at or are part of lies small and low along the foot of both pages',
        phai: '. One person stands large at the outer edge of the right page beside the text, which runs around them: a medium or close shot. What they look at or are part of lies small and low along the foot of both pages',
      }[leadOf(spread, card, record.direction)] || ''),
    };
  }

  const directChapter = list => run(async () => {
    allowCancel();
    await needConnector();
    await engine.ready();
    const started = Date.now();
    const show = () => say(`AI đang đọc cả chương để chia cỡ cảnh, góc máy và ánh sáng… ${seconds(started)} giây`);
    show();
    const clock = setInterval(show, 1000);
    try {
      const { count, missing, arc } = await draw.direct({ current: await openDoc(), list: list.map(forDirector), mood: mood.note.trim(), ...chosenModel(), isCancelled });
      if (arc) { mood.arc = arc; draw.storeMood(state.chapter, mood); }
      folds.set('chuong|dao-dien', true);
      render();
      say(`Đã đạo diễn ${count} trang.${missing ? ` ${missing} trang chưa có, bấm lại để làm tiếp.` : ''} Trang nào chưa ưng thì mở ra chỉnh, hoặc phác thô luôn.`);
    } finally {
      clearInterval(clock);
    }
  });

  const numberOf = record => state.spreads.findIndex(({ picture }) => picture === record.name) + 1;

  // What every picture of the chapter should carry, in the user's words.
  function moodPart(body) {
    body.appendChild(element('span', 'label', 'Tinh thần chương (không bắt buộc)'));
    const box = element('textarea');
    box.setAttribute('data-key', 'tinh-than');
    box.value = mood.note;
    box.setAttribute('placeholder', 'Ví dụ: ấm và lặng, nắng cuối chiều, buồn nhẹ nhưng không bi lụy. Cuối chương sáng dần.');
    box.setAttribute('maxlength', String(draw.longestMood));
    const keep = () => { mood.note = box.value.slice(0, draw.longestMood); };
    box.addEventListener('input', () => { keep(); fitText(box); });
    box.addEventListener('change', () => {
      keep();
      try { draw.storeMood(state.chapter, mood); } catch (error) { say('Chưa lưu được tinh thần chương: ' + error.message, true); }
    });
    fitText(box);
    body.appendChild(box);
    const hint = element('div', 'sub', 'Gửi kèm mọi hình của chương: ánh sáng, màu, không khí, dáng người. Prompt riêng của từng trang vẫn được ưu tiên.');
    hint.style.margin = '3px 0 8px';
    body.appendChild(hint);
  }

  // Pictures that were chosen by name and may show somebody else, before they are sent with a whole chapter.
  function doubtPart(body, list) {
    const found = new Map();
    for (const record of list) {
      for (const person of [record, ...Object.values(record.parts || {})].flatMap(part => part.people)) {
        const doubt = draw.doubtAbout(person, profiles);
        if (doubt) { const key = `${person.character}|${person.path}`; if (!found.has(key)) found.set(key, { person, doubt, records: [] }); found.get(key).records.push(record); }
      }
    }
    if (!found.size) return;
    body.appendChild(element('div', 'sub warning', `${found.size} nhân vật cần xem lại ảnh trước khi vẽ:`));
    for (const { person, doubt, records: where } of found.values()) {
      const card = element('div', 'person');
      card.appendChild(element('div', '', `${person.character} → ${nameOf(person.path)}`));
      card.appendChild(element('div', 'sub', `${doubt[0].toUpperCase()}${doubt.slice(1)}. Trang đôi ${[...new Set(where.map(numberOf))].join(', ')}`));
      const line = element('div', 'actions');
      for (const one of [button('Xem ảnh', () => justLook(async () => { await openImage(person.path); return 'Đã mở ảnh profile.'; }), { free: true, hint: 'Mở ảnh profile bằng ứng dụng xem ảnh' }),
        button('Đúng', () => { choosePicture(person, person.path); render(); }, { hint: 'Giữ ảnh này ở mọi trang của chương' }),
        button('Đổi', () => run(async () => { const path = await pickImage(); if (path) { choosePicture(person, path); render(); } }), { hint: 'Chọn ảnh khác cho nhân vật này ở cả chương' }),
        button('Bỏ ảnh', () => { dropPicture(person); render(); }, { hint: 'Không gửi ảnh nào, AI tự vẽ theo mô tả bằng chữ. Có profile thì gắn vào sau' })]) line.appendChild(one);
      card.appendChild(line);
      body.appendChild(card);
    }
  }

  // Everybody the AI draws from words only: one description for the whole chapter, and where a picture can be added.
  function facelessPart(body, list) {
    const found = new Map();
    for (const record of list) for (const person of peopleIn(record)) if (!person.path) { if (!found.has(person.character)) found.set(person.character, { person, where: new Set() }); found.get(person.character).where.add(numberOf(record)); }
    if (!found.size) return;
    const bare = [...found.keys()].filter(name => !(looks[name] || '').trim()).length;
    fold(body, 'chuong|chua-anh', `Nhân vật chưa có ảnh · ${found.size}${bare ? ` · ${bare} chưa mô tả` : ''}`, node => {
      node.appendChild(element('div', 'sub', 'AI vẽ theo mô tả dưới đây, dùng chung cho cả chương. Để trống thì mỗi trang có thể vẽ một khác.'));
      for (const { person, where } of found.values()) {
        const card = element('div', 'person');
        const line = element('div', 'line');
        line.appendChild(element('span', 'grow', `${person.character} · đôi ${[...where].join(', ')}`));
        line.appendChild(button('Gắn ảnh…', () => run(async () => { const path = await pickImage(); if (path) { choosePicture(person, path); render(); } }), { hint: 'Chọn ảnh profile, dùng cho nhân vật này ở mọi trang của chương' }));
        card.appendChild(line);
        card.appendChild(look(person));
        node.appendChild(card);
      }
      const actions = element('div', 'actions');
      actions.appendChild(button('Tìm lại trong thư mục profile', () => run(async () => {
        const before = found.size;
        await reload();
        if (!settings.profiles) { say('Chưa chọn thư mục ảnh profile. Mở Cài đặt để chọn, hoặc bấm Gắn ảnh… ở từng nhân vật.', true); return; }
        const left = new Set(list.flatMap(peopleIn).filter(({ path }) => !path).map(({ character }) => character)).size;
        list.forEach(save);
        render();
        say(left < before ? `Đã gắn ảnh cho ${before - left} nhân vật. Ảnh nào chưa chắc thì panel hỏi lại ở trên.` : 'Chưa thấy ảnh mới nào khớp tên. Đặt tên file theo tên nhân vật, ví dụ “Thị nữ.png”.');
      }), { hint: 'Đọc lại thư mục profile sau khi bạn thêm ảnh mới, ảnh đúng tên được gắn tự động' }));
      node.appendChild(actions);
    });
  }

  function directorPart(body, list) {
    const given = list.filter(({ direction: one }) => one);
    const notes = direction.monotony(given.map(record => ({ number: numberOf(record), direction: record.direction })));
    fold(body, 'chuong|dao-dien', given.length ? `Đạo diễn · ${given.length}/${list.length} trang${notes.length ? ` · ${notes.length} chỗ lặp` : ''}` : 'Đạo diễn cả chương', node => {
      if (mood.arc && given.length) node.appendChild(element('div', 'sub', 'Mạch cảm xúc AI đọc được: ' + mood.arc));
      notes.forEach(({ text }) => node.appendChild(element('div', 'sub warning', text)));
      for (const record of given) {
        const line = element('div', 'line file');
        line.appendChild(element('span', 'tag' + (notes.some(({ number }) => number === numberOf(record)) ? ' warn' : ' set'), String(numberOf(record))));
        const text = element('span', 'grow cut', `${direction.label(record.direction)} · ${record.direction.feeling}`);
        text.setAttribute('title', record.direction.light);
        line.appendChild(text);
        const go = button('Mở', () => openSpread(numberOf(record) - 1), { free: true, hint: 'Chỉnh cỡ cảnh, góc máy, ánh sáng của trang này' });
        go.classList.add('next');
        line.appendChild(go);
        node.appendChild(line);
      }
      const actions = element('div', 'actions');
      actions.style.marginTop = '5px';
      actions.appendChild(button(given.length ? 'Đạo diễn lại' : 'Đạo diễn cả chương', () => directChapter(list), { on: !given.length, hint: 'AI đọc cả chương rồi giao cỡ cảnh, góc máy, ánh sáng, cảm xúc cho từng trang. Trang bạn đã chỉnh giữ nguyên. Không tốn lượt vẽ' }));
      node.appendChild(actions);
    });
  }

  // Small pictures of many spreads, a few at a time: every one is read whole into the panel.
  const shownFrom = { board: 0, finals: 0 };
  const perView = 6;
  function gallery(node, key, list, card) {
    if (shownFrom[key] >= list.length) shownFrom[key] = 0;
    const from = shownFrom[key];
    const grid = element('div', 'sheets');
    list.slice(from, from + perView).forEach(one => grid.appendChild(card(one)));
    node.appendChild(grid);
    if (list.length <= perView) return;
    const actions = element('div', 'actions');
    const move = by => { shownFrom[key] = from + by; render(); };
    actions.appendChild(button('‹', () => move(-perView), { free: true, disabled: !from, hint: 'Các trang trước' }));
    actions.appendChild(button('›', () => move(perView), { free: true, disabled: from + perView >= list.length, hint: 'Các trang sau' }));
    actions.appendChild(element('span', 'sub', `${from + 1}–${Math.min(list.length, from + perView)} / ${list.length}`));
    node.appendChild(actions);
  }
  function smallCard(record, one, title, ...content) {
    const card = element('div', 'option jumps' + (one.approved || (isRough(record) && one === record.options[0] && record.agreed) ? ' on' : ''));
    card.appendChild(preview(one, 'small'));
    card.appendChild(element('div', 'option-name', title));
    content.forEach(node => card.appendChild(node));
    card.setAttribute('title', 'Bấm để tới trang này trong InDesign');
    onPress(card, () => showPages(numberOf(record) - 1)); // its buttons keep their own clicks
    return card;
  }
  const openButton = record => button('Mở', () => openSpread(numberOf(record) - 1), { free: true, hint: 'Cuộn tới trang đôi này trong Kế hoạch trang và mở ra' });

  // First gate: the whole chapter as rough sketches with its text.
  function storyboardPart(body, list) {
    const sketched = list.filter(isRough);
    if (!sketched.length) return;
    const agreed = sketched.filter(record => record.agreed).length;
    fold(body, 'chuong|storyboard', `Duyệt storyboard · ${agreed}/${sketched.length}`, node => {
      gallery(node, 'board', sketched, record => {
        const [one] = record.options;
        const actions = agreeButtons(record);
        actions.appendChild(button('Lớn', () => openView([one]), { free: true, hint: 'Cả trang kèm chữ, mở bằng ứng dụng xem ảnh của máy' }));
        actions.appendChild(openButton(record));
        actions.appendChild(button('Phác lại', () => { if (batch.mode !== 'board') { batch.mode = 'board'; batch.ticks.clear(); } batch.ticks.set(record.name, !ticked(record)); render(); },
          { on: batch.mode === 'board' && ticked(record), hint: 'Chọn trang này cho lượt phác thô tới. Muốn đổi ý thì mở trang, sửa prompt hoặc đạo diễn trước' }));
        return smallCard(record, one, `Đôi ${numberOf(record)}${record.direction ? ' · ' + direction.label(record.direction) : ''}`,
          element('div', 'sub' + (troubles(one).length ? ' warning' : ''), (troubles(one).length ? 'Cần xem lại' : 'Chữ vừa') + (one.placed ? ' · đang ở InDesign' : '')), actions);
      });
      const actions = element('div', 'actions');
      const clean = sketched.filter(record => !record.agreed && !troubles(record.options[0]).length);
      if (clean.length) actions.appendChild(button(`Duyệt ${clean.length} trang chữ vừa`, () => { clean.forEach(record => { record.agreed = true; save(record); }); render(); }, { hint: 'Chỉ bấm sau khi đã xem hết các trang' }));
      const shown = list.filter(record => draw.sketchOf(record) && !record.finals.some(({ placed }) => placed));
      const toShow = shown.filter(canShow);
      const sure = toShow.filter(isAgreed);
      if (sure.length) actions.appendChild(button(`Đặt ${sure.length} phác đã duyệt vào PSD`, () => showSketches(sure), { hint: 'Chỉ những trang đã duyệt: đặt phác vào PSD và cho chữ chạy theo trong InDesign. Không tốn lượt vẽ. Bản đẹp đặt sau sẽ thay phác' }));
      if (toShow.length > sure.length) actions.appendChild(button(`Đặt ${sure.length ? 'cả ' : ''}${toShow.length} phác vào PSD để xem`, () => showSketches(toShow), { hint: 'Cả những trang chưa duyệt, để lật xem cả chương trong InDesign trước khi duyệt. Không tốn lượt vẽ. Bản đẹp đặt sau sẽ thay phác' }));
      if (shown.length && !toShow.length) actions.appendChild(element('span', 'sub', `${shown.length} phác đang ở trong InDesign`));
      const ready = sketched.filter(record => record.agreed && !record.finals.length).length;
      if (ready) actions.appendChild(button(`Chọn ${ready} trang đã duyệt để vẽ đẹp`, () => { batch.mode = 'final'; batch.ticks.clear(); list.forEach(record => batch.ticks.set(record.name, isRough(record) && record.agreed && !record.finals.length)); render(); }, { on: true }));
      if (actions.childNodes.length) node.appendChild(actions);
    }, true);
  }

  // Second gate: the finished pictures, those with faults first.
  const currentOf = record => draw.approvedOf(record) || record.finals[record.shown] || record.finals[record.finals.length - 1];
  function reviewPart(body, list) {
    const painted = list.filter(({ finals: drawn }) => drawn.length).map(record => ({ record, final: currentOf(record) })).map(one => ({ ...one, ...draw.faultsOf(one.final) }));
    if (!painted.length) return;
    const rank = ({ final, issues, seen }) => (final.approved ? 3 : issues.length ? 0 : seen ? 2 : 1);
    const order = [...painted].sort((one, two) => rank(one) - rank(two));
    const approved = painted.filter(({ final }) => final.approved);
    const faulty = painted.filter(({ final, issues }) => issues.length && !final.approved).length;
    fold(body, 'chuong|tranh', `Duyệt tranh · ${approved.length}/${painted.length}${faulty ? ` · ${faulty} trang cần xem` : ''}`, node => {
      gallery(node, 'finals', order, ({ record, final, issues, seen, holy }) => {
        const actions = element('div', 'actions');
        actions.appendChild(approveButton(record, final));
        actions.appendChild(button('Lớn', () => openView([final]), { free: true, hint: 'Cả trang kèm chữ, mở bằng ứng dụng xem ảnh của máy' }));
        actions.appendChild(openButton(record));
        const note = element('div', 'sub' + (issues.length ? ' warning' : ''), issues.length ? `${issues.length} chỗ cần xem: ${issues[0].text}` : seen ? 'AI không thấy lỗi rõ' : 'Chưa kiểm');
        note.setAttribute('title', issues.map(({ text }) => text).join('\n'));
        return smallCard(record, final, `Đôi ${numberOf(record)}${final.placed ? ' · đã đặt' : ''}${holy ? ' · có Đức Phật' : ''}`, note, actions);
      });
      const actions = element('div', 'actions');
      const unseen = painted.filter(({ seen }) => !seen).map(({ record }) => record);
      if (unseen.length) actions.appendChild(button(`Kiểm lỗi ${unseen.length} trang`, () => checkChapter(unseen), { hint: 'AI soát mặt, tay, nhân vật, chữ lạ. Không tốn lượt vẽ, không tự sửa' }));
      const waiting = approved.filter(({ final }) => !final.placed).map(({ record }) => record);
      if (waiting.length) actions.appendChild(button(`Đặt ${waiting.length} trang đã duyệt`, () => placeChapter(waiting), { on: true, hint: 'Thêm tranh vào PSD và cập nhật InDesign, lần lượt từng trang. Đóng các PSD này trong Photoshop trước' }));
      if (actions.childNodes.length) node.appendChild(actions);
    }, true);
  }

  // Typing in a box would be interrupted if the list were drawn again under it.
  const typing = () => /^textarea$/i.test((document.activeElement || {}).tagName || '');

  // The part above the list of spreads.
  function chapterPart(body) {
    body.innerHTML = '';
    const all = state.chapter ? drawable() : [];
    if (!all.length && !batch.rows.length) return false;
    const scenes = all.filter(record => !isGround(record) && !pairOf(record)); // calm grounds and two scenes in frames need no director
    const board = all.filter(record => !isGround(record)); // and only the grounds no sketch
    const list = batch.mode === 'final' ? all : batch.mode === 'board' ? board : scenes;
    body.appendChild(element('div', 'section-title', 'Vẽ cả chương'));
    const note = text => { const node = element('div', 'sub', text); node.style.margin = '2px 0 6px'; body.appendChild(node); };
    if (!batch.running) {
      const chosen = list.filter(ticked);
      moodPart(body);
      doubtPart(body, all);
      facelessPart(body, all);
      directorPart(body, scenes);
      const tabs = element('div', 'segments');
      tabs.style.marginTop = '6px';
      for (const [id, label, hint] of modes) {
        tabs.appendChild(button(label, () => { batch.mode = id; batch.ticks.clear(); chapterPart(body); }, { on: batch.mode === id, hint }));
      }
      tabs.lastChild.classList.add('last');
      body.appendChild(tabs);
      note(batch.mode === 'board' ? 'Phác 4 trang trong một lượt vẽ, rồi duyệt cả chương trước khi vẽ đẹp. Bấm số để thêm hoặc bớt trang.' + (board.some(pairOf) ? ' Mỗi trang hai cảnh là một lượt riêng.' : '')
        : batch.mode === 'sheet' ? 'Mỗi trang một lượt vẽ với 4 phương án. Nên dành cho trang then chốt.' : 'Vẽ từ phác thô đã duyệt hoặc nháp đã chọn. Trang có phác thô chưa duyệt không được chọn sẵn.' + (all.some(record => pairOf(record)) ? ' Trang hai cảnh tốn 2 lượt.' : '') + (all.some(isGround) ? ' Trang nền tĩnh được vẽ sau cùng, theo tranh bên cạnh.' : ''));
      const chips = element('div', 'actions');
      chips.style.marginTop = '6px';
      for (const record of list) {
        chips.appendChild(button(String(state.spreads.findIndex(({ picture }) => picture === record.name) + 1), () => { batch.ticks.set(record.name, !ticked(record)); chapterPart(body); },
          { on: ticked(record), hint: `${place(record)} · ${record.finals.length ? 'có bản đẹp' : isRough(record) ? (record.agreed ? 'phác thô đã duyệt' : 'phác thô chờ duyệt') : record.options.length ? (record.options[record.chosen] ? 'đã chọn nháp' : 'có 4 nháp, chưa chọn') : 'chưa vẽ'}` }));
      }
      body.appendChild(chips);
      const go = element('div', 'actions');
      go.appendChild(button(chosen.length ? `${batch.mode === 'board' ? 'Phác thô' : 'Vẽ'} ${chosen.length} trang · ${costOf(chosen)} lượt` : 'Chưa chọn trang nào', () => drawChapter(body, chosen), { on: chosen.length > 0, disabled: !chosen.length, hint: `Tốn ${costOf(chosen)} lượt vẽ` }));
      const whole = chosen.length === list.length;
      go.appendChild(button(whole ? 'Bỏ chọn hết' : 'Chọn hết', () => { list.forEach(record => batch.ticks.set(record.name, !whole)); chapterPart(body); }));
      body.appendChild(go);
    } else note('Trang nào xong thì mở ra xem được ngay trong lúc chờ.');
    const rows = element('div');
    body.appendChild(rows);
    batch.box = rows;
    batchRows(rows);
    if (!batch.running) { storyboardPart(body, board); reviewPart(body, all); }
    return true;
  }

  // Work on many spreads, each with its line in the list. groups: lists of records that go together.
  // work(jobs) returns what the lines say afterwards. doing: the word for the sum at the bottom.
  async function together({ groups, limit, work, doing, prompts = true }) {
    const body = batch.box.parentNode;
    const current = await openDoc();
    const records = groups.flat();
    const rowOf = new Map(records.map(record => [record.name, { number: numberOf(record), state: 'waiting', text: 'Đang chờ', started: 0 }]));
    Object.assign(batch, { rows: [...rowOf.values()], running: true, started: Date.now() });
    const count = name => batch.rows.filter(row => row.state === name).length;
    const show = () => {
      batchRows(batch.box);
      say(`${doing} ${records.length} trang: ${count('done')} xong, ${count('running')} đang làm, ${count('waiting')} chờ${count('failed') ? `, ${count('failed')} lỗi` : ''}. ${seconds(batch.started)} giây${patience.isWaiting() ? '\n' + patience.closeIt : ''}`, patience.isWaiting());
    };
    chapterPart(body);
    show();
    const clock = setInterval(show, 1000);
    let outcome;
    try {
      outcome = await pool(groups, limit, async group => {
        const rows = group.map(record => rowOf.get(record.name));
        const set = more => rows.forEach(row => Object.assign(row, more));
        set({ state: 'running', text: 'Đang chuẩn bị…', started: Date.now() });
        try {
          const text = await work(group.map((record, index) => jobOf(current, record, value => { if (rows[index].state === 'running') rows[index].text = value; }, { prompts })));
          rows.forEach((row, index) => { // one text for all of them, or one for each
            const { text: told = text, bad = false } = Array.isArray(text) ? text[index] : {};
            Object.assign(row, { state: bad ? 'failed' : 'done', text: `${told} · ${seconds(row.started)} giây` });
            if (!bad) batch.ticks.delete(group[index].name);
          });
        } catch (error) {
          set({ state: 'failed', text: patience.explain(error) }); // the others of the same sheet may still be busy for a moment
          throw error;
        } finally {
          if (!typing()) render();
        }
      }, isCancelled);
    } finally {
      clearInterval(clock);
      batch.running = false;
      batch.rows.filter(row => row.state === 'waiting').forEach(row => { row.text = 'Chưa làm'; });
      forget();
      if (typing()) document.activeElement.blur();
      render();
    }
    const done = count('done');
    return { done, left: records.length - done, stopped: outcome.stopped ? 'Đã dừng: ' + outcome.stopped.message : '' };
  }

  const drawChapter = (body, records) => run(async () => {
    allowCancel();
    await needConnector();
    const limit = await needPainter();
    await engine.ready();
    const { mode } = batch;
    const lack = ({ dropped = [] } = {}) => (dropped.length ? ` · thiếu chỗ cho ${dropped.length} ảnh tham chiếu` : '');
    const works = {
      board: async jobs => { if (jobs[0].pair) await draw.roughPair(jobs[0]); else await draw.rough(jobs); jobs.forEach(({ record }) => fresh.delete(record.name)); return jobs.map(({ record }) => (draw.isCramped(record.options[0]) ? { text: tooTight, bad: true } : { text: 'Có phác thô' })); },
      sheet: async ([job]) => 'Có 4 nháp' + lack(await sketch(job)),
      final: async ([job]) => {
        if (job.calm) {
          job.say('Chờ tranh của trang bên cạnh…');
          await painting.get(job.calm.record);
          job.calm = groundOf(spreadOf(job.record));
        }
        const result = await draw.complete(job); draftsDone(job.record);
        return (job.calm ? 'Có nền tĩnh' : job.pair ? 'Có hai cảnh' : 'Có bản đẹp') + lack(result);
      },
    };
    const painting = new Map(); // by record: done when its picture is, or has failed
    const work = jobs => {
      const drawn = works[mode](jobs);
      jobs.forEach(({ record }) => painting.set(record, drawn.catch(() => {})));
      return drawn;
    };
    const order = [...records.filter(record => !isGround(record)), ...records.filter(isGround)]; // so that nobody waits for one that has not begun
    // One more than can be drawn at once: its scene is thought out while the others are painted.
    const { done, left, stopped } = await together({ groups: mode === 'board' ? inFours(order, pairOf) : order.map(record => [record]), limit: limit + 1, work, doing: mode === 'board' ? 'Đang phác thô' : 'Đang vẽ' });
    const next = { board: 'Xem mục Duyệt storyboard bên dưới: duyệt trang đạt, sửa prompt rồi phác lại trang chưa đạt.', sheet: 'Mở từng trang để chọn phương án, rồi quay lại đây chọn Bản đẹp.', final: 'Xem mục Duyệt tranh bên dưới: kiểm lỗi, duyệt, rồi đặt vào trang cùng lúc.' };
    say([`Đã xong ${done}/${records.length} trang.`, done ? next[mode] : '', stopped, left ? `${left} trang chưa xong vẫn được chọn sẵn, bấm lại để thử tiếp.` : ''].filter(Boolean).join('\n'), left > 0 && !isCancelled());
  });

  // The picture that is looked at in "Duyệt tranh" becomes the one the job works on.
  const onCurrent = job => { job.record.shown = job.record.finals.indexOf(currentOf(job.record)); return job; };

  const checkChapter = records => run(async () => {
    allowCancel();
    await needConnector();
    await engine.ready();
    let found = 0;
    const { done, left, stopped } = await together({ groups: records.map(record => [record]), limit: 3, doing: 'Đang kiểm', work: async ([job]) => {
      const { issues } = await draw.inspect(onCurrent(job));
      if (issues.length) found++;
      return issues.length ? `${issues.length} chỗ cần xem` : 'Không thấy lỗi rõ';
    } });
    say([`Đã kiểm ${done}/${records.length} trang, ${found} trang có chỗ cần xem.`, stopped, done ? 'Mở trang có lỗi rồi bấm Sửa trong Photoshop ở đúng lỗi đó. AI không thay được mắt người: vẫn nên xem từng tranh.' : ''].filter(Boolean).join('\n'), left > 0 && !isCancelled());
  });

  // over: also onto a PSD that was worked on in Photoshop.
  const tooTight = 'Thiếu chỗ cho chữ, cần phác lại';
  const showSketches = (records, over = false) => run(async () => {
    allowCancel();
    await needConnector();
    await engine.ready();
    const skipped = [];
    const onTop = [];
    const { done, left, stopped } = await together({ groups: records.map(record => [record]), limit: 1, doing: 'Đang đặt phác', work: async ([job]) => {
      const worked = draw.isWorkedOn(job.current, job.record.name);
      const sketch = job.record.options[job.record.chosen];
      const reason = !over && sketch && draw.isCramped(sketch) ? 'thiếu chỗ cho chữ nên chưa đặt, cần phác lại. Muốn đặt để xem thì mở trang này, bấm “Đặt phác vào PSD”' : await draw.placeSketch({ ...job, over });
      if (worked && !reason) onTop.push(numberOf(job.record));
      if (reason) skipped.push(`Đôi ${numberOf(job.record)}: ${reason}.`);
      return reason ? 'Bỏ qua: ' + reason : 'Đã đặt phác';
    } });
    const placed = done - skipped.length;
    if (placed) draw.show(await openDoc(), { code: state.chapter.code, picture: records[0].name, at: numberOf(records[0]) });
    say([`Đã đặt ${placed}/${records.length} phác vào trang.`, placed ? 'Lật xem cả chương trong InDesign, bấm phím W để ẩn khung. Rồi quay lại đây duyệt hoặc phác lại.' : '',
      onTop.length ? `Đôi ${onTop.join(', ')}: phác mới là layer trên cùng, các layer bạn đã lưu trong Photoshop vẫn còn ở dưới. Nếu PSD đang mở trong Photoshop thì đóng lại (không lưu) rồi mở lại.` : '', ...skipped.slice(0, 6), stopped].filter(Boolean).join('\n'), left > 0 && !isCancelled());
  });

  const placeChapter = records => run(async () => {
    allowCancel();
    await needConnector();
    await engine.ready();
    const notes = [];
    let unsaved = false;
    const { done, left, stopped } = await together({ groups: records.map(record => [record]), limit: 1, doing: 'Đang đặt', work: async ([job]) => {
      const drawn = job.record.finals[job.record.shown];
      if (drawn && !drawn.placed && draw.isCramped(drawn)) {
        notes.push(`Đôi ${numberOf(job.record)}: thiếu chỗ cho chữ nên chưa đặt. Vẽ lại, hoặc mở trang này để đặt riêng.`);
        return [{ text: 'Thiếu chỗ cho chữ, chưa đặt', bad: true }];
      }
      const { problems, saved, enlarged } = await draw.place(onCurrent(job));
      draftsDone(job.record);
      unsaved = !saved;
      notes.push(...problems.map(text => `Đôi ${numberOf(job.record)}: ${text}`), ...(enlarged > 1.5 ? [`Đôi ${numberOf(job.record)}: tranh phóng ${String(enlarged).replace('.', ',')} lần, cần làm nét trước khi in.`] : []));
      return 'Đã đặt vào trang';
    } });
    say([`Đã đặt ${done}/${records.length} trang.`, stopped, ...notes.slice(0, 8), notes.length > 8 ? `Còn ${notes.length - 8} nhắc nhở nữa, xem trong từng trang.` : '', unsaved ? 'File đang có chỗ bạn chưa lưu, hãy bấm Save.' : ''].filter(Boolean).join('\n'), left > 0 && !isCancelled());
  });

  // '' while the page has no picture yet, 'co-tranh' from the first sketch on, 'da-dat' once one is in the page.
  function stage(spread) {
    const record = layouts[spread.layout].picture && (!layouts[spread.layout].sides || isPair(spread)) ? recordOf(spread) : null;
    if (!record) return '';
    return record.finals.some(one => one.placed) ? 'da-dat' : record.finals.length || record.options.length ? 'co-tranh' : '';
  }

  // ---- The body of an open spread ----

  // Always the same order: one row with what comes next, then three tabs. "Hình" to look at, "Prompt" for all that
  // goes into the picture, "Trang" for the text and the page. A wide panel shows the picture beside one of the others.
  // title: the name of the last tab. content: fills it; scene: { title, fill } for the storyboard card and the words for the scene, or null.
  const sideKey = spread => spread.picture || 'đoạn ' + spread.from;
  const drawnRecord = spread => (layouts[spread.layout].picture && (!layouts[spread.layout].sides || isPair(spread)) ? recordOf(spread) : null);
  const hasPictures = (spread, record) => Boolean(record) && (record.finals.length + record.options.length > 0 || Boolean(record.ideas) || (isPair(spread) && draw.pairSides.some(side => record.parts[side].finals.length)));

  function tabsFor(spread, title) {
    const record = drawnRecord(spread);
    const list = [...(hasPictures(spread, record) ? [['hinh', 'Hình']] : []), ...(layouts[spread.layout].picture ? [['prompt', record ? 'Prompt' : 'Hình cần vẽ']] : []), ['noi-dung', title]];
    const wish = sides.get(sideKey(spread));
    return { list, side: list.some(([id]) => id === wish) ? wish : record ? list[0][0] : 'noi-dung' };
  }
  // after: called when a tab was chosen. null: nothing to choose from.
  function tabs(spread, title, after = () => {}) {
    const { list, side } = tabsFor(spread, title);
    if (list.length < 2) return null;
    const row = element('div', 'segments pane-tabs' + (list[0][0] === 'hinh' ? ' with-picture-pane' : ''));
    row.setAttribute('role', 'tablist');
    for (const [id, label] of list) {
      const tab = element('div', `btn cut tab-${id}` + (side === id ? ' on' : '') + (id === 'noi-dung' ? ' last' : '') + (id === 'prompt' && side === 'hinh' ? ' beside' : ''), label);
      tab.setAttribute('role', 'tab');
      tab.setAttribute('tabindex', '0');
      tab.setAttribute('aria-selected', String(side === id));
      onPress(tab, () => { sides.set(sideKey(spread), id); render(); after(); });
      row.appendChild(tab);
    }
    return row;
  }

  function focused(body, spread, { title, content, scene, give, open }) {
    if (layouts[spread.layout].picture) workBar(body, spread, open);
    const row = tabs(spread, title);
    if (!row) { content(body); return; }
    body.appendChild(row);
    const { list, side } = tabsFor(spread, title);
    const panes = element('div', 'panes' + (list.length < 3 ? ' two' : ''));
    const fills = { hinh: node => pictures(node, spread, give), prompt: node => prompts(node, spread, scene), 'noi-dung': content };
    for (const [id] of list) {
      const pane = element('div', `pane pane-${id}` + (side === id ? '' : ' away') + (id === 'prompt' && side === 'hinh' ? ' beside' : ''));
      fills[id](pane);
      panes.appendChild(pane);
    }
    body.appendChild(panes);
  }

  // The next page that still waits for its picture, from the start again after the last one.
  function nextButton(spread, open) {
    const count = state.spreads.length;
    const at = state.spreads.indexOf(spread);
    for (let i = 1; i < count; i++) {
      const index = (at + i) % count;
      const other = state.spreads[index];
      if (!drawnRecord(other) || stage(other) === 'da-dat') continue;
      return button(`Sang đôi ${index + 1}, chưa đặt tranh  →`, () => open(index), { free: true, on: true });
    }
    return null;
  }

  const sketchOne = record => step(record, async job => {
    await draw.rough([job]);
    fresh.add(record.name); // shown before the finished picture it may replace
    views.delete(record.name);
  }, () => 'Đã phác xong trang này. Đạt thì bấm Duyệt phác; chưa đạt thì ghi chỗ muốn đổi rồi bấm Phác lại.', { paints: true });

  // What comes next for this picture: one blue button, the others beside it, the rare ones behind "Cách khác".
  function workBar(body, spread, open) {
    const bar = element('div', 'work-bar');
    const note = (text, tone = 'link-text') => bar.appendChild(element('div', tone, text));
    const record = drawnRecord(spread);
    if (layouts[spread.layout].sides && !isPair(spread)) note('Kiểu trang ba hình chưa vẽ tự động được. Bạn vẽ vào PSD của trang, hoặc đổi sang kiểu trang khác.');
    else if (!record) { if (state.chapter) note('Dàn trang trước, rồi vẽ ngay tại đây: AI cần biết chữ thật nằm ở đâu.'); }
    else if (isStale(spread)) note('Dàn lại trang này trước, rồi vẽ tiếp. Tranh đã vẽ vẫn giữ.');
    else {
      if (record.recheck) {
        note('Chữ trên trang đã khác lúc vẽ. Kiểm lại để biết tranh còn hợp không.', 'sub warning');
        bar.appendChild(button('Kiểm lại với chữ mới', () => step(record, draw.recheck, () => 'Đã kiểm lại. Nếu tranh còn hợp, bấm Cho chữ ôm lại theo tranh hoặc Đặt vào trang.'), { on: true, hint: 'Không tốn lượt vẽ' }));
      }
      const { main, more } = record.ideas && !isGround(record) && !isPair(spread) ? ideaSteps(record) : isPair(spread) ? pairSteps(record) : isGround(record) ? groundSteps(record) : pictureSteps(record);
      const final = record.finals[record.shown];
      if (final && final.placed && lookOf(record) === 'dep') { const next = nextButton(spread, open); if (next) main.unshift(next); }
      const row = element('div', 'actions');
      main.filter(Boolean).forEach(one => row.appendChild(one));
      if (more.length) {
        const key = record.name + '|cach-khac';
        row.appendChild(button(folds.get(key) ? 'Ẩn cách khác' : 'Cách khác…', () => { folds.set(key, !folds.get(key)); render(); }, { free: true, hint: 'Những cách vẽ ít dùng hơn' }));
        bar.appendChild(row);
        if (folds.get(key)) { const rest = element('div', 'actions more-steps'); more.forEach(one => rest.appendChild(one)); bar.appendChild(rest); }
      } else bar.appendChild(row);
    }
    if (bar.childNodes.length) body.appendChild(bar);
  }

  // The steps of a finished picture that is looked at.
  const placeSteps = record => {
    const { placed } = record.finals[record.shown];
    return button(placed ? 'Cho chữ ôm lại theo tranh' : 'Đặt vào trang', () => placeFinal(record), { on: !placed, hint: placed
      ? 'Sau khi sửa tranh trong Photoshop, ở bất kỳ vùng nào: lưu PSD rồi bấm. Chữ chỉ chạy lại ở trang có thay đổi gần chữ. Tranh trong PSD giữ nguyên.'
      : 'Thêm layer mới vào PSD, các layer cũ giữ nguyên. Nếu PSD đang mở trong Photoshop thì lưu và đóng lại trước.' });
  };
  // The steps of a sketch that is looked at. draws: the button for the finished picture, cost and all.
  const agreeStep = record => button(record.agreed ? 'Bỏ duyệt' : 'Duyệt phác', () => { record.agreed = !record.agreed; batch.ticks.delete(record.name); save(record); render(); },
    { on: !record.agreed, hint: record.agreed ? 'Phác này trở lại chờ duyệt' : 'Khoảnh khắc, góc máy và chỗ cho chữ đã đúng. Bản đẹp vẽ từ phác thô này' });
  const showStep = record => (canShow(record) ? button('Đặt phác vào PSD', () => showSketches([record], true), { hint: 'Đặt phác này thành layer trên cùng của PSD, các layer bạn đã lưu vẫn còn ở dưới, và cho chữ chạy theo trong InDesign. Không tốn lượt vẽ' }) : null);

  function pictureSteps(record) {
    const begun = record.finals.length + record.options.length > 0;
    const rough = isRough(record);
    const sketchButton = button(!begun ? 'Phác thô trang này' : rough ? 'Phác lại trang này' : 'Phác thô trang này', () => sketchOne(record), { on: !begun,
      hint: 'Một hình phác cho riêng trang này, có chữ thật, theo Prompt hình và lời dặn. Ô prompt trống thì AI viết trước. Tốn 1 lượt vẽ' + (record.options.length && !rough ? '. Thay 4 nháp đang có, file cũ vẫn còn trong thư mục “ve”' : '') });
    const more = [
      button('Vẽ 4 phương án', () => propose(record), { hint: 'Bốn hình nháp trong một lượt vẽ, theo prompt nếu có. Phác hoặc nháp cũ được thay, file cũ vẫn còn trong thư mục “ve”' }),
      button('Xem 4 ý tưởng trước', () => think(record), { hint: 'AI viết 4 ý tưởng bằng chữ để bạn sửa rồi mới vẽ. Không tốn lượt vẽ' }),
      button('Vẽ thẳng bản đẹp', () => direct(record), { hint: 'Vẽ theo prompt, bỏ qua bước phác. Ô prompt trống thì AI viết trước. Tốn 1 lượt vẽ' }),
    ];
    if (!begun) return { main: [sketchButton], more };
    if (lookOf(record) === 'dep') {
      const final = record.finals[record.shown];
      more.push(button('Vẽ lại với góc máy khác', () => step(record, job => finish({ ...job, redo: final }), ({ dropped, shot, why }) =>
        [shot ? `Góc máy mới: ${shot.replace(/\.$/, '')}.` : '', why || '', 'Bản cũ vẫn còn. So các bản rồi bấm Đặt vào trang.'].filter(Boolean).join('\n') + droppedNote(dropped), { paints: true }),
      { hint: 'Giữ khoảnh khắc và nhân vật, tìm một signature shot giàu cảm xúc, vừa phần trang trống. Mỗi lần bấm là một cảnh khác. Tốn 1 lượt vẽ' }));
      return { main: [placeSteps(record), sketchButton], more };
    }
    const chosen = record.options[record.chosen];
    const finishButton = chosen && (!rough || record.agreed) ? button(rough ? 'Vẽ bản đẹp từ phác này' : `Vẽ bản đẹp từ phương án ${record.chosen + 1}`, () => step(record, finish, ({ dropped }) =>
      'Đã vẽ xong bản đẹp. Xem kỹ mặt, tay và chữ, rồi bấm Đặt vào trang.' + droppedNote(dropped), { paints: true }), { on: !record.finals.length || fresh.has(record.name), hint: 'Tốn 1 lượt vẽ' }) : null;
    return { main: rough ? (record.agreed ? [finishButton, sketchButton, showStep(record), agreeStep(record)] : [agreeStep(record), sketchButton]) : [finishButton, sketchButton], more };
  }

  const ideaSteps = record => ({ main: [
    button('Vẽ 4 ý tưởng này', () => propose(record), { on: true, hint: 'Tốn 1 lượt vẽ' }),
    button('Nghĩ lại', () => think(record), { hint: 'Bốn ý tưởng khác, thay các ý đang có. Không tốn lượt vẽ' }),
    button('Bỏ các ý này', () => { record.ideas = null; save(record); render(); }, { hint: 'Trở lại, không vẽ các ý này' }),
  ], more: [] });

  const groundSteps = record => ({ main: [
    record.finals.length ? placeSteps(record) : null,
    button(record.finals.length ? 'Vẽ lại nền khác' : 'Vẽ nền tĩnh', () => paintGround(record), { on: !record.finals.length, hint: 'Theo lời tả nền và tranh bên cạnh bây giờ, không cần phác. Bản cũ vẫn còn. Tốn 1 lượt vẽ' }),
  ], more: [] });

  function pairSteps(record) {
    const sketched = pairSketched(record);
    const empty = emptySides(record);
    const sketchButton = button(sketched ? 'Phác lại cả hai cảnh' : 'Phác cả hai cảnh', () => sketchPair(record), { on: !sketched && empty.length === 2, hint: 'Hai cảnh trong một lượt vẽ, có chữ thật, theo prompt đang có của hai cảnh. File cũ vẫn còn trong thư mục “ve”' });
    if (record.finals.length && lookOf(record) === 'dep') return { main: [placeSteps(record), sketchButton], more: [] };
    const paint = empty.length === 1 ? button(`Vẽ ${sideTitle(empty[0]).toLowerCase()}`, () => drawScenes(record, [empty[0]]), { on: true, hint: 'Cảnh kia giữ nguyên, xong thì panel ghép cả hai vào trang. Tốn 1 lượt vẽ' })
      : button(sketched ? 'Vẽ bản đẹp từ phác này' : 'Vẽ thẳng bản đẹp', () => drawScenes(record, empty.length ? null : [...draw.pairSides]), { on: sketched && record.agreed && empty.length === 2, hint: 'Mỗi cảnh một lượt vẽ, tốn 2 lượt. Xong thì panel tự ghép vào trang' });
    const one = empty.length === 2 ? draw.pairSides.map(side => button(`Chỉ vẽ ${sideTitle(side).toLowerCase()}`, () => drawScenes(record, [side]), { hint: 'Bản đẹp của một cảnh. Tốn 1 lượt vẽ' })) : [];
    if (!sketched) return { main: empty.length === 1 ? [paint, sketchButton] : [sketchButton], more: empty.length === 1 ? [] : [paint, ...one] };
    return { main: record.agreed || empty.length === 1 ? [paint, sketchButton, record.agreed ? showStep(record) : null, agreeStep(record)] : [agreeStep(record), sketchButton], more: one };
  }

  // Tab "Hình": one picture at a time and what concerns it.
  function pictures(body, spread, give) {
    const record = recordOf(spread);
    if (isStale(spread)) {
      const last = record.finals[record.shown] || draw.sketchOf(record);
      if (last) part(body, '', largeView(last));
      return;
    }
    if (record.ideas && !isGround(record) && !isPair(spread)) ideas(record, body);
    lookSwitch(record, body);
    if (isPair(spread)) pairPictures(record, body, give);
    else if (lookOf(record) === 'dep') finals(record, body, give);
    else if (record.options.length && !isGround(record)) options(record, body);
  }

  // Tab "Prompt": the words first, then one line for each other thing that goes into the picture.
  function prompts(body, spread, scene) {
    const record = drawnRecord(spread);
    if (!record) { if (scene) scene.fill(body); return; }
    if (isPair(spread)) pairPrompts(record, body);
    else if (isGround(record)) groundPart(record, body);
    else {
      prompt(record, body);
      if (!hasPictures(spread, record)) part(body, 'Dặn thêm khi phác (không bắt buộc)', sketchWish(record));
      const doubtful = record.people.some(person => draw.doubtAbout(person, profiles) || (!(person.path && draw.isMain(person)) && !(looks[person.character] || '').trim()));
      const count = draw.countReferences(record, 1);
      fold(body, record.name + '|nhan-vat', `Nhân vật và ảnh · ${record.people.length} người, ${count}/${draw.maxReferences} ảnh${doubtful ? ' · cần xem' : ''}`, node => {
        part(node, '', references(record));
        if (!settings.profiles) part(node, '', element('div', 'sub warning', 'Chưa có thư mục profile nhân vật. Chọn trong Cài đặt, hoặc chọn ảnh cho từng nhân vật ở đây.'),
          button('Chọn thư mục profile…', () => openSettings('library')));
      }, count > draw.maxReferences);
      if (record.direction) fold(body, record.name + '|dao-dien', `Đạo diễn · ${direction.label(record.direction)}${record.direction.own ? ' · bạn đã chỉnh' : ''}`, node => directed(record, node));
      styleFold(record, body);
    }
    if (scene) fold(body, record.name + '|the', scene.title, scene.fill);
  }
  function styleFold(record, body) {
    const own = settings.choices.find(({ id }) => id === record.preset);
    fold(body, record.name + '|style', 'Phong cách · ' + (own ? own.name : settings.presets[0] ? settings.presets[0].name : 'theo Cài đặt'), node => stylePart(record, node));
  }

  // A calm ground: which picture it goes on from, what it is, and one button.
  function groundPart(record, body) {
    const spread = spreadOf(record);
    const { number, path } = groundOf(spread);
    const choice = element('div', 'actions');
    const index = state.spreads.indexOf(spread);
    const near = besides(state.spreads, index);
    for (const at of [...near].sort((one, two) => one - two)) {
      choice.appendChild(button(`Đôi ${at + 1}`, () => { spread.like = at < index ? 'truoc' : 'sau'; render(); savePlan(); }, { on: at + 1 === number, hint: 'Lấy màu, ánh sáng và chất liệu theo tranh của trang này' }));
    }
    part(body, 'Nối từ tranh của', ...(near.length ? [choice] : []), element('div', 'sub' + (path || record.own.length ? '' : ' warning'), path ? 'Chỉ lấy màu, ánh sáng và chất liệu của nơi đó. Người và vật trong tranh không được vẽ lại.'
      : number ? `Đôi ${number} chưa có tranh. Vẽ trang đó trước, hoặc thêm ảnh mẫu.` : 'Không có trang hình nào ngay bên cạnh. Thêm ảnh mẫu, hoặc đổi sang kiểu Chỉ chữ.'));
    const own = element('div');
    const change = work => { work(); save(record); render(); };
    record.own.forEach((one, at) => {
      const line = element('div', 'line file');
      line.appendChild(element('span', 'tag set', 'REF'));
      line.appendChild(element('span', 'grow cut', nameOf(one.path)));
      const drop = button('Bỏ', () => change(() => { record.own.splice(at, 1); }));
      drop.classList.add('next');
      line.appendChild(drop);
      own.appendChild(line);
    });
    own.appendChild(button('+ Ảnh mẫu', () => run(async () => { const file = await pickImage(); if (file) change(() => { record.own.push({ path: file, role: 'lighting' }); }); }), { hint: 'Chỉ lấy màu và ánh sáng. Không bắt buộc' }));
    part(body, 'Ảnh mẫu thêm', own);
    styleFold(record, body);
    part(body, 'Nền sau chữ', area(record, record.prompt, value => { record.prompt = value; }, 'prompt'), element('div', 'sub', 'Nơi nào, giờ nào, ánh sáng ra sao, và mặt phẳng yên tĩnh nào nằm sau chữ.'));
  }

  // The style is chosen in Cài đặt for all pictures; one picture may differ.
  function stylePart(record, body) {
    const list = element('div', 'actions');
    const own = settings.choices.find(({ id }) => id === record.preset);
    const choose = id => { record.preset = id; save(record); render(); };
    list.appendChild(button('Theo Cài đặt' + (settings.presets[0] ? ' · ' + settings.presets[0].name : ''), () => choose(''), { on: !own, hint: 'Style đang chọn trong Cài đặt, chung cho cả chương' }));
    settings.choices.filter(one => one === own || one !== settings.presets[0]).forEach(({ id, name }) => list.appendChild(button(name, () => choose(id), { on: Boolean(own) && own.id === id, hint: 'Chỉ dùng cho trang đôi này' })));
    list.appendChild(button('Sửa style…', () => openSettings('library')));
    part(body, 'Chỉ cho trang này', list);
  }

  // One or two words for the head of the card.
  function tag(spread) {
    const record = layouts[spread.layout].picture ? recordOf(spread) : null;
    if (!record) return '';
    const begun = isPair(spread) && !record.finals.length && draw.pairSides.some(side => record.parts[side].finals.length);
    if (begun) return 'Có 1/2 cảnh';
    if (record.recheck || (isStale(spread) && record.finals.length)) return 'Kiểm lại tranh';
    return record.finals.some(one => one.placed) ? 'Đã đặt tranh' : record.finals.length ? 'Có bản đẹp' : isRough(record) ? (record.agreed ? 'Phác đã duyệt' : 'Chờ duyệt phác') : record.options.length ? 'Có 4 nháp' : '';
  }

  // Whether a spread has a prompt that differs from its card and can take it again.
  const canUse = (spread, id = spread.card) => { const record = recordOf(spread); if (isPair(spread)) { const part = partWith(record, id); return Boolean(part && cardOf(id) && part.prompt !== promptOf(cardOf(id))); } return Boolean(record && cardOf(spread.card) && record.prompt !== promptOf(cardOf(spread.card))); };

  // What the director decided for a spread, for the remarks on the rhythm of the pages.
  const shotOf = spread => { const record = spread.picture ? recordOf(spread) : null; return record && record.direction && layouts[spread.layout].picture ? record.direction : undefined; };
  const tellsGround = spread => isCalm(spread) && Boolean(recordOf(spread)) && !isStale(spread);

  return { smallPicture, makeSmalls, shotOf, tellsGround, refresh, reload, tabs, focused, stage, tag, useCard, canUse, editCard, keepCard, chapterPart };
};
