'use strict';

/*
 * Krachttraining – de schermen en de bediening (zie krachtdata.js voor de rekenregels).
 * Alles wat je hier doet staat in staat.kracht, dus in dezelfde opslagsleutel als de rest van de app:
 *   eigen        zelf toegevoegde oefeningen
 *   routines     vaste trainingen om mee te starten
 *   trainingen   afgeronde trainingen (de historie)
 *   actief       de training die nu bezig is (blijft staan als je de app sluit)
 *   gewicht      lichaamsgewicht per dag
 *   rust         standaard rusttijd in seconden (0 = geen timer)
 * Deze module gebruikt de globale hulpjes van app.js ($, esc, ico, getal, staat, bewaar, toast, paginaKop, segment, ...),
 * maar alleen op het moment dat er iets gebeurt. De luisteraars worden pas door krachtInit() gezet (aangeroepen onderaan app.js),
 * zodat de laadvolgorde van de scripts blijft zoals die was: dit bestand laadt vóór app.js en doet zelf niets.
 */

const krachtUi = {
  tab: 'training',      // training | oefeningen | historie | voortgang (komt uit het adres, zie KRACHT_HASH)
  zoek: '',             // zoekopdracht in de oefeningenlijst
  groep: '',            // gekozen spiergroep ('' = alle)
  sheet: null,          // wat het onderste venster toont, bijv. { soort: 'kies', ... }
  statOef: null,        // oefening in de voortgangsgrafiek
  statMaat: 'e1rm',     // e1rm | gewicht | volume
  verborgen: false,     // true: je bent tijdens een training terug naar het dashboard gegaan
  // lopende rusttimer: { eind (ms), totaal (sec) }. Staat in de opgeslagen data (k.rustLoop), zodat hij een herlaad van de app overleeft.
  get rust() {
    const k = typeof staat !== 'undefined' && staat && staat.kracht;
    const r = k && k.rustLoop;
    return r && r.eind > Date.now() - 300000 ? r : null; // een timer die al ruim voorbij is, is niet meer van belang
  },
  set rust(v) {
    const k = typeof staat !== 'undefined' && staat && staat.kracht;
    if (!k) return;
    if (v) k.rustLoop = v; else delete k.rustLoop;
    if (typeof bewaar === 'function') bewaar();
  },
};

// Elk tabblad heeft een eigen adres, zodat de terugknop werkt. In app.js horen ze allemaal bij de pagina 'kracht'.
const KRACHT_HASH = { training: '#kracht', oefeningen: '#kracht-oefeningen', historie: '#kracht-historie', voortgang: '#kracht-voortgang' };
const krachtTabVanHash = () => Object.keys(KRACHT_HASH).find((t) => KRACHT_HASH[t] === location.hash) || 'training';

const MATERIALEN = ['Stang', 'Dumbbell', 'Machine', 'Kabel', 'Kettlebell', 'Lichaamsgewicht', 'Overig'];
const nieuwId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- Opslag en opzoeken ---------- */

const gecontroleerd = new WeakSet();
const isSet = (s) => isObject(s) && typeof s.t === 'string' && s.t in SET_SOORT;
const geldigeTraining = (w) => isObject(w) && typeof w.id === 'string' && Number.isFinite(w.start)
  && Array.isArray(w.oef) && w.oef.every((o) => isObject(o) && typeof o.id === 'string' && Array.isArray(o.sets) && o.sets.every(isSet));

// Geeft staat.kracht terug en maakt ontbrekende of beschadigde onderdelen heel (één keer per object)
function kr() {
  if (!isObject(staat.kracht)) staat.kracht = {};
  const k = staat.kracht;
  if (!gecontroleerd.has(k)) {
    for (const n of ['eigen', 'routines', 'trainingen', 'gewicht']) if (!Array.isArray(k[n])) k[n] = [];
    k.eigen = k.eigen.filter((o) => isObject(o) && typeof o.id === 'string' && typeof o.naam === 'string');
    k.routines = k.routines.filter((r) => isObject(r) && typeof r.id === 'string' && Array.isArray(r.oef));
    // Oudere routines hadden alleen een aantal sets; nu staan kg en reps per set erin
    for (const r of k.routines) {
      r.oef = r.oef.filter((o) => isObject(o) && typeof o.id === 'string').map((o) => ({
        id: o.id,
        sets: Array.isArray(o.sets) ? o.sets.filter(isObject).map(routineSet) : Array.from({ length: klem(o.sets | 0 || 1, 1, 12) }, () => routineSet({})),
      }));
    }
    k.trainingen = k.trainingen.filter(geldigeTraining);
    k.gewicht = k.gewicht.filter((g) => isObject(g) && typeof g.datum === 'string' && g.kg > 0);
    if (!(k.actief && geldigeTraining(k.actief))) k.actief = null;
    if (!(k.rust >= 0)) k.rust = 90;
    gecontroleerd.add(k);
  }
  return k;
}

// Een set in een routine: soort, gewicht en herhalingen (geen 'klaar', dat hoort bij een echte training)
const routineSet = (s) => ({ t: s.t in SET_SOORT ? s.t : 'n', kg: s.kg > 0 ? s.kg : 0, reps: s.reps > 0 ? s.reps : 0 });
const routineVan = (w) => w.oef.map((o) => ({ id: o.id, sets: o.sets.map(routineSet) }));

let oefCache = null;
function oefMap() {
  const k = kr();
  if (!oefCache || oefCache.eigen !== k.eigen || oefCache.n !== k.eigen.length) {
    oefCache = { eigen: k.eigen, n: k.eigen.length, map: new Map([...STANDAARD_OEFENINGEN, ...k.eigen].map((o) => [o.id, o])) };
  }
  return oefCache.map;
}
const vindOef = (id) => oefMap().get(id) || { id, naam: 'Verwijderde oefening', groep: '', materiaal: '', soort: 'kg' };
const alleOef = () => [...oefMap().values()].sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
const soortVan = (id) => vindOef(id).soort || 'kg';

const datumKort = (ms) => new Intl.DateTimeFormat('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }).format(ms);
const datumLang = (ms) => new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(ms);
const maandNaam = (ms) => new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric' }).format(ms);

// 3725 -> '1:02:05', 95 -> '1:35'
function krachtKlok(sec) {
  sec = Math.max(0, Math.round(sec));
  const u = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const dd = (n) => String(n).padStart(2, '0');
  return u ? `${u}:${dd(m)}:${dd(s)}` : `${m}:${dd(s)}`;
}
const kgTekst = (n) => `${getal(n, 0)} kg`;

/* ---------- Training starten, bijhouden en afronden ---------- */

// De sets van een oefening uit je laatste training, voor de kolom 'Vorige'
function vorigeSets(oefId) {
  const lijst = kr().trainingen;
  for (let i = lijst.length - 1; i >= 0; i--) {
    const o = lijst[i].oef.find((x) => x.id === oefId);
    if (o && o.sets.length) return o.sets;
  }
  return [];
}

// Nieuwe set, met de waarden van de vorige keer als voorzet (je past alleen aan wat anders was)
function nieuweSet(oefId, nr, vorige = vorigeSets(oefId)) {
  const v = vorige[nr] || vorige[vorige.length - 1];
  return { t: 'n', kg: v && soortVan(oefId) === 'kg' ? v.kg || 0 : 0, reps: v ? v.reps || 0 : 0, klaar: false };
}

// Er loopt al een training: terug naar die training in plaats van een nieuwe te starten
function hervat() {
  krachtUi.verborgen = false;
  toast('Er loopt al een training', 'Rond hem af of gooi hem weg om een nieuwe te starten.', true);
  tekenKracht();
}

function startTraining(routine = null) {
  const k = kr();
  if (k.actief) return;
  k.actief = {
    id: nieuwId(), naam: routine ? routine.naam : 'Krachttraining', start: Date.now(), notitie: '', routineId: routine ? routine.id : null,
    oef: (routine ? routine.oef : []).map((o) => {
      // Waarden uit de routine, en waar die leeg zijn die van je laatste training
      const vorige = vorigeSets(o.id);
      return { id: o.id, notitie: '', sets: o.sets.map((r, i) => {
        const v = nieuweSet(o.id, i, vorige);
        return { t: r.t, kg: r.kg || v.kg, reps: r.reps || v.reps, klaar: false };
      }) };
    }),
  };
  krachtUi.verborgen = false;
  bewaar();
  if (location.hash !== KRACHT_HASH.training) location.hash = KRACHT_HASH.training;
  else tekenKracht();
  if (!k.actief.oef.length) openKiezer('training');
}

function voegOefeningenToe(ids) {
  const a = kr().actief;
  if (!a) return;
  for (const id of ids) a.oef.push({ id, notitie: '', sets: [nieuweSet(id, 0)] });
}

const aantalAf = (w) => w.oef.reduce((n, o) => n + o.sets.filter((s) => s.klaar).length, 0);

// Eigen bevestigingsvenster (confirm() werkt niet overal, bijv. niet in een ingesloten pagina)
function bevestig(tekst, actie, knop = 'Doorgaan') {
  const dlg = $('kBevestig');
  $('kBevestigInhoud').innerHTML = `<div class="k-sheet"><p class="k-bevestig-tekst">${esc(tekst)}</p>
    <div class="k-sheet-voet"><button type="button" class="knop" data-sluit>Annuleren</button><button type="button" class="knop primair" id="kBevestigJa">${esc(knop)}</button></div></div>`;
  $('kBevestigJa').onclick = () => { dlg.close(); actie(); };
  dlg.showModal();
}

function afronden() {
  const k = kr(), a = k.actief;
  if (!a) return;
  const totaal = a.oef.reduce((n, o) => n + o.sets.length, 0);
  const af = aantalAf(a);
  if (!af) { toast('Nog niets afgevinkt', 'Vink minstens één set af, of gooi de training weg.', true); return; }
  if (af < totaal) {
    const n = totaal - af;
    bevestig(`${n} set${n === 1 ? ' is' : 's zijn'} niet afgevinkt en ${n === 1 ? 'wordt' : 'worden'} niet bewaard.`, rondAf, 'Toch afronden');
  } else rondAf();
}

function rondAf() {
  const k = kr(), a = k.actief;
  if (!a) return;
  const w = {
    id: a.id, naam: a.naam.trim() || 'Krachttraining', start: a.start, eind: Date.now(), notitie: a.notitie, routineId: a.routineId,
    oef: a.oef.map((o) => ({ ...o, sets: o.sets.filter((s) => s.klaar) })).filter((o) => o.sets.length),
  };
  w.prs = krachtNieuweRecords(w, k.trainingen, vindOef);
  k.trainingen.push(w);
  k.trainingen.sort((x, y) => x.start - y.start);
  // Training gestart vanuit een routine: de routine onthoudt voortaan de gewichten en herhalingen van nu
  const routine = k.routines.find((r) => r.id === w.routineId);
  if (routine) {
    for (const o of routine.oef) {
      const gedaan = w.oef.find((x) => x.id === o.id);
      if (!gedaan) continue;
      // Gedane sets nemen de plek van de oude in; sets die je oversloeg blijven zoals ze waren
      const nieuw = gedaan.sets.map(routineSet);
      o.sets = [...nieuw, ...o.sets.slice(nieuw.length)];
    }
  }
  k.actief = null;
  krachtUi.rust = null;
  rustAlarmZet();
  bewaar();
  krachtUi.sheet = { soort: 'klaar', id: w.id, routineNaam: routine ? routine.naam : null };
  tekenKracht();
  toonSheet();
}

function weggooien() {
  bevestig('Deze training weggooien? Alles wat je hebt ingevuld gaat verloren.', () => {
    kr().actief = null;
    krachtUi.rust = null;
    rustAlarmZet();
    bewaar();
    tekenKracht();
  }, 'Weggooien');
}

function bewaarAlsRoutine(w) {
  const k = kr();
  const r = { id: nieuwId(), naam: w.naam, oef: routineVan(w) };
  k.routines.push(r);
  bewaar();
  toast('Routine bewaard', `“${r.naam}” staat nu bij je routines.`);
}

/* ---------- Rusttimer ---------- */

function startRust(sec = kr().rust) {
  if (!sec) { krachtUi.rust = null; rustAlarmZet(); return; }
  krachtUi.rust = { eind: Date.now() + sec * 1000, totaal: sec };
  rustAlarmZet();
}

/*
 * Rustalarm als de app op de achtergrond staat. Een webapp mag dan zelf niets afspelen, dus vraagt de app de Worker
 * (via Web Push, dezelfde als de trainingsherinnering) om op het einde van de rust een melding te sturen. Dat werkt
 * alleen als Garmin/Worker is gekoppeld en de herinnering aanstaat. De service worker (sw.js) toont de melding.
 */
const rustAlarmMogelijk = () => typeof garminKlaar === 'function' && garminKlaar() && !!(staat.herinnering && staat.herinnering.aan);
function rustAlarmZet() {
  if (typeof bewaar === 'function') bewaar(); // de timer zelf mee opslaan (eind kan in-place zijn aangepast)
  if (!rustAlarmMogelijk()) return;
  const r = krachtUi.rust;
  const sec = r ? Math.round((r.eind - Date.now()) / 1000) : 0;
  // Het alarm dat de Worker nu voor ons heeft staan (zijn eindmoment), zodat hij dat bij een wijziging kan laten vervallen
  const kk = kr(), oud = kk.rustAlarmEind || 0;
  // Zonder resterende tijd (of bij overslaan) annuleren; de melding die al staat ook weghalen
  if (sec >= 1) {
    garminAanvraag(staat.garmin, '/push/rust', { methode: 'PUT', body: { seconden: sec, ...(oud ? { vervang: oud } : {}) } })
      .then((antw) => antw.json()).then((d) => { if (d && d.eind) { kk.rustAlarmEind = d.eind; bewaar(); } })
      .catch(() => { /* geen verbinding: dan blijft het bij de melding in de app */ });
  } else if (oud) {
    delete kk.rustAlarmEind;
    bewaar();
    garminAanvraag(staat.garmin, '/push/rust', { methode: 'DELETE', body: { eind: oud } }).catch(() => {});
  }
  if (sec >= 1) rustPlanBewaar(Date.now() + sec * 1000); else { rustPlanBewaar(0); rustMeldingWeg(); }
}
// Toont het logboekje van de service worker: wat voor pushberichten er op welk moment binnenkwamen
async function rustLogVul(det) {
  if (!det.open) return;
  const pre = det.querySelector('pre');
  try {
    const reg = await navigator.serviceWorker.ready;
    const meta = await caches.open('hardloopschema-meta');
    const a = await meta.match(reg.scope + 'push-log');
    const plan = await meta.match(reg.scope + 'rust-plan');
    const lijst = a ? await a.json() : [];
    const tijd = (t) => new Date(t).toLocaleTimeString('nl-NL');
    // Wat de Worker zelf noteerde: wanneer hij het bericht uit de Queue kreeg en de push verstuurde
    let worker = '';
    try {
      if (typeof garminKlaar === 'function' && garminKlaar()) {
        const d = await (await garminAanvraag(staat.garmin, '/push/rust/laatst')).json();
        if (d && d.eind) worker = `\nWorker verstuurde de push om ${tijd(d.verstuurd)}: ${Math.round((d.verstuurd - d.eind) / 1000)} s na het einde van de rust (min = ervoor)`;
      }
    } catch (e) { /* oudere Worker: geen gegevens */ }
    pre.textContent = (lijst.map((x) => `${tijd(x.t)}  ${x.soort}${x.extra ? ' (' + x.extra + ')' : ''}`).join('\n') || 'Nog niets ontvangen.')
      + (plan ? `\nLaatste rustplan: einde ${tijd((await plan.json()).eind)}` : '') + worker;
  } catch (e) { pre.textContent = 'Geen logboek beschikbaar.'; }
}

// De service worker herkent het rustalarm aan dit moment (eind = 0 wist het)
async function rustPlanBewaar(eind) {
  try {
    const reg = await navigator.serviceWorker.ready;
    const meta = await caches.open('hardloopschema-meta');
    if (eind) await meta.put(reg.scope + 'rust-plan', new Response(JSON.stringify({ eind })));
    else await meta.delete(reg.scope + 'rust-plan');
  } catch (e) { /* geen service worker */ }
}
async function rustMeldingWeg() {
  try {
    const reg = await navigator.serviceWorker.ready;
    (await reg.getNotifications({ tag: 'rust' })).forEach((n) => n.close());
  } catch (e) { /* niets te sluiten */ }
}

function rustHtml() {
  const r = krachtUi.rust;
  if (!r) return '';
  const over = Math.max(0, Math.ceil((r.eind - Date.now()) / 1000));
  return `<div class="k-rust" role="timer" aria-label="Rusttimer">
    <div class="k-rust-balk"><span style="width:${((over / r.totaal) * 100).toFixed(1)}%"></span></div>
    <div class="k-rust-rij">
      <span class="label">${ico('timer')}Rust</span>
      <strong id="kRustTijd">${krachtKlok(over)}</strong>
      <button type="button" class="k-mini" data-k="rust-min" aria-label="15 seconden korter">−15</button>
      <button type="button" class="k-mini" data-k="rust-plus" aria-label="15 seconden langer">+15</button>
      <button type="button" class="k-mini" data-k="rust-weg">Overslaan</button>
    </div>
  </div>`;
}
const vulRust = () => { const h = $('kRustHost'); if (h) h.innerHTML = rustHtml(); };

// Elke seconde: krachtKlok van de training en de rusttimer bijwerken (zonder het scherm opnieuw te tekenen)
function krachtTik() {
  const k = staat && staat.kracht && kr();
  if (!k) return;
  const r = krachtUi.rust;
  if (r && Date.now() >= r.eind) {
    krachtUi.rust = null;
    vulRust();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    toast('Rust voorbij', 'Tijd voor je volgende set.');
  }
  const a = k.actief;
  if (!a) return;
  const t = krachtKlok((Date.now() - a.start) / 1000);
  document.querySelectorAll('[data-ktijd]').forEach((el) => { el.textContent = t; });
  if (r && krachtUi.rust) {
    const over = Math.max(0, Math.ceil((r.eind - Date.now()) / 1000));
    const tijd = $('kRustTijd');
    if (tijd) { tijd.textContent = krachtKlok(over); tijd.closest('.k-rust').querySelector('.k-rust-balk span').style.width = ((over / r.totaal) * 100).toFixed(1) + '%'; }
  }
}

/* ---------- Scherm: tabbladen ---------- */

function tekenKracht() {
  krachtUi.tab = krachtTabVanHash();
  const k = kr();
  const a = k.actief;
  const nu = Date.now();
  const dezeWeek = k.trainingen.filter((w) => w.start >= weekStart(nu)).length;
  const sub = a ? 'Training bezig' : k.trainingen.length ? `${dezeWeek} training${dezeWeek === 1 ? '' : 'en'} deze week` : 'Houd je krachttraining bij';
  document.querySelectorAll('.nav [data-krachttab]').forEach((n) => { if (n.dataset.krachttab === krachtUi.tab) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current'); });
  const banner = a && (krachtUi.tab !== 'training' || krachtUi.verborgen)
    ? `<button type="button" class="k-banner" data-k="tab" data-a="training">${ico('dumbbell')}<span><strong>${esc(a.naam)}</strong> is bezig · <span data-ktijd>${krachtKlok((nu - a.start) / 1000)}</span></span>${ico('arrowRight')}</button>` : '';
  const inhoud = { training: tabTraining, oefeningen: tabOefeningen, historie: tabHistorie, voortgang: tabVoortgang }[krachtUi.tab]();
  // Modular: de tabs staan als gesegmenteerde knop bovenaan (links met dezelfde adressen als de onderste navigatie)
  const modTabs = staat.ontwerp === 'modular'
    ? `<div class="segment k-modtabs" role="tablist">${[['training', '#kracht', 'Training'], ['oefeningen', '#kracht-oefeningen', 'Oefeningen'], ['historie', '#kracht-historie', 'Historie'], ['voortgang', '#kracht-voortgang', 'Voortgang']].map(([t, h, l]) =>
      `<a role="tab" href="${h}" aria-selected="${t === krachtUi.tab}">${l}</a>`).join('')}</div>` : '';
  $('view-kracht').innerHTML = `${paginaKop('Krachttraining', sub)}${modTabs}${banner}<div class="k-inhoud">${inhoud}</div>`;
}

/* ---------- Tab: Training ---------- */

function tabTraining() {
  const k = kr();
  if (k.actief && !krachtUi.verborgen) return loggerHtml(k.actief);
  const laatste = k.trainingen[k.trainingen.length - 1];
  const routines = k.routines.map((r) => {
    const namen = r.oef.map((o) => vindOef(o.id).naam);
    const sets = som(r.oef, (o) => o.sets.length);
    return `<article class="kaart k-routine">
      <div class="k-routine-kop"><h3>${esc(r.naam)}</h3>
        <button type="button" class="icoknop" data-k="routine-bewerk" data-a="${r.id}" aria-label="Routine ${esc(r.naam)} bewerken">${ico('settings')}</button></div>
      <p class="sub">${esc(namen.slice(0, 4).join(', '))}${namen.length > 4 ? ` +${namen.length - 4}` : ''}${namen.length ? '' : 'Nog geen oefeningen'}${namen.length ? ` · ${sets} sets` : ''}</p>
      <button type="button" class="knop" data-k="start-routine" data-a="${r.id}">${ico('zap')}Start routine</button>
    </article>`;
  }).join('');
  const intro = staat.ontwerp === 'modular'
    ? `<div class="m-donker m-intro"><span class="m-groot">Bouw aan een sterkere basis</span><span class="m-regel">Verbeter je looptraining met krachttraining.</span></div>` : '';
  return `${intro}<button type="button" class="knop primair groot" data-k="start-leeg">${ico('dumbbell')}Lege training starten</button>
    <div class="k-kop-rij"><h2>Routines</h2><button type="button" class="k-mini" data-k="routine-nieuw">+ Nieuwe routine</button></div>
    ${routines || '<p class="leeg kaart">Maak een routine van oefeningen die je vaak samen doet, bijvoorbeeld “Push dag”. Dan start je een training met één tik.</p>'}
    ${laatste ? `<div class="k-kop-rij"><h2>Laatste training</h2></div>${historieKaart(laatste)}` : ''}`;
}

function totalenAkt(a) {
  let volume = 0, sets = 0;
  for (const o of a.oef) {
    const soort = soortVan(o.id);
    for (const s of o.sets.filter((x) => x.klaar && x.t !== 'w')) { sets++; if (soort === 'kg') volume += setVolume(s, soort); }
  }
  return { volume, sets };
}

function loggerHtml(a) {
  const t = totalenAkt(a);
  const rust = [0, 30, 60, 90, 120, 180, 300].map((s) => `<option value="${s}"${kr().rust === s ? ' selected' : ''}>${s ? krachtKlok(s) : 'Uit'}</option>`).join('');
  return `<button type="button" class="k-terug" data-k="terug" aria-label="Terug naar het dashboard. De training blijft bezig.">${ico('chevronLeft')}Dashboard</button>
    <section class="stats-held donker k-hero" aria-label="Je training">
      <div class="sh-boven">
        <span class="label">${ico('dumbbell')}Training bezig</span>
        <input class="veld k-naam" data-kveld="naam" value="${esc(a.naam)}" aria-label="Naam van de training" maxlength="60">
        <p class="sh-getal" data-ktijd>${krachtKlok((Date.now() - a.start) / 1000)}</p>
        <p class="sh-plan">Duur</p>
      </div>
      <div class="sh-strip">
        <div>${ico('zap')}<strong id="kVolume">${kgTekst(t.volume)}</strong><span>Volume</span></div>
        <div>${ico('target')}<strong id="kSets">${t.sets}</strong><span>Sets</span></div>
        <div>${ico('dumbbell')}<strong>${a.oef.length}</strong><span>Oefeningen</span></div>
      </div>
      <div class="k-hero-voet">
        <input class="veld" data-kveld="notitie" value="${esc(a.notitie || '')}" placeholder="Notities bij de training" aria-label="Notities bij de training">
        <label class="k-rust-keuze">${ico('timer')}Rusttimer<select class="veld" data-kveld="rust">${rust}</select></label>
        <details class="k-rust-log" ontoggle="rustLogVul(this)"><summary>Laatste meldingen (voor foutzoeken)</summary><pre id="kRustLog">Laden…</pre></details>
      </div>
    </section>
    <div id="kRustHost" class="k-rust-host">${rustHtml()}</div>
    ${a.oef.map((o, i) => oefHtml(o, i)).join('') || '<p class="leeg kaart">Nog geen oefeningen. Voeg er een toe om te beginnen.</p>'}
    <button type="button" class="knop" data-k="kies-training">${ico('zap')}Oefening toevoegen</button>
    <div class="k-acties">
      <button type="button" class="knop primair groot" data-k="afronden">Training afronden</button>
      <button type="button" class="knop gevaar" data-k="weggooien">${ico('trash')}Training weggooien</button>
    </div>`;
}

// Tijd in een invoerveld: 90 -> '1:30'
const tijdVeld = (sec) => (sec ? (sec >= 60 ? krachtKlok(sec) : String(sec)) : '');

// Welke records breekt elke afgevinkte set? Vergeleken met je historie en de sets die je eerder in deze training deed.
// Voor het eerst een oefening doen telt niet als record (er is nog niets om te verbreken).
function setRecordsVan(o) {
  const hist = recordsVan(kr().trainingen, vindOef)[o.id];
  const soort = soortVan(o.id);
  const beste = hist ? { ...hist } : null;
  return o.sets.map((s) => {
    if (!telt(s)) return [];
    const nu = soort === 'kg' ? { gewicht: s.kg || 0, e1rm: e1rm(s.kg || 0, s.reps || 0), setVol: setVolume(s, soort) } : { reps: s.reps || 0 };
    const gebroken = [];
    if (beste) for (const [soortNaam, waarde] of Object.entries(nu)) if (waarde > beste[soortNaam] && beste[soortNaam] > 0) gebroken.push(soortNaam);
    if (beste) for (const [soortNaam, waarde] of Object.entries(nu)) beste[soortNaam] = Math.max(beste[soortNaam], waarde);
    return gebroken;
  });
}
const medaille = (soorten) => soorten.length
  ? `<span class="k-medaille" role="img" aria-label="Nieuw record: ${soorten.map((x) => RECORD_NAAM[x]).join(', ')}" title="${soorten.map((x) => RECORD_NAAM[x]).join(', ')}">${ico('medal')}</span>` : '';

function oefHtml(o, i) {
  const e = vindOef(o.id), soort = e.soort || 'kg';
  const vorige = vorigeSets(o.id);
  const prs = setRecordsVan(o);
  let nr = 0;
  const rijen = o.sets.map((s, j) => {
    if (s.t !== 'w') nr++;
    const soortKnop = s.t === 'w' || s.t === 'd' || s.t === 'f' ? SET_SOORT[s.t].kort : String(nr);
    const v = vorige[j];
    const vTekst = v ? setTekst(v, soort).replace(' kg ×', ' ×') : '–';
    const kg = soort === 'kg' ? `<input class="veld k-in" inputmode="decimal" data-kveld="kg" data-o="${i}" data-s="${j}" value="${s.kg || ''}" placeholder="${v && v.kg ? v.kg : '0'}" aria-label="Gewicht in kg, set ${j + 1}">` : '';
    const reps = `<input class="veld k-in" inputmode="${soort === 'tijd' ? 'text' : 'numeric'}" data-kveld="reps" data-o="${i}" data-s="${j}" value="${soort === 'tijd' ? tijdVeld(s.reps) : s.reps || ''}" placeholder="${soort === 'tijd' ? 'm:ss' : v && v.reps ? v.reps : '0'}" aria-label="${soort === 'tijd' ? 'Tijd' : 'Herhalingen'}, set ${j + 1}">`;
    return `<div class="k-set${s.klaar ? ' klaar' : ''}${soort === 'kg' ? '' : ' zonder-kg'}">
      <button type="button" class="k-set-nr t-${s.t}" data-k="set-soort" data-a="${i}" data-b="${j}" aria-label="Set ${j + 1}: ${SET_SOORT[s.t].label}. Tik om het soort te wijzigen.">${soortKnop}</button>
      <button type="button" class="k-vorige" data-k="set-vorige" data-a="${i}" data-b="${j}"${v ? '' : ' disabled'} aria-label="Neem vorige waarde over">${vTekst}</button>
      ${kg}${reps}
      <button type="button" class="k-vink${s.klaar ? ' aan' : ''}" data-k="set-klaar" data-a="${i}" data-b="${j}" aria-pressed="${!!s.klaar}" aria-label="Set ${j + 1} afvinken">${ico('check')}</button>${medaille(prs[j])}
    </div>`;
  }).join('');
  return `<section class="kaart k-oef" aria-label="${esc(e.naam)}">
    <div class="k-oef-kop">
      <button type="button" class="k-oef-naam" data-k="oef-info" data-a="${e.id}">${esc(e.naam)}<small>${esc(e.groep)}</small></button>
      <button type="button" class="icoknop" data-k="oef-weg" data-a="${i}" aria-label="${esc(e.naam)} verwijderen uit de training">${ico('x')}</button>
    </div>
    <input class="veld k-oef-notitie" data-kveld="onotitie" data-o="${i}" value="${esc(o.notitie || '')}" placeholder="Notitie bij deze oefening" aria-label="Notitie bij ${esc(e.naam)}">
    <div class="k-sets">
      <div class="k-set k-set-kop${soort === 'kg' ? '' : ' zonder-kg'}"><span>Set</span><span>Vorige</span>${soort === 'kg' ? '<span>kg</span>' : ''}<span>${soort === 'tijd' ? 'Tijd' : 'Reps'}</span><span></span></div>
      ${rijen}
    </div>
    <div class="k-set-acties">
      <button type="button" class="knop" data-k="set-plus" data-a="${i}">+ Set</button>
      <button type="button" class="knop" data-k="set-min" data-a="${i}"${o.sets.length < 2 ? ' disabled' : ''}>− Set</button>
    </div>
  </section>`;
}

// Alleen de totalen bovenin bijwerken (zodat je cursor in een invoerveld blijft staan)
function vulTotalen() {
  const a = kr().actief;
  if (!a || !$('kVolume')) return;
  const t = totalenAkt(a);
  $('kVolume').textContent = kgTekst(t.volume);
  $('kSets').textContent = String(t.sets);
}

function zetSetKlaar(i, j) {
  const a = kr().actief, o = a.oef[i], s = o.sets[j], soort = soortVan(o.id);
  if (!s.klaar) {
    // Leeg gelaten? Dan de waarden van de vorige keer overnemen
    const v = vorigeSets(o.id)[j];
    if (v) { if (soort === 'kg' && !s.kg) s.kg = v.kg || 0; if (!s.reps) s.reps = v.reps || 0; }
    if (isLeeg(s, soort)) { toast('Vul eerst de set in', soort === 'kg' ? 'Gewicht en herhalingen zijn nodig.' : 'Vul een aantal in.', true); return; }
    s.klaar = true;
    const nieuw = setRecordsVan(o)[j];
    if (nieuw.length) toast('Nieuw record!', `${vindOef(o.id).naam}: ${nieuw.map((x) => RECORD_NAAM[x].toLowerCase()).join(', ')}`);
    // Loopt de timer nog, dan blijft hij gewoon doorlopen: een vinkje (ook weghalen en weer aanvinken) start hem niet opnieuw
    if (!(krachtUi.rust && krachtUi.rust.eind > Date.now())) startRust();
    if (typeof tril === 'function') tril(8);
  } else {
    s.klaar = false;
  }
  bewaar();
  tekenKracht();
}

/* ---------- Tab: Oefeningen ---------- */

function filterOef(zoek, groep) {
  const q = zoek.trim().toLowerCase();
  return alleOef().filter((o) => (!groep || o.groep === groep) && (!q || o.naam.toLowerCase().includes(q) || (o.materiaal || '').toLowerCase().includes(q)));
}

function groepChips(actief, naam) {
  return `<div class="k-chips" role="group" aria-label="Spiergroep">${['', ...SPIERGROEPEN].map((g) =>
    `<button type="button" class="k-chip${g === actief ? ' aan' : ''}" data-k="${naam}" data-a="${g}" aria-pressed="${g === actief}">${g || 'Alle'}</button>`).join('')}</div>`;
}

// Lijst met oefeningen. gekozen: Set met geselecteerde ids (kiezen) of null (bladeren)
function oefLijstHtml(zoek, groep, gekozen) {
  const lijst = filterOef(zoek, groep);
  if (!lijst.length) return '<p class="leeg">Geen oefeningen gevonden. Voeg er zelf een toe.</p>';
  return `<ul class="k-lijst">${lijst.map((o) => {
    const gek = gekozen && gekozen.has(o.id);
    const aantal = kr().trainingen.filter((w) => w.oef.some((x) => x.id === o.id)).length;
    return `<li><button type="button" class="k-lijst-rij${gek ? ' gekozen' : ''}" data-k="${gekozen ? 'kies-oef' : 'oef-info'}" data-a="${o.id}"${gekozen ? ` aria-pressed="${gek}"` : ''}>
      <span class="k-lijst-ico">${gek ? ico('check') : ico('dumbbell')}</span>
      <span class="k-lijst-tekst"><strong>${esc(o.naam)}</strong><small>${esc(o.groep)} · ${esc(o.materiaal || '')}${aantal ? ` · ${aantal}× gedaan` : ''}</small></span></button></li>`;
  }).join('')}</ul>`;
}

function tabOefeningen() {
  return `<div class="k-kop-rij"><h2>Oefeningenbibliotheek</h2><button type="button" class="k-mini" data-k="oef-nieuw" data-a="bladeren">+ Nieuwe oefening</button></div>
    <input class="veld" type="search" data-kveld="zoek" value="${esc(krachtUi.zoek)}" placeholder="Zoek een oefening" aria-label="Zoek een oefening">
    ${groepChips(krachtUi.groep, 'groep')}
    <div id="kLijst" class="kaart k-lijst-kaart">${oefLijstHtml(krachtUi.zoek, krachtUi.groep, null)}</div>`;
}

/* ---------- Tab: Historie ---------- */

function historieKaart(w) {
  const s = samenvatting(w, vindOef);
  const regels = w.oef.slice(0, 4).map((o) => `<span>${o.sets.length} × ${esc(vindOef(o.id).naam)}</span>`).join('');
  return `<button type="button" class="kaart k-hist" data-k="hist-open" data-a="${w.id}">
    <span class="k-hist-kop"><strong>${esc(w.naam)}</strong><span class="sub">${datumKort(w.start)}</span></span>
    <span class="k-hist-cijfers">
      <span>${ico('clock')}${duur(s.duur)}</span><span>${ico('dumbbell')}${kgTekst(s.volume)}</span>
      ${(w.prs || []).length ? `<span class="k-pr">${ico('trophy')}${w.prs.length} record${w.prs.length === 1 ? '' : 's'}</span>` : ''}
    </span>
    <span class="k-hist-lijst">${regels}${w.oef.length > 4 ? `<span>+ ${w.oef.length - 4} meer</span>` : ''}</span>
  </button>`;
}

function tabHistorie() {
  const lijst = kr().trainingen.slice().reverse();
  if (!lijst.length) return '<p class="leeg kaart">Nog geen trainingen. Zodra je er een afrondt, staat hij hier.</p>';
  let uit = '', maand = '';
  for (const w of lijst) {
    const m = maandNaam(w.start);
    if (m !== maand) { maand = m; uit += `<h2 class="k-maand">${hoofdletter(m)}</h2>`; }
    uit += historieKaart(w);
  }
  return `<div class="k-historie">${uit}</div>`;
}

/* ---------- Tab: Voortgang (statistieken, records, prestaties) ---------- */

const kTegel = (icoon, label, waarde, eenheid = '') => tegel(icoon, label, waarde, eenheid);

function vgBronKeuze() {
  if (staat.ontwerp !== 'modular') return '';
  const b = krachtUi.vgBron === 'totaal' ? 'totaal' : 'kracht';
  return `<div class="segment k-modtabs k-vgbron" role="tablist"><a role="tab" href="#statistieken" aria-selected="false">Lopen</a>
    <button type="button" role="tab" data-kbron="kracht" aria-selected="${b === 'kracht'}">Kracht</button>
    <button type="button" role="tab" data-kbron="totaal" aria-selected="${b === 'totaal'}">Totaal</button></div>`;
}

// Hardlopen en krachttraining samen: afgeronde trainingen per week
function totaalVoortgang() {
  const nu = Date.now(), n = 8;
  const kw = perWeek(kr().trainingen, n, nu, vindOef);
  const items = kw.map((w, i) => {
    const eind = w.start + WEEK_MS;
    const lopen = alle().filter((x) => isKlaar(x) && datumVan(x.datum).getTime() >= w.start && datumVan(x.datum).getTime() < eind).length;
    return { start: w.start, lopen, kracht: w.aantal, i };
  });
  const rij = items.map((w) => ({ label: new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'numeric' }).format(w.start), waarde: w.lopen + w.kracht, plan: 0, actief: w.i === n - 1 }));
  const nuW = items[n - 1];
  const gem = items.reduce((a, w) => a + w.lopen + w.kracht, 0) / n;
  return `<div class="stats-raster">
    <section class="stats-held donker"><div class="sh-boven"><span class="label">Trainingen per week</span>
      <p class="sh-getal">${getal(gem, 1)}<small>x per week</small></p><p class="sh-plan">gemiddeld, laatste 8 weken</p></div>
      <div class="sh-strip"><div>${ico('route')}<strong>${nuW.lopen}</strong><span>Lopen deze week</span></div><div>${ico('dumbbell')}<strong>${nuW.kracht}</strong><span>Kracht deze week</span></div></div></section>
    <section class="kaart grafiek-kaart"><div class="gk-kop"><h2>Totaal per week</h2><span class="sub">hardlopen + kracht</span></div>${staafGrafiek(rij, { eenheid: 'trainingen' })}</section>
  </div>`;
}

function tabVoortgang() {
  if (staat.ontwerp === 'modular' && krachtUi.vgBron === 'totaal') return vgBronKeuze() + totaalVoortgang();
  const k = kr(), lijst = k.trainingen, nu = Date.now();
  if (!lijst.length) return `${vgBronKeuze()}<p class="leeg kaart">Hier komen je statistieken, records en prestaties zodra je je eerste training hebt afgerond.</p>${gewichtKaart()}`;

  let volume = 0, sets = 0;
  for (const w of lijst) { const s = samenvatting(w, vindOef); volume += s.volume; sets += s.sets; }
  const weken = perWeek(lijst, 8, nu, vindOef);
  const weekItems = weken.map((w, i) => ({ label: new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'numeric' }).format(w.start), waarde: w.aantal, plan: 0, actief: i === weken.length - 1 }));
  const volWeken = perWeek(lijst, 12, nu, vindOef);
  const volPunten = volWeken.map((w, i) => [i / (volWeken.length - 1), w.volume]);
  const volScrub = volWeken.map((w) => ({ html: `${getal(w.volume, 0)}<small> kg</small>`, label: `Week van ${datumKort(w.start)}` }));
  const groepen = setsPerGroep(lijst, 30, nu, vindOef);
  const groepTotaal = som(groepen, (g) => g.sets) || 1;

  return `${vgBronKeuze()}<div class="stats-raster">
    <section class="stats-held donker" aria-label="Volume per week">
      <div class="sh-vlak" data-scrub-vlak>
        <div class="sh-boven">
          <span class="label">Volume per week</span>
          <p class="sh-getal" data-scrub-waarde>${getal(volWeken[volWeken.length - 1].volume, 0)}<small> kg</small></p>
          <p class="sh-plan" data-scrub-label>deze week · laatste 12 weken</p>
        </div>
        ${lijnGrafiek([{ punten: volPunten, soort: 'hoofd' }], { hoogte: 130, scrub: volScrub })}
      </div>
      <div class="sh-strip">
        <div>${ico('dumbbell')}<strong>${lijst.length}</strong><span>Trainingen</span></div>
        <div>${ico('flame')}<strong>${weekReeks(lijst, nu)}<small> wkn</small></strong><span>Op rij</span></div>
        <div>${ico('target')}<strong>${sets}</strong><span>Sets</span></div>
      </div>
    </section>
    <section class="kaart grafiek-kaart" aria-label="Trainingen per week">
      <div class="gk-kop"><h2>Trainingen per week</h2><span class="sub">laatste 8 weken</span></div>
      ${staafGrafiek(weekItems, { eenheid: 'trainingen' })}
    </section>
    <section class="kaart grafiek-kaart" aria-label="Sets per spiergroep">
      <div class="gk-kop"><h2>Spiergroepen</h2><span class="sub">sets, laatste 30 dagen</span></div>
      ${groepen.length ? verdeling(groepen.map((g) => ({ label: g.groep, pct: (g.sets / groepTotaal) * 100 }))) : '<p class="leeg">Geen sets in de laatste 30 dagen.</p>'}
    </section>
    ${oefVoortgangKaart()}
    ${gewichtKaart()}
    ${recordsKaart()}
    ${prestatiesKaart()}
  </div>`;
}

function oefVoortgangKaart() {
  const lijst = kr().trainingen;
  const gedaan = new Map();
  for (const w of lijst) for (const o of w.oef) gedaan.set(o.id, w.start);
  const ids = [...gedaan.keys()].sort((a, b) => vindOef(a).naam.localeCompare(vindOef(b).naam, 'nl'));
  if (!ids.length) return '';
  if (!krachtUi.statOef || !gedaan.has(krachtUi.statOef)) krachtUi.statOef = ids[0];
  const id = krachtUi.statOef, soort = soortVan(id);
  const maten = soort === 'kg' ? [['e1rm', '1RM'], ['gewicht', 'Gewicht'], ['volume', 'Volume']] : [['reps', soort === 'tijd' ? 'Beste tijd' : 'Herhalingen']];
  const maat = soort === 'kg' ? (maten.some((m) => m[0] === krachtUi.statMaat) ? krachtUi.statMaat : 'e1rm') : 'reps';
  const reeks = reeksVan(lijst, id, soort, maat);
  const eenheid = soort === 'kg' ? ' kg' : soort === 'tijd' ? ' sec' : ' reps';
  const fmt = (n) => `${getal(n, maat === 'e1rm' ? 1 : 0)}<small>${eenheid}</small>`;
  const grafiek = reeks.length >= 2
    ? lijnGrafiek([{ punten: reeks.map((p, i) => [i / (reeks.length - 1), p.waarde]), soort: 'hoofd' }], { hoogte: 140, scrub: reeks.map((p) => ({ html: fmt(p.waarde), label: datumKort(p.datum) })) })
    : '<p class="leeg">Doe deze oefening nog een keer om een lijn te zien.</p>';
  const laatste = reeks[reeks.length - 1];
  return `<section class="kaart grafiek-kaart" aria-label="Voortgang per oefening" data-scrub-vlak>
    <div class="gk-kop"><h2>Voortgang per oefening</h2></div>
    <select class="veld" data-kveld="statoef" aria-label="Oefening">${ids.map((x) => `<option value="${x}"${x === id ? ' selected' : ''}>${esc(vindOef(x).naam)}</option>`).join('')}</select>
    <div class="k-maten">${segment('kmaat', maten, maat)}</div>
    <p class="k-groot" data-scrub-waarde>${laatste ? fmt(laatste.waarde) : '–'}</p>
    <p class="sub" data-scrub-label>${laatste ? 'Laatste training · ' + datumKort(laatste.datum) : ''}</p>
    ${grafiek}
  </section>`;
}

function gewichtKaart() {
  const g = kr().gewicht.slice().sort((a, b) => a.datum.localeCompare(b.datum));
  const laatste = g[g.length - 1];
  const grafiek = g.length >= 2
    ? lijnGrafiek([{ punten: g.slice(-30).map((p, i, arr) => [i / (arr.length - 1), p.kg]), soort: 'hoofd' }], { hoogte: 110, omgekeerd: true })
    : '';
  return `<section class="kaart grafiek-kaart" aria-label="Lichaamsgewicht">
    <div class="gk-kop"><h2>Lichaamsgewicht</h2><span class="sub">${laatste ? `laatst: ${laatste.datum.split('-').reverse().join('-')}` : ''}</span></div>
    ${laatste ? `<p class="k-groot">${getal(laatste.kg, 1)}<small> kg</small></p>` : ''}
    ${grafiek}
    <div class="k-gewicht-rij"><input class="veld" id="kGewicht" inputmode="decimal" placeholder="Vandaag, in kg" aria-label="Lichaamsgewicht in kg"><button type="button" class="knop" data-k="gewicht-opslaan">Opslaan</button></div>
  </section>`;
}

// Persoonlijke records per oefening (alleen oefeningen die je gedaan hebt)
function recordsKaart() {
  const lijst = kr().trainingen;
  const rec = recordsVan(lijst, vindOef);
  const rijen = Object.entries(rec).map(([id, r]) => {
    const e = vindOef(id);
    if ((e.soort || 'kg') === 'kg') return r.gewicht ? { e, sleutel: r.e1rm, tekst: `${getal(r.gewicht, 1)} kg zwaarste · ${getal(r.e1rm, 0)} kg 1RM` } : null;
    return r.reps ? { e, sleutel: 0, tekst: `${e.soort === 'tijd' ? krachtKlok(r.reps) : r.reps + ' reps'} beste` } : null;
  }).filter(Boolean).sort((a, b) => b.sleutel - a.sleutel || a.e.naam.localeCompare(b.e.naam, 'nl'));
  if (!rijen.length) return '';
  return `<section class="kaart grafiek-kaart" aria-label="Persoonlijke records">
    <div class="gk-kop"><h2>Persoonlijke records</h2><span class="sub">${rijen.length} ${rijen.length === 1 ? "oefening" : "oefeningen"}</span></div>
    <ul class="k-records">${rijen.map((r) => `<li><button type="button" data-k="oef-info" data-a="${r.e.id}"><strong>${esc(r.e.naam)}</strong><span>${r.tekst}</span></button></li>`).join('')}</ul>
  </section>`;
}

function prestatiesKaart() {
  const p = krachtPrestaties(kr().trainingen, vindOef);
  const behaald = p.filter((x) => x.behaald).length;
  return `<section class="kaart grafiek-kaart" aria-label="Prestaties">
    <div class="gk-kop"><h2>Prestaties</h2><span class="sub">${behaald} van ${p.length}</span></div>
    <ul class="k-prestaties">${p.map((x) => `<li class="${x.behaald ? 'behaald' : ''}" title="${esc(x.uitleg)}">
      <span class="k-pr-ico">${ico(x.icoon)}</span>
      <span class="k-pr-tekst"><strong>${esc(x.titel)}</strong><small>${x.behaald ? esc(x.uitleg) : `${getal(Math.min(x.nu, x.doel), 0)} / ${getal(x.doel, 0)}`}</small>
      ${x.behaald ? '' : `<span class="k-pr-balk"><span style="width:${(x.voortgang * 100).toFixed(0)}%"></span></span>`}</span></li>`).join('')}</ul>
  </section>`;
}

/* ---------- Onderste venster (kiezen, nieuwe oefening, details, routines) ---------- */

function openKiezer(modus, draft = null, bestaand = false) {
  krachtUi.sheet = { soort: 'kies', modus, draft, bestaand, zoek: '', groep: '', gekozen: new Set() };
  toonSheet();
}

function sheetKop(titel, extra = '') {
  return `<div class="k-sheet-kop"><h2>${titel}</h2>${extra}<button class="icoknop" type="button" data-sluit aria-label="Sluiten">${ico('x')}</button></div>`;
}

function toonSheet() {
  const s = krachtUi.sheet, dlg = $('krachtSheet');
  if (!s) { if (dlg.open) dlg.close(); return; }
  const bouw = { kies: sheetKiezer, nieuw: sheetNieuw, oefening: sheetOefening, routine: sheetRoutine, hist: sheetHist, klaar: sheetKlaar }[s.soort];
  $('krachtSheetInhoud').innerHTML = `<div class="k-sheet">${bouw(s)}</div>`;
  if (!dlg.open) dlg.showModal();
}

function sheetKiezer(s) {
  return `${sheetKop('Kies oefeningen')}
    <input class="veld" type="search" data-kveld="pickzoek" value="${esc(s.zoek)}" placeholder="Zoek een oefening" aria-label="Zoek een oefening">
    ${groepChips(s.groep, 'pickgroep')}
    <div id="kPickLijst">${oefLijstHtml(s.zoek, s.groep, s.gekozen)}</div>
    <div class="k-sheet-voet">
      <button type="button" class="knop" data-k="oef-nieuw" data-a="kiezen">+ Nieuwe oefening</button>
      <button type="button" class="knop primair" data-k="kies-klaar"${s.gekozen.size ? '' : ' disabled'}>${s.gekozen.size ? `Toevoegen (${s.gekozen.size})` : 'Kies een oefening'}</button>
    </div>`;
}

function sheetNieuw() {
  const opt = (lijst, gekozen) => lijst.map((x) => `<option${x === gekozen ? ' selected' : ''}>${x}</option>`).join('');
  return `${sheetKop('Nieuwe oefening')}
    <label class="k-veld">Naam<input class="veld" id="kNaam" maxlength="60" autocomplete="off" placeholder="bijv. Incline curl"></label>
    <label class="k-veld">Spiergroep<select class="veld" id="kGroep">${opt(SPIERGROEPEN, 'Borst')}</select></label>
    <label class="k-veld">Materiaal<select class="veld" id="kMateriaal">${opt(MATERIALEN, 'Dumbbell')}</select></label>
    <label class="k-veld">Soort invoer<select class="veld" id="kSoort">${Object.entries(OEF_SOORT).map(([w, l]) => `<option value="${w}">${l}</option>`).join('')}</select></label>
    <div class="k-sheet-voet"><button type="button" class="knop" data-k="nieuw-terug">Annuleren</button><button type="button" class="knop primair" data-k="nieuw-opslaan">Opslaan</button></div>`;
}

function sheetOefening(s) {
  const k = kr(), e = vindOef(s.id), soort = e.soort || 'kg';
  const rec = recordsVan(k.trainingen, vindOef)[e.id];
  const maten = [['e1rm', '1RM'], ['gewicht', 'Gewicht'], ['volume', 'Volume']];
  const maat = soort === 'kg' ? s.maat || 'e1rm' : 'reps';
  const reeks = reeksVan(k.trainingen, e.id, soort, maat);
  const eenheid = soort === 'kg' ? ' kg' : soort === 'tijd' ? ' sec' : ' reps';
  const grafiek = reeks.length >= 2
    ? `<div data-scrub-vlak><p class="k-groot" data-scrub-waarde>${getal(reeks[reeks.length - 1].waarde, 1)}<small>${eenheid}</small></p><p class="sub" data-scrub-label>${datumKort(reeks[reeks.length - 1].datum)}</p>
       ${lijnGrafiek([{ punten: reeks.map((p, i) => [i / (reeks.length - 1), p.waarde]), soort: 'hoofd' }], { hoogte: 120, scrub: reeks.map((p) => ({ html: `${getal(p.waarde, 1)}<small>${eenheid}</small>`, label: datumKort(p.datum) })) })}</div>`
    : '<p class="leeg">Nog te weinig trainingen voor een grafiek.</p>';
  const tegels = rec ? (soort === 'kg'
    ? `<div class="tegels drie">${kTegel('trophy', 'Zwaarste', getal(rec.gewicht, 1), 'kg')}${kTegel('zap', '1RM (geschat)', getal(rec.e1rm, 0), 'kg')}${kTegel('target', 'Beste set', getal(rec.setVol, 0), 'kg')}</div>`
    : `<div class="tegels drie">${kTegel('trophy', 'Beste', soort === 'tijd' ? krachtKlok(rec.reps) : String(rec.reps), soort === 'tijd' ? '' : 'reps')}</div>`) : '';
  const hist = k.trainingen.slice().reverse().map((w) => {
    const o = w.oef.find((x) => x.id === e.id);
    return o ? `<li><span class="sub">${datumKort(w.start)}</span>${o.sets.map((x, j) => `<span class="k-hist-set">${j + 1}. ${setTekst(x, soort)}${x.t !== 'n' ? ` (${SET_SOORT[x.t].label.toLowerCase()})` : ''}</span>`).join('')}</li>` : '';
  }).join('');
  const kanWeg = e.eigen && !hist;
  return `${sheetKop(esc(e.naam))}
    <p class="sub">${esc(e.groep)} · ${esc(e.materiaal || '')} · ${OEF_SOORT[soort]}</p>
    ${tegels}
    ${soort === 'kg' && reeks.length ? `<div class="k-maten">${segment('ksmaat', maten, maat)}</div>` : ''}
    ${grafiek}
    <h3 class="label k-label">Historie</h3>
    ${hist ? `<ul class="k-hist-sets">${hist}</ul>` : '<p class="leeg">Nog niet gedaan.</p>'}
    ${kr().actief ? `<button type="button" class="knop" data-k="oef-naar-training" data-a="${e.id}">${ico('dumbbell')}Toevoegen aan huidige training</button>` : ''}
    ${kanWeg ? `<button type="button" class="knop gevaar" data-k="oef-verwijder" data-a="${e.id}">${ico('trash')}Oefening verwijderen</button>` : ''}`;
}

function sheetRoutine(s) {
  const d = s.draft;
  return `${sheetKop(s.bestaand ? 'Routine bewerken' : 'Nieuwe routine')}
    <label class="k-veld">Naam<input class="veld" data-kveld="routinenaam" value="${esc(d.naam)}" maxlength="60" placeholder="bijv. Push dag"></label>
    <div class="k-routine-oef">${d.oef.map((o, i) => {
      const e = vindOef(o.id), soort = e.soort || 'kg';
      return `<div class="k-routine-rij">
        <div class="k-oef-kop"><span class="k-routine-naam"><strong>${esc(e.naam)}</strong><small>${esc(e.groep)}</small></span>
          <button type="button" class="icoknop" data-k="routine-oefweg" data-a="${i}" aria-label="${esc(e.naam)} verwijderen uit de routine">${ico('x')}</button></div>
        <div class="k-sets">
          <div class="k-set k-rset k-set-kop${soort === 'kg' ? '' : ' zonder-kg'}"><span>Set</span>${soort === 'kg' ? '<span>kg</span>' : ''}<span>${soort === 'tijd' ? 'Tijd' : 'Reps'}</span></div>
          ${o.sets.map((x, j) => `<div class="k-set k-rset${soort === 'kg' ? '' : ' zonder-kg'}">
            <span class="k-set-nr t-${x.t}">${x.t === 'n' ? j + 1 : SET_SOORT[x.t].kort}</span>
            ${soort === 'kg' ? `<input class="veld k-in" inputmode="decimal" data-kveld="rkg" data-o="${i}" data-s="${j}" value="${x.kg || ''}" placeholder="0" aria-label="Gewicht in kg, set ${j + 1}">` : ''}
            <input class="veld k-in" inputmode="${soort === 'tijd' ? 'text' : 'numeric'}" data-kveld="rreps" data-o="${i}" data-s="${j}" value="${soort === 'tijd' ? tijdVeld(x.reps) : x.reps || ''}" placeholder="${soort === 'tijd' ? 'm:ss' : '0'}" aria-label="${soort === 'tijd' ? 'Tijd' : 'Herhalingen'}, set ${j + 1}"></div>`).join('')}
        </div>
        <div class="k-set-acties"><button type="button" class="knop" data-k="routine-setplus" data-a="${i}">+ Set</button><button type="button" class="knop" data-k="routine-setmin" data-a="${i}"${o.sets.length < 2 ? ' disabled' : ''}>− Set</button></div>
      </div>`;
    }).join('') || '<p class="leeg">Nog geen oefeningen.</p>'}</div>
    <button type="button" class="knop" data-k="routine-kies">+ Oefening toevoegen</button>
    <div class="k-sheet-voet">
      ${s.bestaand ? `<button type="button" class="knop gevaar" data-k="routine-verwijder">${ico('trash')}Verwijder</button>` : ''}
      <button type="button" class="knop primair" data-k="routine-opslaan">Opslaan</button>
    </div>`;
}

function sheetHist(s) {
  const w = kr().trainingen.find((x) => x.id === s.id);
  if (!w) return sheetKop('Training') + '<p class="leeg">Deze training bestaat niet meer.</p>';
  const t = samenvatting(w, vindOef);
  const prVan = (id) => (w.prs || []).filter((p) => p.oef === id);
  return `${sheetKop(esc(w.naam))}
    <p class="sub">${hoofdletter(datumLang(w.start))}</p>
    <div class="tegels drie">${kTegel('clock', 'Duur', duur(t.duur))}${kTegel('zap', 'Volume', getal(t.volume, 0), 'kg')}${kTegel('target', 'Sets', String(t.sets))}</div>
    ${w.notitie ? `<p class="k-notitie">${esc(w.notitie)}</p>` : ''}
    ${w.oef.map((o) => {
      const e = vindOef(o.id), soort = e.soort || 'kg';
      return `<div class="k-hist-oef"><button type="button" class="k-oef-naam" data-k="oef-info" data-a="${e.id}">${esc(e.naam)}</button>
        ${prVan(o.id).map((p) => `<span class="k-pr">${ico('trophy')}${RECORD_NAAM[p.soort]}</span>`).join('')}
        ${o.notitie ? `<p class="sub">${esc(o.notitie)}</p>` : ''}
        <ol class="k-hist-sets">${o.sets.map((x) => `<li>${x.t !== 'n' ? `<em>${SET_SOORT[x.t].label}</em> ` : ''}${setTekst(x, soort)}</li>`).join('')}</ol></div>`;
    }).join('')}
    <div class="k-sheet-voet">
      <button type="button" class="knop gevaar" data-k="hist-weg" data-a="${w.id}">${ico('trash')}Verwijder</button>
      <button type="button" class="knop" data-k="hist-routine" data-a="${w.id}">Als routine bewaren</button>
    </div>`;
}

function sheetKlaar(s) {
  const w = kr().trainingen.find((x) => x.id === s.id);
  if (!w) return '';
  const t = samenvatting(w, vindOef);
  return `${sheetKop('Training afgerond')}
    <h3 class="k-groot">${esc(w.naam)}</h3>
    <div class="tegels drie">${kTegel('clock', 'Duur', duur(t.duur))}${kTegel('zap', 'Volume', getal(t.volume, 0), 'kg')}${kTegel('target', 'Sets', String(t.sets))}</div>
    ${(w.prs || []).length ? `<h3 class="label k-label">${ico('trophy')}Nieuwe records</h3><ul class="k-records">${w.prs.map((p) => `<li><div><strong>${esc(vindOef(p.oef).naam)}</strong><span>${RECORD_NAAM[p.soort]}: ${p.soort === 'reps' ? (soortVan(p.oef) === 'tijd' ? krachtKlok(p.waarde) : p.waarde + ' reps') : getal(p.waarde, 1) + (p.soort === 'setVol' ? ' kg' : ' kg')}</span></div></li>`).join('')}</ul>` : '<p class="sub">Geen nieuwe records dit keer. Volgende keer beter.</p>'}
    ${s.routineNaam ? `<p class="sub">${ico('check')} Routine “${esc(s.routineNaam)}” is bijgewerkt met je gewichten en herhalingen van nu.</p>` : ''}
    <div class="k-sheet-voet">${s.routineNaam ? '' : `<button type="button" class="knop" data-k="hist-routine" data-a="${w.id}">Als routine bewaren</button>`}<button type="button" class="knop primair" data-sluit>Klaar</button></div>`;
}

/* ---------- Bediening: kliks ---------- */

const ACTIES = {
  terug: () => { krachtUi.verborgen = true; tekenKracht(); window.scrollTo(0, 0); },
  tab: (a) => {
    if (a === 'training') krachtUi.verborgen = false;
    if (location.hash === KRACHT_HASH[a]) { tekenKracht(); window.scrollTo(0, 0); } // zelfde adres: geen hashchange, dus zelf tekenen
    else location.hash = KRACHT_HASH[a];
  },
  'start-leeg': () => (kr().actief ? hervat() : startTraining()),
  'start-routine': (a) => { const r = kr().routines.find((x) => x.id === a); if (r) (kr().actief ? hervat() : startTraining(r)); },
  afronden, weggooien,
  'kies-training': () => openKiezer('training'),
  'oef-weg': (a) => {
    const o = kr().actief.oef[+a];
    const weg = () => { kr().actief.oef.splice(+a, 1); bewaar(); tekenKracht(); };
    if (o.sets.some((s) => s.klaar)) bevestig(`${vindOef(o.id).naam} met ingevulde sets verwijderen?`, weg, 'Verwijderen');
    else weg();
  },
  'set-plus': (a) => { const o = kr().actief.oef[+a]; const l = o.sets[o.sets.length - 1]; o.sets.push(l ? { ...l, klaar: false } : nieuweSet(o.id, 0)); bewaar(); tekenKracht(); },
  'set-min': (a) => { const o = kr().actief.oef[+a]; if (o.sets.length > 1) { o.sets.pop(); bewaar(); tekenKracht(); vulTotalen(); } },
  'set-soort': (a, b) => { const s = kr().actief.oef[+a].sets[+b]; const v = ['n', 'w', 'd', 'f']; s.t = v[(v.indexOf(s.t) + 1) % v.length]; bewaar(); tekenKracht(); },
  'set-vorige': (a, b) => {
    const o = kr().actief.oef[+a], v = vorigeSets(o.id)[+b], s = o.sets[+b];
    if (!v) return;
    if (soortVan(o.id) === 'kg') s.kg = v.kg || 0;
    s.reps = v.reps || 0;
    bewaar(); tekenKracht();
  },
  'set-klaar': (a, b) => zetSetKlaar(+a, +b),
  'rust-min': () => { if (krachtUi.rust) { krachtUi.rust.eind -= 15000; vulRust(); rustAlarmZet(); } },
  'rust-plus': () => { if (krachtUi.rust) { krachtUi.rust.eind += 15000; krachtUi.rust.totaal += 15; vulRust(); rustAlarmZet(); } },
  'rust-weg': () => { krachtUi.rust = null; vulRust(); rustAlarmZet(); },

  groep: (a) => { krachtUi.groep = a; tekenKracht(); },
  pickgroep: (a) => { krachtUi.sheet.groep = a; toonSheet(); },
  'oef-info': (a) => { krachtUi.sheet = { soort: 'oefening', id: a, maat: 'e1rm' }; toonSheet(); },
  'kies-oef': (a) => { const g = krachtUi.sheet.gekozen; if (g.has(a)) g.delete(a); else g.add(a); toonSheet(); },
  'kies-klaar': () => {
    const s = krachtUi.sheet, ids = [...s.gekozen];
    if (s.modus === 'training') { voegOefeningenToe(ids); bewaar(); krachtUi.sheet = null; toonSheet(); tekenKracht(); }
    else { for (const id of ids) s.draft.oef.push({ id, sets: [routineSet({})] }); krachtUi.sheet = { soort: 'routine', draft: s.draft, bestaand: s.bestaand }; toonSheet(); }
  },
  'oef-nieuw': (a) => { krachtUi.sheet = { soort: 'nieuw', terug: a === 'kiezen' ? krachtUi.sheet : null }; toonSheet(); },
  'nieuw-terug': () => { krachtUi.sheet = krachtUi.sheet.terug; toonSheet(); },
  'nieuw-opslaan': () => {
    const naam = $('kNaam').value.trim();
    if (!naam) { $('kNaam').setAttribute('aria-invalid', 'true'); $('kNaam').focus(); return; }
    if (alleOef().some((o) => o.naam.toLowerCase() === naam.toLowerCase())) { toast('Bestaat al', 'Er is al een oefening met die naam.', true); return; }
    const e = { id: 'eigen-' + nieuwId(), naam, groep: $('kGroep').value, materiaal: $('kMateriaal').value, soort: $('kSoort').value, eigen: true };
    kr().eigen.push(e);
    oefCache = null;
    bewaar();
    const terug = krachtUi.sheet.terug;
    if (terug) { terug.gekozen.add(e.id); krachtUi.sheet = terug; toonSheet(); }
    else { krachtUi.sheet = null; toonSheet(); tekenKracht(); }
  },
  'oef-verwijder': (a) => {
    bevestig('Deze oefening verwijderen?', () => {
      const k = kr();
      k.eigen = k.eigen.filter((o) => o.id !== a);
      k.routines.forEach((r) => { r.oef = r.oef.filter((o) => o.id !== a); });
      oefCache = null; bewaar(); krachtUi.sheet = null; toonSheet(); tekenKracht();
    }, 'Verwijderen');
  },
  'oef-naar-training': (a) => { voegOefeningenToe([a]); bewaar(); krachtUi.sheet = null; toonSheet(); tekenKracht(); },

  'routine-nieuw': () => { krachtUi.sheet = { soort: 'routine', draft: { id: null, naam: '', oef: [] }, bestaand: false }; toonSheet(); },
  'routine-bewerk': (a) => {
    const r = kr().routines.find((x) => x.id === a);
    if (r) { krachtUi.sheet = { soort: 'routine', draft: { id: r.id, naam: r.naam, oef: r.oef.map((o) => ({ id: o.id, sets: o.sets.map((x) => ({ ...x })) })) }, bestaand: true }; toonSheet(); }
  },
  'routine-setplus': (a) => { const o = krachtUi.sheet.draft.oef[+a]; if (o.sets.length < 12) o.sets.push({ ...o.sets[o.sets.length - 1] } || routineSet({})); toonSheet(); },
  'routine-setmin': (a) => { const o = krachtUi.sheet.draft.oef[+a]; if (o.sets.length > 1) o.sets.pop(); toonSheet(); },
  'routine-oefweg': (a) => { krachtUi.sheet.draft.oef.splice(+a, 1); toonSheet(); },
  'routine-kies': () => openKiezer('routine', krachtUi.sheet.draft, krachtUi.sheet.bestaand),
  'routine-opslaan': () => {
    const d = krachtUi.sheet.draft, k = kr();
    if (!d.naam.trim()) { toast('Geef de routine een naam', '', true); return; }
    if (!d.oef.length) { toast('Voeg een oefening toe', '', true); return; }
    if (d.id) { const r = k.routines.find((x) => x.id === d.id); if (r) { r.naam = d.naam.trim(); r.oef = d.oef; } }
    else k.routines.push({ id: nieuwId(), naam: d.naam.trim(), oef: d.oef });
    bewaar(); krachtUi.sheet = null; toonSheet(); tekenKracht();
  },
  'routine-verwijder': () => {
    const id = krachtUi.sheet.draft.id;
    bevestig('Deze routine verwijderen? Je trainingen blijven bewaard.', () => {
      const k = kr(); k.routines = k.routines.filter((r) => r.id !== id);
      bewaar(); krachtUi.sheet = null; toonSheet(); tekenKracht();
    }, 'Verwijderen');
  },

  'hist-open': (a) => { krachtUi.sheet = { soort: 'hist', id: a }; toonSheet(); },
  'hist-weg': (a) => {
    bevestig('Deze training verwijderen?', () => {
      const k = kr(); k.trainingen = k.trainingen.filter((w) => w.id !== a);
      bewaar(); krachtUi.sheet = null; toonSheet(); tekenKracht();
    }, 'Verwijderen');
  },
  'hist-routine': (a) => { const w = kr().trainingen.find((x) => x.id === a); if (w) bewaarAlsRoutine(w); },
  'gewicht-opslaan': () => {
    const kg = leesKrachtGetal($('kGewicht').value);
    if (!kg || kg > 500) { toast('Vul een gewicht in', 'Bijvoorbeeld 82,5.', true); return; }
    const k = kr(), dag = new Date().toLocaleDateString('en-CA');
    k.gewicht = k.gewicht.filter((g) => g.datum !== dag);
    k.gewicht.push({ datum: dag, kg });
    bewaar(); tekenKracht();
  },
};

/* ---------- Luisteraars (gezet vanuit app.js) ---------- */

function krachtInit() {
  document.addEventListener('click', (e) => {
    const knop = e.target.closest('[data-krachttab],[data-kbron],[data-kmaat],[data-ksmaat],[data-k]');
    if (!knop || !staat || !schema) return;
    const d = knop.dataset;
    if (d.krachttab) {
      // Een gewone link naar het tabblad; alleen als je er al bent tekenen we zelf opnieuw
      if (d.krachttab === 'training') krachtUi.verborgen = false;
      if (KRACHT_HASH[d.krachttab] === location.hash) { e.preventDefault(); tekenKracht(); window.scrollTo(0, 0); }
      return;
    }
    if (d.kbron) { krachtUi.vgBron = d.kbron; return tekenKracht(); }
    if (d.kmaat) { krachtUi.statMaat = d.kmaat; return tekenKracht(); }
    if (d.ksmaat) { krachtUi.sheet.maat = d.ksmaat; return toonSheet(); }
    const f = ACTIES[d.k];
    if (f) f(d.a, d.b);
  });

  // Typen: de gegevens meteen bewaren, zonder het scherm opnieuw te tekenen (anders raak je je cursor kwijt)
  document.addEventListener('input', (e) => {
    const v = e.target.dataset && e.target.dataset.kveld;
    if (!v || !schema) return;
    const k = kr(), a = k.actief;
    const i = +e.target.dataset.o, j = +e.target.dataset.s;
    if (v === 'zoek') { krachtUi.zoek = e.target.value; $('kLijst').innerHTML = oefLijstHtml(krachtUi.zoek, krachtUi.groep, null); return; }
    if (v === 'pickzoek') { const s = krachtUi.sheet; s.zoek = e.target.value; $('kPickLijst').innerHTML = oefLijstHtml(s.zoek, s.groep, s.gekozen); return; }
    if (v === 'routinenaam') { krachtUi.sheet.draft.naam = e.target.value; return; }
    if (v === 'rkg' || v === 'rreps') {
      const o = krachtUi.sheet.draft.oef[i], set = o && o.sets[j];
      if (!set) return;
      if (v === 'rkg') set.kg = leesKrachtGetal(e.target.value);
      else set.reps = soortVan(o.id) === 'tijd' ? leesTijd(e.target.value) : Math.round(leesKrachtGetal(e.target.value));
      return;
    }
    if (!a) return;
    if (v === 'naam') a.naam = e.target.value;
    else if (v === 'notitie') a.notitie = e.target.value;
    else if (v === 'onotitie' && a.oef[i]) a.oef[i].notitie = e.target.value;
    else if (v === 'kg' && a.oef[i] && a.oef[i].sets[j]) a.oef[i].sets[j].kg = leesKrachtGetal(e.target.value);
    else if (v === 'reps' && a.oef[i] && a.oef[i].sets[j]) {
      const soort = soortVan(a.oef[i].id);
      a.oef[i].sets[j].reps = soort === 'tijd' ? leesTijd(e.target.value) : Math.round(leesKrachtGetal(e.target.value));
    } else return;
    bewaar();
    vulTotalen();
  });

  document.addEventListener('change', (e) => {
    const v = e.target.dataset && e.target.dataset.kveld;
    if (!v || !schema) return;
    if (v === 'rust') { kr().rust = +e.target.value; bewaar(); }
    else if (v === 'statoef') { krachtUi.statOef = e.target.value; tekenKracht(); }
  });

  // Venster dicht (kruisje, vegen of Esc): niets meer onthouden
  document.addEventListener('close', (e) => { if (e.target.id === 'krachtSheet') krachtUi.sheet = null; }, true);
  setInterval(krachtTik, 1000);
}
