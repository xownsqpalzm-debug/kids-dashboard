// 화면과 데이터. 모든 기록은 이 기기의 localStorage 에만 있다.
'use strict';

const KEY = 'kidsDashboard';
const app = document.getElementById('app');
const modal = document.getElementById('modal');

let db = JSON.parse(localStorage.getItem(KEY) || 'null') || { accounts: [], notes: [] };
db.visits ||= [];   // 출입·외출 기록
let user = null;       // 지금 로그인한 계정
let screen = 0;        // 화면이 바뀌면 올라가서, 예전 화면의 반복 작업이 멈춘다
let busy = false;      // 얼굴 확인·비밀번호 창이 떠 있는 동안
let timers = [];

const save = () => localStorage.setItem(KEY, JSON.stringify(db));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const parents = () => db.accounts.filter(a => a.role === 'parent');

function go() {
  screen++;
  timers.forEach(clearInterval);
  timers = [];
  Face.hide();
  closeModal();
}
function closeModal() { modal.hidden = true; modal.innerHTML = ''; }
function openModal(html) {
  modal.innerHTML = `<div class="box">${html}</div>`;
  modal.hidden = false;
  return modal.firstElementChild;
}

// ---------- 다크 모드·밝기 ----------
let theme = null;   // 테스트에서 고른 값. null 이면 시간에 따라
const isNight = () => { const h = new Date().getHours(); return h >= 21 || h < 6; };
function look() {
  const dark = theme ? theme === 'night' : isNight();
  document.body.classList.toggle('dark', dark);
  // 웹에서는 기기 밝기를 못 바꿔서, 검은 막으로 어둡게 한다
  const light = Face.light();
  const dim = (dark ? .2 : 0) + (light !== null && light < .35 ? (.35 - light) * .8 : 0);
  $('#dim').style.opacity = dim.toFixed(2);
  return { light, dim };
}
setInterval(look, 2000);

function testPanel() {
  const { light, dim } = look();
  const box = openModal(`
    <h3>테스트</h3>
    <p class="status">방 밝기 ${light === null ? '알 수 없음' : Math.round(light * 100) + '%'} · 화면 어둡게 ${Math.round(dim * 100)}%</p>
    <div class="row"><button class="gray night">밤 모드</button><button class="gray day">낮 모드</button><button class="gray auto">자동</button></div>
    <button class="gray bell">알림 보기</button>
    <button class="gray face">얼굴 인식 보기</button>
    <button class="plain no">닫기</button>`);
  const pick = value => () => { theme = value; closeModal(); look(); };
  $('.night', box).onclick = pick('night');
  $('.day', box).onclick = pick('day');
  $('.auto', box).onclick = pick(null);
  $('.no', box).onclick = closeModal;
  $('.bell', box).onclick = () => { closeModal(); Face.toast('알림 테스트', '이렇게 나와요', '🔔'); };
  $('.face', box).onclick = async () => {
    closeModal();
    busy = true;
    const mine = screen;
    Face.open('얼굴 확인 중');
    await Face.sleep(1500);
    if (mine === screen) await Face.success('테스트 성공');
    busy = false;
  };
}

// ---------- 비밀번호 ----------
async function hash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}
const fails = {};
async function checkPin(account, pin) {
  const f = fails[account.id] ||= { n: 0, until: 0 };
  if (Date.now() < f.until) return '잠시 뒤에 다시 해 주세요';
  if (await hash(pin, account.salt) === account.hash) { f.n = 0; return ''; }
  if (++f.n >= 5) { f.n = 0; f.until = Date.now() + 30000; return '5번 틀려서 30초 동안 잠겼어요'; }
  return '비밀번호가 달라요';
}

// 비밀번호 창. 맞으면 계정, 취소하면 null
function askPin(candidates, title) {
  return new Promise(resolve => {
    const box = openModal(`
      <h3>${esc(title)}</h3>
      ${candidates.length > 1 ? `<select>${candidates.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>` : ''}
      <input type="password" inputmode="numeric" maxlength="8" placeholder="비밀번호" autocomplete="off">
      <p class="err"></p>
      <button class="ok">확인</button>
      <button class="plain no">취소</button>`);
    const input = $('input', box);
    const done = v => { closeModal(); resolve(v); };
    const submit = async () => {
      const account = candidates.length > 1 ? candidates.find(a => a.id === $('select', box).value) : candidates[0];
      const err = await checkPin(account, input.value);
      if (!err) return done(account);
      $('.err', box).textContent = err;
      input.value = '';
    };
    $('.ok', box).onclick = submit;
    $('.no', box).onclick = () => done(null);
    input.onkeydown = e => { if (e.key === 'Enter') submit(); };
    input.focus();
  });
}

// ---------- 얼굴 확인 (일 완료·승인) ----------
// 8초 안에 본인이 아니면 비밀번호로 넘어간다
async function verify(account, title) {
  busy = true;
  const mine = screen;
  try {
    let ok = false;
    try {
      Face.open('카메라를 켜는 중');
      await Face.start();
      Face.open(title);
      const until = Date.now() + 8000;
      let hits = 0;
      while (!ok && Date.now() < until && mine === screen) {
        const r = await Face.read();
        hits = r && r.near && Face.isOwner(account, db.accounts, r.descriptor) ? hits + 1 : 0;
        if (r && !r.near) Face.open('조금 더 가까이 와 주세요');
        else if (r) Face.open(title);
        ok = hits >= 2;
        await Face.sleep(150);
      }
    } catch (e) { console.warn(e); }
    if (mine !== screen) return false;
    if (ok) {
      const photo = Face.snapshot();
      await Face.success('확인했어요');
      return mine === screen && { how: 'face', photo };
    }
    Face.hide();
    if (!await askPin([account], '얼굴을 못 알아봤어요') || mine !== screen) return false;
    return { how: 'pin', photo: Face.snapshot() };
  } finally { busy = false; }
}

// ---------- 첫 화면 ----------
// 카메라를 늘 켜 두고, 등록된 얼굴이 다가오면 바로 들어간다
const greeting = () => { const h = new Date().getHours(); return h < 12 ? '좋은 아침입니다' : h < 18 ? '좋은 오후입니다' : '좋은 저녁입니다'; };

// wait: 로그아웃 직후에는 얼굴이 한 번 사라진 뒤에 다시 인식한다
async function showHome(wait = false) {
  go();
  const left = wait && user ? user.id : null;   // 방금 로그아웃한 사람
  user = null;
  const mine = screen;
  // 100가지 문구를 섞어서 하나씩. 한 바퀴 돌기 전에는 안 겹친다
  const words = PHRASES.map(w => [Math.random(), w]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  app.innerHTML = `
    <div class="bar"><button class="gray test">테스트</button><button class="gray add">+ 추가</button></div>
    <div class="greet">
      <p class="hello">${greeting()}</p>
      <p class="hint"></p>
    </div>`;
  const hint = message => { $('.hint', app).textContent = message; };
  $('.add', app).onclick = addAccount;
  $('.test', app).onclick = testPanel;
  let i = 0;
  timers.push(setInterval(() => {
    const el = $('.hello', app);
    el.textContent = words[i++ % words.length];
    el.getAnimations().forEach(a => { a.cancel(); a.play(); });
  }, 10000));

  if (!db.accounts.length) { Face.stop(); return hint('위의 추가를 눌러 부모 계정부터 만들어 주세요'); }
  try { await Face.start(); }
  catch (e) {
    console.warn(e);
    if (mine !== screen) return;
    hint(cameraReason(e));
    return byPin(mine);
  }
  if (mine !== screen) return;

  let armed = !wait, who = null, hits = 0, since = 0, gone = 0;
  hint(armed ? '얼굴을 가까이 대 주세요' : '다시 들어오려면 잠깐 비켜 주세요');
  while (mine === screen) {
    await Face.sleep(150);
    if (busy || !modal.hidden || document.hidden) continue;
    const r = await Face.read().catch(() => null);
    if (mine !== screen) return;
    if (busy || !modal.hidden) continue;
    if (!r || !r.near) {
      gone ||= Date.now();
      if (Date.now() - gone > 900) {   // 잠깐 안 보인 것은 넘어간다
        armed = true;
        hint('얼굴을 가까이 대 주세요');
        if (since) { Face.hide(); who = null; since = hits = 0; }   // 열려 있던 창만 닫는다
      }
      continue;
    }
    gone = 0;
    if (!armed) {
      // 다른 사람이 바로 오면 기다리지 않는다
      if (!left || !db.accounts.some(a => a.id !== left && Face.isOwner(a, db.accounts, r.descriptor))) continue;
      armed = true;
    }
    since ||= Date.now();
    Face.open('얼굴 확인 중');
    const found = db.accounts.find(a => Face.isOwner(a, db.accounts, r.descriptor));
    hits = found && found === who ? hits + 1 : found ? 1 : 0;
    who = found;
    if (hits >= 2) {
      await Face.success(`${who.name}님, 반가워요`);
      if (mine === screen) enter(who);
      return;
    }
    if (Date.now() - since > 6000) return byPin(mine);
  }
}

// 얼굴을 못 알아보면 비밀번호로
async function byPin(mine) {
  Face.hide();
  busy = true;
  const account = await askPin(db.accounts, '비밀번호로 들어가기');
  busy = false;
  if (mine !== screen) return;
  if (account) enter(account);
  else showHome(true);
}

function enter(account) {
  go();
  user = account;
  if (account.role === 'parent') {
    const n = db.notes.filter(x => x.status === 'pending').length + db.visits.filter(v => !v.seen).length;
    showParent();
    if (n) Face.toast(`새 알림 ${n}개`, '확인해 주세요', '🔔');
  } else showMenu();
  watchPresence();
}

// ---------- 얼굴이 사라지면 로그아웃 ----------
async function watchPresence() {
  const who = user;
  try { await Face.start(); } catch (e) { console.warn(e); return; }
  if (!user) return Face.stop();
  let seen = Date.now();
  while (user === who) {
    await Face.sleep(400);
    if (busy || document.hidden || !modal.hidden) { seen = Date.now(); continue; }
    if (await Face.present().catch(() => true)) seen = Date.now();
    else if (user === who && !busy && modal.hidden && Date.now() - seen > 3000) {
      const stay = await Face.askLogout();
      if (user !== who) return;
      if (!stay) return showHome(true);
      seen = Date.now() + 10000;   // 취소 뒤 바로 다시 묻지 않는다
    }
  }
}
// ---------- 자녀 화면 ----------
const todayNote = id => db.notes.find(n => n.childId === id && n.date === today());
const dateText = () => new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
const CHECK = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M27 52 L44 68 L74 36"/></svg>';

function header(title, back = false) {
  return `<header class="top"><div><small>${dateText()}</small><h1>${esc(title)}</h1></div><div class="row">${back ? '<button class="gray back">뒤로</button>' : ''}<button class="gray out">로그아웃</button></div></header>`;
}
const timeText = () => new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const VISIT = {
  in: { tile: '출입', done: '들어왔어요', icon: '<path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M4 12h11M11 8l4 4-4 4"/>' },
  out: { tile: '외출', done: '나갔어요', icon: '<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M9 12h11M16 8l4 4-4 4"/>' },
};
const icon = paths => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;

// 자녀가 들어오면 먼저 보이는 세 칸
function showMenu() {
  const note = todayNote(user.id);
  app.innerHTML = `
    ${header(`${user.name}님`)}
    <div class="tiles">
      <button class="tile in">${icon(VISIT.in.icon)}<b>${VISIT.in.tile}</b><small>집에 왔어요</small></button>
      <button class="tile out-go">${icon(VISIT.out.icon)}<b>${VISIT.out.tile}</b><small>밖에 나가요</small></button>
      <button class="tile todo">${icon('<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M8 12l3 3 5-6"/>')}<b>오늘 할 일</b><small>${!note ? '완료하기' : note.status === 'approved' ? '승인 완료' : '승인 기다림'}</small></button>
    </div>`;
  $('.out', app).onclick = () => showHome(true);
  $('.in', app).onclick = () => visit('in');
  $('.out-go', app).onclick = () => visit('out');
  $('.todo', app).onclick = showChild;
}

// 얼굴을 한 번 더 확인하고 부모에게 시각과 사진을 남긴다
async function visit(type) {
  const who = user;
  if (busy) return;
  const proof = await verify(who, '본인 확인');
  if (!proof || user !== who) return;
  const time = timeText();
  db.visits.unshift({ id: newId(), type, childId: who.id, name: who.name, date: today(), time, photo: proof.photo, how: proof.how, seen: false });
  db.visits = db.visits.slice(0, 50);
  save();
  Face.toast(`${time}에 ${VISIT[type].done}`, '부모님께 알렸어요', '🔔');
}

function showChild() {
  const note = todayNote(user.id);
  const state = !note ? 'ready' : note.status === 'approved' ? 'approved' : 'waiting';
  app.innerHTML = `
    ${header(`${user.name}님`, true)}
    <div class="stage ${state}">
      <button class="orb" ${state === 'ready' ? '' : 'disabled'} aria-label="오늘 일 완료">
        ${state === 'ready' ? '<span>오늘 일<br>완료</span>' : CHECK}
      </button>
      <p class="headline">${state === 'ready' ? '다 했으면 눌러 주세요' : state === 'waiting' ? '부모님께 알렸어요' : '오늘도 잘했어요!'}</p>
      <p class="status">${state === 'ready' ? '얼굴을 확인하고 부모님께 알려요' : state === 'waiting' ? '승인을 기다려요' : `${esc(note.by)}님이 승인했어요`}</p>
    </div>`;
  $('.out', app).onclick = () => showHome(true);
  $('.back', app).onclick = showMenu;
  $('.orb', app).onclick = async () => {
    const who = user;
    if (busy || todayNote(who.id) || !await verify(who, '본인 확인') || user !== who) return;
    const time = timeText();
    db.notes.unshift({ id: newId(), childId: who.id, name: who.name, date: today(), time, status: 'pending' });
    db.notes = db.notes.slice(0, 100);
    save();
    showChild();
    Face.toast('알림을 보냈어요', '부모님이 승인하면 끝나요', '🔔');
  };
}

// ---------- 부모 화면 ----------
function showParent() {
  const card = n => `
    <article class="card note" data-note="${n.id}">
      <span class="avatar small">${esc(n.name.slice(0, 1))}</span>
      <div><b>${esc(n.name)}님이 오늘 일을 마쳤어요</b><small>${esc(n.date)} ${esc(n.time || '')}${n.status === 'approved' ? ` · ${esc(n.by)}님 승인` : ''}</small></div>
      ${n.status === 'pending' ? `<button data-id="${n.id}">승인</button>` : '<span class="ok">✓</span>'}
    </article>`;
  const pending = db.notes.filter(n => n.status === 'pending');
  const done = db.notes.filter(n => n.status === 'approved').slice(0, 10);
  const visits = db.visits.slice(0, 20);
  const visitCard = v => `
    <article class="card note">
      ${v.photo ? `<img class="photo" src="${v.photo}" alt="${esc(v.name)}님 사진">` : `<span class="avatar small">${esc(v.name.slice(0, 1))}</span>`}
      <div><b>${esc(v.name)}님이 ${VISIT[v.type].done}</b><small>${esc(v.date)} ${esc(v.time)}${v.how === 'pin' ? ' · 비밀번호로 확인' : ''}</small></div>
      ${v.seen ? '' : '<span class="new">새</span>'}
    </article>`;
  app.innerHTML = `
    ${header(`${user.name}님`)}
    <h2>출입 기록</h2>
    <div class="list">${visits.map(visitCard).join('') || '<p class="card empty">출입 기록이 없어요</p>'}</div>
    <h2>새 알림 ${pending.length}</h2>
    <div class="list">${pending.map(card).join('') || '<p class="card empty">새 알림이 없어요</p>'}</div>
    ${done.length ? `<h2>승인한 일</h2><div class="list">${done.map(card).join('')}</div>` : ''}
    <h2>계정</h2>
    <div class="list">${db.accounts.map(a => `
      <article class="card note">
        <span class="avatar small">${esc(a.name.slice(0, 1))}</span>
        <div><b>${esc(a.name)}</b><small>${a.role === 'parent' ? '부모' : '자녀'}</small></div>
        ${lastParent(a) ? '' : `<button class="gray del" data-del="${a.id}">삭제</button>`}
      </article>`).join('')}</div>`;
  // 이번에 본 것은 다음부터 "새" 표시를 뺀다
  db.visits.forEach(v => { v.seen = true; });
  save();
  app.querySelectorAll('[data-del]').forEach(b => { b.onclick = () => removeAccount(db.accounts.find(a => a.id === b.dataset.del)); });
  $('.out', app).onclick = () => showHome(true);
  app.querySelectorAll('[data-id]').forEach(b => {
    b.onclick = async () => {
      const who = user;
      if (busy || !await verify(who, '승인 확인') || user !== who) return;
      const n = db.notes.find(x => x.id === b.dataset.id);
      n.status = 'approved';
      n.by = who.name;
      save();
      b.closest('.note').classList.add('leave');
      await Face.sleep(350);
      if (user !== who) return;
      showParent();
      Face.toast('승인했어요', `${n.name}님에게 보여요`);
    };
  });
}

// ---------- 계정 삭제 (부모 화면에서만) ----------
// 자녀가 남아 있으면 마지막 부모는 지울 수 없다
const lastParent = a => a.role === 'parent' && parents().length === 1 && db.accounts.some(x => x.role === 'child');

async function removeAccount(account) {
  const who = user;
  const yes = await new Promise(resolve => {
    const box = openModal(`<h3>${esc(account.name)}님 계정을 지울까요?</h3><p>얼굴과 알림 기록이 지워지고 되돌릴 수 없어요</p><button class="danger ok">삭제</button><button class="plain no">취소</button>`);
    const done = v => { closeModal(); resolve(v); };
    $('.ok', box).onclick = () => done(true);
    $('.no', box).onclick = () => done(false);
  });
  if (!yes || user !== who || !await verify(who, '삭제 확인') || user !== who) return;
  db.accounts = db.accounts.filter(a => a.id !== account.id);
  db.notes = db.notes.filter(n => n.childId !== account.id);
  db.visits = db.visits.filter(v => v.childId !== account.id);
  save();
  if (account.id === who.id) showHome(true);
  else showParent();
  Face.toast(`${account.name}님 계정을 지웠어요`);
}

// ---------- 계정 추가 ----------
async function addAccount() {
  // 부모가 있으면 부모만 계정을 만들 수 있다 (자녀가 부모 계정을 새로 만들어 스스로 승인하지 못하게)
  if (parents().length) {
    busy = true;
    const parent = await askPin(parents(), '부모님 비밀번호');
    busy = false;
    if (!parent) return;
  }
  go();
  const mine = screen;
  const box = openModal(`
    <h3>계정 추가</h3>
    <input class="name" maxlength="10" placeholder="이름" autocomplete="off">
    <select class="role"><option value="parent">부모</option><option value="child" ${parents().length ? 'selected' : ''}>자녀</option></select>
    <input class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="비밀번호 (숫자 4~8자리)" autocomplete="new-password">
    <input class="pin2" type="password" inputmode="numeric" maxlength="8" placeholder="비밀번호 한 번 더" autocomplete="new-password">
    <p class="err"></p>
    <button class="ok">얼굴 등록</button>
    <button class="plain no">취소</button>`);
  $('.no', box).onclick = () => showHome(true);
  $('.ok', box).onclick = async () => {
    const name = $('.name', box).value.trim();
    const role = $('.role', box).value;
    const pin = $('.pin', box).value;
    const err = !name ? '이름을 적어 주세요'
      : db.accounts.some(a => a.name === name) ? '이미 있는 이름이에요'
      : !/^\d{4,8}$/.test(pin) ? '비밀번호는 숫자 4~8자리예요'
      : pin !== $('.pin2', box).value ? '비밀번호 두 개가 달라요' : '';
    if (err) { $('.err', box).textContent = err; return; }
    closeModal();
    const { faces, reason } = await capture(mine);
    if (mine !== screen) return;
    if (!faces) {
      showHome(true);
      const fail = openModal(`<h3>얼굴 등록을 못 했어요</h3><p>${esc(reason)}</p><button>확인</button>`);
      $('button', fail).onclick = closeModal;
      return;
    }
    const salt = newId();
    db.accounts.push({ id: newId(), name, role, salt, hash: await hash(pin, salt), faces });
    save();
    await Face.success('등록했어요');
    showHome(true);
    Face.toast(`${name}님 계정을 만들었어요`, '이제 얼굴을 대면 들어와요');
  };
}
// 얼굴 5장 분량의 숫자를 모은다. 60초 동안 한 장도 늘지 않으면 이유를 돌려준다
async function capture(mine) {
  let faces = [], last = '얼굴을 보여 주세요';
  try {
    Face.open('카메라를 켜는 중', true);
    await Face.start();
    Face.open('준비하는 중', true);
    let until = Date.now() + 60000;
    while (faces.length < 5 && Date.now() < until && mine === screen) {
      const r = await Face.read();
      if (!r) Face.open(last = '얼굴을 보여 주세요', true);
      else if (r.count > 1) Face.open(last = '한 사람만 나와 주세요', true);
      else if (!r.near) Face.open(last = '조금 더 가까이 와 주세요', true);
      else { faces.push(r.descriptor); until = Date.now() + 60000; Face.open(`고개를 살짝 움직여요 ${faces.length}/5`, true); }
      await Face.sleep(400);
    }
    return faces.length === 5 ? { faces } : { reason: `시간이 지났어요 (${faces.length}/5). 마지막 안내: ${last}` };
  } catch (e) {
    console.warn(e);
    return { reason: cameraReason(e) };
  }
}
function cameraReason(e) {
  if (!navigator.mediaDevices) return '이 브라우저에서는 카메라를 쓸 수 없어요. 사파리나 크롬에서 열어 주세요';
  if (e.name === 'NotAllowedError') return '카메라 권한이 꺼져 있어요. 브라우저 설정에서 카메라를 허용해 주세요';
  if (e.name === 'NotFoundError') return '카메라를 찾지 못했어요';
  if (e.name === 'NotReadableError') return '다른 앱이 카메라를 쓰고 있어요';
  return `오류: ${e.name || ''} ${e.message || e}`;
}

showHome();
look();
