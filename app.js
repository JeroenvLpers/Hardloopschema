'use strict';

/*
 * Hardloopschema – alle logica.
 * Het schema zelf staat in schema.json. Wat jij in de app doet (vinkjes,
 * gelopen km/tijd, verplaatsingen, gekozen dagen, startplek, vormgeving)
 * wordt op je telefoon bewaard onder de sleutel hieronder.
 * Let op: verander deze sleutel niet, anders ben je je gegevens kwijt.
 */
const OPSLAG = 'hardloopschema-v1';
const DAGEN = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'];
const DAGEN_LANG = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'];
const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MAANDEN_LANG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const SOORTNAAM = { rustig: 'Rustig', interval: 'Interval', tempo: 'Tempo', lang: 'Lange duurloop', wedstrijd: 'Wedstrijd' };

// Tempogebieden voor de tempoverdeling (seconden per km, bovengrens)
const ZONES = [
  { label: '< 5:30', tot: 330 },
  { label: '5:30–6:00', tot: 360 },
  { label: '6:00–6:30', tot: 390 },
  { label: '6:30–7:00', tot: 420 },
  { label: '> 7:00', tot: Infinity },
];

const $ = (id) => document.getElementById(id);
const hoofdletter = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const klem = (n, min, max) => Math.min(max, Math.max(min, n));
const som = (lijst, f) => lijst.reduce((n, x) => n + f(x), 0);

/* ---------- Datums: hele dagen, tijdzone Europe/Amsterdam ---------- */

// Vandaag als 'JJJJ-MM-DD' in Nederlandse tijd.
// Voor testen kun je ?datum=2026-12-03 achter het adres zetten.
function vandaagISO() {
  const test = new URLSearchParams(location.search).get('datum');
  if (test && /^\d{4}-\d{2}-\d{2}$/.test(test)) return test;  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

// 'JJJJ-MM-DD' -> dagnummer (aantal dagen sinds 1970), zodat rekenen simpel is.
function dagNr(iso) {
  const [j, m, d] = iso.split('-').map(Number);
  return Date.UTC(j, m - 1, d) / 864e5;
}

const datumVan = (nr) => new Date(nr * 864e5);
const weekdag = (nr) => (datumVan(nr).getUTCDay() + 6) % 7; // maandag = 0
const jaar = (nr) => datumVan(nr).getUTCFullYear();

// dagnummer -> 'di 1 dec' (of '1 dec' zonder weekdag)
function kort(nr, metWeekdag = true) {
  const d = datumVan(nr);
  return `${metWeekdag ? DAGEN[weekdag(nr)] + ' ' : ''}${d.getUTCDate()} ${MAANDEN[d.getUTCMonth()]}`;
}

// dagnummer -> 'Dinsdag 1 dec.'
function lang(nr) {
  const d = datumVan(nr);
  return `${hoofdletter(DAGEN_LANG[weekdag(nr)])} ${d.getUTCDate()} ${MAANDEN[d.getUTCMonth()]}.`;
}

function groet() {
  const uur = Number(new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: 'numeric', hour12: false }).format(new Date()));
  return uur < 6 ? 'Goedenacht' : uur < 12 ? 'Goedemorgen' : uur < 18 ? 'Goedemiddag' : 'Goedenavond';
}

/* ---------- Getallen en tijden ---------- */

const getal = (n, dec = 1) => n.toLocaleString('nl-NL', { maximumFractionDigits: dec });
const km = (n) => getal(n) + ' km';

// Korte trilling (als de telefoon dat ondersteunt)
function tril(patroon) {
  try { if (navigator.vibrate) navigator.vibrate(patroon); } catch (e) { /* negeren */ }
}

// '37:12', '1:02:05' of '45' (minuten) -> seconden
function naarSec(tijd) {
  const d = String(tijd).trim().split(':').map(Number);
  if (d.some(isNaN)) return 0;
  if (d.length === 1) return d[0] * 60;
  // Minuten (bij u:mm:ss) en seconden gaan maar tot 59; anders is het geen tijd en tellen we hem niet mee
  if (d.length === 2) return d[1] < 60 ? d[0] * 60 + d[1] : 0;
  if (d.length === 3) return d[1] < 60 && d[2] < 60 ? d[0] * 3600 + d[1] * 60 + d[2] : 0;
  return 0;
}

// Ingevuld, maar geen geldige tijd (bijv. 6:89:70)
const tijdOngeldig = (tijd) => !!tijd && !naarSec(tijd);

// Tijdveld: de cijfers schuiven van rechts op, zoals bij een stopwatch. '31020' -> '03:10:20', '3020' -> '00:30:20'.
// Alleen cijfers tellen mee (dus ook plakken van '1:02:05' werkt); meer dan 6 cijfers: de oudste vallen af.
function tijdMasker(tekst) {
  const c = String(tekst).replace(/\D/g, '').slice(-6);
  if (!c || /^0+$/.test(c)) return '';
  const p = c.padStart(6, '0');
  return `${p.slice(0, 2)}:${p.slice(2, 4)}:${p.slice(4)}`;
}

// seconden per km -> '6:02'
function tempoTekst(sec) {
  const p = Math.round(sec);
  return `${Math.floor(p / 60)}:${String(p % 60).padStart(2, '0')}`;
}

// seconden -> '2:05:30' of '41:30'
function klok(sec) {
  const s = Math.round(sec);
  const u = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = String(m).padStart(u ? 2 : 1, '0'), ss = String(r).padStart(2, '0');
  return u ? `${u}:${mm}:${ss}` : `${mm}:${ss}`;
}

// seconden -> '44 min' of '1:12 u'
function duur(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return m + ' min';
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} u`;
}

// Gemiddeld tempo uit gelopen km en tijd, bijv. '6:02 /km' (leeg als het niet kan)
function tempo(g) {
  const k = leesKm(g.km);
  const s = naarSec(g.tijd || '');
  if (!(k > 0) || !(s > 0)) return '';
  return tempoTekst(s / k) + ' /km';
}

/* ---------- Doeltempo en geschatte tijd (uit de stappen in schema.json) ---------- */

const leesGetal = (s) => parseFloat(String(s).replace(',', '.'));

// Gelopen afstand uit het invulveld; 0 als het geen geloofwaardige afstand is (negatief, tekst, tikfout als 99999)
const MAX_KM = 500;
function leesKm(tekst) {
  const k = leesGetal(tekst || '');
  return k > 0 && k <= MAX_KM ? k : 0;
}
// Ingevuld, maar niet bruikbaar. '0' telt niet als fout: je kunt '0,5' aan het typen zijn.
const kmOngeldig = (tekst) => !!tekst && !leesKm(tekst) && leesGetal(tekst) !== 0;

// '6:30–7:00 /km' -> [390, 420]
function tempoBereik(tekst) {
  const m = String(tekst || '').match(/(\d+):(\d{2})\D+(\d+):(\d{2})/);
  return m ? [m[1] * 60 + +m[2], m[3] * 60 + +m[4]] : null;
}

// Afstand, tempo en rust van één stap
function stapInfo(s, rustig) {
  const tekst = `${s.titel} ${s.detail || ''}`;
  let afstand = 0, herhalingen = 1;
  const h = s.titel.match(/^(\d+)\s*[×x]\s*([\d,]+)\s*(km|m)\b/);
  if (h) {
    herhalingen = +h[1];
    afstand = herhalingen * leesGetal(h[2]) * (h[3] === 'm' ? 0.001 : 1);
  } else {
    const m = tekst.match(/([\d,]+)\s*km/);
    if (m) afstand = leesGetal(m[1]);
  }

  let tempoSec = null, expliciet = false;
  const p = (s.detail || '').match(/(\d+):(\d{2})\s*\/km/);
  if (p) { tempoSec = p[1] * 60 + +p[2]; expliciet = true; }
  else if (/rustig/i.test(s.detail || '')) {
    const b = tempoBereik(rustig || schema.rustigTempo);
    if (b) tempoSec = (b[0] + b[1]) / 2;
  }

  let rust = 0;
  const r = (s.rust || '').match(/(\d+)\s*(s|min)\b/);
  if (r) {
    const sec = r[1] * (r[2] === 'min' ? 60 : 1);
    rust = /tussen|ertussen/.test(s.rust) ? sec * Math.max(0, herhalingen - 1) : sec;
  }
  return { afstand, tempoSec, expliciet, rust };
}

// Geschatte duur van een training in seconden (null als niet te schatten)
function geschatteTijd(t) {
  let sec = 0;
  for (const s of t.stappen) {
    const i = stapInfo(s, t.rustigTempo);
    if (!i.afstand || !i.tempoSec) return null;
    sec += i.afstand * i.tempoSec + i.rust;
  }
  return sec || null;
}

// Doeltempo als tekst: '5:10 /km', '6:05–6:35 /km', het rustige tempo, of de omschrijving
function doelTempo(t) {
  const info = t.stappen.map((s) => stapInfo(s, t.rustigTempo));
  const vast = [...new Set(info.filter((i) => i.expliciet).map((i) => i.tempoSec))].sort((a, b) => a - b);
  if (vast.length === 1) return tempoTekst(vast[0]) + ' /km';
  if (vast.length > 1) return `${tempoTekst(vast[0])}–${tempoTekst(vast[vast.length - 1])} /km`;
  if (info.some((i) => i.tempoSec) && schema.rustigTempo) return t.rustigTempo || schema.rustigTempo;
  return t.stappen.map((s) => s.detail).find(Boolean) || '';
}

/* ---------- Opslag op de telefoon ---------- */

function laad() {
  const leeg = { klaar: {}, gelopen: {}, verplaatst: {}, dagen: null };  try {
    const s = JSON.parse(localStorage.getItem(OPSLAG));
    if (isObject(s)) return herstel({ ...leeg, ...s });
  } catch (e) { /* niets opgeslagen of geen toegang */ }
  return leeg;
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Onderdelen met een verkeerde vorm (beschadigde of oude opslag) terugzetten, zodat de app blijft starten
function herstel(s) {
  for (const k of ['klaar', 'gelopen', 'verplaatst']) if (!isObject(s[k])) s[k] = {};
  for (const [id, g] of Object.entries(s.gelopen)) if (!isObject(g)) delete s.gelopen[id];
  const isDag = (d) => Number.isInteger(d) && d >= 1 && d <= 7;
  for (const [id, d] of Object.entries(s.verplaatst)) if (!isDag(d)) delete s.verplaatst[id];
  if (!(Array.isArray(s.dagen) && s.dagen.length === 3 && s.dagen.every(isDag))) s.dagen = null;
  if (!Array.isArray(s.pauzes)) delete s.pauzes;
  if (!Array.isArray(s.gevierd)) delete s.gevierd;
  if (!Array.isArray(s.paklijst)) delete s.paklijst;
  if (!isObject(s.hr)) delete s.hr;
  if (Array.isArray(s.aanpassingen)) s.aanpassingen = s.aanpassingen.filter((a) => isObject(a) && [a.op, a.vanaf, a.delta].every(Number.isFinite));
  else delete s.aanpassingen;
  if (typeof s.plek !== 'string') delete s.plek;
  if (!isObject(s.garmin)) delete s.garmin;
  if (!isObject(s.horloge)) delete s.horloge; // wanneer een training naar het horloge ging (horloge.js)
  if (!isObject(s.stappen)) delete s.stappen; // stappen uit Google Health, verder gecontroleerd in stappen.js
  if (!isObject(s.kracht)) delete s.kracht; // krachttraining, verder gecontroleerd in kracht.js
  return s;
}

let opslagMislukt = false; // eenmaal melden, niet bij elke toetsaanslag

function bewaar() {
  try {
    localStorage.setItem(OPSLAG, JSON.stringify(staat));
    opslagMislukt = false;
  } catch (e) {
    // Even wachten: sommige knoppen sluiten direct na het bewaren hun venster
    if (!opslagMislukt) setTimeout(() => toast('Niet opgeslagen', 'De opslag van je telefoon is vol of geblokkeerd.', true), 0);
    opslagMislukt = true;
  }
  herinneringPlanning(); // houdt de herinnering bij (zie herinnering.js); doet niets als die uit staat
}

/* ---------- Toestand ---------- */

let schema, start, race, vandaag;
const staat = laad();
const ui = {
  pagina: 'start',
  schemaTab: 'week',   // week | maand | alles
  week: 0,             // getoonde week in het schema (0 = week 1)
  maand: [2026, 11],   // getoonde maand [jaar, maand 0-11]
  statsTab: 'week',    // week | maand | alles
  detail: null,        // id van de geopende training
  raceKm: 'wed',       // afstand van de racevoorspelling: '5' | '10' | 'wed'
};

// Een ander tabblad of venster heeft iets bewaard: overnemen, anders overschrijven we dat straks
window.addEventListener('storage', (e) => {
  if (e.key !== OPSLAG && e.key !== null) return;
  const nieuw = laad();
  const g = staat.garmin;
  for (const k of Object.keys(staat)) delete staat[k];
  Object.assign(staat, nieuw);
  // Een lopende synchronisatie houdt staat.garmin vast; hetzelfde object houden
  if (g && nieuw.garmin && g.url === nieuw.garmin.url) staat.garmin = Object.assign(g, nieuw.garmin);
  if (schema) { zetThema(); teken(); }
});

const gekozenDagen = () =>(staat.dagen || schema.standaardDagen).slice().sort((a, b) => a - b);

function huidigeWeek() {
  return klem(Math.floor((vandaag - start) / 7), 0, schema.weken.length - 1);
}

/*
 * Schema verschuiven: een pauzeweek (ziek, vakantie) is een kalenderweek zonder training.
 * De rest van het schema schuift dan een week op. De wedstrijd blijft op zijn datum staan,
 * dus per pauzeweek vervalt één schemaweek: telkens de weken vlak voor de afbouw en de
 * wedstrijdweek (week n-2, n-3, ...). Zo blijven de laatste twee weken altijd intact.
 */
const MAX_PAUZES = 3;

function weekPlan() {
  const n = schema.weken.length;
  const pauzes = [...new Set((staat.pauzes || []).filter((c) => c >= 0 && c <= n - 3))].sort((a, b) => a - b).slice(0, MAX_PAUZES);
  const vervalt = pauzes.map((_, i) => n - 3 - i);
  const kalender = [], schemaweken = [];
  for (let c = 0; c < n; c++) if (!pauzes.includes(c)) kalender.push(c);
  for (let s = 0; s < n; s++) if (!vervalt.includes(s)) schemaweken.push(s);
  const koppel = new Map(kalender.map((c, i) => [c, schemaweken[i]]));
  // index(c): schemaweek die in kalenderweek c loopt (null = pauzeweek)
  return { pauzes, vervalt, index: (c) => (koppel.has(c) ? koppel.get(c) : null) };
}

// Alle trainingen van een kalenderweek, met hun dag (1 = ma ... 7 = zo) en datum.
function trainingenVan(w) {
  const s = weekPlan().index(w);
  if (s === null) return [];
  const dagen = gekozenDagen();
  return schema.weken[s].trainingen.map((t, i) => {
    const id = `w${s + 1}-${i + 1}`;
    const standaard = t.vasteDag || dagen[i] || dagen[dagen.length - 1];
    const dag = t.vasteDag || staat.verplaatst[id] || standaard;
    const datum = start + w * 7 + dag - 1;
    return { id, w, sw: s, t: pasAan(t, tempoVerschuiving(datum)), dag, standaard, datum };
  }).sort((a, b) => a.dag - b.dag);
}

// Een pauze (of het opheffen ervan) verschuift alle latere weken. Staat daar al iets ingevuld, dan
// zou dat naar een andere datum verhuizen of zelfs uit het schema vallen.
const heeftInvoer = (x) => isKlaar(x) || !!staat.gelopen[x.id];
const latereInvoer = (c) => alle().some((x) => x.w > c && heeftInvoer(x));

// Mag deze week overgeslagen worden? Alleen de huidige of een komende week, en niets ingevuld vanaf die week.
function kanPauzeren(c) {
  const plan = weekPlan();
  const items = trainingenVan(c);
  return items.length > 0 && c >= huidigeWeek() && c <= schema.weken.length - 3
    && plan.pauzes.length < MAX_PAUZES && !items.some(heeftInvoer) && !latereInvoer(c);
}

function pauzeWeek(c) {
  if (!kanPauzeren(c)) return;
  const plan = weekPlan();
  const vervalt = schema.weken.length - 3 - plan.pauzes.length;
  const wk = schema.weken[vervalt];
  const tekst = `Week ${c + 1} overslaan?\n\nJe schema schuift een week op. De wedstrijd blijft op ${kort(race, false)}, dus schemaweek ${vervalt + 1} (${km(som(wk.trainingen, (t) => t.km))}) vervalt. Je afbouw en de wedstrijdweek blijven zoals ze zijn.\n\nJe kunt dit later ongedaan maken.`;
  if (!confirm(tekst)) return;
  staat.pauzes = [...plan.pauzes, c];
  bewaar();
  ui.week = c;
  teken();
}

function pauzeWeg(c) {
  if (latereInvoer(c)) return toast('Pauze blijft staan', 'Haal eerst de vinkjes en km bij latere weken weg.', true);
  staat.pauzes = weekPlan().pauzes.filter((p) => p !== c);
  bewaar();
  teken();
}

const alle = () => schema.weken.flatMap((_, w) => trainingenVan(w));
const vind = (id) => alle().find((x) => x.id === id);
const isKlaar = (x) => !!staat.klaar[x.id];

// Ingevulde km (0 als niets ingevuld)
function invoerKm(x) {
  const g = staat.gelopen[x.id];
  return g ? leesKm(g.km) : 0;
}
// Gelopen afstand: ingevulde km, of de geplande km als de training is afgevinkt
const loopKm = (x) => invoerKm(x) || (isKlaar(x) ? x.t.km : 0);
const loopSec = (x) => (staat.gelopen[x.id] ? naarSec(staat.gelopen[x.id].tijd || '') : 0);

// Eerstvolgende training die nog niet is afgevinkt
const volgende = () => alle().find((x) => !isKlaar(x) && x.datum >= vandaag) || null;

/* ---------- Garmin: loop bij een training (gegevens in garmin.js) ---------- */

// De gekoppelde Garmin-loop, ook als je zelf andere cijfers hebt ingevuld
function garminGekoppeld(id) {
  const g = staat.garmin;
  return (g && g.koppel && g.acts && g.acts[g.koppel[id]]) || null;
}

// De Garmin-loop waar de statistieken mee rekenen. Heb je zelf km of tijd aangepast, dan telt dat.
function garminAct(id) {
  const a = garminGekoppeld(id);
  const gl = staat.gelopen[id];
  return a && !(gl && gl.bron !== 'garmin') ? a : null;
}

// Snelste tempo van een training: de werkstukken van een interval, anders het gemiddelde
function topTempo(x) {
  const a = garminAct(x.id);
  if (a) {
    const w = garminActief(a);
    return { sec: garminTopTempo(a), werk: !!w && w.tempo < garminGemTempo(a) };
  }
  const k = invoerKm(x), s = loopSec(x);
  return k > 0 && s > 0 ? { sec: s / k, werk: false } : null;
}

// ' · gelopen 7:02 /km · werk 5:05 /km' (leeg zonder tijd)
function gelopenTekst(id) {
  const t = tempo(staat.gelopen[id] || {});
  if (!t) return '';
  const a = garminAct(id), w = a && garminActief(a);
  return ` · gelopen ${t}${w ? ` · werk ${tempoTekst(w.tempo)} /km` : ''}`;
}

/* ---------- Statistieken ---------- */

function periode(soort, verschuiving = 0) {
  if (soort === 'week') {
    const ma = vandaag - weekdag(vandaag) + 7 * verschuiving;
    return { van: ma, tot: ma + 6, label: `${kort(ma, false)} – ${kort(ma + 6, false)}`, vorige: 'vorige week' };
  }
  if (soort === 'maand') {
    const d = datumVan(vandaag);
    const van = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + verschuiving, 1) / 864e5;
    const tot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + verschuiving + 1, 0) / 864e5;
    return { van, tot, label: `${MAANDEN_LANG[datumVan(van).getUTCMonth()]} ${jaar(van)}`, vorige: 'vorige maand' };
  }
  return { van: start, tot: race, label: `${kort(start, false)} ${jaar(start)} – ${kort(race, false)} ${jaar(race)}`, vorige: '' };
}

function cijfers(van, tot) {
  const lijst = alle().filter((x) => x.datum >= van && x.datum <= tot);
  const gelopen = lijst.filter((x) => loopKm(x) > 0);
  const zones = ZONES.map((z) => ({ ...z, km: 0 }));
  let kmMetTijd = 0, secMetTijd = 0, snelste = 0;
  const tempoReeks = [];

  for (const x of gelopen) {
    const k = invoerKm(x), s = loopSec(x);
    if (k > 0 && s > 0) {
      const p = s / k;
      const top = topTempo(x).sec;
      kmMetTijd += k;
      secMetTijd += s;
      snelste = snelste ? Math.min(snelste, top) : top;
      zones.find((z) => p < z.tot).km += k;
      tempoReeks.push({ datum: x.datum, tempo: p });
    }
  }

  const afstand = som(gelopen, loopKm);
  const verwacht = lijst.filter((x) => x.datum <= vandaag);
  return {
    lijst, gelopen, afstand,
    tijd: som(gelopen, loopSec),
    tempo: kmMetTijd ? secMetTijd / kmMetTijd : 0,
    klaar: lijst.filter(isKlaar).length,
    geplandKm: som(lijst, (x) => x.t.km),
    langste: Math.max(0, ...gelopen.map(loopKm)),
    gemAfstand: gelopen.length ? afstand / gelopen.length : 0,
    snelste,
    naleving: verwacht.length ? (verwacht.filter(isKlaar).length / verwacht.length) * 100 : null,
    zones, zonesKm: kmMetTijd, tempoReeks,
  };
}

/*
 * Reeks (streak): aantal trainingen op rij voltooid, zonder gemiste training ertussen.
 * Telt alle trainingen die al voorbij zijn of al zijn afgevinkt. Een training van
 * vandaag die nog open staat, breekt de reeks niet.
 */
function reeks() {
  const relevant = alle().filter((x) => isKlaar(x) || x.datum < vandaag);
  let huidig = 0, langste = 0, sinds = null;
  for (const x of relevant) {
    if (isKlaar(x)) {
      if (!huidig) sinds = x.datum;
      huidig++;
      langste = Math.max(langste, huidig);
    } else {
      huidig = 0;
      sinds = null;
    }
  }
  return { huidig, langste, sinds, gestart: relevant.length > 0 };
}

/*
 * Racevoorspelling met de formule van Riegel: T2 = T1 × (D2 / D1)^1,06.
 * Gebruikt je snelste ingevulde loop van minimaal 3 km (km én tijd ingevuld)
 * uit de 4 weken (28 dagen) tot en met 'opDag'. Zo beweegt de voorspelling mee
 * met je huidige vorm: oude lopen vallen er na 4 weken vanzelf uit.
 */
const VENSTER = 28;

// Stukken van minimaal 3 km waarmee je kunt voorspellen. Bij een Garmin-loop is dat de snelste
// 5 km (en bij een gewone loop de hele loop), niet het gemiddelde van een interval met herstel.
function inspanningen(x) {
  const a = garminAct(x.id);
  if (a) return garminInspanningen(a);
  const k = invoerKm(x), s = loopSec(x);
  return k >= 3 && s > 0 ? [{ km: k, sec: s }] : [];
}

function geldigeLopen(tot) {
  return alle().filter((x) => x.t.soort !== 'wedstrijd' && x.datum <= tot && inspanningen(x).length);
}

// Afstand van de wedstrijd zelf (km)
function wedstrijdKm() {
  const wedstrijd = alle().find((x) => x.t.soort === 'wedstrijd');
  return wedstrijd ? wedstrijd.t.km : leesGetal(schema.wedstrijd.afstand);
}

// Afstanden waarvoor je een eindtijd kunt zien: 5 km, 10 km en de wedstrijd zelf, van kort naar lang
function raceAfstanden() {
  const wed = wedstrijdKm();
  const lijst = [[5, '5'], [10, '10']].filter(([k]) => Math.abs(k - wed) > 0.05).map(([k, id]) => ({ id, km: k, label: `${k} km` }));
  lijst.push({ id: 'wed', km: wed, label: km(wed) });
  return lijst.sort((a, b) => a.km - b.km);
}
const gekozenRace = () => raceAfstanden().find((r) => r.id === ui.raceKm) || raceAfstanden().find((r) => r.id === 'wed');

function voorspelling(opDag = vandaag, gevraagdKm = null) {
  const afstand = gevraagdKm || wedstrijdKm();
  let lopen = geldigeLopen(opDag);
  let anker = opDag, oud = false;

  // Geen loop in de laatste 4 weken? Dan de 4 weken rond je laatst ingevulde loop gebruiken.
  if (lopen.length && !lopen.some((x) => x.datum > opDag - VENSTER)) {
    anker = lopen[lopen.length - 1].datum;
    oud = true;
  }
  lopen = lopen.filter((x) => x.datum > anker - VENSTER && x.datum <= anker);

  let beste = null;
  const kandidaten = [];
  for (const x of lopen) {
    for (const e of inspanningen(x)) {
      const tijd = e.sec * Math.pow(afstand / e.km, 1.06);
      kandidaten.push({ tijd, x, km: e.km, sec: e.sec, deel: !!e.deel });
      if (!beste || tijd < beste.tijd) beste = { tijd, x, km: e.km, sec: e.sec, deel: !!e.deel };
    }
  }
  kandidaten.sort((a, b) => a.tijd - b.tijd);
  return beste && { ...beste, afstand, tempo: beste.tijd / afstand, aantal: lopen.length, oud, anker, kandidaten };
}

// Voorspelde eindtijd aan het eind van elke week tot nu toe (voor het verlooplijntje)
function voorspellingVerloop(afstand = null) {
  const punten = [];
  for (let w = 0; w <= huidigeWeek(); w++) {
    const eind = Math.min(start + w * 7 + 6, vandaag);
    if (eind < start) continue;
    const lopen = geldigeLopen(eind).filter((x) => x.datum > eind - VENSTER);
    if (!lopen.length) continue;
    punten.push({ w, tijd: voorspelling(eind, afstand).tijd });
  }
  return punten;
}

// Persoonlijke records over het hele schema
function records() {
  const gelopen = alle().filter((x) => loopKm(x) > 0);
  const metTempo = gelopen.filter((x) => invoerKm(x) >= 3 && topTempo(x));
  const max = (lijst, f) => lijst.reduce((a, b) => (f(b) > f(a) ? b : a), lijst[0]);
  // Beste inspanningen uit Garmin: de snelste 1, 5 en 10 km binnen een loop
  const metGarmin = gelopen.map((x) => ({ x, a: garminAct(x.id) })).filter((e) => e.a);
  const snelsteVan = (meter) => {
    const lijst = metGarmin.filter((e) => garminBeste(e.a, meter) > 0);
    return lijst.length ? max(lijst, (e) => -garminBeste(e.a, meter)) : null;
  };
  const weken = schema.weken.map((_, i) => ({ w: i, km: som(trainingenVan(i), loopKm) }));
  const besteWeek = max(weken, (w) => w.km);
  const metTijd = gelopen.filter((x) => loopSec(x) > 0);
  return {
    langste: gelopen.length ? max(gelopen, loopKm) : null,
    snelste: metTempo.length ? max(metTempo, (x) => -topTempo(x).sec) : null,
    besteKm: snelsteVan(1000),
    beste5: snelsteVan(5000),
    beste10: snelsteVan(10000),
    langsteTijd: metTijd.length ? max(metTijd, loopSec) : null,
    besteWeek: besteWeek.km > 0 ? besteWeek : null,
    reeks: reeks().langste,
  };
}

/* ---------- Kleine bouwstenen ---------- */

const menuKnop = () => `<button class="avatar-knop" type="button" data-menu aria-label="Menu en instellingen"><span class="avatar">${esc(initiaal())}</span></button>`;
const initiaal = () => (schema.naam ? schema.naam.trim().charAt(0).toUpperCase() : 'H');

function paginaKop(titel, sub, kunstZaad) {
  return `<header class="paginakop">
    <div class="kop-kunst" aria-hidden="true">${bergen(kunstZaad, { top: 0.22, onder: 0.5 })}</div>
    <div class="kopbalk">${menuKnop()}</div>
    <h1 class="paginatitel">${titel}</h1>
    ${sub ? `<p class="sub">${sub}</p>` : ''}
  </header>`;
}

function segment(naam, opties, actief) {
  return `<div class="segment" role="tablist">${opties.map(([waarde, label]) =>
    `<button type="button" role="tab" data-${naam}="${waarde}" aria-selected="${waarde === actief}">${label}</button>`).join('')}</div>`;
}

const checkKnop = (x, extra = '') => `<button class="check${isKlaar(x) ? ' aan' : ''}${extra}" type="button" data-check="${x.id}" aria-pressed="${isKlaar(x)}" aria-label="${isKlaar(x) ? 'Afvinken ongedaan maken' : 'Afvinken'}: ${esc(x.t.titel)} ${kort(x.datum)}">${ico('check')}</button>`;

function statusLabels(x) {
  const l = [];
  if (x.datum === vandaag) l.push('<span class="tag tag-licht">Vandaag</span>');
  if (!isKlaar(x) && x.datum < vandaag) l.push('<span class="tag tag-gemist">Gemist</span>');
  if (x.dag !== x.standaard) l.push('<span class="tag">Verplaatst</span>');
  return l.join('');
}

const titelVan = (x) => (x.t.soort === 'wedstrijd' ? schema.wedstrijd.naam : SOORTNAAM[x.t.soort] || x.t.titel);

/*
 * Verticale tijdlijn met dagen. Wordt gebruikt op het dashboard (compact)
 * en in de weekweergave van het schema (met een grote kaart voor de eerstvolgende).
 */
function tijdlijn(dagen, { grootId = null, volgendeId = null } = {}) {
  const lijst = alle();
  return `<ol class="tijdlijn">${dagen.map((nr) => {
    const op = lijst.filter((x) => x.datum === nr);
    if (!op.length) {
      return `<li class="tl tl-rust${nr === vandaag ? ' tl-vandaag' : ''}">
        <span class="tl-stip"></span>
        <div class="tl-rij"><span class="tl-datum">${lang(nr)}</span><span class="pil">Rustdag</span></div>
      </li>`;
    }
    return op.map((x) => {
      const klaar = isKlaar(x);
      const cls = `tl tl-training${klaar ? ' tl-klaar' : ''}${x.id === volgendeId ? ' tl-volgende' : ''}${nr === vandaag ? ' tl-vandaag' : ''}`;
      if (x.id === grootId) {
        return `<li class="${cls} tl-groot">
          <span class="tl-stip"></span>
          <div class="held-kaart donker blauw">
            <div class="kunst" aria-hidden="true">${bergen(zaadVan(x.id), { top: 0.14, onder: 0.5 })}</div>
            <button class="held-knop" type="button" data-open="${x.id}" aria-label="Details van ${esc(titelVan(x))} openen">
              <span class="tl-datum">${lang(nr)}</span>
              <span class="held-km">${getal(x.t.km)}<small> km</small></span>
              <span class="held-tempo">${esc(doelTempo(x.t))}</span>
              <span class="held-labels"><span class="tag tag-donker">${esc(titelVan(x))}</span>${statusLabels(x)}</span>
              <span class="rond-pijl">${ico('arrowRight')}</span>
            </button>
            ${checkKnop(x, ' check-licht')}
          </div>
        </li>`;
      }
      return `<li class="${cls}">
        <span class="tl-stip"></span>
        <div class="tl-kaart">
          <button class="tl-knop" type="button" data-open="${x.id}" aria-label="Details van ${esc(titelVan(x))} openen">
            <span class="tl-datum">${lang(nr)}${statusLabels(x)}</span>
            <span class="tl-hoofd"><strong>${getal(x.t.km)} km</strong><span class="tl-soort">${esc(titelVan(x))}</span></span>
            <span class="tl-tempo">${esc(doelTempo(x.t))}${esc(gelopenTekst(x.id))}</span>
          </button>
          ${checkKnop(x)}
        </div>
      </li>`;
    }).join('');
  }).join('')}</ol>`;
}

/* ---------- Pagina: Home ---------- */

function tekenHome() {
  const lijst = alle();
  const v = volgende();
  const klaar = lijst.filter(isKlaar).length;
  const pct = (klaar / lijst.length) * 100;
  const c = cijfers(start, race);
  const rest = lijst.filter((x) => !isKlaar(x));
  const w = schema.wedstrijd;
  const dagenTot = race - vandaag;
  const tijdPct = (klem(vandaag - start, 0, race - start) / (race - start)) * 100;

  // Aankomende 7 dagen (vanaf vandaag of vanaf de start van het schema)
  const eerste = Math.max(vandaag, start);
  const dagen = [];
  for (let d = eerste; d < eerste + 7 && d <= race; d++) dagen.push(d);

  const naam = schema.naam ? esc(schema.naam) : '';
  const countdown = dagenTot > 1 ? `Nog <strong>${dagenTot}</strong> dagen tot de wedstrijd`
    : dagenTot === 1 ? 'Morgen is het zover'
    : dagenTot === 0 ? '<strong>Vandaag</strong> is de wedstrijd. Succes!'
    : 'Wedstrijd gelopen';

  $('view-home').innerHTML = `
    <header class="home-kop">
      <div class="kop-kunst" aria-hidden="true">${bergen(11, { top: 0.1, onder: 0.48 })}</div>
      <div class="kopbalk">${menuKnop()}</div>
      <p class="groet">${groet()}${naam ? ',' : '.'}</p>
      ${naam ? `<h1 class="naam">${naam}.</h1>` : ''}
      <p class="label doel-regel">${ico('flag')}<span>${esc(w.naam)} · ${esc(w.afstand)} · ${kort(race, false)} ${jaar(race)}</span></p>
    </header>

    <div class="home-raster">
      <div class="ha-volgende">${vandaagRegel()}${volgendeKaart(v)}${weerBlok(v)}${voorstelBanner()}${wrappedBanner()}</div>

      <section class="kaart voortgang ha-voortgang" aria-label="Je voortgang">
        <div class="vg-boven">
          ${ring(pct, { maat: 124, label: 'voltooid' })}
          <div class="vg-tekst">
            <span class="label">Je voortgang</span>
            <p class="vg-groot"><strong>${klaar}</strong> van ${lijst.length} trainingen</p>
            <p class="sub">${rest.length ? `Nog ${rest.length} trainingen · ${km(som(rest, (x) => x.t.km))}` : 'Alle trainingen afgerond'}</p>
            ${streakPil()}
          </div>
        </div>
        <div class="tijdbalk">
          <p class="tb-tekst">${ico('flag')}<span>${countdown}</span></p>
          <div class="tb-spoor" aria-hidden="true">
            <span class="tb-vul" style="width:${tijdPct}%"></span>
            <span class="tb-loper" style="left:${tijdPct}%"></span>
          </div>
          <div class="tb-labels"><span>Start ${kort(start, false)}</span><span>${kort(race, false)}</span></div>
        </div>
      </section>

      <section class="tegels ha-tegels" aria-label="Kerncijfers">
        ${tegel('route', 'Afstand', getal(c.afstand), 'km', true)}
        ${tegel('clock', 'Looptijd', c.tijd ? duur(c.tijd).replace(/ (min|u)$/, '') : '0', c.tijd && duur(c.tijd).endsWith(' u') ? 'u' : 'min')}
        ${tegel('gauge', 'Gem. tempo', c.tempo ? tempoTekst(c.tempo) : '–', c.tempo ? '/km' : '')}
        ${tegel('circleCheck', 'Voltooid', String(klaar), `/ ${lijst.length}`)}
      </section>

      <section class="ha-aankomend" aria-label="Aankomend">
        <div class="sectiekop"><h2>Aankomend</h2><a class="tekstlink" href="#schema">Volledig schema ${ico('arrowRight')}</a></div>
        ${dagen.length ? tijdlijn(dagen, { volgendeId: v && v.id }) : '<p class="leeg">Het schema is afgerond. Sterk gedaan!</p>'}
      </section>
    </div>`;
}

// Subtiele streak: hoeveel trainingen je op rij hebt voltooid
function streakPil() {
  const r = reeks();
  if (!r.gestart) return '';
  if (!r.huidig) {
    return `<span class="streak uit" title="Een gemiste training breekt je reeks">${ico('flame')}Begin een nieuwe reeks</span>`;
  }
  const uitleg = `${r.huidig} ${r.huidig === 1 ? 'training' : 'trainingen'} op rij voltooid, sinds ${lang(r.sinds)}${r.langste > r.huidig ? `. Langste reeks: ${r.langste}` : ''}`;
  return `<span class="streak" title="${uitleg}" aria-label="${uitleg}">${ico('flame')}<strong>${r.huidig}</strong> op rij<span class="streak-sinds"> · sinds ${kort(r.sinds, false)}</span></span>`;
}

function tegel(icoon, label, waarde, eenheid, accent = false) {
  return `<div class="tegel">
    <span class="label">${ico(icoon)}${label}</span>
    <span class="tegel-waarde${accent ? ' accent' : ''}">${waarde}${eenheid ? `<small>${eenheid}</small>` : ''}</span>
  </div>`;
}

// Staat er vandaag niets open, dan dat eerst zeggen
function vandaagRegel() {
  if (vandaag < start || vandaag > race) return '';
  const op = alle().filter((x) => x.datum === vandaag);
  if (op.some((x) => !isKlaar(x))) return '';
  return `<p class="vandaag-regel">${ico(op.length ? 'circleCheck' : 'moon')}${op.length ? 'Training van vandaag gedaan' : 'Vandaag rustdag'}</p>`;
}

function volgendeKaart(v) {
  if (!v) {
    const allesKlaar = alle().every(isKlaar);
    return `<div class="volgende-kaart donker">
      <div class="kunst" aria-hidden="true">${bergen(5, { top: 0.14, onder: 0.5 })}</div>
      <div class="vk-inhoud">
        <span class="label">${allesKlaar ? 'Schema voltooid' : 'Geen trainingen meer'}</span>
        <span class="vk-datum">${allesKlaar ? 'Alles afgevinkt' : 'Klaar met het schema'}</span>
        <span class="vk-regel">${ico('medal')}${esc(schema.wedstrijd.naam)}</span>
      </div>
    </div>`;
  }
  const est = geschatteTijd(v.t);
  return `<button class="volgende-kaart donker" type="button" data-open="${v.id}">
    <div class="kunst" aria-hidden="true">${bergen(zaadVan(v.id) + 3, { top: 0.14, onder: 0.5 })}</div>
    <span class="vk-inhoud">
      <span class="label">${v.datum === vandaag ? 'Vandaag' : 'Volgende training'}</span>
      <span class="vk-datum">${lang(v.datum)}</span>
      <span class="vk-regel">${ico('sneaker')}${km(v.t.km)} · ${esc(doelTempo(v.t))}</span>
      <span class="vk-meta">${esc(titelVan(v))}${est ? ` · ≈ ${duur(est)}` : ''}</span>
      <span class="vk-stappen">${v.t.stappen.map((s) => `<span>${esc(s.titel)}<em>${esc(s.detail || '')}</em></span>`).join('')}</span>
    </span>
    <span class="rond-pijl">${ico('arrowRight')}</span>
  </button>`;
}

/* ---------- Pagina: Schema ---------- */

function tekenSchema() {
  const w = schema.wedstrijd;
  let inhoud = '';
  if (ui.schemaTab === 'week') inhoud = schemaWeek();
  else if (ui.schemaTab === 'maand') inhoud = schemaMaand();
  else inhoud = schemaAlles();

  $('view-schema').innerHTML = `
    ${paginaKop('Trainingsschema', `${esc(w.naam)} · ${esc(w.afstand)} · ${schema.weken.length} weken`, 23)}
    ${segment('schematab', [['week', 'Week'], ['maand', 'Maand'], ['alles', 'Alles']], ui.schemaTab)}
    ${verschuivingRegel()}
    <div class="tab-inhoud">${inhoud}</div>`;
}

function schemaWeek() {
  const n = schema.weken.length;
  const eerste = start + ui.week * 7;
  const items = trainingenVan(ui.week);
  const gedaan = items.filter(isKlaar).length;
  const compleet = items.length > 0 && gedaan === items.length;
  const plan = weekPlan();
  const rustweek = plan.index(ui.week) === null;
  const label = rustweek ? 'Pauzeweek' : schema.weken[plan.index(ui.week)].label;
  const groot = items.find((x) => !isKlaar(x) && x.datum >= vandaag);
  const v = volgende();
  const dagen = Array.from({ length: 7 }, (_, i) => eerste + i);
  const overzicht = !rustweek && wrappedBeschikbaar(ui.week)
    ? `<button class="chip" type="button" data-wrapped="${ui.week}">${ico('zap')}Weekoverzicht</button>` : '';
  const pauzeKnop = kanPauzeren(ui.week) ? `<button class="chip" type="button" data-pauze="${ui.week}">Week overslaan</button>` : '';

  return `
    <div class="weeknav">
      <button class="icoknop" type="button" data-weekstap="-1" aria-label="Vorige week"${ui.week === 0 ? ' disabled' : ''}>${ico('chevronLeft')}</button>
      <div class="wn-midden">
        <span class="wn-titel">Week ${ui.week + 1}<span class="wn-van"> / ${n}</span></span>
        <span class="sub">${kort(eerste, false)} – ${kort(eerste + 6, false)}${label ? ` · ${esc(label)}` : ''}</span>
      </div>
      <button class="icoknop" type="button" data-weekstap="1" aria-label="Volgende week"${ui.week === n - 1 ? ' disabled' : ''}>${ico('chevronRight')}</button>
    </div>
    <div class="weekstatus">
      ${rustweek ? '<span class="weekteller">Geen trainingen</span>' : `<span class="weekteller${compleet ? ' compleet' : ''}">${compleet ? `<span class="vink-rond">${ico('check')}</span>` : ''}${gedaan}/${items.length} voltooid</span>
      <span class="sub">· ${km(som(items, (x) => x.t.km))} gepland</span>`}
      ${ui.week !== huidigeWeek() ? '<button class="chip" type="button" data-naarnu>Naar deze week</button>' : ''}
      ${overzicht}${pauzeKnop}
    </div>
    ${rustweek ? `<div class="kaart pauze-kaart">
        <p><strong>Rustweek.</strong> Deze week staat er geen training gepland. Je schema schuift een week op en de wedstrijd blijft op ${kort(race, false)}.</p>
        ${ui.week >= huidigeWeek() ? `<button class="chip" type="button" data-pauzeweg="${ui.week}">Pauze ongedaan maken</button>` : ''}
      </div>` : tijdlijn(dagen, { grootId: groot && groot.id, volgendeId: v && v.id })}
    <div class="voet-kunst" aria-hidden="true">${bergen(31 + ui.week, { top: 0.3, onder: 0.6 })}</div>`;
}

function schemaMaand() {
  const [j, m] = ui.maand;
  const eerste = Date.UTC(j, m, 1) / 864e5;
  const laatste = Date.UTC(j, m + 1, 0) / 864e5;
  const lijst = alle();
  const inMaand = lijst.filter((x) => x.datum >= eerste && x.datum <= laatste);
  const minM = [jaar(start), datumVan(start).getUTCMonth()];
  const maxM = [jaar(race), datumVan(race).getUTCMonth()];
  const isMin = j === minM[0] && m === minM[1];
  const isMax = j === maxM[0] && m === maxM[1];

  let cellen = '';
  for (let i = 0; i < weekdag(eerste); i++) cellen += '<span class="dag leeg"></span>';
  for (let d = eerste; d <= laatste; d++) {
    const op = lijst.filter((x) => x.datum === d);
    const binnen = d >= start && d <= race;
    const stippen = op.map((x) => {
      const s = isKlaar(x) ? 'klaar' : x.datum < vandaag ? 'gemist' : 'open';
      return `<i class="stip ${s}${x.t.soort === 'wedstrijd' ? ' race' : ''}"></i>`;
    }).join('');
    const cls = `dag${binnen ? '' : ' buiten'}${d === vandaag ? ' vandaag' : ''}${op.length ? ' heeft' : ''}`;
    const nr = datumVan(d).getUTCDate();
    cellen += op.length
      ? `<button type="button" class="${cls}" ${op.length > 1 ? `data-dagkeuze="${d}"` : `data-open="${op[0].id}"`} aria-label="${lang(d)}: ${op.map((x) => esc(titelVan(x)) + ' ' + km(x.t.km)).join(', ')}"><span class="dag-nr">${nr}</span><span class="dag-stippen">${stippen}</span><span class="dag-km">${getal(som(op, (x) => x.t.km))}</span></button>`
      : `<span class="${cls}"><span class="dag-nr">${nr}</span></span>`;
  }

  return `
    <div class="weeknav">
      <button class="icoknop" type="button" data-maandstap="-1" aria-label="Vorige maand"${isMin ? ' disabled' : ''}>${ico('chevronLeft')}</button>
      <div class="wn-midden"><span class="wn-titel">${hoofdletter(MAANDEN_LANG[m])}<span class="wn-van"> ${j}</span></span>
        <span class="sub">${inMaand.length} trainingen · ${km(som(inMaand, (x) => x.t.km))} gepland</span></div>
      <button class="icoknop" type="button" data-maandstap="1" aria-label="Volgende maand"${isMax ? ' disabled' : ''}>${ico('chevronRight')}</button>
    </div>
    <div class="kaart kalender">
      <div class="kal-kop">${DAGEN.map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="kal-raster">${cellen}</div>
    </div>
    <div class="legenda"><span><i class="stip klaar"></i>Voltooid</span><span><i class="stip open"></i>Gepland</span><span><i class="stip gemist"></i>Gemist</span></div>
    <div class="tegels drie">
      ${tegel('circleCheck', 'Voltooid', String(inMaand.filter(isKlaar).length), `/ ${inMaand.length}`)}
      ${tegel('route', 'Gelopen', getal(som(inMaand, loopKm)), 'km', true)}
      ${tegel('target', 'Gepland', getal(som(inMaand, (x) => x.t.km)), 'km')}
    </div>`;
}

function schemaAlles() {
  const nu = huidigeWeek();
  const plan = weekPlan();
  return `<ol class="weken-lijst">${schema.weken.map((_, i) => {
    const eerste = start + i * 7;
    const items = trainingenVan(i);
    const wk = plan.index(i) === null ? { label: 'Pauze' } : schema.weken[plan.index(i)];
    const gedaan = items.filter(isKlaar).length;
    const stippen = items.map((x) => `<i class="stip ${isKlaar(x) ? 'klaar' : x.datum < vandaag ? 'gemist' : 'open'}"></i>`).join('');
    return `<li><button type="button" class="week-rij${i === nu ? ' nu' : ''}" data-naarweek="${i}">
      <span class="wr-nr">${String(i + 1).padStart(2, '0')}</span>
      <span class="wr-tekst">
        <span class="wr-titel">Week ${i + 1}${i === nu ? ' <span class="tag tag-blauw">Nu</span>' : ''}${wk.label ? ` <span class="tag">${esc(wk.label)}</span>` : ''}</span>
        <span class="sub">${kort(eerste, false)} – ${kort(eerste + 6, false)} · ${km(som(items, (x) => x.t.km))}</span>
      </span>
      <span class="wr-stippen" aria-label="${gedaan} van ${items.length} voltooid">${stippen}</span>
    </button></li>`;
  }).join('')}</ol>`;
}

// Meer dan een training op een dag: eerst kiezen welke je wilt openen
function openDagkeuze(nr) {
  $('uitlegInhoud').innerHTML = `
    <div class="uitleg-kop">
      <span class="greep" aria-hidden="true"></span>
      <button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('x')}</button>
    </div>
    <div class="detail-body">
      <h2 class="sectietitel">${lang(nr)}</h2>
      ${alle().filter((x) => x.datum === nr).map((x) => `<button class="knop groot" type="button" data-open="${x.id}">${esc(titelVan(x))} · ${km(x.t.km)}</button>`).join('')}
    </div>`;
  $('uitleg').showModal();
}

/* ---------- Pagina: Statistieken ---------- */

function tekenStats() {
  const p = periode(ui.statsTab);
  const c = cijfers(p.van, p.tot);
  const lijst = alle();

  // Vergelijking met de vorige periode
  let vergelijking = '';
  if (ui.statsTab !== 'alles') {
    const vp = periode(ui.statsTab, -1);
    const vc = cijfers(vp.van, vp.tot);
    if (vc.afstand > 0) {
      const verschil = ((c.afstand - vc.afstand) / vc.afstand) * 100;
      vergelijking = `<span class="verschil${verschil < 0 ? ' min' : ''}">${ico(verschil < 0 ? 'trendDown' : 'trendUp')}${verschil > 0 ? '+' : ''}${Math.round(verschil)}% <span>t.o.v. ${vp.vorige}</span></span>`;
    } else {
      vergelijking = `<span class="verschil neutraal">Geen kilometers in ${vp.vorige}</span>`;
    }
  }

  // Cumulatieve afstand per dag: gepland (stippel) en gelopen (blauw)
  const lengte = Math.max(1, p.tot - p.van);
  const laatsteLoop = Math.max(0, ...c.gelopen.map((x) => x.datum));
  const eind = Math.min(p.tot, Math.max(vandaag, laatsteLoop));
  const plan = [], echt = [], scrub = [];
  let cp = 0, ce = 0;
  for (let d = p.van; d <= p.tot; d++) {
    const op = lijst.filter((x) => x.datum === d);
    cp += som(op, (x) => x.t.km);
    ce += som(op, loopKm);
    const x = (d - p.van) / lengte;
    plan.push([x, cp]);
    if (d <= eind) {
      echt.push([x, ce]);
      const vandaagGelopen = som(op, loopKm);
      scrub.push({
        html: `${getal(ce)}<small> km</small>`,
        label: `t/m ${kort(d)} · ${km(cp)} gepland${vandaagGelopen ? ` · +${km(vandaagGelopen)}` : ''}`,
      });
    }
  }

  // Tempoverdeling
  const zones = c.zonesKm ? verdeling(c.zones.map((z) => ({ label: z.label, pct: (z.km / c.zonesKm) * 100 }))) : '';

  // Wekelijks volume over het hele schema
  const nu = huidigeWeek();
  const weekItems = schema.weken.map((_, i) => {
    const items = trainingenVan(i);
    return { label: String(i + 1), waarde: som(items, loopKm), plan: som(items, (x) => x.t.km), actief: i === nu };
  });

  // Tempo over tijd (hele schema)
  const reeks = cijfers(start, race).tempoReeks;

  // Consistentie: per week per training een vakje
  const verwacht = lijst.filter((x) => x.datum <= vandaag);
  const consistent = verwacht.length ? Math.round((verwacht.filter(isKlaar).length / verwacht.length) * 100) : null;

  $('view-stats').innerHTML = `
    ${paginaKop('Statistieken', `${hoofdletter(p.label)}`, 47)}
    ${segment('statstab', [['week', 'Week'], ['maand', 'Maand'], ['alles', 'Heel schema']], ui.statsTab)}

    <div class="stats-raster tab-inhoud">
      ${progressieKaart()}
      <section class="stats-held donker" aria-label="Totale afstand">
        <div class="sh-vlak" data-scrub-vlak>
          <div class="sh-boven">
            <span class="label">Totale afstand</span>
            <p class="sh-getal" data-scrub-waarde>${getal(c.afstand)}<small> km</small></p>
            <p class="sh-plan" data-scrub-label>van ${km(c.geplandKm)} gepland</p>
            ${vergelijking}
          </div>
          ${lijnGrafiek([{ punten: plan, soort: 'plan' }, { punten: echt, soort: 'hoofd' }], { hoogte: 150, scrub })}
        </div>
        <div class="sh-strip">
          <div>${ico('timer')}<strong>${c.tempo ? tempoTekst(c.tempo) : '–'}<small>${c.tempo ? ' /km' : ''}</small></strong><span>Gem. tempo</span></div>
          <div>${ico('clock')}<strong>${c.tijd ? duur(c.tijd) : '–'}</strong><span>Looptijd</span></div>
          <div>${ico('circleCheck')}<strong>${c.klaar}<small> / ${c.lijst.length}</small></strong><span>Trainingen</span></div>
        </div>
        ${c.gelopen.length ? '' : '<p class="sh-leeg">Nog geen gelopen trainingen in deze periode.</p>'}
      </section>

      <section class="tegels stats-tegels" aria-label="Meer cijfers">
        ${tegel('route', 'Gem. afstand', c.gemAfstand ? getal(c.gemAfstand) : '–', c.gemAfstand ? 'km' : '')}
        ${tegel('mountain', 'Langste loop', c.langste ? getal(c.langste) : '–', c.langste ? 'km' : '')}
        ${tegel('zap', 'Snelste tempo', c.snelste ? tempoTekst(c.snelste) : '–', c.snelste ? '/km' : '', true)}
        ${tegel('target', 'Naleving', c.naleving === null ? '–' : String(Math.round(c.naleving)), c.naleving === null ? '' : '%')}
      </section>

      ${raceKaart()}
      ${recordKaart()}
      ${badgeKaart()}
      ${hartslagKaart()}

      <section class="kaart grafiek-kaart" aria-label="Tempoverdeling">
        <div class="gk-kop"><h2>Tempoverdeling</h2><span class="sub">per km</span></div>
        ${zones || '<p class="leeg">Vul bij een training je gelopen km én tijd in om je tempoverdeling te zien.</p>'}
      </section>

      <section class="kaart grafiek-kaart" aria-label="Wekelijks volume">
        <div class="gk-kop"><h2>Wekelijks volume</h2><span class="legenda-mini"><i class="lm-blauw"></i>gelopen <i class="lm-plan"></i>gepland</span></div>
        ${staafGrafiek(weekItems, { hoogte: 130 })}
        <p class="as-label">week</p>
      </section>

      <section class="kaart grafiek-kaart" aria-label="Tempo over tijd">
        <div class="gk-kop"><h2>Tempo over tijd</h2><span class="sub">hele schema</span></div>
        ${reeks.length >= 2 ? tempoGrafiek(reeks) : '<p class="leeg">Na twee trainingen met ingevulde km en tijd zie je hier hoe je tempo zich ontwikkelt.</p>'}
      </section>

      <section class="kaart grafiek-kaart" aria-label="Consistentie">
        <div class="gk-kop"><h2>Consistentie</h2><span class="sub">${consistent === null ? 'nog niet gestart' : `${consistent}% tot nu toe`}</span></div>
        <div class="consistentie">${schema.weken.map((_, i) => `<div class="cs-week${i === nu ? ' nu' : ''}" title="Week ${i + 1}">${trainingenVan(i).map((x) =>
          `<i class="${isKlaar(x) ? 'klaar' : x.datum < vandaag ? 'gemist' : 'open'}"></i>`).join('')}<span>${i + 1}</span></div>`).join('')}</div>
      </section>

      ${routeKaart()}
    </div>`;
}

// Racevoorspelling: eindtijd, tempo en snelheid
function raceKaart() {
  const keuze = gekozenRace();
  const v = voorspelling(vandaag, keuze.km);
  const w = schema.wedstrijd;
  const isWed = keuze.id === 'wed';
  const kop = `<div class="gk-kop"><h2>Racevoorspelling</h2><span class="sub">${isWed ? `${esc(w.afstand)} · ${kort(race, false)}` : esc(keuze.label)}</span></div>
    ${segment('racekm', raceAfstanden().map((r) => [r.id, r.label]), keuze.id)}`;
  if (!v) {
    return `<section class="kaart grafiek-kaart race-kaart" aria-label="Racevoorspelling">${kop}
      <p class="leeg">Vul bij een training van minimaal 3 km je gelopen km én tijd in. Dan rekent de app je verwachte eindtijd uit.</p>
    </section>`;
  }
  return `<section class="kaart grafiek-kaart race-kaart" aria-label="Racevoorspelling">${kop}
    ${raceHoofd(v, keuze)}
    <div class="rv-cijfers">
      <div><span class="label">${ico('timer')}Tempo</span><strong>${tempoTekst(v.tempo)}<small> /km</small></strong></div>
      <div><span class="label">${ico('gauge')}Snelheid</span><strong>${getal(3600 / v.tempo)}<small> km/u</small></strong></div>
    </div>
  </section>`;
}

// Verwachte eindtijd, met eronder hoeveel sneller/langzamer sinds de eerste week
function raceHoofd(v, keuze) {
  const p = voorspellingVerloop(keuze.km);
  const titel = keuze.id === 'wed' ? 'Verwachte eindtijd' : `Verwachte tijd ${keuze.label}`;
  const verschil = p.length >= 2 ? p[p.length - 1].tijd - p[0].tijd : 0;
  const trend = Math.abs(verschil) < 1 ? '' : verschil < 0
    ? `<span class="verschil">${ico('trendUp')}${klok(-verschil)} sneller <span>sinds week ${p[0].w + 1}</span></span>`
    : `<span class="verschil min">${ico('trendDown')}${klok(verschil)} langzamer <span>sinds week ${p[0].w + 1}</span></span>`;
  return `<button class="rv-hoofd" type="button" data-uitleg="eindtijd" aria-label="${titel} ${klok(v.tijd)}. Tik voor uitleg over de berekening">
    <span class="label">${ico('flag')}${titel}</span>
    <span class="rv-info" aria-hidden="true">${ico('info')}</span>
    <p class="rv-tijd">${klok(v.tijd)}</p>
    ${trend}
  </button>`;
}

// Uitleg bij de verwachte eindtijd: welke loop, welke formule, welke andere lopen er meededen
function openUitleg() {
  const keuze = gekozenRace();
  const v = voorspelling(vandaag, keuze.km);
  if (!v) return;
  const p = voorspellingVerloop(keuze.km);
  const verschil = p.length >= 2 ? p[p.length - 1].tijd - p[0].tijd : 0;
  const van = v.anker - VENSTER + 1;
  const bron = (e) => (garminAct(e.x.id) ? (e.deel ? 'snelste 5 km van je Garmin-loop' : 'hele Garmin-loop') : 'hele loop');
  const rijen = v.kandidaten.slice(0, 6).map((e, i) => `<li class="${i === 0 ? 'wint' : ''}">
      <span class="rc-tekst"><span class="rc-label">${km(e.km)} in ${klok(e.sec)}</span>
      <span class="rc-sub">${kort(e.x.datum)} · ${esc(titelVan(e.x))} · ${bron(e)}</span></span>
      <strong class="rc-waarde">${klok(e.tijd)}</strong></li>`).join('');
  const meer = v.kandidaten.length - 6;

  $('uitlegInhoud').innerHTML = `
    <div class="uitleg-kop">
      <span class="greep" aria-hidden="true"></span>
      <button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('x')}</button>
    </div>
    <div class="detail-body">
      <span class="label">${ico('flag')}${keuze.id === 'wed' ? 'Verwachte eindtijd' : 'Verwachte tijd'}</span>
      <h2 class="uitleg-titel">${klok(v.tijd)} <small>op ${esc(keuze.label)}</small></h2>
      <p class="sub">Een schatting van je tijd ${keuze.id === 'wed' ? 'op de wedstrijd' : `op ${esc(keuze.label)}`} (${tempoTekst(v.tempo)} /km), gebaseerd op je eigen lopen.</p>

      <h3 class="sectietitel">Waar is het op gebaseerd?</h3>
      <p class="uitleg-tekst">Je beste prestatie van de laatste 4 weken: <strong>${km(v.km)} in ${klok(v.sec)}</strong> (${kort(v.x.datum)} · ${esc(titelVan(v.x))}, ${bron(v)}).</p>
      ${v.oud ? `<p class="uitleg-noot">Je hebt de laatste 4 weken geen loop ingevuld. Daarom gebruikt de app de 4 weken rond je laatste loop (${kort(van, false)} t/m ${kort(v.anker, false)}).</p>` : ''}

      <h3 class="sectietitel">Zo wordt het berekend</h3>
      <div class="formule">
        <span class="formule-naam">Formule van Riegel</span>
        <code>tijd = T × (D ÷ d)<sup>1,06</sup></code>
        <span class="formule-uit">${klok(v.sec)} × (${getal(v.afstand, 4)} ÷ ${getal(v.km, 2)})<sup>1,06</sup> = <strong>${klok(v.tijd)}</strong></span>
      </div>
      <ol class="uitleg-stappen">
        <li><strong>Welke lopen tellen mee?</strong> Alle lopen van minimaal 3 km met km én tijd, uit de 4 weken tot ${v.oud ? kort(v.anker, false) : 'vandaag'} (${v.aantal} ${v.aantal === 1 ? 'loop' : 'lopen'}). De wedstrijd zelf telt niet mee. Bij een Garmin-loop kijkt de app naar je snelste 5 km, zodat rustige herstelstukken van een interval je tijd niet drukken.</li>
        <li><strong>Omrekenen.</strong> Elk stuk wordt omgerekend naar de wedstrijdafstand (T = jouw tijd, d = jouw afstand, D = ${getal(v.afstand, 4)} km). De 1,06 zorgt dat je op langere afstanden iets langzamer wordt.</li>
        <li><strong>De snelste telt.</strong> De laagste omgerekende tijd is je verwachte eindtijd. Door het venster van 4 weken beweegt de tijd mee met je vorm: oude lopen vallen vanzelf af.</li>
      </ol>

      <h3 class="sectietitel">Alle meetellende prestaties</h3>
      <ul class="records uitleg-lijst">${rijen}</ul>
      ${meer > 0 ? `<p class="sub">En nog ${meer} andere.</p>` : ''}
      ${Math.abs(verschil) >= 1 ? `<p class="uitleg-tekst">Sinds week ${p[0].w + 1} is je voorspelling <strong>${klok(Math.abs(verschil))} ${verschil < 0 ? 'sneller' : 'langzamer'}</strong> geworden (${klok(p[0].tijd)} → ${klok(p[p.length - 1].tijd)}).</p>` : ''}

      <p class="uitleg-noot">Let op: dit is een schatting, geen garantie. Hij klopt het best als je weken lang goed hebt getraind en je beste loop minstens een flink deel van de wedstrijdafstand is. Hitte, parcours en dagvorm maken uiteindelijk het verschil.</p>
    </div>`;
  const dlg = $('uitleg');
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('.sheet-binnen').scrollTop = 0;
}

// Beste prestaties over het hele schema
function recordKaart() {
  const r = records();
  const rij = (icoon, label, waarde, sub) => `<li>
    <span class="rc-ico">${ico(icoon)}</span>
    <span class="rc-tekst"><span class="rc-label">${label}</span><span class="rc-sub">${sub}</span></span>
    <strong class="rc-waarde">${waarde}</strong></li>`;
  const rijen = [
    r.langste && rij('mountain', 'Langste loop', km(loopKm(r.langste)), `${kort(r.langste.datum)} · ${esc(titelVan(r.langste))}`),
    r.snelste && rij('zap', 'Snelste tempo', `${tempoTekst(topTempo(r.snelste).sec)} /km`, `${kort(r.snelste.datum)} · ${topTempo(r.snelste).werk ? 'werkstukken' : km(invoerKm(r.snelste))}`),
    r.besteKm && rij('timer', 'Snelste kilometer', `${tempoTekst(garminBeste(r.besteKm.a, 1000))} /km`, `${kort(r.besteKm.x.datum)} · ${esc(titelVan(r.besteKm.x))}`),
    r.beste5 && rij('target', 'Beste 5 km', klok(garminBeste(r.beste5.a, 5000)), `${kort(r.beste5.x.datum)} · ${tempoTekst(garminBeste(r.beste5.a, 5000) / 5)} /km`),
    r.beste10 && rij('target', 'Beste 10 km', klok(garminBeste(r.beste10.a, 10000)), `${kort(r.beste10.x.datum)} · ${tempoTekst(garminBeste(r.beste10.a, 10000) / 10)} /km`),
    r.langsteTijd && rij('clock', 'Langste looptijd', klok(loopSec(r.langsteTijd)), `${kort(r.langsteTijd.datum)} · ${km(loopKm(r.langsteTijd))}`),
    r.besteWeek && rij('route', 'Beste week', km(r.besteWeek.km), `week ${r.besteWeek.w + 1}`),
    r.reeks > 1 && rij('flame', 'Langste reeks', `${r.reeks}×`, 'trainingen op rij voltooid'),
  ].filter(Boolean);
  return `<section class="kaart grafiek-kaart" aria-label="Beste prestaties">
    <div class="gk-kop"><h2>Beste prestaties</h2><span class="sub">hele schema</span></div>
    ${rijen.length ? `<ul class="records">${rijen.join('')}</ul>` : '<p class="leeg">Je eerste records verschijnen hier zodra je trainingen afvinkt.</p>'}
  </section>`;
}

function tempoGrafiek(reeks) {
  const van = reeks[0].datum, tot = reeks[reeks.length - 1].datum;
  const punten = reeks.map((r) => [tot === van ? 0 : (r.datum - van) / (tot - van), r.tempo]);
  const snel = Math.min(...reeks.map((r) => r.tempo));
  const traag = Math.max(...reeks.map((r) => r.tempo));
  return `<div class="tempo-graf">
    <div class="tg-as"><span>${tempoTekst(snel)}</span><span>${tempoTekst(traag)}</span></div>
    ${lijnGrafiek([{ punten, soort: 'hoofd' }], { hoogte: 110, omgekeerd: true })}
  </div>
  <div class="tb-labels"><span>${kort(van, false)}</span><span>${kort(tot, false)}</span></div>`;
}

/* ---------- Trainingsdetails ---------- */

const detail = $('detail');

function openDetail(id) {
  ui.detail = id;
  tekenDetail();
  if (!detail.open) detail.showModal();
  detail.querySelector('.sheet-binnen').scrollTop = 0;
  ruimteBovenaan();
}

// Het donkere bovenblok blijft staan; zorg dat een aangetikt invulveld er niet achter terechtkomt
function ruimteBovenaan() {
  const blad = detail.querySelector('.sheet-binnen');
  const blok = blad.querySelector('.detail-held');
  if (blok) blad.style.scrollPaddingTop = blok.offsetHeight + 8 + 'px';
}

function tekenDetail() {
  const x = vind(ui.detail);
  if (!x) return;
  const { t } = x;
  const klaar = isKlaar(x);
  const g = staat.gelopen[x.id] || {};
  const est = geschatteTijd(t);
  const eerste = start + x.w * 7;
  // Hertekenen tijdens het typen (bijv. na synchroniseren) mag de cursor niet kwijtraken
  const actief = document.activeElement;
  const focusVeld = actief && detail.contains(actief) && actief.dataset.veld;

  const stappen = t.stappen.map((s) => `
    <li>
      <div class="stap-hoofd"><span class="stap-titel">${esc(s.titel)}</span><span class="stap-detail">${esc(s.detail || '')}</span></div>
      ${schema.rustigTempo && /rustig/i.test(s.detail || '') ? `<span class="stap-noot">${esc(t.rustigTempo || schema.rustigTempo)}</span>` : ''}
      ${s.rust ? `<span class="stap-rust">${esc(s.rust)}</span>` : ''}
    </li>`).join('');

  const opties = DAGEN.map((_, i) => `<option value="${i + 1}"${i + 1 === x.dag ? ' selected' : ''}>${kort(eerste + i)}${i + 1 === x.standaard ? ' (standaard)' : ''}</option>`).join('');

  if (staat.ontwerp === 'modular') {
    const titel = t.soort === 'wedstrijd' ? schema.wedstrijd.naam : t.titel;
    const stapLijst = t.stappen.map((s) => `
      <li>
        <span class="mt-stip" aria-hidden="true"></span>
        <div class="mt-tekst"><strong>${esc(s.titel)}</strong><span>${esc(s.detail || '')}</span>
        ${schema.rustigTempo && /rustig/i.test(s.detail || '') ? `<em>${esc(t.rustigTempo || schema.rustigTempo)}</em>` : ''}
        ${s.rust ? `<em>${esc(s.rust)}</em>` : ''}</div>
      </li>`).join('');
    $('detailInhoud').innerHTML = `
    <div class="md-kop">
      <button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('chevronLeft')}</button>
      <span class="md-kopnaam">Trainingdetails</span>
      <span class="md-week">Week ${x.w + 1}</span>
    </div>
    <div class="detail-body md-body">
      <p class="md-soort">${esc(SOORTNAAM[t.soort] || t.titel)} · ${lang(x.datum)}</p>
      <h2 class="md-titel">${esc(titel)}<span>${getal(t.km)} km</span></h2>
      <p class="md-tempo">${ico('clock')}${est ? '≈ ' + duur(est) + ' · ' : ''}${esc(doelTempo(t))}</p>
      <div class="dh-labels">${statusLabels(x)}${klaar ? '<span class="tag tag-blauw">Voltooid</span>' : ''}</div>

      <section class="md-kaart"><h3>Trainingsopbouw</h3><ol class="md-lijst">${stapLijst}</ol></section>
      ${horlogeKnop(x)}
      ${routeBlok(t)}

      <section class="md-kaart"><h3>Gelopen</h3>
        <div class="velden">
          <label>Afstand (km)<input class="veld" data-veld="km" inputmode="decimal" placeholder="${getal(t.km)}" value="${esc(g.km || '')}"${kmOngeldig(g.km) ? ' aria-invalid="true"' : ''}></label>
          <label>Looptijd<input class="veld" data-veld="tijd" inputmode="numeric" placeholder="uu:mm:ss" value="${esc(g.tijd || '')}"${tijdOngeldig(g.tijd) ? ' aria-invalid="true"' : ''}></label>
        </div>
        <p class="tempo-regel">${tempoRegel(g)}</p>
      </section>
      ${garminBlok(x, g)}
      ${t.vasteDag ? '' : `<label class="verplaats">${ico('move')}Dag verplaatsen<select class="veld" data-standaard="${x.standaard}">${opties}</select></label>`}
      <button class="knop groot md-voltooi${klaar ? '' : ' primair'}" type="button" data-check="${x.id}">
        ${klaar ? ico('undo') + 'Ongedaan maken' : ico('circleCheck') + 'Training voltooien'}
      </button>
    </div>`;
  } else
  $('detailInhoud').innerHTML = `
    <div class="detail-held donker">
      <div class="kunst" aria-hidden="true">${bergen(zaadVan(x.id) + 9, { top: 0.12, onder: 0.48 })}</div>
      <div class="dh-balk"><span class="greep" aria-hidden="true"></span><button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('x')}</button></div>
      <span class="label">${esc(SOORTNAAM[t.soort] || t.titel)} · Week ${x.w + 1}</span>
      <h2 class="dh-titel">${esc(t.soort === 'wedstrijd' ? schema.wedstrijd.naam : t.titel)}</h2>
      <p class="dh-km">${getal(t.km)}<small> km</small></p>
      <p class="dh-tempo">${esc(doelTempo(t))}</p>
      <div class="dh-labels">${statusLabels(x)}${klaar ? '<span class="tag tag-blauw">Voltooid</span>' : ''}</div>
      <div class="dh-tegels">
        <div><span class="label">${ico('clock')}Geschatte tijd</span><strong>${est ? '≈ ' + duur(est) : '–'}</strong></div>
        <div><span class="label">${ico('calendar')}Datum</span><strong>${lang(x.datum)}</strong></div>
      </div>
    </div>

    <div class="detail-body">
      <h3 class="sectietitel">Opbouw</h3>
      <ol class="stappen">${stappen}</ol>
      ${horlogeKnop(x)}
      ${routeBlok(t)}

      <h3 class="sectietitel">Jouw loop</h3>
      <div class="velden">
        <label>Gelopen km<input class="veld" data-veld="km" inputmode="decimal" placeholder="${getal(t.km)}" value="${esc(g.km || '')}"${kmOngeldig(g.km) ? ' aria-invalid="true"' : ''}></label>
        <label>Tijd<input class="veld" data-veld="tijd" inputmode="numeric" placeholder="uu:mm:ss" value="${esc(g.tijd || '')}"${tijdOngeldig(g.tijd) ? ' aria-invalid="true"' : ''}></label>
      </div>
      <p class="tempo-regel">${tempoRegel(g)}</p>
      ${garminBlok(x, g)}
      ${t.vasteDag ? '' : `<label class="verplaats">${ico('move')}Verplaats naar<select class="veld" data-standaard="${x.standaard}">${opties}</select></label>`}

      <button class="knop groot${klaar ? '' : ' primair'}" type="button" data-check="${x.id}">
        ${klaar ? ico('undo') + 'Voltooiing ongedaan maken' : ico('circleCheck') + 'Markeer als voltooid'}
      </button>
    </div>`;

  if (focusVeld) {
    const veld = detail.querySelector(`[data-veld="${focusVeld}"]`);
    veld.focus({ preventScroll: true });
    veld.setSelectionRange(veld.value.length, veld.value.length);
  }
}

const tempoRegel = (g) => (kmOngeldig(g.km)
  ? `<span class="tijd-fout">Dit is geen geldige afstand: vul een getal tot ${MAX_KM} km in.</span>`
  : tijdOngeldig(g.tijd)
  ? '<span class="tijd-fout">Dit is geen geldige tijd: minuten en seconden gaan tot 59.</span>'
  : tempo(g) ? `Gemiddeld tempo: <strong>${tempo(g)}</strong>` : '');

// Wat de app uit Garmin leest, om te kunnen zien waarom onderdelen er wel of niet staan
function techDetails(a) {
  const ruw = a.beste && a.beste.ruw;
  const typed = (a.splits || []).map((s) => `${esc(s.soort)}: ${s.aantal}× · ${Math.round(s.afstand)} m · ${Math.round(s.duur)} s`);
  if (!ruw && !typed.length) return '';
  const rondes = (ruw || []).map((r, i) => `ronde ${i + 1}: soort ${r[0]} · ${r[1]} m · ${r[2]} s`);
  return `<details class="sub"><summary>Technische details</summary>
    ${rondes.length ? `<p>Rondes in het bestand (soort 0 = actief, 1 = rust, 2 = opwarmen, 3 = uitlopen, 4 = herstel, 5 = interval):<br>${rondes.join('<br>')}</p>` : ''}
    ${typed.length ? `<p>Lijst van Garmin:<br>${typed.join('<br>')}</p>` : ''}</details>`;
}

// Splits bekijken en aanpassen: elke split los met soort, afstand en tempo; extra splits toevoegen
function splitsEditor(a) {
  const lijst = garminOnderdelen(a) || [];
  const eigen = Array.isArray(a.eigen) && a.eigen.length;
  const rijen = lijst.map((o, i) => {
    const tempoWaarde = o.afstand > 0 && o.duur > 0 ? tempoTekst(o.duur / (o.afstand / 1000)) : '';
    const soorten = Object.entries(GARMIN_SOORTEN).map(([k, n]) => `<option value="${k}"${k === o.soort ? ' selected' : ''}>${n}</option>`).join('');
    return `<li class="split-rij">
      <select data-split="${i}" data-sveld="soort" aria-label="Soort">${soorten}</select>
      <input data-split="${i}" data-sveld="afstand" inputmode="numeric" value="${Math.round(o.afstand)}" aria-label="Afstand in meters"><span class="split-eenheid">m</span>
      <input data-split="${i}" data-sveld="tempo" inputmode="numeric" value="${tempoWaarde}" placeholder="m:ss" aria-label="Tempo per km"><span class="split-eenheid">/km</span>
      <button class="knop" type="button" data-splitop="${i}" aria-label="Omhoog"${i ? '' : ' disabled'}>↑</button>
      <button class="knop" type="button" data-splitneer="${i}" aria-label="Omlaag"${i < lijst.length - 1 ? '' : ' disabled'}>↓</button>
      <button class="knop" type="button" data-splitweg="${i}" aria-label="Verwijderen">×</button>
    </li>`;
  }).join('');
  return `<div class="splits-editor" data-splitsid="${a.id}">
    <h4 class="label">Werkstukken · alle splits in volgorde${eigen ? ' (aangepast)' : ''}</h4>
    <p class="sub">Het herstel tussen de werkstukken staat hier ook, en telt niet mee in het tempo van de werkstukken. Pas soort, afstand of tempo aan als het horloge het niet goed heeft.</p>
    ${lijst.length ? `<ul class="records">${rijen}</ul>` : '<p class="sub">Er zijn nog geen splits uitgelezen. Voeg ze hieronder zelf toe.</p>'}
    <button class="knop" type="button" data-splitbij="${a.id}">+ Split toevoegen</button>
    ${eigen ? `<button class="knop" type="button" data-splitterug="${a.id}">Terug naar die van het horloge</button>` : ''}
    <button class="knop" type="button" data-splitsluit>Klaar</button>
  </div>`;
}

// Het eigen scherm (tabje) met alle splits van een loop
function splitsScherm(actId) {
  const g = staat.garmin, a = g && g.acts && g.acts[actId];
  const dlg = $('splitsDialoog');
  if (!a) return;
  const binnen = $('splitsInhoud'), top = binnen.scrollTop;
  binnen.innerHTML = `<div class="splits-kop"><span>Splits aanpassen</span><button class="icoknop" type="button" data-splitsluit aria-label="Sluiten">×</button></div>${splitsEditor(a)}`;
  if (!dlg.open) dlg.showModal();
  binnen.scrollTop = top;
}

// Na een wijziging: het scherm, de lijst eronder en de pagina erachter bijwerken
function splitsVernieuw(actId) {
  bewaar();
  splitsScherm(actId);
  const blok = detail.querySelector('.garmin-blok');
  if (blok && ui.detail) blok.outerHTML = garminBlok(vind(ui.detail), staat.gelopen[ui.detail] || {});
  tekenPagina();
}

// Een wijziging in de splits van deze loop bewaren en de details opnieuw tekenen
function splitsWijzig(actId, wijzig) {
  const g = staat.garmin, a = g && g.acts && g.acts[actId];
  if (!a) return;
  const lijst = (Array.isArray(a.eigen) && a.eigen.length ? a.eigen : garminBeginSplits(a)).map((o) => ({ ...o }));
  wijzig(lijst);
  g.eigen = g.eigen || {};
  if (lijst.length) { a.eigen = g.eigen[actId] = lijst; }
  else { delete a.eigen; delete g.eigen[actId]; }
  splitsVernieuw(actId);
}

// Details van de gekoppelde Garmin-loop: snelste stukken en, bij een interval, de onderdelen
function garminBlok(x, g) {
  const a = garminGekoppeld(x.id);
  if (!a) return '';
  const eigen = g.bron !== 'garmin' && (g.km || g.tijd);
  const rij = (label, sub, waarde) => `<li><span class="rc-tekst"><span class="rc-label">${label}</span>${sub ? `<span class="rc-sub">${sub}</span>` : ''}</span><strong class="rc-waarde">${waarde}</strong></li>`;
  const rijen = [];
  const afstand = (m) => (m < 1000 ? `${Math.round(m)} m` : km(m / 1000));
  const onderdelen = garminIsWorkout(a) ? garminOnderdelen(a) : null;
  if (onderdelen) {
    // Een workout: de onderdelen in de volgorde waarin je ze liep (warming-up, werkstuk, herstel, werkstuk, ..., uitlopen)
    // Hoofdlijst: warming-up, werkstukken (tikken opent de splits), uitlopen, elk met gemiddeld tempo
    const groep = (soort, naam, tik) => {
      const m = garminSom(onderdelen, soort);
      if (!m) return;
      const sub = `${m.aantal > 1 ? `${m.aantal}× · samen ` : ''}${afstand(m.afstand)} · ${klok(m.duur)}`;
      const waarde = `${m.afstand >= 100 ? `${tempoTekst(m.tempo)} /km` : klok(m.duur)}`;
      if (!tik) return rijen.push(rij(naam, sub, waarde));
      rijen.push(`<li class="split-groep"><button type="button" class="split-groepknop" data-splitsopen="${a.id}"><span class="rc-tekst"><span class="rc-label">${naam} ›</span><span class="rc-sub">${sub} · tik voor alle splits</span></span><strong class="rc-waarde">${waarde}</strong></button></li>`);
    };
    groep('warmup', 'Warming-up');
    groep('werk', 'Werkstukken', true);
    groep('uitlopen', 'Uitlopen');
    groep('overig', 'Overig');
  } else {
    rijen.push(`<li class="split-groep"><button type="button" class="split-groepknop" data-splitsopen="${a.id}"><span class="rc-tekst"><span class="rc-label">Splits zelf invullen ›</span><span class="rc-sub">Het horloge gaf geen onderdelen</span></span></button></li>`);
    const w = garminActief(a);
    if (w) rijen.push(rij('Werkstukken', `${w.aantal}× · samen ${afstand(w.afstand)}`, `${tempoTekst(w.tempo)} /km`));
    for (const s of a.splits || []) {
      if (s.soort === 'INTERVAL_ACTIVE' || !GARMIN_SPLITS[s.soort] || !(s.afstand > 0 && s.duur > 0)) continue;
      rijen.push(rij(GARMIN_SPLITS[s.soort], `${s.aantal}× · samen ${afstand(s.afstand)}`, `${tempoTekst(s.duur / (s.afstand / 1000))} /km`));
    }
  }
  const km1 = garminBeste(a, 1000), km5 = garminBeste(a, 5000), km10 = garminBeste(a, 10000);
  if (km1 > 0) rijen.push(rij('Snelste kilometer', '', `${tempoTekst(km1)} /km`));
  if (km5 > 0) rijen.push(rij('Snelste 5 km', `${tempoTekst(km5 / 5)} /km`, klok(km5)));
  if (km10 > 0) rijen.push(rij('Snelste 10 km', `${tempoTekst(km10 / 10)} /km`, klok(km10)));
  if (a.hr > 0) rijen.push(rij('Gemiddelde hartslag', '', `${Math.round(a.hr)} <small>slagen/min</small>`));
  // Uitleg bij de onderdelen: waarom staan ze er niet (nog niet uitgelezen, of het bestand maakt geen onderscheid)?
  let onderdeelTekst = '';
  if (!onderdelen && a.afstand >= 1000) {
    const info = a.beste && a.beste.v >= GARMIN_ANALYSE_VERSIE ? a.beste.rondeInfo : null;
    const fout = staat.garmin && staat.garmin.analyseFout;
    onderdeelTekst = garminAnalyseBezig ? 'De onderdelen van deze loop worden uitgelezen…'
      : fout ? `De onderdelen konden niet worden uitgelezen: ${esc(fout)}`
      : info ? `Het bestand van Garmin heeft ${info.n} ${info.n === 1 ? 'ronde' : 'rondes'} zonder onderscheid tussen warming-up, werkstuk en herstel. Loop je dit als workout op je horloge, dan staan de onderdelen hier in volgorde.`
      : 'De onderdelen van deze loop zijn nog niet uitgelezen.';
  }
  return `<div class="garmin-blok">
    <h4 class="label">${ico('zap')}Van Garmin · ${esc(a.naam || 'Loop')}</h4>
    <ul class="records">${rijen.join('')}</ul>
    ${garminRoute(a) ? `<h4 class="label route-titel">${ico('route')}Jouw route</h4><div class="route-blok">${routeSvg(garminRoute(a))}</div>` : ''}
    ${hrBlok(a)}
    ${onderdeelTekst ? `<p class="sub">${onderdeelTekst}</p>` : ''}
    ${techDetails(a)}
    <button class="knop" type="button" data-garminopnieuw="${a.id}"${garminAnalyseBezig ? ' disabled' : ''}>Onderdelen opnieuw uitlezen</button>
    <p class="sub">${eigen ? 'Je hebt zelf km of tijd ingevuld, dus de statistieken gebruiken jouw cijfers. Maak beide velden leeg om weer die van Garmin te gebruiken.' : 'Km en tijd zijn ingevuld vanuit Garmin. Pas je iets aan, dan gebruikt de app jouw cijfers.'}</p>
  </div>`;
}

/* ---------- Komoot-route bij een training ---------- */

const plek = () => staat.plek || schema.standaardPlek || '';

// Routes voor de gekozen plek (hoofdletters maken niet uit)
function routesVoor(naam) {
  const sleutel = Object.keys(schema.routes || {}).find((k) => k.toLowerCase() === naam.trim().toLowerCase());
  return sleutel ? schema.routes[sleutel] : [];
}

function routeBlok(t) {
  if (t.soort === 'wedstrijd') return '';
  const p = plek();
  if (!p) return '';
  const routes = routesVoor(p);

  // Geen routes bekend voor deze plek: zoeklink naar Komoot-routes in de buurt
  if (!routes.length) {
    const zoek = 'https://duckduckgo.com/?q=' + encodeURIComponent(`komoot hardlopen rond ${p} ${Math.round(t.km)} km`);
    return `<a class="route" href="${zoek}" target="_blank" rel="noopener">
      <span class="route-ico">${ico('map')}</span>
      <span class="route-tekst"><span class="route-naam">Zoek een Komoot-route rond ${esc(p)}</span>
      <span class="route-info">ongeveer ${km(t.km)}</span></span>
      <span class="route-pijl">${ico('arrowUpRight')}</span></a>`;
  }

  // De route waarvan de afstand het dichtst bij de training ligt
  const r = routes.reduce((a, b) => (Math.abs(b.km - t.km) < Math.abs(a.km - t.km) ? b : a));
  const verschil = Math.round((r.km - t.km) * 10) / 10;
  const uitleg = Math.abs(verschil) < 0.5 ? 'past precies'
    : verschil > 0 ? `${km(verschil)} langer dan je training`
    : `${km(-verschil)} korter dan je training`;
  return `<a class="route" href="${esc(r.url)}" target="_blank" rel="noopener">
    <span class="route-ico">${ico('map')}</span>
    <span class="route-tekst"><span class="route-naam">${esc(r.naam)}</span>
    <span class="route-info">Komoot · ${km(r.km)} · ${uitleg}</span></span>
    <span class="route-pijl">${ico('arrowUpRight')}</span></a>`;
}

/* ---------- Tekenen en navigeren ---------- */

const VIEWS = { start: 'view-start', home: 'view-home', schema: 'view-schema', stats: 'view-stats', kracht: 'view-kracht', stappen: 'view-stappen', race: 'view-race' };
// De krachttabbladen hebben elk een eigen adres (KRACHT_HASH in kracht.js), maar zijn samen één pagina
const HASH = {
  '#start': 'start', '#home': 'home', '#schema': 'schema', '#statistieken': 'stats', '#wedstrijd': 'race',
  '#kracht': 'kracht', '#kracht-oefeningen': 'kracht', '#kracht-historie': 'kracht', '#kracht-voortgang': 'kracht', '#stappen': 'stappen',
};
// Welk onderdeel hoort bij een pagina? De navigatie onderaan toont alleen de items van het huidige onderdeel.
const ONDERDEEL = { start: 'start', home: 'hardloop', schema: 'hardloop', stats: 'hardloop', race: 'hardloop', kracht: 'kracht', stappen: 'stappen' };

function zetNavigatie() {
  const onderdeel = ONDERDEEL[ui.pagina];
  document.querySelector('.nav').hidden = onderdeel === 'start'; // de voorpagina heeft zelf de tegels
  document.body.classList.toggle('startpagina', onderdeel === 'start');
  // Modular: onderaan altijd dezelfde vijf onderdelen; de krachttabs staan dan bovenaan de pagina
  const navOnderdeel = staat.ontwerp === 'modular' && onderdeel === 'kracht' ? 'hardloop' : onderdeel;
  document.querySelectorAll('.nav [data-onderdeel]').forEach((el) => { el.hidden = el.dataset.onderdeel !== navOnderdeel; });
  document.querySelectorAll('.nav a[href="#start"][data-onderdeel="hardloop"]').forEach((el) => {
    if (staat.ontwerp === 'modular' && onderdeel === 'kracht') el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  });
}

function tekenPagina(nieuw = false) {
  for (const [naam, id] of Object.entries(VIEWS)) {
    const el = $(id);
    el.hidden = naam !== ui.pagina;
    if (naam === ui.pagina) el.classList.toggle('animeer', nieuw);
  }
  document.querySelectorAll('[data-pagina]').forEach((a) => {
    if (a.dataset.pagina === ui.pagina) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  zetNavigatie();
  if (ui.pagina === 'start') tekenStart(); // zie dashboard.js
  else if (ui.pagina === 'home') tekenHome();
  else if (ui.pagina === 'schema') tekenSchema();
  else if (ui.pagina === 'race') tekenRace();
  else if (ui.pagina === 'kracht') tekenKracht(); // zie kracht.js
  else if (ui.pagina === 'stappen') tekenStappen(); // zie stappen.js
  else tekenStats();
}

function teken() {
  tekenPagina();
  if (detail.open) tekenDetail();
  if ($('na').open) tekenNabespreking();
}

// Bij het wisselen van pagina (ook met de terugknop) blijft er niets van de vorige pagina openstaan
function sluitVensters() {
  badgeWachtrij.length = 0;
  badgeNa = null;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  const weekoverzicht = document.querySelector('.wrap-sluit');
  if (weekoverzicht) weekoverzicht.click();
  document.querySelectorAll('.finish-scherm').forEach((el) => el.remove());
}

function naarPagina() {
  if (!schema) return; // nog aan het laden; na het laden wordt de pagina uit het adres getekend
  sluitVensters();
  ui.pagina = HASH[location.hash] || 'start';
  tekenPagina(true);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', naarPagina);

/* ---------- Afvinken + vieringen ---------- */

function wisselKlaar(id) {
  const x = vind(id);
  if (!x) return;
  // Badges tellen al mee zodra je km invult, maar de viering komt pas bij het afvinken. Daarom
  // onthouden we welke badges al gevierd zijn (en niet welke er vlak voor dit vinkje waren).
  // Bij oudere opslag (wel vinkjes, nog geen lijst) nemen we de badges van vlak ervoor, zodat er geen vloed aan vieringen komt.
  const gevierd = new Set(staat.gevierd || (Object.keys(staat.klaar).length ? behaaldeBadges() : []));
  if (staat.klaar[id]) delete staat.klaar[id];
  else staat.klaar[id] = true;
  const behaald = badges().filter((b) => b.behaald);
  staat.gevierd = behaald.map((b) => b.id);
  bewaar();
  teken();
  if (!staat.klaar[id]) { if (naId === id && $('na').open) $('na').close(); return; }
  horlogeVerwijder(x); // afgevinkt: de training hoeft niet meer op je horloge te staan (horloge.js)

  document.querySelectorAll(`[data-check="${id}"]`).forEach((el) => el.classList.add('pop'));
  if (x.t.soort === 'wedstrijd') {
    // Eerst de finish-badge (de grootste viering), daarna het finishscherm met je tijd
    const nieuw = behaald.filter((b) => !gevierd.has(b.id)).sort((a, b) => (a.id === 'race') - (b.id === 'race'));
    setTimeout(() => badgeViering(nieuw, finish, 'Naar je finish'), 650);
    return;
  }
  const nieuweBadges = behaald.filter((b) => !gevierd.has(b.id));
  if (nieuweBadges.length) {
    // Eerst het vinkje zien poppen, dan de viering
    setTimeout(() => badgeViering(nieuweBadges, () => openNabespreking(id), 'Bekijk je loop'), 650);
    return;
  }
  tril(trainingenVan(x.w).every(isKlaar) ? [20, 80, 40] : 25);
  setTimeout(() => openNabespreking(id), 450);
}

function toast(titel, tekst, fout = false) {
  document.querySelectorAll('.toast').forEach((el) => el.remove());
  const el = document.createElement('div');
  el.className = detail.open ? 'toast boven' : 'toast';
  el.setAttribute('role', 'status');
  const deeltjes = Array.from({ length: 10 }, (_, i) => `<i style="--h:${i * 36}deg"></i>`).join('');
  el.innerHTML = `<span class="toast-ico">${fout ? ico('info') : `${ico('check')}<span class="burst">${deeltjes}</span>`}</span>
    <span class="toast-tekst"><strong>${esc(titel)}</strong><span>${esc(tekst)}</span></span>`;
  // In het bovenste open venster, anders valt de melding erachter weg
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(el);
  setTimeout(() => el.classList.add('weg'), 2800);
  setTimeout(() => el.remove(), 3300);
}

/*
 * Viering voor een nieuwe badge: een eigen scherm met animatie. Het is een <dialog>, zodat het ook
 * boven het trainingsdetail komt. Behaal je er meerdere tegelijk, dan komen ze na elkaar.
 */
const badgeWachtrij = [];

let badgeNa = null; // wat er gebeurt als alle badges bekeken zijn, bijvoorbeeld het finishscherm

function badgeViering(lijst, daarna, knopTekst) {
  badgeWachtrij.push(...[...lijst].sort((a, b) => badgeRang(a) - badgeRang(b)));
  if (daarna) badgeNa = { actie: daarna, tekst: knopTekst };
  if (!document.querySelector('.badge-viering')) badgeVolgende();
}

// Welke animatie bij welke badge past, en welke badges een grote mijlpaal zijn
const BADGE_THEMA = {
  eerste: 'stappen',
  km25: 'route', km50: 'route', km100: 'route', km200: 'route', km300: 'route',
  lang10: 'berg', lang15: 'berg', lang20: 'berg',
  snel: 'bliksem',
  reeks5: 'vlam', reeks15: 'vlam',
  week1: 'ring', week5: 'ring',
  half: 'roos',
  race: 'beker',
};
const BADGE_GROOT = new Set(['km100', 'km200', 'km300', 'lang20', 'reeks15', 'week5', 'half', 'race']);
const BADGE_MEGA = new Set(['race']); // de allergrootste: vuurwerk, stralen en confetti die blijft vallen
// Kleuren voor de stipjes en het confetti (de kleuren van de medaille zelf staan in style.css)
const BADGE_KLEUREN = {
  stappen: ['#78A9FF', '#3478E8', '#F4F4F2', '#FFC94D'],
  route: ['#5EEAD4', '#22B8CF', '#F4F4F2', '#78A9FF'],
  berg: ['#A5B4FF', '#6D7DF0', '#F4F4F2', '#FFC94D'],
  bliksem: ['#FFE066', '#FFB020', '#FFFFFF', '#FFF3B0'],
  vlam: ['#FFB347', '#FF6B2C', '#FFD27A', '#FFF1D6'],
  ring: ['#6EE7A8', '#2FBF7A', '#F4F4F2', '#B8F5D3'],
  roos: ['#FF8A8A', '#F0566A', '#F4F4F2', '#FFD1D1'],
  beker: ['#FFD76A', '#E3A21A', '#FFF3C4', '#F4F4F2'],
};

function badgeVolgende() {
  const b = badgeWachtrij.shift();
  if (!b) {
    const na = badgeNa;
    badgeNa = null;
    if (na) na.actie();
    return;
  }
  const alleBadges = badges();
  const aantal = alleBadges.filter((x) => x.behaald).length;
  const thema = BADGE_THEMA[b.id] || 'stappen';
  const groot = BADGE_GROOT.has(b.id);
  const mega = BADGE_MEGA.has(b.id);
  const kleuren = BADGE_KLEUREN[thema];
  const rnd = (a, z) => a + Math.random() * (z - a);

  // Stipjes (of vonken bij de bliksem) die vanuit de medaille wegschieten
  const stippen = Array.from({ length: groot ? 40 : 22 }, (_, i) =>
    `<i style="--h:${(i * 360 / (groot ? 40 : 22) + rnd(0, 10)).toFixed(0)}deg;--a:${(groot ? rnd(90, 200) : rnd(70, 130)) | 0}px;--d:${rnd(0, 0.25).toFixed(2)}s;--c:${kleuren[i % 4]}"></i>`).join('');

  // Wat bij dit soort badge hoort: rond de medaille, in de kaart, en tussen medaille en tekst
  let rond = '', inKaart = '', tussen = '';
  if (thema === 'stappen') {
    tussen = `<span class="bv-sporen" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i style="--i:${i}">${ico('footprints')}</i>`).join('')}</span>`;
  } else if (thema === 'route') {
    rond = `<svg class="bv-route" viewBox="0 0 100 100" aria-hidden="true">
      <path d="M16 78C4 50 14 22 40 12S88 14 92 42S80 90 50 94S20 90 16 78" pathLength="1"/>
      ${groot ? '<path class="tweede" d="M8 62C0 30 30 2 58 5S99 30 95 62S66 99 36 97" pathLength="1"/>' : ''}
      <circle cx="16" cy="78" r="2.8"/></svg>`;
  } else if (thema === 'berg') {
    inKaart = `<div class="kunst" aria-hidden="true">${bergen(groot ? 7 : 3, { top: groot ? 0.22 : 0.4, onder: 0.8, hoogte: groot ? 1.25 : 1 })}</div>`;
  } else if (thema === 'bliksem') {
    inKaart = '<span class="bv-flits" aria-hidden="true"></span>';
  } else if (thema === 'vlam') {
    rond = `<span class="bv-gloed" aria-hidden="true"></span><span class="bv-vonken" aria-hidden="true">${Array.from({ length: groot ? 22 : 14 }, (_, i) =>
      `<i style="--x:${rnd(-52, 52).toFixed(0)}px;--w:${rnd(-24, 24).toFixed(0)}px;--d:${rnd(0.3, 2.2).toFixed(2)}s;--t:${rnd(1.1, 1.9).toFixed(2)}s;--c:${kleuren[i % 4]}"></i>`).join('')}</span>`;
  } else if (thema === 'ring') {
    rond = b.id === 'week5'
      ? `<svg class="bv-ringsvg" viewBox="0 0 100 100" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<circle class="ra" style="--i:${i}" cx="50" cy="50" r="47" pathLength="100" stroke-dasharray="17 83" transform="rotate(${i * 72} 50 50)"/>`).join('')}</svg>`
      : '<svg class="bv-ringsvg" viewBox="0 0 100 100" aria-hidden="true"><circle class="r1" cx="50" cy="50" r="47" pathLength="100"/></svg>';
  } else if (thema === 'roos') {
    rond = `<span class="bv-roos" aria-hidden="true">${[0, 1, 2].map((k) => `<i style="--k:${k}"></i>`).join('')}</span>`;
  }
  if (groot) rond = `<span class="bv-stralen" aria-hidden="true"></span>${rond}`;
  if (mega) {
    // Een tweede, tegengesteld draaiende laag stralen, een stippellijn om de medaille en twinkelende sterren
    rond = `<span class="bv-stralen tegen" aria-hidden="true"></span>${rond}<span class="bv-ring2" aria-hidden="true"></span>
      <span class="bv-sterren" aria-hidden="true">${Array.from({ length: 10 }, (_, i) =>
        `<i style="--h:${i * 36 + 18}deg;--r:${(rnd(100, 135)) | 0}px;--d:${rnd(0.4, 2).toFixed(2)}s"><b></b></i>`).join('')}</span>`;
  }
  const vuurwerk = mega
    ? `<div class="bv-vuurwerk" aria-hidden="true">${[[18, 20], [82, 16], [50, 8], [10, 58], [90, 54], [28, 84], [74, 86]].map(([x, y], n) =>
      `<span style="--x:${x}%;--y:${y}%;--d:${(0.6 + n * 0.45).toFixed(2)}s;--c:${kleuren[n % 4]}">${Array.from({ length: 16 }, (_, k) => `<i style="--h:${k * 22.5}deg"></i>`).join('')}</span>`).join('')}</div>`
    : '';

  const confetti = groot
    ? `<div class="confetti bv-confetti" aria-hidden="true">${Array.from({ length: mega ? 90 : 50 }, (_, i) =>
      `<i style="--x:${rnd(0, 100).toFixed(1)}%;--d:${rnd(0.3, 1.6).toFixed(2)}s;--r:${rnd(0, 360) | 0}deg;--c:${kleuren[i % 4]}"></i>`).join('')}</div>`
    : '';
  const soortTekst = mega ? 'Finisher' : groot ? 'Mijlpaal' : 'Nieuwe badge';
  const icoon = thema === 'ring' ? 'check' : b.icoon; // een vinkje past beter in de ring dan nog een cirkel

  const dlg = document.createElement('dialog');
  dlg.className = `badge-viering bv-thema-${thema}${groot ? ' bv-groot' : ''}${mega ? ' bv-mega' : ''}`;
  dlg.setAttribute('aria-label', `${soortTekst}: ${b.titel}`);
  dlg.innerHTML = `
    ${confetti}${vuurwerk}
    <div class="bv-kaart donker blauw">
      ${inKaart}
      <div class="bv-medaille">
        ${rond}
        <span class="bv-glans" aria-hidden="true"></span>
        <span class="bv-stippen" aria-hidden="true">${stippen}</span>
        <span class="bv-ico">${ico(icoon)}</span>
      </div>
      ${tussen}
      <span class="label bv-label">${soortTekst}</span>
      <h2>${esc(b.titel)}</h2>
      <p>${esc(b.tekst)}</p>
      <span class="bv-aantal">${aantal} van ${alleBadges.length} badges behaald</span>
      <button class="knop primair groot" type="button">${badgeWachtrij.length ? 'Volgende' : (badgeNa && badgeNa.tekst) || 'Mooi zo'}</button>
    </div>`;
  const sluit = () => {
    if (dlg.classList.contains('weg')) return;
    dlg.classList.add('weg');
    setTimeout(() => dlg.open && dlg.close(), 200);
  };
  dlg.querySelector('button').onclick = sluit;
  dlg.addEventListener('click', (e) => { if (e.target === dlg) sluit(); });
  dlg.addEventListener('close', () => { dlg.remove(); badgeVolgende(); });
  document.body.append(dlg);
  dlg.showModal();
  tril(mega ? [40, 80, 40, 80, 40, 80, 120, 60, 200, 60, 40] : groot ? [30, 60, 30, 60, 30, 120, 80, 40, 160] : [20, 80, 40]);
}

// Feestelijk finishscherm als je de wedstrijd afvinkt
function finish() {
  if (detail.open) detail.close();
  const w = schema.wedstrijd;
  const raceId = trainingenVan(schema.weken.length - 1).find((x) => x.t.soort === 'wedstrijd').id;
  const g = staat.gelopen[raceId] || {};
  const lijst = alle();
  const gedaan = lijst.filter(isKlaar).length;
  const totaalKm = som(lijst, loopKm);
  const kleuren = ['#78A9FF', '#3478E8', '#F4F4F2', '#2457B8'];

  const scherm = document.createElement('div');
  scherm.className = 'finish-scherm';
  scherm.innerHTML = `
    <div class="confetti" aria-hidden="true">${Array.from({ length: 44 }, (_, i) =>
      `<i style="--x:${(Math.random() * 100).toFixed(1)}%;--d:${(Math.random() * 0.9).toFixed(2)}s;--r:${Math.floor(Math.random() * 360)}deg;--c:${kleuren[i % 4]}"></i>`).join('')}</div>
    <div class="finish-kaart donker" role="dialog" aria-modal="true" aria-label="Gefinisht">
      <div class="kunst" aria-hidden="true">${bergen(99, { top: 0.3, onder: 0.62 })}</div>
      <div class="medaille">${ico('medal')}</div>
      <span class="label">${esc(w.naam)} · ${esc(w.afstand)}</span>
      <h2>Gefinisht.</h2>
      ${g.tijd && !tijdOngeldig(g.tijd) ? `<p class="finish-tijd">${esc(g.tijd)}${tempo(g) ? ` · ${tempo(g)}` : ''}</p>` : ''}
      <div class="finish-cijfers">
        <div><strong>${gedaan}<small>/${lijst.length}</small></strong><span>trainingen</span></div>
        <div><strong>${getal(totaalKm, 0)}<small> km</small></strong><span>gelopen</span></div>
      </div>
      <button class="knop primair groot" type="button">Sluiten</button>
    </div>`;
  scherm.onclick = () => scherm.remove();
  document.body.append(scherm);
  tril([40, 80, 40, 80, 120]);
}

/* ---------- Slepen over grafieken ----------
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

/* ---------- Bediening (één centrale klik-afhandeling) ---------- */

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-voorstel],[data-check],[data-open],[data-dagkeuze],[data-menu],[data-uitleg],[data-racekm],[data-pauze],[data-pauzeweg],[data-wrapped],[data-sluit],[data-schematab],[data-statstab],[data-weekstap],[data-maandstap],[data-naarnu],[data-naarweek],[data-garminopnieuw],[data-horloge]');
  if (!el || !schema) return;
  const d = el.dataset;

  if (d.horloge) return horlogeStuur(d.horloge);
  if (d.garminopnieuw) {
    // Opnieuw uit het FIT-bestand lezen (bijv. als de onderdelen er niet staan)
    const g = staat.garmin;
    if (!g) return;
    if (g.beste) delete g.beste[d.garminopnieuw];
    if (g.acts && g.acts[d.garminopnieuw]) delete g.acts[d.garminopnieuw].beste;
    garminAnalyseMislukt.delete(d.garminopnieuw);
    bewaar();
    garminAnalyse();
    teken();
    return;
  }
  if (d.voorstel) return voorstelKeuze(d.voorstel);
  if (d.check) return wisselKlaar(d.check);
  if (d.open) { if ($('uitleg').open) $('uitleg').close(); return openDetail(d.open); }
  if (d.dagkeuze) return openDagkeuze(Number(d.dagkeuze));
  if ('menu' in d) return openMenu();
  if (d.uitleg === 'eindtijd') return openUitleg();
  if ('pauze' in d) return pauzeWeek(Number(d.pauze));
  if ('pauzeweg' in d) return pauzeWeg(Number(d.pauzeweg));
  if ('wrapped' in d) return openWrapped(Number(d.wrapped));
  if (d.racekm) {
    ui.raceKm = d.racekm;
    const kaart = document.querySelector('.race-kaart');
    if (kaart) kaart.outerHTML = raceKaart();
    return;
  }
  if ('sluit' in d) { const dlg = el.closest('dialog'); if (dlg) dlg.close(); return; }
  if (d.schematab) { ui.schemaTab = d.schematab; return tekenSchemaAnimeer(); }
  if (d.statstab) { ui.statsTab = d.statstab; tekenStats(); return animeerTab(); }
  if (d.weekstap) { ui.week = klem(ui.week + Number(d.weekstap), 0, schema.weken.length - 1); return tekenSchema(); }
  if (d.maandstap) {
    const n = new Date(Date.UTC(ui.maand[0], ui.maand[1] + Number(d.maandstap), 1));
    ui.maand = [n.getUTCFullYear(), n.getUTCMonth()];
    return tekenSchema();
  }
  if ('naarnu' in d) { ui.week = huidigeWeek(); return tekenSchema(); }
  if (d.naarweek) { ui.week = Number(d.naarweek); ui.schemaTab = 'week'; tekenSchemaAnimeer(); window.scrollTo(0, 0); }
});

function tekenSchemaAnimeer() { tekenSchema(); animeerTab(); }
function animeerTab() {
  const el = document.querySelector('.view:not([hidden]) .tab-inhoud');
  if (el) el.classList.add('animeer');
}

// Dialogen sluiten bij tik naast het venster
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
}
detail.addEventListener('close', () => { ui.detail = null; });
$('na').addEventListener('close', () => { naId = null; });

/*
 * Naar beneden vegen sluit het venster. Je kunt beginnen op het donkere bovenblok, of ergens anders
 * als de inhoud bovenaan staat (anders wil je gewoon scrollen). Los je op tijd los, dan sluit het.
 */
function veegOmTeSluiten(dlg) {
  const blad = dlg.querySelector('.sheet-binnen');
  let v = null; // { y, t, dy, actief }
  const dichtDrempel = 110; // px
  const snelheidDrempel = 0.5; // px/ms

  dlg.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { v = null; return; }
    const opBlok = !!e.target.closest('.detail-held');
    if (!opBlok && blad.scrollTop > 0) { v = null; return; }
    v = { y: e.touches[0].clientY, t: e.timeStamp, dy: 0, actief: false };
    blad.style.transition = 'none';
  }, { passive: true });

  dlg.addEventListener('touchmove', (e) => {
    if (!v) return;
    const dy = e.touches[0].clientY - v.y;
    if (!v.actief) {
      if (dy < 8) { if (dy < -8) v = null; return; } // omhoog: gewoon scrollen
      v.actief = true;
    }
    v.dy = Math.max(0, dy);
    blad.style.transform = `translateY(${v.dy}px)`;
    if (e.cancelable) e.preventDefault(); // niet tegelijk scrollen of de pagina verversen
  }, { passive: false });

  const los = (e) => {
    if (!v) return;
    const { dy, actief } = v;
    const snelheid = dy / Math.max(1, e.timeStamp - v.t);
    v = null;
    blad.style.transition = 'transform .22s cubic-bezier(.2, .8, .2, 1)';
    if (!actief) { blad.style.transform = ''; return; }
    if (e.type !== 'touchcancel' && (dy > dichtDrempel || snelheid > snelheidDrempel)) {
      blad.style.transform = 'translateY(100%)';
      setTimeout(() => {
        dlg.close();
        blad.style.transition = '';
        blad.style.transform = '';
      }, 200);
    } else {
      blad.style.transform = '';
      setTimeout(() => { blad.style.transition = ''; }, 240);
    }
  };
  dlg.addEventListener('touchend', los);
  dlg.addEventListener('touchcancel', los);
}
veegOmTeSluiten(detail);
veegOmTeSluiten($('uitleg'));
veegOmTeSluiten($('na'));

// Gelopen km / tijd: direct bewaren tijdens het typen (in het trainingsdetail en in de nabespreking)
function bewaarInvoer(id, invoer) {
  const veld = invoer.dataset.veld;
  let waarde = invoer.value.trim();
  if (veld === 'tijd') {
    waarde = tijdMasker(waarde);
    invoer.value = waarde;
  }
  const g = { ...staat.gelopen[id], [veld]: waarde };
  delete g.bron; // zelf aangepast: jouw cijfers gaan voor die van Garmin
  if (!g.km && !g.tijd) delete staat.gelopen[id];
  else staat.gelopen[id] = g;
  bewaar();
  invoer.toggleAttribute('aria-invalid', veld === 'tijd' ? tijdOngeldig(g.tijd) : kmOngeldig(g.km));
  return g;
}

document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-splitsopen]');
  if (open) return splitsScherm(open.dataset.splitsopen);
  if (e.target.closest('[data-splitsluit]')) return $('splitsDialoog').close();
  const el = e.target.closest('[data-splitop],[data-splitneer],[data-splitweg],[data-splitbij],[data-splitterug]');
  if (!el) return;
  const a = el.closest('.splits-editor'), id = a && a.dataset.splitsid;
  if (!id) return;
  const d = el.dataset;
  if ('splitterug' in d) {
    const g = staat.garmin;
    if (g && g.eigen) delete g.eigen[id];
    if (g && g.acts && g.acts[id]) delete g.acts[id].eigen;
    return splitsVernieuw(id);
  }
  if ('splitbij' in d) return splitsWijzig(id, (l) => l.push({ soort: 'werk', afstand: 400, duur: 120 }));
  if ('splitweg' in d) return splitsWijzig(id, (l) => l.splice(Number(d.splitweg), 1));
  if ('splitop' in d) return splitsWijzig(id, (l) => { const i = Number(d.splitop); if (i > 0) [l[i - 1], l[i]] = [l[i], l[i - 1]]; });
  if ('splitneer' in d) return splitsWijzig(id, (l) => { const i = Number(d.splitneer); if (i < l.length - 1) [l[i + 1], l[i]] = [l[i], l[i + 1]]; });
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-sveld]');
  const kader = el && el.closest('.splits-editor');
  if (!kader) return;
  const i = Number(el.dataset.split), veld = el.dataset.sveld;
  splitsWijzig(kader.dataset.splitsid, (l) => {
    const o = l[i];
    if (!o) return;
    const tempoNu = o.afstand > 0 && o.duur > 0 ? o.duur / (o.afstand / 1000) : 0;
    if (veld === 'soort') o.soort = el.value;
    else if (veld === 'afstand') {
      const m = Math.round(Number(String(el.value).replace(',', '.')));
      if (m > 0 && m <= 100000) { o.afstand = m; if (tempoNu) o.duur = Math.round(tempoNu * (m / 1000)); } // zelfde tempo, nieuwe afstand
    } else if (veld === 'tempo') {
      const m = String(el.value).trim().match(/^(\d{1,2})[:.](\d{2})$/);
      const sec = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
      if (sec >= 120 && sec <= 1200 && Number(m[2]) < 60) o.duur = Math.round(sec * (o.afstand / 1000));
    }
  });
});

detail.addEventListener('input', (e) => {
  if (!e.target.dataset.veld || !ui.detail) return;
  const id = ui.detail;
  const g = bewaarInvoer(id, e.target);
  // Alleen de tempo-regel bijwerken (dan blijft je cursor staan) en de pagina erachter
  detail.querySelector('.tempo-regel').innerHTML = tempoRegel(g);
  const blok = detail.querySelector('.garmin-blok');
  if (blok) blok.outerHTML = garminBlok(vind(id), g);
  tekenPagina();
});

$('na').addEventListener('input', (e) => {
  if (!e.target.dataset.veld || !naId) return;
  bewaarInvoer(naId, e.target);
  const x = vind(naId);
  $('naRest').innerHTML = naRest(x);
  $('na').querySelector('.na-oordeel').textContent = oordeelVan(x);
  tekenPagina();
});

// Verplaatsen binnen de week
detail.addEventListener('change', (e) => {
  if (e.target.tagName !== 'SELECT' || !ui.detail) return;
  const id = ui.detail;
  const dag = Number(e.target.value);
  if (dag === Number(e.target.dataset.standaard)) delete staat.verplaatst[id];
  else staat.verplaatst[id] = dag;
  bewaar();
  teken();
});

/* ---------- Menu en instellingen ---------- */

const menu = $('menu');
let keuze = new Set();

function openMenu() {
  keuze = new Set(gekozenDagen());
  tekenDagkeuze();
  $('plek').value = plek();
  $('garminUrl').value = (staat.garmin && staat.garmin.url) || '';
  $('garminToken').value = (staat.garmin && staat.garmin.token) || '';
  tekenGarmin();
  tekenStappenMenu(); // zie stappen.js
  tekenHerinnering();
  tekenHartslagCalc();
  $('plekken').innerHTML = Object.keys(schema.routes || {}).map((k) => `<option value="${esc(k)}">`).join('');
  $('avatar').textContent = initiaal();
  $('profielNaam').textContent = schema.naam || 'Hardloopschema';
  $('profielDoel').textContent = `${schema.wedstrijd.naam} · ${schema.wedstrijd.afstand}`;
  tekenThemaKeuze();
  tekenInstellingenWaarden();
  menu.showModal();
}

// Korte waarde rechts op elke instellingenrij (bijv. 'Verbonden'), zodat je de stand ziet zonder te openen
function tekenInstellingenWaarden() {
  const hr = staat.hr || {};
  const waarden = {
    hr: hr.max ? `max ${hr.max}` : hr.leeftijd ? `${hr.leeftijd} jaar` : 'Niet ingesteld',
    dagen: gekozenDagen().map((d) => DAGEN[d - 1]).join(', '),
    plek: plek() || 'Niet ingesteld',
    garmin: garminKlaar() ? 'Verbonden' : 'Niet gekoppeld',
    stappen: stappenWaarde(),
    herinnering: staat.herinnering && staat.herinnering.aan ? `Aan · ${staat.herinnering.tijd}` : 'Uit',
    vorm: `${staat.ontwerp === 'modular' ? 'Modular' : 'Klassiek'} · ${staat.thema === 'donker' ? 'Donker' : 'Licht'}`,
  };
  document.querySelectorAll('[data-waarde]').forEach((el) => { el.textContent = waarden[el.dataset.waarde] || ''; });
}

function tekenDagkeuze() {
  $('dayPick').innerHTML = DAGEN.map((d, i) =>
    `<button type="button" data-dag="${i + 1}" aria-pressed="${keuze.has(i + 1)}">${d}</button>`).join('');
  $('saveDays').disabled = keuze.size !== 3;
  $('saveDays').textContent = keuze.size === 3 ? 'Opslaan' : keuze.size < 3 ? `Kies nog ${3 - keuze.size}` : 'Kies er precies 3';
}

$('dayPick').addEventListener('click', (e) => {
  const knop = e.target.closest('button');
  if (!knop) return;
  const dag = Number(knop.dataset.dag);
  if (keuze.has(dag)) keuze.delete(dag);
  else keuze.add(dag);
  tekenDagkeuze();
});

$('saveDays').onclick = () => {
  const dagen = [...keuze].sort((a, b) => a - b);
  staat.dagen = dagen.join() === schema.standaardDagen.join() ? null : dagen;
  bewaar();
  menu.close();
  teken();
};

$('savePlek').onclick = () => {
  const p = $('plek').value.trim();
  staat.plek = !p || p === schema.standaardPlek ? null : p;
  bewaar();
  menu.close();
  teken();
};

// Licht is de standaard; staat.thema is alleen 'donker' als je dat kiest
function zetThema() {
  const licht = staat.thema !== 'donker';
  if (licht) document.documentElement.dataset.theme = 'licht';
  else delete document.documentElement.dataset.theme;
  // Ontwerp: 'modular' of (standaard) klassiek
  if (staat.ontwerp === 'modular') document.documentElement.dataset.ontwerp = 'modular';
  else delete document.documentElement.dataset.ontwerp;
  const modular = staat.ontwerp === 'modular';
  document.querySelector('meta[name="theme-color"]').content = modular ? (licht ? '#F2F2F0' : '#121212') : (licht ? '#E6E7E9' : '#101114');
}

function tekenThemaKeuze() {
  document.querySelectorAll('[data-ontwerp]').forEach((b) =>
    b.setAttribute('aria-selected', String(b.dataset.ontwerp === (staat.ontwerp === 'modular' ? 'modular' : 'klassiek'))));
  document.querySelectorAll('[data-thema]').forEach((b) =>
    b.setAttribute('aria-selected', String(b.dataset.thema === (staat.thema === 'donker' ? 'donker' : 'licht'))));
}

$('themaKeuze').addEventListener('click', (e) => {
  const knop = e.target.closest('[data-thema]');
  if (!knop) return;
  staat.thema = knop.dataset.thema === 'donker' ? 'donker' : null;
  bewaar();
  zetThema();
  tekenThemaKeuze();
  tekenInstellingenWaarden();
});

$('ontwerpKeuze').addEventListener('click', (e) => {
  const knop = e.target.closest('[data-ontwerp]');
  if (!knop) return;
  staat.ontwerp = knop.dataset.ontwerp === 'modular' ? 'modular' : null;
  bewaar();
  zetThema();
  tekenThemaKeuze();
  tekenInstellingenWaarden();
});

$('resetBtn').onclick = () => {
  if (!confirm('Alle vinkjes en ingevulde km/tijden wissen?\nDit kun je niet ongedaan maken.')) return;
  staat.klaar = {};
  staat.gelopen = {};
  delete staat.gevierd;
  delete staat.aanpassingen;
  if (staat.garmin) { staat.garmin.acts = {}; staat.garmin.koppel = {}; } // koppeling zelf blijft
  bewaar();
  menu.close();
  teken();
};

/* ---------- Garmin synchroniseren ----------
 * De app vraagt je eigen Worker (map worker/) om je lopen. Die praat met Garmin.
 * Elke loop wordt gekoppeld aan de training van dezelfde dag; km en tijd worden
 * ingevuld, behalve waar je zelf iets hebt ingevuld.
 */

const GARMIN_PAUZE = 30 * 60 * 1000; // vanzelf synchroniseren: hooguit elke 30 minuten
let garminBezig = false;
let garminAnalyseBezig = false;
const garminAnalyseMislukt = new Map(); // loop-id -> aantal mislukte pogingen deze sessie
const GARMIN_POGINGEN = 3;              // daarna niet meer proberen, om niet eindeloos te blijven hangen

const isoVanNr = (nr) => datumVan(nr).toISOString().slice(0, 10);
const garminKlaar = () => !!(staat.garmin && staat.garmin.url && staat.garmin.token);

function garminStatusTekst() {
  const g = staat.garmin;
  if (!g || !g.url) return 'Nog niet gekoppeld.';
  if (garminBezig) return 'Bezig met synchroniseren…';
  if (g.fout) return `Synchroniseren mislukte: ${g.fout}`;
  if (!g.laatst) return 'Nog niet gesynchroniseerd.';
  const tijd = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(g.laatst));
  const n = Object.keys(g.koppel || {}).length;
  const extra = garminAnalyseBezig ? ' Beste 1, 5 en 10 km worden berekend…'
    : g.analyseFout ? ` Beste tijden niet opgehaald: ${g.analyseFout}` : '';
  return `Laatst gesynchroniseerd ${tijd} · ${n} ${n === 1 ? 'loop' : 'lopen'} aan je schema gekoppeld.${extra}`;
}

function tekenGarmin() {
  $('garminStatus').textContent = garminStatusTekst();
  $('garminBewaar').disabled = garminBezig;
  $('garminBewaar').textContent = garminKlaar() ? 'Opslaan en synchroniseren' : 'Koppelen';
  $('garminUit').hidden = !(staat.garmin && staat.garmin.url);
}

async function garminSync() {
  if (!garminKlaar() || garminBezig) return;
  const g = staat.garmin;
  garminBezig = true;
  g.poging = Date.now();
  if (menu.open) tekenGarmin();
  try {
    const totNr = Math.min(vandaag, race);
    if (totNr >= start) {
      const lijst = await garminHaal(g, isoVanNr(start), isoVanNr(totNr));
      if (staat.garmin !== g) return; // ondertussen ontkoppeld: niets meer invullen
      // Niets terug terwijl er eerder wel lopen waren: eerder een storing dan dat alles gewist is
      if (!lijst.some(garminIsLoop) && Object.keys(g.koppel || {}).length) throw new Error('De Worker gaf geen lopen terug. Je eerdere lopen zijn bewaard.');
      const koppel = garminKoppel(lijst, alle());
      const nieuw = { acts: {}, koppel: {} };
      for (const [id, a] of Object.entries(koppel)) { nieuw.acts[a.id] = a; nieuw.koppel[id] = a.id; }
      // Km en tijd invullen, behalve waar je zelf iets hebt ingevuld
      for (const [id, a] of Object.entries(koppel)) {
        const huidig = staat.gelopen[id];
        if (huidig && huidig.bron !== 'garmin') continue;
        staat.gelopen[id] = { km: String(Math.round(a.afstand / 10) / 100).replace('.', ','), tijd: klok(a.duur), bron: 'garmin' };
      }
      // Wat eerder van Garmin kwam maar niet meer bestaat, weer wissen
      for (const [id, gl] of Object.entries(staat.gelopen)) if (gl.bron === 'garmin' && !koppel[id]) delete staat.gelopen[id];
      Object.assign(g, nieuw);
      // Eerder uitgerekende beste tijden (uit het FIT-bestand) weer bij de lopen zetten
      for (const a of Object.values(g.acts)) {
        if (g.beste && g.beste[a.id]) a.beste = g.beste[a.id];
        if (g.eigen && g.eigen[a.id]) a.eigen = g.eigen[a.id]; // splits die je zelf hebt aangepast
      }
    }
    g.laatst = Date.now();
    delete g.fout;
  } catch (e) {
    g.fout = e.message || 'onbekende fout';
  } finally {
    garminBezig = false;
    bewaar();
    if (menu.open) tekenGarmin();
    teken();
    if (!g.fout) garminAnalyse();
  }
}

/*
 * Beste 1, 5 en 10 km per loop uit het FIT-bestand. Eén keer per loop: de uitkomst blijft bewaard
 * (g.beste), dus bij de volgende synchronisatie hoeft het bestand niet opnieuw op te worden gehaald.
 */
async function garminAnalyse() {
  if (!garminKlaar() || garminAnalyseBezig || garminBezig) return;
  const g = staat.garmin;
  const open = Object.values(g.acts || {}).filter((a) => !(g.beste && g.beste[a.id] && g.beste[a.id].v >= GARMIN_ANALYSE_VERSIE) && a.afstand >= 1000 && (garminAnalyseMislukt.get(a.id) || 0) < GARMIN_POGINGEN);
  if (!open.length) return;
  g.beste = g.beste || {};
  garminAnalyseBezig = true;
  delete g.analyseFout;
  if (menu.open) tekenGarmin();
  try {
    for (const a of open) {
      if (staat.garmin !== g) break; // ondertussen ontkoppeld
      try {
        const uit = await garminAnalyseer(g, a);
        g.beste[a.id] = uit;
        if (g.acts[a.id]) g.acts[a.id].beste = uit;
      } catch (e) {
        // Een onleesbaar bestand blijft onleesbaar; een netwerkfout kan de volgende keer wel lukken
        garminAnalyseMislukt.set(a.id, e.bestand ? GARMIN_POGINGEN : (garminAnalyseMislukt.get(a.id) || 0) + 1);
        g.analyseFout = e.message || 'onbekende fout';
        if (!e.bestand) break; // geen verbinding of wachtwoord: de rest zal ook mislukken
      }
    }
  } finally {
    garminAnalyseBezig = false;
    if (staat.garmin === g) bewaar();
    if (menu.open) tekenGarmin();
    teken();
  }
}

// Bij openen (en terugkomen in de app) vanzelf bijwerken, maar niet te vaak
function garminAuto() {
  if (garminKlaar() && Date.now() - (staat.garmin.poging || 0) > GARMIN_PAUZE) garminSync();
}

$('garminBewaar').onclick = () => {
  const url = $('garminUrl').value.trim().replace(/\/+$/, '');
  const token = $('garminToken').value.trim();
  if (!url || !token) { $('garminStatus').textContent = 'Vul het adres en het wachtwoord van je Worker in.'; return; }
  staat.garmin = { ...staat.garmin, url, token };
  delete staat.garmin.fout;
  bewaar();
  garminSync();
};

$('garminUit').onclick = () => {
  const metHerinnering = !!(staat.herinnering && staat.herinnering.aan);
  if (!confirm(`Garmin ontkoppelen?\nDe ingevulde km en tijden blijven staan.${metHerinnering ? '\nDe herinnering gaat uit.' : ''}`)) return;
  // Eerst afmelden, zolang het adres en wachtwoord van de Worker er nog zijn
  if (metHerinnering) herinneringUitzetten().then(tekenHerinnering);
  for (const gl of Object.values(staat.gelopen)) delete gl.bron;
  delete staat.garmin;
  bewaar();
  $('garminUrl').value = '';
  $('garminToken').value = '';
  tekenGarmin();
  tekenHerinnering();
  teken();
};

/* ---------- Opstarten ---------- */

function zetVandaag() {
  vandaag = dagNr(vandaagISO());
  ui.week = huidigeWeek();
  const m = datumVan(klem(vandaag, start, race));
  ui.maand = [m.getUTCFullYear(), m.getUTCMonth()];
}

vulIconen();
zetThema();
krachtInit(); // luisteraars van de krachttraining (kracht.js)
stappenInit(); // vangt de terugkeer van Google op en zet de knoppen van de stappenpagina (stappen.js)

fetch('schema.json')
  .then((r) => r.json())
  .then((s) => {
    schema = s;
    start = dagNr(s.start);
    start -= weekdag(start); // altijd op maandag beginnen
    race = dagNr(s.wedstrijd.datum);
    zetVandaag();    naarPagina();
    garminAuto();
    stappenAuto();
    herinneringSync().catch(() => {});

    // Als de app openstaat en het wordt een nieuwe dag: bijwerken.
    let laatst = vandaagISO();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || vandaagISO() === laatst) return;
      laatst = vandaagISO();
      zetVandaag();
      teken();
    });
    // Pas na het bijwerken van de dag, zodat de synchronisatie ook vandaag meeneemt
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') garminAuto(); });
  })
  .catch((fout) => {
    console.error(fout);
    $('view-start').innerHTML = '<p class="fout">Het schema kon niet geladen worden. Controleer schema.json.</p>';
  });

// Offline werken + vragen of de opslag bewaard mag blijven
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
