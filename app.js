'use strict';
const $ = s => document.querySelector(s);
let DATA = null, pinById = {}, currentFloor = 'main', highlightPin = null;
let selectedBook = null, lastView = 'search';
let cur = null; // current in-app history state (see navigation below)

const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const esc = s => (s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function decrypt(code) {
  const blob = await (await fetch('data.enc.json')).json();
  const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64(blob.salt), iterations: blob.iter, hash: 'SHA-256' },
    keyMat, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(blob.iv) }, key, b64(blob.data));
  return JSON.parse(new TextDecoder().decode(pt));
}

async function unlock(code, remember) {
  DATA = await decrypt(code.trim().toLowerCase());
  pinById = Object.fromEntries(DATA.pins.map(p => [p.id, p]));
  DATA.books.forEach((b, i) => b.i = i);
  if (remember) localStorage.setItem('fbf-code', code.trim().toLowerCase());
  $('#gate').hidden = true; $('#app').hidden = false;
  $('#stats').textContent =
    `${DATA.total.toLocaleString()} books cataloged · ${DATA.pins.length} shelves & stacks` +
    (DATA.unreadable ? ` · ${DATA.unreadable} spines too thin to read` : '');
  buildRoomFilter(); buildPinList();
  cur = baseState({ d: 0 });
  history.replaceState(cur, '', '#search');
  applyState(cur);
}

$('#gateForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('#gateError').hidden = true;
  try { await unlock($('#codeInput').value, true); }
  catch { $('#gateError').hidden = false; }
});
const saved = localStorage.getItem('fbf-code');
if (saved) unlock(saved, false).catch(() => localStorage.removeItem('fbf-code'));

// --- navigation: every in-app view gets a history entry, so browser /
// Android gesture back steps through the app and only exits at the root ---
function baseState(over) {
  return Object.assign({ fbf: 1, view: 'search', tab: 'search', floor: currentFloor,
    pin: highlightPin, book: selectedBook ? selectedBook.i : null,
    q: $('#searchInput').value, room: $('#roomFilter').value, d: 0 }, over || {});
}
const stateKey = s => { const { d, ...rest } = s; return JSON.stringify(rest); };
function navigate(over) {
  if (!DATA) return;
  const next = baseState(over);
  if (cur && stateKey(next) === stateKey(cur)) { applyState(cur); return; }
  next.d = (cur ? cur.d : 0) + 1;
  cur = next;
  history.pushState(next, '', '#' + next.view);
  applyState(next);
}
function replaceCur(over) {
  if (!cur) return;
  cur = Object.assign({}, cur, over);
  history.replaceState(cur, '', '#' + cur.view);
}
window.addEventListener('popstate', e => {
  if (!DATA) return;
  if (e.state && e.state.fbf) { cur = e.state; applyState(cur, { fromHistory: true }); }
  else { // an entry from before unlock: treat as the app root, don't exit
    cur = baseState({ view: 'search', tab: 'search', pin: null, book: null, d: 0 });
    history.replaceState(cur, '', '#search');
    applyState(cur, { fromHistory: true });
  }
});
function applyState(s, opts) {
  opts = opts || {};
  selectedBook = s.book != null ? DATA.books[s.book] : null;
  highlightPin = s.pin;
  currentFloor = s.floor || 'main';
  lastView = s.tab || 'search';
  document.querySelectorAll('.tab').forEach(x =>
    x.classList.toggle('active', x.dataset.view === lastView));
  document.querySelectorAll('.floorBtn').forEach(x =>
    x.classList.toggle('active', x.dataset.floor === currentFloor));
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + s.view);
  if (s.view === 'search') {
    if ($('#searchInput').value !== (s.q || '')) $('#searchInput').value = s.q || '';
    $('#roomFilter').value = s.room || '';
    runSearch();
  } else if (s.view === 'plan') {
    renderPlan();
    if (selectedBook && highlightPin && selectedBook.p === highlightPin) {
      $('#planCaption').textContent =
        `${selectedBook.t} is at the blinking pin — tap it to see the shelf.`;
      $('#planBooks').innerHTML =
        `<h3>${esc(pinById[highlightPin].room)} — ${esc(pinById[highlightPin].furniture)}</h3>`;
      if (!opts.fromHistory)
        $('#planWrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      $('#planCaption').textContent =
        'Schematic only — not to scale. Tap a pin to see what\'s there.';
      $('#planBooks').innerHTML = '';
    }
  } else if (s.view === 'shelf') {
    showShelf(s.pin, selectedBook && selectedBook.p === s.pin ? selectedBook : null);
  }
  if (!opts.fromHistory && s.view !== 'shelf' && s.view !== 'plan')
    window.scrollTo({ top: 0 });
}

// --- tabs ---
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  const v = t.dataset.view;
  if (cur && cur.view === v) return;
  navigate(v === 'plan'
    ? { view: v, tab: v, pin: null, book: null }
    : { view: v, tab: v });
}));

// --- search ---
function buildRoomFilter() {
  const rooms = [...new Set(DATA.pins.map(p => p.room))];
  $('#roomFilter').innerHTML = '<option value="">All rooms</option>' +
    rooms.map(r => `<option>${esc(r)}</option>`).join('');
}
function bookCard(b) {
  const p = pinById[b.p];
  const conf = b.c && b.c !== 'high' ? `<span class="conf">${esc(b.c)} confidence</span>` : '';
  return `<article class="book">${conf}<h3>${esc(b.t)}</h3>
    ${b.a ? `<div class="author">${esc(b.a)}</div>` : ''}
    <div class="where">${esc(p.room)} — ${esc(p.furniture)}</div>
    ${b.pos ? `<div class="pos">${esc(b.pos)}</div>` : ''}
    <button class="show-plan" data-pin="${p.id}" data-book="${b.i}">Show on floor plan</button>
    <button class="show-shelf" data-book="${b.i}">Show on shelf</button></article>`;
}
function runSearch() {
  const q = norm($('#searchInput').value.trim());
  const room = $('#roomFilter').value;
  let hits = DATA.books.filter(b =>
    (!room || pinById[b.p].room === room) &&
    (!q || norm(b.t).includes(q) || norm(b.a).includes(q)));
  hits.sort((x, y) => x.t.localeCompare(y.t));
  const shown = hits.slice(0, 200);
  $('#resultCount').textContent = q || room
    ? `${hits.length} match${hits.length === 1 ? '' : 'es'}${hits.length > 200 ? ' (showing first 200)' : ''}`
    : 'Start typing, or browse the shelves.';
  $('#results').innerHTML = (q || room) ? shown.map(bookCard).join('') : '';
  wireBookButtons($('#results'));
}
let qTimer = null;
$('#searchInput').addEventListener('input', () => {
  runSearch();
  clearTimeout(qTimer);
  qTimer = setTimeout(() => replaceCur({ q: $('#searchInput').value }), 300);
});
$('#roomFilter').addEventListener('change', () => {
  runSearch();
  replaceCur({ room: $('#roomFilter').value, q: $('#searchInput').value });
});
function wireBookButtons(root) {
  root.querySelectorAll('.show-plan').forEach(btn => btn.addEventListener('click', () => {
    const b = DATA.books[+btn.dataset.book];
    navigate({ view: 'plan', tab: 'plan', pin: btn.dataset.pin, book: b.i,
               floor: pinById[btn.dataset.pin].floor });
  }));
  root.querySelectorAll('.show-shelf').forEach(btn => btn.addEventListener('click', () => {
    const b = DATA.books[+btn.dataset.book];
    navigate({ view: 'shelf', tab: cur ? cur.tab : 'search', pin: b.p, book: b.i,
               floor: pinById[b.p].floor });
  }));
}

// --- browse ---
function buildPinList() {
  const byFloor = f => DATA.pins.filter(p => p.floor === f);
  const card = p => `<button class="pin-card" data-pin="${p.id}">
      <span><strong>${esc(p.furniture)}</strong><br><span class="room">${esc(p.room)}</span></span>
      <span class="count">${p.count}</span></button>`;
  $('#pinList').innerHTML =
    `<h3>${esc(DATA.plans.main.label)}</h3>` + byFloor('main').map(card).join('') +
    `<h3>${esc(DATA.plans.up.label)}</h3>` + byFloor('up').map(card).join('');
  $('#pinList').querySelectorAll('.pin-card').forEach(c =>
    c.addEventListener('click', () =>
      navigate({ view: 'shelf', tab: 'browse', pin: c.dataset.pin, book: null,
                 floor: pinById[c.dataset.pin].floor })));
}
function showPinBooks(pinId, target) {
  const p = pinById[pinId];
  const books = DATA.books.filter(b => b.p === pinId);
  target.innerHTML = `<h3>${esc(p.room)} — ${esc(p.furniture)} (${books.length})</h3>` +
    books.map(bookCard).join('');
  wireBookButtons(target);
  target.scrollIntoView({ behavior: 'smooth' });
}

// --- floor plan ---
document.querySelectorAll('.floorBtn').forEach(b => b.addEventListener('click', () => {
  if (cur && cur.view === 'plan' && cur.floor === b.dataset.floor) return;
  navigate({ view: 'plan', tab: 'plan', floor: b.dataset.floor, pin: null, book: null });
}));
function renderPlan() {
  if (!DATA) return;
  const plan = DATA.plans[currentFloor];
  const rooms = plan.rooms.map(([label, points, lx, ly, rot, kind]) => {
    let hatch = '';
    if (kind === 'stairs') { // tread lines across the stair polygon's bbox
      const pts = points.split(' ').map(s => s.split(',').map(Number));
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      for (let y = y0 + 6; y < y1 - 2; y += 6)
        hatch += `<line class="stair-tread" x1="${x0 + 1}" y1="${y}" x2="${x1 - 1}" y2="${y}"/>`;
    }
    return `<polygon class="room-rect" points="${points}"/>${hatch}
     <text class="room-label" x="${lx}" y="${ly}"${rot ? ` transform="rotate(${rot} ${lx} ${ly})"` : ''}>${esc(label)}</text>`;
  }).join('');
  const pins = DATA.pins.filter(p => p.floor === currentFloor).map(p =>
    `<g class="pin${p.id === highlightPin ? ' highlight' : ''}" data-pin="${p.id}" tabindex="0"
        role="button" aria-label="${esc(p.room)} ${esc(p.furniture)}">
       <circle cx="${p.x}" cy="${p.y}" r="3.6"/><text x="${p.x}" y="${p.y + 1.2}">${p.count > 99 ? '99+' : p.count}</text>
     </g>`).join('');
  $('#planWrap').innerHTML =
    `<svg viewBox="0 0 ${plan.w || 100} ${plan.h || 72}" role="img" aria-label="${esc(plan.label)} schematic floor plan">${rooms}${pins}</svg>`;
  $('#planWrap').querySelectorAll('.pin').forEach(g => {
    const go = () => {
      const target = selectedBook && selectedBook.p === g.dataset.pin ? selectedBook : null;
      navigate({ view: 'shelf', tab: 'plan', pin: g.dataset.pin,
                 book: target ? target.i : null, floor: currentFloor });
    };
    g.addEventListener('click', go);
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}

// --- shelf view: front-elevation diagram of one piece of furniture ---
const SPINE_COLORS = ['#8a4b2a','#6d5138','#a05c33','#7a3b2e','#5d6b4f','#4f6172',
  '#96762f','#713f57','#3f5a54','#b07a45','#845ec2','#2e6f6a'];
const spineColor = t => SPINE_COLORS[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % SPINE_COLORS.length];

$('#shelfBack').addEventListener('click', () => {
  if (cur && cur.d > 0) history.back();
  else navigate({ view: lastView, tab: lastView, pin: null, book: null });
});

function showShelf(pinId, target) {
  const p = pinById[pinId];
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-shelf');
  $('#shelfTitle').textContent = `${p.room} — ${p.furniture}`;
  const secs = (DATA.sections || []).filter(s => s.pin === pinId &&
    DATA.books.some(b => b.sec === s.id));
  $('#shelfCaption').textContent = target
    ? `${target.t}${target.a ? ' by ' + target.a : ''} — ${target.pos}. Approximate position, highlighted below.`
    : 'Approximate layout from the catalog. Tap a book below to highlight it.';
  $('#shelfWrap').innerHTML = renderShelfSVG(secs, target);
  const books = DATA.books.filter(b => b.p === pinId)
    .sort((x, y) => (x.sec - y.sec) || ((x.seq || 999) - (y.seq || 999)));
  $('#shelfBooks').innerHTML = `<h3>Books here (${books.length})</h3>` + books.map(bookCard).join('');
  wireBookButtons($('#shelfBooks'));
  $('#view-shelf').scrollIntoView({ behavior: 'smooth' });
  const el = $('#shelfWrap .target-spine');
  if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350);
}

function renderShelfSVG(secs, target) {
  const W = 100, pad = 4, innerW = W - pad * 2;
  const rowH = 15, labelH = 4.2;
  // two-column grid when sections are left/right cubbies
  const cubby = secs.length >= 4 && secs.filter(s => /cubby/i.test(s.label)).length >= 3;
  const cols = cubby ? 2 : 1;
  const cellW = innerW / cols;
  const rows = Math.ceil(secs.length / cols);
  const H = 3 + rows * (rowH + labelH) + 3;
  let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Shelf diagram">`;
  // furniture frame with slight depth
  out += `<rect class="furn-side" x="${pad - 2.2}" y="1" width="2.2" height="${H - 2}" rx=".6"/>
          <rect class="furn-side" x="${W - pad}" y="1" width="2.2" height="${H - 2}" rx=".6"/>
          <rect class="furn-top" x="${pad - 2.2}" y="0.4" width="${innerW + 4.4}" height="1.8" rx=".6"/>`;
  secs.forEach((s, idx) => {
    const col = idx % cols, row = Math.floor(idx / cols);
    const x0 = pad + col * cellW + (cols > 1 ? 1 : 0);
    const w = cellW - (cols > 1 ? 2 : 0);
    const yTop = 3 + row * (rowH + labelH);
    const yBase = yTop + labelH + rowH; // shelf board top surface
    const books = DATA.books.filter(b => b.sec === s.id)
      .sort((a, b) => (a.seq || 999) - (b.seq || 999));
    const total = Math.max(s.total || 0, books.length, ...books.map(b => b.seq || 0));
    out += `<text class="sec-label" x="${x0}" y="${yTop + 3}">${esc(s.label)}</text>`;
    if (s.kind === 'stack') {
      // horizontal layers, seq 1 on top; width centered, target layer highlighted
      const layers = Math.max(total, 1);
      const lh = Math.min(2.6, (rowH - 1) / layers);
      const stackW = Math.min(w * 0.72, 34), sx = x0 + (w - stackW) / 2;
      for (let i = 1; i <= layers; i++) {
        const b = books.find(x => x.seq === i) ||
          (layers === books.length ? books[i - 1] : null);
        const y = yBase - (layers - i + 1) * lh;
        const isT = target && b && b.i === target.i;
        out += `<rect class="${isT ? 'target-spine' : ''}" x="${sx + (i % 3) * .5}" y="${y}"
          width="${stackW - (i % 3)}" height="${Math.max(lh - .35, .7)}" rx=".4"
          fill="${b ? spineColor(b.t) : '#d8c6ab'}" opacity="${b ? 1 : .45}">
          ${b ? `<title>${esc(b.t)}</title>` : ''}</rect>`;
        if (isT) out += targetMarker(sx + stackW + 2, y + lh / 2, target, W);
      }
    } else {
      // upright spines positioned by seq/total; faint slots = unreadable spines
      const slots = Math.max(total, 1);
      const sw = w / slots;
      for (let i = 1; i <= slots; i++) {
        const b = books.find(x => x.seq === i) ||
          (slots === books.length ? books[i - 1] : null);
        const bh = rowH - 2 - ((b ? b.t.length : i) % 4) * .7;
        const x = x0 + (i - 1) * sw;
        const isT = target && b && b.i === target.i;
        out += `<rect class="${isT ? 'target-spine' : ''}" x="${x + sw * .08}" y="${yBase - bh}"
          width="${Math.max(sw * .84, .55)}" height="${bh}" rx=".35"
          fill="${b ? spineColor(b.t) : '#d8c6ab'}" opacity="${b ? 1 : .4}">
          ${b ? `<title>${esc(b.t)}</title>` : ''}</rect>`;
        if (isT) out += targetMarker(x + sw / 2, yBase - bh - 1.2, target, W);
      }
      // books without a sequence number sit at the end
      books.filter(b => !b.seq).forEach((b, j) => {
        const isT = target && b.i === target.i;
        out += `<rect class="${isT ? 'target-spine' : ''}" x="${x0 + w - 3 - j * 3}" y="${yBase - rowH + 3}"
          width="2.4" height="${rowH - 3}" rx=".35" fill="${spineColor(b.t)}"><title>${esc(b.t)}</title></rect>`;
        if (isT) out += targetMarker(x0 + w - 1.8 - j * 3, yBase - rowH + 1.8, target, W);
      });
    }
    out += `<rect class="shelf-board" x="${x0 - .8}" y="${yBase}" width="${w + 1.6}" height="1.5" rx=".4"/>`;
  });
  return out + '</svg>';
}

function targetMarker(x, y, target, W) {
  const label = target.t.length > 34 ? target.t.slice(0, 33) + '…' : target.t;
  const anchor = x > W * .62 ? 'end' : x < W * .38 ? 'start' : 'middle';
  const tx = anchor === 'end' ? Math.min(x + 2, W - 1) : anchor === 'start' ? Math.max(x - 2, 1) : x;
  return `<g class="target-marker"><circle cx="${x}" cy="${y}" r="1.5"/>
    <text x="${tx}" y="${Math.max(y - 2.6, 3.4)}" text-anchor="${anchor}">${esc(label)}</text></g>`;
}
