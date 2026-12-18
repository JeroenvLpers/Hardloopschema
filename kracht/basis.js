'use strict';

/*
 * Basis voor de losse krachttraining-app (staat los van het hardloopschema).
 * Dit bestand levert de kleine hulpjes die kracht.js nodig heeft ($, esc, ico, toast, segment, ...)
 * en een EIGEN opslag onder de sleutel 'kracht-test-v1'. De opslagsleutel van het hardloopschema
 * ('hardloopschema-v1') wordt hier nergens gelezen of geschreven.
 * De grafieken en iconen komen uit de bestaande bestanden in de map erboven, die niet zijn aangepast.
 */

// Een icoon dat het hardloopschema niet heeft
ICONEN.dumbbell = '<path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z"/>';

ICONEN.list = '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>';

const KRACHT_OPSLAG = 'kracht-test-v1';
const schema = { naam: 'Kracht' }; // kracht.js controleert hiermee of de pagina klaar is

const $ = (id) => document.getElementById(id);
const hoofdletter = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const klem = (n, min, max) => Math.min(max, Math.max(min, n));
const som = (lijst, f) => lijst.reduce((n, x) => n + f(x), 0);
const getal = (n, dec = 1) => n.toLocaleString('nl-NL', { maximumFractionDigits: dec });
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function duur(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return m + ' min';
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} u`;
}

/* ---------- Opslag ---------- */

function laadStaat() {
  try { const s = JSON.parse(localStorage.getItem(KRACHT_OPSLAG)); if (isObject(s)) return s; } catch (e) { /* leeg */ }
  return {};
}
const staat = laadStaat();
let opslagMislukt = false;

function bewaar() {
  try { localStorage.setItem(KRACHT_OPSLAG, JSON.stringify(staat)); opslagMislukt = false; }
  catch (e) {
    if (!opslagMislukt) setTimeout(() => toast('Niet opgeslagen', 'De opslag van je toestel is vol of geblokkeerd.', true), 0);
    opslagMislukt = true;
  }
}

// Een ander tabblad bewaarde iets: overnemen, anders overschrijven we dat straks
window.addEventListener('storage', (e) => {
  if (e.key !== KRACHT_OPSLAG) return;
  for (const k of Object.keys(staat)) delete staat[k];
  Object.assign(staat, laadStaat());
  tekenKracht();
});

/* ---------- Kleine bouwstenen ---------- */

function tril(patroon) {
  try { if (navigator.vibrate) navigator.vibrate(patroon); } catch (e) { /* negeren */ }
}

// Kop met bergenlandschap, zoals in het hardloopschema (bergen() komt uit kunst.js)
function paginaKop(titel, sub) {
  return `<header class="paginakop">
    <div class="kop-kunst" aria-hidden="true">${bergen(83, { top: 0.22, onder: 0.5 })}</div>
    <div class="kopbalk"></div>
    <h1 class="paginatitel">${titel}</h1>
    ${sub ? `<p class="sub">${sub}</p>` : ''}
  </header>`;
}

function segment(naam, opties, actief) {
  return `<div class="segment" role="tablist">${opties.map(([waarde, label]) =>
    `<button type="button" role="tab" data-${naam}="${waarde}" aria-selected="${waarde === actief}">${label}</button>`).join('')}</div>`;
}

function tegel(icoon, label, waarde, eenheid) {
  return `<div class="tegel">
    <span class="label">${ico(icoon)}${label}</span>
    <span class="tegel-waarde">${waarde}${eenheid ? `<small>${eenheid}</small>` : ''}</span>
  </div>`;
}

function toast(titel, tekst, fout = false) {
  document.querySelectorAll('.toast').forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = "toast";
  el.setAttribute('role', 'status');
  const deeltjes = Array.from({ length: 10 }, (_, i) => `<i style="--h:${i * 36}deg"></i>`).join('');
  el.innerHTML = `<span class="toast-ico">${fout ? ico('info') : `${ico('check')}<span class="burst">${deeltjes}</span>`}</span>
    <span class="toast-tekst"><strong>${esc(titel)}</strong><span>${esc(tekst)}</span></span>`;
  // In het bovenste open venster, anders valt de melding erachter weg
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(el);
  setTimeout(() => el.classList.add('weg'), 2800);
  setTimeout(() => el.remove(), 3300);
}



/* ---------- Slepen over grafieken (zelfde werking als in het hardloopschema) ----------
 * Een [data-scrub-vlak] bevat een grafiek met data-scrub (zie lijnGrafiek) plus
 * [data-scrub-waarde] en [data-scrub-label]. Met de muis: bewegen. Met touch:
 * vinger horizontaal over de grafiek slepen (verticaal blijft gewoon scrollen).
 * Bij loslaten springt alles terug naar de huidige waarde.
 */
let scrub = null; // { vlak, graf, data, i }

function scrubNaar(vlak, clientX) {
  const graf = vlak.querySelector('.lijngrafiek[data-scrub]');
  if (!graf) return;
  if (!scrub || scrub.vlak !== vlak) {
    if (scrub) scrubStop();
    scrub = { vlak, graf, data: JSON.parse(graf.dataset.scrub), i: -1 };
    vlak.querySelectorAll('[data-scrub-waarde],[data-scrub-label]').forEach((el) => { el.dataset.standaard = el.innerHTML; });
    vlak.classList.add('scrubt');
  }
  const r = graf.getBoundingClientRect();
  const pct = klem(((clientX - r.left) / r.width) * 100, 0, 100);
  let i = 0;
  scrub.data.forEach((p, j) => { if (Math.abs(p.x - pct) < Math.abs(scrub.data[i].x - pct)) i = j; });
  if (i === scrub.i) return;
  scrub.i = i;
  const p = scrub.data[i];
  const punt = graf.querySelector('.lg-punt');
  const gids = graf.querySelector('.lg-gids');
  punt.style.left = p.x + '%';
  punt.style.top = p.y + '%';
  gids.hidden = false;
  gids.style.left = p.x + '%';
  const waarde = vlak.querySelector('[data-scrub-waarde]');
  const label = vlak.querySelector('[data-scrub-label]');
  if (waarde && p.html) waarde.innerHTML = p.html;
  if (label && p.label) label.innerHTML = p.label;
  if (scrub.data.length <= 30) tril(4); // klein tikje per week
}

function scrubStop() {
  if (!scrub) return;
  const { vlak, graf, data } = scrub;
  const laatste = data[data.length - 1];
  const punt = graf.querySelector('.lg-punt');
  punt.style.left = laatste.x + '%';
  punt.style.top = laatste.y + '%';
  graf.querySelector('.lg-gids').hidden = true;
  vlak.querySelectorAll('[data-standaard]').forEach((el) => { el.innerHTML = el.dataset.standaard; delete el.dataset.standaard; });
  vlak.classList.remove('scrubt');
  scrub = null;
}

// Het vlak hoort bij een sleepbare grafiek die onder de aanwijzer ligt
const scrubVlak = (e) => {
  const graf = e.target.closest('.lijngrafiek[data-scrub]');
  return graf && graf.closest('[data-scrub-vlak]');
};

document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') return;
  const vlak = scrubVlak(e);
  if (vlak) scrubNaar(vlak, e.clientX);
});
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') {
    const vlak = scrubVlak(e);
    if (vlak) scrubNaar(vlak, e.clientX);
    else scrubStop();
  } else if (scrub) {
    scrubNaar(scrub.vlak, e.clientX);
  }
});
['pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, (e) => { if (e.pointerType !== 'mouse') scrubStop(); }));
document.documentElement.addEventListener('mouseleave', scrubStop);

// Sluitknoppen in vensters
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-sluit]');
  if (el) { const dlg = el.closest('dialog'); if (dlg) dlg.close(); }
});
