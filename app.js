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
const dayStr = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function srcTitle(pack, srcId) { const s = (pack.sources || []).find(x => x.id === srcId); return s ? s.short || s.title : srcId; }
function ref(pack, item) { return item.p ? `<span class="ref">${esc(srcTitle(pack, item.src))}, p. ${esc(item.p)}</span>` : ''; }
function alertBox(msg, kind = 'bad') {
  const v = $('#view'); const b = document.createElement('div');
  b.className = 'banner ' + kind; b.textContent = msg; v.prepend(b); window.scrollTo(0, 0);
}
function cardKey(pack, id) { return pack.packId + ':' + id; }
function state(k) { return prog.cards[k] || { box: 0, due: null, streak: 0, seen: 0, right: 0, wrong: 0, lastWrong: null }; }
/* Riders sit inside their main plan's pack (pack.riders). Each rider has its own notes, facts, quiz and gaps. */
function riders(pack) { return Array.isArray(pack.riders) ? pack.riders : []; }
function unitItems(u, rider) {
  return [...(u.facts || []).map(f => ({ kind: 'fact', item: f, rider })), ...(u.quiz || []).map(q => ({ kind: 'quiz', item: q, rider }))];
}
function allItems(pack) { return [...unitItems(pack, null), ...riders(pack).flatMap(r => unitItems(r, r))]; }
function allFacts(pack) { return [...(pack.facts || []), ...riders(pack).flatMap(r => r.facts || [])]; }
function mastery(pack) {
  const items = allItems(pack); if (!items.length) return 0;
  const sum = items.reduce((a, x) => a + state(cardKey(pack, x.item.id)).box, 0);
  return Math.round(100 * sum / (items.length * MAX_BOX));
}
function factsDone(pack, unit) {
  const f = unit ? unit.facts || [] : allFacts(pack); return [f.filter(x => state(cardKey(pack, x.id)).streak >= 3).length, f.length];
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
  prog.cards[k] = s;
  prog.days = prog.days || []; const td = dayStr(today()); if (!prog.days.includes(td)) prog.days.push(td);
  saveProg();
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
  if (p.riders != null && !Array.isArray(p.riders)) errs.push('riders must be a list');
  for (const u of [p, ...(Array.isArray(p.riders) ? p.riders : [])]) {
    if (u !== p && (!u.id || !u.name)) bad.push('rider without id or name');
    (u.notes || []).forEach(n => (n.lines || []).forEach((l, i) => { if (!l.gap) need(l, 'note ' + n.id + ' line ' + (i + 1)); }));
    (u.facts || []).forEach(f => { need(f, 'fact'); if (!FACT_CATS.includes(f.cat)) bad.push('fact ' + f.id + ' bad category'); if (f.options && !f.options[f.answer]) bad.push('fact ' + f.id + ' answer'); });
    (u.quiz || []).forEach(q => { need(q, 'quiz'); if (!Array.isArray(q.options) || q.answer == null || !q.options[q.answer]) bad.push('quiz ' + q.id + ' answer'); });
    (u.gaps || []).forEach(g => { if (g.src && !srcIds.has(g.src)) bad.push('gap with unknown source'); });
  }
  const rids = riders(p).map(r => r.id); if (new Set(rids).size !== rids.length) bad.push('duplicate rider ids');
  const ids = allItems(p).map(x => x.item.id);
  if (new Set(ids).size !== ids.length) bad.push('duplicate card ids');
  if (bad.length) errs.push('Rejected: these items lack a valid source page or answer: ' + bad.slice(0, 8).join('; ') + (bad.length > 8 ? '…' : ''));
  return { errs };
}

/* ---------- views ---------- */
/* ---------- look and feel helpers ---------- */
/* Six content categories. A product joins one by its pack "category" (or name). */
const ICONS = {
  health: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/><path d="M5.5 12h3l1.5-3 2.5 6 1.5-3h4.5"/>',
  wealth: '<path d="M4 19h16"/><path d="M6 16l4-5 3 3 5-7"/><path d="M14 7h4v4"/>',
  life: '<path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9z"/><path d="M12 12v6a2 2 0 0 0 4 0"/>',
  retire: '<circle cx="12" cy="13" r="4"/><path d="M12 4v2M4.9 7.9l1.4 1.4M19.1 7.9l-1.4 1.4M3 17h18M6 20h12"/>',
  legacy: '<path d="M12 21v-7"/><path d="M12 14c-4 0-7-2.5-7-6a5 5 0 0 1 7-4.6A5 5 0 0 1 19 8c0 3.5-3 6-7 6z"/><path d="M9 21h6"/>',
  hnw: '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l3 16M15 4l-3 16"/>',
  other: '<path d="M4 6a2 2 0 0 1 2-2h12v16H6a2 2 0 0 1-2-2z"/><path d="M8 4v16"/>'
};
const CATS = [
  { id: 'health', name: 'Health Insurance', re: /health|hospital|accident|medical|shield/i, c: '#ff3d68', g1: '#ff3d68', g2: '#ff8a5c' },
  { id: 'wealth', name: 'Wealth Accumulation', re: /wealth|invest|endow|saving|accumulat/i, c: '#00b894', g1: '#00b894', g2: '#00d2ff' },
  { id: 'life', name: 'Life Insurance', re: /\blife\b|term|whole life|protection/i, c: '#6c4cff', g1: '#6c4cff', g2: '#b06bff' },
  { id: 'retire', name: 'Retirement', re: /retire|annuit|income/i, c: '#ff8a00', g1: '#ff8a00', g2: '#ffd200' },
  { id: 'legacy', name: 'Legacy', re: /legacy|estate|wealth transfer/i, c: '#0ea5e9', g1: '#2563eb', g2: '#22d3ee' },
  { id: 'hnw', name: 'High Net Worth', re: /high net|hnw|prestige|index universal|\biul\b/i, c: '#b8860b', g1: '#3b1d6e', g2: '#d4a017' }
];
const OTHER = { id: 'other', name: 'Other', c: '#3a86ff', g1: '#3a86ff', g2: '#8b5cf6' };
function catOf(p) {
  const order = ['hnw', 'legacy', 'retire', 'health', 'wealth', 'life']; // most specific first
  for (const id of order) { const c = CATS.find(x => x.id === id); if (c.re.test(p.category || '')) return c; }
  for (const id of order) { const c = CATS.find(x => x.id === id); if (c.re.test(p.product || '')) return c; }
  return OTHER;
}
function catVar(p) { return catOf(p).c; }
function catStyle(p) { const c = p.id ? p : catOf(p); return `--cat:${c.c};--cg1:${c.g1};--cg2:${c.g2}`; }
function catIcon(p, size = 24) { const c = p.id ? p : catOf(p); return `<svg class="cicon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[c.id]}</svg>`; }
function ring(pct, size = 64, stroke = 7, label) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${pct}%">
    <circle class="bgc" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/>
    <circle class="fg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" style="--c:${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-size="${size * 0.26}">${label != null ? label : pct + '%'}</text></svg>`;
}
function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }
function streak() {
  const days = new Set(prog.days || []); let n = 0; let d = today();
  if (!days.has(dayStr(d))) d = addDays(d, -1);
  while (days.has(dayStr(d))) { n++; d = addDays(d, -1); }
  return n;
}
function overall() {
  const list = packList(); if (!list.length) return 0;
  return Math.round(list.reduce((a, p) => a + mastery(p), 0) / list.length);
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'confetti';
  const cols = ['#6a4fe0', '#14936b', '#f59e0b', '#e11d48', '#3b82f6'];
  for (let i = 0; i < 60; i++) {
    const e = document.createElement('i');
    e.style.left = Math.random() * 100 + 'vw'; e.style.background = cols[i % cols.length];
    e.style.animationDelay = Math.random() * .5 + 's'; e.style.animationDuration = 1.2 + Math.random() * 1.2 + 's';
    box.appendChild(e);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 3000);
}
const backLink = (href, label) => `<a class="back" href="${href}">‹ ${esc(label)}</a>`;

/* ---------- views ---------- */
const views = {};

views.home = () => {
  const list = packList();
  if (!list.length) {
    return `<div class="hero"><div class="eyebrow">${greeting()}</div><h1>Let's get you set up</h1>
      <div class="sub">Import a checked lesson pack to start studying offline.</div></div>
      <a class="btn primary block" href="#/manage">Import a lesson pack</a>`;
  }
  const start = new Date(STUDY_START + 'T00:00:00'); const t = today();
  const dayN = Math.round((t - start) / 864e5) + 1;
  const dayLine = dayN >= 1 && dayN <= STUDY_DAYS ? `Study day ${dayN} of ${STUDY_DAYS}` :
    dayN < 1 ? `${1 - dayN} day${1 - dayN === 1 ? '' : 's'} until your study window` : 'Keep-up review: 15 to 20 minutes';
  let due = 0, fresh = 0; const mistakes = [];
  const recent = dayStr(addDays(t, -3));
  for (const p of list) for (const x of allItems(p)) {
    const k = cardKey(p, x.item.id);
    if (isDue(k)) due++; if (isNew(k)) fresh++;
    const s = prog.cards[k]; if (s && s.lastWrong && s.lastWrong >= recent) mistakes.push({ p, x });
  }
  const st = streak();
  const step = (href, g, icon, title, sub, mins) => `<a class="rtile ${g}" href="${href}"><div class="rt-top"><span class="rt-ico">${icon}</span><span class="rt-min">${mins}</span></div>
    <b>${title}</b><span>${sub}</span></a>`;
  return `<div class="hero">
    <div class="ring-wrap">${ring(overall(), 76, 8)}</div>
    <div class="eyebrow">${greeting()}, Jav</div>
    <h1>Today's plan</h1><div class="sub">${dayLine} · about 2 hours</div>
    <div class="hero-stats">
      <div class="stat"><b>🔥 ${st}</b><span>day streak</span></div>
      <div class="stat"><b data-count="${due}">${due}</b><span>due now</span></div>
      <div class="stat"><b data-count="${fresh}">${fresh}</b><span>not yet seen</span></div>
    </div></div>
  <h2>Your routine</h2>
  <div class="rgrid">
  ${step('#/review', 'g1', '🧠', '1 · Recall', due ? `${due} card${due === 1 ? '' : 's'} due` : 'All caught up', '20 min')}
  ${step(list.length === 1 ? '#/notes/' + encodeURIComponent(list[0].packId) : '#/products', 'g2', '📖', '2 · Learn', 'Summary notes', '60 min')}
  ${step('#/review?new=1', 'g3', '🎯', '3 · Quiz', fresh ? `${fresh} new` : 'All seen', '30 min')}
  ${step('#/#mistakes', 'g4', '🔁', '4 · Mistakes', mistakes.length ? `${mistakes.length} to review` : 'None lately', '10 min')}
  </div>
  <h2>Your products</h2>
  ${list.map(productTile).join('')}
  <h2 id="mistakes">Recent mistakes</h2>
  ${mistakes.length ? mistakes.slice(0, 12).map(m => `<div class="card"><div class="eyebrow">${esc(m.p.product)}${m.x.rider ? ' · ' + esc(m.x.rider.name) : ''}</div><div style="margin:4px 0 6px;font-weight:600">${esc(m.x.item.q)}</div>
     <div class="answer" style="font-size:16px">${esc(answerText(m.x))}</div><div style="margin-top:8px">${ref(m.p, m.x.item)}</div></div>`).join('')
    : '<div class="card flat muted">No mistakes in the last 3 days. Keep it up.</div>'}`;
};
function productTile(p) {
  const [fd, ft] = factsDone(p); const c = catOf(p);
  return `<a class="card ptile" style="${catStyle(c)}" href="#/product/${encodeURIComponent(p.packId)}">
    <div class="pt-ico">${catIcon(c, 28)}</div>
    <div class="meta"><span class="cat-badge">${esc(c.name)}</span><b>${esc(p.product)}</b>
    <span class="small muted">${riders(p).length ? riders(p).length + ' rider' + (riders(p).length === 1 ? '' : 's') + ' · ' : ''}${fd} of ${ft} critical facts · v${esc(p.packVersion)}${checkedInfo(p) ? '' : ' · not checked'}</span></div>
    ${ring(mastery(p), 56, 6)}</a>`;
}
function answerText(x) { return Array.isArray(x.item.options) ? x.item.options[x.item.answer] : x.item.a; }

views.products = () => {
  const list = packList();
  const groups = CATS.concat(list.some(p => catOf(p) === OTHER) ? [OTHER] : []);
  return `<div class="eyebrow">Library</div><h1>Products</h1>
    <div class="catgrid">${groups.map(c => { const n = list.filter(p => catOf(p) === c).length;
      return `<a class="catcard" style="${catStyle(c)}" href="#/products#cat-${c.id}"><div class="cc-ico">${catIcon(c, 30)}</div><b>${esc(c.name)}</b><span>${n ? n + ' product' + (n === 1 ? '' : 's') : 'Coming soon'}</span></a>`; }).join('')}</div>
    ${groups.map(c => { const ps = list.filter(p => catOf(p) === c); if (!ps.length) return '';
      return `<h2 id="cat-${c.id}" class="cat-h" style="${catStyle(c)}">${catIcon(c, 22)} ${esc(c.name)}</h2>${ps.map(productTile).join('')}`; }).join('')}
    ${list.length ? '' : '<div class="card flat">No packs yet. <a href="#/manage">Import one</a>.</div>'}`;
};

views.product = (id) => {
  const p = packs[id]; if (!p) return notFound();
  const [fd, ft] = factsDone(p);
  const gaps = p.gaps || [];
  const e = encodeURIComponent(id);
  const c = catOf(p);
  return `<div style="${catStyle(c)}">${backLink('#/products', 'Products')}
  <div class="cat-hero"><div class="ch-ico">${catIcon(c, 44)}</div><div class="eyebrow">${esc(c.name)}</div>
  <h1>${esc(p.product)}</h1><div class="sub">${esc(p.insurer || '')} · Pack v${esc(p.packVersion)}</div></div>
  ${checkBanner(p)}
  <div class="card row" style="flex-wrap:nowrap">${ring(mastery(p), 84, 9)}
    <div style="flex:1"><b>Mastery</b><div class="small muted" style="margin-bottom:8px">Critical facts known: ${fd} of ${ft}</div>
    <div class="bar"><span style="width:${ft ? Math.round(100 * fd / ft) : 0}%"></span></div></div></div>
  <div class="grid2">
    <a class="btn tile-btn cg" href="#/notes/${e}"><span class="ti">📖</span>Summary notes<small>${(p.notes || []).length} topics</small></a>
    <a class="btn tile-btn cg2" href="#/facts/${e}"><span class="ti">🛡️</span>Critical facts<small>${ft} must-knows</small></a>
    <a class="btn tile-btn cg3" href="#/review?pack=${e}"><span class="ti">🎯</span>Quiz<small>${allItems(p).length} cards</small></a>
    <a class="btn tile-btn cg4" href="#/notes/${e}#gaps"><span class="ti">⚠️</span>Open gaps<small>${gaps.length + riders(p).reduce((a, r) => a + (r.gaps || []).length, 0)} flagged</small></a>
  </div>
  ${relatedHtml(p)}
  ${riders(p).length ? `<h2>Riders</h2><p class="small muted" style="margin-top:-6px">Optional add-ons to ${esc(p.product)}. Each has its own notes, must-knows and quiz.</p>
    ${riders(p).map(r => riderTile(p, r)).join('')}` : ''}
  ${p.scope ? `<div class="banner warn"><span>ℹ︎</span><span>${esc(p.scope)}</span></div>` : ''}
  <h2>Sources</h2>
  ${(p.sources || []).map(s => `<div class="card flat"><b>${esc(s.title)}</b><div class="small muted">${esc([s.version, s.date, s.pages ? s.pages + ' pages' : '', s.pageNote].filter(Boolean).join(' · '))}</div></div>`).join('')}
  </div>`;
};

/* pack.related: [{ packId, product, note }] links one product to another, e.g. a supplementary plan to its base plan. */
function relatedHtml(p) {
  const rel = Array.isArray(p.related) ? p.related : []; if (!rel.length) return '';
  return `<h2>Linked plans</h2>${rel.map(x => { const t = packs[x.packId];
    return t ? `<a class="card flat linked" href="#/product/${encodeURIComponent(x.packId)}"><b>🔗 ${esc(t.product)}</b><div class="small muted">${esc(x.note || '')}</div></a>`
             : `<div class="card flat"><b>🔗 ${esc(x.product || x.packId)}</b><div class="small muted">${esc(x.note || '')} Import its pack to open it from here.</div></div>`; }).join('')}`;
}
function riderTile(p, r) {
  const [fd, ft] = factsDone(p, r);
  const items = unitItems(r, r); const pct = items.length ? Math.round(100 * items.reduce((a, x) => a + state(cardKey(p, x.item.id)).box, 0) / (items.length * MAX_BOX)) : 0;
  return `<a class="card ptile rtile-sub" href="#/rider/${encodeURIComponent(p.packId)}?r=${encodeURIComponent(r.id)}">
    <div class="pt-ico">🧩</div><div class="meta"><span class="cat-badge">Rider</span><b>${esc(r.name)}</b>
    <span class="small muted">${(r.notes || []).length} topics · ${fd} of ${ft} critical facts · ${items.length} cards</span></div>${ring(pct, 52, 6)}</a>`;
}
function notesHtml(p, notes, base) {
  return `<nav class="toc">${notes.map(n => `<a href="${base}#n-${esc(n.id)}">${esc(n.title)}</a>`).join('')}<a href="${base}#gaps">Gaps</a></nav>
  ${notes.map(n => `<section class="card" id="n-${esc(n.id)}"><h3>${esc(n.title)}</h3><ul class="notes">
    ${n.lines.map(l => l.gap ? `<li><span class="gap">GAP</span> ${esc(l.t)}</li>` : `<li>${esc(l.t)} ${ref(p, l)}</li>`).join('')}
    </ul>${n.table ? tableHtml(p, n.table) : ''}</section>`).join('')}`;
}
function gapsHtml(p, gaps) {
  return `<h2 id="gaps">Open gaps and flags</h2>
  ${gaps.length ? gaps.map(g => `<div class="banner warn"><span class="gap">GAP</span><span class="reading">${esc(g.t)} ${ref(p, g)}</span></div>`).join('') : '<p class="muted">None recorded.</p>'}`;
}
function factRows(p, facts) {
  return FACT_CATS.map(cat => {
    const fs = facts.filter(f => f.cat === cat);
    if (!fs.length) return `<div class="fact-row"><div class="name">${CAT_ICON[cat]} ${cap(cat)}<small><span class="gap">GAP</span> none yet</small></div></div>`;
    const known = fs.filter(f => state(cardKey(p, f.id)).streak >= 3).length;
    const pips = fs.map(f => { const s = Math.min(3, state(cardKey(p, f.id)).streak); return `<span class="pip ${s ? 'p' + s : ''}"></span>`; }).join('');
    return `<div class="fact-row"><div class="name">${CAT_ICON[cat]} ${cap(cat)}<small>${known} of ${fs.length} known</small></div><div class="pips">${pips}</div></div>`;
  }).join('');
}
views.rider = (id, params) => {
  const p = packs[id]; if (!p) return notFound();
  const r = riders(p).find(x => x.id === params.r); if (!r) return notFound();
  const [fd, ft] = factsDone(p, r);
  const e = encodeURIComponent(id), re = encodeURIComponent(r.id);
  const base = `#/rider/${e}?r=${re}`;
  return `<div style="${catStyle(p)}">${backLink('#/product/' + e, p.product)}
  <div class="cat-hero"><div class="ch-ico">🧩</div><div class="eyebrow">Rider of ${esc(p.product)}</div>
  <h1>${esc(r.name)}</h1>${r.summary ? `<div class="sub">${esc(r.summary)}</div>` : ''}</div>
  ${checkBanner(p)}
  <div class="grid2">
    <a class="btn tile-btn cg3" href="#/review?pack=${e}&rider=${re}"><span class="ti">🎯</span>Quiz this rider<small>${unitItems(r, r).length} cards</small></a>
    <a class="btn tile-btn cg2" href="#/review?pack=${e}&rider=${re}&facts=1"><span class="ti">🛡️</span>Drill must-knows<small>${fd} of ${ft} known</small></a>
  </div>
  ${r.scope ? `<div class="banner warn"><span>ℹ︎</span><span>${esc(r.scope)}</span></div>` : ''}
  <div class="eyebrow cat-eb" style="margin-top:18px">📖 Summary notes</div>
  ${notesHtml(p, r.notes || [], base)}
  <h2>Must-knows</h2><div class="card">${factRows(p, r.facts || [])}</div>
  ${gapsHtml(p, r.gaps || [])}</div>`;
};
views.notes = (id) => {
  const p = packs[id]; if (!p) return notFound();
  const gaps = p.gaps || [];
  return `<div style="${catStyle(p)}">${backLink('#/product/' + encodeURIComponent(id), p.product)}
  <div class="eyebrow cat-eb">${catIcon(p, 16)} Summary notes</div><h1>${esc(p.product)}</h1>${checkBanner(p)}
  ${notesHtml(p, p.notes || [], '#/notes/' + encodeURIComponent(id))}
  ${riders(p).length ? `<h2>Riders</h2>${riders(p).map(r => riderTile(p, r)).join('')}` : ''}
  ${gapsHtml(p, gaps)}
  <a class="btn primary block" href="#/review?pack=${encodeURIComponent(id)}">Test yourself on this product</a></div>`;
};
function tableHtml(p, t) {
  return `<div class="scroll"><table><thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
    ${t.rows.map(r => `<tr>${r.map((c, i) => i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div><div>${ref(p, t)}</div>`;
}

const CAT_ICON = { exclusions: '🚫', charges: '💲', guarantees: '✅', risks: '⚠️' };
views.facts = (id) => {
  const p = packs[id]; if (!p) return notFound();
  const [fd, ft] = factsDone(p);
  const rows = factRows(p, p.facts || []) + riders(p).map(r => `<div class="eyebrow" style="margin:14px 0 4px">🧩 ${esc(r.name)}</div>${factRows(p, r.facts || [])}`).join('');
  return `<div style="${catStyle(p)}">${backLink('#/product/' + encodeURIComponent(id), p.product)}
  <div class="eyebrow cat-eb">${catIcon(p, 16)} Critical facts</div><h1>Must-knows</h1>
  <p class="muted">A fact counts as known after 3 right answers in a row. Each square is one fact.</p>
  <div class="card row" style="flex-wrap:nowrap">${ring(ft ? Math.round(100 * fd / ft) : 0, 70, 8, `${fd}/${ft}`)}<div><b>${fd} of ${ft} known</b><div class="small muted">Exclusions, charges, guarantees and risks${riders(p).length ? ', main plan and riders' : ''}</div></div></div>
  <div class="card">${rows}</div>
  <a class="btn primary block" href="#/review?pack=${encodeURIComponent(id)}&facts=1">Drill critical facts</a></div>`;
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
      if (params.rider && (!x.rider || x.rider.id !== params.rider)) continue;
      const k = cardKey(p, x.item.id);
      const pick = params.pack ? (params.facts ? state(k).streak < 3 || isDue(k) : true)
                 : params.new ? isNew(k) : isDue(k);
      if (pick) { const ord = Array.isArray(x.item.options) ? x.item.options.map((_, i) => i).sort(() => Math.random() - .5) : []; queue.push({ p, x, k, ord }); }
    }
  }
  for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
  return { queue: queue.slice(0, 40), i: 0, right: 0, stage: 'think', picked: null };
}
views.review = (_, params) => { session = buildSession(params); return renderCard(); };
function renderCard() {
  const s = session;
  if (!s.queue.length) return `<div class="card done"><div style="font-size:52px">🌿</div><h1>All caught up</h1>
    <p class="muted">Nothing is due right now. Read some notes or try new questions.</p>
    <a class="btn primary block" href="#/review?new=1">Try new questions</a><a class="btn block ghost" href="#/">Back to Today</a></div>`;
  if (s.i >= s.queue.length) {
    const pct = Math.round(100 * s.right / s.queue.length);
    if (pct >= 70) setTimeout(confetti, 50);
    return `<div class="card done">${ring(pct, 120, 12)}<h1>${pct >= 90 ? 'Outstanding!' : pct >= 70 ? 'Great session' : pct >= 40 ? 'Good effort' : 'Keep going'}</h1>
      <p class="muted">${s.right} of ${s.queue.length} right. Missed cards will come back sooner.</p>
      <a class="btn primary block" href="#/">Back to Today</a></div>`;
  }
  const { p, x, ord } = s.queue[s.i]; const it = x.item;
  const mcq = Array.isArray(it.options) && it.options[it.answer] != null;
  if (s.stage === 'think' && mcq) s.stage = 'options';
  const pct = Math.round(100 * s.i / s.queue.length);
  let body = `${x.rider ? `<div class="small muted" style="margin-bottom:4px">🧩 Rider: ${esc(x.rider.name)}</div>` : ''}<div class="row spread"><span class="cat-badge" style="${catStyle(p)}">${esc(p.product)}</span>
    <span class="chip">${x.kind === 'fact' ? CAT_ICON[it.cat] + ' ' + esc(cap(it.cat)) : 'Quiz'}</span></div>
    <h2>${esc(it.q)}</h2>`;
  if (s.stage === 'think') {
    body += `<div class="think">💭 Answer in your head first</div><button class="btn primary block" data-act="reveal">${'Show answer'}</button>`;
  } else if (mcq && s.stage === 'options') {
    body += ord.map((i, n) => `<button class="opt" data-act="pick" data-i="${i}"><span class="lt">${String.fromCharCode(65 + n)}</span>${esc(it.options[i])}</button>`).join('');
  } else if (mcq && s.stage === 'answered') {
    const ok = s.picked === it.answer;
    body += ord.map((i, n) => `<div class="opt ${i === it.answer ? 'right' : i === s.picked ? 'wrong' : 'dim'}"><span class="lt">${String.fromCharCode(65 + n)}</span>${esc(it.options[i])}</div>`).join('');
    body += `<div class="feedback ${ok ? 'good' : 'bad'}">${ok ? '✓ Correct' : '✗ Not quite'}</div><p style="margin:4px 0 8px">${esc(it.explain || '')}</p>${ref(p, it)}`;
    body += ok ? confButtons() : `<button class="btn primary block" data-act="next">Next</button>`;
  } else if (!mcq && s.stage === 'options') {
    body += `<div class="answer">${esc(it.a)}</div><div style="margin:8px 0 14px">${ref(p, it)}</div>
      <p class="muted small" style="text-align:center">Did your answer match?</p>
      <div class="grid2"><button class="btn" data-act="self" data-ok="0">✗ Missed it</button><button class="btn primary" data-act="self" data-ok="1">✓ Got it</button></div>`;
  } else if (!mcq && s.stage === 'answered') {
    body += `<div class="answer">${esc(it.a)}</div><div style="margin:8px 0">${ref(p, it)}</div>` + confButtons();
  }
  return `<div class="qtop"><a href="#/" aria-label="Close">✕</a><div class="bar"><span style="width:${pct}%"></span></div>
    <span class="small muted">${s.i + 1}/${s.queue.length}</span></div><div class="card qcard">${body}</div>`;
}
function confButtons() {
  return `<p class="muted small" style="text-align:center;margin:16px 0 8px">How sure were you?</p><div class="conf">
    <button class="btn" data-act="conf" data-c="guessed"><i>🎲</i>Guessed</button>
    <button class="btn" data-act="conf" data-c="unsure"><i>🤔</i>Unsure</button>
    <button class="btn" data-act="conf" data-c="knew"><i>💪</i>Knew it</button></div>`;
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
  function next() { s.i++; s.stage = 'think'; s.picked = null; $('#view').innerHTML = renderCard(); const q = $('.qcard'); if (q) q.classList.add('slide'); window.scrollTo(0, 0); }
});

/* ---------- search ---------- */
views.search = (_, params) => {
  const q = params.q || '';
  setTimeout(() => {
    const inp = $('#q'); if (!inp) return;
    inp.addEventListener('input', () => { history.replaceState(null, '', '#/search?q=' + encodeURIComponent(inp.value)); $('#results').innerHTML = searchResults(inp.value); });
  });
  const ideas = ['deductible', 'co-insurance', 'foreigner', 'pregnancy', 'overseas', 'grace period'];
  return `<div class="eyebrow">Find anything</div><h1>Search</h1>
    <div class="searchbox"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>
    <input id="q" type="search" placeholder="Search notes, facts and answers" value="${esc(q)}" autocomplete="off"></div>
    <div id="results">${searchResults(q)}</div>
    ${q ? '' : `<div class="chips">${ideas.map(t => `<a class="chip" href="#/search?q=${encodeURIComponent(t)}">${t}</a>`).join('')}</div>`}`;
};
function searchResults(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(t => t.length > 1);
  if (!terms.length) return '<p class="muted small">Works offline across every pack on this device. Try:</p>';
  const hits = [];
  const test = s => { const l = s.toLowerCase(); return terms.every(t => l.includes(t)); };
  for (const p of packList()) for (const u of [p, ...riders(p)]) {
    const pre = u === p ? '' : u.name + ' · ';
    (u.notes || []).forEach(n => n.lines.forEach(l => { if (test(l.t + ' ' + n.title + ' ' + pre)) hits.push({ p, text: l.t, where: pre + n.title, item: l, gap: l.gap }); }));
    (u.facts || []).forEach(f => { if (test(f.q + ' ' + f.a + ' ' + pre)) hits.push({ p, text: f.q + ' ' + f.a, where: pre + 'Critical fact', item: f }); });
    (u.quiz || []).forEach(x => { const a = x.options[x.answer]; if (test(x.q + ' ' + a + ' ' + (x.explain || '') + ' ' + pre)) hits.push({ p, text: x.q + ' Answer: ' + a, where: pre + 'Quiz', item: x }); });
    (u.gaps || []).forEach(g => { if (test(g.t + ' ' + pre)) hits.push({ p, text: g.t, where: pre + 'Gap', item: g, gap: true }); });
  }
  if (!hits.length) return `<div class="card flat muted">No matches for “${esc(q)}”.</div>`;
  const hl = s => { let h = esc(s); for (const t of terms) h = h.replace(new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>'); return h; };
  return `<p class="small muted">${hits.length} result${hits.length === 1 ? '' : 's'}</p>` + hits.slice(0, 60).map(h =>
    `<div class="card" style="${catStyle(h.p)}"><div class="row spread"><span class="cat-badge">${esc(h.p.product)}</span><span class="small muted">${esc(h.where)}</span></div>
     <div style="margin-top:6px">${h.gap ? '<span class="gap">GAP</span> ' : ''}${hl(h.text)} ${ref(h.p, h.item)}</div></div>`).join('');
}

/* ---------- manage ---------- */
views.manage = () => {
  const list = packList();
  setTimeout(bindManage);
  return `<div class="eyebrow">Settings</div><h1>Manage</h1>
  <h2>Lesson packs</h2>
  ${list.map(p => { const c = checkedInfo(p); return `<div class="card" style="${catStyle(p)}">
    <div class="row spread"><div><span class="cat-badge">${esc(catOf(p).name)}</span><div style="font-weight:700;font-size:18px">${esc(p.product)}</div>
    <div class="small muted">v${esc(p.packVersion)} · ${riders(p).length ? riders(p).length + ' riders · ' : ''}${allItems(p).length} cards · ${(p.gaps || []).length + riders(p).reduce((a, r) => a + (r.gaps || []).length, 0)} gaps</div></div>${ring(mastery(p), 52, 6)}</div>
    <div class="banner ${c ? 'good' : 'warn'}">${c ? '✓ Checked by you on ' + esc(c.date) : '⚠︎ Not yet checked against the source'}</div>
    <div class="row">
      ${c ? '' : `<button class="btn primary" data-m="check" data-id="${esc(p.packId)}">I have checked this pack</button>`}
      <button class="btn ghost" data-m="remove" data-id="${esc(p.packId)}">Remove</button>
    </div></div>`; }).join('') || '<div class="card flat muted">No packs yet.</div>'}
  <label class="btn primary block">＋ Import lesson pack (.json)<input type="file" id="packFile" accept=".json,application/json" hidden></label>
  <h2>Progress backup</h2>
  <div class="card"><p class="small muted" style="margin-top:0">Progress stays on this device. Use one main device for quizzes. Last saved: ${esc(prog.updated ? prog.updated.replace('T', ' ').slice(0, 16) : 'never')}</p>
  <button class="btn block" data-m="export">⬇︎ Export progress file</button>
  <label class="btn block ghost">⬆︎ Import progress file (replaces this device's progress)<input type="file" id="progFile" accept=".json,application/json" hidden></label></div>
  <h2>About</h2>
  <p class="small muted">App version ${APP_VERSION}. Works offline after the first visit. Keep a strong passcode and auto-lock on this device.</p>`;
};
const APP_VERSION = '0.6.0';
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

/* ---------- motion ---------- */
function animateIn() {
  const els = document.querySelectorAll('#view .card, #view .rtile, #view .tile-btn, #view .catcard, #view .cat-hero, #view .hero, #view h2');
  els.forEach((el, i) => { el.style.setProperty('--i', Math.min(i, 14)); el.classList.add('rise'); });
  document.querySelectorAll('#view [data-count]').forEach(el => {
    const to = +el.dataset.count; if (!to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now(); const tick = t => { const k = Math.min(1, (t - t0) / 700); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
    el.textContent = '0'; requestAnimationFrame(tick);
  });
}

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
  animateIn();
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === (['search', 'manage'].includes(name) ? name : ['products', 'product', 'notes', 'facts', 'rider'].includes(name) ? 'products' : 'home')));
  const target = anchor && document.getElementById(anchor);
  if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  });
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
