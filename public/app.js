import { toMinor, isPlainNumber } from './calc.js';

// ------------------------------------------------------------------ state
const S = {
  token: sessionStorage.getItem('sc_token'),
  lastLogon: JSON.parse(sessionStorage.getItem('sc_logon') || 'null'),
  me: sessionStorage.getItem('sc_me'),
  name: sessionStorage.getItem('sc_name') || localStorage.getItem('sc_last_name') || '',
  data: null,
  profiles: null,
  chart: { range: 'all', zoom: null },
  view: { name: 'home' },
  flash: null,          // message shown on the log on page
  lastActivity: Date.now(),
  hiddenAt: 0,
};
const IDLE_WARN = 9 * 60e3;
const IDLE_LOGOFF = 10 * 60e3;
const HIDDEN_LOGOFF = 5 * 60e3;

const $app = document.getElementById('app');
const $overlay = document.getElementById('overlay-root');

// ------------------------------------------------------------------ helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sym = () => S.data?.currency?.symbol ?? 'S';
const curName = () => S.data?.currency?.name ?? 'Slate Coasters';

// plain text money; escape when inserting
function money(minor, { sign = false } = {}) {
  const body = sym() + nf.format(Math.abs(minor) / 100);
  if (minor < 0) return '−' + body;
  return sign && minor > 0 ? '+' + body : body;
}
const m = (minor, opts) => esc(money(minor, opts));

const people = () => S.data?.config?.people ?? [];
const person = (id) => people().find((p) => p.id === id);
const nameOf = (id) => person(id)?.name ?? 'Someone';
const hostId = () => S.data?.config?.host;
const iAmOwner = () => Boolean(S.data?.owner); // only the owner (Wells) can change settings

const initialsOf = (n) => (n || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
// small round picture (or initials) for a person
function avatarHtml(id, cls = '') {
  const pr = S.profiles?.[id];
  if (pr) return `<img class="av ${cls}" src="${esc(pr.avatar)}" alt="" />`;
  return `<span class="av initials ${cls}">${esc(initialsOf(nameOf(id)))}</span>`;
}

const toApiExpr = (e) => String(e).replace(/−/g, '-').replace(/×/g, '*').replace(/÷/g, '/');
const prettyExpr = (e) => String(e || '').replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−')
  .replace(/\s*([+−×÷^])\s*/g, ' $1 ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();

const fmtTime = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtDateLong = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtDateTime = (t) => `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} at ${fmtTime(t)}`;
function dayLabel(t) {
  const d = new Date(t), today = new Date(), y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return fmtDateLong(t);
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const svg = (d, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'),
  statement: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  manage: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 18),
  minus: svg('<path d="M5 12h14"/>', 18),
  power: svg('<path d="M12 3v8"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>', 18),
  in: svg('<path d="M17 7 7 17M7 9v8h8"/>', 18),
  out: svg('<path d="M7 17 17 7M9 7h8v8"/>', 18),
};
const TICK = `<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// ------------------------------------------------------------------ api
async function api(method, body, path = '/api/ledger') {
  const r = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${S.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const fresh = r.headers.get('X-Session-Token');
  if (fresh) { S.token = fresh; sessionStorage.setItem('sc_token', fresh); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { logOff('Your session has ended. Please log on again.'); throw new Error('Session ended'); }
  if (!r.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}
const act = (body) => api('POST', body).then(setData);

function setMe(id) {
  S.me = id || null;
  if (id) sessionStorage.setItem('sc_me', id); else sessionStorage.removeItem('sc_me');
}

function setData(data) {
  S.data = data;
  if (data.configured) {
    if (!data.me) { logOff("You're no longer part of this pot. Log on again to rejoin."); throw new Error('Not a member'); }
    setMe(data.me);
  }
  return data;
}

async function loadProfiles() {
  try { S.profiles = (await api('GET', null, '/api/profile')).profiles || {}; S.profilesAt = Date.now(); } catch { S.profiles ||= {}; }
}

async function refresh({ rerender = true } = {}) {
  if (!S.token) return;
  try {
    const key = (d) => d && JSON.stringify([d.balance, d.tx[0]?.id, d.config]);
    const before = key(S.data);
    const who = (d) => (d?.config?.people || []).map((p) => p.id).join();
    const peopleBefore = who(S.data);
    const picsBefore = JSON.stringify(Object.keys(S.profiles || {}).map((k) => [k, S.profiles[k].at]));
    setData(await api('GET'));
    if (!S.profiles || peopleBefore !== who(S.data) ) await loadProfiles();
    if (rerender && (before !== key(S.data) || picsBefore !== JSON.stringify(Object.keys(S.profiles || {}).map((k) => [k, S.profiles[k].at])))) render();
  } catch (e) { console.warn(e.message); }
}

function logOff(message) {
  S.token = null; S.data = null; S.lastLogon = null; S.profiles = null;
  ['sc_token', 'sc_logon', 'sc_me', 'sc_name'].forEach((k) => sessionStorage.removeItem(k));
  S.me = null;
  S.flash = message || null;
  S.view = { name: 'home' };
  S.chart = { range: 'all', zoom: null };
  $overlay.innerHTML = '';
  render();
}

// ------------------------------------------------------------------ navigation
function go(view) {
  S.view = view;
  history.pushState({ n: Date.now() }, '');
  render();
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => {
  if (S.view.name !== 'home') { S.view = { name: 'home' }; render(); }
});

// ------------------------------------------------------------------ layout
function sidebar(tab) {
  const pays = S.data.tx.filter((t) => t.kind === 'in' || t.kind === 'out');
  const byMe = pays.filter((t) => t.by === S.me).length;
  const share = pays.length ? Math.round((byMe / pays.length) * 100) : 0;
  const pr = S.profiles?.[S.me];
  const item = (name, label, icon) => `<button data-nav="${name}" ${tab === name ? 'aria-current="page"' : ''}>${icon}<span>${label}</span></button>`;
  return `
    <aside class="side">
      <div class="side-top ${pr ? 'tinted' : ''} ${pr?.text === 'light' ? 'light' : ''}" style="${pr ? `--pc:${pr.color}` : ''}">
        <div class="brand"><img src="/coin.png" alt="" /><span>Slate Coasters</span></div>
        <div class="profile">
          <div class="ring" style="--p:${share}" title="${esc(nameOf(S.me))} made ${share}% of payments">
            ${pr ? `<img class="avatar" src="${esc(pr.avatar)}" alt="" />` : `<span class="avatar">${esc(initialsOf(nameOf(S.me)))}</span>`}
          </div>
          <p class="welcome">${greeting()},</p>
          <p class="pname">${esc(nameOf(S.me))}</p>
          <span class="pill ${(S.me === hostId()) ? '' : 'player'}">${(S.me === hostId()) ? 'Host' : 'Player'}</span>
          <p class="ring-note">${pays.length ? `You made ${share}% of payments` : 'No payments yet'}</p>
          <div class="quick">
            <button data-quick="in" aria-label="Pay in" title="Pay in">${ICON.plus}</button>
            <button data-quick="out" aria-label="Take out" title="Take out">${ICON.minus}</button>
            <button id="logoff" aria-label="Log off" title="Log off">${ICON.power}</button>
          </div>
        </div>
      </div>
      <nav class="menu" aria-label="Menu">
        ${item('home', 'Home', ICON.home)}
        ${item('statement', 'Statement', ICON.statement)}
        ${item('manage', 'Manage', ICON.manage)}
      </nav>
      <p class="side-foot">${S.lastLogon ? `You last logged on ${esc(fmtDateTime(S.lastLogon))}` : 'This is your first log on'}</p>
    </aside>`;
}

function shell(content, { tab = 'home', mode } = {}) {
  const signedIn = S.token && S.data?.configured && person(S.me);
  let inner;
  if (mode === 'logon') inner = `<div class="window logon-win">${content}</div>`;
  else if (!signedIn) inner = `<div class="window bare"><section class="content"><div class="brand bare-brand"><img src="/coin.png" alt="" /><span>Slate Coasters</span></div>${content}</section></div>`;
  else inner = `<div class="window">${sidebar(tab)}<section class="content">${content}</section></div>`;
  $app.innerHTML = `<div class="stage">${inner}<p class="stage-foot">A private ledger for game money between friends. Never share your password.</p></div>`;
  $app.querySelector('#logoff')?.addEventListener('click', () => logOff('You have logged off.'));
  $app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => go({ name: b.dataset.nav })));
  $app.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => go({ name: 'move', type: b.dataset.quick, step: 'form', expr: '', note: '' })));
}

const errorSummary = (msg) => msg ? `<div class="error-summary" role="alert" tabindex="-1"><h2>There is a problem</h2><p>${esc(msg)}</p></div>` : '';
const on = (sel, ev, fn) => $app.querySelector(sel)?.addEventListener(ev, fn);

// ------------------------------------------------------------------ render
function render() {
  if (!S.token) return viewLogon();
  if (!S.data) { shell('<p class="loading">Loading your account…</p>'); refresh(); return; }
  if (!S.data.configured) return viewSetup();
  if (!S.profiles) { shell('<p class="loading">Loading your account…</p>'); loadProfiles().then(render); return; }
  const v = S.view;
  if (v.name === 'avatar') return viewAvatar();
  // ask for a picture once, when someone first joins; after that it's under Manage
  if (v.joined && !S.profiles[S.me] && !localStorage.getItem('sc_skip_pic_' + S.me)) { S.view = { name: 'avatar', first: true }; return viewAvatar(); }
  if (v.name === 'move') return viewMove();
  if (v.name === 'detail') return viewDetail();
  if (v.name === 'manage') return viewManage();
  if (v.name === 'statement') return viewStatement();
  if (v.name === 'people') return viewPeople();
  if (v.name === 'reset') return viewReset();
  return viewHome();
}

// ---- log on: name, then password
function viewLogon() {
  const step = S.logonStep || (S.name ? 'password' : 'name');
  if (step === 'join') return viewJoinCheck();
  const right = step === 'name' ? `
      <h2>Log on</h2>
      <p class="lead">Start with your name. If you're new, you'll join the pot.</p>
      ${S.flash ? `<div class="notice">${esc(S.flash)}</div>` : ''}
      <div id="err"></div>
      <form id="login" autocomplete="off" novalidate>
        <div class="form-group" id="f-group">
          <label class="label" for="f">Your name</label>
          <input class="input" id="f" maxlength="24" autocomplete="username" autocapitalize="words" spellcheck="false" value="${esc(S.name)}" />
        </div>
        <div class="btn-row"><button class="btn btn-primary" id="go" type="submit" style="min-width:160px">Continue</button></div>
      </form>` : `
      <h2>Hello, ${esc(S.name)}</h2>
      <p class="lead">Enter the password to see the pot. <button class="link" id="notme" type="button">Not ${esc(S.name)}?</button></p>
      ${S.flash ? `<div class="notice">${esc(S.flash)}</div>` : ''}
      <div id="err"></div>
      <form id="login" autocomplete="off" novalidate>
        <input type="text" autocomplete="username" value="${esc(S.name)}" hidden readonly />
        <div class="form-group" id="f-group">
          <label class="label" for="f">Password</label>
          <input class="input" id="f" type="password" autocomplete="current-password" spellcheck="false" />
        </div>
        <div class="btn-row"><button class="btn btn-primary" id="go" type="submit" style="min-width:160px">Log on</button></div>
      </form>`;
  shell(`
    <div class="logon-art">
      <img src="/coin.png" alt="" />
      <h1>Slate Coasters</h1>
      <p>The shared pot for you and your friends.</p>
    </div>
    <div class="logon-form">
      ${right}
      <ul class="tips">
        <li>You'll be logged off after 10 minutes without activity.</li>
        <li>Closing this tab or app logs you off.</li>
        <li>Repeated wrong passwords lock logging on for 15 minutes.</li>
      </ul>
    </div>`, { mode: 'logon' });

  const f = $app.querySelector('#f');
  setTimeout(() => f.focus(), 30);
  on('#notme', 'click', () => { S.name = ''; S.logonStep = 'name'; localStorage.removeItem('sc_last_name'); S.flash = null; render(); });
  on('#login', 'submit', async (e) => {
    e.preventDefault();
    const btn = $app.querySelector('#go');
    const label = btn.textContent;
    const showErr = (msg) => {
      $app.querySelector('#err').innerHTML = errorSummary(msg);
      $app.querySelector('#f-group').classList.add('has-error');
      btn.disabled = false; btn.textContent = label;
      if (step === 'password') f.value = '';
      f.focus();
    };
    if (step === 'name') {
      const name = f.value.replace(/\s+/g, ' ').trim();
      if (!name) return showErr('Enter your name.');
      S.name = name; S.logonStep = 'password'; S.flash = null;
      return render();
    }
    if (!f.value) return showErr('Enter the password.');
    btn.disabled = true; btn.textContent = 'Logging on…';
    try {
      const err = await logOn(S.name, f.value, false);
      if (err) showErr(err);
    } catch {
      showErr('We could not reach the server. Check your connection and try again.');
    }
  });
}

// Returns an error message, or null once logged on (or moved to the "is this you?" step).
async function logOn(name, password, join) {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password, join }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return data.error || 'We could not log you on. Please try again.';
      if (data.needsJoin) {
        S.pending = { name: data.name, people: data.people, password }; // kept in memory only, for the next click
        S.logonStep = 'join';
        render();
        return null;
      }
      S.pending = null;
      S.token = data.token; S.lastLogon = data.lastLogon; S.flash = null; S.logonStep = null;
      S.failedSince = data.failedSince || 0;
      S.name = data.name; setMe(data.me);
      sessionStorage.setItem('sc_token', data.token);
      sessionStorage.setItem('sc_logon', JSON.stringify(data.lastLogon));
      sessionStorage.setItem('sc_name', data.name);
      localStorage.setItem('sc_last_name', data.name);
      S.lastActivity = Date.now();
      S.view = { name: 'home', joined: data.joined };
      render();
      return null;
}

// A name we haven't seen before: make sure it isn't someone already in the pot with a different spelling.
function viewJoinCheck() {
  const p = S.pending;
  if (!p) { S.logonStep = 'name'; return render(); }
  shell(`
    <div class="logon-art">
      <img src="/coin.png" alt="" />
      <h1>Slate Coasters</h1>
      <p>The shared pot for you and your friends.</p>
    </div>
    <div class="logon-form">
      <h2>Are you already in the pot?</h2>
      <p class="lead">Nobody called <strong>${esc(p.name)}</strong> has logged on before. If you're one of these people, choose your name so your payments stay together.</p>
      <div id="err"></div>
      <div class="who-pick">
        ${p.people.map((n) => `<button class="btn btn-secondary" data-who="${esc(n)}">I'm ${esc(n)}</button>`).join('')}
      </div>
      <div class="btn-row" style="margin-top:18px">
        <button class="btn btn-primary" id="new">I'm new, join as ${esc(p.name)}</button>
        <button class="btn-link" id="back">Back</button>
      </div>
    </div>`, { mode: 'logon' });
  const busy = (b) => $app.querySelectorAll('button').forEach((x) => (x.disabled = b));
  const run = async (name, join) => {
    busy(true);
    try {
      const err = await logOn(name, p.password, join);
      if (err) { busy(false); $app.querySelector('#err').innerHTML = errorSummary(err); }
    } catch { busy(false); $app.querySelector('#err').innerHTML = errorSummary('We could not reach the server. Check your connection and try again.'); }
  };
  $app.querySelectorAll('[data-who]').forEach((b) => b.addEventListener('click', () => { S.name = b.dataset.who; run(b.dataset.who, false); }));
  on('#new', 'click', () => run(p.name, true));
  on('#back', 'click', () => { S.pending = null; S.logonStep = 'name'; render(); });
}

// ---- first-time setup: whoever logs on first opens the pot and becomes host
function viewSetup() {
  const d = S.setupDraft || (S.setupDraft = { start: '', error: null });
  shell(`
    <h1 class="page-h">Open the shared pot</h1>
    <p class="lead">Hi ${esc(S.name)}, you're the first one here, so you'll be the host. Set the opening balance, or start from zero if you're not sure yet. Everyone else joins by logging on with their own name.</p>
    ${errorSummary(d.error)}
    <div class="panel panel-pad">
      <div class="form-group ${d.error ? 'has-error' : ''}">
        <label class="label" for="start">Opening balance</label>
        <span class="hint">You can enter a calculation, for example 20 × 500 + 2500.</span>
        <div class="prefix-wrap"><span class="prefix">${esc(sym())}</span><input class="input amount-input num" id="start" inputmode="decimal" value="${esc(d.start)}" /></div>
        <div class="calc-out" id="start-out"></div>
      </div>
    </div>
    <div class="btn-row"><button class="btn btn-primary" id="create">Open the pot</button><button class="btn btn-secondary" id="unsure">Not sure yet</button></div>`);
  const start = $app.querySelector('#start');
  const out = $app.querySelector('#start-out');
  const update = () => {
    d.start = start.value;
    try { out.innerHTML = start.value.trim() && !isPlainNumber(start.value) ? `Comes to <b class="num">${m(toMinor(start.value))}</b>` : ''; }
    catch { out.innerHTML = ''; }
  };
  start.addEventListener('input', update); update();
  setTimeout(() => start.focus(), 30);
  const submit = async (zero) => {
    d.error = null;
    if (zero === true) d.start = '0';
    if (!d.start.trim()) d.error = 'Enter an opening balance.';
    else { try { if (toMinor(d.start) < 0) d.error = "The opening balance can't be negative."; } catch (err) { d.error = `Check the opening balance: ${err.message.toLowerCase()}.`; } }
    if (d.error) return render();
    const btn = $app.querySelector(zero === true ? '#unsure' : '#create');
    btn.disabled = true; btn.textContent = 'Opening…';
    try {
      setData(await api('POST', { action: 'setup', start: toApiExpr(d.start) }));
      S.setupDraft = null; S.profiles = null; S.view = { name: 'home', joined: true };
      render();
    } catch (err) { d.error = err.message; render(); }
  };
  on('#create', 'click', () => submit(false));
  on('#unsure', 'click', () => submit(true));
  start.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

// ---- profile picture → Spotify-style colour
function readAsDataURL(file) {
  return new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(file); });
}

function pickColour(ctx, size) {
  const px = ctx.getImageData(0, 0, size, size).data;
  let r = 0, g = 0, b = 0, w = 0, ar = 0, ag = 0, ab = 0;
  for (let i = 0; i < px.length; i += 4) {
    const R = px[i], G = px[i + 1], B = px[i + 2];
    ar += R; ag += G; ab += B;
    const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 510;
    const sat = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
    const weight = sat * sat * Math.max(0, 1 - Math.abs(l - 0.5) * 1.6) + 0.004; // vivid mid-tones count most
    r += R * weight; g += G * weight; b += B * weight; w += weight;
  }
  const n = px.length / 4;
  // blend vivid colour with the overall average so it feels like the picture, not a single pixel
  const mix = (a, avg) => Math.round((a / w) * 0.75 + (avg / n) * 0.25);
  const rgb = [mix(r, ar), mix(g, ag), mix(b, ab)];
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const vsWhite = 1.05 / (L + 0.05), vsInk = (L + 0.05) / 0.035;
  return { color: '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join(''), text: vsWhite >= vsInk ? 'light' : 'dark' };
}

async function processImage(file) {
  const src = await readAsDataURL(file);
  const img = new Image();
  img.src = src;
  await img.decode();
  const size = 200, c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
  const avatar = c.toDataURL('image/jpeg', 0.84);
  const small = document.createElement('canvas');
  small.width = small.height = 32;
  const sg = small.getContext('2d', { willReadFrequently: true });
  sg.drawImage(c, 0, 0, 32, 32);
  return { avatar, ...pickColour(sg, 32) };
}

function viewAvatar() {
  const v = S.view;
  v.pick ||= S.profiles[S.me] ? { ...S.profiles[S.me] } : null;
  const pr = v.pick;
  shell(`
    ${v.first ? '' : '<button class="back" id="back">Back to manage</button>'}
    <h1 class="page-h">${v.first ? `Welcome${S.view.joined ? ' to the pot' : ''}, ${esc(nameOf(S.me))}` : 'Profile picture'}</h1>
    <p class="lead">${v.first ? 'Add a profile picture. ' : ''}It sits next to your payments, and its colours tint your side of the app.</p>
    ${errorSummary(v.error)}
    <div class="panel avatar-pick">
      <div class="pick-preview ${pr ? 'tinted' : ''} ${pr?.text === 'light' ? 'light' : ''}" style="${pr ? `--pc:${pr.color}` : ''}">
        ${pr ? `<img class="pv" src="${esc(pr.avatar)}" alt="Your picture" />` : `<span class="pv initials">${esc(initialsOf(nameOf(S.me)))}</span>`}
        <p class="pv-name">${esc(nameOf(S.me))}</p>
        <p class="pv-note">${pr ? `Colour picked from your picture` : 'No picture yet'}</p>
      </div>
      <div class="pick-actions">
        <label class="btn btn-secondary file-btn">${pr ? 'Choose a different picture' : 'Choose a picture'}<input type="file" id="file" accept="image/*" /></label>
        <p class="hint">A square crop from the middle is used. JPEG or PNG works best.</p>
      </div>
    </div>
    <div class="btn-row">
      <button class="btn btn-primary" id="save" ${pr && pr !== S.profiles[S.me] && v.changed ? '' : 'disabled'}>Save picture</button>
      ${v.first ? '<button class="btn-link" id="skip">Skip for now</button>' : (S.profiles[S.me] ? '<button class="btn-link" id="remove">Remove picture</button>' : '')}
    </div>`, { tab: 'manage' });

  on('#file', 'change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try { v.pick = await processImage(file); v.changed = true; v.error = null; }
    catch { v.error = "That file couldn't be read as a picture. Try a JPEG or PNG."; }
    render();
  });
  const done = () => { S.view = v.first ? { name: 'home' } : { name: 'manage', msg: 'Profile picture saved.' }; render(); };
  on('#save', 'click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Saving…';
    try { S.profiles = (await api('POST', v.pick, '/api/profile')).profiles; done(); }
    catch (err) { v.error = err.message; render(); }
  });
  on('#skip', 'click', () => { localStorage.setItem('sc_skip_pic_' + S.me, '1'); S.view = { name: 'home' }; render(); });
  on('#remove', 'click', async () => {
    try { S.profiles = (await api('POST', { remove: true }, '/api/profile')).profiles; S.view = { name: 'manage', msg: 'Profile picture removed.' }; render(); }
    catch (err) { v.error = err.message; render(); }
  });
  on('#back', 'click', () => go({ name: 'manage' }));
}

// ---- account home
function txTitle(t) {
  if (t.note) return t.note;
  return { in: 'Paid in', out: 'Taken out', host: 'Host changed', start: 'Opening balance', join: 'Joined' }[t.kind];
}
function txLine(t) {
  const who = esc(nameOf(t.by));
  const verb = { in: `Paid in by ${who}`, out: `Taken out by ${who}`, host: `Changed by ${who}`, start: `Opened by ${who}`, join: 'New member' }[t.kind];
  return `${verb} at ${fmtTime(t.at)}`;
}

const compact = (minor) => {
  const v = minor / 100, a = Math.abs(v);
  const n = a >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : a >= 1e4 ? (v / 1e3).toFixed(1) + 'k' : a >= 1e3 ? (v / 1e3).toFixed(2) + 'k' : v.toFixed(0);
  return sym() + n.replace(/\.0+([kM])$/, '$1');
};

// ---- interactive balance chart: range buttons, hover readout, drag to zoom
const RANGES = [['all', 'All time'], ['year', 'This year'], ['month', 'This month'], ['week', 'This week']];
const CW = 640, CH = 230, CL = 58, CR = 16, CT = 22, CB = 30;

function chartSeries() {
  return S.data.tx.filter((t) => t.kind === 'in' || t.kind === 'out' || t.kind === 'start')
    .map((t) => ({ t: t.at, v: t.balanceAfter, tx: t })).reverse(); // oldest first
}

function rangeStart(range, first) {
  const n = new Date();
  if (range === 'year') return new Date(n.getFullYear(), 0, 1).getTime();
  if (range === 'month') return new Date(n.getFullYear(), n.getMonth(), 1).getTime();
  if (range === 'week') { const d = new Date(n.getFullYear(), n.getMonth(), n.getDate()); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
  return first;
}

function chartDomain(pts) {
  if (S.chart.zoom) return S.chart.zoom;
  const now = Date.now();
  let t0 = rangeStart(S.chart.range, pts[0].t);
  if (S.chart.range === 'all') t0 = Math.min(pts[0].t - (now - pts[0].t) * 0.04, now - 5 * 60e3); // a little room before the first payment
  if (now - t0 < 5 * 60e3) t0 = now - 5 * 60e3;
  return [t0, now];
}

const balanceAt = (pts, t) => { let v = null; for (const p of pts) { if (p.t <= t) v = p.v; else break; } return v; };

function fmtTick(t, span) {
  const d = new Date(t);
  if (span < 2 * 86400e3) return fmtTime(t);
  if (span < 300 * 86400e3) return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
}
const fmtWhen = (t) => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${fmtTime(t)}`;

function chartPanel() {
  return `
    <div class="panel panel-pad">
      <div class="panel-head chart-head">
        <h2 class="sec-h">Balance history</h2>
        <div class="seg" role="group" aria-label="Time range">
          ${RANGES.map(([k, l]) => `<button data-range="${k}" aria-pressed="${!S.chart.zoom && S.chart.range === k}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="chart-wrap" id="chart"></div>
      <div class="chart-foot"><span id="chart-span"></span><button class="link" id="unzoom" hidden>Reset zoom</button><span class="chart-help">Drag across the chart to zoom in</span></div>
    </div>`;
}

function mountChart() {
  const wrap = document.getElementById('chart');
  if (!wrap) return;
  const pts = chartSeries();
  $app.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    S.chart = { range: b.dataset.range, zoom: null };
    $app.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    draw();
  }));
  on('#unzoom', 'click', () => { S.chart.zoom = null; $app.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.range === S.chart.range)); draw(); });

  function draw() {
    if (!pts.length) { wrap.innerHTML = '<p class="chart-empty">Your balance history appears here after the first payment.</p>'; return; }
    const [t0, t1] = chartDomain(pts);
    const inView = pts.filter((p) => p.t > t0 && p.t <= t1);
    const startV = balanceAt(pts, t0);
    const vals = [...inView.map((p) => p.v), ...(startV !== null ? [startV] : [])];
    if (!vals.length) {
      wrap.innerHTML = '<p class="chart-empty">The pot didn\'t have a balance yet in this period.</p>';
      document.getElementById('chart-span').textContent = `${fmtWhen(t0)} to ${S.chart.zoom ? fmtWhen(t1) : 'now'}`;
      document.getElementById('unzoom').hidden = !S.chart.zoom;
      return;
    }
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo === hi) { lo -= Math.max(100, Math.abs(lo) * 0.05); hi += Math.max(100, Math.abs(hi) * 0.05); }
    const pad = (hi - lo) * 0.14; lo -= pad; hi += pad;
    const x = (t) => CL + ((t - t0) / (t1 - t0)) * (CW - CL - CR);
    const y = (v) => CT + (1 - (v - lo) / (hi - lo)) * (CH - CT - CB);

    // stepped line: a balance holds until the next payment changes it
    let cur = startV, d = '', firstX;
    if (cur !== null) { firstX = x(t0); d = `M${firstX},${y(cur)}`; }
    for (const p of inView) {
      const px = x(p.t);
      if (cur === null) { firstX = px; d = `M${px},${y(p.v)}`; }
      else d += ` H${px} V${y(p.v)}`;
      cur = p.v;
    }
    const lastX = x(Math.min(t1, Date.now()));
    if (cur !== null) d += ` H${lastX}`;
    const area = d ? `${d} V${CH - CB} H${firstX} Z` : '';

    const grid = [0, 0.5, 1].map((f) => {
      const gv = lo + pad + f * (hi - lo - 2 * pad), gy = y(gv);
      return `<line class="grid" x1="${CL}" x2="${CW - CR}" y1="${gy}" y2="${gy}"/><text class="axis" x="${CL - 8}" y="${gy + 4}" text-anchor="end">${esc(compact(Math.round(gv)))}</text>`;
    }).join('');
    const span = t1 - t0;
    const ticks = [0, 1 / 3, 2 / 3, 1].map((f, i) => {
      const t = t0 + f * span;
      return `<text class="axis" x="${x(t)}" y="${CH - 8}" text-anchor="${i === 0 ? 'start' : i === 3 ? 'end' : 'middle'}">${esc(fmtTick(t, span))}</text>`;
    }).join('');
    const dots = inView.length <= 80 ? inView.map((p) => `<circle class="dot" cx="${x(p.t)}" cy="${y(p.v)}" r="3.5"/>`).join('') : '';

    wrap.innerHTML = `
      <svg class="chart" viewBox="0 0 ${CW} ${CH}" role="img" aria-label="Balance from ${esc(fmtWhen(t0))} to ${esc(fmtWhen(t1))}">
        <defs><linearGradient id="fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#4f52d9" stop-opacity=".22"/><stop offset="1" stop-color="#4f52d9" stop-opacity="0"/></linearGradient></defs>
        ${grid}${ticks}
        ${area ? `<path d="${area}" fill="url(#fade)"/><path class="line" d="${d}"/>` : ''}
        ${dots}
        <rect class="sel" x="0" y="${CT}" width="0" height="${CH - CT - CB}" visibility="hidden"/>
        <line class="cross" x1="0" x2="0" y1="${CT}" y2="${CH - CB}" visibility="hidden"/>
        <circle class="mark" r="5.5" visibility="hidden"/>
        <rect class="hit" x="${CL}" y="0" width="${CW - CL - CR}" height="${CH}" fill="transparent"/>
      </svg>
      <div class="tip" hidden></div>`;

    document.getElementById('chart-span').textContent = `${fmtWhen(t0)} to ${S.chart.zoom ? fmtWhen(t1) : 'now'}`;
    document.getElementById('unzoom').hidden = !S.chart.zoom;
    const help = $app.querySelector('.chart-help'); if (help) help.hidden = !!S.chart.zoom;

    const svgEl = wrap.querySelector('svg'), tip = wrap.querySelector('.tip');
    const cross = svgEl.querySelector('.cross'), mark = svgEl.querySelector('.mark'), sel = svgEl.querySelector('.sel');
    const toX = (e) => { const r = svgEl.getBoundingClientRect(); return Math.min(CW - CR, Math.max(CL, ((e.clientX - r.left) * CW) / r.width)); };
    const toT = (vx) => t0 + ((vx - CL) / (CW - CL - CR)) * span;
    let dragFrom = null, dragging = false;

    function hover(vx) {
      const t = Math.min(toT(vx), Date.now());
      const v = balanceAt(pts, t);
      if (v === null) { hide(); return; }
      // snap to a payment if one is close by
      let near = null;
      for (const p of inView) if (Math.abs(x(p.t) - vx) < 9) near = p;
      const hx = near ? x(near.t) : vx, hv = near ? near.v : v, ht = near ? near.t : t;
      cross.setAttribute('x1', hx); cross.setAttribute('x2', hx); cross.setAttribute('visibility', 'visible');
      mark.setAttribute('cx', hx); mark.setAttribute('cy', y(hv)); mark.setAttribute('visibility', 'visible');
      tip.innerHTML = `<b class="num">${m(hv)}</b><span>${esc(fmtWhen(ht))}</span>${near && near.tx.kind !== 'start'
        ? `<span class="${amountCls(near.tx)}">${amountHtml(near.tx)} ${esc(txTitle(near.tx))}</span>` : near ? '<span>Opening balance</span>' : ''}`;
      tip.hidden = false;
      const r = svgEl.getBoundingClientRect(), px = (hx / CW) * r.width;
      tip.style.left = `${Math.min(Math.max(px, 70), r.width - 70)}px`;
      tip.style.top = `${(y(hv) / CH) * r.height}px`;
    }
    function hide() { cross.setAttribute('visibility', 'hidden'); mark.setAttribute('visibility', 'hidden'); tip.hidden = true; }

    svgEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragFrom = toX(e); dragging = false;
      svgEl.setPointerCapture(e.pointerId);
    });
    svgEl.addEventListener('pointermove', (e) => {
      const vx = toX(e);
      if (dragFrom !== null && Math.abs(vx - dragFrom) > 6) {
        dragging = true;
        sel.setAttribute('x', Math.min(dragFrom, vx)); sel.setAttribute('width', Math.abs(vx - dragFrom)); sel.setAttribute('visibility', 'visible');
      }
      hover(vx);
    });
    const end = (e) => {
      if (dragFrom === null) return;
      const vx = toX(e);
      if (dragging && Math.abs(vx - dragFrom) > 12) {
        let a = toT(Math.min(dragFrom, vx)), b = toT(Math.max(dragFrom, vx));
        if (b - a < 60e3) b = a + 60e3;
        S.chart.zoom = [a, b];
        $app.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        dragFrom = null; draw(); return;
      }
      dragFrom = null; sel.setAttribute('visibility', 'hidden');
      if (e.pointerType !== 'mouse') hover(vx);
    };
    svgEl.addEventListener('pointerup', end);
    svgEl.addEventListener('pointercancel', () => { dragFrom = null; sel.setAttribute('visibility', 'hidden'); hide(); });
    svgEl.addEventListener('pointerleave', (e) => { if (dragFrom === null && e.pointerType === 'mouse') hide(); });
  }
  draw();
}

function statCard(kind, list) {
  const total = list.reduce((a, t) => a + Math.abs(t.amount), 0);
  const largest = list.reduce((a, t) => Math.max(a, Math.abs(t.amount)), 0);
  const cls = kind === 'in' ? 'green' : 'pink';
  return `
    <div class="panel panel-pad stat">
      <div class="panel-head">
        <div><h3>${kind === 'in' ? 'Paid in' : 'Taken out'}</h3><p class="sub">${list.length} payment${list.length === 1 ? '' : 's'}</p></div>
        <span class="chip ${kind}">${ICON[kind]}</span>
      </div>
      <div class="figs">
        <div><div class="big num ${cls}">${m(total)}</div><div class="cap">Total</div></div>
        <div><div class="big num ${cls}" style="font-size:18px">${m(largest)}</div><div class="cap">Largest</div></div>
      </div>
    </div>`;
}

const isEvent = (t) => t.kind === 'host' || t.kind === 'join';
const amountHtml = (t) => t.kind === 'start' ? m(t.amount) : m(t.amount, { sign: true });
const amountCls = (t) => (t.kind === 'in' ? 'green' : t.kind === 'out' ? 'pink' : '');

function lastOnText(p) {
  if (!p.seen) return 'Not logged on since this update';
  const d = new Date(p.seen), today = new Date();
  const y = new Date(); y.setDate(y.getDate() - 1);
  const day = d.toDateString() === today.toDateString() ? 'today' : d.toDateString() === y.toDateString() ? 'yesterday'
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `Last logged on ${day} at ${fmtTime(p.seen)}`;
}

function peoplePanel() {
  const { tx } = S.data;
  return `
    <div class="panel panel-pad">
      <div class="panel-head"><h2 class="sec-h">People in the pot</h2><span class="hint" style="margin:0">${people().length}</span></div>
      <ul class="people-list">
        ${people().map((p) => {
          const mine = tx.filter((t) => t.by === p.id && (t.kind === 'in' || t.kind === 'out'));
          const net = mine.reduce((a, t) => a + (t.kind === 'in' ? t.amount : -t.amount), 0);
          return `<li>
            ${avatarHtml(p.id, 'sm')}
            <span class="tx"><span class="t">${esc(p.name)}${p.id === S.me ? ' <span class="tag">You</span>' : ''}${p.id === hostId() ? ' <span class="tag">Host</span>' : ''}</span>
              <span class="s">${esc(lastOnText(p))}</span></span>
            <span class="a"><span class="num ${net > 0 ? 'green' : net < 0 ? 'pink' : ''}">${mine.length ? m(net, { sign: true }) : ''}</span>
              <span class="s">${mine.length ? `${mine.length} payment${mine.length === 1 ? '' : 's'}` : 'No payments yet'}</span></span>
          </li>`;
        }).join('')}
      </ul>
    </div>`;
}

function viewHome() {
  const { config, balance, tx } = S.data;
  const ins = tx.filter((t) => t.kind === 'in'), outs = tx.filter((t) => t.kind === 'out');
  const recent = tx.filter((t) => !isEvent(t)).slice(0, 6);
  const opened = tx.length ? tx[tx.length - 1].at : config.createdAt;
  const names = people().map((p) => p.name);
  const namesText = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];

  shell(`
    ${S.data.persistent ? '' : '<div class="notice warn"><strong>Storage is not connected.</strong> Balances are only held in memory and will be lost. In Vercel, open Storage, create a Blob store and connect it to this project.</div>'}
    ${S.failedSince ? `<div class="notice warn">There ${S.failedSince === 1 ? 'was 1 unsuccessful attempt' : `were ${S.failedSince} unsuccessful attempts`} to log on since the last successful log on.</div>` : ''}
    <div class="home">
      <div class="col">
        ${chartPanel()}
        <div class="stats">${statCard('in', ins)}${statCard('out', outs)}</div>
        ${peoplePanel()}
      </div>
      <div class="col right">
        <div class="baltile ${balance < 0 ? 'neg' : ''}">
          <button class="plus" data-quick-home="in" aria-label="Pay in">${ICON.plus}</button>
          <div><div class="lbl">Balance</div><div class="amt num">${m(balance)}</div></div>
        </div>
        <div class="potcard">
          <div class="top"><span class="kind">Shared pot, hosted by ${esc(nameOf(config.host))}</span><img src="/coin.png" alt="" /></div>
          <div class="ref-lbl">Opening balance</div><div class="ref num">${esc(sym())} ${esc(nf.format(config.start / 100))}</div>
          <div class="who">Opened ${esc(new Date(opened).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))} by ${esc(namesText)}</div>
        </div>
        <div class="panel panel-pad">
          <div class="panel-head"><h2 class="sec-h">Recent</h2>${tx.length > 6 ? '<button class="link" id="all">See all</button>' : ''}</div>
          ${recent.length ? `<ul class="recent">${recent.map((t) => `
            <li><button data-id="${t.id}">
              ${avatarHtml(t.by, 'sm')}
              <span class="tx"><span class="t">${esc(txTitle(t))}</span><span class="s">${esc(nameOf(t.by))}, ${fmtTime(t.at)}</span></span>
              <span class="a num ${amountCls(t)}">${amountHtml(t)}</span>
            </button></li>`).join('')}</ul>` : '<p class="empty">No payments yet.</p>'}
        </div>
      </div>
    </div>`, { tab: 'home' });

  $app.querySelectorAll('[data-quick-home]').forEach((b) => b.addEventListener('click', () => go({ name: 'move', type: 'in', step: 'form', expr: '', note: '' })));
  $app.querySelectorAll('.recent [data-id]').forEach((b) => b.addEventListener('click', () => go({ name: 'detail', id: b.dataset.id })));
  on('#all', 'click', () => go({ name: 'statement' }));
  mountChart();
}

function viewStatement() {
  const { tx } = S.data;
  const groups = [];
  for (const t of tx) {
    const label = dayLabel(t.at);
    let g = groups[groups.length - 1];
    if (!g || g.label !== label) groups.push((g = { label, items: [] }));
    g.items.push(t);
  }
  shell(`
    <h1 class="page-h">Statement</h1>
    <p class="lead">Every payment into and out of the pot, newest first. Select one for its details.</p>
    <div class="panel statement">
      ${groups.length ? groups.map((g) => `
        <div class="st-date">${esc(g.label)}</div>
        ${g.items.map((t) => `
          <button class="st-row" data-id="${t.id}">
            ${avatarHtml(t.by)}
            <span class="st-desc"><span class="t">${esc(txTitle(t))}</span><span class="s">${txLine(t)}</span></span>
            ${isEvent(t) ? '' : `<span class="st-amt num"><span class="a ${amountCls(t)}">${amountHtml(t)}</span><span class="b">Balance ${m(t.balanceAfter)}</span></span>`}
          </button>`).join('')}`).join('') : '<p class="empty">No transactions yet.</p>'}
    </div>`, { tab: 'statement' });
  $app.querySelectorAll('.st-row').forEach((b) => b.addEventListener('click', () => go({ name: 'detail', id: b.dataset.id })));
}

// ---- pay in / take out: form → check → done
function viewMove() {
  const v = S.view;
  const verb = v.type === 'in' ? 'Pay in' : 'Take out';
  const past = v.type === 'in' ? 'paid in' : 'taken out';

  if (v.step === 'done') {
    shell(`
      <div class="panel done">
        <div class="seal">${TICK}</div>
        <h1>${m(v.minor)} ${past}</h1>
        <p>The new balance is <strong class="num">${m(v.newBalance)}</strong>.</p>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" id="home">Back to account</button>
        <button class="btn btn-secondary" id="again">${verb} again</button>
      </div>`);
    on('#home', 'click', () => go({ name: 'home' }));
    on('#again', 'click', () => go({ name: 'move', type: v.type, step: 'form', expr: '', note: '' }));
    return;
  }

  if (v.step === 'review') {
    const after = S.data.balance + (v.type === 'in' ? v.minor : -v.minor);
    shell(`
      <button class="back" id="change">Back</button>
      <h1 class="page-h">Check the details</h1>
      <p class="lead">Make sure everything is right before you confirm.</p>
      ${errorSummary(v.error)}
      ${after < 0 ? '<div class="notice warn">This will take the pot below zero.</div>' : ''}
      <div class="panel">
        <dl class="details">
          <div class="r"><dt>${verb}</dt><dd><span class="big num">${m(v.minor)}</span></dd></div>
          ${!isPlainNumber(v.expr) ? `<div class="r"><dt>Calculation</dt><dd class="num">${esc(prettyExpr(v.expr))}</dd></div>` : ''}
          <div class="r"><dt>Reference</dt><dd>${v.note ? esc(v.note) : 'None'}</dd></div>
          <div class="r"><dt>Made by</dt><dd>${esc(nameOf(S.me))}</dd></div>
          <div class="r"><dt>Balance now</dt><dd class="num">${m(S.data.balance)}</dd></div>
          <div class="r"><dt>Balance after</dt><dd class="num">${m(after)}</dd></div>
        </dl>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" id="confirm">Confirm and ${verb.toLowerCase()}</button>
        <button class="btn-link" id="cancel">Cancel</button>
      </div>`);
    on('#change', 'click', () => { v.step = 'form'; v.error = null; render(); });
    on('#cancel', 'click', () => go({ name: 'home' }));
    on('#confirm', 'click', async (e) => {
      e.target.disabled = true; e.target.textContent = 'Please wait…';
      try {
        S.data = await act({ action: 'tx', type: v.type, expr: toApiExpr(v.expr), note: v.note });
        Object.assign(v, { step: 'done', newBalance: S.data.balance, error: null });
        history.replaceState({ n: Date.now() }, '');
        render(); window.scrollTo(0, 0);
      } catch (err) { v.error = err.message; render(); }
    });
    return;
  }

  // form
  shell(`
    <button class="back" id="cancel-top">Back to account</button>
    <h1 class="page-h">${verb}</h1>
    <p class="lead">${v.type === 'in' ? 'Add money to the shared pot.' : 'Take money out of the shared pot.'} Available balance: <strong class="num">${m(S.data.balance)}</strong>.</p>
    ${errorSummary(v.error)}
    <div class="panel panel-pad">
      <div class="form-group ${v.error ? 'has-error' : ''}" id="amt-group">
        <label class="label" for="amt">Amount</label>
        <span class="hint">You can enter a calculation. Brackets, powers and percentages work too, for example (150 + 50) × 3.</span>
        ${v.error ? `<span class="field-error">${esc(v.error)}</span>` : ''}
        <div class="prefix-wrap"><span class="prefix">${esc(sym())}</span><input class="input amount-input num" id="amt" inputmode="decimal" autocomplete="off" value="${esc(v.expr)}" /></div>
        <div class="opkeys" aria-label="Calculation keys">
          ${['+', '−', '×', '÷', '(', ')', '%'].map((k) => `<button type="button" data-op="${k}" aria-label="Insert ${k}">${k}</button>`).join('')}
        </div>
        <div class="calc-out" id="out" aria-live="polite"></div>
      </div>
      <div class="form-group">
        <label class="label" for="note">Reference <span style="font-weight:400;color:var(--ledger)">(optional)</span></label>
        <span class="hint">For example, rent on the harbour or passing go.</span>
        <input class="input short" id="note" maxlength="60" value="${esc(v.note)}" />
      </div>
    </div>
    <div class="btn-row">
      <button class="btn btn-primary" id="continue">Continue</button>
      <button class="btn-link" id="cancel">Cancel</button>
    </div>`);

  const amt = $app.querySelector('#amt');
  const out = $app.querySelector('#out');
  const update = () => {
    v.expr = amt.value;
    if (!amt.value.trim() || isPlainNumber(amt.value)) { out.innerHTML = ''; return; }
    try { out.innerHTML = `Comes to <b class="num">${m(toMinor(amt.value))}</b>`; } catch { out.innerHTML = ''; }
  };
  amt.addEventListener('input', update); update();
  amt.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  $app.querySelector('#note').addEventListener('input', (e) => (v.note = e.target.value));
  $app.querySelectorAll('[data-op]').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  $app.querySelectorAll('[data-op]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.op;
    const s = amt.selectionStart ?? amt.value.length, e = amt.selectionEnd ?? amt.value.length;
    amt.value = amt.value.slice(0, s) + k + amt.value.slice(e);
    amt.focus(); amt.setSelectionRange(s + k.length, s + k.length);
    update();
  }));
  setTimeout(() => amt.focus(), 30);

  function submit() {
    v.error = null;
    if (!v.expr.trim()) v.error = `Enter an amount to ${verb.toLowerCase()}.`;
    else {
      try {
        v.minor = toMinor(v.expr);
        if (v.minor <= 0) v.error = 'The amount must be more than zero.';
      } catch (err) { v.error = `Check the amount: ${err.message.toLowerCase()}.`; }
    }
    if (v.error) { render(); $app.querySelector('#amt')?.focus(); return; }
    v.step = 'review'; render(); window.scrollTo(0, 0);
  }
  on('#continue', 'click', submit);
  on('#cancel', 'click', () => go({ name: 'home' }));
  on('#cancel-top', 'click', () => go({ name: 'home' }));
}

// ---- transaction details
function viewDetail() {
  const t = S.data.tx.find((x) => x.id === S.view.id);
  if (!t) return go({ name: 'home' });
  const type = { in: 'Pay in', out: 'Take out', start: 'Opening balance', host: 'Host change', join: 'New member' }[t.kind];
  shell(`
    <button class="back" id="back">Back</button>
    <h1 class="page-h">${esc(txTitle(t))}</h1>
    <p class="lead">${esc(fmtDateTime(t.at))}</p>
    <div class="panel">
      <dl class="details">
        ${isEvent(t) ? '' : `<div class="r"><dt>Amount</dt><dd><span class="big num">${t.kind === 'start' ? m(t.amount) : m(t.amount, { sign: true })}</span></dd></div>`}
        <div class="r"><dt>Type</dt><dd>${type}</dd></div>
        ${t.expr && !isPlainNumber(t.expr) ? `<div class="r"><dt>Calculation</dt><dd class="num">${esc(prettyExpr(t.expr))}</dd></div>` : ''}
        ${t.note && t.kind !== 'start' ? `<div class="r"><dt>Reference</dt><dd>${esc(t.note)}</dd></div>` : ''}
        <div class="r"><dt>Made by</dt><dd>${esc(nameOf(t.by))}</dd></div>
        ${isEvent(t) ? '' : `<div class="r"><dt>Balance after</dt><dd class="num">${m(t.balanceAfter)}</dd></div>`}
        <div class="r"><dt>Transaction reference</dt><dd class="num">${esc(t.id.toUpperCase())}</dd></div>
      </dl>
    </div>`, { tab: 'statement' });
  on('#back', 'click', () => history.back());
}

// ---- manage
function viewManage() {
  const host = hostId();
  const v = S.view;
  shell(`
    <h1 class="page-h">Manage</h1>
    <p class="lead">Your profile and the shared pot's settings.</p>
    ${v.msg ? `<div class="notice">${esc(v.msg)}</div>` : ''}
    ${errorSummary(v.error)}

    <h2 class="sec-h">Your profile</h2>
    <div class="panel panel-pad me-row">
      ${avatarHtml(S.me, 'lg')}
      <div class="grow"><strong>${esc(nameOf(S.me))}</strong><br /><span class="hint" style="margin:0">To use the app as someone else, log off and log on with their name.</span></div>
      <button class="btn btn-secondary" id="pic">${S.profiles?.[S.me] ? 'Change picture' : 'Add picture'}</button>
    </div>

    <h2 class="sec-h">Host</h2>
    <div class="panel panel-pad">
      <p style="margin:0 0 4px"><strong>${esc(nameOf(host))}</strong> is the host.</p>
      ${iAmOwner() && people().length > 1 ? `
        <p class="hint" style="margin-top:10px">Hand the host role to someone else.</p>
        <fieldset class="radios">
          <legend class="vh" style="position:absolute;left:-9999px">New host</legend>
          ${people().filter((p) => p.id !== host).map((p, i) => `<label class="radio"><input type="radio" name="newhost" value="${p.id}" ${i === 0 ? 'checked' : ''}/> ${esc(p.name)}</label>`).join('')}
        </fieldset>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-secondary" id="transfer">Make them host</button></div>`
      : ''}
    </div>

    ${iAmOwner() ? `
      <h2 class="sec-h">People</h2>
      <div class="panel panel-pad">
        <p style="margin:0 0 4px">${people().map((p) => esc(p.name)).join(', ')}</p>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-secondary" id="people">Edit people</button></div>
      </div>` : ''}

    <h2 class="sec-h">Security</h2>
    <div class="panel panel-pad">
      <p style="margin:0">To change the password, update <strong>APP_PASSWORD</strong> in Vercel and redeploy.</p>
      ${iAmOwner() ? `
        <p class="hint" style="margin-top:12px">If a device is lost or someone shouldn't have access, log off everywhere. Everyone will need the password again.</p>
        <div class="btn-row" style="margin-top:6px"><button class="btn btn-secondary" id="logoff-all">Log off all devices</button></div>` : ''}
    </div>

    ${iAmOwner() ? `
      <h2 class="sec-h">Close the pot</h2>
      <div class="panel panel-pad">
        <p style="margin:0">Deletes the balance, people and every transaction, then starts again from setup.</p>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-warning" id="reset">Close the pot</button></div>
      </div>` : ''}`, { tab: 'manage' });

  on('#pic', 'click', () => go({ name: 'avatar' }));
  on('#transfer', 'click', async (e) => {
    const to = $app.querySelector('input[name=newhost]:checked')?.value;
    if (!to || !confirm(`Make ${nameOf(to)} the host?`)) return;
    e.target.disabled = true;
    try { S.data = await act({ action: 'host', host: to }); S.view = { name: 'manage', msg: `${nameOf(to)} is now the host.` }; }
    catch (err) { S.view = { name: 'manage', error: err.message }; }
    render();
  });
  on('#people', 'click', () => go({ name: 'people' }));
  on('#logoff-all', 'click', async (e) => {
    if (!confirm('Log off all devices, including this one?')) return;
    e.target.disabled = true;
    try { await act({ action: 'logoffAll' }); logOff('All devices have been logged off. Log on again to continue.'); }
    catch (err) { S.view = { name: 'manage', error: err.message }; render(); }
  });
  on('#reset', 'click', () => go({ name: 'reset' }));
}

function viewPeople() {
  const v = S.view;
  v.list ||= people().map((p) => ({ ...p }));
  shell(`
    <button class="back" id="back">Back to manage</button>
    <h1 class="page-h">Edit people</h1>
    <p class="lead">Rename or remove people. New people join by logging on with their own name. Past transactions stay in the statement.</p>
    ${errorSummary(v.error)}
    <div class="panel panel-pad">
      ${v.list.map((p, i) => `
        <div class="person-row">
          <input class="input" data-i="${i}" maxlength="24" aria-label="Person ${i + 1} name" value="${esc(p.name)}" />
          ${p.id === hostId() ? '<span class="tag">Host</span>' : `<button class="btn-link" data-rm="${i}">Remove</button>`}
        </div>`).join('')}
    </div>
    <div class="btn-row"><button class="btn btn-primary" id="save">Save changes</button><button class="btn-link" id="cancel">Cancel</button></div>
    ${people().length > 1 ? `
      <h2 class="sec-h">Merge two people</h2>
      <div class="panel panel-pad">
        <p style="margin:0 0 12px">If someone logged on with a different spelling and ended up twice, merge them. Their payments move across. The balance doesn't change.</p>
        <div class="merge-row">
          <label class="label" for="m-from">Move everything from</label>
          <select class="input" id="m-from">${people().filter((p) => p.id !== S.me).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
          <label class="label" for="m-into">into</label>
          <select class="input" id="m-into">${people().map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
        </div>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-secondary" id="merge">Merge</button></div>
      </div>` : ''}`, { tab: 'manage' });
  on('#merge', 'click', async (e) => {
    const from = $app.querySelector('#m-from').value, into = $app.querySelector('#m-into').value;
    if (from === into) { v.error = 'Choose two different people.'; return render(); }
    if (!confirm(`Merge ${nameOf(from)} into ${nameOf(into)}? ${nameOf(from)}'s payments will show as ${nameOf(into)}'s.`)) return;
    e.target.disabled = true;
    try { const msg = `${nameOf(from)} was merged into ${nameOf(into)}.`; S.data = await act({ action: 'merge', from, into }); S.profiles = null; await loadProfiles(); S.view = { name: 'manage', msg }; render(); }
    catch (err) { v.error = err.message; render(); }
  });
  $app.querySelectorAll('[data-i]').forEach((el) => el.addEventListener('input', () => (v.list[+el.dataset.i].name = el.value)));
  $app.querySelectorAll('[data-rm]').forEach((el) => el.addEventListener('click', () => { v.list.splice(+el.dataset.rm, 1); render(); }));
  on('#back', 'click', () => go({ name: 'manage' }));
  on('#cancel', 'click', () => go({ name: 'manage' }));
  on('#save', 'click', async (e) => {
    if (v.list.some((p) => !p.name.trim())) { v.error = 'Enter a name for each person, or remove the empty row.'; return render(); }
    e.target.disabled = true;
    try { S.data = await act({ action: 'people', people: v.list }); S.view = { name: 'manage', msg: 'People saved.' }; render(); }
    catch (err) { v.error = err.message; render(); }
  });
}

function viewReset() {
  const v = S.view;
  shell(`
    <button class="back" id="back">Back to manage</button>
    <h1 class="page-h">Close the pot</h1>
    <p class="lead">This permanently deletes the balance of <strong class="num">${m(S.data.balance)}</strong>, everyone's names and all ${S.data.tx.length} transactions. It can't be undone.</p>
    ${errorSummary(v.error)}
    <div class="panel panel-pad">
      <div class="form-group">
        <label class="label" for="confirm-text">Type CLOSE to confirm</label>
        <input class="input short" id="confirm-text" autocomplete="off" autocapitalize="characters" spellcheck="false" />
      </div>
    </div>
    <div class="btn-row"><button class="btn btn-warning" id="do" disabled>Close the pot</button><button class="btn-link" id="cancel">Cancel</button></div>`, { tab: 'manage' });
  const input = $app.querySelector('#confirm-text');
  const btn = $app.querySelector('#do');
  input.addEventListener('input', () => (btn.disabled = input.value.trim().toUpperCase() !== 'CLOSE'));
  on('#back', 'click', () => go({ name: 'manage' }));
  on('#cancel', 'click', () => go({ name: 'manage' }));
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { S.data = await act({ action: 'reset', confirm: 'RESET' }); S.view = { name: 'home' }; render(); }
    catch (err) { v.error = err.message; render(); }
  });
}

// ------------------------------------------------------------------ inactivity
function showTimeoutWarning() {
  if ($overlay.innerHTML) return;
  $overlay.innerHTML = `
    <div class="overlay" role="alertdialog" aria-modal="true" aria-labelledby="to-h">
      <div class="dialog"><div>
        <h2 id="to-h">Are you still there?</h2>
        <p>For your security, you'll be logged off in <strong id="to-s">60</strong> seconds.</p>
        <div class="btn-row" style="margin-top:18px">
          <button class="btn btn-primary" id="stay">Stay logged on</button>
          <button class="btn-link" id="leave">Log off</button>
        </div>
      </div></div>
    </div>`;
  $overlay.querySelector('#stay').focus();
  $overlay.querySelector('#stay').addEventListener('click', () => { S.lastActivity = Date.now(); $overlay.innerHTML = ''; refresh({ rerender: false }); });
  $overlay.querySelector('#leave').addEventListener('click', () => logOff('You have logged off.'));
}

['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) =>
  window.addEventListener(ev, () => { if (!$overlay.innerHTML) S.lastActivity = Date.now(); }, { passive: true }));

setInterval(() => {
  if (!S.token) return;
  const idle = Date.now() - S.lastActivity;
  if (idle >= IDLE_LOGOFF) return logOff('For your security, you were logged off after 10 minutes without activity.');
  if (idle >= IDLE_WARN) {
    showTimeoutWarning();
    const s = $overlay.querySelector('#to-s');
    if (s) s.textContent = Math.max(0, Math.ceil((IDLE_LOGOFF - idle) / 1000));
  }
}, 1000);

// keep the page current while someone else uses it. Every check is a storage read, and the
// free Blob plan allows about 10,000 a month, so check every 45 s and only while the app is on screen.
setInterval(() => {
  if (!document.hidden && S.token && S.data?.configured && ['home', 'statement'].includes(S.view.name) && !$overlay.innerHTML) refresh();
}, 45000);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.hiddenAt = Date.now(); return; }
  if (S.token && S.hiddenAt && Date.now() - S.hiddenAt > HIDDEN_LOGOFF) logOff('For your security, you were logged off while the app was in the background.');
  else if (S.token && ['home', 'statement'].includes(S.view.name)) { if (Date.now() - (S.profilesAt || 0) > 5 * 60e3) S.profiles = null; refresh(); } // back on screen: catch up (pictures at most every 5 min, listing them is a costly storage call)
});

history.replaceState({ n: 0 }, '');
render();
