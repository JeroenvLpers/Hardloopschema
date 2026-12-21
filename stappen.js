'use strict';

/*
 * Stappen uit de Google Health API: dagtotalen ophalen, een dagdoel, badges en een maandoverzicht
 * van de dagen waarop je je doel haalde. Alles staat in staat.stappen (binnen 'hardloopschema-v1'):
 *   { clientId, doel, token, tokenTot, state, laatst, fout, melding,
 *     dagen: { 'JJJJ-MM-DD': aantal }, gemeld: ['JJJJ-MM-DD', ...], badgesGezien: [id, ...] }
 *
 * Twee manieren om te koppelen:
 *  - Met je Worker (de Garmin-koppeling uit de instellingen is dan al ingevuld): de Worker logt namens jou in bij
 *    Google, bewaart de vernieuwingssleutel en haalt de stappen op. Je hoeft nooit opnieuw te verbinden en de
 *    Worker kan je een pushmelding sturen als de app dicht is. Zie worker/README.md.
 *  - Zonder Worker, rechtstreeks in de browser (hieronder 'implicit' genoemd).
 *
 * Rechtstreeks inloggen: de app heeft dan geen eigen server, dus gebruiken we de 'implicit'-route van Google: je gaat
 * naar Google, geeft toestemming, en komt terug met een toegangssleutel (1 uur geldig) in het adres.
 * Is die verlopen, dan is één tik op 'Verbind opnieuw' genoeg. Alleen de dagtotalen worden bewaard.
 * Meldingen komen als de app open is of wordt geopend; zonder eigen server kan de telefoon je niet op
 * de achtergrond waarschuwen.
 */

const STAPPEN_SCOPE = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly';
const STAPPEN_API = 'https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints:dailyRollUp';
const STAPPEN_DOEL = 10000;
const STAPPEN_PAUZE = 5 * 60 * 1000; // vanzelf verversen: hooguit elke 5 minuten
const STAPPEN_EERSTE_DAGEN = 90;     // bij de eerste keer zoveel dagen terug ophalen
const STAPPEN_DAGEN_VERVOLG = 14;    // daarna steeds de laatste twee weken (Google corrigeert soms achteraf)

let stappenBezig = false;
let stappenWeergave = { maand: null, dag: null }; // getoonde maand [jaar, maand 0-11] en aangetikte dag

// Het stappen-onderdeel van de opslag, met veilige standaardwaarden (ook voor oude opslag)
function stap() {
  if (!isObject(staat.stappen)) staat.stappen = {};
  const s = staat.stappen;
  if (!isObject(s.dagen)) s.dagen = {};
  if (!Array.isArray(s.gemeld)) s.gemeld = [];
  return s;
}

const stappenDoel = () => { const d = Number(stap().doel); return d >= 100 ? Math.round(d) : STAPPEN_DOEL; };
const stappenAantal = (iso) => Number(stap().dagen[iso]) || 0;
const stappenGehaald = (iso) => stappenAantal(iso) >= stappenDoel();
const stappenGetal = (n) => Math.round(n).toLocaleString('nl-NL');
const stappenViaWorker = () => garminKlaar(); // zie app.js: adres en wachtwoord van je Worker
const stappenVerbonden = () => {
  const s = stap();
  if (stappenViaWorker()) return s.workerStatus === 'ja';
  return !!s.token && Date.now() < (s.tokenTot || 0);
};

// Praat met je Worker; een fout van de Worker wordt een Error met zijn eigen (Nederlandse) tekst
async function stappenWorker(pad, opties = {}) {
  const g = staat.garmin;
  const r = await fetch(g.url + pad, { ...opties, headers: { Authorization: `Bearer ${g.token}`, 'Content-Type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const fout = new Error((j.fout || `De Worker gaf fout ${r.status}.`) + (j.detail ? ` (${j.detail})` : ''));
    fout.code = j.code;
    throw fout;
  }
  return j;
}

// Dagdoel en meldingsvoorkeur naar de Worker, die er elk kwartier op controleert
async function stappenDoorgeven() {
  const s = stap(), inhoud = { doel: stappenDoel(), melding: s.melding !== false };
  if (!stappenViaWorker() || JSON.stringify(inhoud) === s.doorgegeven) return;
  await stappenWorker('/stappen/instellingen', { method: 'PUT', body: JSON.stringify(inhoud) });
  s.doorgegeven = JSON.stringify(inhoud);
  // De service worker haalt de tekst van een stappenmelding bij je Worker; hij heeft daarvoor het adres en wachtwoord nodig
  const reg = await navigator.serviceWorker.ready;
  await (await caches.open(HERINNERING_META)).put(reg.scope + 'stappen-worker', new Response(JSON.stringify({ url: staat.garmin.url, token: staat.garmin.token })));
}
const stappenRedirect = () => location.origin + location.pathname;
// Korte logregels voor de technische details, zodat een koppeling die niet werkt te volgen is (bewaard: de laatste 12)
function stappenLog(tekst) {
  const s = stap();
  const tijd = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date());
  s.log = [...(Array.isArray(s.log) ? s.log : []), `${tijd} ${tekst}`].slice(-12);
}
const stappenIso = (nr) => datumVan(nr).toISOString().slice(0, 10);

/* ---------- Inloggen bij Google ---------- */

async function stappenVerbind() {
  const s = stap();
  if (stappenViaWorker()) {
    try { location.href = (await stappenWorker('/google/verbind?terug=' + encodeURIComponent(stappenRedirect()))).url; }
    catch (e) { s.fout = e.message; stappenLog(`verbinden mislukt: ${e.message}`); bewaar(); tekenStappen(); }
    return;
  }
  if (!s.clientId) return;
  s.state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  bewaar();
  const p = new URLSearchParams({
    client_id: s.clientId, redirect_uri: stappenRedirect(), response_type: 'token',
    scope: STAPPEN_SCOPE, state: s.state, include_granted_scopes: 'true',
  });
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
}

// Komt de pagina terug van Google, dan staat de sleutel (of een foutmelding) in het adres. Dit moet
// gebeuren voordat de routing het adres leest, daarom wordt het aan het begin van app.js aangeroepen.
function stappenOpvangen() {
  if (/^#(stappen|.*(access_token|error)=)/.test(location.hash)) stappenLog(`geopend met adres ${location.pathname}${location.hash.replace(/access_token=[^&]+/, 'access_token=…')}`);
  if (location.hash === '#stappen-geweigerd') { // je Worker stuurt je hierheen als je bij Google op 'Annuleren' tikte
    stap().fout = 'Je hebt geen toestemming gegeven.';
    bewaar();
    history.replaceState(null, '', location.pathname + location.search + '#stappen');
    return;
  }
  if (!/^#.*(access_token|error)=/.test(location.hash)) return;
  const p = new URLSearchParams(location.hash.slice(1));
  const s = stap();
  if (!s.state || p.get('state') !== s.state) return; // niet van ons: negeren
  delete s.state;
  if (p.get('access_token')) {
    s.token = p.get('access_token');
    s.tokenTot = Date.now() + Math.max(0, (Number(p.get('expires_in')) || 3600) - 60) * 1000;
    delete s.fout;
  } else {
    s.fout = p.get('error') === 'access_denied' ? 'Je hebt geen toestemming gegeven.' : `Google meldt: ${p.get('error')}.`;
  }
  bewaar();
  history.replaceState(null, '', location.pathname + location.search + '#stappen'); // sleutel meteen uit het adres
}

/* ---------- Gegevens ophalen ---------- */

const stappenDatum = (nr) => { const d = datumVan(nr); return { date: { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } }; };

// Dagtotalen van dag 'van' t/m dag 'tot' (dagnummers); het eind van het bereik is open, dus tot + 1
async function stappenHaal(s, van, tot) {
  const res = await fetch(STAPPEN_API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ range: { start: stappenDatum(van), end: stappenDatum(tot + 1) }, windowSizeDays: 1 }),
  });
  if (res.status === 401) { s.tokenTot = 0; throw new Error('Je sessie bij Google is verlopen. Tik op Verbind opnieuw.'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json.error && json.error.message) || `Google gaf fout ${res.status}.`);
  const uit = {};
  for (const punt of json.rollupDataPoints || []) {
    const d = punt.civilStartTime && punt.civilStartTime.date;
    if (!d) continue;
    const iso = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    uit[iso] = Number(punt.steps && punt.steps.countSum) || 0;
  }
  return uit;
}

async function stappenSync() {
  const s = stap();
  // Via de Worker weten we pas na de eerste poging of Google verbonden is
  if (stappenBezig || !(stappenVerbonden() || (stappenViaWorker() && s.workerStatus === undefined))) return;
  stappenBezig = true;
  s.poging = Date.now();
  tekenStappenAlsOpen();
  try {
    const eerste = !s.laatst;
    let van = vandaag - (eerste ? STAPPEN_EERSTE_DAGEN : STAPPEN_DAGEN_VERVOLG);
    const nieuw = {};
    if (stappenViaWorker()) {
      try {
        Object.assign(nieuw, (await stappenWorker(`/stappen?van=${stappenIso(van)}&tot=${stappenIso(vandaag)}`)).dagen);
        s.workerStatus = 'ja';
        stappenDoorgeven().catch(() => {}); // niet afwachten: lukt dit niet (of is er geen service worker), dan volgende keer weer
      } catch (e) {
        if (e.code === 'niet-verbonden' || e.code === 'verlopen') s.workerStatus = 'nee';
        throw e;
      }
      van = vandaag + 1; // de lus hieronder is voor rechtstreeks ophalen
    }
    while (van <= vandaag) { // in stukken van 31 dagen, om binnen de grenzen van Google te blijven
      const tot = Math.min(vandaag, van + 30);
      Object.assign(nieuw, await stappenHaal(s, van, tot));
      van = tot + 1;
    }
    for (let d = vandaag - (eerste ? STAPPEN_EERSTE_DAGEN : STAPPEN_DAGEN_VERVOLG); d <= vandaag; d++) {
      const iso = stappenIso(d);
      if (nieuw[iso] !== undefined) s.dagen[iso] = nieuw[iso];
      else if (s.dagen[iso] === undefined) s.dagen[iso] = 0;
    }
    s.laatst = Date.now();
    delete s.fout;
    stappenLog(`${Object.keys(nieuw).length} dagen opgehaald`);
    stappenControleer();
  } catch (e) {
    s.fout = e && e.message ? e.message : 'Ophalen mislukt.';
    stappenLog(`ophalen mislukt: ${s.fout}`);
  } finally {
    stappenBezig = false;
    bewaar();
    tekenStappenAlsOpen();
  }
}

// Bij openen en terugkomen in de app bijwerken, maar niet te vaak.
// Via de Worker eerst kijken of Google verbonden is: net na het inloggen bij Google staat de app nog op 'niet verbonden'.
async function stappenAuto() {
  const s = stap();
  if (stappenViaWorker() && s.workerStatus !== 'ja') {
    if (stappenBezig) return;
    try {
      s.workerStatus = (await stappenWorker('/google/status')).verbonden ? 'ja' : 'nee';
      stappenLog(`status van de Worker: ${s.workerStatus === 'ja' ? 'verbonden' : 'niet verbonden'}`);
    } catch (e) {
      stappenLog(`status ophalen mislukt: ${e.message}`);
      s.fout = `Je Worker is niet bereikt: ${e.message}`;
      bewaar();
      tekenStappenAlsOpen();
      return;
    }
    delete s.fout;
    bewaar();
    if (s.workerStatus === 'ja') { s.poging = 0; stappenSync(); } else tekenStappenAlsOpen();
    return;
  }
  if (stappenVerbonden() && Date.now() - (s.poging || 0) > STAPPEN_PAUZE) stappenSync();
}

/* ---------- Doel, reeksen en badges ---------- */

// Reeks dagen op rij waarop je je doel haalde. Is vandaag nog niet gehaald, dan telt de reeks van gisteren nog.
function stappenReeks() {
  const s = stap();
  let nu = vandaag;
  if (!stappenGehaald(stappenIso(nu))) nu--;
  let huidig = 0;
  for (let d = nu; stappenGehaald(stappenIso(d)); d--) huidig++;
  const nrs = Object.keys(s.dagen).filter(stappenGehaald).map(dagNr).sort((a, b) => a - b);
  let beste = 0, loop = 0, vorige = null;
  for (const nr of nrs) { loop = vorige !== null && nr === vorige + 1 ? loop + 1 : 1; beste = Math.max(beste, loop); vorige = nr; }
  return { huidig, beste };
}

// De dag waarop een reeks van 'lengte' dagen voor het eerst vol was
function stappenReeksDatum(lengte) {
  const nrs = Object.keys(stap().dagen).filter(stappenGehaald).map(dagNr).sort((a, b) => a - b);
  let loop = 0, vorige = null;
  for (const nr of nrs) { loop = vorige !== null && nr === vorige + 1 ? loop + 1 : 1; vorige = nr; if (loop >= lengte) return nr; }
  return null;
}

function stappenBadges() {
  const s = stap();
  const dagen = Object.entries(s.dagen);
  const gehaald = dagen.filter(([iso]) => stappenGehaald(iso)).map(([iso]) => iso).sort();
  const totaal = dagen.reduce((n, [, v]) => n + (Number(v) || 0), 0);
  const record = Math.max(0, ...dagen.map(([, v]) => Number(v) || 0));
  const { beste } = stappenReeks();
  const doel = (id, icoon, titel, tekst, waarde, drempel, datum) => ({ id, icoon, titel, tekst, waarde, doel: drempel, behaald: waarde >= drempel, datum });
  const nr = (n) => stappenGetal(n);
  return [
    doel('eerste', 'footprints', 'Eerste doel', 'Haal je stappendoel voor het eerst', gehaald.length, 1, gehaald[0]),
    doel('reeks3', 'flame', '3 op rij', 'Haal je doel 3 dagen achter elkaar', beste, 3, stappenReeksDatum(3) && stappenIso(stappenReeksDatum(3))),
    doel('reeks7', 'flame', 'Een hele week', 'Haal je doel 7 dagen achter elkaar', beste, 7, stappenReeksDatum(7) && stappenIso(stappenReeksDatum(7))),
    doel('reeks14', 'flame', 'Twee weken', 'Haal je doel 14 dagen achter elkaar', beste, 14, stappenReeksDatum(14) && stappenIso(stappenReeksDatum(14))),
    doel('reeks30', 'flame', 'Een maand', 'Haal je doel 30 dagen achter elkaar', beste, 30, stappenReeksDatum(30) && stappenIso(stappenReeksDatum(30))),
    doel('dagen10', 'check', '10 doeldagen', 'Haal je doel op 10 verschillende dagen', gehaald.length, 10, gehaald[9]),
    doel('dagen50', 'check', '50 doeldagen', 'Haal je doel op 50 verschillende dagen', gehaald.length, 50, gehaald[49]),
    doel('dagen100', 'trophy', '100 doeldagen', 'Haal je doel op 100 verschillende dagen', gehaald.length, 100, gehaald[99]),
    doel('record15', 'chart', `${nr(15000)} op één dag`, `Loop ${nr(15000)} stappen op één dag`, record, 15000, null),
    doel('record20', 'medal', `${nr(20000)} op één dag`, `Loop ${nr(20000)} stappen op één dag`, record, 20000, null),
    doel('totaal250', 'trophy', `${nr(250000)} stappen`, `Tel samen ${nr(250000)} stappen`, totaal, 250000, null),
  ];
}

// Na het ophalen: is je doel van vandaag net gehaald, of is er een nieuwe badge? Dan een melding.
function stappenControleer() {
  const s = stap();
  const vandaagIso = stappenIso(vandaag);
  const gezien = Array.isArray(s.badgesGezien);
  const nieuwe = stappenBadges().filter((b) => b.behaald && !(s.badgesGezien || []).includes(b.id));
  s.badgesGezien = [...(s.badgesGezien || []), ...nieuwe.map((b) => b.id)];
  if (stappenGehaald(vandaagIso) && !s.gemeld.includes(vandaagIso)) {
    s.gemeld.push(vandaagIso);
    // Via de Worker stuurt die zelf al een pushmelding voor het doel; hier dan alleen de melding in de app
    stappenMelding('Stappendoel gehaald!', `${stappenGetal(stappenAantal(vandaagIso))} stappen vandaag. Goed bezig.`, 'stappen-doel', !stappenViaWorker());
  }
  // Bij de allereerste keer ophalen alle bestaande badges stil bijschrijven, anders een vloed aan meldingen
  if (gezien) for (const b of nieuwe) stappenMelding(`Nieuwe badge: ${b.titel}`, b.tekst, 'stappen-badge-' + b.id);
}

async function stappenMelding(titel, tekst, tag, systeem = true) {
  toast(titel, tekst);
  const s = stap();
  if (!systeem || s.melding === false || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(titel, { body: tekst, icon: 'icon-192.png', badge: 'badge-96.png', tag });
  } catch (e) { /* geen melding mogelijk: de toast in de app is er al */ }
}

/* ---------- Tekenen ---------- */

const tekenStappenAlsOpen = () => {
  if (menu.open) tekenStappenMenu();
  const el = $('view-stappen');
  // Niet opnieuw tekenen terwijl je in een veld typt, anders is je invoer weg
  if (ui.pagina === 'stappen' && !(el.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) tekenStappen();
};

function stappenStatus() {
  const s = stap();
  if (stappenBezig) return 'Bezig met ophalen…';
  if (s.fout) return s.fout;
  if (stappenViaWorker()) {
    if (s.workerStatus === 'nee') return 'Nog niet verbonden met Google.';
    return s.laatst ? 'Bijgewerkt om ' + new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }).format(new Date(s.laatst)) + '.' : 'Nog niet opgehaald.';
  }
  if (!s.clientId) return 'Nog niet ingesteld.';
  if (!s.token) return 'Nog niet verbonden met Google.';
  if (!stappenVerbonden()) return 'Je sessie bij Google is verlopen. Tik op Verbind opnieuw.';
  if (!s.laatst) return 'Nog niet opgehaald.';
  return 'Bijgewerkt om ' + new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' }).format(new Date(s.laatst)) + '.';
}

/*
 * De voortgang van vandaag in drie uitvoeringen; je kiest er zelf een (staat.stappen.tracker):
 *  berg         een route naar de top, waar een stipje omhoog klimt en bovenaan een vlag wappert
 *  voetstappen  tien voetstappen die zich vullen, elk 10% van je doel
 *  blokjes      een blokje per 1.000 stappen
 */
const STAPPEN_TRACKERS = [['berg', 'Berg'], ['voetstappen', 'Voetstappen'], ['blokjes', 'Blokjes']];
const stappenTrackerNaam = () => (STAPPEN_TRACKERS.some(([k]) => k === stap().tracker) ? stap().tracker : 'berg');

// Het punt op een route (lijst van [x, y]) na 'deel' (0 tot 1) van de afgelegde lengte
function stappenRoutePunt(punten, deel) {
  const lengtes = punten.slice(1).map((p, i) => Math.hypot(p[0] - punten[i][0], p[1] - punten[i][1]));
  let rest = Math.min(1, Math.max(0, deel)) * lengtes.reduce((a, b) => a + b, 0);
  const tot = [punten[0]];
  for (let i = 0; i < lengtes.length; i++) {
    if (rest <= lengtes[i] || i === lengtes.length - 1) {
      const f = lengtes[i] ? Math.min(1, rest / lengtes[i]) : 0;
      tot.push([punten[i][0] + (punten[i + 1][0] - punten[i][0]) * f, punten[i][1] + (punten[i + 1][1] - punten[i][1]) * f]);
      return { punt: tot[tot.length - 1], tot };
    }
    rest -= lengtes[i];
    tot.push(punten[i + 1]);
  }
}

function stappenTrackerBerg(deel) {
  const route = [[14, 104], [52, 74], [70, 84], [108, 44], [128, 58], [176, 14]];
  const { punt, tot } = stappenRoutePunt(route, deel);
  const lijn = (l) => l.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  const klaar = deel >= 1;
  return `<svg class="stap-berg${klaar ? ' top' : ''}" viewBox="0 0 200 120" aria-hidden="true">
    <path class="stap-berg-vorm" d="M0 120 L0 100 L52 62 L72 76 L108 32 L128 48 L176 4 L200 24 L200 120 Z"/>
    <polyline class="stap-berg-route" points="${lijn(route)}"/>
    <polyline class="stap-berg-gelopen" points="${lijn(tot)}"/>
    <g class="stap-berg-vlag" transform="translate(176 14)"><line x1="0" y1="0" x2="0" y2="-14"/><path d="M0 -14 L11 -10 L0 -6 Z"/></g>
    <circle class="stap-berg-stip" cx="${punt[0].toFixed(1)}" cy="${punt[1].toFixed(1)}" r="5"/></svg>`;
}

function stappenTrackerVoet(deel) {
  const aantal = 10, gevuld = deel * aantal;
  return `<div class="stap-voeten" aria-hidden="true">${Array.from({ length: aantal }, (_, i) => {
    const v = Math.min(1, Math.max(0, gevuld - i));
    return `<span class="stap-voet${v >= 1 ? ' vol' : ''}" style="--v:${v.toFixed(2)};--i:${i}">${ico('footprints')}</span>`;
  }).join('')}</div>`;
}

function stappenTrackerBlokjes(aantal, doel) {
  const blokken = Math.min(20, Math.max(4, Math.ceil(doel / 1000))), per = doel / blokken;
  return `<div class="stap-blokken" style="--kol:${blokken > 10 ? Math.ceil(blokken / 2) : blokken}" aria-hidden="true">${Array.from({ length: blokken }, (_, i) => {
    const v = Math.min(1, Math.max(0, (aantal - i * per) / per));
    return `<span class="stap-blok${v >= 1 ? ' vol' : ''}" style="--v:${(v * 100).toFixed(0)}%"></span>`;
  }).join('')}</div>`;
}

function stappenTracker(aantal, doel) {
  const deel = aantal / doel, naam = stappenTrackerNaam();
  const beeld = naam === 'berg' ? stappenTrackerBerg(deel) : naam === 'voetstappen' ? stappenTrackerVoet(deel) : stappenTrackerBlokjes(aantal, doel);
  const over = aantal >= doel ? `${stappenGetal(aantal - doel)} boven je doel` : `nog ${stappenGetal(doel - aantal)} te gaan`;
  return `<div class="stap-tracker stap-t-${naam}${deel >= 1 ? ' vol' : ''}" role="img" aria-label="${stappenGetal(aantal)} van ${stappenGetal(doel)} stappen, ${Math.round(deel * 100)} procent">
    ${beeld}
    <div class="stap-getal"><strong>${stappenGetal(aantal)}</strong><span>van ${stappenGetal(doel)} · ${Math.round(deel * 100)}%</span></div>
    <p class="stap-nog">${deel >= 1 ? ico('trophy') : ''}${over}</p></div>
    <div class="segment stap-keuze" role="group" aria-label="Weergave van de voortgang">${STAPPEN_TRACKERS.map(([k, l]) =>
      `<button type="button" data-sttracker="${k}" aria-selected="${k === naam}">${l}</button>`).join('')}</div>`;
}

// De laatste zeven dagen als staafjes; een streep laat het doel zien
function stappenWeek() {
  const doel = stappenDoel();
  const dagen = Array.from({ length: 7 }, (_, i) => vandaag - 6 + i);
  const max = Math.max(doel * 1.15, ...dagen.map((d) => stappenAantal(stappenIso(d))));
  return `<div class="stap-week" style="--doel:${(doel / max * 100).toFixed(1)}%">${dagen.map((d) => {
    const n = stappenAantal(stappenIso(d));
    return `<div class="stap-dagbalk${n >= doel ? ' gehaald' : ''}"><span class="stap-balk" style="height:${(n / max * 100).toFixed(1)}%"></span><span class="stap-dagnaam">${DAGEN[weekdag(d)]}</span></div>`;
  }).join('')}</div>`;
}

function stappenKalender() {
  const s = stap();
  if (!stappenWeergave.maand) { const d = datumVan(vandaag); stappenWeergave.maand = [d.getUTCFullYear(), d.getUTCMonth()]; }
  const [j, m] = stappenWeergave.maand;
  const eerste = Date.UTC(j, m, 1) / 864e5, aantal = new Date(Date.UTC(j, m + 1, 0)).getUTCDate();
  const heeftData = (iso) => s.dagen[iso] !== undefined;
  let cellen = '<span></span>'.repeat(weekdag(eerste));
  let gehaald = 0;
  for (let i = 0; i < aantal; i++) {
    const nr = eerste + i, iso = stappenIso(nr), n = stappenAantal(iso);
    const klasse = nr > vandaag ? 'later' : n >= stappenDoel() ? 'gehaald' : heeftData(iso) ? 'onder' : 'leeg';
    if (klasse === 'gehaald') gehaald++;
    const label = `${i + 1} ${MAANDEN_LANG[m]}: ${klasse === 'later' ? 'nog niet geweest' : `${stappenGetal(n)} stappen${klasse === 'gehaald' ? ', doel gehaald' : ''}`}`;
    cellen += `<button type="button" class="stap-cel ${klasse}${nr === vandaag ? ' vandaag' : ''}${stappenWeergave.dag === iso ? ' gekozen' : ''}" data-stdag="${iso}" aria-label="${esc(label)}">${klasse === 'gehaald' ? ico('check') : i + 1}</button>`;
  }
  const gekozen = stappenWeergave.dag;
  const detail = gekozen && gekozen.slice(0, 7) === `${j}-${String(m + 1).padStart(2, '0')}`
    ? `<p class="stap-dagregel"><strong>${lang(dagNr(gekozen))}</strong> · ${stappenGetal(stappenAantal(gekozen))} stappen${stappenGehaald(gekozen) ? ' · doel gehaald' : ''}</p>` : '';
  return `<div class="kaart stap-kaart">
    <div class="stap-maandkop"><button type="button" class="icoknop" data-stmaand="-1" aria-label="Vorige maand">${ico('chevronLeft')}</button>
      <h2 class="stap-titel">${MAANDEN_LANG[m]} ${j}<span class="sub"> · ${gehaald} ${gehaald === 1 ? 'dag' : 'dagen'} gehaald</span></h2>
      <button type="button" class="icoknop" data-stmaand="1" aria-label="Volgende maand">${ico('chevronRight')}</button></div>
    <div class="stap-weekdagen" aria-hidden="true">${DAGEN.map((d) => `<span>${d}</span>`).join('')}</div>
    <div class="stap-raster">${cellen}</div>${detail}</div>`;
}

function stappenUitleg() {
  return `<ol class="stap-uitleg">
    <li>Maak in <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud</a> een project en zet de <strong>Google Health API</strong> aan.</li>
    <li>Kies bij <em>Google Auth Platform</em> het type <strong>Extern</strong>, laat de status op <strong>Testen</strong> staan en voeg je eigen Google-account toe als testgebruiker. Voeg bij Toegangsbereiken <code>${esc(STAPPEN_SCOPE)}</code> toe.</li>
    <li>Maak bij Clients een <strong>OAuth-client-ID</strong> van het type <em>Webtoepassing</em>. Zet bij 'Geautoriseerde JavaScript-bronnen' <code>${esc(location.origin)}</code> en bij 'Geautoriseerde omleidings-URI's' <code>${esc(stappenRedirect())}</code>.</li>
    <li>Plak het client-ID hieronder. Google toont een waarschuwing 'niet geverifieerde app': dat is normaal voor een eigen app.</li></ol>`;
}

function tekenStappen() {
  const s = stap();
  const doel = stappenDoel(), vandaagIso = stappenIso(vandaag), n = stappenAantal(vandaagIso);
  const { huidig, beste } = stappenReeks();
  const badges = stappenBadges();
  const behaald = badges.filter((b) => b.behaald).length;
  const dezeMaand = Object.keys(s.dagen).filter((iso) => iso.slice(0, 7) === vandaagIso.slice(0, 7) && stappenGehaald(iso)).length;
  const verbonden = stappenVerbonden();
  const worker = stappenViaWorker();
  const hoofdKnop = !worker && !s.clientId ? '' : worker && s.workerStatus === undefined ? '' : verbonden
    ? ''
    : `<button class="knop primair" type="button" data-stact="verbind">${ico('link')}${s.token || s.workerStatus === 'nee' && s.laatst ? 'Verbind opnieuw' : 'Verbind met Google Health'}</button>`;
  const meldingStatus = !('Notification' in window) ? 'Meldingen worden hier niet ondersteund.'
    : Notification.permission === 'granted' ? 'Meldingen staan aan.' : Notification.permission === 'denied' ? 'Meldingen zijn geblokkeerd in de instellingen van je telefoon.' : 'Meldingen staan nog uit.';

  $('view-stappen').innerHTML = `
    ${paginaKop('Stappen', `Doel ${stappenGetal(doel)} per dag`, 31)}
    <div class="stap-raster-pagina">
      <div class="kaart stap-hoofd">
        ${stappenTracker(n, doel)}
        <p class="sub stap-status" aria-live="polite">${esc(stappenStatus())}</p>
        ${hoofdKnop}
      </div>
      <div class="stap-tegels">
        <div class="kaart stap-tegel"><span class="label">${ico('flame')}Reeks</span><strong>${huidig}</strong><span class="sub">dagen op rij · beste ${beste}</span></div>
        <div class="kaart stap-tegel"><span class="label">${ico('calendar')}Deze maand</span><strong>${dezeMaand}</strong><span class="sub">${dezeMaand === 1 ? 'dag' : 'dagen'} gehaald</span></div>
      </div>
      <div class="kaart stap-kaart"><h2 class="stap-titel">Laatste 7 dagen</h2>${stappenWeek()}</div>
      ${stappenKalender()}
      <div class="kaart stap-kaart"><h2 class="stap-titel">Badges<span class="sub"> · ${behaald} van ${badges.length}</span></h2>
        <div class="stap-badges">${badges.map((b) => `<div class="stap-badge${b.behaald ? ' behaald' : ''}" title="${esc(b.tekst)}">
          <span class="stap-badge-ico">${ico(b.icoon)}</span><strong>${esc(b.titel)}</strong>
          <span class="sub">${b.behaald ? (b.datum ? kort(dagNr(b.datum), false) : 'Behaald') : `${stappenGetal(Math.min(b.waarde, b.doel))} / ${stappenGetal(b.doel)}`}</span></div>`).join('')}</div></div>
      <details class="kaart stap-kaart stap-instel"${s.clientId || worker ? '' : ' open'}><summary class="stap-titel">Instellingen</summary>
        <label class="stap-veldlabel">Dagdoel (stappen)<input id="stDoel" class="veld" inputmode="numeric" value="${doel}" aria-label="Dagdoel in stappen"></label>
        ${worker ? '' : `<label class="stap-veldlabel">Google client-ID<input id="stClient" class="veld" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(s.clientId || '')}" placeholder="123456-abc.apps.googleusercontent.com"></label>`}
        <button class="knop" type="button" data-stact="opslaan">Opslaan</button>
        <p class="sub">${esc(meldingStatus)} Je krijgt een melding zodra je doel of een badge is behaald, op het moment dat de app de stappen ophaalt.</p>
        ${'Notification' in window && Notification.permission === 'default' ? `<button class="knop" type="button" data-stact="melding">${ico('bell')}Meldingen aanzetten</button>` : ''}
        <label class="stap-schakel"><input type="checkbox" id="stMelding" data-stact="meldingschakel"${s.melding === false ? '' : ' checked'}> Meldingen van deze app gebruiken</label>
        ${worker ? `<p class="sub">Je koppelt via je Worker (dezelfde als bij Garmin). Zo blijf je verbonden en krijg je ook een melding als de app dicht is${staat.herinnering && staat.herinnering.aan ? '.' : ', maar dan moet je wel de herinnering aanzetten in het menu onder Herinneringen.'}</p>` : `<p class="stap-subkop">Zo koppel je Google Health</p>${stappenUitleg()}`}
        ${s.clientId || worker ? '<button class="knop gevaar" type="button" data-stact="ontkoppel">Ontkoppelen en stappen wissen</button>' : ''}
      </details>
    </div>`;
}

/* ---------- Instellingen in het menu (onder Garmin) ---------- */

const stappenWaarde = () => (stappenVerbonden() ? 'Verbonden' : stappenViaWorker() || stap().clientId ? 'Niet verbonden' : 'Niet gekoppeld');

function tekenStappenMenu() {
  const verbonden = stappenVerbonden();
  $('stappenStatus').textContent = stappenStatus();
  $('stappenSync').hidden = !verbonden;
  $('stappenSync').disabled = stappenBezig;
  $('stappenVerbind').hidden = verbonden || !(stappenViaWorker() || stap().clientId);
  document.querySelectorAll('[data-waarde="stappen"]').forEach((el) => { el.textContent = stappenWaarde(); });
}

/* ---------- Knoppen ---------- */

function stappenInit() {
  stappenOpvangen();
  $('stappenSync').onclick = () => { stap().poging = 0; stappenSync(); };
  $('stappenVerbind').onclick = () => stappenVerbind();
  $('view-stappen').addEventListener('click', (e) => {
    const knop = e.target.closest('[data-stact],[data-stdag],[data-stmaand],[data-sttracker]');
    if (!knop) return;
    const s = stap();
    if (knop.dataset.sttracker) { s.tracker = knop.dataset.sttracker; bewaar(); return tekenStappen(); }
    if (knop.dataset.stdag) { stappenWeergave.dag = knop.dataset.stdag; return tekenStappen(); }
    if (knop.dataset.stmaand) {
      const [j, m] = stappenWeergave.maand || [new Date().getFullYear(), new Date().getMonth()];
      const d = new Date(Date.UTC(j, m + Number(knop.dataset.stmaand), 1));
      stappenWeergave.maand = [d.getUTCFullYear(), d.getUTCMonth()];
      return tekenStappen();
    }
    const act = knop.dataset.stact;
    if (act === 'verbind') stappenVerbind();
    else if (act === 'sync') { s.poging = 0; stappenSync(); }
    else if (act === 'opslaan') {
      const id = $('stClient') ? $('stClient').value.trim() : s.clientId || '', doel = Math.round(Number($('stDoel').value.replace(/\./g, '')));
      if (id !== (s.clientId || '')) { s.clientId = id || undefined; delete s.token; delete s.tokenTot; delete s.fout; }
      if (doel >= 100 && doel <= 100000) s.doel = doel === STAPPEN_DOEL ? undefined : doel; else toast('Doel niet opgeslagen', 'Kies een doel tussen 100 en 100.000 stappen.', true);
      bewaar();
      stappenDoorgeven().catch(() => {});
      document.activeElement.blur();
      tekenStappen();
    } else if (act === 'melding') {
      Notification.requestPermission().then(() => tekenStappen());
    } else if (act === 'meldingschakel') {
      s.melding = knop.checked; bewaar();
      stappenDoorgeven().catch(() => {});
    } else if (act === 'ontkoppel') {
      if (!confirm('Google Health ontkoppelen?\nDe opgeslagen stappen, reeksen en badges worden gewist.')) return;
      if (stappenViaWorker()) stappenWorker('/google', { method: 'DELETE' }).catch(() => {});
      delete staat.stappen; bewaar(); tekenStappen();
    }
  });
  // Terug in de app, of de app blijft open: de stappen bijhouden
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') stappenAuto(); });
  setInterval(() => { if (document.visibilityState === 'visible') stappenAuto(); }, STAPPEN_PAUZE);
}
