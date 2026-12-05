import { toMinor, isPlainNumber } from './calc.js';

// ------------------------------------------------------------------ state
const S = {
  token: sessionStorage.getItem('sc_token'),
  lastLogon: JSON.parse(sessionStorage.getItem('sc_logon') || 'null'),
  me: localStorage.getItem('sc_me'),
  data: null,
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
const iAmHost = () => S.me && S.me === hostId();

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

const LOGO = `<svg width="30" height="30" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="none" stroke="#fff" stroke-width="3"/><circle cx="32" cy="32" r="21" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="2 3"/><circle cx="32" cy="32" r="11" fill="#fff"/></svg>`;
const PADLOCK = `<svg width="13" height="15" viewBox="0 0 13 15" aria-hidden="true"><rect x="1" y="6" width="11" height="8.5" rx="1.2" fill="currentColor"/><path d="M3.5 6V4.3a3 3 0 0 1 6 0V6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
const TICK = `<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// ------------------------------------------------------------------ api
async function api(method, body) {
  const r = await fetch('/api/ledger', {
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
const act = (body) => api('POST', { ...body, by: S.me });

async function refresh({ rerender = true } = {}) {
  if (!S.token) return;
  try {
    const before = S.data && JSON.stringify([S.data.balance, S.data.tx[0]?.id, S.data.config]);
    S.data = await api('GET');
    const after = JSON.stringify([S.data.balance, S.data.tx[0]?.id, S.data.config]);
    if (rerender && before !== after) render();
  } catch (e) { console.warn(e.message); }
}

function logOff(message) {
  S.token = null; S.data = null; S.lastLogon = null;
  sessionStorage.removeItem('sc_token'); sessionStorage.removeItem('sc_logon');
  S.flash = message || null;
  S.view = { name: 'home' };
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
function shell(content, { tab = null, logon = false } = {}) {
  const signedIn = S.token && S.data?.configured && person(S.me);
  const masthead = `
    <header class="masthead ${logon || (signedIn && tab) ? '' : 'plain'}">
      <div class="wrap">
        <div class="bar">
          <div class="logo">${LOGO}<span>Slate Coasters</span></div>
          <div class="bar-right">
            <span class="secure">${PADLOCK}<span>Secure</span></span>
            ${S.token ? '<button class="logoff" id="logoff">Log off</button>' : ''}
          </div>
        </div>
        ${logon ? `
          <div class="logon-hero">
            <h1>Log on</h1>
            <p>The shared pot for ${esc(curName())}.</p>
          </div>` : ''}
        ${signedIn && tab ? `
          <div class="welcome">
            <p class="greeting">${greeting()}, ${esc(nameOf(S.me))}</p>
            <p class="lastlog">${S.lastLogon ? `Last logged on ${esc(fmtDateTime(S.lastLogon))}` : 'This is the first log on recorded.'}</p>
            <nav class="tabs" aria-label="Sections">
              <button data-tab="home" ${tab === 'home' ? 'aria-current="page"' : ''}>Account</button>
              <button data-tab="manage" ${tab === 'manage' ? 'aria-current="page"' : ''}>Manage</button>
            </nav>
          </div>` : ''}
      </div>
    </header>`;
  $app.innerHTML = `${masthead}
    <main><div class="wrap">${content}</div></main>
    <footer><div class="wrap">Slate Coasters is a private ledger for game money between friends. Never share your password.</div></footer>`;
  $app.querySelector('#logoff')?.addEventListener('click', () => logOff('You have logged off.'));
  $app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => go({ name: b.dataset.tab })));
}

const errorSummary = (msg) => msg ? `<div class="error-summary" role="alert" tabindex="-1"><h2>There is a problem</h2><p>${esc(msg)}</p></div>` : '';
const on = (sel, ev, fn) => $app.querySelector(sel)?.addEventListener(ev, fn);

// ------------------------------------------------------------------ render
function render() {
  if (!S.token) return viewLogon();
  if (!S.data) { shell('<p class="loading">Loading your account…</p>'); refresh(); return; }
  if (!S.data.configured) return viewSetup();
  if (!person(S.me)) return viewWho();
  const v = S.view;
  if (v.name === 'move') return viewMove();
  if (v.name === 'detail') return viewDetail();
  if (v.name === 'manage') return viewManage();
  if (v.name === 'people') return viewPeople();
  if (v.name === 'reset') return viewReset();
  return viewHome();
}

// ---- log on
function viewLogon() {
  shell(`
    <div class="logon">
      ${S.flash ? `<div class="notice">${esc(S.flash)}</div>` : ''}
      <div id="err"></div>
      <form class="panel panel-pad" id="login" autocomplete="off" novalidate>
        <div class="form-group" id="pw-group">
          <label class="label" for="pw">Password</label>
          <span class="hint">The password you and your friends agreed for this pot.</span>
          <input class="input" id="pw" type="password" autocomplete="current-password" spellcheck="false" />
        </div>
        <div class="btn-row"><button class="btn btn-primary" id="go" type="submit">Log on</button></div>
      </form>
      <ul class="tips">
        <li>You'll be logged off after 10 minutes without activity.</li>
        <li>Closing this tab or app logs you off.</li>
        <li>Repeated wrong passwords lock logging on for 15 minutes.</li>
      </ul>
    </div>`, { logon: true });
  const pw = $app.querySelector('#pw');
  setTimeout(() => pw.focus(), 30);
  on('#login', 'submit', async (e) => {
    e.preventDefault();
    const btn = $app.querySelector('#go');
    const showErr = (msg) => {
      $app.querySelector('#err').innerHTML = errorSummary(msg);
      $app.querySelector('#pw-group').classList.add('has-error');
      btn.disabled = false; btn.textContent = 'Log on';
      pw.value = ''; pw.focus();
    };
    if (!pw.value) return showErr('Enter your password.');
    btn.disabled = true; btn.textContent = 'Logging on…';
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw.value }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return showErr(data.error || 'We could not log you on. Please try again.');
      S.token = data.token; S.lastLogon = data.lastLogon; S.flash = null;
      S.failedSince = data.failedSince || 0;
      sessionStorage.setItem('sc_token', data.token);
      sessionStorage.setItem('sc_logon', JSON.stringify(data.lastLogon));
      S.lastActivity = Date.now();
      render();
    } catch {
      showErr('We could not reach the server. Check your connection and try again.');
    }
  });
}

// ---- first-time setup
function viewSetup() {
  const d = S.setupDraft || (S.setupDraft = { start: '', names: ['', ''], host: 0, error: null });
  shell(`
    <h1 class="page-h">Open the shared pot</h1>
    <p class="lead">Set the opening balance and add everyone who'll use it. You only do this once.</p>
    ${errorSummary(d.error)}
    <div class="panel panel-pad">
      <div class="form-group">
        <label class="label" for="start">Opening balance</label>
        <span class="hint">You can enter a calculation, for example 20 × 500 + 2500.</span>
        <div class="prefix-wrap"><span class="prefix">${esc(sym())}</span><input class="input amount-input num" id="start" inputmode="decimal" value="${esc(d.start)}" /></div>
        <div class="calc-out" id="start-out"></div>
      </div>
      <fieldset class="form-group radios">
        <legend class="label">People</legend>
        <span class="hint">Choose who will be the host. The host can hand the role over, edit people and close the pot.</span>
        ${d.names.map((n, i) => `
          <div class="person-row">
            <input class="input" data-name="${i}" maxlength="24" aria-label="Person ${i + 1} name" value="${esc(n)}" />
            <label class="radio"><input type="radio" name="host" value="${i}" ${d.host === i ? 'checked' : ''}/> Host</label>
            ${d.names.length > 1 ? `<button class="btn-link" data-remove="${i}" aria-label="Remove person ${i + 1}">Remove</button>` : ''}
          </div>`).join('')}
        ${d.names.length < 8 ? '<button class="btn-link" id="add">Add another person</button>' : ''}
      </fieldset>
    </div>
    <div class="btn-row"><button class="btn btn-primary" id="create">Open the pot</button></div>`);

  const start = $app.querySelector('#start');
  const out = $app.querySelector('#start-out');
  const update = () => {
    d.start = start.value;
    try { out.innerHTML = start.value.trim() && !isPlainNumber(start.value) ? `Comes to <b class="num">${m(toMinor(start.value))}</b>` : ''; }
    catch { out.innerHTML = ''; }
  };
  start.addEventListener('input', update); update();
  $app.querySelectorAll('[data-name]').forEach((el) => el.addEventListener('input', () => (d.names[+el.dataset.name] = el.value)));
  $app.querySelectorAll('input[name=host]').forEach((el) => el.addEventListener('change', () => (d.host = +el.value)));
  $app.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => {
    const i = +el.dataset.remove; d.names.splice(i, 1);
    if (d.host === i) d.host = 0; else if (d.host > i) d.host--;
    render();
  }));
  on('#add', 'click', () => { d.names.push(''); render(); $app.querySelector(`[data-name="${d.names.length - 1}"]`)?.focus(); });
  on('#create', 'click', async (e) => {
    const names = d.names.map((n) => n.trim());
    d.error = null;
    if (!d.start.trim()) d.error = 'Enter an opening balance.';
    else if (names.some((n) => !n)) d.error = 'Enter a name for each person, or remove the empty row.';
    else { try { if (toMinor(d.start) < 0) d.error = "The opening balance can't be negative."; } catch (err) { d.error = `Check the opening balance: ${err.message.toLowerCase()}.`; } }
    if (d.error) return render();
    e.target.disabled = true; e.target.textContent = 'Opening…';
    try {
      S.data = await api('POST', { action: 'setup', start: toApiExpr(d.start), people: names, host: d.host });
      S.setupDraft = null;
      render();
    } catch (err) { d.error = err.message; render(); }
  });
}

// ---- who is this
function viewWho() {
  shell(`
    <h1 class="page-h">Who's using this device?</h1>
    <p class="lead">Payments made here are recorded under this name. You can change it later in Manage.</p>
    <div class="panel panel-pad">
      <fieldset class="radios">
        <legend class="label" style="margin-bottom:6px">Choose your name</legend>
        ${people().map((p, i) => `<label class="radio"><input type="radio" name="me" value="${p.id}" ${i === 0 ? 'checked' : ''}/> ${esc(p.name)}${p.id === hostId() ? ' (host)' : ''}</label>`).join('')}
      </fieldset>
    </div>
    <div class="btn-row"><button class="btn btn-primary" id="save">Continue</button></div>`);
  on('#save', 'click', () => {
    S.me = $app.querySelector('input[name=me]:checked').value;
    localStorage.setItem('sc_me', S.me);
    go({ name: 'home' });
  });
}

// ---- account home
function txTitle(t) {
  if (t.note) return t.note;
  return { in: 'Paid in', out: 'Taken out', host: 'Host changed', start: 'Opening balance' }[t.kind];
}
function txLine(t) {
  const who = esc(nameOf(t.by));
  const verb = { in: `Paid in by ${who}`, out: `Taken out by ${who}`, host: `Changed by ${who}`, start: `Opened by ${who}` }[t.kind];
  return `${verb} at ${fmtTime(t.at)}`;
}

function viewHome() {
  const { config, balance, tx } = S.data;
  const totIn = tx.filter((t) => t.kind === 'in').reduce((a, t) => a + t.amount, 0);
  const totOut = tx.filter((t) => t.kind === 'out').reduce((a, t) => a - t.amount, 0);

  const groups = [];
  for (const t of tx) {
    const label = dayLabel(t.at);
    let g = groups[groups.length - 1];
    if (!g || g.label !== label) groups.push((g = { label, items: [] }));
    g.items.push(t);
  }

  shell(`
    ${S.data.persistent ? '' : '<div class="notice warn"><strong>Storage is not connected.</strong> Balances are only held in memory and will be lost. In Vercel, open Storage, create a Blob store and connect it to this project.</div>'}
    ${S.failedSince ? `<div class="notice warn">There ${S.failedSince === 1 ? 'was 1 unsuccessful attempt' : `were ${S.failedSince} unsuccessful attempts`} to log on since the last successful log on.</div>` : ''}

    <section class="account" aria-labelledby="acct-name">
      <div class="acct-head">
        <div>
          <h1 class="acct-name" id="acct-name">Shared pot account</h1>
          <p class="acct-sub">${esc(curName())}, hosted by ${esc(nameOf(config.host))}</p>
        </div>
        <div class="acct-bal">
          <span class="lbl">Balance</span>
          <span class="amt num ${balance < 0 ? 'neg' : ''}">${m(balance)}</span>
        </div>
      </div>
      <dl class="facts">
        <div class="wide"><dt>Opening balance</dt><dd class="num">${m(config.start)}</dd></div>
        <div><dt>Paid in</dt><dd class="num ${totIn ? 'in' : ''}">${m(totIn)}</dd></div>
        <div><dt>Taken out</dt><dd class="num">${m(totOut)}</dd></div>
      </dl>
      <div class="acct-actions">
        <button class="btn btn-primary" data-move="in">Pay in</button>
        <button class="btn btn-secondary" data-move="out">Take out</button>
      </div>
    </section>

    <h2 class="sec-h">Transactions</h2>
    <div class="statement">
      <div class="st-cols"><span>Description</span><span>Amount and balance</span></div>
      ${groups.length ? groups.map((g) => `
        <div class="st-date"><span>${esc(g.label)}</span></div>
        ${g.items.map((t) => `
          <button class="st-row" data-id="${t.id}">
            <span class="st-desc">
              <span class="t">${esc(txTitle(t))}</span>
              <span class="s">${txLine(t)}</span>
            </span>
            ${t.kind === 'host' ? '' : `<span class="st-amt num">
              <span class="a ${t.kind === 'in' ? 'in' : ''}">${t.kind === 'start' ? m(t.amount) : m(t.amount, { sign: true })}</span>
              <span class="b">${m(t.balanceAfter)}</span>
            </span>`}
          </button>`).join('')}`).join('') : '<p class="empty">No transactions yet. Pay in or take out to get started.</p>'}
    </div>`, { tab: 'home' });

  $app.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => go({ name: 'move', type: b.dataset.move, step: 'form', expr: '', note: '' })));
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
      </div>`, { tab: null });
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
  const type = { in: 'Pay in', out: 'Take out', start: 'Opening balance', host: 'Host change' }[t.kind];
  shell(`
    <button class="back" id="back">Back to account</button>
    <h1 class="page-h">${esc(txTitle(t))}</h1>
    <p class="lead">${esc(fmtDateTime(t.at))}</p>
    <div class="panel">
      <dl class="details">
        ${t.kind === 'host' ? '' : `<div class="r"><dt>Amount</dt><dd><span class="big num">${t.kind === 'start' ? m(t.amount) : m(t.amount, { sign: true })}</span></dd></div>`}
        <div class="r"><dt>Type</dt><dd>${type}</dd></div>
        ${t.expr && !isPlainNumber(t.expr) ? `<div class="r"><dt>Calculation</dt><dd class="num">${esc(prettyExpr(t.expr))}</dd></div>` : ''}
        ${t.note && t.kind !== 'start' ? `<div class="r"><dt>Reference</dt><dd>${esc(t.note)}</dd></div>` : ''}
        <div class="r"><dt>Made by</dt><dd>${esc(nameOf(t.by))}</dd></div>
        ${t.kind === 'host' ? '' : `<div class="r"><dt>Balance after</dt><dd class="num">${m(t.balanceAfter)}</dd></div>`}
        <div class="r"><dt>Transaction reference</dt><dd class="num">${esc(t.id.toUpperCase())}</dd></div>
      </dl>
    </div>`);
  on('#back', 'click', () => history.back());
}

// ---- manage
function viewManage() {
  const host = hostId();
  const v = S.view;
  shell(`
    <h1 class="page-h">Manage</h1>
    <p class="lead">Settings for this device and the shared pot.</p>
    ${v.msg ? `<div class="notice">${esc(v.msg)}</div>` : ''}
    ${errorSummary(v.error)}

    <h2 class="sec-h">This device</h2>
    <div class="panel panel-pad">
      <fieldset class="radios">
        <legend class="label" style="margin-bottom:6px">Payments from this device are made by</legend>
        ${people().map((p) => `<label class="radio"><input type="radio" name="me" value="${p.id}" ${p.id === S.me ? 'checked' : ''}/> ${esc(p.name)}</label>`).join('')}
      </fieldset>
      <div class="btn-row" style="margin-top:14px"><button class="btn btn-secondary" id="save-me">Save</button></div>
    </div>

    <h2 class="sec-h">Host</h2>
    <div class="panel panel-pad">
      <p style="margin:0 0 4px"><strong>${esc(nameOf(host))}</strong> is the host.</p>
      ${iAmHost() && people().length > 1 ? `
        <p class="hint" style="margin-top:10px">Hand the host role to someone else. You'll lose access to host settings.</p>
        <fieldset class="radios">
          <legend class="vh" style="position:absolute;left:-9999px">New host</legend>
          ${people().filter((p) => p.id !== host).map((p, i) => `<label class="radio"><input type="radio" name="newhost" value="${p.id}" ${i === 0 ? 'checked' : ''}/> ${esc(p.name)}</label>`).join('')}
        </fieldset>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-secondary" id="transfer">Make them host</button></div>`
      : `<p class="hint" style="margin:0">${iAmHost() ? 'Add another person to hand the role over.' : 'Only the host can hand the role over, edit people or close the pot.'}</p>`}
    </div>

    ${iAmHost() ? `
      <h2 class="sec-h">People</h2>
      <div class="panel panel-pad">
        <p style="margin:0 0 4px">${people().map((p) => esc(p.name)).join(', ')}</p>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-secondary" id="people">Edit people</button></div>
      </div>` : ''}

    <h2 class="sec-h">Security</h2>
    <div class="panel panel-pad">
      <p style="margin:0">To change the password, update <strong>APP_PASSWORD</strong> in Vercel and redeploy.</p>
      ${iAmHost() ? `
        <p class="hint" style="margin-top:12px">If a device is lost or someone shouldn't have access, log off everywhere. Everyone will need the password again.</p>
        <div class="btn-row" style="margin-top:6px"><button class="btn btn-secondary" id="logoff-all">Log off all devices</button></div>` : ''}
    </div>

    ${iAmHost() ? `
      <h2 class="sec-h">Close the pot</h2>
      <div class="panel panel-pad">
        <p style="margin:0">Deletes the balance, people and every transaction, then starts again from setup.</p>
        <div class="btn-row" style="margin-top:14px"><button class="btn btn-warning" id="reset">Close the pot</button></div>
      </div>` : ''}`, { tab: 'manage' });

  on('#save-me', 'click', () => {
    S.me = $app.querySelector('input[name=me]:checked').value;
    localStorage.setItem('sc_me', S.me);
    S.view = { name: 'manage', msg: `Saved. Payments from this device are made by ${nameOf(S.me)}.` }; render();
  });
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
    <p class="lead">Rename, add or remove people. Their past transactions stay in the statement.</p>
    ${errorSummary(v.error)}
    <div class="panel panel-pad">
      ${v.list.map((p, i) => `
        <div class="person-row">
          <input class="input" data-i="${i}" maxlength="24" aria-label="Person ${i + 1} name" value="${esc(p.name)}" />
          ${p.id === hostId() ? '<span class="tag">Host</span>' : `<button class="btn-link" data-rm="${i}">Remove</button>`}
        </div>`).join('')}
      ${v.list.length < 8 ? '<button class="btn-link" id="add">Add another person</button>' : ''}
    </div>
    <div class="btn-row"><button class="btn btn-primary" id="save">Save changes</button><button class="btn-link" id="cancel">Cancel</button></div>`);
  $app.querySelectorAll('[data-i]').forEach((el) => el.addEventListener('input', () => (v.list[+el.dataset.i].name = el.value)));
  $app.querySelectorAll('[data-rm]').forEach((el) => el.addEventListener('click', () => { v.list.splice(+el.dataset.rm, 1); render(); }));
  on('#add', 'click', () => { v.list.push({ id: null, name: '' }); render(); $app.querySelector(`[data-i="${v.list.length - 1}"]`)?.focus(); });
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
    <div class="btn-row"><button class="btn btn-warning" id="do" disabled>Close the pot</button><button class="btn-link" id="cancel">Cancel</button></div>`);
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
      <div class="dialog"><div class="dialog-top"></div><div class="dialog-body">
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

// keep the statement current while someone else uses it
setInterval(() => {
  if (!document.hidden && S.token && S.data?.configured && S.view.name === 'home' && !$overlay.innerHTML) refresh();
}, 10000);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.hiddenAt = Date.now(); return; }
  if (S.token && S.hiddenAt && Date.now() - S.hiddenAt > HIDDEN_LOGOFF) logOff('For your security, you were logged off while the app was in the background.');
  else if (S.token && S.view.name === 'home') refresh();
});

history.replaceState({ n: 0 }, '');
render();
