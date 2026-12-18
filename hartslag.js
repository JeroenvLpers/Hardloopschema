'use strict';

/*
 * Jouw hartslagzones: de calculator in de instellingen, en de grenzen waar de rest van de app mee rekent.
 * staat.hr = { leeftijd, max, rust } (alles optioneel). Maximum: wat je zelf invult, anders geschat uit
 * je leeftijd (208 − 0,7 × leeftijd), anders het hoogste dat Garmin ooit zag.
 * Met een rusthartslag erbij rekent de app met je hartslagreserve (Karvonen).
 */

const HR_GRENZEN = { leeftijd: [10, 99], max: [120, 230], rust: [30, 110] };
const HR_GEBRUIK = ['Herstellen en warmlopen', 'Rustige lopen en duurlopen', 'Stevige duurloop', 'Tempo en intervallen', 'Korte, maximale stukken'];
const HR_DELEN = [0.5, 0.6, 0.7, 0.8, 0.9]; // ondergrens van Z1 t/m Z5

const hrGeldig = (soort, n) => Number.isFinite(n) && n >= HR_GRENZEN[soort][0] && n <= HR_GRENZEN[soort][1];

// { max, rust, bron } of null als er niets bekend is
function hrProfiel() {
  const h = staat.hr || {};
  const rust = hrGeldig('rust', h.rust) ? h.rust : 0;
  if (hrGeldig('max', h.max)) return { max: h.max, rust, bron: 'ingevuld' };
  if (hrGeldig('leeftijd', h.leeftijd)) return { max: Math.round(208 - 0.7 * h.leeftijd), rust, bron: 'geschat uit je leeftijd' };
  const gemeten = maxHartslag();
  return gemeten ? { max: gemeten, rust, bron: 'hoogst gemeten door Garmin' } : null;
}

const hrBpm = (p, deel) => Math.round(p.rust + deel * (p.max - p.rust));

// Bovengrenzen van Z1 t/m Z4 in slagen per minuut, of null
function hrGrenzen() {
  const p = hrProfiel();
  return p ? HR_DELEN.slice(1).map((d) => hrBpm(p, d)) : null;
}

// Zonenummer 1..5 van een hartslag
const hrZoneVan = (bpm) => { const g = hrGrenzen(); const i = g ? g.findIndex((x) => bpm < x) : -1; return i < 0 ? 5 : i + 1; };

// Deel (%) van de tijd in de zones van..tot van een loop, of null zonder hartslagverdeling
function hrAandeel(a, van, tot) {
  const h = a && garminHartslag(a);
  if (!h || !hrGrenzen()) return null;
  const tijden = hrZoneTijden([h]);
  const totaal = som(tijden, (s) => s);
  return totaal ? (som(tijden.slice(van - 1, tot), (s) => s) / totaal) * 100 : null;
}

/* ---------- Calculator in de instellingen ---------- */

function hrUitkomst() {
  const p = hrProfiel();
  if (!p) return '<p class="sub">Vul je leeftijd of maximale hartslag in om je zones te zien.</p>';
  const rijen = HR_DELEN.map((d, i) => `<li><span class="rc-tekst"><span class="rc-label">Z${i + 1}</span><span class="rc-sub">${HR_GEBRUIK[i]}</span></span>
    <strong class="rc-waarde">${hrBpm(p, d)}–${i === 4 ? p.max : hrBpm(p, HR_DELEN[i + 1]) - 1}</strong></li>`).join('');
  return `<p class="sub">Maximum ${p.max} (${p.bron})${p.rust ? `, rust ${p.rust}` : ''}. Slagen per minuut:</p>
    <ul class="records hr-tabel">${rijen}</ul>`;
}

function tekenHartslagCalc() {
  const h = staat.hr || {};
  for (const [id, sleutel] of [['hrLeeftijd', 'leeftijd'], ['hrMaxVeld', 'max'], ['hrRust', 'rust']]) $(id).value = h[sleutel] || '';
  $('hrUit').innerHTML = hrUitkomst();
}

document.getElementById('hrCalc').addEventListener('input', (e) => {
  const soort = e.target.dataset.hr;
  if (!soort) return;
  const n = Number(e.target.value);
  const h = { ...staat.hr };
  if (hrGeldig(soort, n)) h[soort] = n;
  else delete h[soort];
  e.target.toggleAttribute('aria-invalid', !!e.target.value && !hrGeldig(soort, n));
  staat.hr = h;
  bewaar();
  $('hrUit').innerHTML = hrUitkomst();
  tekenPagina();
});
