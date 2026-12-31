// 화면과 데이터. 모든 기록은 이 기기의 localStorage 에만 있다.
'use strict';

const KEY = 'kidsDashboard';
const app = document.getElementById('app');
const modal = document.getElementById('modal');

let db = JSON.parse(localStorage.getItem(KEY) || 'null') || { accounts: [], todos: {}, notes: [] };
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
    if (ok) { await Face.success('확인했어요'); return mine === screen; }
    Face.hide();
    return !!(await askPin([account], '얼굴을 못 알아봤어요')) && mine === screen;
  } finally { busy = false; }
}

// ---------- 계정 화면 ----------
function showAccounts() {
  go();
  user = null;
  Face.stop();
  app.innerHTML = `
    <h1>누구세요?</h1>
    <div class="accounts">
      ${db.accounts.map(a => {
        const n = a.role === 'parent' ? db.notes.filter(x => x.status === 'pending').length : 0;
        return `<button class="account ${a.role}" data-id="${a.id}">
          ${n ? `<span class="badge">${n}</span>` : ''}
          <span class="avatar">${esc(a.name.slice(0, 1))}</span>${esc(a.name)}<small>${a.role === 'parent' ? '부모' : '자녀'}</small></button>`;
      }).join('')}
      <button class="account add"><span class="avatar">+</span>계정 추가<small>&nbsp;</small></button>
    </div>`;
  app.querySelectorAll('.account[data-id]').forEach(b => { b.onclick = () => greet(db.accounts.find(a => a.id === b.dataset.id)); });
  $('.add', app).onclick = addAccount;
}

// 인사말을 띄워 두고, 얼굴이 다가오면 아일랜드가 열려 바로 인식한다
async function greet(account) {
  go();
  const mine = screen;
  const h = new Date().getHours();
  const words = ['안녕하세요', '환영합니다', h < 12 ? '좋은 아침이에요' : h < 18 ? '좋은 오후에요' : '좋은 저녁이에요'];
  app.innerHTML = `
    <div class="greet">
      <p class="hello">${words[0]}</p>
      <p>${esc(account.name)}님</p>
      <p class="hint">카메라 가까이 와 주세요</p>
      <div class="row"><button class="gray back">뒤로</button><button class="plain pin">비밀번호로 들어가기</button></div>
    </div>`;
  let i = 0;
  timers.push(setInterval(() => {
    const el = $('.hello', app);
    el.textContent = words[++i % words.length];
    el.getAnimations().forEach(a => { a.cancel(); a.play(); });
  }, 2500));

  const byPin = async () => {
    busy = true;
    Face.hide();
    const ok = await askPin([account], `${account.name}님 비밀번호`);
    busy = false;
    if (ok) enter(account);
    else showAccounts();
  };
  let usingPin = false;
  $('.back', app).onclick = showAccounts;
  $('.pin', app).onclick = () => { usingPin = true; byPin(); };

  try { await Face.start(); }
  catch (e) {
    console.warn(e);
    if (mine === screen && !usingPin) { $('.hint', app).textContent = '카메라를 켤 수 없어요'; byPin(); }
    return;
  }
  if (mine !== screen) { if (!user) Face.stop(); return; }

  let hits = 0, since = 0, lost = 0;
  while (mine === screen && !usingPin) {
    const r = await Face.read().catch(() => null);
    if (mine !== screen || usingPin) return;
    if (r && r.near) {
      since ||= Date.now();
      lost = 0;
      Face.open('얼굴 확인 중');
      hits = Face.isOwner(account, db.accounts, r.descriptor) ? hits + 1 : 0;
      if (hits >= 2) {
        await Face.success(`${account.name}님, 반가워요`);
        if (mine === screen && !usingPin) enter(account);
        return;
      }
      if (Date.now() - since > 6000) return byPin();
    } else if (since && ++lost > 6) {
      since = hits = lost = 0;
      Face.hide();
    }
    await Face.sleep(150);
  }
}

function enter(account) {
  go();
  user = account;
  if (account.role === 'parent') showParent();
  else showChild();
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
      const stay = await askLogout();
      if (user !== who) return;
      if (!stay) return showAccounts();
      seen = Date.now() + 10000;   // 취소 뒤 바로 다시 묻지 않는다
    }
  }
}
// 5초 안에 취소를 누르면 true
function askLogout() {
  return new Promise(resolve => {
    const box = openModal(`<h3>로그아웃 할까요?</h3><p class="count">5</p><p>얼굴이 안 보여요</p><button class="no">취소</button>`);
    const end = Date.now() + 5000;
    const done = stay => { clearInterval(t); closeModal(); resolve(stay); };
    const t = setInterval(() => {
      const left = Math.ceil((end - Date.now()) / 1000);
      if (!box.isConnected) return done(true);
      if (left <= 0) return done(false);
      $('.count', box).textContent = left;
    }, 200);
    $('.no', box).onclick = () => done(true);
  });
}

// ---------- 자녀 화면 ----------
function todayList(id) {
  if (!db.todos[id] || db.todos[id].date !== today()) db.todos[id] = { date: today(), items: [] };
  return db.todos[id];
}
const todayNote = id => db.notes.find(n => n.childId === id && n.date === today());

function showChild() {
  const list = todayList(user.id);
  const note = todayNote(user.id);
  const allDone = list.items.length > 0 && list.items.every(t => t.done);
  const sent = !!note && JSON.stringify(note.items) === JSON.stringify(list.items.map(t => t.text));
  app.innerHTML = `
    <div class="top"><h1>${esc(user.name)}님의 오늘</h1><button class="gray out">로그아웃</button></div>
    <form class="row addrow"><input maxlength="60" placeholder="오늘 할 일 적기" autocomplete="off"><button>추가</button></form>
    <h2>할 일</h2>
    <div class="card">
      ${list.items.map(t => `<div class="todo ${t.done ? 'done' : ''}" data-id="${t.id}"><input type="checkbox" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span><button type="button" aria-label="지우기">✕</button></div>`).join('') || '<p class="empty">아직 적은 일이 없어요</p>'}
    </div>
    <button class="big done-btn" ${allDone && !sent ? '' : 'disabled'}>오늘 일 완료</button>
    <p class="status">${sent ? (note.status === 'approved' ? `✅ ${esc(note.by)}님이 승인했어요` : '부모님께 알렸어요. 승인을 기다려요') : allDone ? '' : '모두 체크하면 누를 수 있어요'}</p>`;

  // 목록이 바뀌면 아직 승인 안 된 알림은 거두고 다시 보내게 한다
  const changed = () => { db.notes = db.notes.filter(n => !(n.childId === user.id && n.date === today() && n.status === 'pending')); save(); showChild(); };
  $('.out', app).onclick = showAccounts;
  $('form', app).onsubmit = e => {
    e.preventDefault();
    const text = $('input', e.target).value.trim();
    if (!text) return;
    list.items.push({ id: newId(), text, done: false });
    changed();
    $('form input', app).focus();
  };
  app.querySelectorAll('.todo').forEach(row => {
    const item = list.items.find(t => t.id === row.dataset.id);
    $('input', row).onchange = e => { item.done = e.target.checked; changed(); };
    $('button', row).onclick = () => { list.items = list.items.filter(t => t !== item); changed(); };
  });
  $('.done-btn', app).onclick = async () => {
    const who = user;
    if (!await verify(who, '본인 확인') || user !== who) return;
    db.notes.unshift({ id: newId(), childId: who.id, name: who.name, date: today(), items: list.items.map(t => t.text), status: 'pending' });
    db.notes = db.notes.slice(0, 100);
    save();
    showChild();
    Face.toast('🔔 부모님께 알림을 보냈어요');
  };
}

// ---------- 부모 화면 ----------
function showParent() {
  const card = n => `
    <div class="card note">
      <b>${esc(n.name)}님이 할 일을 마쳤어요</b> <small>${esc(n.date)}</small>
      <ul>${n.items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
      ${n.status === 'pending' ? `<button data-id="${n.id}">승인</button>` : `<span class="ok">✅ ${esc(n.by)}님 승인</span>`}
    </div>`;
  const pending = db.notes.filter(n => n.status === 'pending');
  const done = db.notes.filter(n => n.status === 'approved').slice(0, 10);
  app.innerHTML = `
    <div class="top"><h1>${esc(user.name)}님</h1><button class="gray out">로그아웃</button></div>
    <h2>새 알림 ${pending.length}</h2>
    ${pending.map(card).join('') || '<p class="card empty">새 알림이 없어요</p>'}
    ${done.length ? `<h2>승인한 일</h2>${done.map(card).join('')}` : ''}`;
  $('.out', app).onclick = showAccounts;
  app.querySelectorAll('[data-id]').forEach(b => {
    b.onclick = async () => {
      const who = user;
      if (!await verify(who, '승인 확인') || user !== who) return;
      const n = db.notes.find(x => x.id === b.dataset.id);
      n.status = 'approved';
      n.by = who.name;
      save();
      showParent();
      Face.toast('승인했어요');
    };
  });
  if (pending.length) Face.toast(`🔔 새 알림 ${pending.length}개`);
}

// ---------- 계정 추가 ----------
async function addAccount() {
  // 부모가 있으면 부모만 계정을 만들 수 있다 (자녀가 부모 계정을 새로 만들어 스스로 승인하지 못하게)
  if (parents().length && !await askPin(parents(), '부모님 비밀번호')) return;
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
  $('.no', box).onclick = showAccounts;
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
      showAccounts();
      const fail = openModal(`<h3>얼굴 등록을 못 했어요</h3><p>${esc(reason)}</p><button>확인</button>`);
      $('button', fail).onclick = closeModal;
      return;
    }
    const salt = newId();
    db.accounts.push({ id: newId(), name, role, salt, hash: await hash(pin, salt), faces });
    save();
    await Face.success('등록했어요');
    showAccounts();
  };
}
// 얼굴 5장 분량의 숫자를 모은다. 60초 동안 한 장도 늘지 않으면 이유를 돌려준다
async function capture(mine) {
  let faces = [], last = '얼굴을 보여 주세요';
  try {
    Face.open('카메라를 켜는 중');
    await Face.start();
    Face.open('준비하는 중');
    let until = Date.now() + 60000;
    while (faces.length < 5 && Date.now() < until && mine === screen) {
      const r = await Face.read();
      if (!r) Face.open(last = '얼굴을 보여 주세요');
      else if (r.count > 1) Face.open(last = '한 사람만 나와 주세요');
      else if (!r.near) Face.open(last = '조금 더 가까이 와 주세요');
      else { faces.push(r.descriptor); until = Date.now() + 60000; Face.open(`고개를 살짝 움직여요 ${faces.length}/5`); }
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

showAccounts();
