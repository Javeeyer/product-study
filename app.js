/* Product Study: offline study app. No accounts, no network after install.
   Lesson packs and progress live only on this device (localStorage). */
'use strict';

const KEY_PACKS = 'ps.packs.v1';
const KEY_PROG = 'ps.progress.v1';
const INTERVALS = [0, 1, 2, 4, 8, 16]; // days per box
const MAX_BOX = INTERVALS.length - 1;
const STUDY_START = '2026-12-04';
const STUDY_DAYS = 11;
const FACT_CATS = ['exclusions', 'charges', 'guarantees', 'risks'];

/* ---------- storage ---------- */
function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
  catch (e) { return fallback; }
}
function save(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch (e) { alertBox('Could not save on this device: ' + e.message); return false; }
}
let packs = load(KEY_PACKS, {});
let prog = load(KEY_PROG, { cards: {}, checked: {}, updated: null });
function saveProg() { prog.updated = new Date().toISOString(); save(KEY_PROG, prog); }

if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(() => {}); }

/* ---------- helpers ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const dayStr = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function srcTitle(pack, srcId) { const s = (pack.sources || []).find(x => x.id === srcId); return s ? s.short || s.title : srcId; }
function ref(pack, item) { return item.p ? `<span class="ref">${esc(srcTitle(pack, item.src))}, p. ${esc(item.p)}</span>` : ''; }
function alertBox(msg, kind = 'bad') {
  const v = $('#view'); const b = document.createElement('div');
  b.className = 'banner ' + kind; b.textContent = msg; v.prepend(b); window.scrollTo(0, 0);
}
function cardKey(pack, id) { return pack.packId + ':' + id; }
function state(k) { return prog.cards[k] || { box: 0, due: null, streak: 0, seen: 0, right: 0, wrong: 0, lastWrong: null }; }
function allItems(pack) {
  return [...(pack.facts || []).map(f => ({ kind: 'fact', item: f })), ...(pack.quiz || []).map(q => ({ kind: 'quiz', item: q }))];
}
function mastery(pack) {
  const items = allItems(pack); if (!items.length) return 0;
  const sum = items.reduce((a, x) => a + state(cardKey(pack, x.item.id)).box, 0);
  return Math.round(100 * sum / (items.length * MAX_BOX));
}
function factsDone(pack) {
  const f = pack.facts || []; return [f.filter(x => state(cardKey(pack, x.id)).streak >= 3).length, f.length];
}
function isDue(k) { const s = prog.cards[k]; if (!s || !s.due) return false; return s.due <= dayStr(today()); }
function isNew(k) { return !prog.cards[k]; }
function grade(k, correct, confidence) {
  const s = state(k);
  s.seen++;
  if (correct) {
    s.right++; s.streak++;
    if (confidence === 'knew') s.box = Math.min(MAX_BOX, s.box + 1);
    else if (confidence === 'unsure') s.box = Math.max(1, s.box);
    else s.box = Math.max(0, s.box); // guessed: no promotion
  } else {
    s.wrong++; s.streak = 0; s.box = 0; s.lastWrong = dayStr(today());
  }
  s.due = dayStr(addDays(today(), correct ? Math.max(1, INTERVALS[s.box]) : 0));
  prog.cards[k] = s; saveProg();
}
function packList() { return Object.values(packs).sort((a, b) => a.product.localeCompare(b.product)); }
function checkedInfo(pack) { const c = prog.checked[pack.packId]; return c && c.version === pack.packVersion ? c : null; }
function checkBanner(pack) {
  const c = checkedInfo(pack);
  return c ? `<div class="banner good">Pack v${esc(pack.packVersion)} checked by you on ${esc(c.date)}.</div>`
           : `<div class="banner warn">Not yet checked by you. Verify facts against the source before relying on them. Mark it checked in Manage.</div>`;
}

/* ---------- pack validation (accuracy check 1: every fact cites a page) ---------- */
function validatePack(p) {
  const errs = [];
  if (!p || typeof p !== 'object') return { errs: ['Not a lesson pack file.'] };
  for (const f of ['packId', 'packVersion', 'product', 'sources']) if (!p[f]) errs.push('Missing ' + f);
  if (errs.length) return { errs };
  const srcIds = new Set(p.sources.map(s => s.id));
  const bad = [];
  const need = (it, where) => { if (!it.src || !srcIds.has(it.src) || !it.p) bad.push(where + ' ' + (it.id || '?')); };
  (p.notes || []).forEach(n => (n.lines || []).forEach((l, i) => { if (!l.gap) need(l, 'note ' + n.id + ' line ' + (i + 1)); }));
  (p.facts || []).forEach(f => { need(f, 'fact'); if (!FACT_CATS.includes(f.cat)) bad.push('fact ' + f.id + ' bad category'); });
  (p.quiz || []).forEach(q => { need(q, 'quiz'); if (!Array.isArray(q.options) || q.answer == null || !q.options[q.answer]) bad.push('quiz ' + q.id + ' answer'); });
  const ids = [...(p.facts || []), ...(p.quiz || [])].map(x => x.id);
  if (new Set(ids).size !== ids.length) bad.push('duplicate card ids');
  if (bad.length) errs.push('Rejected: these items lack a valid source page or answer: ' + bad.slice(0, 8).join('; ') + (bad.length > 8 ? '…' : ''));
  return { errs };
}

/* ---------- views ---------- */
const views = {};

views.home = () => {
  const list = packList();
  if (!list.length) {
    return `<h1>Welcome</h1><div class="card"><p>No lesson packs on this device yet.</p>
      <p>Go to <a href="#/manage">Manage</a> and import a checked lesson pack file (.json).</p></div>`;
  }
  const start = new Date(STUDY_START + 'T00:00:00'); const t = today();
  const dayN = Math.floor((t - start) / 864e5) + 1;
  const dayLine = dayN >= 1 && dayN <= STUDY_DAYS ? `Day ${dayN} of ${STUDY_DAYS}` :
    dayN < 1 ? `${1 - dayN} day${1 - dayN === 1 ? '' : 's'} until the study window` : 'Keep-up review: about 15 to 20 minutes';
  let due = 0, fresh = 0, mistakes = [];
  const recent = dayStr(addDays(t, -3));
  for (const p of list) for (const x of allItems(p)) {
    const k = cardKey(p, x.item.id);
    if (isDue(k)) due++; if (isNew(k)) fresh++;
    const s = prog.cards[k]; if (s && s.lastWrong && s.lastWrong >= recent) mistakes.push({ p, x });
  }
  return `<h1>Today</h1><p class="muted">${dayLine} · about 2 hours</p>
  <a class="btn block primary" href="#/review">1. Recall: ${due} card${due === 1 ? '' : 's'} due <span class="small">(20 min)</span></a>
  <div class="card"><b>2. New material</b> <span class="small muted">(60 min)</span>
    ${list.map(p => `<a class="btn block" href="#/product/${encodeURIComponent(p.packId)}">${esc(p.product)} <span class="small muted">· ${mastery(p)}% mastered</span></a>`).join('')}
  </div>
  <a class="btn block" href="#/review?new=1">3. Quiz: ${fresh} new card${fresh === 1 ? '' : 's'} not yet seen <span class="small">(30 min)</span></a>
  <div class="card"><b>4. Review mistakes</b> <span class="small muted">(10 min, last 3 days)</span>
    ${mistakes.length ? '<ul>' + mistakes.slice(0, 12).map(m => `<li>${esc(m.x.item.q)}<br><span class="small">${esc(answerText(m.x))}</span> ${ref(m.p, m.x.item)}</li>`).join('') + '</ul>'
      : '<p class="muted">No recent mistakes.</p>'}
  </div>`;
};
function answerText(x) { return x.kind === 'quiz' ? 'Answer: ' + x.item.options[x.item.answer] : 'Answer: ' + x.item.a; }

views.product = (id) => {
  const p = packs[id]; if (!p) return notFound();
  const [fd, ft] = factsDone(p);
  const gaps = p.gaps || [];
  return `<h1>${esc(p.product)}</h1>
  <p class="muted">${esc(p.insurer || '')}${p.category ? ' · ' + esc(p.category) : ''} · Pack v${esc(p.packVersion)}</p>
  ${checkBanner(p)}
  ${p.scope ? `<div class="banner warn">Scope: ${esc(p.scope)}</div>` : ''}
  <div class="card"><div class="row spread"><b>Mastery</b><span>${mastery(p)}%</span></div>
    <div class="bar"><span style="width:${mastery(p)}%"></span></div>
    <p class="small">Critical facts known (3 right in a row): ${fd} of ${ft}</p></div>
  <div class="grid2">
    <a class="btn" href="#/notes/${encodeURIComponent(id)}">Summary notes</a>
    <a class="btn" href="#/facts/${encodeURIComponent(id)}">Critical facts</a>
    <a class="btn" href="#/review?pack=${encodeURIComponent(id)}">Quiz this product</a>
    <a class="btn" href="#/notes/${encodeURIComponent(id)}#gaps">Open gaps (${gaps.length})</a>
  </div>
  <h2>Sources</h2>
  ${(p.sources || []).map(s => `<div class="card"><b>${esc(s.title)}</b><br><span class="small muted">${esc([s.version, s.date, s.pages ? s.pages + ' pages' : '', s.pageNote].filter(Boolean).join(' · '))}</span></div>`).join('')}`;
};

views.notes = (id) => {
  const p = packs[id]; if (!p) return notFound();
  const gaps = p.gaps || [];
  return `<p><a href="#/product/${encodeURIComponent(id)}">← ${esc(p.product)}</a></p><h1>Summary notes</h1>${checkBanner(p)}
  ${(p.notes || []).map(n => `<div class="card" id="n-${esc(n.id)}"><h3>${esc(n.title)}</h3><ul class="notes">
    ${n.lines.map(l => l.gap ? `<li><span class="gap">GAP</span> ${esc(l.t)}</li>` : `<li>${esc(l.t)} ${ref(p, l)}</li>`).join('')}
    </ul>${n.table ? tableHtml(p, n.table) : ''}</div>`).join('')}
  <h2 id="gaps">Open gaps and flags</h2>
  ${gaps.length ? gaps.map(g => `<div class="card"><span class="gap">GAP</span> ${esc(g.t)} ${ref(p, g)}</div>`).join('') : '<p class="muted">None recorded.</p>'}`;
};
function tableHtml(p, t) {
  return `<div class="scroll"><table><thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
    ${t.rows.map(r => `<tr>${r.map((c, i) => i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div><p>${ref(p, t)}</p>`;
}

views.facts = (id) => {
  const p = packs[id]; if (!p) return notFound();
  const rows = FACT_CATS.map(cat => {
    const fs = (p.facts || []).filter(f => f.cat === cat);
    if (!fs.length) return `<tr><th>${cap(cat)}</th><td colspan="2"><span class="gap">GAP</span> <span class="small">No ${cat} facts in this pack yet</span></td></tr>`;
    const dots = fs.map(f => { const s = state(cardKey(p, f.id)).streak; return '✓'.repeat(Math.min(3, s)) + '·'.repeat(Math.max(0, 3 - s)); }).join('  ');
    return `<tr><th>${cap(cat)}</th><td>${fs.length} fact${fs.length === 1 ? '' : 's'}</td><td class="dots">${dots}</td></tr>`;
  }).join('');
  return `<p><a href="#/product/${encodeURIComponent(id)}">← ${esc(p.product)}</a></p><h1>Critical facts</h1>
  <p class="muted small">Each fact is learned when you get it right 3 times in a row.</p>
  <div class="card scroll"><table>${rows}</table></div>
  <a class="btn primary block" href="#/review?pack=${encodeURIComponent(id)}&facts=1">Drill critical facts</a>`;
};
const cap = s => s[0].toUpperCase() + s.slice(1);

/* ---------- review session (quiz + facts, spaced repetition) ---------- */
let session = null;
function buildSession(params) {
  const queue = [];
  for (const p of packList()) {
    if (params.pack && p.packId !== params.pack) continue;
    for (const x of allItems(p)) {
      if (params.facts && x.kind !== 'fact') continue;
      const k = cardKey(p, x.item.id);
      const pick = params.pack ? (params.facts ? state(k).streak < 3 || isDue(k) : true)
                 : params.new ? isNew(k) : isDue(k);
      if (pick) queue.push({ p, x, k });
    }
  }
  for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
  return { queue: queue.slice(0, 40), i: 0, right: 0, stage: 'think', picked: null };
}
views.review = (_, params) => {
  session = buildSession(params);
  return renderCard();
};
function renderCard() {
  const s = session;
  if (!s.queue.length) return `<h1>Review</h1><div class="card"><p>Nothing due right now.</p><a class="btn" href="#/">Back to Today</a></div>`;
  if (s.i >= s.queue.length) return `<h1>Done</h1><div class="card"><p>${s.right} of ${s.queue.length} right.</p><a class="btn primary" href="#/">Back to Today</a></div>`;
  const { p, x } = s.queue[s.i]; const it = x.item;
  const head = `<div class="row spread small muted"><span>${s.i + 1} of ${s.queue.length} · ${esc(p.product)}</span><span class="pill">${x.kind === 'fact' ? 'Critical: ' + esc(it.cat) : 'Quiz'}</span></div>`;
  let body = `<h2>${esc(it.q)}</h2>`;
  if (s.stage === 'think') {
    body += `<p class="muted">Answer in your head first.</p><button class="btn primary block" data-act="reveal">${x.kind === 'quiz' ? 'Show options' : 'Show answer'}</button>`;
  } else if (x.kind === 'quiz' && s.stage === 'options') {
    body += it.options.map((o, i) => `<button class="btn opt" data-act="pick" data-i="${i}">${String.fromCharCode(65 + i)}) ${esc(o)}</button>`).join('');
  } else if (x.kind === 'quiz' && s.stage === 'answered') {
    const ok = s.picked === it.answer;
    body += it.options.map((o, i) => `<div class="btn opt ${i === it.answer ? 'right' : i === s.picked ? 'wrong' : ''}">${String.fromCharCode(65 + i)}) ${esc(o)}</div>`).join('');
    body += `<div class="banner ${ok ? 'good' : 'bad'}">${ok ? 'Correct.' : 'Not quite.'} ${esc(it.explain || '')} ${ref(p, it)}</div>`;
    body += ok ? confButtons() : `<button class="btn primary block" data-act="next">Next</button>`;
  } else if (x.kind === 'fact' && s.stage === 'options') {
    body += `<div class="card"><b>${esc(it.a)}</b><br>${ref(p, it)}</div>
      <p class="muted small">Did your answer match?</p>
      <div class="grid2"><button class="btn" data-act="self" data-ok="0">No, I missed it</button><button class="btn" data-act="self" data-ok="1">Yes, I had it</button></div>`;
  } else if (x.kind === 'fact' && s.stage === 'answered') {
    body += `<div class="card"><b>${esc(it.a)}</b><br>${ref(p, it)}</div>` + confButtons();
  }
  return head + `<div class="card">${body}</div>`;
}
function confButtons() {
  return `<p class="muted small">How sure were you?</p><div class="grid2">
    <button class="btn" data-act="conf" data-c="guessed">Guessed</button>
    <button class="btn" data-act="conf" data-c="unsure">Unsure</button>
    <button class="btn" data-act="conf" data-c="knew">Knew it</button></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b || !session) return;
  const s = session; const cur = s.queue[s.i]; if (!cur) return;
  const act = b.dataset.act;
  if (act === 'reveal') s.stage = 'options';
  else if (act === 'pick') { s.picked = +b.dataset.i; s.stage = 'answered'; if (s.picked !== cur.x.item.answer) grade(cur.k, false); }
  else if (act === 'self') { if (b.dataset.ok === '1') s.stage = 'answered'; else { grade(cur.k, false); next(); return; } }
  else if (act === 'conf') { grade(cur.k, true, b.dataset.c); s.right++; next(); return; }
  else if (act === 'next') { next(); return; }
  else return;
  $('#view').innerHTML = renderCard();
  function next() { s.i++; s.stage = 'think'; s.picked = null; $('#view').innerHTML = renderCard(); window.scrollTo(0, 0); }
});

/* ---------- search ---------- */
views.search = (_, params) => {
  const q = params.q || '';
  setTimeout(() => {
    const inp = $('#q'); if (!inp) return;
    inp.addEventListener('input', () => { history.replaceState(null, '', '#/search?q=' + encodeURIComponent(inp.value)); $('#results').innerHTML = searchResults(inp.value); });
    if (!q) inp.focus();
  });
  return `<h1>Search</h1><input id="q" type="search" placeholder="e.g. deductible, foreigner, co-insurance" value="${esc(q)}" autocomplete="off">
    <div id="results">${searchResults(q)}</div>`;
};
function searchResults(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(t => t.length > 1);
  if (!terms.length) return '<p class="muted">Searches notes, critical facts and quiz answers in every pack on this device.</p>';
  const hits = [];
  const test = s => { const l = s.toLowerCase(); return terms.every(t => l.includes(t)); };
  for (const p of packList()) {
    (p.notes || []).forEach(n => n.lines.forEach(l => { if (test(l.t + ' ' + n.title)) hits.push({ p, text: l.t, where: n.title, item: l, gap: l.gap }); }));
    (p.facts || []).forEach(f => { if (test(f.q + ' ' + f.a)) hits.push({ p, text: f.q + ' ' + f.a, where: 'Critical fact', item: f }); });
    (p.quiz || []).forEach(x => { const a = x.options[x.answer]; if (test(x.q + ' ' + a + ' ' + (x.explain || ''))) hits.push({ p, text: x.q + ' Answer: ' + a, where: 'Quiz', item: x }); });
    (p.gaps || []).forEach(g => { if (test(g.t)) hits.push({ p, text: g.t, where: 'Gap', item: g, gap: true }); });
  }
  if (!hits.length) return `<p class="muted">No matches for “${esc(q)}”.</p>`;
  const hl = s => { let h = esc(s); for (const t of terms) h = h.replace(new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>'); return h; };
  return `<p class="small muted">${hits.length} result${hits.length === 1 ? '' : 's'}</p>` + hits.slice(0, 60).map(h =>
    `<div class="card"><div class="small muted">${esc(h.p.product)} · ${esc(h.where)}</div>${h.gap ? '<span class="gap">GAP</span> ' : ''}${hl(h.text)} ${ref(h.p, h.item)}</div>`).join('');
}

/* ---------- manage: packs, sign-off, progress backup ---------- */
views.manage = () => {
  const list = packList();
  setTimeout(bindManage);
  return `<h1>Manage</h1>
  <h2>Lesson packs</h2>
  ${list.length ? list.map(p => { const c = checkedInfo(p); return `<div class="card">
    <div class="row spread"><b>${esc(p.product)}</b><span class="small muted">v${esc(p.packVersion)}</span></div>
    <div class="small muted">${allItems(p).length} cards · ${(p.gaps || []).length} gaps · ${mastery(p)}% mastered</div>
    <div class="banner ${c ? 'good' : 'warn'}">${c ? 'Checked by you on ' + esc(c.date) : 'Not yet checked'}</div>
    <div class="row">
      ${c ? '' : `<button class="btn" data-m="check" data-id="${esc(p.packId)}">I have checked this pack</button>`}
      <button class="btn" data-m="remove" data-id="${esc(p.packId)}">Remove</button>
    </div></div>`; }).join('') : '<p class="muted">No packs yet.</p>'}
  <label class="btn primary block">Import lesson pack (.json)<input type="file" id="packFile" accept=".json,application/json" hidden></label>
  <h2>Progress backup</h2>
  <p class="small muted">Progress stays on this device. Use one main device for quizzes. Last saved: ${esc(prog.updated ? prog.updated.replace('T', ' ').slice(0, 16) : 'never')}</p>
  <button class="btn block" data-m="export">Export progress file</button>
  <label class="btn block">Import progress file (replaces this device's progress)<input type="file" id="progFile" accept=".json,application/json" hidden></label>
  <h2>About</h2>
  <p class="small muted">App version ${APP_VERSION}. Works offline after the first visit. Keep a strong passcode and auto-lock on this device.</p>`;
};
const APP_VERSION = '0.1.0';
let pendingConfirm = null;
function bindManage() {
  const pf = $('#packFile'); if (!pf) return;
  pf.addEventListener('change', async () => {
    const f = pf.files[0]; if (!f) return;
    try {
      const p = JSON.parse(await f.text());
      const { errs } = validatePack(p);
      if (errs.length) { alertBox(errs.join(' ')); return; }
      const old = packs[p.packId];
      packs[p.packId] = p;
      if (!save(KEY_PACKS, packs)) return;
      route();
      alertBox(old ? `Updated ${p.product} to v${p.packVersion}. Progress kept for unchanged cards. Please check the new version.` : `Imported ${p.product} v${p.packVersion}.`, 'good');
    } catch (e) { alertBox('Could not read that file: ' + e.message); }
  });
  $('#progFile').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d || d.kind !== 'product-study-progress' || !d.progress || !d.progress.cards) throw new Error('not a progress file');
      if (pendingConfirm !== 'progress') { pendingConfirm = 'progress'; pendingFile = d; route(); alertBox(`This file was saved ${String(d.exported).slice(0, 16).replace('T', ' ')}. Choose the file again to replace this device's progress.`, 'warn'); return; }
      prog = d.progress; saveProg(); pendingConfirm = null; route(); alertBox('Progress imported.', 'good');
    } catch (e) { alertBox('Could not import progress: ' + e.message); }
  });
}
let pendingFile = null;
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  const id = b.dataset.id; const m = b.dataset.m;
  if (m === 'check') { const p = packs[id]; prog.checked[id] = { version: p.packVersion, date: dayStr(new Date()) }; saveProg(); route(); }
  if (m === 'remove') {
    if (pendingConfirm !== 'rm:' + id) { pendingConfirm = 'rm:' + id; b.textContent = 'Tap again to remove'; return; }
    delete packs[id]; save(KEY_PACKS, packs); pendingConfirm = null; route();
  }
  if (m === 'export') {
    const blob = new Blob([JSON.stringify({ kind: 'product-study-progress', exported: new Date().toISOString(), app: APP_VERSION, progress: prog }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'study-progress-' + dayStr(new Date()) + '.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
});

function notFound() { return `<h1>Not found</h1><p><a href="#/">Back to Today</a></p>`; }

/* ---------- router ---------- */
function route() {
  const [h, anchor] = location.hash.replace(/^#\/?/, '').split('#');
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  const name = parts[0] || 'home';
  const fn = views[name] || notFound;
  if (name !== 'manage') pendingConfirm = null;
  if (name !== 'review') session = null;
  $('#view').innerHTML = fn(parts[1], params);
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === (['search', 'manage'].includes(name) ? name : 'home')));
  const target = anchor && document.getElementById(anchor);
  if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
