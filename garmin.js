'use strict';

/*
 * Garmin-koppeling, de gegevenskant.
 * De app praat nooit rechtstreeks met Garmin, maar met je eigen Worker (map worker/).
 * Dit bestand haalt de lopen op, koppelt ze aan trainingen en rekent met de details.
 *
 * Een activiteit ('a') ziet eruit zoals de Worker hem teruggeeft:
 *   { id, naam, start: 'JJJJ-MM-DD uu:mm:ss', type: 'running', afstand (m), duur (s),
 *     snelste1000 / snelste1609 / snelste5000 (s), splits: [{ soort, aantal, afstand (m), duur (s), snelheid }] }
 * Na het uitlezen van het FIT-bestand (fit.js) komt er ook bij:
 *     beste: { '1000': s, '5000': s, '10000': s, rondes: [{ soort, afstand (m), duur (s) }] }
 * 'rondes' zijn de onderdelen van de loop in de volgorde waarin je ze liep: warmup, werk, herstel, werk, ..., uitlopen.
 */

const GARMIN_SPLITS = {
  INTERVAL_WARMUP: 'Opwarmen',
  INTERVAL_ACTIVE: 'Werkstukken',
  INTERVAL_RECOVERY: 'Herstel',
  INTERVAL_COOLDOWN: 'Uitlopen',
};

const garminIsLoop = (a) => !!a && typeof a.start === 'string' && /running/.test(a.type || '') && a.afstand > 0 && a.duur > 0;

// Dag (dagnummer) waarop de activiteit begon, in lokale tijd van je horloge
const garminDag = (a) => dagNr(a.start.slice(0, 10));

// Gemiddeld tempo van de hele loop in seconden per km
const garminGemTempo = (a) => a.duur / (a.afstand / 1000);

// De onderdelen van de loop in de volgorde waarin je ze liep (uit het FIT-bestand), of null zolang dat niet is uitgelezen
// Heb je de splits zelf aangepast (a.eigen), dan gaan die voor die van het horloge
const garminOnderdelen = (a) => (a && Array.isArray(a.eigen) && a.eigen.length ? a.eigen : garminAfgeleid(a) || (a && a.beste && Array.isArray(a.beste.rondes) && a.beste.rondes.length ? a.beste.rondes : null));

/*
 * Staan werkstukken en herstel bij het horloge allebei als "actief" (soort 0), dan worden ze samengevoegd tot één
 * groot werkstuk. Daarom kijken we zelf naar de losse rondes (a.beste.ruw): waar rondes van soort 0/5 op elkaar volgen
 * en kort en lang door elkaar lopen (bijv. 600 m en 2 min wandelen), zijn de korte rondes herstel.
 * Geeft het horloge helemaal geen soort per ronde (alle rondes 0), dan is de eerste ronde warming-up en de laatste
 * uitlopen (als dat past bij de lijst van Garmin). Geeft [{ soort, afstand, duur }] of null als er niets te onderscheiden valt.
 */
function garminAfgeleid(a) {
  const ruw = a && a.beste && Array.isArray(a.beste.ruw) ? a.beste.ruw : null;
  if (!ruw || ruw.length < 5 || ruw.length >= 60) return null;
  const alles0 = new Set(ruw.map((r) => r[0])).size === 1;
  const lijst = ruw.filter((r) => r[1] > 0 && r[2] > 0).map((r) => ({ soort: GARMIN_INTENSITEIT[r[0]] || 'overig', afstand: r[1], duur: r[2] }));
  if (lijst.length < 5) return null;
  if (alles0) {
    const garmin = (naam) => (a.splits || []).find((x) => x.soort === naam && x.afstand > 0);
    const past = (o, naam) => { const g = garmin(naam); return !g || Math.abs(o.afstand - g.afstand) <= g.afstand * 0.05 + 10; };
    if (!past(lijst[0], 'INTERVAL_WARMUP') || !past(lijst[lijst.length - 1], 'INTERVAL_COOLDOWN')) return null;
    lijst[0].soort = 'warmup';
    lijst[lijst.length - 1].soort = 'uitlopen';
  }
  let veranderd = alles0;
  // Elke aaneengesloten reeks werkrondes: zijn er korte en lange door elkaar, dan zijn de korte herstel
  for (let b = 0; b < lijst.length;) {
    if (lijst[b].soort !== 'werk') { b++; continue; }
    let e = b;
    while (e + 1 < lijst.length && lijst[e + 1].soort === 'werk') e++;
    const reeks = lijst.slice(b, e + 1);
    if (reeks.length >= 3) {
      for (const [sleutel, factor] of [['duur', 1.4], ['afstand', 1.8]]) {
        const w = reeks.map((o) => o[sleutel]), kort = Math.min(...w), lang = Math.max(...w);
        if (lang >= kort * factor) {
          const grens = (kort + lang) / 2;
          for (const o of reeks) if (o[sleutel] < grens) o.soort = 'herstel';
          veranderd = true;
          break;
        }
      }
    }
    b = e + 1;
  }
  return veranderd ? lijst : null;
}

// Is dit een workout met onderdelen (opwarmen, herstel, uitlopen) en niet gewoon één doorlopende loop?
const garminIsWorkout = (a) => { const o = garminOnderdelen(a); return !!o && (a.eigen === o || o.some((x) => x.soort !== 'werk')); };

// Samengevoegde onderdelen van één soort: { aantal, afstand (m), duur (s), tempo (s/km) } of null
function garminSom(onderdelen, soort) {
  const lijst = onderdelen.filter((x) => x.soort === soort && x.afstand > 0 && x.duur > 0);
  if (!lijst.length) return null;
  const afstand = lijst.reduce((n, x) => n + x.afstand, 0), duur = lijst.reduce((n, x) => n + x.duur, 0);
  return { aantal: lijst.length, afstand, duur, tempo: duur / (afstand / 1000) };
}

// De snelle stukken van een intervaltraining, zonder opwarmen, herstel en uitlopen
function garminActief(a) {
  // Met het FIT-bestand weten we precies welke stukken werkstukken waren (de lijst van Garmin telt soms verkeerd)
  if (garminIsWorkout(a)) return garminSom(garminOnderdelen(a), 'werk');
  // Maakt het bestand geen onderscheid tussen de onderdelen, dan blijft de lijst van Garmin zelf de bron

  const s = (a.splits || []).find((x) => x.soort === 'INTERVAL_ACTIVE' && x.afstand > 0 && x.duur > 0);
  return s ? { aantal: s.aantal, afstand: s.afstand, duur: s.duur, tempo: s.duur / (s.afstand / 1000) } : null;
}

// De herstelstukken tussen de werkstukken, of null
function garminHerstel(a) {
  const o = garminIsWorkout(a) ? garminOnderdelen(a) : null;
  if (o) {
    const afstand = o.filter((x) => x.soort === 'herstel').reduce((n, x) => n + x.afstand, 0);
    const duur = o.filter((x) => x.soort === 'herstel').reduce((n, x) => n + x.duur, 0);
    return duur > 0 ? { aantal: o.filter((x) => x.soort === 'herstel').length, afstand, duur, tempo: afstand > 0 ? duur / (afstand / 1000) : 0 } : null;
  }
  const s = (a.splits || []).find((x) => x.soort === 'INTERVAL_RECOVERY' && x.afstand > 0 && x.duur > 0);
  return s ? { aantal: s.aantal, afstand: s.afstand, duur: s.duur, tempo: s.duur / (s.afstand / 1000) } : null;
}

// Snelste tempo van deze loop: de werkstukken van een interval, anders het gemiddelde
function garminTopTempo(a) {
  const w = garminActief(a);
  return w ? Math.min(w.tempo, garminGemTempo(a)) : garminGemTempo(a);
}

/*
 * Inspanningen voor de racevoorspelling (alleen stukken van minimaal 3 km):
 * - de snelste 5 km binnen de loop, als die er is;
 * - de hele loop, maar niet bij een interval (daar zit herstel en wandelen in).
 */
function garminInspanningen(a) {
  const lijst = [];
  const vijf = garminBeste(a, 5000);
  if (vijf > 0) lijst.push({ km: 5, sec: vijf, deel: true });
  if (!garminActief(a) && a.afstand >= 3000) lijst.push({ km: a.afstand / 1000, sec: a.duur });
  return lijst;
}

/*
 * Aan elke training de loop van dezelfde dag koppelen.
 * Zijn er meer lopen op een dag, dan telt de langste.
 * Geeft { trainingId: activiteit }.
 */
function garminKoppel(activiteiten, trainingen) {
  const perDag = new Map();
  for (const a of activiteiten) {
    if (!garminIsLoop(a)) continue;
    const d = garminDag(a);
    const huidig = perDag.get(d);
    if (!huidig || a.afstand > huidig.afstand) perDag.set(d, a);
  }
  const uit = {};
  // Elke loop telt maar één keer: staan er twee trainingen op een dag, dan krijgt die met de passendste afstand hem
  for (const [dag, a] of perDag) {
    const opDag = trainingen.filter((x) => x.datum === dag);
    if (!opDag.length) continue;
    const verschil = (x) => Math.abs(x.t.km - a.afstand / 1000);
    uit[opDag.reduce((beste, x) => (verschil(x) < verschil(beste) ? x : beste)).id] = a;
  }
  return uit;
}

// Vraagt de Worker iets en geeft het gelukte antwoord terug. Gooit een Error met een Nederlandse tekst.
async function garminAanvraag(instelling, pad, opties = {}) {
  const basis = String(instelling.url || '').trim().replace(/\/+$/, '');
  let adres = null;
  try { adres = new URL(basis); } catch (e) { /* geen geldig adres */ }
  const lokaal = adres && adres.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(adres.hostname);
  if (!adres || adres.username || adres.password || !(adres.protocol === 'https:' || lokaal)) {
    throw new Error('Het adres van de Worker moet met https:// beginnen.');
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  let r;
  try {
    r = await fetch(basis + pad, {
      method: opties.methode || 'GET',
      headers: { Authorization: `Bearer ${instelling.token}`, ...(opties.body ? { 'Content-Type': 'application/json' } : {}) },
      body: opties.body ? JSON.stringify(opties.body) : undefined,
      signal: ctl.signal,
      cache: 'no-store',
    });
  } catch (e) {
    clearTimeout(timer);
    throw new Error(e.name === 'AbortError' ? 'De Worker reageert te langzaam.' : 'Geen verbinding met de Worker.');
  }
  // Na een gelukt antwoord blijft de tijdslimiet lopen: zo wordt ook een inhoud die blijft hangen afgebroken
  if (r.status === 401) throw new Error('Het wachtwoord van de Worker klopt niet.');
  if (!r.ok) {
    let data = null;
    try { data = await r.json(); } catch (e) { /* geen JSON */ }
    throw new Error((data && data.fout) || `De Worker gaf fout ${r.status}.`);
  }
  return r;
}

// Vraagt de Worker om de lopen tussen twee datums ('JJJJ-MM-DD').
async function garminHaal(instelling, van, tot) {
  const r = await garminAanvraag(instelling, `/activiteiten?van=${van}&tot=${tot}`);
  let data = null;
  try { data = await r.json(); } catch (e) { /* geen JSON */ }
  if (!data || !Array.isArray(data.activiteiten)) throw new Error('Onverwacht antwoord van de Worker.');
  return data.activiteiten;
}

/*
 * Beste tijden binnen één loop: het snelste aaneengesloten stuk van 1, 5 en 10 km.
 * Dat staat niet in de lijst van Garmin (daar alleen 1 km, 1 mijl en 5 km), maar wel in het FIT-bestand.
 * Geeft { '1000': seconden, '5000': seconden, '10000': seconden }; een afstand die de loop niet haalt ontbreekt.
 */
const GARMIN_AFSTANDEN = [1000, 5000, 10000];
// Verhoog dit getal als er iets nieuws uit het FIT-bestand komt: lopen met een oudere uitkomst worden dan opnieuw uitgelezen
const GARMIN_ANALYSE_VERSIE = 3;

async function garminAnalyseer(instelling, a) {
  const r = await garminAanvraag(instelling, `/bestand?id=${encodeURIComponent(a.id)}`);
  let bytes, punten, rondes, gelezen;
  // Een afgebroken download is een verbindingsfout, geen onleesbaar bestand
  try { bytes = new Uint8Array(await r.arrayBuffer()); } catch (e) { throw new Error('De verbinding met de Worker brak af.'); }
  try {
    gelezen = fitLees(await zipFit(bytes));
    punten = gelezen.punten;
    rondes = fitOnderdelen(gelezen.rondes).map((x) => ({ soort: x.soort, afstand: Math.round(x.afstand), duur: Math.round(x.duur) }));
  } catch (e) {
    const fout = new Error(`Het bestand van Garmin is niet te lezen (${e.message})`);
    fout.bestand = true; // alleen deze loop is mislukt, de verbinding zelf werkt
    throw fout;
  }
  const uit = { v: GARMIN_ANALYSE_VERSIE };
  for (const m of GARMIN_AFSTANDEN) {
    const t = fitBesteTijd(punten, m);
    if (t) uit[m] = Math.round(t * 10) / 10;
  }
  uit.route = fitRoute(punten);     // [[lat, lon], ...] of null zonder gps
  uit.ruw = gelezen.rondes.slice(0, 60).map((r) => [r.intensiteit, Math.round(r.afstand), Math.round(r.duur)]); // voor de technische details
  uit.rondeInfo = { n: gelezen.rondes.length, soorten: [...new Set(gelezen.rondes.map((r) => r.intensiteit))] }; // voor de uitleg als er geen onderdelen te onderscheiden zijn
  uit.rondes = rondes;              // onderdelen in volgorde: warmup, werk, herstel, ..., uitlopen
  uit.hr = fitHartslag(punten);     // seconden per hartslaghokje, of null
  return uit;
}

// Gelopen route en hartslagverdeling van een loop (uit het FIT-bestand), of null
const garminRoute = (a) => (a && a.beste && a.beste.route) || null;
const garminHartslag = (a) => (a && a.beste && a.beste.hr) || null;

/*
 * Snelste tijd (seconden) over 'meter' binnen deze loop, of 0 als die er niet is.
 * Eerst de uitkomst uit het FIT-bestand (a.beste), anders wat Garmin zelf in de lijst meegeeft.
 */
function garminBeste(a, meter) {
  const fit = a.beste && a.beste[meter];
  if (fit > 0) return fit;
  const garmin = meter === 1000 ? a.snelste1000 : meter === 5000 ? a.snelste5000 : 0;
  return garmin > 0 ? garmin : 0;
}

/*
 * Splits zelf aanpassen. De beginlijst is elke ronde van het horloge apart, in de volgorde waarin je ze liep
 * (zo blijven de rondes los en klopt de volgorde), of anders de onderdelen die de app al had.
 */
const GARMIN_SOORTEN = { warmup: 'Warming-up', werk: 'Werkstuk', herstel: 'Herstel', uitlopen: 'Uitlopen', overig: 'Overig' };
const GARMIN_INTENSITEIT = { 0: 'werk', 5: 'werk', 1: 'herstel', 4: 'herstel', 2: 'warmup', 3: 'uitlopen' };

function garminBeginSplits(a) {
  const af = garminAfgeleid(a);
  if (af) return af;
  const ruw = a && a.beste && Array.isArray(a.beste.ruw) ? a.beste.ruw : null;
  if (ruw && ruw.length && ruw.length < 60) {
    const lijst = ruw.filter((r) => r[1] > 0 || r[2] > 0).map((r) => ({ soort: GARMIN_INTENSITEIT[r[0]] || 'overig', afstand: r[1], duur: r[2] }));
    if (lijst.length) return lijst;
  }
  const o = garminOnderdelen(a);
  return o ? o.map((x) => ({ soort: x.soort, afstand: x.afstand, duur: x.duur })) : [];
}
