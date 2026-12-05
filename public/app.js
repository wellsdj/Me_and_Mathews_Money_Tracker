import { evaluate, toMinor, isPlainNumber } from './calc.js';

// ---------------------------------------------------------------- state
const S = {
  token: sessionStorage.getItem('sc_token'),
  me: localStorage.getItem('sc_me'),
  data: null,
  shownBalance: null,
  seenTx: new Set(),
  sheet: null,
  hiddenAt: 0,
};
const LOCK_AFTER_HIDDEN_MS = 5 * 60 * 1000;
const AVATAR = ['#a9bccd', '#d2bfa6', '#aec7a5', '#cdb0c0', '#b9b5dc', '#d6c895', '#9ccbc6', '#d3aca1'];

const $app = document.getElementById('app');
const $sheetRoot = document.getElementById('sheet-root');
const $toast = document.getElementById('toast');

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sym = () => esc(S.data?.currency?.symbol ?? 'S');

function money(minor, { sign = false } = {}) {
  const neg = minor < 0;
  const body = sym() + nf.format(Math.abs(minor) / 100);
  if (neg) return '−' + body;
  return sign && minor > 0 ? '+' + body : body;
}
function moneyParts(minor) {
  const [whole, dec] = nf.format(Math.abs(minor) / 100).split('.');
  return { neg: minor < 0, whole, dec };
}

const people = () => S.data?.config?.people ?? [];
const person = (id) => people().find((p) => p.id === id);
const nameOf = (id) => person(id)?.name ?? 'Someone';
const isHost = (id) => S.data?.config?.host === id;
const initials = (n) => (n || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
function avatar(id, cls = '') {
  const i = Math.max(0, people().findIndex((p) => p.id === id));
  return `<span class="avatar ${cls}" style="background:${AVATAR[i % AVATAR.length]}">${esc(initials(nameOf(id)))}</span>`;
}

const prettyExpr = (e) => String(e || '')
  .replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−')
  .replace(/\s*([+−×÷^])\s*/g, ' $1 ').replace(/\(\s+/g, '(').trim();

const time = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
function dayLabel(t) {
  const d = new Date(t); const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

let toastTimer;
function toast(msg, err = false) {
  $toast.textContent = msg;
  $toast.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($toast.className = 'toast' + (err ? ' err' : '')), 2600);
}
const haptic = (ms = 8) => navigator.vibrate?.(ms);

const ICON = {
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  in: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M17 7 7 17M7 8v9h9"/></svg>',
  out: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg>',
  crown: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8Z"/></svg>',
  flag: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4m0 0h11l-2 4 2 4H5"/></svg>',
  gear: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
  close: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  x: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',
  back: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
};

// ---------------------------------------------------------------- api
async function api(method, body) {
  const r = await fetch('/api/ledger', {
    method,
    headers: { Authorization: `Bearer ${S.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { lock(); throw new Error('Session expired, sign in again'); }
  if (!r.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

async function act(body) {
  const data = await api('POST', { ...body, by: S.me });
  setData(data);
  return data;
}

function setData(data) {
  const prevKey = S.data && JSON.stringify([S.data.balance, S.data.tx?.[0]?.id, S.data.config]);
  S.data = data;
  const key = JSON.stringify([data.balance, data.tx?.[0]?.id, data.config]);
  if (key !== prevKey) render();
}

async function refresh() {
  if (!S.token) return;
  try { setData(await api('GET')); } catch (e) { if (S.token) console.warn(e); }
}

function lock() {
  S.token = null; S.data = null; S.shownBalance = null; S.seenTx.clear();
  sessionStorage.removeItem('sc_token');
  closeSheet(true);
  render();
}

// ---------------------------------------------------------------- render
function render() {
  if (!S.token) return renderLock();
  if (!S.data) { $app.innerHTML = '<div class="loading"><div class="spinner"></div></div>'; refresh(); return; }
  if (!S.data.configured) return renderSetup();
  if (!person(S.me)) return renderWho();
  renderHome();
}

function renderLock() {
  $app.innerHTML = `
    <section class="lock">
      <div class="brand"><img src="/icon.svg" alt="" />Slate Coasters</div>
      <h1>Welcome back</h1>
      <p>Enter the password to continue.</p>
      <form id="login" autocomplete="off">
        <input class="input" id="pw" type="password" placeholder="Password" autocomplete="current-password" autofocus />
        <button class="btn btn-primary btn-block" id="go">Continue</button>
        <div class="hint err" id="err"></div>
      </form>
    </section>`;
  const form = $app.querySelector('#login');
  const pw = form.querySelector('#pw');
  setTimeout(() => pw.focus(), 50);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('#go');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw.value }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Could not sign in');
      S.token = data.token;
      sessionStorage.setItem('sc_token', data.token);
      render();
    } catch (err) {
      form.querySelector('#err').textContent = err.message;
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
      haptic(30);
      btn.disabled = false; btn.textContent = 'Continue';
      pw.select();
    }
  });
}

function renderSetup() {
  const draft = { start: '', names: ['', ''], host: 0 };
  const draw = () => {
    $app.innerHTML = `
      <header class="topbar"><div class="brand"><img src="/icon.svg" alt="" />Slate Coasters</div></header>
      <h1 class="page-title">Set up the pot</h1>
      <p class="page-sub">Set a starting balance and add everyone who's playing. Sums work here too, e.g. <span class="num">20 × 50 + 1000</span>.</p>

      <label class="field">
        <span class="field-label">Starting amount</span>
        <input class="input num" id="start" inputmode="decimal" placeholder="e.g. 10,000" value="${esc(draft.start)}" />
        <div class="hint" id="start-hint"></div>
      </label>

      <div class="section-label">People</div>
      <div id="people">
        ${draft.names.map((n, i) => `
          <div class="person-row">
            <input class="input" data-name="${i}" placeholder="Name" maxlength="24" value="${esc(n)}" />
            <button class="host-pick" data-host="${i}" aria-pressed="${draft.host === i}">${draft.host === i ? 'Host' : 'Make host'}</button>
            ${draft.names.length > 1 ? `<button class="icon-btn" data-remove="${i}" aria-label="Remove">${ICON.x}</button>` : ''}
          </div>`).join('')}
      </div>
      ${draft.names.length < 8 ? '<button class="text-btn" id="add">Add another person</button>' : ''}
      <p class="small-note">The host can pass hosting on, edit people and reset the pot.</p>

      <div style="height:26px"></div>
      <button class="btn btn-primary btn-block" id="create">Create pot</button>
      <div class="hint err" id="err"></div>`;

    const start = $app.querySelector('#start');
    const hint = $app.querySelector('#start-hint');
    const update = () => {
      draft.start = start.value;
      if (!start.value.trim()) { hint.textContent = ''; hint.className = 'hint'; return; }
      try {
        const m = toMinor(start.value);
        hint.textContent = (isPlainNumber(start.value) ? '' : '= ') + money(m);
        hint.className = 'hint ok';
      } catch (e) { hint.textContent = e.message; hint.className = 'hint err'; }
    };
    start.addEventListener('input', update); update();
    $app.querySelectorAll('[data-name]').forEach((el) => el.addEventListener('input', () => (draft.names[+el.dataset.name] = el.value)));
    $app.querySelectorAll('[data-host]').forEach((el) => el.addEventListener('click', () => { draft.host = +el.dataset.host; draw(); }));
    $app.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => {
      const i = +el.dataset.remove; draft.names.splice(i, 1);
      if (draft.host >= draft.names.length || draft.host === i) draft.host = 0; else if (draft.host > i) draft.host--;
      draw();
    }));
    $app.querySelector('#add')?.addEventListener('click', () => { draft.names.push(''); draw(); $app.querySelector(`[data-name="${draft.names.length - 1}"]`).focus(); });
    $app.querySelector('#create').addEventListener('click', async (e) => {
      const err = $app.querySelector('#err');
      const names = draft.names.map((n) => n.trim());
      if (!draft.start.trim()) { err.textContent = 'Enter a starting amount'; return; }
      if (names.some((n) => !n)) { err.textContent = 'Give everyone a name'; return; }
      e.target.disabled = true;
      try {
        const data = await api('POST', { action: 'setup', start: draft.start, people: names, host: draft.host });
        S.data = data;
        render();
        toast('Pot created');
      } catch (ex) { err.textContent = ex.message; e.target.disabled = false; }
    });
  };
  draw();
}

function renderWho() {
  $app.innerHTML = `
    <header class="topbar"><div class="brand"><img src="/icon.svg" alt="" />Slate Coasters</div></header>
    <h1 class="page-title">Who's using this device?</h1>
    <p class="page-sub">Activity is recorded under this name. You can change it later in settings.</p>
    <div class="list">
      ${people().map((p) => `
        <button class="list-item" data-me="${p.id}">
          ${avatar(p.id, 'lg')}
          <span class="grow">${esc(p.name)}</span>
          ${isHost(p.id) ? '<span class="badge">Host</span>' : ''}
        </button>`).join('')}
    </div>`;
  $app.querySelectorAll('[data-me]').forEach((el) => el.addEventListener('click', () => {
    S.me = el.dataset.me; localStorage.setItem('sc_me', S.me); render();
  }));
}

function txIcon(tx) {
  if (tx.kind === 'in' || tx.kind === 'out') return avatar(tx.by, 'sm');
  if (tx.kind === 'host') return `<span class="tx-ic">${ICON.crown}</span>`;
  return `<span class="tx-ic">${ICON.flag}</span>`;
}
function txTitle(tx) {
  if (tx.note) return tx.note;
  if (tx.kind === 'in') return 'Money in';
  if (tx.kind === 'out') return 'Money out';
  return tx.kind === 'host' ? 'Host changed' : 'Opening balance';
}
function txSub(tx) {
  const who = esc(nameOf(tx.by));
  const verb = { in: `Added by ${who}`, out: `Removed by ${who}`, host: `By ${who}`, start: 'Pot created' }[tx.kind] || who;
  const sum = tx.expr && !isPlainNumber(tx.expr) && tx.kind !== 'start' ? ` · <span class="num">${esc(prettyExpr(tx.expr))}</span>` : '';
  return `${verb} · ${time(tx.at)}${sum}`;
}

function renderHome() {
  const d = S.data;
  const { config, balance, tx } = d;
  const net = balance - config.start;
  const totIn = tx.filter((t) => t.kind === 'in').reduce((a, t) => a + t.amount, 0);
  const totOut = tx.filter((t) => t.kind === 'out').reduce((a, t) => a - t.amount, 0);
  const firstRender = S.shownBalance === null;

  const groups = [];
  for (const t of tx) {
    const label = dayLabel(t.at);
    let g = groups[groups.length - 1];
    if (!g || g.label !== label) groups.push((g = { label, items: [], net: 0 }));
    g.items.push(t);
    if (t.kind === 'in' || t.kind === 'out') g.net += t.amount;
  }

  const parts = moneyParts(balance);
  $app.innerHTML = `
    <header class="topbar">
      <div class="brand"><img src="/icon.svg" alt="" />Slate Coasters</div>
      <button id="me" aria-label="Settings">${avatar(S.me)}</button>
    </header>

    ${d.persistent ? '' : '<div class="notice">Storage isn\'t connected, so balances live in memory and will be lost. In Vercel, go to Storage, create a Blob store and connect it to this project.</div>'}

    <section class="account">
      <div class="acct-top"><span>${esc(d.currency.name)}</span><span class="host">Host · ${esc(nameOf(config.host))}</span></div>
      <div class="balance num ${parts.neg ? 'neg' : ''}" id="balance">
        <span class="sym">${parts.neg ? '−' : ''}${sym()}</span><span id="bal-whole">${parts.whole}</span><span class="dec">.<span id="bal-dec">${parts.dec}</span></span>
      </div>
      <div class="acct-meta num">${net === 0 ? 'No change since the start'
        : `<span class="${net > 0 ? 'up' : 'down'}">${money(net, { sign: true })}</span> since the start`}</div>
      <div class="actions">
        <button class="btn btn-primary" data-tx="in">${ICON.plus}Add</button>
        <button class="btn btn-soft" data-tx="out">${ICON.minus}Remove</button>
      </div>
    </section>

    <div class="summary">
      <div><div class="k">Opening</div><div class="v num">${money(config.start)}</div></div>
      <div><div class="k">Money in</div><div class="v num">${money(totIn)}</div></div>
      <div><div class="k">Money out</div><div class="v num">${money(totOut)}</div></div>
    </div>

    <section class="feed">
      ${groups.length ? groups.map((g) => `
        <div class="day"><span>${esc(g.label)}</span>${g.net ? `<span class="num">${money(g.net, { sign: true })}</span>` : ''}</div>
        ${g.items.map((t) => `
          <button class="tx ${!firstRender && !S.seenTx.has(t.id) ? 'new-row' : ''}" data-id="${t.id}">
            ${txIcon(t)}
            <span class="tx-main">
              <div class="tx-title">${esc(txTitle(t))}</div>
              <div class="tx-sub">${txSub(t)}</div>
            </span>
            ${t.kind === 'host' ? '' : `<span class="tx-amt num ${t.kind === 'in' ? 'in' : ''}">${t.kind === 'start' ? money(t.amount) : money(t.amount, { sign: true })}<span class="bal">${money(t.balanceAfter)}</span></span>`}
          </button>`).join('')}`).join('') : '<div class="empty">No activity yet.</div>'}
    </section>
  `;
  tx.forEach((t) => S.seenTx.add(t.id));

  $app.querySelector('#me').addEventListener('click', openSettings);
  $app.querySelectorAll('[data-tx]').forEach((el) => el.addEventListener('click', () => openTxSheet(el.dataset.tx)));
  $app.querySelectorAll('.tx[data-id]').forEach((el) => el.addEventListener('click', () => openDetail(el.dataset.id)));

  animateBalance(balance);
}

function animateBalance(target) {
  const from = S.shownBalance ?? target;
  S.shownBalance = target;
  if (from === target) return;
  const whole = document.getElementById('bal-whole');
  const dec = document.getElementById('bal-dec');
  const t0 = performance.now(); const dur = 700;
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    const v = Math.round(from + (target - from) * e);
    const parts = moneyParts(v);
    whole.textContent = parts.whole; dec.textContent = parts.dec;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------- sheets
function openSheet(html, { onKey, onClose } = {}) {
  closeSheet(true);
  const scrim = document.createElement('div'); scrim.className = 'scrim';
  const sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.setAttribute('role', 'dialog');
  sheet.innerHTML = `<div class="grabber"></div>${html}`;
  $sheetRoot.append(scrim, sheet);
  scrim.addEventListener('click', () => closeSheet());
  sheet.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeSheet()));
  // drag down to dismiss
  let y0 = null, dy = 0;
  sheet.addEventListener('touchstart', (e) => { if (sheet.scrollTop <= 0 && !e.target.closest('.keypad,input')) { y0 = e.touches[0].clientY; dy = 0; } }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transition = 'none'; sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  sheet.addEventListener('touchend', () => {
    if (y0 === null) return;
    y0 = null; sheet.style.transition = 'transform .25s var(--ease)';
    if (dy > 110) closeSheet(); else sheet.style.transform = '';
  });
  S.sheet = { scrim, sheet, onKey, onClose };
  return sheet;
}

function closeSheet(instant = false) {
  const s = S.sheet; if (!s) return;
  S.sheet = null;
  s.onClose?.();
  if (instant) { s.scrim.remove(); s.sheet.remove(); return; }
  s.sheet.style.transform = ''; s.sheet.style.transition = '';
  s.scrim.classList.add('out'); s.sheet.classList.add('out');
  setTimeout(() => { s.scrim.remove(); s.sheet.remove(); }, 240);
}

document.addEventListener('keydown', (e) => {
  if (!S.sheet) return;
  if (e.key === 'Escape') { closeSheet(); return; }
  S.sheet.onKey?.(e);
});

// ---- add / remove money
const BIN_OPS = ['+', '−', '×', '÷', '^'];
function openTxSheet(type) {
  const st = { type, expr: '', note: '', busy: false };
  const KEYS = [
    ['C', 'fn'], ['(', 'fn'], [')', 'fn'], ['÷', 'op'],
    ['7'], ['8'], ['9'], ['×', 'op'],
    ['4'], ['5'], ['6'], ['−', 'op'],
    ['1'], ['2'], ['3'], ['+', 'op'],
    ['.'], ['0'], ['⌫', 'fn'], ['^', 'op'],
  ];
  const sheet = openSheet(`
    <div class="sheet-head">
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
      <h3 id="title"></h3>
      <span></span>
    </div>
    <div class="segmented" id="seg">
      <span class="thumb"></span>
      <button data-type="in">Add</button>
      <button data-type="out">Remove</button>
    </div>
    <div class="display">
      <div class="expr num" id="expr"></div>
      <div class="result num" id="result"></div>
      <div class="after num" id="after"></div>
    </div>
    <input class="input note-input" id="note" maxlength="60" placeholder="What's it for? (optional)" />
    <div class="keypad">
      ${KEYS.map(([k, cls]) => `<button class="key ${cls || ''}" data-k="${k}" aria-label="${k}">${k}</button>`).join('')}
    </div>
    <button class="btn btn-primary btn-block" id="confirm"></button>
  `, {
    onKey: (e) => {
      if (document.activeElement?.id === 'note') { if (e.key === 'Enter') submit(); return; }
      const map = { '*': '×', 'x': '×', 'X': '×', '/': '÷', '-': '−', 'Backspace': '⌫', 'Delete': 'C', '%': '%', ',': '' };
      let k = e.key in map ? map[e.key] : e.key;
      if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); submit(); return; }
      if (!/^[0-9.+−×÷^()%⌫C]$/.test(k)) return;
      e.preventDefault();
      press(k);
      const btn = sheet.querySelector(`[data-k="${CSS.escape(k)}"]`);
      if (btn) { btn.classList.add('pressed'); setTimeout(() => btn.classList.remove('pressed'), 110); }
    },
  });

  const $expr = sheet.querySelector('#expr');
  const $result = sheet.querySelector('#result');
  const $after = sheet.querySelector('#after');
  const $confirm = sheet.querySelector('#confirm');
  const $note = sheet.querySelector('#note');
  let lastGood = 0;

  function press(k) {
    haptic(5);
    let e = st.expr;
    const last = e.slice(-1);
    if (k === 'C') e = '';
    else if (k === '⌫') e = e.slice(0, -1);
    else if (BIN_OPS.includes(k)) {
      if (!e) { if (k === '−') e = '−'; }
      else if (BIN_OPS.includes(last)) {
        if (k === '−' && last !== '−') e += k; // allow 5 × −2
        else if (e.length > 1) e = e.slice(0, -1).replace(/[+−×÷^]$/, '') + k;
      } else if (last === '(' ) { if (k === '−') e += k; }
      else e += k;
    } else if (k === '.') {
      const cur = e.split(/[^0-9.]/).pop();
      if (!cur.includes('.')) e += cur ? '.' : '0.';
    } else if (k === '%') {
      if (/[0-9)]$/.test(e)) e += k;
    } else e += k;
    if (e.length > 120) return;
    st.expr = e;
    draw();
  }

  function compute() {
    if (!st.expr) return { minor: 0, empty: true };
    try { return { minor: toMinor(st.expr) }; } catch (err) { return { error: err.message }; }
  }

  function draw() {
    const seg = sheet.querySelector('#seg');
    seg.classList.toggle('right', st.type === 'out');
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.type === st.type));
    sheet.querySelector('#title').textContent = st.type === 'in' ? 'Add money' : 'Remove money';

    const showExpr = st.expr && !isPlainNumber(st.expr);
    $expr.innerHTML = showExpr ? esc(prettyExpr(st.expr)) + '<span class="caret"></span>' : '';
    $expr.scrollLeft = $expr.scrollWidth;

    const r = compute();
    const bal = S.data.balance;
    let ok = false;
    $after.className = 'after num';
    if (r.empty) {
      $result.innerHTML = `${money(0)}`; $result.className = 'result num dim'; $after.textContent = 'Type an amount or a sum';
    } else if (r.error) {
      $result.innerHTML = money(lastGood); $result.className = 'result num dim';
      const benign = /Incomplete|Missing \)/.test(r.error);
      $after.textContent = benign ? 'Keep going…' : r.error;
      if (!benign) $after.classList.add('err');
    } else {
      lastGood = r.minor;
      $result.innerHTML = money(r.minor);
      $result.className = 'result num' + (r.minor <= 0 ? ' dim' : '');
      if (r.minor <= 0) { $after.textContent = 'Amount must be more than zero'; $after.classList.add('err'); }
      else {
        ok = true;
        const nb = bal + (st.type === 'in' ? r.minor : -r.minor);
        $after.textContent = `New balance ${money(nb).replace(/&amp;/g, '&')}`;
        if (nb < 0) $after.classList.add('err');
      }
    }
    $confirm.disabled = !ok || st.busy;
    $confirm.innerHTML = st.busy ? '<span class="spinner"></span>'
      : ok ? `${st.type === 'in' ? 'Add' : 'Remove'} ${money(r.minor)}` : (st.type === 'in' ? 'Add money' : 'Remove money');
  }

  async function submit() {
    const r = compute();
    if (st.busy || r.error || r.empty || r.minor <= 0) return;
    st.busy = true; draw();
    try {
      await act({ action: 'tx', type: st.type, expr: st.expr.replace(/−/g, '-').replace(/×/g, '*').replace(/÷/g, '/'), note: $note.value });
      haptic(15);
      closeSheet();
      toast(`${st.type === 'in' ? 'Added' : 'Removed'} ${money(r.minor).replace(/&amp;/g, '&')}`);
    } catch (err) {
      st.busy = false; draw(); toast(err.message, true);
    }
  }

  sheet.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => press(b.dataset.k)));
  sheet.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => { st.type = b.dataset.type; haptic(5); draw(); }));
  $confirm.addEventListener('click', submit);
  draw();
}

// ---- transaction detail
function openDetail(id) {
  const t = S.data.tx.find((x) => x.id === id); if (!t) return;
  const when = new Date(t.at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const kind = { in: 'Money in', out: 'Money out', start: 'Opening balance', host: 'Host changed' }[t.kind];
  openSheet(`
    <div class="sheet-head">
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
      <span></span><span></span>
    </div>
    <div class="detail-hero">
      ${txIcon(t)}
      ${t.kind === 'host' ? `<div class="amt" style="font-size:26px">${esc(t.note)}</div>`
        : `<div class="amt num ${t.kind === 'in' ? 'in' : ''}">${t.kind === 'start' ? money(t.amount) : money(t.amount, { sign: true })}</div>
           <div class="what">${esc(t.note || kind)}</div>`}
    </div>
    <div class="rows">
      <div class="row"><span class="k">Type</span><span class="v">${kind}</span></div>
      ${t.expr && !isPlainNumber(t.expr) ? `<div class="row"><span class="k">Calculation</span><span class="v num">${esc(prettyExpr(t.expr))}</span></div>` : ''}
      <div class="row"><span class="k">By</span><span class="v">${esc(nameOf(t.by))}</span></div>
      <div class="row"><span class="k">When</span><span class="v">${esc(when)}</span></div>
      <div class="row"><span class="k">Balance after</span><span class="v num">${money(t.balanceAfter)}</span></div>
    </div>
  `);
}

// ---- settings
function openSettings() {
  const me = S.me; const host = S.data.config.host; const amHost = me === host;
  const sheet = openSheet(`
    <div class="sheet-head">
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
      <h3>Settings</h3><span></span>
    </div>

    <div class="section-label" style="margin-top:8px">You are</div>
    <div class="list">
      ${people().map((p) => `
        <button class="list-item" data-me="${p.id}">
          ${avatar(p.id)}<span class="grow">${esc(p.name)}</span>
          <span class="radio ${p.id === me ? 'on' : ''}"></span>
        </button>`).join('')}
    </div>

    <div class="section-label">Host</div>
    <div class="list">
      ${people().map((p) => `
        <button class="list-item" data-host="${p.id}" ${amHost && p.id !== host ? '' : 'disabled'}>
          ${avatar(p.id)}<span class="grow">${esc(p.name)}</span>
          ${p.id === host ? '<span class="badge">Host</span>' : amHost ? '<span class="meta">Make host</span>' : ''}
        </button>`).join('')}
    </div>
    <p class="small-note">${amHost ? 'Tap someone to hand hosting over to them.' : `Only ${esc(nameOf(host))} can hand over hosting.`}</p>

    ${amHost ? `
      <div class="section-label">Host tools</div>
      <div class="list">
        <button class="list-item" id="edit-people"><span class="grow">Edit people</span><span class="meta">${people().length} people</span></button>
        <button class="list-item" id="reset"><span class="grow">Reset the pot</span><span class="meta danger">Erase everything</span></button>
      </div>` : ''}

    <div style="height:18px"></div>
    <button class="btn btn-soft btn-block" id="lock">Lock</button>
  `);
  sheet.querySelectorAll('[data-me]').forEach((b) => b.addEventListener('click', () => {
    S.me = b.dataset.me; localStorage.setItem('sc_me', S.me); closeSheet(); render();
  }));
  sheet.querySelectorAll('[data-host]:not([disabled])').forEach((b) => b.addEventListener('click', async () => {
    const to = b.dataset.host;
    if (!confirm(`Make ${nameOf(to)} the host?`)) return;
    try { await act({ action: 'host', host: to }); closeSheet(); toast(`${nameOf(to)} is now the host`); }
    catch (e) { toast(e.message, true); }
  }));
  sheet.querySelector('#edit-people')?.addEventListener('click', openPeopleEditor);
  sheet.querySelector('#reset')?.addEventListener('click', openReset);
  sheet.querySelector('#lock').addEventListener('click', lock);
}

function openPeopleEditor() {
  const list = people().map((p) => ({ ...p }));
  const host = S.data.config.host;
  const draw = () => {
    const sheet = openSheet(`
      <div class="sheet-head">
        <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
        <h3>Edit people</h3><span></span>
      </div>
      ${list.map((p, i) => `
        <div class="person-row">
          <input class="input" data-i="${i}" maxlength="24" placeholder="Name" value="${esc(p.name)}" />
          ${p.id === host ? '<span class="badge" style="margin:0 8px">Host</span>' : `<button class="icon-btn" data-rm="${i}" aria-label="Remove">${ICON.x}</button>`}
        </div>`).join('')}
      ${list.length < 8 ? '<button class="text-btn" id="add">Add another person</button>' : ''}
      <div style="height:18px"></div>
      <button class="btn btn-primary btn-block" id="save">Save</button>
    `);
    sheet.querySelectorAll('[data-i]').forEach((el) => el.addEventListener('input', () => (list[+el.dataset.i].name = el.value)));
    sheet.querySelectorAll('[data-rm]').forEach((el) => el.addEventListener('click', () => { list.splice(+el.dataset.rm, 1); draw(); }));
    sheet.querySelector('#add')?.addEventListener('click', () => { list.push({ id: null, name: '' }); draw(); sheet.querySelector(`[data-i="${list.length - 1}"]`)?.focus(); });
    sheet.querySelector('#save').addEventListener('click', async () => {
      if (list.some((p) => !p.name.trim())) { toast('Give everyone a name', true); return; }
      try { await act({ action: 'people', people: list }); closeSheet(); toast('Saved'); }
      catch (e) { toast(e.message, true); }
    });
  };
  draw();
}

function openReset() {
  const sheet = openSheet(`
    <div class="sheet-head">
      <button class="icon-btn" data-close aria-label="Close">${ICON.close}</button>
      <h3>Reset the pot</h3><span></span>
    </div>
    <p style="color:var(--muted);margin:4px 2px 18px">This wipes the balance, the people and the whole activity log, then takes you back to setup. It can't be undone.</p>
    <label class="field"><span class="field-label">Type RESET to confirm</span>
      <input class="input" id="confirm-text" autocomplete="off" autocapitalize="characters" /></label>
    <button class="btn btn-danger btn-block" id="do-reset" disabled>Reset everything</button>
  `);
  const input = sheet.querySelector('#confirm-text');
  const btn = sheet.querySelector('#do-reset');
  input.addEventListener('input', () => (btn.disabled = input.value.trim().toUpperCase() !== 'RESET'));
  btn.addEventListener('click', async () => {
    try {
      const data = await api('POST', { action: 'reset', confirm: 'RESET', by: S.me });
      S.shownBalance = null; S.seenTx.clear();
      closeSheet(); setData(data); toast('Pot reset');
    } catch (e) { toast(e.message, true); }
  });
}

// ---------------------------------------------------------------- lifecycle
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.hiddenAt = Date.now(); return; }
  if (S.token && S.hiddenAt && Date.now() - S.hiddenAt > LOCK_AFTER_HIDDEN_MS) { lock(); return; }
  refresh();
});
setInterval(() => { if (!document.hidden && S.data?.configured) refresh(); }, 8000);

render();
