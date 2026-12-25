'use strict';
const $ = s => document.querySelector(s);
let DATA = null, pinById = {}, currentFloor = 'main', highlightPin = null;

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
  if (remember) localStorage.setItem('fbf-code', code.trim().toLowerCase());
  $('#gate').hidden = true; $('#app').hidden = false; $('#lockBtn').hidden = false;
  $('#stats').textContent =
    `${DATA.total.toLocaleString()} books cataloged · ${DATA.pins.length} shelves & stacks` +
    (DATA.unreadable ? ` · ${DATA.unreadable} spines too thin to read` : '');
  buildRoomFilter(); buildPinList(); renderPlan(); runSearch();
}

$('#gateForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('#gateError').hidden = true;
  try { await unlock($('#codeInput').value, true); }
  catch { $('#gateError').hidden = false; }
});
$('#lockBtn').addEventListener('click', () => {
  localStorage.removeItem('fbf-code'); location.reload();
});
const saved = localStorage.getItem('fbf-code');
if (saved) unlock(saved, false).catch(() => localStorage.removeItem('fbf-code'));

// --- tabs ---
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + t.dataset.view);
  if (t.dataset.view === 'plan') renderPlan();
}));
function showView(name) { document.querySelector(`.tab[data-view="${name}"]`).click(); }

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
    <button class="show-plan" data-pin="${p.id}">Show on floor plan</button></article>`;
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
  wirePlanButtons($('#results'));
}
$('#searchInput').addEventListener('input', runSearch);
$('#roomFilter').addEventListener('change', runSearch);
function wirePlanButtons(root) {
  root.querySelectorAll('.show-plan').forEach(btn => btn.addEventListener('click', () => {
    highlightPin = btn.dataset.pin;
    currentFloor = pinById[highlightPin].floor;
    document.querySelectorAll('.floorBtn').forEach(x =>
      x.classList.toggle('active', x.dataset.floor === currentFloor));
    showView('plan');
    $('#planBooks').innerHTML =
      `<h3>${esc(pinById[highlightPin].room)} — ${esc(pinById[highlightPin].furniture)}</h3>`;
    $('#planWrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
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
    c.addEventListener('click', () => showPinBooks(c.dataset.pin, $('#pinBooks'))));
}
function showPinBooks(pinId, target) {
  const p = pinById[pinId];
  const books = DATA.books.filter(b => b.p === pinId);
  target.innerHTML = `<h3>${esc(p.room)} — ${esc(p.furniture)} (${books.length})</h3>` +
    books.map(bookCard).join('');
  wirePlanButtons(target);
  target.scrollIntoView({ behavior: 'smooth' });
}

// --- floor plan ---
document.querySelectorAll('.floorBtn').forEach(b => b.addEventListener('click', () => {
  currentFloor = b.dataset.floor;
  document.querySelectorAll('.floorBtn').forEach(x => x.classList.toggle('active', x === b));
  renderPlan();
}));
function renderPlan() {
  if (!DATA) return;
  const plan = DATA.plans[currentFloor];
  const rooms = plan.rooms.map(([label, x, y, w, h]) =>
    `<rect class="room-rect" x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5"/>
     <text class="room-label" x="${x + w / 2}" y="${y + 5}">${esc(label)}</text>`).join('');
  const pins = DATA.pins.filter(p => p.floor === currentFloor).map(p =>
    `<g class="pin${p.id === highlightPin ? ' highlight' : ''}" data-pin="${p.id}" tabindex="0"
        role="button" aria-label="${esc(p.room)} ${esc(p.furniture)}">
       <circle cx="${p.x}" cy="${p.y}" r="3.1"/><text x="${p.x}" y="${p.y + 1.05}">${p.count > 99 ? '99+' : p.count}</text>
     </g>`).join('');
  $('#planWrap').innerHTML =
    `<svg viewBox="0 0 100 72" role="img" aria-label="${esc(plan.label)} schematic floor plan">${rooms}${pins}</svg>`;
  $('#planWrap').querySelectorAll('.pin').forEach(g => {
    const go = () => { highlightPin = g.dataset.pin; renderPlan(); showPinBooks(g.dataset.pin, $('#planBooks')); };
    g.addEventListener('click', go);
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}
